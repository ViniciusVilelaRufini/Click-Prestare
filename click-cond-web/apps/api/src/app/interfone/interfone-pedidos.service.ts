import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { executarComLock } from '../common/lock-distribuido';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { StorageService } from '../common/storage/storage.service';
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService, PEDIDO_JANELA_MS, PEDIDO_TETO_MS, chamadaNaJanelaDoPedido, segundoCheio } from './interfone-acoes.service';
import { InterfonePushService } from './interfone-push.service';
import { VozControleClient } from './voz-controle.client';
import { AVISO_BLOQUEIO, InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import { adquirirJanela } from './estado-interfone';
import { pedeDeixarNaPortaria } from '../common/entrega-interfone';
import { mascararDocumento } from '../common/auditoria-redacao.util';
import { mascararDocumentosNoTexto } from './documento-no-texto';
import { motivoComSelo } from './selo-convite';
import { lerPorteiros } from './porteiros-facial';

/**
 * Auditoria 01/12 (B13): o documento dito pelo visitante vai ao celular do morador mascarado
 * (CPF "***.***.*XX-XX", outro "***" + últimos dígitos). O inteiro fica só no servidor (cadastro ao autorizar).
 */
export function documentoParaOApp(doc: string | null | undefined): string | null {
  return doc ? mascararDocumento(doc) : null;
}

/** Trava do `criar` por chamada entre as instâncias: vence nisto se o processo morrer no meio. */
const CRIAR_TRAVA_MS = 30_000;
/** Quanto o segundo `criar` (na outra instância) espera o primeiro terminar antes do 409. */
const CRIAR_ESPERA_MS = 8_000;

export type DecisaoPedido = 'autorizar' | 'negar';
const DECISOES: readonly string[] = ['autorizar', 'negar'];
/** Respostas de um toque na tela do pedido (o morador também pode escrever um texto curto). */
export const MENSAGENS_RAPIDAS = ['Já desço', 'Deixe na portaria', 'Volte mais tarde'] as const;
export const TIPOS_PEDIDO = ['visita', 'entrega', 'servico', 'outro'] as const;
export type TipoPedido = (typeof TIPOS_PEDIDO)[number];
/** Tipos em que autorizar também cadastra o visitante; entrega e outro só abrem o portão uma vez. */
export const TIPOS_QUE_CADASTRAM: readonly TipoPedido[] = ['visita', 'servico'];
export const ORIGENS_PEDIDO = ['central', 'ia'] as const;
export type OrigemPedido = (typeof ORIGENS_PEDIDO)[number];
export const MENSAGEM_PEDIDO_MAX = 120;
/** Pedidos por chamada (qualquer estado): o 4º → 409 `limite_pedidos`. */
export const PEDIDOS_POR_CHAMADA_MAX = 3;
/** Rotina que expira os pedidos pendentes que ninguém pode mais responder. */
const VENCIDOS_VERIFICA_MS = 30_000;
/** De quanto em quanto tempo a rotina reconfere se algum condomínio contrata a central (sem nenhum, ela pula). */
const CENTRAL_RECONFERE_MS = 5 * 60_000;
const VENCIDOS_POR_VEZ = 100;
const NOME_MAX = 120;
const MOTIVO_MAX = 255;
const DOCUMENTO_MAX = 50;
const EMPRESA_MAX = 120;
/** Interfone_Pedidos.consentimento_prova (VARCHAR 500). */
const PROVA_MAX = 500;
/** Log das funções de fora da classe (o mesmo contexto do serviço). */
const logPedidos = new Logger('InterfonePedidosService');

export type EstadoPedido = 'pendente' | 'autorizado' | 'negado' | 'expirado';

/** O pedido como a portaria virtual vê (`ia/pedido`): sem quem respondeu, sem alcance. */
export interface SituacaoPedidoIa {
  estado: 'nenhum' | EstadoPedido;
  mensagem: string | null;
  portao_aberto: boolean;
  /** O visitante foi cadastrado (Pessoas + Visitas até 23:59) quando o morador autorizou. */
  cadastrado: boolean;
}

/** Alerta de pessoa bloqueada (sem o nome de ninguém): uma vez por chamada, nesta janela (C01, 12/12). */
const ALERTA_BLOQUEIO_JANELA_MS = 15 * 60_000;
const MOTIVO_BLOQUEIO_NO_AUTORIZAR =
  'pessoa possivelmente bloqueada no portão (nome ou documento parecido); o morador tentou autorizar e o portão não abriu';
const MOTIVO_BLOQUEIO_NO_TOQUE =
  'pessoa possivelmente bloqueada no portão (nome ou documento parecido); a portaria virtual não chamou o morador nem o plantão (emergência toca com o aviso)';

/** Espera antes de repetir o aviso à IA que o serviço de voz recusou (agente ainda abrindo). */
const AVISO_IA_NOVA_TENTATIVA_MS = 1500;
/** 14/12 (spec 2026-12-14-ia-convite-pin): quem autorizou o pedido do convidado que disse o PIN certo. */
export const ROTULO_CONVITE_PIN = 'Convite (PIN)';

import { textoAvisoIa } from './aviso-ia';
import type { DadosEntrada } from './token-voz';
import { CardAoVivoService } from '../card-ao-vivo/card-ao-vivo.service';
export { mensagemComoDado, textoAvisoIa } from './aviso-ia';

/** O pedido como o app do morador, o console e a central o veem. */
export interface PedidoResumo {
  id: number;
  estado: EstadoPedido;
  nome_falado: string;
  motivo: string | null;
  tipo: string;
  mensagem: string | null;
  respondido_por_nome: string | null;
  /** ISO 8601. */
  respondido_em: string | null;
  /** O portão abriu depois da autorização (pelo pedido ou, se ele falhou, por quem atendeu). */
  portao_aberto: boolean;
  /**
   * Só para o console e a central: aparelhos que o push alcançou (com a tela do pedido / antigos,
   * que só receberam "Atualize o app"). Null até o push sair.
   */
  alcance?: { apps: number; antigos: number } | null;
  /**
   * Só no app do morador da unidade (nunca nas salas nem na IA): autorizar também cadastra o
   * visitante até 23:59 (pedido da portaria virtual), com o documento e a empresa que ele disse.
   */
  cadastrar?: boolean;
  documento?: string | null;
  empresa?: string | null;
  /**
   * Só no app do morador: o visitante autorizou o rosto no facial (true), não autorizou (false: o
   * cadastro sai só com o PIN) ou não foi perguntado (null).
   */
  consentimento_rosto?: boolean | null;
  /**
   * Achado C16 (12/12): o documento dito confere com um convite de hoje desta unidade (temConviteHoje). Campo
   * próprio, calculado pelo servidor — nunca texto no motivo, que é livre e o visitante poderia imitar.
   */
  esperado_hoje?: boolean;
  /** Só no app do morador, com esperado_hoje: o motivo sem o selo que o servidor pôs na frente (selo-convite.ts). */
  motivo_sem_selo?: string | null;
  /** Só na resposta ao morador que autorizou: o portão abriu, mas o visitante não foi cadastrado. */
  cadastro_recusado?: 'pessoa_bloqueada' | null;
  /**
   * Só na resposta ao morador que tocou em Autorizar (leva 2, B1): o visitante se parece com uma
   * pessoa bloqueada — o pedido foi negado e o portão NÃO abriu. `aviso` é a frase para mostrar.
   */
  bloqueio?: 'pessoa_bloqueada' | null;
  aviso?: string | null;
  /**
   * Só na resposta ao morador que autorizou (rodada 2, revisão I1): o visitante já tinha entrado pelo
   * PIN ou pelo rosto do convite enquanto o pedido esperava — o portão NÃO abriu de novo.
   */
  ja_entrou?: boolean;
}

export interface EntradaPedido {
  idChamada: number;
  idApartamento: number;
  nome: string;
  motivo?: string | null;
  tipo: TipoPedido;
  origem: OrigemPedido;
  /**
   * Portaria virtual (decisão do dono de 28/11): documento dito pelo visitante (opcional,
   * confirmado em voz), empresa/serviço e se autorizar também cadastra a visita (Pessoas + Visitas
   * até 23:59 — feito ao autorizar). Inteiro, só no pedido (servidor); ao celular do morador (push e
   * resumo do app) vai mascarado (auditoria 01/12 B13); não sai no resumo das salas nem para a IA.
   */
  documento?: string | null;
  empresa?: string | null;
  cadastrar?: boolean;
  /**
   * Portaria virtual, visita/serviço (LGPD): o próprio visitante autorizou, por voz, o rosto no
   * facial e disse ter 18 anos ou mais. Sem o `true`, o cadastro ao autorizar sai sem foto (só PIN).
   * Não perguntado (central, entrega, outro) → null.
   */
  consentimentoRosto?: boolean | null;
  /**
   * C06 (12/12): prova do sim ao rosto conferida pela voz (JSON {versao, rosto, idade}, falas
   * mascaradas). Só com `consentimentoRosto` true; o Autorizar a grava com a declaração.
   */
  consentimentoProva?: string | null;
  /**
   * Portaria virtual (10/12): o nome como foi ouvido, quando `nome` é a grafia do cadastro achado pelo
   * CPF. Só o servidor usa (bloqueio, vínculo, rosto); o app, o console e a central veem `nome`.
   */
  nomeOuvido?: string | null;
  /** Portaria virtual (C16, 12/12): o selo "esperado hoje" (convite de hoje conferido pelo documento). */
  esperadoHoje?: boolean;
  /**
   * 14/12 (spec 2026-12-14-ia-convite-pin): o convidado disse o PIN certo do convite — o pedido vai ser autorizado
   * pelo convite (`autorizarPeloConvite`), então NÃO sai o push do pedido aos moradores (só da portaria virtual).
   */
  semAviso?: boolean;
}

const INCLUDE_PEDIDO = {
  chamada: { select: { estado: true, encerrada_em: true, porta_aberta_em: true, created_at: true, porteiros_ids: true } },
  condominio: { select: { central_contratada: true } },
  apartamento: { select: { apto: true, bloco: true } },
} as const;

type ChamadaDoPedido = {
  estado: string;
  encerrada_em: Date | null;
  porta_aberta_em: Date | null;
  created_at: Date;
  /** Porteiros escolhidos do facial (porteiros-facial.ts): o `interfone:pedido` vai só às salas deles. */
  porteiros_ids?: string | null;
};
type LinhaPedido = {
  id: number;
  id_chamada: number;
  id_condominio: number;
  id_apartamento: number;
  nome_falado: string;
  motivo: string | null;
  tipo: string;
  estado: string;
  mensagem: string | null;
  respondido_por_nome: string | null;
  respondido_em: Date | null;
  alcance_apps?: number | null;
  alcance_antigos?: number | null;
  cadastrar?: number | null;
  id_visita?: number | null;
  documento?: string | null;
  empresa?: string | null;
  consentimento_rosto?: number | null;
  esperado_hoje?: number | null;
};

function conflito(motivo: string, message: string): ConflictException {
  return new ConflictException({ statusCode: 409, motivo, message });
}

/** 14/12: outro morador assumiu a conversa da portaria virtual e é o dono do pedido. */
function assumidoPorOutro(): ConflictException {
  return conflito('pedido_assumido', 'Outro morador assumiu esta conversa.');
}

function invalido(motivo: string, message: string): BadRequestException {
  return new BadRequestException({ statusCode: 400, motivo, message });
}

function primeiroNome(v: string | null | undefined): string | null {
  const p = String(v ?? '').trim().split(/\s+/)[0];
  return p ? p.slice(0, 60) : null;
}

/** Nome, motivo, tipo e origem do pedido: 400 antes de qualquer consulta. */
function normalizarEntrada(e: EntradaPedido) {
  const nome = typeof e?.nome === 'string' ? e.nome.trim().slice(0, NOME_MAX) : '';
  if (!nome) throw invalido('nome_obrigatorio', 'Informe o nome de quem está no portão.');
  const tipo = typeof e?.tipo === 'string' ? e.tipo.trim() : '';
  if (!(TIPOS_PEDIDO as readonly string[]).includes(tipo)) throw invalido('tipo_invalido', 'Tipo do pedido inválido.');
  if (!(ORIGENS_PEDIDO as readonly string[]).includes(e?.origem)) throw invalido('origem_invalida', 'Origem do pedido inválida.');
  const motivo = typeof e?.motivo === 'string' ? e.motivo.trim().slice(0, MOTIVO_MAX) || null : null;
  if (!Number.isInteger(e?.idChamada) || e.idChamada <= 0) throw invalido('chamada_invalida', 'Chamada inválida.');
  if (!Number.isInteger(e?.idApartamento) || e.idApartamento <= 0) throw invalido('unidade_obrigatoria', 'Escolha a unidade do pedido.');
  return {
    idChamada: e.idChamada,
    idApartamento: e.idApartamento,
    nome,
    nomeOuvido: nomeOuvidoDiferente(e.nomeOuvido, nome),
    motivo,
    tipo: tipo as TipoPedido,
    origem: e.origem,
    documento: textoCurto(e.documento, DOCUMENTO_MAX),
    empresa: textoCurto(e.empresa, EMPRESA_MAX),
    // Entrega e outro: só abrem uma vez, sem cadastro nem biometria (revisão da Task 6).
    cadastrar: e.cadastrar === true && TIPOS_QUE_CADASTRAM.includes(tipo as TipoPedido),
    // Resposta do visitante sobre o rosto: só nos tipos que cadastram; não perguntado → null.
    consentimentoRosto:
      TIPOS_QUE_CADASTRAM.includes(tipo as TipoPedido) && typeof e.consentimentoRosto === 'boolean' ? e.consentimentoRosto : null,
    consentimentoProva:
      TIPOS_QUE_CADASTRAM.includes(tipo as TipoPedido) && e.consentimentoRosto === true ? provaQueCabe(e.consentimentoProva) : null,
    // C16: o selo só existe no pedido da portaria virtual (quem confere o convite é a IA service).
    esperadoHoje: e.esperadoHoje === true && e.origem === 'ia',
    semAviso: e.semAviso === true && e.origem === 'ia',
  };
}

/** O nome ouvido só quando difere do nome do pedido (senão null: as conferências usam nome_falado). */
function nomeOuvidoDiferente(v: unknown, nome: string): string | null {
  const o = textoCurto(v, NOME_MAX);
  return o && o !== nome ? o : null;
}

/** Texto opcional numa linha, com os espaços normalizados e cortado no tamanho da coluna; null se vazio ou não for texto. */
function textoCurto(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  return v.replace(/\s+/g, ' ').trim().slice(0, max) || null;
}

/**
 * Lente segurança-LGPD (12/12): a prova do consentimento é JSON — nunca fatiada (o corte em 500 a deixava
 * ilegível e o vinculoDoPedido a descartava calado). Cabe na coluna e lê → grava; senão null, com log sem o
 * conteúdo (as falas do visitante).
 */
function provaQueCabe(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim();
  let lida = false;
  try {
    const o = JSON.parse(t);
    lida = !!o && typeof o === 'object';
  } catch {
    lida = false;
  }
  if (t.length <= PROVA_MAX && lida) return t;
  logPedidos.warn(`Interfone: prova do consentimento descartada (${t.length > PROVA_MAX ? `${t.length} caracteres` : 'JSON ilegível'}).`);
  return null;
}

/** Mensagem do morador: opcional, texto de até 120 caracteres (acima disso 400, não corta). */
function normalizarMensagem(m: unknown): string | null {
  if (m === undefined || m === null) return null;
  if (typeof m !== 'string') throw invalido('mensagem_invalida', 'Mensagem inválida.');
  const t = m.trim();
  if (t.length > MENSAGEM_PEDIDO_MAX) throw invalido('mensagem_longa', `A mensagem pode ter até ${MENSAGEM_PEDIDO_MAX} caracteres.`);
  return t || null;
}

/**
 * Pedido do portão (portaria autônoma): quem atende a chamada (central ou IA) pede, o morador da
 * unidade autoriza ou nega pelo app.
 *
 * Regras de segurança (autorizar abre um portão de verdade):
 * - só morador vinculado à unidade do pedido responde (403);
 * - só pedido `pendente` (409 `pedido_respondido`) e dentro da janela: chamada ativa ou encerrada
 *   há até 5 min (409 `pedido_expirado`, grava `expirado`);
 * - "uma vez": a troca `pendente → autorizado|negado` é condicional (updateMany com o estado no
 *   where); só quem a ganhou segue, e só então o portão é aberto (InterfoneAcoesService.abrirPorPedido).
 *
 * Pedido da central (`cadastrar = 0`): não cria visitante (Pessoas/Visitas/Visitantes), não libera
 * PIN nem rosto — abre o portão do facial da chamada e pronto. Pedido da portaria virtual
 * (`cadastrar = 1`, decisão do dono de 28/11): autorizar também cadastra o visitante na unidade até
 * 23:59 (InterfoneCadastroService, em segundo plano, depois de abrir; uma vez só, porque só quem
 * ganhou a troca chega lá). Negar/expirar não cria nada. Com a chamada ainda na IA, a resposta vira
 * um aviso `[sistema]` para ela (`voz.avisoIa`), sem dado do morador.
 */
@Injectable()
export class InterfonePedidosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InterfonePedidosService.name);
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /**
   * `criar` em fila por chamada: clique duplo não manda dois pushes. Na mesma instância, a fila de
   * promessas; entre as instâncias, a trava no EstadoCompartilhado (comTravaCompartilhada).
   */
  private readonly criando = new Map<number, Promise<unknown>>();
  private vencidosInterval?: ReturnType<typeof setInterval>;
  /** "Há condomínio com central contratada?" em cache (CENTRAL_RECONFERE_MS). */
  private centralCache: { valor: boolean; expira: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly nucleo: InterfoneService,
    private readonly acoes: InterfoneAcoesService,
    private readonly push: InterfonePushService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly voz?: VozControleClient,
    @Optional() private readonly cadastro?: InterfoneCadastroService,
    @Optional() private readonly alertas?: InterfoneIaAlertaService,
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
  ) {}

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    this.vencidosInterval = setInterval(() => void this.rodadaVencidos(), VENCIDOS_VERIFICA_MS);
    this.vencidosInterval.unref?.();
  }

  /**
   * Uma passada da rotina de vencidos (a cada 30 s em toda réplica). Sem nenhum condomínio com a central
   * contratada não há pedido para vencer: pula o lock e a consulta. A resposta fica em cache por 5 min;
   * erro ao conferir roda como antes. Nunca lança.
   */
  async rodadaVencidos(): Promise<void> {
    try {
      if (!(await this.haCentralContratada())) return;
      await executarComLock(this.prisma, 'interfone:pedidos-vencidos', async () => void (await this.expirarVencidos()));
    } catch (e: any) {
      this.logger.warn(`Interfone: rotina de pedidos vencidos falhou: ${e?.message ?? e}`);
    }
  }

  private async haCentralContratada(): Promise<boolean> {
    const agora = this.agora();
    if (this.centralCache && this.centralCache.expira > agora) return this.centralCache.valor;
    try {
      const c = await this.prisma.condominios.findFirst({ where: { central_contratada: 1, ativo: 1 }, select: { id: true } });
      this.centralCache = { valor: !!c, expira: agora + CENTRAL_RECONFERE_MS };
      return !!c;
    } catch {
      // Sem saber, roda (o comportamento de antes); tenta conferir de novo na próxima passada.
      return true;
    }
  }

  onModuleDestroy() {
    if (this.vencidosInterval) clearInterval(this.vencidosInterval);
  }

  /**
   * Cria o pedido na chamada (que ainda não acabou). Chamada com unidade: o pedido vai para ela;
   * `facial_portaria` (sem unidade): para a unidade escolhida, do mesmo condomínio. Até 3 pedidos
   * por chamada (409 `limite_pedidos`) e um pendente por vez (409 `pedido_pendente`), em fila por
   * chamada nesta réplica. Copia a foto da chamada, avisa o console e a central (`interfone:pedido`)
   * e manda o push aos moradores da unidade em segundo plano; depois do push grava o alcance e repete
   * o evento com `alcance`. Quem chama confere quem pode pedir (a central confere o operador).
   * Devolve o resumo das salas (primeiro nome, `alcance`).
   */
  async criar(entrada: EntradaPedido): Promise<PedidoResumo> {
    const e = normalizarEntrada(entrada);
    return this.emFila(e.idChamada, () => this.criarSemFila(e));
  }

  /**
   * Lente regressão (12/12, C13): a unidade de uma `facial_portaria` só trava os outros pedidos quando a IA a
   * fixou (fixarUnidade: o pedido e o toque da IA vão para ela). Gravada pelo autorizar de um pedido da
   * central ou do porteiro (unidadeNaChamadaDaPortaria), ela é só o registro do histórico: o entregador
   * com volumes para duas unidades segue na mesma ligação. Sem coluna nova: a marca é haver, nesta
   * chamada, um pedido que não é da IA autorizado na unidade da chamada. Pedido da IA: trava sempre.
   */
  private async unidadeVeioDoAutorizar(c: { id: number; tipo: string; id_apartamento: number | null }, origem: OrigemPedido): Promise<boolean> {
    if (c.tipo !== 'facial_portaria' || origem === 'ia' || c.id_apartamento == null) return false;
    const autorizado = await this.prisma.interfone_Pedidos.findFirst({
      where: { id_chamada: c.id, id_apartamento: c.id_apartamento, estado: 'autorizado', origem: { not: 'ia' } },
      select: { id: true },
    });
    return !!autorizado;
  }

  private async criarSemFila(e: ReturnType<typeof normalizarEntrada>): Promise<PedidoResumo> {
    const c = await this.nucleo.carregar(e.idChamada);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    if (c.estado === 'encerrada') throw conflito('encerrada', 'A chamada já terminou.');
    if (c.id_apartamento != null && c.id_apartamento !== e.idApartamento && !(await this.unidadeVeioDoAutorizar(c, e.origem))) {
      throw invalido('unidade_da_chamada', 'O pedido vai para a unidade da chamada.');
    }
    const apto = await this.prisma.apartamentos.findFirst({
      where: { id: e.idApartamento },
      select: { id: true, apto: true, bloco: true, id_condominio: true },
    });
    if (!apto) throw new NotFoundException('Unidade não encontrada.');
    if (apto.id_condominio !== c.id_condominio) throw new ForbiddenException('Acesso negado: unidade de outro condomínio.');
    const [total, pendentes] = await Promise.all([
      this.prisma.interfone_Pedidos.count({ where: { id_chamada: c.id } }),
      this.prisma.interfone_Pedidos.count({ where: { id_chamada: c.id, estado: 'pendente' } }),
    ]);
    if (pendentes > 0) throw conflito('pedido_pendente', 'Já há um pedido esperando a resposta do morador nesta chamada.');
    if (total >= PEDIDOS_POR_CHAMADA_MAX) {
      throw conflito('limite_pedidos', `Esta chamada já teve ${PEDIDOS_POR_CHAMADA_MAX} pedidos ao morador.`);
    }

    const p = await this.prisma.interfone_Pedidos.create({
      data: {
        id_chamada: c.id,
        id_condominio: c.id_condominio,
        id_apartamento: apto.id,
        nome_falado: e.nome,
        nome_ouvido: e.nomeOuvido,
        motivo: e.motivo,
        tipo: e.tipo,
        origem: e.origem,
        documento: e.documento,
        empresa: e.empresa,
        cadastrar: e.cadastrar ? 1 : 0,
        consentimento_rosto: e.consentimentoRosto === null ? null : e.consentimentoRosto ? 1 : 0,
        ...(e.consentimentoProva ? { consentimento_prova: e.consentimentoProva } : {}),
        esperado_hoje: e.esperadoHoje ? 1 : 0,
        foto: c.foto ?? null,
        estado: 'pendente',
        created_at: new Date(this.agora()),
      },
    });
    const central = c.condominio?.central_contratada === 1;
    const resumo = this.resumoSala(p, c);
    this.emitir(p, central, resumo, c.porteiros_ids);

    const unidade = rotuloAptoBloco(apto.apto, apto.bloco);
    // PIN do convite (14/12): quem autoriza é o convite; os moradores recebem só o aviso da entrada.
    if (e.semAviso) return resumo;
    this.nucleo.emSegundoPlano(`push do pedido ${p.id}`, async () => {
      const moradores = await this.nucleo.moradoresDaUnidade(apto.id);
      const foto = await this.fotoAtual(c.id, p.id, p.foto ?? null);
      const r = await this.push.pedido(p.id, moradores, {
        id_chamada: c.id,
        unidade,
        condominio: c.condominio?.nome ?? '',
        portao: c.facial?.nome ?? 'Portaria',
        nome: e.nome,
        motivo: e.motivo,
        tipo: e.tipo,
        foto_url: await this.assinar(foto),
        // O morador sabe, antes de autorizar, que autorizar também cadastra (só ele recebe isto).
        cadastrar: e.cadastrar,
        documento: documentoParaOApp(e.documento),
        empresa: e.empresa,
        consentimento_rosto: e.consentimentoRosto,
        esperado_hoje: e.esperadoHoje,
        // Card ao vivo (AUTORIZAR/NEGAR na tela de bloqueio) no lugar do aviso, no app que o desenha.
        card: {
          bloco: apto.bloco ?? null,
          apto: apto.apto ?? null,
          idCondominio: c.id_condominio ?? null,
          solicitadoEm: p.created_at ?? new Date(this.agora()),
          fotoOrigem: foto,
        },
      });
      // O console e a central veem quantos aparelhos têm a tela do pedido (e quantos só o aviso).
      await this.prisma.interfone_Pedidos.updateMany({
        where: { id: p.id },
        data: { alcance_apps: r.alcance.apps, alcance_antigos: r.alcance.antigos },
      });
      const atual = await this.carregar(p.id);
      if (atual) this.emitir(atual, central, this.resumoSala(atual, atual.chamada), atual.chamada?.porteiros_ids);
    });
    return resumo;
  }

  /**
   * Foto da chamada agora (o snapshot do facial pode ficar pronto depois de o pedido nascer); sem ela, a que o
   * pedido guardou. A que chegou depois também passa a ficar no pedido. Nunca lança.
   */
  private async fotoAtual(idChamada: number, idPedido: number, guardada: string | null): Promise<string | null> {
    try {
      const c = await this.prisma.interfone_Chamadas.findFirst({ where: { id: idChamada }, select: { foto: true } });
      const atual = c?.foto ?? null;
      if (!atual) return guardada;
      if (atual !== guardada) {
        await this.prisma.interfone_Pedidos.updateMany({ where: { id: idPedido }, data: { foto: atual } });
      }
      return atual;
    } catch (e: any) {
      this.logger.warn(`Interfone: foto atual da chamada ${idChamada} não lida: ${e?.message ?? e}`);
      return guardada;
    }
  }

  /** Um `criar` por vez por chamada: o segundo espera o primeiro e então vê o pendente (409). */
  private async emFila<T>(idChamada: number, fn: () => Promise<T>): Promise<T> {
    const antes = this.criando.get(idChamada) ?? Promise.resolve();
    const atual = antes.catch(() => undefined).then(() => this.comTravaCompartilhada(idChamada, fn));
    const fim = atual.catch(() => undefined);
    this.criando.set(idChamada, fim);
    try {
      return await atual;
    } finally {
      if (this.criando.get(idChamada) === fim) this.criando.delete(idChamada);
    }
  }

  /**
   * O `criar` da outra instância segura a trava: espera até CRIAR_ESPERA_MS (aí o pendente aparece e
   * vira 409 `pedido_pendente`); sem conseguir, 409 também. Banco com erro → lança (nada é criado).
   */
  private async comTravaCompartilhada<T>(idChamada: number, fn: () => Promise<T>): Promise<T> {
    const estado = this.nucleo.estadoComp;
    const chave = `interfone:pedido:criando:${idChamada}`;
    const limite = Date.now() + CRIAR_ESPERA_MS;
    while (!(await adquirirJanela(estado, chave, Date.now(), CRIAR_TRAVA_MS))) {
      if (Date.now() >= limite) throw conflito('pedido_pendente', 'Já há um pedido esperando a resposta do morador nesta chamada.');
      await new Promise<void>((r) => setTimeout(r, 150).unref?.());
    }
    try {
      return await fn();
    } finally {
      await estado.remover(chave).catch((e: any) => this.logger.warn(`Interfone: trava do pedido da chamada ${idChamada} não removida: ${e?.message ?? e}`));
    }
  }

  /**
   * O morador responde pelo app. Ordem: entrada (400) → pedido existe (404) → vínculo com a unidade
   * do pedido (403) → módulo ligado (403) → pendente (409 `pedido_respondido`) → janela (409
   * `pedido_expirado`) → troca condicional do estado → (autorizar) abre o portão uma vez.
   */
  async responder(idPedido: number, idUser: number, decisao: DecisaoPedido, mensagem?: string | null): Promise<PedidoResumo> {
    if (!DECISOES.includes(decisao)) throw invalido('decisao_invalida', 'Decisão inválida: autorizar ou negar.');
    const msg = normalizarMensagem(mensagem);
    const p = await this.carregar(idPedido);
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    await this.acoes.assertVinculo(idUser, p.id_apartamento);
    await this.acoes.assertModulo(p.id_condominio);
    if (p.estado !== 'pendente') throw this.jaRespondido(p.estado);
    // 14/12: quem assumiu a conversa da portaria virtual é o dono do pedido.
    if (p.assumido_por_id && p.assumido_por_id !== idUser) throw assumidoPorOutro();
    const central = p.condominio?.central_contratada === 1;

    if (!p.chamada || !chamadaNaJanelaDoPedido(p.chamada, this.agora())) {
      const r = await this.prisma.interfone_Pedidos.updateMany({ where: { id: p.id, estado: 'pendente' }, data: { estado: 'expirado' } });
      if (r.count === 1) await this.depoisDaResposta(p.id, idUser, central);
      throw conflito('pedido_expirado', 'O pedido expirou: a chamada terminou há mais de 5 minutos.');
    }

    const nome = await this.nomeDoMorador(idUser);
    // Leva 2, B1: pedido da portaria virtual (qualquer tipo) de alguém parecido com uma pessoa
    // bloqueada nunca abre — o Autorizar vira negado ANTES de abrirPorPedido, sem a mensagem do
    // morador (a IA só fica sabendo que não foi autorizado).
    const bloqueio = decisao === 'autorizar' && p.origem === 'ia' && this.cadastro ? await this.cadastro.bloqueioDoPedido(p.id) : null;
    const autorizado = decisao === 'autorizar' && !bloqueio;
    const troca = await this.prisma.interfone_Pedidos.updateMany({
      // Revisão final (14/12): o assumir de outro morador entre a leitura e a troca vale (só o dono responde).
      where: { id: p.id, estado: 'pendente', OR: [{ assumido_por_id: null }, { assumido_por_id: idUser }] },
      data: {
        estado: autorizado ? 'autorizado' : 'negado',
        mensagem: bloqueio ? null : msg,
        respondido_por_id: idUser,
        respondido_por_nome: nome,
        // Segundo cheio (DATETIME(0)): `portao_aberto` compara com porta_aberta_em da chamada.
        respondido_em: segundoCheio(this.agora()),
      },
    });
    if (troca.count !== 1) {
      // Outro morador (ou outro toque) respondeu entre a leitura e a troca: só um vale.
      const atual = await this.prisma.interfone_Pedidos.findUnique({ where: { id: p.id }, select: { estado: true, assumido_por_id: true } });
      if (atual?.estado === 'pendente' && atual.assumido_por_id && atual.assumido_por_id !== idUser) throw assumidoPorOutro();
      throw this.jaRespondido(atual?.estado ?? 'autorizado');
    }
    // Auditoria 12/12 (C13): chamada da portaria sem unidade (pedido da central) passa a ser da
    // unidade que AUTORIZOU — só aqui, não ao criar: negado ou expirado, a central ainda pode pedir
    // à unidade certa. Sem isso o morador não via no histórico a entrada que ele liberou.
    if (autorizado) await this.acoes.unidadeNaChamadaDaPortaria(p.id_chamada, p.id_apartamento);

    if (bloqueio && this.cadastro) {
      await this.cadastro.registrarBloqueio(p.id, bloqueio);
      this.alertarBloqueio(p.id_chamada);
      return { ...(await this.depoisDaResposta(p.id, idUser, central, { bloqueio: true })), bloqueio: 'pessoa_bloqueada', aviso: AVISO_BLOQUEIO };
    }

    // Rodada 2 (revisão I1): o convidado entrou pelo PIN/rosto do convite enquanto o pedido esperava:
    // o pedido fica autorizado (resolvido), sem abrir o portão de novo e sem segundo cadastro.
    const jaEntrou = autorizado && p.origem === 'ia' && !!this.cadastro && (await this.cadastro.jaEntrouPeloConvite(p.id));
    if (jaEntrou) {
      this.logger.log(`Interfone: pedido ${p.id} autorizado com o visitante já dentro pelo convite — portão não aberto de novo.`);
      const cadastro = this.cadastro;
      if (p.cadastrar === 1 && cadastro) this.nucleo.emSegundoPlano(`vínculo da visita do pedido ${p.id}`, () => cadastro.cadastrarDoPedido(p.id));
      return this.depoisDaResposta(p.id, idUser, central, { ja_entrou: true });
    }

    if (autorizado) {
      try {
        const r = await this.acoes.abrirPorPedido(p.id_chamada, { uid: idUser, nome }, {
          idPedido: p.id,
          unidade: p.apartamento ? rotuloAptoBloco(p.apartamento.apto, p.apartamento.bloco) : undefined,
        });
        if (!r.ok) this.logger.warn(`Interfone: pedido ${p.id} autorizado, portão não abriu (${r.motivo ?? 'sem motivo'}).`);
        // Entrega liberada: comida na tela Delivery, o resto (pacotes, empresa desconhecida) em Encomendas
        // (dono, 01/12). "Deixe na portaria" na resposta do morador é a instrução desta entrega.
        else if (p.tipo === 'entrega') {
          this.acoes.registrarEntregaLiberada({
            idChamada: p.id_chamada,
            idCondominio: p.id_condominio,
            idApartamento: p.id_apartamento,
            empresa: p.empresa ?? null,
            nomeEntregador: p.nome_falado ?? null,
            motivo: p.motivo ?? null,
            instrucao: pedeDeixarNaPortaria(msg) ? 'portaria' : null,
            canal: p.origem === 'ia' ? 'portaria_virtual' : 'central',
            liberadoPor: { tipo: 'morador', idUser, nome },
          });
        }
      } catch (e: any) {
        // A autorização fica gravada; o operador vê "autorizado" sem portão aberto e pode abrir.
        this.logger.warn(`Interfone: pedido ${p.id} autorizado, abrir falhou: ${e?.message ?? e}`);
      }
      // Portaria virtual: o visitante fica cadastrado até 23:59 (sem atrasar a resposta ao morador).
      // Pessoa bloqueada nunca é cadastrada, e o morador fica sabendo na resposta.
      const cadastro = this.cadastro;
      if (p.cadastrar === 1 && cadastro) {
        const recusa = await cadastro.recusaDoPedido(p.id);
        if (recusa) return { ...(await this.depoisDaResposta(p.id, idUser, central)), cadastro_recusado: recusa };
        this.nucleo.emSegundoPlano(`cadastro da visita do pedido ${p.id}`, () => cadastro.cadastrarDoPedido(p.id));
      }
    }
    return this.depoisDaResposta(p.id, idUser, central);
  }

  /**
   * 14/12 (spec 2026-12-14-ia-convite-pin): o convidado disse o PIN certo do convite (conferido pela portaria virtual)
   * — o pedido é autorizado pelo "Convite (PIN)", sem morador, pelo mesmo caminho do Autorizar: bloqueio de pessoa
   * (nunca abre), abrir o portão, cadastro (a foto da chamada com as regras de sempre) e o fim do pedido. Os
   * moradores recebem só o aviso de que a pessoa entrou. A IA já sabe pela resposta do avisar_morador (sem aviso
   * [sistema]). `aberto`: autorizado e o portão abriu; `nao_abriu`: autorizado, mas o portão não abriu (a IA orienta o
   * leitor; ninguém recebe "entrou" — revisão final I4); `negado`: pessoa bloqueada ou já respondido.
   */
  async autorizarPeloConvite(idPedido: number, idVisita: number | null = null): Promise<'aberto' | 'nao_abriu' | 'negado'> {
    const p = await this.carregar(idPedido);
    if (!p || p.estado !== 'pendente' || p.origem !== 'ia') return 'negado';
    const central = p.condominio?.central_contratada === 1;
    const bloqueio = this.cadastro ? await this.cadastro.bloqueioDoPedido(p.id) : null;
    const troca = await this.prisma.interfone_Pedidos.updateMany({
      where: { id: p.id, estado: 'pendente' },
      data: {
        estado: bloqueio ? 'negado' : 'autorizado',
        respondido_por_id: null,
        respondido_por_nome: ROTULO_CONVITE_PIN,
        respondido_em: segundoCheio(this.agora()),
      },
    });
    if (troca.count !== 1) return 'negado';
    if (bloqueio && this.cadastro) {
      await this.cadastro.registrarBloqueio(p.id, bloqueio);
      this.alertarBloqueio(p.id_chamada);
      await this.depoisDaResposta(p.id, 0, central, { bloqueio: true, semAvisoIa: true });
      return 'negado';
    }
    await this.acoes.unidadeNaChamadaDaPortaria(p.id_chamada, p.id_apartamento);
    let aberto = false;
    try {
      const r = await this.acoes.abrirPorPedido(p.id_chamada, { uid: 0, nome: ROTULO_CONVITE_PIN }, {
        idPedido: p.id,
        unidade: p.apartamento ? rotuloAptoBloco(p.apartamento.apto, p.apartamento.bloco) : undefined,
        porConvite: true,
      });
      aberto = r.ok;
      if (!r.ok) this.logger.warn(`Interfone: pedido ${p.id} autorizado pelo PIN do convite, portão não abriu (${r.motivo ?? 'sem motivo'}).`);
    } catch (e: any) {
      this.logger.warn(`Interfone: pedido ${p.id} autorizado pelo PIN do convite, abrir falhou: ${e?.message ?? e}`);
    }
    // Revisão 14/12 (crítico 2): só a Visita do convite que bateu, nunca uma nova (cadastrarDoPedido criaria uma até
    // 23:59 sem morador nenhum ter agido).
    const cadastro = this.cadastro;
    if (cadastro) this.nucleo.emSegundoPlano(`cadastro pelo convite do pedido ${p.id}`, () => cadastro.completarPeloConvite(p.id, idVisita));
    await this.depoisDaResposta(p.id, 0, central, { semAvisoIa: true });
    if (!aberto) return 'nao_abriu';
    this.nucleo.emSegundoPlano(`aviso da entrada pelo convite ${p.id}`, async () => {
      const moradores = await this.nucleo.moradoresDaUnidade(p.id_apartamento);
      if (moradores.length) await this.push.entrouPeloConvite(moradores, p.nome_falado, p.id);
    });
    return 'aberto';
  }

  /**
   * Alerta ao síndico (o `ia_suspeita` de sempre da portaria virtual), em segundo plano: sem o nome
   * de quem está bloqueado nem do visitante.
   */
  private alertarBloqueio(idChamada: number, motivo = MOTIVO_BLOQUEIO_NO_AUTORIZAR): void {
    const alertas = this.alertas;
    if (!alertas) {
      this.logger.warn(`Interfone: pessoa possivelmente bloqueada na chamada ${idChamada}, sem serviço de alertas.`);
      return;
    }
    this.nucleo.emSegundoPlano(`alerta de bloqueio da chamada ${idChamada}`, async () => {
      // C01 (12/12): uma vez por chamada — o Autorizar barrado e cada toque recusado são a mesma pessoa.
      if (!(await adquirirJanela(this.nucleo.estadoComp, `interfone:ia:alerta-bloqueio:${idChamada}`, this.agora(), ALERTA_BLOQUEIO_JANELA_MS))) return;
      const c = await this.nucleo.carregar(idChamada);
      if (c) await alertas.alertar(c, { motivo, tipo: 'ia_suspeita' });
    });
  }

  /**
   * 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): o morador abre a tela ao vivo do pedido. Com a IA na
   * linha, devolve a entrada de observador (mudo; a voz só o põe na ponte depois do aviso ao visitante);
   * sem ela, só o pedido (a tela abre sem vídeo). Mesmas conferências do `paraApp`.
   */
  async observar(
    idPedido: number,
    idUser: number,
  ): Promise<{ ao_vivo: true; entrada: DadosEntrada; pedido: PedidoResumo } | { ao_vivo: false; pedido: PedidoResumo }> {
    const p = await this.conferirParaAoVivo(idPedido, idUser);
    const pedido = this.resumoApp(p, p.chamada);
    if (p.chamada?.estado !== 'ia') return { ao_vivo: false, pedido };
    const nome = (await this.nomeDoMorador(idUser)) ?? '';
    const entrada = await this.acoes.entradaObservador({ id: p.id_chamada, id_condominio: p.id_condominio }, idUser, nome, p.id);
    return { ao_vivo: true, entrada, pedido };
  }

  /**
   * 14/12: o morador que assiste toma a conversa. O pedido passa a ser dele (o Responder de outro dá 409
   * `pedido_assumido`) e o card dos outros fecha. A voz decide se ele estava mesmo na ponte (409
   * `nao_observando`, o dono volta a vazio).
   */
  async assumir(idPedido: number, idUser: number): Promise<PedidoResumo> {
    const p = await this.conferirParaAoVivo(idPedido, idUser);
    if (p.chamada?.estado !== 'ia') throw conflito('ia_saiu', 'A portaria virtual já não está na linha.');
    const r = await this.prisma.interfone_Pedidos.updateMany({
      where: { id: p.id, estado: 'pendente', assumido_por_id: null },
      data: { assumido_por_id: idUser, assumido_em: segundoCheio(this.agora()) },
    });
    if (r.count !== 1) {
      const atual = await this.prisma.interfone_Pedidos.findUnique({ where: { id: p.id }, select: { assumido_por_id: true } });
      if (atual?.assumido_por_id !== idUser) throw assumidoPorOutro();
    }
    const r2 = this.voz ? await this.voz.assumir(p.id_chamada, idUser) : 'recusado';
    if (r2 === 'recusado' || r2 === 'erro') {
      await this.prisma.interfone_Pedidos.updateMany({ where: { id: p.id, assumido_por_id: idUser }, data: { assumido_por_id: null, assumido_em: null } });
      if (r2 === 'erro') {
        // Teste real 14/12: a voz respondeu erro — o morador segue mudo; o app não pode mostrar a conversa.
        throw new ServiceUnavailableException({ statusCode: 503, motivo: 'voz_falhou', message: 'Não foi possível passar a conversa para você. Tente de novo.' });
      }
      throw conflito('nao_observando', 'Abra a câmera do portão antes de falar com o visitante.');
    }
    // `falha` (sem resposta da voz): ela pode ter assumido — o dono fica (revisão final 14/12).
    if (r2 === 'falha') this.logger.warn(`Interfone: assumir do pedido ${p.id} sem resposta da voz; o morador ${idUser} segue dono.`);
    const nome = (await this.nomeDoMorador(idUser)) ?? '';
    await this.acoes.auditarAssumir({ id: p.id_chamada, id_condominio: p.id_condominio }, idUser, nome, p.id);
    const card = this.cardAoVivo;
    if (card) this.nucleo.emSegundoPlano(`card dos outros no pedido ${p.id}`, () => card.encerrarDeOutros('portao', p.id, idUser));
    const atual = await this.carregar(p.id);
    return this.resumoApp(atual ?? p, (atual ?? p).chamada);
  }

  /** Conferências da tela ao vivo: vínculo (desde antes do pedido), módulo, pendente e sem outro dono. */
  private async conferirParaAoVivo(idPedido: number, idUser: number) {
    const p = await this.carregar(idPedido);
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const vinculo = await this.acoes.assertVinculo(idUser, p.id_apartamento);
    this.acoes.assertDesdeDoVinculo(vinculo, p.created_at, 'Pedido não encontrado.');
    await this.acoes.assertModulo(p.id_condominio);
    if (p.estado !== 'pendente') throw this.jaRespondido(p.estado);
    if (p.assumido_por_id && p.assumido_por_id !== idUser) throw assumidoPorOutro();
    return p;
  }

  /** App: o pedido para a tela do morador (só morador vinculado à unidade do pedido, e nunca de antes do vínculo: 404). */
  async paraApp(idPedido: number, idUser: number): Promise<PedidoResumo> {
    const p = await this.carregar(idPedido);
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const vinculo = await this.acoes.assertVinculo(idUser, p.id_apartamento);
    this.acoes.assertDesdeDoVinculo(vinculo, p.created_at, 'Pedido não encontrado.');
    await this.acoes.assertModulo(p.id_condominio);
    return this.resumoApp(p, p.chamada);
  }

  /** Portaria virtual (`ia/pedido`): o último pedido da chamada sem quem respondeu e sem alcance. */
  async situacaoParaIa(idChamada: number): Promise<SituacaoPedidoIa> {
    const p = await this.prisma.interfone_Pedidos.findFirst({
      where: { id_chamada: idChamada },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: INCLUDE_PEDIDO,
    });
    if (!p) return { estado: 'nenhum', mensagem: null, portao_aberto: false, cadastrado: false };
    const r = this.resumo(p, p.chamada);
    return { estado: r.estado, mensagem: r.mensagem, portao_aberto: r.portao_aberto, cadastrado: p.id_visita != null };
  }

  /**
   * A pessoa no portão parece uma pessoa bloqueada? (Revisão final I2a: o `abrir` do toque não confere
   * bloqueio, então a IA não toca o morador nem o plantão fora da emergência.) Achado C01 (12/12): confere o
   * último pedido da IA em QUALQUER estado — pendente sem resposta e expirado também, não só o negado — e,
   * sem pedido, o nome/documento que a IA confirmou (`dito`). Bloqueado → alerta ao síndico, uma vez por
   * chamada. Sem conseguir conferir, conta como sim (falha fechada) — salvo `falhaAberta` (12/12: o toque
   * ao morador, que não abre o portão).
   */
  async bloqueioNaChamada(
    idChamada: number,
    dito?: { idCondominio: number; nome: string; documento: string | null } | null,
    opcoes: { falhaAberta?: boolean } = {},
  ): Promise<boolean> {
    const cadastro = this.cadastro;
    if (!cadastro) return false;
    let bloqueado: boolean;
    try {
      const p = await this.prisma.interfone_Pedidos.findFirst({
        where: { id_chamada: idChamada, origem: 'ia' },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      bloqueado = p ? !!(await cadastro.bloqueioDoPedido(p.id)) : false;
      if (!bloqueado && dito?.nome) bloqueado = !!(await cadastro.bloqueioDoNome(dito.idCondominio, dito.nome, dito.documento));
    } catch (e: any) {
      // Lente regressão (12/12): `falhaAberta` (chamar_morador, que não abre o portão) segue como não bloqueado.
      this.logger.warn(`Interfone: bloqueio da chamada ${idChamada} não conferido — ${opcoes.falhaAberta ? 'toque segue' : 'toque recusado'}: ${e?.message ?? e}`);
      return !opcoes.falhaAberta;
    }
    if (bloqueado) this.alertarBloqueio(idChamada, MOTIVO_BLOQUEIO_NO_TOQUE);
    return bloqueado;
  }

  /** Último pedido da chamada (contexto da central), com só o primeiro nome de quem respondeu. */
  async ultimoDaChamada(idChamada: number): Promise<PedidoResumo | null> {
    const p = await this.prisma.interfone_Pedidos.findFirst({
      where: { id_chamada: idChamada },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: INCLUDE_PEDIDO,
    });
    return p ? this.resumoSala(p, p.chamada) : null;
  }

  /**
   * Rotina (a cada 30 s, com trava distribuída): pedido pendente que ninguém pode mais responder —
   * chamada encerrada há mais de 5 min (ou sem horário de fim) ou criada há mais de 15 min — vira
   * `expirado` (condicional), fecha a tela nos celulares da unidade (`interfone_pedido_fim`) e avisa
   * o console e a central. Devolve quantos expirou. Nunca lança.
   */
  async expirarVencidos(): Promise<number> {
    let n = 0;
    try {
      const agora = this.agora();
      const lista = await this.prisma.interfone_Pedidos.findMany({
        where: {
          estado: 'pendente',
          OR: [
            {
              chamada: {
                estado: 'encerrada',
                OR: [{ encerrada_em: null }, { encerrada_em: { lt: new Date(agora - PEDIDO_JANELA_MS) } }],
              },
            },
            { chamada: { created_at: { lt: new Date(agora - PEDIDO_TETO_MS) } } },
          ],
        },
        include: INCLUDE_PEDIDO,
        orderBy: { id: 'asc' },
        take: VENCIDOS_POR_VEZ,
      });
      for (const p of lista) {
        if (p.chamada && chamadaNaJanelaDoPedido(p.chamada, agora)) continue;
        const r = await this.prisma.interfone_Pedidos.updateMany({ where: { id: p.id, estado: 'pendente' }, data: { estado: 'expirado' } });
        if (r.count !== 1) continue;
        n++;
        await this.depoisDaResposta(p.id, 0, p.condominio?.central_contratada === 1);
      }
    } catch (e: any) {
      this.logger.warn(`Interfone: rotina de pedidos vencidos falhou: ${e?.message ?? e}`);
    }
    return n;
  }

  // ─────────────────────────────────────────── apoio

  /**
   * Relê o pedido, avisa o console/central e fecha a tela nos outros celulares da unidade
   * (`idUser = 0`: em todos). Chamada ainda na portaria virtual: avisa a IA (em segundo plano, com
   * uma nova tentativa se o serviço de voz recusar — o agente pode estar abrindo). Devolve o resumo do app.
   */
  private async depoisDaResposta(
    idPedido: number,
    idUser: number,
    central: boolean,
    extra: { ja_entrou?: boolean; bloqueio?: boolean; semAvisoIa?: boolean } = {},
  ): Promise<PedidoResumo> {
    const p = await this.carregar(idPedido);
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    const resumo: PedidoResumo = { ...this.resumoApp(p, p.chamada), ...(extra.ja_entrou ? { ja_entrou: true } : {}) };
    this.emitir(p, central, this.resumoSala(p, p.chamada), p.chamada?.porteiros_ids);
    this.faseDoCard(p.id, p.estado, p.respondido_por_id ?? null, extra.bloqueio === true);
    this.nucleo.emSegundoPlano(`fim do pedido ${p.id}`, async () => {
      const outros = (await this.nucleo.moradoresDaUnidade(p.id_apartamento)).filter((u) => u !== idUser);
      if (outros.length) await this.push.pedidoFim(p.id, outros);
    });
    const voz = this.voz;
    // PIN do convite (14/12): a IA já sabe pela resposta do avisar_morador.
    const texto = extra.semAvisoIa ? null : textoAvisoIa(resumo);
    if (voz && texto && p.chamada?.estado === 'ia') {
      this.nucleo.emSegundoPlano(`aviso à IA do pedido ${p.id}`, async () => {
        if (await voz.avisoIa(p.id_chamada, texto)) return;
        await this.nucleo.dormir(AVISO_IA_NOVA_TENTATIVA_MS);
        if (!(await voz.avisoIa(p.id_chamada, texto))) {
          this.logger.warn(`Interfone: aviso do pedido ${p.id} não chegou à IA da chamada ${p.id_chamada}.`);
        }
      });
    }
    return resumo;
  }

  /**
   * Card ao vivo do pedido acompanha o fim: autorizado → "Portão aberto" (some em 2 min), negado,
   * expirado. Em segundo plano: a resposta ao morador nunca espera o APNs.
   */
  private faseDoCard(idPedido: number, estado: string, idUser: number | null, bloqueio = false): void {
    const card = this.cardAoVivo;
    if (!card) return;
    this.nucleo.emSegundoPlano(`card do pedido ${idPedido}`, async () => {
      // Pessoa parecida com uma bloqueada: o Autorizar virou negado sem o morador negar — "Você negou"
      // seria falso; o card sai e o app explica (resposta com `bloqueio`).
      if (bloqueio) {
        await card.encerrar('portao', idPedido);
      } else if (estado === 'autorizado' || estado === 'negado') {
        await card.respondido('portao', idPedido, estado === 'autorizado' ? 'liberado' : 'negado', {
          idUser,
          pelaPortaria: !idUser,
        });
      } else if (estado === 'expirado') {
        await card.expirou('portao', idPedido);
      }
    });
  }

  private carregar(id: number) {
    if (!Number.isInteger(id) || id <= 0) return Promise.resolve(null);
    return this.prisma.interfone_Pedidos.findUnique({ where: { id }, include: INCLUDE_PEDIDO });
  }

  /**
   * Pendente fora da janela aparece `expirado` (sem gravar). `portao_aberto`: autorizado e o portão
   * da chamada abriu depois da resposta (mesma resolução de segundos do banco).
   */
  private resumo(p: LinhaPedido, c: ChamadaDoPedido | null | undefined): PedidoResumo {
    let estado = p.estado as EstadoPedido;
    if (estado === 'pendente' && (!c || !chamadaNaJanelaDoPedido(c, this.agora()))) estado = 'expirado';
    const portaoAberto =
      p.estado === 'autorizado' && !!p.respondido_em && !!c?.porta_aberta_em && c.porta_aberta_em.getTime() >= p.respondido_em.getTime();
    return {
      id: p.id,
      estado,
      nome_falado: p.nome_falado,
      motivo: p.motivo ?? null,
      tipo: p.tipo,
      mensagem: p.mensagem ?? null,
      respondido_por_nome: p.respondido_por_nome ?? null,
      respondido_em: p.respondido_em ? p.respondido_em.toISOString() : null,
      portao_aberto: portaoAberto,
      esperado_hoje: p.esperado_hoje === 1,
    };
  }

  /** App do morador da unidade: o resumo e, do pedido da portaria virtual, se cadastra, o documento e a empresa. */
  private resumoApp(p: LinhaPedido, c: ChamadaDoPedido | null | undefined): PedidoResumo {
    const r = this.resumo(p, c);
    // B13: motivo digitado pela central (ou gravado antes da máscara) também sai sem o documento inteiro.
    const motivo = mascararDocumentosNoTexto(r.motivo);
    return {
      ...r,
      // C16 (12/12): o app das lojas não lê esperado_hoje — o selo vai no motivo exibido (nunca gravado).
      motivo: motivoComSelo(motivo, r.esperado_hoje === true),
      ...(r.esperado_hoje ? { motivo_sem_selo: motivo } : {}),
      cadastrar: p.cadastrar === 1,
      documento: documentoParaOApp(p.documento),
      empresa: p.empresa ?? null,
      consentimento_rosto: p.consentimento_rosto == null ? null : p.consentimento_rosto === 1,
    };
  }

  /** Console e central: só o primeiro nome de quem respondeu (LGPD, como no contexto) e o alcance do push. */
  private resumoSala(p: LinhaPedido, c: ChamadaDoPedido | null | undefined): PedidoResumo {
    const r = this.resumo(p, c);
    const temAlcance = p.alcance_apps != null || p.alcance_antigos != null;
    return {
      ...r,
      respondido_por_nome: r.respondido_por_nome ? primeiroNome(r.respondido_por_nome) : null,
      alcance: temAlcance ? { apps: p.alcance_apps ?? 0, antigos: p.alcance_antigos ?? 0 } : null,
    };
  }

  /**
   * `interfone:pedido` no console do prédio e, em condomínio da central, na sala da central. Auditoria 12/12 (C14):
   * chamada do facial direcionada a porteiros escolhidos (`porteiros_ids`) → só nas salas deles, como o toque
   * (emitirParaPortaria); sem lista (padrão, salvaguarda), todos os porteiros.
   */
  private emitir(
    p: { id_chamada: number; id_condominio: number },
    central: boolean,
    resumo: PedidoResumo,
    porteirosIds?: string | null,
  ): void {
    const evento = { ...resumo, id_chamada: p.id_chamada, id_condominio: p.id_condominio };
    const porteiros = lerPorteiros(porteirosIds);
    if (porteiros?.length) this.realtime?.emitirPorteiros(porteiros, 'interfone:pedido', evento);
    else this.realtime?.emitirPortaria(p.id_condominio, 'interfone:pedido', evento);
    if (central) this.realtime?.emitirCentral('interfone:pedido', evento);
  }

  private jaRespondido(estado: string): ConflictException {
    return estado === 'expirado'
      ? conflito('pedido_expirado', 'O pedido expirou: a chamada terminou há mais de 5 minutos.')
      : conflito('pedido_respondido', 'Este pedido já foi respondido.');
  }

  private async nomeDoMorador(idUser: number): Promise<string> {
    try {
      const u = await this.prisma.users.findUnique({ where: { id: idUser }, select: { name: true } });
      const nome = String(u?.name ?? '').trim().slice(0, NOME_MAX);
      if (nome) return nome;
    } catch (e: any) {
      this.logger.warn(`Interfone: nome do morador ${idUser} não veio do banco: ${e?.message ?? e}`);
    }
    return 'Morador';
  }

  /** Link assinado da foto (bucket privado); null sem foto ou se assinar falhar. */
  private async assinar(foto: string | null | undefined): Promise<string | null> {
    if (!foto) return null;
    try {
      return this.storage ? await this.storage.assinarUrl(foto) : foto;
    } catch {
      return null;
    }
  }
}
