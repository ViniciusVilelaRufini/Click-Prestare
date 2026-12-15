import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CardAoVivoService } from '../card-ao-vivo/card-ao-vivo.service';
import { AtendimentoCard, MOTIVO_ENCERRADA_SEM_RETIRADA, dadosPushDelivery, mensagemDelivery } from '../card-ao-vivo/delivery-conteudo';
import { NotificationsService } from '../notifications/notifications.service';
import { TenantAccessService } from '../auth/tenant-access.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { isOperador, isSindicoEstrito } from '../auth/tenant.util';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { parseLocalTimeToUTCNullable } from '../visitantes/visitantes.service';
import { empresaDeEntregaNoTexto, type EntregaDoInterfone } from '../common/entrega-interfone';
import { textoSimples } from '../interfone/unidade-falada';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { ehDocumentoMascarado, termosBuscaDocumento } from '../common/documento.util';
import {
  AUTOR_DO_CANAL,
  EVENTO_LIBERADA_PELO_INTERFONE,
  MSG_LIBERADA,
  MSG_NA_PORTARIA,
  compatibilidadeComAviso,
  liberadaPeloInterfone,
} from './entrega-interfone';
import {
  AtualizarEntregadorDto,
  AtualizarStatusDeliveryDto,
  CriarDeliveryDto,
  CriarEntregadorDto,
  RegistrarEntregaPortariaDto,
} from './dto/delivery.dto';

export type DeliveryStatus =
  | 'AGENDADA'
  | 'CHEGOU'
  | 'AGUARDANDO_AUTORIZACAO'
  | 'AUTORIZADA'
  | 'RETIRADA_NA_PORTARIA'
  | 'CONCLUIDA'
  | 'CANCELADA'
  | 'RECUSADA';

const TRANSICOES: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  AGENDADA: ['CHEGOU', 'CANCELADA'],
  CHEGOU: ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'],
  AGUARDANDO_AUTORIZACAO: ['AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'],
  AUTORIZADA: ['CONCLUIDA'],
  RETIRADA_NA_PORTARIA: ['CONCLUIDA'],
  CONCLUIDA: [],
  CANCELADA: [],
  RECUSADA: [],
};

/** Códigos de relação de quem retira (os mesmos da retirada de Encomendas) e o rótulo gravado no evento. */
export const RELACOES_RETIRADA: Record<string, string> = {
  Morador: 'Morador',
  Familiar: 'Familiar',
  Autorizado: 'Pessoa autorizada',
  Funcionario: 'Funcionário do morador',
  Outro: 'Outro',
};

const TERMINAIS: readonly DeliveryStatus[] = ['CONCLUIDA', 'CANCELADA', 'RECUSADA'];
const LIMITE_HISTORICO = 500;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;
/** Recusados/cancelados continuam na fila da portaria por este tempo, com o desfecho. */
export const TERMINAIS_NA_FILA_MS = 2 * 3_600_000;
/** Quanto a resposta do PATCH espera pelo aviso ao morador (card + notificação). */
export const TETO_AVISO_MS = 2_000;
/**
 * Estado em que a chegada pelo portão reaproveita o atendimento da unidade:
 * só o aviso ainda não chegado. CHEGOU/AGUARDANDO_AUTORIZACAO sem pedido de
 * portão é a portaria atendendo: o pedido do portão é recusado.
 */
const REAPROVEITA_NA_CHEGADA: readonly DeliveryStatus[] = ['AGENDADA'];
/** Aviso AGENDADA só é reaproveitado pelo portão se criado há no máximo isto... */
const AVISO_REAPROVEITA_MS = 24 * 3_600_000;
/** ...e, com previsão de chegada, se o entregador chegou até isto antes ou depois dela. */
const PREVISAO_TOLERANCIA_MS = 6 * 3_600_000;
const EM_ATENDIMENTO: readonly DeliveryStatus[] = ['CHEGOU', 'AGUARDANDO_AUTORIZACAO'];
const MSG_PORTARIA_ATENDENDO = 'A portaria já está atendendo uma entrega para esta unidade. Procure a portaria.';
/** Transições que só o sistema faz (rotina do autoatendimento): ninguém responde, ele cancela. */
const TRANSICOES_DO_SISTEMA: Partial<Record<DeliveryStatus, readonly DeliveryStatus[]>> = {
  CHEGOU: ['CANCELADA'],
  AGUARDANDO_AUTORIZACAO: ['CANCELADA'],
};
/**
 * Só com `encerrarSemRetirada`: a rotina "encerrar sem porteiro" (e a dos
 * parados na portaria) leva AUTORIZADA/RETIRADA_NA_PORTARIA a CANCELADA
 * ("Encerrada sem retirada"). Nunca vale para as rotinas de "sem resposta":
 * lá a autorização do morador numa corrida não pode virar cancelamento.
 */
const TRANSICOES_SEM_RETIRADA: Partial<Record<DeliveryStatus, readonly DeliveryStatus[]>> = {
  AUTORIZADA: ['CANCELADA'],
  RETIRADA_NA_PORTARIA: ['CANCELADA'],
};
/**
 * Só a portaria (operador, com motivo): desfaz registro feito por engano (duplicado) mesmo depois
 * de liberada / na portaria. Fica fora de TRANSICOES para as rotinas do sistema não herdarem.
 */
const TRANSICOES_DA_PORTARIA: Partial<Record<DeliveryStatus, readonly DeliveryStatus[]>> = {
  AUTORIZADA: ['CANCELADA'],
  RETIRADA_NA_PORTARIA: ['CANCELADA'],
};
/** Push ao morador quando a portaria desfaz um registro liberado/na portaria: o motivo do porteiro NÃO vai no push (texto fixo), mas o morador o vê no app pela lista. */
export const MSG_REGISTRO_ENGANO = 'A portaria cancelou um registro de delivery feito por engano.';
/** Aviso AGENDADA sem chegada é cancelado este tempo depois da previsão (ou da criação, sem previsão). */
export const AVISO_SEM_CHEGADA_MS = 24 * 3_600_000;
export const MOTIVO_SEM_CHEGADA = 'Sem chegada';
/**
 * Avisos cancelados por passada da rotina (5 min). Pequeno de propósito: o
 * primeiro tick depois do deploy pega o acumulado e não pode segurar o lock
 * da rotina por minutos; o resto sai nas passadas seguintes.
 */
export const LOTE_SEM_CHEGADA = 50;
/**
 * Atendimento da portaria (sem pedido de portão) parado este tempo é
 * encerrado pela rotina: RETIRADA_NA_PORTARIA → CANCELADA ("Encerrada sem retirada"), AUTORIZADA → CONCLUIDA;
 * CHEGOU/AGUARDANDO_AUTORIZACAO → CANCELADA com motivo "Sem resposta".
 */
export const PARADO_PORTARIA_MS = 24 * 3_600_000;
export const MOTIVO_PARADO_SEM_RESPOSTA = 'Sem resposta';
export const MSG_ENCERRADO_AUTOMATICAMENTE = 'Encerrado automaticamente';
/** Status do atendimento da portaria parado → para onde a rotina o leva. */
const DESTINO_PARADO_PORTARIA: Partial<Record<DeliveryStatus, { status: DeliveryStatus; mensagem: string }>> = {
  CHEGOU: { status: 'CANCELADA', mensagem: MOTIVO_PARADO_SEM_RESPOSTA },
  AGUARDANDO_AUTORIZACAO: { status: 'CANCELADA', mensagem: MOTIVO_PARADO_SEM_RESPOSTA },
  // Autorizada para SUBIR (modo UNIDADE): o entregador subiu e ninguém concluiu — CONCLUIDA.
  // Autorizada para RETIRAR NA PORTARIA e ninguém retirou: ver DESTINO_AUTORIZADA_RETIRAR.
  AUTORIZADA: { status: 'CONCLUIDA', mensagem: MSG_ENCERRADO_AUTOMATICAMENTE },
  RETIRADA_NA_PORTARIA: { status: 'CANCELADA', mensagem: MOTIVO_ENCERRADA_SEM_RETIRADA },
};
/** Autorizada com modo PORTARIA parada 24 h: ninguém retirou — não é "concluída". */
const DESTINO_AUTORIZADA_RETIRAR = { status: 'CANCELADA' as DeliveryStatus, mensagem: MOTIVO_ENCERRADA_SEM_RETIRADA };
/**
 * Entrega liberada pelo interfone (o portão já abriu): fica AUTORIZADA na fila este tempo e é
 * concluída pela rotina, como a do QR do portão depois da entrada (SAIDA_MS).
 */
export const CONCLUI_ENTREGA_INTERFONE_MS = 30 * 60_000;
export const MSG_CONCLUIDA_APOS_ENTRADA = 'Concluído automaticamente após a entrada';
const ORIGEM_INTERFONE = 'interfone';
/** 400 do `id_chamada_interfone` recusado (o console reconhece a frase e reenvia sem a chamada). */
const MSG_CHAMADA_INVALIDA = 'Chamada do interfone inválida para esta entrega.';

/** Chamadas do facial a que a entrega registrada pela portaria pode ser ligada (o porteiro ligou ou o facial chamou). */
const TIPOS_CHAMADA_FACIAL: readonly string[] = ['portaria_facial', 'facial_portaria', 'facial_unidade'];
const CHAMADA_MAX_IDADE_MS = 2 * 60 * 60 * 1000;

/** Entrada de registrarEntregaDoInterfone (o tipo mora em common/entrega-interfone.ts). */
export type { EntregaDoInterfone };

const MSG_JA_TEM_PEDIDO = 'Este atendimento já tem um pedido de portão.';
const MSG_ENTREGADOR_SAIU = 'O entregador não está mais no portão.';
const AUTOR_AUTOATENDIMENTO = 'Autoatendimento';
const AUTOR_SISTEMA = 'Sistema';
export const MSG_REGISTRADA_NA_PORTARIA = 'Registrada na portaria (sem aviso do morador)';
/** Evento da chegada registrada pela portaria num aviso que o morador já tinha aberto. */
export const MSG_CHEGADA_NA_PORTARIA = 'Chegada registrada na portaria (aviso do morador)';

/** O pedido de portão mais recente do atendimento, nas listas (sem ids). */
const PEDIDO_PORTAO_NA_LISTA = {
  orderBy: [{ criado_em: 'desc' }, { id: 'desc' }],
  take: 1,
  select: {
    nome: true,
    plataforma: true,
    foto: true,
    status: true,
    aberto_em: true,
    saida_aberta_em: true,
    device: { select: { nome: true } },
  },
} as const;

/** `foto` sai sob a chave que o ArquivosPrivadosInterceptor assina. */
function pedidoNaLista(pedidos: any[] | undefined) {
  const p = pedidos?.[0];
  if (!p) return null;
  return {
    nome: p.nome,
    plataforma: p.plataforma ?? null,
    foto: p.foto ?? null,
    status: p.status,
    portao: p.device?.nome ?? null,
    aberto_em: p.aberto_em ?? null,
    saida_aberta_em: p.saida_aberta_em ?? null,
  };
}

/**
 * Avisado depois de toda mudança de status gravada (autoatendimento no
 * portão: libera, recusa ou abre o pedido). Implementado pelo
 * DeliveryPortaoService, que se registra; a dependência é de mão única.
 */
export interface GanchoPortao {
  /** Chamado depois de toda mudança de status gravada. Nunca deve lançar. */
  aoMudarStatus(atendimento: { id: number; origem: string; id_pedido_portao: number | null }, statusNovo: DeliveryStatus, quem: QuemMudou): Promise<void>;
}

export interface QuemMudou {
  idUser: number | null;
  operador: boolean;
  sistema: boolean;
  /** Morador que respondeu tem vínculo ATUAL com a unidade (só então a nuvem abre o portão). */
  vinculoAtual?: boolean;
}

/** Autor do evento: o usuário do token, ou o sistema (sem usuário). */
/** Transições que o morador faz (a criação do aviso, a resposta ao pedido de autorização e o cancelamento). */
function transicaoDoMorador(e: any): boolean {
  if (e.status_novo === 'AGENDADA' && e.status_anterior == null) return true;
  if (e.status_novo === 'CANCELADA') return true;
  return (
    e.status_anterior === 'AGUARDANDO_AUTORIZACAO' &&
    ['AUTORIZADA', 'RECUSADA', 'RETIRADA_NA_PORTARIA'].includes(e.status_novo)
  );
}

/**
 * Quem agiu, calculado (sem coluna): 'sistema' (autor "Sistema" ou ausente),
 * 'autoatendimento', 'morador' quando o evento é uma transição do morador
 * (aviso AGENDADA; resposta AGUARDANDO_AUTORIZACAO→AUTORIZADA/RECUSADA/
 * RETIRADA_NA_PORTARIA por quem tem vínculo com a unidade ou é o dono do
 * aviso; CANCELADA pelo dono) e 'portaria' nos demais.
 */
function papelDoAutor(e: any, a: any, temVinculo: boolean): 'sistema' | 'autoatendimento' | 'morador' | 'portaria' {
  if (!e.autor_nome || e.autor_nome === 'Sistema') return 'sistema';
  if (e.autor_nome === 'Autoatendimento') return 'autoatendimento';
  if (!transicaoDoMorador(e)) return 'portaria';
  const dono = e.id_usuario_autor != null && e.id_usuario_autor === a.id_morador_user;
  if (e.status_novo === 'AGENDADA') return 'morador';
  if (e.status_novo === 'CANCELADA') return dono ? 'morador' : 'portaria';
  return dono || temVinculo ? 'morador' : 'portaria';
}

type AutorEvento = JwtPayload | { sistema: string };

/**
 * Entregador como sai da API: documento mascarado (a mesma máscara das listas de visitantes e moradores).
 * O cheio fica só no banco; a busca por CPF é feita no servidor (listarEntregadores).
 */
function entregadorMascarado<T>(e: T): T {
  if (!e || typeof e !== 'object') return e;
  const doc = (e as any).documento;
  return { ...e, documento: doc ? mascararDocumento(String(doc)) : doc };
}

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);
  private ganchoPortao?: GanchoPortao;
  /** Público para os testes; em produção é Date.now (prazos do pedido de portão e do aviso reaproveitado). */
  agora: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly tenant: TenantAccessService,
    private readonly storage: StorageService,
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
  ) {}

  async criarAviso(dto: CriarDeliveryDto, user: JwtPayload) {
    const idCondominio = Number(dto.id_condominio);
    const idApartamento = Number(dto.id_apartamento);
    const idMorador = this.idUsuario(user);
    await this.tenant.assertCondominio(idCondominio, user);
    await this.assertApartamentoDoMorador(idApartamento, idCondominio, idMorador);
    const previsao = this.previsao(dto.previsao_em);

    const atendimento = await (this.prisma as any).$transaction(async (tx: any) => {
      const atendimento = await tx.deliveryAtendimentos.create({
        data: {
          id_condominio: idCondominio,
          id_apartamento: idApartamento,
          id_morador_user: idMorador,
          estabelecimento: dto.estabelecimento?.trim() || null,
          // O app manda a hora local sem fuso ("…T19:00:00.000"): é Brasília,
          // não UTC (o console mostrava 3 h adiantado).
          previsao_em: previsao,
          observacao_morador: dto.observacao_morador?.trim() || null,
          nome_entregador: dto.nome_entregador?.trim() || null,
          telefone_entregador: dto.telefone_entregador?.trim() || null,
          modo_entrega: dto.modo_entrega === 'PORTARIA' ? 'PORTARIA' : 'UNIDADE',
          status: 'AGENDADA',
        },
      });
      await this.registrarEvento(tx, atendimento.id, null, 'AGENDADA', user);
      return atendimento;
    });
    return this.paraMorador(atendimento);
  }

  /**
   * Previsão informada pelo morador: data/hora ISO (com ou sem fuso; sem
   * fuso = Brasília). Texto que não é data → 400 (antes virava "agora").
   */
  private previsao(valor: string | null | undefined): Date | null {
    if (valor === undefined || valor === null || String(valor).trim() === '') return null;
    const texto = String(valor).trim();
    const formato = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
    const d = formato.test(texto) ? parseLocalTimeToUTCNullable(texto) : null;
    if (!d || Number.isNaN(d.getTime())) {
      throw new BadRequestException('Previsão de chegada inválida: use data e hora (AAAA-MM-DDTHH:mm).');
    }
    return d;
  }

  async listarUnidadesMorador(idCondominio: number, user: JwtPayload) {
    const condominio = Number(idCondominio);
    const idMorador = this.idUsuario(user);
    await this.tenant.assertCondominio(condominio, user);
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: {
        id_user: idMorador,
        apartamento: { id_condominio: condominio },
      },
      select: {
        apartamento: { select: { id: true, bloco: true, apto: true } },
      },
    });
    const unidades = new Map<number, { id: number; bloco: string | null; apto: string | null }>();
    for (const vinculo of vinculos) {
      unidades.set(vinculo.apartamento.id, {
        id: vinculo.apartamento.id,
        bloco: vinculo.apartamento.bloco,
        apto: vinculo.apartamento.apto,
      });
    }
    return [...unidades.values()].sort((a, b) => {
      const bloco = (a.bloco ?? '').localeCompare(b.bloco ?? '', 'pt-BR', { numeric: true });
      return bloco || (a.apto ?? '').localeCompare(b.apto ?? '', 'pt-BR', { numeric: true });
    });
  }

  async resumo(idCondominio: number, de: string | undefined, ate: string | undefined, user: JwtPayload) {
    this.assertOperador(user, 'resumo de delivery');
    await this.tenant.assertCondominio(Number(idCondominio), user);
    const periodo = this.periodo(de, ate);
    const base = { id_condominio: Number(idCondominio) };
    const noPeriodo = { gte: periodo.gte, lte: periodo.lte };
    const db = (this.prisma as any).deliveryAtendimentos;
    const [ativosBrutos, terminaisBrutos, concluidos] = await Promise.all([
      db.groupBy({ by: ['status'], where: { ...base, status: { notIn: [...TERMINAIS] } }, _count: { _all: true } }),
      db.groupBy({ by: ['status'], where: { ...base, status: { in: [...TERMINAIS] }, created_at: noPeriodo }, _count: { _all: true } }),
      db.findMany({
        where: { ...base, status: 'CONCLUIDA', created_at: noPeriodo, chegou_em: { not: null }, concluido_em: { not: null } },
        select: { chegou_em: true, concluido_em: true },
      }),
    ]);
    const contar = (linhas: { status: string; _count: { _all: number } }[], status: readonly string[]) =>
      Object.fromEntries(status.map((s) => [s, linhas.find((l) => l.status === s)?._count._all ?? 0]));
    const ativos = contar(ativosBrutos, ['AGENDADA', 'CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA']);
    const terminais = contar(terminaisBrutos, TERMINAIS);
    const duracoes = (concluidos as { chegou_em: Date; concluido_em: Date }[])
      .map((a) => (new Date(a.concluido_em).getTime() - new Date(a.chegou_em).getTime()) / 60_000)
      .filter((min) => min >= 0);
    const media = duracoes.length ? duracoes.reduce((s, m) => s + m, 0) / duracoes.length : null;
    return {
      ativos,
      periodo: {
        de: periodo.de,
        ate: periodo.ate,
        CONCLUIDA: terminais.CONCLUIDA,
        CANCELADA: terminais.CANCELADA,
        RECUSADA: terminais.RECUSADA,
        total: terminais.CONCLUIDA + terminais.CANCELADA + terminais.RECUSADA,
      },
      tempo_medio_atendimento_min: media === null ? null : Math.round(media * 10) / 10,
    };
  }

  async listarAtendimentos(
    idCondominio: number,
    status: string | undefined,
    user: JwtPayload,
    filtro: { escopo?: string; de?: string; ate?: string } = {},
  ) {
    await this.tenant.assertCondominio(Number(idCondominio), user);
    const where: any = { id_condominio: Number(idCondominio) };
    if (status) where.status = status;
    const operador = isOperador(user);
    const idMorador = operador ? null : this.idUsuario(user);
    if (idMorador) {
      // Os próprios avisos em qualquer status; os de outros moradores da
      // unidade só quando já pedem ação ou tiveram desfecho (o agendado alheio
      // não é dele para cancelar).
      where.OR = [
        { id_morador_user: idMorador },
        { status: { not: 'AGENDADA' }, apartamento: { users: { some: { id_user: idMorador } } } },
      ];
    }
    if (operador) {
      let take: number | undefined;
      if (filtro.escopo === 'ativos') {
        // Recusa/cancelamento recentes ficam na fila com o desfecho, sem sumir em silêncio.
        const desde = new Date(Date.now() - TERMINAIS_NA_FILA_MS);
        where.AND = [{
          OR: [
            { status: { notIn: [...TERMINAIS] } },
            { status: 'RECUSADA', recusado_em: { gte: desde } },
            { status: 'CANCELADA', cancelado_em: { gte: desde } },
          ],
        }];
      } else if (filtro.escopo === 'historico') {
        // varredura 30/11: o histórico traz nome e telefone de entregadores de meses atrás; é do síndico, não do porteiro.
        if (!isSindicoEstrito(user)) throw new ForbiddenException('Acesso negado: o histórico de delivery exige síndico.');
        const { gte, lte } = this.periodo(filtro.de, filtro.ate);
        where.AND = [{ status: { in: [...TERMINAIS] } }];
        where.created_at = { gte, lte };
        take = LIMITE_HISTORICO;
      } else if (filtro.escopo === 'hoje') {
        // Encerradas do dia (Brasília) para a portaria; sem checagem de síndico, é o que a fila já mostrou hoje.
        where.AND = [{ status: { in: [...TERMINAIS] } }];
        where.updated_at = { gte: intervaloHojeBrasilia().inicio };
        take = 200;
      } else if (filtro.escopo !== undefined && filtro.escopo !== '') {
        throw new BadRequestException('escopo deve ser "ativos", "hoje" ou "historico".');
      }
      const linhas = await (this.prisma as any).deliveryAtendimentos.findMany({
        where,
        include: {
          apartamento: { select: { id: true, bloco: true, apto: true } },
          entregador: { include: { veiculos: true } },
          // Eventos gravados no mesmo segundo (chegada e liberação pelo interfone) na ordem em que foram gravados.
          eventos: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
          pedidosPortao: PEDIDO_PORTAO_NA_LISTA,
        },
        orderBy: { created_at: 'desc' },
        ...(take ? { take } : {}),
      });
      const chamadas = await this.chamadasDasEntregas(linhas as any[]);
      const semApp = await this.unidadesSemApp(linhas as any[]);
      return (await this.comPapelNosEventos(linhas as any[])).map(({ pedidosPortao, ...a }) => ({
        ...a,
        ...(a.entregador && { entregador: entregadorMascarado(a.entregador) }),
        ...(semApp && a.status === 'AGUARDANDO_AUTORIZACAO' && { sem_app: semApp.has(Number(a.id_apartamento)) }),
        pedido_portao: pedidoNaLista(pedidosPortao),
        // Onda final (M3): `liberada` separa "Liberado pelo interfone" do "Atendido pelo interfone" (só a chamada ligada).
        entrada_interfone: a.id_chamada_interfone
          ? { ...(chamadas.get(Number(a.id_chamada_interfone)) ?? { foto: null, portao: null }), liberada: liberadaPeloInterfone(a.eventos) }
          : null,
      }));
    }
    const lista = await (this.prisma as any).deliveryAtendimentos.findMany({
      where,
      select: {
        id: true,
        id_morador_user: true,
        estabelecimento: true,
        previsao_em: true,
        observacao_morador: true,
        nome_entregador: true,
        telefone_entregador: true,
        status: true,
        modo_entrega: true,
        chegou_em: true,
        autorizado_em: true,
        concluido_em: true,
        cancelado_em: true,
        recusado_em: true,
        motivo: true,
        origem: true,
        created_at: true,
        updated_at: true,
        apartamento: { select: { bloco: true, apto: true } },
        entregador: { select: { nome: true, telefone: true, plataforma: true } },
        eventos: {
          select: { status_novo: true, mensagem: true, created_at: true },
          orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        },
        pedidosPortao: PEDIDO_PORTAO_NA_LISTA,
      },
      orderBy: { created_at: 'desc' },
    });
    // `proprio`: este morador criou o aviso (só ele cancela; sem dono, ninguém). O id de quem criou não sai.
    return (lista as any[]).map(({ id_morador_user, pedidosPortao, ...a }) => ({
      ...a,
      pedido_portao: pedidoNaLista(pedidosPortao),
      proprio: id_morador_user != null && id_morador_user === idMorador,
    }));
  }

  async atualizarStatus(id: number, dto: AtualizarStatusDeliveryDto, user: JwtPayload) {
    const atendimento = await (this.prisma as any).deliveryAtendimentos.findUnique({ where: { id: Number(id) } });
    if (!atendimento) throw new NotFoundException(`Atendimento de delivery ${id} não encontrado`);
    await this.tenant.assertEntidade(atendimento.id_condominio, user, `atendimento de delivery #${id}`);

    const statusNovo = dto.status as DeliveryStatus;
    const statusAtual = atendimento.status as DeliveryStatus;
    if (
      !TRANSICOES[statusAtual]?.includes(statusNovo) &&
      !(isOperador(user) && TRANSICOES_DA_PORTARIA[statusAtual]?.includes(statusNovo))
    ) {
      throw new ConflictException(`Transição inválida: ${statusAtual} para ${dto.status}.`);
    }
    if (['RECUSADA', 'CANCELADA'].includes(statusNovo) && !dto.motivo?.trim()) {
      throw new BadRequestException(`${statusNovo} exige motivo.`);
    }
    if (statusNovo === 'CANCELADA' && !isOperador(user) && atendimento.id_morador_user !== this.idUsuario(user)) {
      throw new ForbiddenException('Somente o morador solicitante pode cancelar este aviso.');
    }
    // Quem abriu o aviso ou outro morador com vínculo na unidade responde ao
    // pedido de autorização da portaria (autorizar ou recusar). Qualquer
    // outra mudança é da portaria. Pedido do entregador no portão ainda
    // pendente: o morador também pode responder "vou buscar".
    const pedido = await this.pedidoAtivo(atendimento.id_pedido_portao);
    // Pedido do portão deste atendimento que venceu (marcado ou só pelo prazo):
    // o entregador não está mais lá para liberar ou mandar descer.
    const pedidoVencido =
      !!pedido &&
      statusAtual === 'AGUARDANDO_AUTORIZACAO' &&
      Number(pedido.id_atendimento) === Number(atendimento.id) &&
      (pedido.status === 'expirado' ||
        (pedido.status === 'pendente' && this.agora() >= new Date(pedido.expira_em).getTime()));
    const respostasDoMorador: DeliveryStatus[] =
      pedido?.status === 'pendente' || pedidoVencido
        ? ['AUTORIZADA', 'RECUSADA', 'RETIRADA_NA_PORTARIA']
        : ['AUTORIZADA', 'RECUSADA'];
    // Quem responde como morador decide-se pelo vínculo com a unidade, não
    // pelo papel: síndico ou funcionário que mora na unidade e responde pelo
    // app (token sem condomínio) é morador (a nuvem abre o portão). No
    // console, ou identificando o entregador, continua sendo a portaria.
    const operador = isOperador(user);
    const idUser = idUsuarioDoToken(user);
    const pedeComoMorador =
      statusAtual === 'AGUARDANDO_AUTORIZACAO' &&
      respostasDoMorador.includes(statusNovo) &&
      (!operador || (!user?.id_condominio && dto.id_entregador === undefined));
    // Morador sem Users.id continua caindo no 403 de sessão do idUsuario.
    const podeComoMorador = pedeComoMorador && (!operador || idUser != null);
    const ehDono = podeComoMorador && atendimento.id_morador_user === this.idUsuario(user);
    /** Vínculo ATUAL com a unidade: só com ele a nuvem abre o portão (o dono que se mudou não abre). */
    const vinculoAtual =
      podeComoMorador && (await this.temVinculoNaUnidade(atendimento.id_apartamento, this.idUsuario(user)));
    // Seg-pessoas (11/12): o dono que saiu da unidade só RECUSA; autorizar (ou mandar retirar) exige o
    // vínculo atual — senão o atendimento virava AUTORIZADA e o porteiro liberava pela palavra de um ex-morador.
    const respostaDoMorador = vinculoAtual || (ehDono && statusNovo === 'RECUSADA');
    if (pedidoVencido && respostaDoMorador && (statusNovo === 'AUTORIZADA' || statusNovo === 'RETIRADA_NA_PORTARIA')) {
      // Nada muda no atendimento; o pedido fica vencido e o card vai ao
      // estado final (o Android fecha o card no 409).
      await (this.prisma as any).deliveryPedidosPortao
        .updateMany({ where: { id: pedido.id, status: 'pendente' }, data: { status: 'expirado' } })
        .catch((e: any) => this.logger.warn(`Pedido de portão ${pedido.id} vencido: ${e?.message ?? e}`));
      await this.comTeto(this.aoVencerPedidoPortao(atendimento.id));
      throw new ConflictException(MSG_ENTREGADOR_SAIU);
    }
    /** Agiu como morador (resposta da unidade, ou o morador cancelando o próprio aviso). */
    const comoMorador = respostaDoMorador || !operador;
    // Atendimento do autoatendimento sem dono: quem responde primeiro vira o dono.
    const semDono = atendimento.id_morador_user == null;
    if (statusNovo !== 'CANCELADA' && !isOperador(user) && !respostaDoMorador) {
      throw new ForbiddenException('Apenas a portaria pode atualizar este atendimento.');
    }
    if (respostaDoMorador && dto.id_entregador !== undefined) {
      throw new ForbiddenException('Apenas a portaria identifica o entregador.');
    }

    const idEntregador = dto.id_entregador === undefined ? atendimento.id_entregador : Number(dto.id_entregador);
    if (dto.id_entregador !== undefined) await this.assertEntregadorDoCondominio(idEntregador, atendimento.id_condominio);
    // A autorização do próprio morador vale mesmo antes de a portaria
    // identificar o entregador; a da portaria continua exigindo, menos no
    // autoatendimento (nome e selfie vêm do pedido do portão).
    if (statusNovo === 'AUTORIZADA' && !idEntregador && !respostaDoMorador && atendimento.origem !== 'autoatendimento') {
      throw new BadRequestException('Identifique o entregador antes de autorizar o atendimento.');
    }
    if (statusNovo === 'AUTORIZADA' && idEntregador) {
      const entregador = await this.assertEntregadorDoCondominio(idEntregador, atendimento.id_condominio);
      if (entregador.status === 'BLOQUEADO') {
        throw new ConflictException('Entregador bloqueado não pode ser autorizado.');
      }
    }
    // Pedir autorização ao morador com entregador bloqueado só levaria ao 409 na hora do "Autorizar".
    if (statusNovo === 'AGUARDANDO_AUTORIZACAO' && idEntregador) {
      const entregador = await this.assertEntregadorDoCondominio(idEntregador, atendimento.id_condominio);
      if (entregador.status === 'BLOQUEADO') {
        throw new ConflictException('Entregador bloqueado: recuse a entrega ou identifique outro entregador.');
      }
    }
    // Retirada feita pela portaria: quem retirou e a relação ficam no evento CONCLUIDA (como nas Encomendas).
    let mensagemRetirada: string | undefined;
    // Vale também para AUTORIZADA em modo PORTARIA (autorizada para retirar na portaria).
    const ehRetiradaNaPortaria =
      statusAtual === 'RETIRADA_NA_PORTARIA' || (statusAtual === 'AUTORIZADA' && atendimento.modo_entrega === 'PORTARIA');
    if (ehRetiradaNaPortaria && statusNovo === 'CONCLUIDA' && operador) {
      const nome = dto.retirado_por?.trim();
      const rotulo = RELACOES_RETIRADA[dto.relacao_retirada ?? ''];
      if (!nome || !rotulo) throw new BadRequestException('Informe quem retirou e a relação com o morador.');
      mensagemRetirada = `Retirado por ${nome} (${rotulo})`;
    }

    // Aviso "Na portaria" sem pedido do portão: o "Autorizar" do morador deixa
    // a entrega na portaria (ninguém sobe). Pedido do portão e respostas da
    // portaria continuam como estão.
    const statusGravado: DeliveryStatus =
      statusNovo === 'AUTORIZADA' &&
      respostaDoMorador &&
      atendimento.modo_entrega === 'PORTARIA' &&
      atendimento.id_pedido_portao == null
        ? 'RETIRADA_NA_PORTARIA'
        : statusNovo;

    const agora = new Date();
    const data: any = {
      status: statusGravado,
      ...(dto.id_entregador !== undefined && { id_entregador: idEntregador }),
      ...(dto.motivo?.trim() && { motivo: dto.motivo.trim() }),
      ...(statusGravado === 'CHEGOU' && { chegou_em: agora }),
      ...(statusGravado === 'AUTORIZADA' && { autorizado_em: agora }),
      ...(statusGravado === 'CONCLUIDA' && { concluido_em: agora }),
      ...(statusGravado === 'CANCELADA' && { cancelado_em: agora }),
      ...(statusGravado === 'RECUSADA' && { recusado_em: agora }),
      ...(respostaDoMorador && semDono && { id_morador_user: this.idUsuario(user) }),
    };
    const atualizado = await (this.prisma as any).$transaction(async (tx: any) => {
      const alteracao = await tx.deliveryAtendimentos.updateMany({
        where: { id: Number(id), status: statusAtual },
        data,
      });
      if (alteracao.count !== 1) {
        throw new ConflictException('O atendimento foi alterado por outra operação. Recarregue a fila e tente novamente.');
      }
      const registro = await tx.deliveryAtendimentos.findUnique({ where: { id: Number(id) } });
      if (!registro) throw new NotFoundException(`Atendimento de delivery ${id} não encontrado`);
      await this.registrarEvento(tx, registro.id, statusAtual, statusGravado, user, mensagemRetirada ?? dto.observacao ?? dto.motivo);
      return registro;
    });
    // Recusada e retirada na portaria também mudam o que o morador precisa
    // fazer (buscar lá embaixo / saber que não vem) — ficavam sem aviso.
    // Quem respondeu foi o próprio morador: não há o que avisar a ele.
    // O aviso (card ao vivo + notificação) espera no máximo TETO_AVISO_MS: o
    // clique do porteiro e o botão do card do morador não podem ficar presos
    // em foto/APNs lentos. Passado o teto, ele segue em segundo plano.
    // Outro morador da unidade respondeu: quem criou o aviso precisa saber quem foi.
    // Sem dono, quem respondeu acabou de virar o dono: não há a quem contar.
    const respondeuOProprioCriador =
      comoMorador && (semDono || atendimento.id_morador_user === this.idUsuario(user));
    const outroRespondeu = respostaDoMorador && !respondeuOProprioCriador
      ? (user.nome ?? user.user?.name ?? '').toString().trim() || 'Outro morador da unidade'
      : null;
    // Portão: libera, abre ou avisa a página do entregador (antes do aviso ao morador).
    const gancho = this.chamarGancho(atualizado, statusGravado, {
      idUser,
      // Respondeu pela unidade (mesmo sendo síndico/funcionário): é o morador; a nuvem abre.
      operador: operador && !respostaDoMorador,
      sistema: false,
      vinculoAtual: respostaDoMorador && vinculoAtual,
    });
    const aviso = (async () => {
      // O card dos outros moradores fecha antes de o do novo dono mudar de fase.
      if (respostaDoMorador && semDono && this.cardAoVivo) {
        await this.cardAoVivo.encerrarDeOutros('delivery', atualizado.id, this.idUsuario(user)).catch((e: any) =>
          this.logger.warn(`Card ao vivo do delivery ${atualizado.id} (outros moradores): ${e?.message ?? e}`),
        );
      }
      await this.avisarMorador(atualizado, statusGravado, comoMorador, respostaDoMorador, dto.motivo, outroRespondeu, {
        engano: statusGravado === 'CANCELADA' && (statusAtual === 'AUTORIZADA' || statusAtual === 'RETIRADA_NA_PORTARIA'),
      });
    })().catch((e: any) => this.logger.warn(`Aviso do delivery ${atualizado.id}: ${e?.message ?? e}`));
    await this.comTeto(Promise.all([gancho, aviso]));
    if (!isOperador(user)) return this.paraMorador(atualizado);
    // Pedido de autorização: a portaria precisa saber se alguém pode receber
    // (com 0, a tela manda interfonar em vez de esperar sem prazo).
    // O console mostra o desfecho na linha do tempo sem recarregar a fila: devolve os eventos já com autor_papel.
    // A gravação já foi feita: falha nestas consultas não pode virar 500 (o console tolera a ausência de eventos).
    let comEventos: any = atualizado;
    try {
      [comEventos] = await this.comPapelNosEventos([
        {
          ...atualizado,
          eventos: await (this.prisma as any).deliveryEventos.findMany({
            where: { id_atendimento: atualizado.id },
            orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
          }),
        },
      ]);
      if (statusGravado === 'AGUARDANDO_AUTORIZACAO') {
        const avisados = await this.aparelhosAvisados(atualizado.id, atualizado.id_apartamento);
        if (avisados !== null) return { ...comEventos, avisados };
      }
    } catch (e: any) {
      this.logger.warn(`Resposta do delivery ${atualizado.id} sem eventos/avisados: ${e?.message ?? e}`);
      return atualizado;
    }
    return comEventos;
  }

  /**
   * Foto e portão das chamadas do interfone dos atendimentos (uma consulta). A foto é a da chamada:
   * some com a retenção dela (24 h sem visita). `foto` sai sob a chave que o interceptor assina.
   * Falha na consulta: a lista sai sem a foto (nunca 500).
   */
  private async chamadasDasEntregas(linhas: any[]): Promise<Map<number, { foto: string | null; portao: string | null }>> {
    const ids = [...new Set(linhas.map((a) => Number(a.id_chamada_interfone)).filter((id) => id > 0))];
    const mapa = new Map<number, { foto: string | null; portao: string | null }>();
    if (!ids.length) return mapa;
    try {
      const chamadas = (await (this.prisma as any).interfone_Chamadas.findMany({
        where: { id: { in: ids } },
        select: { id: true, foto: true, facial: { select: { nome: true } } },
      })) as any[];
      for (const c of chamadas) mapa.set(Number(c.id), { foto: c.foto ?? null, portao: c.facial?.nome ?? null });
    } catch (e: any) {
      this.logger.warn(`Delivery: fotos das chamadas do interfone não lidas: ${e?.message ?? e}`);
    }
    return mapa;
  }

  /**
   * Unidades dos atendimentos AGUARDANDO_AUTORIZACAO em que nenhum morador vinculado tem aparelho
   * (fcm_token): ninguém recebe o pedido, a portaria deve interfonar. Uma consulta só. Sem
   * AGUARDANDO ou falha na consulta → null (a lista sai sem `sem_app`).
   */
  private async unidadesSemApp(linhas: any[]): Promise<Set<number> | null> {
    const aptos = [...new Set(linhas.filter((a) => a.status === 'AGUARDANDO_AUTORIZACAO').map((a) => Number(a.id_apartamento)))];
    if (!aptos.length) return null;
    try {
      const vinculos = (await this.prisma.apartamentos_Users.findMany({
        where: { id_apto: { in: aptos } },
        select: { id_apto: true, user: { select: { fcm_token: true } } },
      })) as any[];
      const comApp = new Set<number>();
      for (const v of vinculos) if (v.user?.fcm_token) comApp.add(Number(v.id_apto));
      return new Set(aptos.filter((id) => !comApp.has(id)));
    } catch (e: any) {
      this.logger.warn(`Delivery: unidades sem app não calculadas: ${e?.message ?? e}`);
      return null;
    }
  }

  /** Acrescenta `autor_papel` a cada evento dos atendimentos (ver papelDoAutor). */
  private async comPapelNosEventos(linhas: any[]) {
    const vinculos = await this.vinculosDosAutores(linhas);
    return linhas.map((a) => ({
      ...a,
      eventos: (a.eventos ?? []).map((e: any) => ({
        ...e,
        autor_papel: papelDoAutor(e, a, vinculos.has(`${a.id_apartamento}:${e.id_usuario_autor}`)),
      })),
    }));
  }

  // ─────────────────────────── autoatendimento no portão

  registrarGanchoPortao(g: GanchoPortao): void {
    this.ganchoPortao = g;
  }

  /**
   * Entregador pediu entrada pelo QR do portão. Reaproveita o aviso AGENDADA
   * mais recente da unidade que nunca teve pedido de portão; senão cria um de
   * origem 'autoatendimento', sem dono. Em qualquer caso deixa o atendimento
   * em AGUARDANDO_AUTORIZACAO. A portaria atendendo a unidade (CHEGOU ou
   * AGUARDANDO_AUTORIZACAO sem pedido de portão) → 409.
   *
   * `criarPedido`, quando dado, grava o pedido de portão na MESMA transação
   * e o liga ao atendimento (um pedido por atendimento, para sempre): quem
   * chama já está dentro do lock da unidade. Não avisa ninguém:
   * `vincularPedidoPortao` abre o card, uma vez, já com o pedido (selfie).
   */
  async registrarChegadaAutoatendimento<P extends { id: number }>(
    d: {
      idCondominio: number;
      idApartamento: number;
      nomeEntregador: string;
      plataforma: string | null;
    },
    criarPedido?: (tx: any, idAtendimento: number) => Promise<P>,
  ): Promise<{ id: number; criado: boolean; pedido: P | null }> {
    const db = (this.prisma as any).deliveryAtendimentos;
    const nome = d.nomeEntregador.trim() || null;
    await this.assertPortariaNaoAtendendo(d.idCondominio, d.idApartamento);
    const agoraMs = this.agora();
    // Corrida com a portaria/morador mudando o mesmo atendimento: relê e tenta de novo.
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const aberto = await db.findFirst({
        where: {
          id_condominio: d.idCondominio,
          id_apartamento: d.idApartamento,
          status: { in: [...REAPROVEITA_NA_CHEGADA] },
          // Atendimento que já teve pedido de portão nunca recebe outro.
          id_pedido_portao: null,
          pedidosPortao: { none: {} },
          // Aviso esquecido não recebe o entregador de hoje: criado há no
          // máximo 24 h e, com previsão de chegada, dentro de ±6 h dela.
          created_at: { gte: new Date(agoraMs - AVISO_REAPROVEITA_MS) },
          OR: [
            { previsao_em: null },
            { previsao_em: { gte: new Date(agoraMs - PREVISAO_TOLERANCIA_MS), lte: new Date(agoraMs + PREVISAO_TOLERANCIA_MS) } },
          ],
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      });
      if (!aberto) break;
      const atual = aberto.status as DeliveryStatus;
      const agora = new Date();
      const gravou = await (this.prisma as any).$transaction(async (tx: any) => {
        const r = await tx.deliveryAtendimentos.updateMany({
          where: { id: aberto.id, status: atual, id_pedido_portao: null },
          data: {
            status: 'AGUARDANDO_AUTORIZACAO',
            chegou_em: agora,
            ...(!aberto.nome_entregador && nome ? { nome_entregador: nome } : {}),
          },
        });
        if (r.count !== 1) return null;
        const autor = { sistema: AUTOR_AUTOATENDIMENTO };
        await this.registrarEvento(tx, aberto.id, 'AGENDADA', 'CHEGOU', autor);
        await this.registrarEvento(tx, aberto.id, 'CHEGOU', 'AGUARDANDO_AUTORIZACAO', autor);
        return { pedido: await this.ligarPedidoPortao(tx, aberto.id, criarPedido) };
      });
      if (gravou) return { id: aberto.id, criado: false, pedido: gravou.pedido };
    }

    const criado = await (this.prisma as any).$transaction(async (tx: any) => {
      const a = await tx.deliveryAtendimentos.create({
        data: {
          id_condominio: d.idCondominio,
          id_apartamento: d.idApartamento,
          id_morador_user: null,
          origem: 'autoatendimento',
          estabelecimento: d.plataforma?.trim() || null,
          nome_entregador: nome,
          modo_entrega: 'UNIDADE',
          status: 'AGUARDANDO_AUTORIZACAO',
          chegou_em: new Date(),
        },
      });
      const autor = { sistema: AUTOR_AUTOATENDIMENTO };
      await this.registrarEvento(tx, a.id, null, 'CHEGOU', autor);
      await this.registrarEvento(tx, a.id, 'CHEGOU', 'AGUARDANDO_AUTORIZACAO', autor);
      return { a, pedido: await this.ligarPedidoPortao(tx, a.id, criarPedido) };
    });
    return { id: criado.a.id, criado: true, pedido: criado.pedido };
  }

  /**
   * A portaria já atende a unidade (atendimento CHEGOU/AGUARDANDO_AUTORIZACAO
   * que não veio do portão): o pedido do portão não entra nele → 409.
   */
  async assertPortariaNaoAtendendo(idCondominio: number, idApartamento: number): Promise<void> {
    const atendendo = await (this.prisma as any).deliveryAtendimentos.findFirst({
      where: {
        id_condominio: idCondominio,
        id_apartamento: idApartamento,
        status: { in: [...EM_ATENDIMENTO] },
        id_pedido_portao: null,
      },
      select: { id: true },
    });
    if (atendendo) throw new ConflictException(MSG_PORTARIA_ATENDENDO);
  }

  // ─────────────────────────── entrega liberada pelo interfone

  /**
   * Bancada 01/12: entrega (iFood...) liberada numa chamada do interfone — portaria virtual ou
   * central (o morador autorizou o pedido no app), o morador na chamada ou o porteiro no cadastro
   * rápido — com o portão já aberto. Entra no Delivery (nunca em Encomendas):
   * 1. aviso aberto da unidade e compatível (AGENDADA recente, como o QR do portão reaproveita, ou
   *    CHEGOU/AGUARDANDO_AUTORIZACAO da portaria sem QR; o que cita outro aplicativo não serve) vira
   *    AUTORIZADA, com o entregador, a empresa (se o aviso não tinha) e a chamada;
   * 2. senão, um atendimento novo (origem 'interfone') já AUTORIZADA.
   * A linha do tempo mostra a chegada, o pedido ao morador (quando foi ele quem autorizou) e quem
   * liberou. A rotina conclui depois de CONCLUI_ENTREGA_INTERFONE_MS. Idempotente pela chamada
   * (índice único). Não avisa o morador (ele mesmo liberou, ou está na chamada); só fecha o card
   * aberto do atendimento que a portaria já atendia. Nunca lança: falha → null (o portão já abriu).
   */
  async registrarEntregaDoInterfone(d: EntregaDoInterfone): Promise<{ id: number; criado: boolean } | null> {
    const idChamada = Number(d?.idChamada);
    const idCondominio = Number(d?.idCondominio);
    const idApartamento = Number(d?.idApartamento);
    if (!(idChamada > 0) || !(idCondominio > 0) || !(idApartamento > 0)) return null;
    try {
      return await this.registrarEntregaDoInterfoneOuLanca({ ...d, idChamada, idCondominio, idApartamento });
    } catch (e: any) {
      this.logger.warn(`Delivery: entrega da chamada ${idChamada} do interfone não registrada: ${e?.message ?? e}`);
      return null;
    }
  }

  private async registrarEntregaDoInterfoneOuLanca(d: EntregaDoInterfone): Promise<{ id: number; criado: boolean } | null> {
    const db = (this.prisma as any).deliveryAtendimentos;
    const jaRegistrada = async () => {
      const a = await db.findFirst({ where: { id_chamada_interfone: d.idChamada }, select: { id: true } });
      return a ? { id: Number(a.id), criado: false } : null;
    };
    const unico = (e: any) => e?.code === 'P2002';
    const nome = (d.nomeEntregador ?? '').trim().slice(0, 255) || null;
    const empresa = (d.empresa ?? '').trim().slice(0, 255) || empresaDeEntregaNoTexto(nome) || null;
    const agoraMs = this.agora();
    const agora = new Date(agoraMs);

    const existente = await db.findFirst({ where: { id_chamada_interfone: d.idChamada } });
    if (existente) {
      // Onda final (M9): registrada pela portaria com esta chamada ligada e ainda esperando (CHEGOU/AGUARDANDO); a
      // chamada abriu o portão ("Cadastrar e abrir portão") → AUTORIZADA pelo mesmo caminho e evento de sempre. Só a
      // primeira vez muda (o status no where): a mesma chamada de novo não duplica nada.
      if (EM_ATENDIMENTO.includes(existente.status) && !existente.id_pedido_portao && Number(existente.id_apartamento) === d.idApartamento) {
        await this.autorizarPeloInterfone(existente, d.idChamada, d, nome, empresa, agora);
      }
      return { id: Number(existente.id), criado: false };
    }

    // Corrida com a portaria/morador mudando o mesmo atendimento: relê e tenta de novo.
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const candidatos = (await db.findMany({
        where: {
          id_condominio: d.idCondominio,
          id_apartamento: d.idApartamento,
          id_chamada_interfone: null,
          // Atendimento do QR do portão é do autoatendimento (tem a página do entregador).
          id_pedido_portao: null,
          pedidosPortao: { none: {} },
          OR: [
            { status: { in: [...EM_ATENDIMENTO] } },
            {
              status: { in: [...REAPROVEITA_NA_CHEGADA] },
              // As mesmas janelas do aviso reaproveitado pelo QR do portão.
              created_at: { gte: new Date(agoraMs - AVISO_REAPROVEITA_MS) },
              OR: [
                { previsao_em: null },
                { previsao_em: { gte: new Date(agoraMs - PREVISAO_TOLERANCIA_MS), lte: new Date(agoraMs + PREVISAO_TOLERANCIA_MS) } },
              ],
            },
          ],
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: 20,
      })) as any[];
      // Mesma empresa primeiro, depois o que a portaria já atende, depois o mais recente.
      const escolhido = candidatos
        .map((a) => ({ a, nota: compatibilidadeComAviso(a.estabelecimento, empresa) }))
        .filter((x) => x.nota > 0)
        .sort((x, y) => y.nota - x.nota || Number(EM_ATENDIMENTO.includes(y.a.status)) - Number(EM_ATENDIMENTO.includes(x.a.status)))[0]?.a;
      if (!escolhido) break;
      let gravou: boolean;
      try {
        gravou = await this.autorizarPeloInterfone(escolhido, null, d, nome, empresa, agora);
      } catch (e: any) {
        if (unico(e)) return jaRegistrada();
        throw e;
      }
      if (!gravou) continue;
      return { id: Number(escolhido.id), criado: false };
    }

    try {
      const criado = await (this.prisma as any).$transaction(async (tx: any) => {
        const a = await tx.deliveryAtendimentos.create({
          data: {
            id_condominio: d.idCondominio,
            id_apartamento: d.idApartamento,
            // Quem autorizou pelo app vira o dono (vê no app como dele); pela portaria, sem dono.
            id_morador_user: d.liberadoPor.tipo === 'morador' ? d.liberadoPor.idUser : null,
            origem: ORIGEM_INTERFONE,
            estabelecimento: empresa,
            nome_entregador: nome,
            // Sem aviso antes: a instrução de quem liberou, senão o entregador sobe.
            modo_entrega: d.instrucao === 'portaria' ? 'PORTARIA' : 'UNIDADE',
            status: 'AUTORIZADA',
            chegou_em: agora,
            autorizado_em: agora,
            id_chamada_interfone: d.idChamada,
          },
        });
        await this.gravarEventosDaEntregaInterfone(tx, a.id, null, d, nome, empresa, d.instrucao === 'portaria');
        return a;
      });
      return { id: Number(criado.id), criado: true };
    } catch (e: any) {
      if (unico(e)) return jaRegistrada();
      throw e;
    }
  }

  /**
   * O atendimento `escolhido` (lido com o status atual) vira AUTORIZADA pela chamada `d.idChamada`, com a linha do
   * tempo da entrega do interfone. `chamadaAtual`: a chamada que ele já tem (null no aviso/atendimento sem chamada;
   * a própria chamada no registrado pela portaria com a ligação). false: outro mudou o atendimento antes. Se a
   * portaria já atendia, o card aberto do morador fecha.
   */
  private async autorizarPeloInterfone(
    escolhido: any,
    chamadaAtual: number | null,
    d: EntregaDoInterfone,
    nome: string | null,
    empresa: string | null,
    agora: Date,
  ): Promise<boolean> {
    const atual = escolhido.status as DeliveryStatus;
    const gravou = await (this.prisma as any).$transaction(async (tx: any) => {
      const r = await tx.deliveryAtendimentos.updateMany({
        where: { id: escolhido.id, status: atual, id_chamada_interfone: chamadaAtual, id_pedido_portao: null },
        data: {
          status: 'AUTORIZADA',
          id_chamada_interfone: d.idChamada,
          chegou_em: escolhido.chegou_em ?? agora,
          autorizado_em: agora,
          // A instrução do aviso ("deixe na portaria") fica: abrir o portão não a reescreve (dono, 01/12).
          // Só a resposta do morador a ESTA entrega pedindo a portaria muda para lá.
          ...(d.instrucao === 'portaria' ? { modo_entrega: 'PORTARIA' } : {}),
          ...(!escolhido.nome_entregador && nome ? { nome_entregador: nome } : {}),
          ...(!escolhido.estabelecimento && empresa ? { estabelecimento: empresa } : {}),
        },
      });
      if (r.count !== 1) return false;
      const naPortaria = d.instrucao === 'portaria' || escolhido.modo_entrega === 'PORTARIA';
      await this.gravarEventosDaEntregaInterfone(tx, escolhido.id, atual, d, nome, empresa, naPortaria);
      return true;
    });
    // A portaria já atendia (o card do morador pode estar aberto pedindo a resposta): fecha.
    if (gravou && EM_ATENDIMENTO.includes(atual) && this.cardAoVivo) {
      this.cardAoVivo
        .encerrarDeOutros('delivery', escolhido.id, 0)
        .catch((e: any) => this.logger.warn(`Card ao vivo do delivery ${escolhido.id} (interfone): ${e?.message ?? e}`));
    }
    return gravou;
  }

  /**
   * Linha do tempo da entrega do interfone, de `anterior` até AUTORIZADA: a chegada (quando ainda não
   * havia), o pedido ao morador (quando foi ele quem autorizou) e a liberação.
   */
  private async gravarEventosDaEntregaInterfone(
    tx: any,
    idAtendimento: number,
    anterior: DeliveryStatus | null,
    d: EntregaDoInterfone,
    nome: string | null,
    empresa: string | null,
    /** Fica na portaria (instrução do aviso ou da resposta): a mensagem diz. */
    naPortaria = false,
  ): Promise<void> {
    const porMorador = d.liberadoPor.tipo === 'morador';
    const quemPede = d.canal === 'chamada_portaria' ? d.liberadoPor.nome : AUTOR_DO_CANAL[d.canal];
    const quemLibera = {
      id_usuario_autor: d.liberadoPor.tipo === 'morador' ? d.liberadoPor.idUser : null,
      autor_nome: (d.liberadoPor.nome || '').trim().slice(0, 255) || (porMorador ? 'Morador' : 'Portaria'),
    };
    const quem = [nome, empresa && !(nome && textoSimples(nome).includes(textoSimples(empresa))) ? empresa : null].filter(Boolean).join(' · ');
    const eventos: { status_anterior: DeliveryStatus | null; status_novo: DeliveryStatus; id_usuario_autor: number | null; autor_nome: string; mensagem: string | null }[] = [];
    let status = anterior;
    if (status === null || status === 'AGENDADA') {
      eventos.push({ status_anterior: status, status_novo: 'CHEGOU', id_usuario_autor: null, autor_nome: quemPede, mensagem: `Entregador no portão (interfone): ${quem || 'entregador'}` });
      status = 'CHEGOU';
    }
    if (status === 'CHEGOU' && porMorador) {
      eventos.push({ status_anterior: 'CHEGOU', status_novo: 'AGUARDANDO_AUTORIZACAO', id_usuario_autor: null, autor_nome: quemPede, mensagem: null });
      status = 'AGUARDANDO_AUTORIZACAO';
    }
    eventos.push({
      status_anterior: status,
      status_novo: 'AUTORIZADA',
      ...quemLibera,
      mensagem: naPortaria ? `${MSG_LIBERADA[d.canal]} ${MSG_NA_PORTARIA}` : MSG_LIBERADA[d.canal],
    });
    for (const e of eventos) await tx.deliveryEventos.create({ data: { id_atendimento: idAtendimento, ...e } });
  }

  /**
   * Rotina (DeliveryPortaoService.tick): entrega do interfone AUTORIZADA há CONCLUI_ENTREGA_INTERFONE_MS
   * → CONCLUIDA ("Concluído automaticamente após a entrada"), pelo sistema, sem a notificação comum.
   * Devolve quantas concluiu; uma que falha não impede as outras.
   */
  async concluirEntregasDoInterfone(): Promise<number> {
    const corte = new Date(this.agora() - CONCLUI_ENTREGA_INTERFONE_MS);
    const lista = (await (this.prisma as any).deliveryAtendimentos.findMany({
      // Deixada na portaria espera a retirada (a rotina das 24 h encerra a que ninguém retirou).
      // Onda final (M6): só a liberada pelo interfone. A registrada pela portaria com a chamada ligada segue o fluxo comum.
      where: {
        status: 'AUTORIZADA',
        id_chamada_interfone: { not: null },
        modo_entrega: { not: 'PORTARIA' },
        autorizado_em: { lte: corte },
        eventos: { some: EVENTO_LIBERADA_PELO_INTERFONE },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LOTE_SEM_CHEGADA,
    })) as { id: number }[];
    let concluidas = 0;
    for (const a of lista) {
      try {
        const ok = await this.transicionarPeloSistema(a.id, 'CONCLUIDA', MSG_CONCLUIDA_APOS_ENTRADA, {
          somenteDe: 'AUTORIZADA',
          semEsperarAviso: true,
          semNotificacaoComum: true,
        });
        if (ok) concluidas++;
      } catch (e: any) {
        this.logger.warn(`Delivery ${a.id} do interfone (conclusão): ${e?.message ?? e}`);
      }
    }
    return concluidas;
  }

  /** Cria o pedido (se pedido) e o liga ao atendimento, só se ele ainda não tiver um. */
  private async ligarPedidoPortao<P extends { id: number }>(
    tx: any,
    idAtendimento: number,
    criarPedido?: (tx: any, idAtendimento: number) => Promise<P>,
  ): Promise<P | null> {
    if (!criarPedido) return null;
    const pedido = await criarPedido(tx, idAtendimento);
    const ligado = await tx.deliveryAtendimentos.updateMany({
      where: { id: idAtendimento, id_pedido_portao: null },
      data: { id_pedido_portao: pedido.id },
    });
    if (ligado.count !== 1) throw new ConflictException(MSG_JA_TEM_PEDIDO);
    return pedido;
  }

  /**
   * Garante o pedido de portão do atendimento e abre o card, uma vez, já na
   * fase de autorização (com a selfie). O pedido de um atendimento nunca é
   * trocado: já ligado a outro → 409. O card vai a todos os vínculos atuais
   * da unidade, com ou sem dono (aviso reaproveitado). O aviso espera no
   * máximo TETO_AVISO_MS (a página do entregador não fica presa no APNs).
   */
  async vincularPedidoPortao(idAtendimento: number, idPedido: number): Promise<void> {
    const db = (this.prisma as any).deliveryAtendimentos;
    const id = Number(idAtendimento);
    const antes = await db.findUnique({ where: { id } });
    if (!antes) throw new NotFoundException(`Atendimento de delivery ${id} não encontrado`);
    if (antes.id_pedido_portao == null) {
      const r = await db.updateMany({ where: { id, id_pedido_portao: null }, data: { id_pedido_portao: Number(idPedido) } });
      if (r.count !== 1) throw new ConflictException(MSG_JA_TEM_PEDIDO);
    } else if (Number(antes.id_pedido_portao) !== Number(idPedido)) {
      throw new ConflictException(MSG_JA_TEM_PEDIDO);
    }
    const registro = await db.findUnique({ where: { id } });
    const aviso = (async () => {
      let viaCard = false;
      if (this.cardAoVivo) {
        try {
          // Todos os vínculos ATUAIS, também no aviso reaproveitado: quem
          // pode liberar vê a selfie (o dono que se mudou não recebe).
          const destinos = await this.vinculosDaUnidade(registro.id_apartamento);
          await this.cardAoVivo.abrirDelivery(await this.atendimentoParaCard(registro.id), destinos);
          viaCard = true;
        } catch (e: any) {
          this.logger.warn(`Card ao vivo do delivery ${registro.id} (portão): ${e?.message ?? e}`);
        }
      }
      // Sem card: a notificação de hoje a todos os vínculos da unidade.
      if (!viaCard) await this.notificarMorador(
        registro.id_apartamento, null, 'AGUARDANDO_AUTORIZACAO', registro.id, undefined, new Set(), undefined, registro.id_condominio,
      );
    })().catch((e: any) => this.logger.warn(`Aviso do delivery ${registro.id} (portão): ${e?.message ?? e}`));
    await this.comTeto(aviso);
  }

  /**
   * Transição feita pelo sistema (autor "Sistema"): as de TRANSICOES e, só
   * aqui, CHEGOU/AGUARDANDO_AUTORIZACAO → CANCELADA. CANCELADA usa a
   * `mensagem` como motivo. Devolve false quando o status já tinha mudado
   * (ou a transição não existe). O card acompanha; cancelamento pelo sistema
   * não manda a notificação comum ("cancelado pela portaria" seria falso).
   */
  async transicionarPeloSistema(
    idAtendimento: number,
    statusNovo: DeliveryStatus,
    mensagem: string,
    opcoes: {
      /** Só transiciona a partir deste status (o atendimento pode ter mudado depois da consulta da rotina). */
      somenteDe?: DeliveryStatus | readonly DeliveryStatus[];
      /** Habilita AUTORIZADA/RETIRADA_NA_PORTARIA → CANCELADA (só as rotinas de encerramento sem retirada). */
      encerrarSemRetirada?: boolean;
      /** Não espera o card/aviso (nem o teto): a rotina em lote não fica presa no APNs/FCM. */
      semEsperarAviso?: boolean;
      /**
       * Não manda a notificação comum (o card ainda acompanha até o fim). A
       * rotina das 24 h usa: "Sua entrega foi concluída." um dia depois só confunde.
       */
      semNotificacaoComum?: boolean;
    } = {},
  ): Promise<boolean> {
    const { somenteDe } = opcoes;
    const atendimento = await (this.prisma as any).deliveryAtendimentos.findUnique({ where: { id: Number(idAtendimento) } });
    if (!atendimento) return false;
    const statusAtual = atendimento.status as DeliveryStatus;
    if (somenteDe && !([] as DeliveryStatus[]).concat(somenteDe as any).includes(statusAtual)) return false;
    const permitida =
      TRANSICOES[statusAtual]?.includes(statusNovo) ||
      TRANSICOES_DO_SISTEMA[statusAtual]?.includes(statusNovo) ||
      (opcoes.encerrarSemRetirada && TRANSICOES_SEM_RETIRADA[statusAtual]?.includes(statusNovo));
    if (!permitida) return false;
    const agora = new Date();
    const data: any = {
      status: statusNovo,
      ...(statusNovo === 'CANCELADA' && { motivo: mensagem, cancelado_em: agora }),
      ...(statusNovo === 'CONCLUIDA' && { concluido_em: agora }),
      ...(statusNovo === 'AUTORIZADA' && { autorizado_em: agora }),
      ...(statusNovo === 'RECUSADA' && { motivo: mensagem, recusado_em: agora }),
    };
    const atualizado = await (this.prisma as any).$transaction(async (tx: any) => {
      const r = await tx.deliveryAtendimentos.updateMany({ where: { id: atendimento.id, status: statusAtual }, data });
      if (r.count !== 1) return null;
      await this.registrarEvento(tx, atendimento.id, statusAtual, statusNovo, { sistema: AUTOR_SISTEMA }, mensagem);
      return tx.deliveryAtendimentos.findUnique({ where: { id: atendimento.id } });
    });
    if (!atualizado) return false;
    const gancho = this.chamarGancho(atualizado, statusNovo, { idUser: null, operador: false, sistema: true });
    const aviso = this.avisarMorador(atualizado, statusNovo, false, false, data.motivo, null, {
      semNotificacaoComum: (statusNovo === 'CANCELADA' && mensagem !== MOTIVO_ENCERRADA_SEM_RETIRADA) || !!opcoes.semNotificacaoComum,
    }).catch((e: any) => this.logger.warn(`Aviso do delivery ${atualizado.id}: ${e?.message ?? e}`));
    // Ambos nunca rejeitam; em lote seguem em segundo plano.
    if (!opcoes.semEsperarAviso) await this.comTeto(Promise.all([gancho, aviso]));
    return true;
  }

  /**
   * Aviso do morador (AGENDADA) cujo entregador não chegou: CANCELADA com
   * motivo "Sem chegada" 24 h depois da previsão ou, sem previsão, da
   * criação. Chamado pela rotina periódica do delivery (DeliveryPortaoService.tick).
   * Pelo sistema: entra na linha do tempo e não manda a notificação comum de
   * cancelamento. Os demais status não são encerrados aqui (o atendimento da
   * portaria parado é de encerrarParadosDaPortaria). Devolve quantos
   * cancelou; um que falha não impede os outros.
   */
  async cancelarAvisosSemChegada(): Promise<number> {
    const corte = new Date(this.agora() - AVISO_SEM_CHEGADA_MS);
    const lista = (await (this.prisma as any).deliveryAtendimentos.findMany({
      // Status primeiro: AGENDADA é um conjunto pequeno (a própria rotina o
      // esvazia), e o índice da tabela (id_condominio, status, created_at)
      // tem o status logo depois do condomínio.
      where: {
        status: 'AGENDADA',
        OR: [{ previsao_em: { lte: corte } }, { previsao_em: null, created_at: { lte: corte } }],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LOTE_SEM_CHEGADA,
    })) as { id: number }[];
    let cancelados = 0;
    for (const a of lista) {
      try {
        const ok = await this.transicionarPeloSistema(a.id, 'CANCELADA', MOTIVO_SEM_CHEGADA, {
          somenteDe: 'AGENDADA',
          semEsperarAviso: true,
        });
        if (ok) cancelados++;
      } catch (e: any) {
        this.logger.warn(`Aviso de delivery ${a.id} sem chegada: ${e?.message ?? e}`);
      }
    }
    return cancelados;
  }

  /**
   * Atendimento da portaria (sem pedido de portão) parado há PARADO_PORTARIA_MS
   * (pelo updated_at): AUTORIZADA → CONCLUIDA ("Encerrado automaticamente");
   * RETIRADA_NA_PORTARIA → CANCELADA ("Encerrada sem retirada"); CHEGOU/AGUARDANDO_AUTORIZACAO → CANCELADA
   * com motivo "Sem resposta". Com pedido de portão valem as regras de 2 h do
   * portão; AGENDADA é de cancelarAvisosSemChegada. Chamado pela rotina
   * periódica (DeliveryPortaoService.tick), em lote, sem esperar card/aviso.
   * Sem a notificação comum (o card vai ao estado final). Devolve quantos mudaram; um que falha não impede os outros.
   */
  async encerrarParadosDaPortaria(): Promise<number> {
    const corte = new Date(this.agora() - PARADO_PORTARIA_MS);
    const lista = (await (this.prisma as any).deliveryAtendimentos.findMany({
      where: {
        id_pedido_portao: null,
        status: { in: Object.keys(DESTINO_PARADO_PORTARIA) },
        updated_at: { lte: corte },
      },
      select: { id: true, status: true, modo_entrega: true },
      orderBy: { id: 'asc' },
      take: LOTE_SEM_CHEGADA,
    })) as { id: number; status: DeliveryStatus; modo_entrega?: string | null }[];
    let mudados = 0;
    for (const a of lista) {
      const destino =
        a.status === 'AUTORIZADA' && a.modo_entrega === 'PORTARIA'
          ? DESTINO_AUTORIZADA_RETIRAR
          : DESTINO_PARADO_PORTARIA[a.status];
      if (!destino) continue;
      try {
        const ok = await this.transicionarPeloSistema(a.id, destino.status, destino.mensagem, {
          somenteDe: a.status,
          encerrarSemRetirada: destino.status === 'CANCELADA',
          semEsperarAviso: true,
          semNotificacaoComum: true,
        });
        if (ok) mudados++;
      } catch (e: any) {
        this.logger.warn(`Delivery ${a.id} parado na portaria: ${e?.message ?? e}`);
      }
    }
    return mudados;
  }

  /**
   * O pedido de portão do atendimento venceu sem resposta (rotina, consulta
   * da página, pedido novo da unidade ou resposta tarde do morador): o card
   * que pede a liberação vai ao estado final "Entregador não esperou" e
   * encerra. Melhor esforço; nunca rejeita.
   */
  async aoVencerPedidoPortao(idAtendimento: number): Promise<void> {
    if (!this.cardAoVivo) return;
    try {
      await this.cardAoVivo.entregadorNaoEsperou(await this.atendimentoParaCard(Number(idAtendimento)));
    } catch (e: any) {
      this.logger.warn(`Card ao vivo do delivery ${idAtendimento} (pedido vencido): ${e?.message ?? e}`);
    }
  }

  /** Chama o gancho do portão, se houver; nunca rejeita. */
  private async chamarGancho(registro: any, statusNovo: DeliveryStatus, quem: QuemMudou): Promise<void> {
    if (!this.ganchoPortao) return;
    try {
      await this.ganchoPortao.aoMudarStatus(
        { id: registro.id, origem: registro.origem ?? 'portaria', id_pedido_portao: registro.id_pedido_portao ?? null },
        statusNovo,
        quem,
      );
    } catch (e: any) {
      this.logger.warn(`Gancho do portão no delivery ${registro.id}: ${e?.message ?? e}`);
    }
  }

  /** Espera `p` no máximo TETO_AVISO_MS; passado o teto, ele segue em segundo plano. */
  private async comTeto(p: Promise<unknown>): Promise<void> {
    let teto: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      p,
      new Promise<void>((r) => {
        teto = setTimeout(r, TETO_AVISO_MS);
        (teto as any)?.unref?.();
      }),
    ]);
    if (teto) clearTimeout(teto);
  }

  /** Users.id de todos os vínculos do apartamento (qualquer tipo), sem repetir. */
  private async vinculosDaUnidade(idApartamento: number): Promise<number[]> {
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: idApartamento },
      select: { id_user: true },
    });
    return [...new Set((vinculos as any[]).map((v) => v.id_user).filter((id) => !!id))];
  }

  /** Pedido de portão ativo do atendimento (ou null). */
  private async pedidoAtivo(idPedido: number | null | undefined): Promise<any | null> {
    if (!idPedido) return null;
    return (this.prisma as any).deliveryPedidosPortao.findUnique({ where: { id: Number(idPedido) } });
  }

  /**
   * Quantos aparelhos (tokens distintos) receberam o pedido de autorização:
   * os dos moradores com vínculo na unidade — o criador incluído só se ainda
   * tiver vínculo — e os que estão com o card do atendimento aberto (inclui
   * o criador desvinculado que acompanha pelo card). Contado depois do aviso
   * (que espera no máximo TETO_AVISO_MS). Falha na contagem → null (a
   * resposta sai sem o campo).
   */
  private async aparelhosAvisados(idAtendimento: number, idApartamento: number): Promise<number | null> {
    try {
      const vinculos = await this.prisma.apartamentos_Users.findMany({
        where: { id_apto: idApartamento },
        select: { id_user: true, user: { select: { fcm_token: true } } },
      });
      const tokens = new Set<string>();
      for (const v of vinculos as any[]) if (v.user?.fcm_token) tokens.add(v.user.fcm_token);
      if (this.cardAoVivo) {
        const cards = await (this.prisma as any).cards_Ao_Vivo.findMany({
          where: { origem: 'delivery', id_pedido: Number(idAtendimento), encerrado_em: null },
          select: { fcm_token: true },
        });
        for (const c of cards as any[]) if (c.fcm_token) tokens.add(c.fcm_token);
      }
      return tokens.size;
    } catch (e: any) {
      this.logger.warn(`Contagem de quem recebeu o pedido do delivery: ${e?.message ?? e}`);
      return null;
    }
  }

  async listarEntregadores(idCondominio: number, busca: string | undefined, user: JwtPayload) {
    this.assertOperador(user, 'listar entregadores');
    await this.tenant.assertCondominio(Number(idCondominio), user);
    const lista = await (this.prisma as any).deliveryEntregadores.findMany({
      where: {
        id_condominio: Number(idCondominio),
        ...(busca?.trim() && { OR: [
          { nome: { contains: busca.trim() } }, { telefone: { contains: busca.trim() } }, { veiculos: { some: { placa: { contains: this.normalizarPlaca(busca) } } } },
          // Documento (gravado sem pontuação; a lista sai mascarada, então o CPF só se acha aqui): a partir de 3 dígitos.
          ...termosBuscaDocumento(busca).map((t) => ({ documento: { contains: t } })),
        ] }),
      },
      include: { veiculos: true },
      orderBy: { nome: 'asc' },
    });
    return (lista as any[]).map(entregadorMascarado);
  }

  async criarEntregador(dto: CriarEntregadorDto, user: JwtPayload) {
    // Pedido do dono (11/12): a portaria também cadastra (porteiro do console, ou funcionário do app
    // com "cadastrar visitante"). Bloquear/desbloquear continua só do síndico (atualizarEntregador).
    await this.assertCadastraEntregadores(Number(dto.id_condominio), user);
    // Documento mascarado (o que a lista devolve) nunca é digitado: ignora, como na API de visitantes.
    if (ehDocumentoMascarado(dto.documento)) dto = { ...dto, documento: undefined };
    if (!dto.nome?.trim()) throw new BadRequestException('Nome do entregador é obrigatório.');
    await this.tenant.assertCondominio(Number(dto.id_condominio), user);
    // Entregador novo não tem foto gravada: URL do bucket nunca é dele.
    await this.storage.exigirArquivoDoRegistro(dto.foto, []);
    return (this.prisma as any).$transaction(async (tx: any) => {
      const entregador = await tx.deliveryEntregadores.create({
        data: {
          id_condominio: Number(dto.id_condominio), nome: dto.nome.trim(), telefone: dto.telefone?.trim() || null,
          documento: this.normalizarDocumento(dto.documento) || null, plataforma: dto.plataforma?.trim() || null, foto: dto.foto || null,
        },
      });
      const veiculo = dto.veiculo
        ? await this.criarVeiculo(tx, entregador.id, entregador.id_condominio, dto.veiculo)
        : null;
      return entregadorMascarado({ ...entregador, veiculos: veiculo ? [veiculo] : [] });
    });
  }

  async atualizarEntregador(id: number, dto: AtualizarEntregadorDto, user: JwtPayload) {
    // Documento mascarado = "não mudou" (a tela reenvia o que recebeu da lista).
    if (ehDocumentoMascarado(dto.documento)) dto = { ...dto, documento: undefined };
    const gestor = this.ehGestorEntregadores(user);
    // Bloqueio é do síndico: a portaria não bloqueia, não desbloqueia nem mexe no motivo.
    if (!gestor && (dto.status !== undefined || dto.motivo_bloqueio !== undefined)) {
      throw new ForbiddenException('Acesso negado: bloquear ou desbloquear entregador exige síndico.');
    }
    const entregador = await (this.prisma as any).deliveryEntregadores.findUnique({
      where: { id: Number(id) },
      include: { veiculos: true },
    });
    if (!entregador) throw new NotFoundException(`Entregador ${id} não encontrado`);
    if (!gestor) {
      await this.assertCadastraEntregadores(entregador.id_condominio, user);
      // Renomear o bloqueado apagaria o rastro do bloqueio para quem atende.
      if (entregador.status === 'BLOQUEADO') {
        throw new ForbiddenException('Entregador bloqueado: só o síndico altera este cadastro.');
      }
    }
    await this.tenant.assertEntidade(entregador.id_condominio, user, `entregador #${id}`);
    if (dto.status === 'BLOQUEADO' && !dto.motivo_bloqueio?.trim()) {
      throw new BadRequestException('Bloqueio exige motivo.');
    }
    await this.storage.exigirArquivoDoRegistro(dto.foto, [entregador.foto]);
    try {
      return await (this.prisma as any).$transaction(async (tx: any) => {
        await tx.deliveryEntregadores.update({
          where: { id: Number(id) },
          data: {
            ...(dto.nome !== undefined && { nome: dto.nome.trim() }), ...(dto.telefone !== undefined && { telefone: dto.telefone.trim() || null }),
            ...(dto.documento !== undefined && { documento: this.normalizarDocumento(dto.documento) || null }), ...(dto.plataforma !== undefined && { plataforma: dto.plataforma.trim() || null }),
            ...(dto.foto !== undefined && { foto: dto.foto || null }), ...(dto.status !== undefined && { status: dto.status }),
            ...(dto.status === 'BLOQUEADO' && { motivo_bloqueio: dto.motivo_bloqueio!.trim() }), ...(dto.status === 'ATIVO' && { motivo_bloqueio: null }),
          },
        });

        if (dto.veiculo === null) {
          await tx.deliveryVeiculos.deleteMany({ where: { id_entregador: Number(id) } });
        } else if (dto.veiculo !== undefined) {
          const atual = entregador.veiculos?.[0];
          if (atual) {
            await tx.deliveryVeiculos.update({
              where: { id: atual.id },
              data: {
                tipo: dto.veiculo.tipo?.trim() || null,
                placa: dto.veiculo.placa ? this.normalizarPlaca(dto.veiculo.placa) : null,
                modelo: dto.veiculo.modelo?.trim() || null,
                cor: dto.veiculo.cor?.trim() || null,
              },
            });
          } else {
            await this.criarVeiculo(tx, Number(id), entregador.id_condominio, dto.veiculo);
          }
        }

        return entregadorMascarado(await tx.deliveryEntregadores.findUnique({
          where: { id: Number(id) },
          include: { veiculos: true },
        }));
      });
    } catch (erro: any) {
      if (erro instanceof ConflictException) throw erro;
      if (erro?.code === 'P2002') throw new ConflictException('Placa já cadastrada neste condomínio.');
      throw erro;
    }
  }

  /**
   * Pedido do dono (11/12): entregador que chegou SEM aviso do morador. A portaria registra o
   * atendimento da unidade já em CHEGOU (origem 'portaria', sem dono) e segue o fluxo de sempre:
   * pedir autorização → autorizada/recusada → concluída/retirada. Quem registrou fica no evento.
   * Abre o card dos moradores da unidade, como o "Chegou" do aviso.
   */
  async registrarNaPortaria(dto: RegistrarEntregaPortariaDto, user: JwtPayload) {
    const idCondominio = Number(dto.id_condominio);
    const idApartamento = Number(dto.id_apartamento);
    await this.tenant.assertOperadorCom(idCondominio, 'cadastrar_visitante', user, 'registrar entrega na portaria');
    await this.tenant.assertCondominio(idCondominio, user);
    if (!dto.id_entregador || !Number(dto.id_entregador)) {
      throw new BadRequestException('Escolha ou cadastre o entregador.');
    }
    const apartamento = await this.prisma.apartamentos.findUnique({ where: { id: idApartamento }, select: { id_condominio: true } });
    if (!apartamento || apartamento.id_condominio !== idCondominio) {
      throw new ForbiddenException('Unidade não pertence a este condomínio.');
    }
    const entregador = await this.assertEntregadorDoCondominio(Number(dto.id_entregador), idCondominio);
    if (entregador.status === 'BLOQUEADO') {
      throw new ConflictException('Entregador bloqueado pelo síndico: não pode fazer entregas. Escolha outro entregador.');
    }
    const observacao = (dto.observacao ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const plataforma = dto.plataforma?.trim() || entregador.plataforma?.trim() || null;
    const idChamada = dto.id_chamada_interfone ? Number(dto.id_chamada_interfone) : null;
    if (idChamada) await this.assertChamadaDoFacialLivre(idChamada, idCondominio);

    // Dono (12/12): o aviso que o morador já abriu para a unidade não é duplicado — a chegada
    // registrada pela portaria entra nele, com as mesmas janelas do QR do portão e do interfone.
    // Onda final (M8): outro registro ligou a mesma chamada entre a conferência e a gravação (índice único) →
    // o mesmo 400 da chamada inválida (o console reenvia sem a chamada).
    const corridaNaChamada = (e: any): never => {
      if (idChamada && e?.code === 'P2002') throw new BadRequestException(MSG_CHAMADA_INVALIDA);
      throw e;
    };
    const juntado = await this.juntarNoAvisoDoMorador(idCondominio, idApartamento, entregador, plataforma, observacao, user, idChamada).catch(corridaNaChamada);
    if (juntado) {
      return { ...(await this.respostaComEventos(juntado)), juntado_ao_aviso: true };
    }

    const atendimento = await (this.prisma as any).$transaction(async (tx: any) => {
      const a = await tx.deliveryAtendimentos.create({
        data: {
          id_condominio: idCondominio,
          id_apartamento: idApartamento,
          id_morador_user: null,
          origem: 'portaria',
          id_entregador: entregador.id,
          estabelecimento: plataforma,
          nome_entregador: entregador.nome ?? null,
          telefone_entregador: entregador.telefone ?? null,
          modo_entrega: dto.modo_entrega === 'PORTARIA' ? 'PORTARIA' : 'UNIDADE',
          status: 'CHEGOU',
          chegou_em: new Date(),
          ...(idChamada ? { id_chamada_interfone: idChamada } : {}),
        },
      });
      const mensagem = observacao ? `${MSG_REGISTRADA_NA_PORTARIA}: ${observacao}` : MSG_REGISTRADA_NA_PORTARIA;
      await this.registrarEvento(tx, a.id, null, 'CHEGOU', user, mensagem);
      return a;
    }).catch(corridaNaChamada);
    const aviso = this.avisarMorador(atendimento, 'CHEGOU', false, false).catch((e: any) =>
      this.logger.warn(`Aviso do delivery ${atendimento.id} (registrado na portaria): ${e?.message ?? e}`),
    );
    await this.comTeto(aviso);
    return this.respostaComEventos(atendimento);
  }

  /**
   * A chamada do facial a que a entrega da portaria será ligada: existe, é do mesmo condomínio, é de
   * facial, tem até 2 h e nenhum atendimento do Delivery já a usa. Senão 400, sem gravar nada.
   */
  private async assertChamadaDoFacialLivre(idChamada: number, idCondominio: number): Promise<void> {
    const invalida = () => new BadRequestException(MSG_CHAMADA_INVALIDA);
    const c: any = await (this.prisma as any).interfone_Chamadas.findUnique({
      where: { id: idChamada },
      select: { id: true, id_condominio: true, tipo: true, created_at: true },
    });
    const criada = c?.created_at ? new Date(c.created_at).getTime() : NaN;
    if (!c || c.id_condominio !== idCondominio || !TIPOS_CHAMADA_FACIAL.includes(c.tipo) || !(criada >= this.agora() - CHAMADA_MAX_IDADE_MS)) {
      throw invalida();
    }
    const usada = await (this.prisma as any).deliveryAtendimentos.findFirst({ where: { id_chamada_interfone: idChamada }, select: { id: true } });
    if (usada) throw invalida();
  }

  /**
   * Aviso AGENDADA da unidade, recente e compatível com a plataforma (mesma regra do QR do portão e
   * do interfone), vira CHEGOU com o entregador escolhido pela portaria. A instrução e a empresa
   * escritas pelo morador ficam. Sem aviso que sirva (ou perdendo a corrida 3 vezes) → null.
   */
  private async juntarNoAvisoDoMorador(
    idCondominio: number,
    idApartamento: number,
    entregador: any,
    plataforma: string | null,
    observacao: string,
    user: JwtPayload,
    idChamada: number | null = null,
  ): Promise<any | null> {
    const db = (this.prisma as any).deliveryAtendimentos;
    const agoraMs = this.agora();
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const candidatos = ((await db.findMany({
        where: {
          id_condominio: idCondominio,
          id_apartamento: idApartamento,
          status: { in: [...REAPROVEITA_NA_CHEGADA] },
          id_pedido_portao: null,
          pedidosPortao: { none: {} },
          id_chamada_interfone: null,
          created_at: { gte: new Date(agoraMs - AVISO_REAPROVEITA_MS) },
          OR: [
            { previsao_em: null },
            { previsao_em: { gte: new Date(agoraMs - PREVISAO_TOLERANCIA_MS), lte: new Date(agoraMs + PREVISAO_TOLERANCIA_MS) } },
          ],
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: 20,
      })) ?? []) as any[];
      const escolhido = candidatos
        .map((a) => ({ a, nota: compatibilidadeComAviso(a.estabelecimento, plataforma) }))
        .filter((x) => x.nota > 0)
        .sort((x, y) => y.nota - x.nota)[0]?.a;
      if (!escolhido) return null;
      const agora = new Date();
      const mensagem = observacao ? `${MSG_CHEGADA_NA_PORTARIA}: ${observacao}` : MSG_CHEGADA_NA_PORTARIA;
      const gravou = await (this.prisma as any).$transaction(async (tx: any) => {
        const r = await tx.deliveryAtendimentos.updateMany({
          where: { id: escolhido.id, status: 'AGENDADA', id_pedido_portao: null, id_chamada_interfone: null },
          data: {
            status: 'CHEGOU',
            chegou_em: agora,
            id_entregador: entregador.id,
            nome_entregador: entregador.nome ?? escolhido.nome_entregador ?? null,
            telefone_entregador: entregador.telefone ?? escolhido.telefone_entregador ?? null,
            ...(!escolhido.estabelecimento && plataforma ? { estabelecimento: plataforma } : {}),
            ...(idChamada ? { id_chamada_interfone: idChamada } : {}),
          },
        });
        if (r.count !== 1) return false;
        await this.registrarEvento(tx, escolhido.id, 'AGENDADA', 'CHEGOU', user, mensagem);
        return true;
      });
      if (!gravou) continue;
      const atualizado = await db.findUnique({ where: { id: escolhido.id } });
      const aviso = this.avisarMorador(atualizado, 'CHEGOU', false, false).catch((e: any) =>
        this.logger.warn(`Aviso do delivery ${escolhido.id} (chegada na portaria): ${e?.message ?? e}`),
      );
      await this.comTeto(aviso);
      return atualizado;
    }
    return null;
  }

  private async respostaComEventos(atendimento: any) {
    try {
      const [comEventos] = await this.comPapelNosEventos([
        {
          ...atendimento,
          eventos: await (this.prisma as any).deliveryEventos.findMany({
            where: { id_atendimento: atendimento.id },
            orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
          }),
        },
      ]);
      return comEventos;
    } catch (e: any) {
      this.logger.warn(`Resposta do delivery ${atendimento.id} sem eventos: ${e?.message ?? e}`);
      return atendimento;
    }
  }

  // Simplificação intencional: Brasília fixa em -03:00 (o país não usa horário de verão desde 2019).
  /** Intervalo em datas locais (America/Sao_Paulo, -03:00 fixo); padrão: últimos 30 dias. */
  private periodo(de?: string, ate?: string) {
    for (const s of [de, ate]) {
      if (!s) continue;
      const d = new Date(`${s}T00:00:00Z`);
      if (!DATA_ISO.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
        throw new BadRequestException('Datas devem estar no formato AAAA-MM-DD.');
      }
    }
    const hojeLocal = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    const fim = ate || hojeLocal;
    const inicio = de || new Date(Date.parse(`${fim}T00:00:00Z`) - 29 * DIA_MS).toISOString().slice(0, 10);
    const gte = new Date(`${inicio}T00:00:00-03:00`);
    const lte = new Date(`${fim}T23:59:59.999-03:00`);
    if (Number.isNaN(gte.getTime()) || Number.isNaN(lte.getTime()) || gte > lte) {
      throw new BadRequestException('Período inválido.');
    }
    return { de: inicio, ate: fim, gte, lte };
  }

  private async assertApartamentoDoMorador(idApartamento: number, idCondominio: number, idMorador: number) {
    const apartamento = await this.prisma.apartamentos.findUnique({ where: { id: idApartamento }, select: { id_condominio: true } });
    if (!apartamento || apartamento.id_condominio !== idCondominio) throw new ForbiddenException('Apartamento não pertence ao condomínio informado.');
    const vinculo = await this.prisma.apartamentos_Users.findFirst({ where: { id_apto: idApartamento, id_user: idMorador }, select: { id: true } });
    if (!vinculo) throw new ForbiddenException('Morador não possui vínculo com este apartamento.');
  }

  private async assertEntregadorDoCondominio(idEntregador: number, idCondominio: number) {
    const entregador = await (this.prisma as any).deliveryEntregadores.findUnique({ where: { id: idEntregador } });
    if (!entregador || entregador.id_condominio !== idCondominio) throw new ForbiddenException('Entregador não pertence ao condomínio deste atendimento.');
    return entregador;
  }

  private async registrarEvento(db: any, idAtendimento: number, anterior: DeliveryStatus | null, novo: DeliveryStatus, autor: AutorEvento, mensagem?: string) {
    const sistema = 'sistema' in autor ? autor.sistema : null;
    const user = autor as JwtPayload;
    return db.deliveryEventos.create({
      data: {
        id_atendimento: idAtendimento,
        status_anterior: anterior,
        status_novo: novo,
        id_usuario_autor: sistema ? null : idUsuarioDoToken(user),
        autor_nome: sistema ?? user.nome ?? user.user?.name ?? null,
        mensagem: mensagem?.trim() || null,
      },
    });
  }

  /**
   * Avisa o morador da mudança: card ao vivo (spec
   * 2026-11-13-card-ao-vivo-delivery) e, para quem não tem o card, a
   * notificação de hoje. CHEGOU abre o card, que já manda a notificação de
   * hoje aos aparelhos sem card. O card é melhor esforço: falhou, segue a
   * notificação de hoje.
   */
  private async avisarMorador(
    registro: any,
    statusNovo: DeliveryStatus,
    acaoDoMorador: boolean,
    respostaDoMorador: boolean,
    motivo?: string,
    /** Nome do outro morador que respondeu ao pedido (null: foi o criador ou a portaria). */
    outroRespondeu: string | null = null,
    opts: { semNotificacaoComum?: boolean; engano?: boolean } = {},
  ) {
    // Encerrada sem retirada pela rotina do portão (2 h): o card some sem dizer nada, então o aviso vai a todos.
    // Pela rotina de 24 h da portaria (semNotificacaoComum) só o card vai ao estado final, sem push.
    const semRetirada = statusNovo === 'CANCELADA' && motivo?.trim() === MOTIVO_ENCERRADA_SEM_RETIRADA && !opts.semNotificacaoComum;
    const notificavel =
      semRetirada ||
      (!opts.semNotificacaoComum &&
      !respostaDoMorador &&
      (['CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'CONCLUIDA', 'RECUSADA', 'RETIRADA_NA_PORTARIA'].includes(statusNovo) ||
        // Cancelamento pela portaria; o do próprio morador não volta a ele.
        (statusNovo === 'CANCELADA' && !acaoDoMorador)));
    // Sem dono (autoatendimento do portão): o card acompanha em todos os vínculos.
    const dono: number | null = registro.id_morador_user ?? null;
    let cobertos = new Set<string>();
    let viaCard = false;
    if (this.cardAoVivo) {
      try {
        const atendimento = await this.atendimentoParaCard(registro.id);
        // Só vínculos ATUAIS (o dono que se mudou não recebe o card). Com dono,
        // o card vai só a ele, também no pedido do portão: os cards dos outros
        // foram fechados quando ele respondeu e não reabrem.
        const vinculos = await this.vinculosDaUnidade(registro.id_apartamento);
        const destinos: number | number[] | null = dono ? (vinculos.includes(dono) ? dono : null) : vinculos.length ? vinculos : null;
        if (destinos === null) {
          // sem destino: nada a abrir; o aviso comum (que também confere o vínculo) segue abaixo
        } else if (statusNovo === 'CHEGOU') {
          await this.cardAoVivo.abrirDelivery(atendimento, destinos);
          viaCard = true;
        } else {
          // "Você" no card vale pela unidade: outro morador respondendo também conta.
          const r = await this.cardAoVivo.atualizarDelivery(atendimento, destinos, {
            voceRespondeu: acaoDoMorador,
          });
          cobertos = r.cobertos;
          // Card reaberto: ele mesmo já avisou quem não tem card.
          viaCard = !!r.abriu;
        }
      } catch (e: any) {
        this.logger.warn(`Card ao vivo do delivery ${registro.id}: ${e?.message ?? e}`);
      }
    }
    // Pedido de autorização: os outros moradores da unidade também podem responder.
    // Sem dono, todos já foram avisados acima.
    if (statusNovo === 'AGUARDANDO_AUTORIZACAO' && dono) {
      await this.notificarOutrosDaUnidade(registro.id_apartamento, dono, registro.id, registro.id_condominio).catch((e: any) =>
        this.logger.warn(`Aviso do delivery ${registro.id} aos outros moradores: ${e?.message ?? e}`),
      );
    }
    // Resposta de outro morador: quem criou recebe a notificação dizendo quem
    // respondeu, mesmo com card (o card só diz "Você", pela unidade).
    if (outroRespondeu && dono) {
      const texto = statusNovo === 'AUTORIZADA'
        ? `${outroRespondeu} autorizou a subida do entregador.`
        : statusNovo === 'RETIRADA_NA_PORTARIA'
          ? `${outroRespondeu} vai buscar a entrega na portaria.`
          : `${outroRespondeu} recusou a entrega.`;
      await this.notificarMorador(registro.id_apartamento, dono, statusNovo, registro.id, motivo, new Set(), texto, registro.id_condominio);
      return;
    }
    // Cancelamento por engano segue a mesma regra: o card só some, então o texto fixo vai a todos, inclusive a quem tem card.
    const textoFixo = semRetirada || !!opts.engano;
    if (!notificavel || (viaCard && !textoFixo)) return;
    await this.notificarMorador(registro.id_apartamento, dono, statusNovo, registro.id, motivo, textoFixo ? new Set() : cobertos, opts.engano ? MSG_REGISTRO_ENGANO : undefined, registro.id_condominio);
  }

  /** O atendimento no formato do card (unidade e entregador com a foto). */
  private async atendimentoParaCard(id: number): Promise<AtendimentoCard> {
    const a = await (this.prisma as any).deliveryAtendimentos.findUnique({
      where: { id: Number(id) },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
        entregador: { select: { nome: true, plataforma: true, foto: true } },
      },
    });
    // Pedido do entregador no portão: nome, plataforma e selfie vêm dele.
    const pedido = await this.pedidoAtivo(a.id_pedido_portao);
    if (pedido) {
      return {
        id: a.id,
        status: a.status,
        estabelecimento: a.estabelecimento ?? null,
        chegou_em: a.chegou_em ?? null,
        autorizado_em: a.autorizado_em ?? null,
        recusado_em: a.recusado_em ?? null,
        concluido_em: a.concluido_em ?? null,
        motivo: a.motivo ?? null,
        bloco: a.apartamento?.bloco ?? null,
        apto: a.apartamento?.apto ?? null,
        entregadorNome: pedido.nome ?? null,
        entregadorPlataforma: pedido.plataforma ?? null,
        fotoEntregador: pedido.foto ?? null,
        portao: pedido.status === 'pendente',
        idCondominio: a.id_condominio ?? null,
      };
    }
    return {
      id: a.id,
      status: a.status,
      estabelecimento: a.estabelecimento ?? null,
      chegou_em: a.chegou_em ?? null,
      autorizado_em: a.autorizado_em ?? null,
      recusado_em: a.recusado_em ?? null,
      concluido_em: a.concluido_em ?? null,
      motivo: a.motivo ?? null,
      bloco: a.apartamento?.bloco ?? null,
      apto: a.apartamento?.apto ?? null,
      entregadorNome: a.entregador?.nome ?? a.nome_entregador ?? null,
      entregadorPlataforma: a.entregador?.plataforma ?? null,
      fotoEntregador: a.entregador?.foto ?? null,
      idCondominio: a.id_condominio ?? null,
    };
  }

  /** A notificação de hoje; não vai ao aparelho que já acompanha pelo card (`cobertos`). */
  private async notificarMorador(
    idApartamento: number,
    /** null = atendimento sem dono (autoatendimento): todos os vínculos da unidade. */
    idMorador: number | null,
    status: DeliveryStatus,
    idAtendimento: number,
    motivo?: string,
    cobertos: Set<string> = new Set(),
    texto?: string,
    /** Vai no `data` do push (F9): o app abre o delivery no condomínio certo. */
    idCondominio?: number | null,
  ) {
    const dados = dadosPushDelivery(idAtendimento, status, idCondominio);
    if (idMorador == null) {
      const vinculos = await this.prisma.apartamentos_Users.findMany({
        where: { id_apto: idApartamento },
        select: { id_user: true, user: { select: { fcm_token: true } } },
      });
      const tokens = new Set<string>();
      for (const v of vinculos as any[]) if (v.user?.fcm_token && !cobertos.has(v.user.fcm_token)) tokens.add(v.user.fcm_token);
      for (const token of tokens) {
        await this.notifications.sendPushNotification(token, 'Delivery', texto ?? mensagemDelivery(status, motivo), dados);
      }
      return;
    }
    const vinculo = await this.prisma.apartamentos_Users.findFirst({ where: { id_apto: idApartamento, id_user: idMorador }, include: { user: { select: { fcm_token: true } } } });
    const token = vinculo?.user?.fcm_token ?? '';
    if (token && cobertos.has(token)) return;
    await this.notifications.sendPushNotification(token, 'Delivery', texto ?? mensagemDelivery(status, motivo), dados);
  }

  /** A notificação de hoje do pedido de autorização aos outros moradores da unidade (um token por usuário). */
  private async notificarOutrosDaUnidade(
    idApartamento: number,
    idCriador: number,
    idAtendimento: number,
    idCondominio?: number | null,
  ) {
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: idApartamento },
      select: { id_user: true, user: { select: { fcm_token: true } } },
    });
    const doCriador = (vinculos as any[]).find((v) => v.id_user === idCriador)?.user?.fcm_token;
    const tokens = new Set<string>();
    for (const v of vinculos as any[]) {
      const token = v.user?.fcm_token;
      if (v.id_user === idCriador || !token || token === doCriador) continue;
      tokens.add(token);
    }
    const status: DeliveryStatus = 'AGUARDANDO_AUTORIZACAO';
    for (const token of tokens) {
      await this.notifications.sendPushNotification(token, 'Delivery', mensagemDelivery(status), dadosPushDelivery(idAtendimento, status, idCondominio));
    }
  }

  /** Pares "apartamento:usuário" com vínculo, só para os autores de eventos que podem ser do morador (uma consulta). */
  private async vinculosDosAutores(linhas: any[]): Promise<Set<string>> {
    const aptos = new Set<number>();
    const users = new Set<number>();
    for (const a of linhas) {
      for (const e of a.eventos ?? []) {
        if (e.id_usuario_autor != null && transicaoDoMorador(e)) {
          aptos.add(a.id_apartamento);
          users.add(e.id_usuario_autor);
        }
      }
    }
    if (!aptos.size) return new Set();
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: { in: [...aptos] }, id_user: { in: [...users] } },
      select: { id_apto: true, id_user: true },
    });
    return new Set(vinculos.map((v: any) => `${v.id_apto}:${v.id_user}`));
  }

  private async temVinculoNaUnidade(idApartamento: number, idUser: number) {
    const vinculo = await this.prisma.apartamentos_Users.findFirst({ where: { id_apto: idApartamento, id_user: idUser }, select: { id: true } });
    return !!vinculo;
  }

  private async criarVeiculo(db: any, idEntregador: number, idCondominio: number, veiculo: { tipo?: string; placa?: string; modelo?: string; cor?: string }) {
    try {
      return await db.deliveryVeiculos.create({ data: { id_entregador: idEntregador, id_condominio: idCondominio, tipo: veiculo.tipo?.trim() || null, placa: veiculo.placa ? this.normalizarPlaca(veiculo.placa) : null, modelo: veiculo.modelo?.trim() || null, cor: veiculo.cor?.trim() || null } });
    } catch (erro: any) {
      if (erro?.code === 'P2002') throw new ConflictException('Placa já cadastrada neste condomínio.');
      throw erro;
    }
  }

  private normalizarPlaca(placa: string) { return placa.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  /** CPF/RG do entregador sem pontuação nem espaço ("529.982.247-25" → "52998224725"): a busca acha por dígitos. */
  private normalizarDocumento(doc: string | null | undefined) { return (doc ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  private paraMorador(atendimento: any) {
    const {
      id_condominio: _idCondominio,
      id_apartamento: _idApartamento,
      id_morador_user: _idMorador,
      id_entregador: _idEntregador,
      id_pedido_portao: _idPedidoPortao,
      ...seguro
    } = atendimento;
    return seguro;
  }
  private idUsuario(user: JwtPayload) { const id = idUsuarioDoToken(user); if (!id) throw new ForbiddenException('Sessão sem usuário válido.'); return id; }
  private assertOperador(user: JwtPayload, contexto: string) { if (!isOperador(user)) throw new ForbiddenException(`Acesso negado: ${contexto} exige operador.`); }
  /** Síndico ou administrador do CRM: gere entregadores (inclusive o bloqueio). */
  private ehGestorEntregadores(user: JwtPayload): boolean {
    // varredura 30/11: só o papel do token decide. O turno do porteiro é texto livre
    // (alguém cadastrado com turno 'Admin' virava gestor de entregadores).
    const papel = String(user?.typeAccess ?? user?.user?.typeAccess ?? user?.role ?? '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    // M1: só papéis que algum emissor gera de verdade (o CRM assina role 'crm_admin').
    const papeisGestores = ['crm_admin'];
    return isSindicoEstrito(user) || papeisGestores.includes(papel);
  }

  /** Cadastro e edição dos dados do entregador: gestor, ou operador da portaria com "cadastrar visitante". */
  private async assertCadastraEntregadores(idCondominio: number, user: JwtPayload): Promise<void> {
    if (this.ehGestorEntregadores(user)) return;
    await this.tenant.assertOperadorCom(idCondominio, 'cadastrar_visitante', user, 'cadastrar entregador');
  }
}
