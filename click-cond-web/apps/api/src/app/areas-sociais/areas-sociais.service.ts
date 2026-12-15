import { Injectable, ForbiddenException, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { comLock, executarComLock } from '../common/lock-distribuido';
import { hojeBrasilia, intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import type { Prisma } from '../prisma/generated';

// Client "de dentro" de um `prisma.$transaction(async (tx) => ...)` — mesma
// API do PrismaService, mas as operações só confirmam junto com o resto do
// bloco (ou fazem rollback juntas).
type PrismaTx = Prisma.TransactionClient;
import { NotificationsService } from '../notifications/notifications.service';
import { type Gravados, StorageService } from '../common/storage/storage.service';
import { FacialService } from '../facial/facial.service';
import { TenantAccessService } from '../auth/tenant-access.service';
import { assertOperador, assertStaff, isOperador } from '../auth/tenant.util';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { fimEmMinutos } from './fim-reserva.util';
import { chaveUnidade } from '../common/rotulo-bloco.util';
import { usuarioTemVinculoEmOutroCondominio } from '../common/vinculos-usuario.util';

/** Lock `area:<id>:<dia>` da criação e da aprovação de reserva (D2). */
const ESPERA_LOCK_DIA_AREA_S = 10;
const DURACAO_LOCK_DIA_AREA_MS = 30_000;
const MSG_DIA_AREA_OCUPADO = 'Outra reserva deste espaço está sendo gravada para o mesmo dia. Tente de novo.';

const DEFAULT_AREA_IMAGE = 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?w=600';

// `24:00` é o fim do último bloco da noite que o app gera (_generateSlots /
// _addNextSlot em new_area_social.dart); o resto do backend o lê como 1440 min.
const HORA_HHMM = /^(([01]?\d|2[0-3]):[0-5]\d|24:00)$/;
/** Nomes que o app dá aos dias (getText pt-BR, índice 0 = segunda). */
const NOMES_DIAS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const DIAS_NA_GRADE = 7;
const BLOCOS_POR_DIA_MAX = 288; // de 5 em 5 min, o dia inteiro

/**
 * Grade semanal da área no formato que o app (new_area_social.dart:
 * `{ nome, horarios: [{ horarioDe, horarioAte }] }` por dia, índice 0 =
 * segunda) e a portaria-web gravam. O valor vinha do cliente como JSON livre
 * e volta parseado a todo o condomínio — uma chave `foto`/`url` lá dentro
 * saía assinada pela API. Fica só o que a grade usa: `nome` (texto; ausente
 * ou com menos de 3 letras vira o nome do dia pelo índice) e os blocos com
 * hora `HH:MM` (ou `24:00`). Dia inválido vira dia sem horário (a posição na
 * semana é o índice, não pode deslocar). JSON inválido vira grade vazia.
 */
export function sanearHorarios(entrada: unknown): string {
  let bruto: unknown = entrada;
  if (typeof entrada === 'string') {
    try {
      bruto = JSON.parse(entrada);
    } catch {
      bruto = [];
    }
  }
  const dias = Array.isArray(bruto) ? bruto.slice(0, DIAS_NA_GRADE) : [];
  const grade = dias.map((dia: any, indice: number) => {
    const ehObjeto = dia !== null && typeof dia === 'object' && !Array.isArray(dia);
    const blocos: unknown[] = ehObjeto && Array.isArray(dia.horarios) ? dia.horarios : [];
    // O app faz `nome.substring(0, 3)`: sem nome (a portaria-web não manda) ou
    // com menos de 3 letras, a tela de edição quebrava. Cai no nome do índice.
    const nomeInformado = ehObjeto && typeof dia.nome === 'string' ? dia.nome.trim().slice(0, 40) : '';
    return {
      nome: nomeInformado.length >= 3 ? nomeInformado : NOMES_DIAS[indice],
      horarios: blocos
        .filter(
          (b: any) =>
            b !== null && typeof b === 'object' &&
            typeof b.horarioDe === 'string' && HORA_HHMM.test(b.horarioDe) &&
            typeof b.horarioAte === 'string' && HORA_HHMM.test(b.horarioAte),
        )
        .slice(0, BLOCOS_POR_DIA_MAX)
        .map((b: any) => ({ horarioDe: b.horarioDe, horarioAte: b.horarioAte })),
    };
  });
  return JSON.stringify(grade);
}

/**
 * Fuso dos condomínios. O servidor (Railway) roda em UTC, os moradores vivem
 * em UTC−3: usar o relógio do servidor faz o "hoje" da agenda virar às 21h
 * (00h UTC) e descarta como vencido bloco que ainda está 3h no futuro para o
 * morador. Todo cálculo de "agora"/"hoje" da agenda passa por aqui.
 * Mesma armadilha documentada em financeiro.service.ts (job de lembretes).
 */
const TIMEZONE_CONDOMINIO = 'America/Sao_Paulo';

/** "Agora" no fuso do condomínio: dia `YYYY-MM-DD` e minutos desde 00:00. */
export function agoraEmBrasilia(agora = new Date()): { dia: string; minutos: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE_CONDOMINIO, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(agora).map((x) => [x.type, x.value]),
  );
  return { dia: `${p.year}-${p.month}-${p.day}`, minutos: Number(p.hour) * 60 + Number(p.minute) };
}

/** Timestamp real (ex.: created_at) como "dd/mm/aaaa às HH:mm" no fuso do condomínio. */
function dataHoraBr(d: Date): string {
  const dia = d.toLocaleDateString('pt-BR', { timeZone: TIMEZONE_CONDOMINIO });
  const hora = d.toLocaleTimeString('pt-BR', { timeZone: TIMEZONE_CONDOMINIO, hour: '2-digit', minute: '2-digit' });
  return `${dia} às ${hora}`;
}

/**
 * Item da fila de reservas do console (lista e detalhe usam o mesmo, para não
 * divergirem). `ag` vem com `area { nome, exige_confirmacao }` e
 * `apartamento { bloco, apto }`.
 */
function itemDaFilaConsole(ag: any) {
  return {
    id: ag.id,
    nomeArea: ag.area?.nome ?? '',
    status: ag.status,
    bloco: ag.apartamento?.bloco ?? '',
    apto: ag.apartamento?.apto ?? '',
    data_criacao: dataHoraBr(ag.created_at),
    data: ag.data ? ag.data.toLocaleDateString('pt-BR') : '',
    horaDe: ag.hora_de ? ag.hora_de.toTimeString().substring(0, 5) : '',
    horaAte: ag.hora_ate ? ag.hora_ate.toTimeString().substring(0, 5) : '',
    convidados: ag.convidados ?? null,
    confirmada_em: ag.confirmada_em ?? null,
    // `aprovado_por` segue como o app publicado lê (com o "Síndico" genérico).
    aprovado_por: ag.aprovado_por_nome ?? (ag.status === 'aprovado' ? 'Síndico' : null),
    aprovado_em: ag.aprovado_em ? dataHoraBr(ag.aprovado_em) : null,
    // Campos novos (o app ignora): quem agendou e quem de fato decidiu.
    criado_por: ag.criado_por_nome ?? null,
    aprovado_por_nome: ag.aprovado_por_nome ?? null,
    motivo_recusa: ag.motivo_recusa ?? null,
    // A fila do console oferece "Confirmar presença" só onde a área exige.
    exige_confirmacao: ag.area?.exige_confirmacao === 1,
  };
}

/**
 * Quem agendou, para `criado_por_nome` (VARCHAR 120): o nome do token. O
 * porteiro do console (token sem typeAccess) sai como "Portaria · <nome>";
 * síndico, funcionário e morador, pelo nome. Sem nome nenhum, null.
 */
export function nomeDeQuemAgendou(user?: JwtPayload): string | null {
  const nome = String(user?.nome ?? user?.user?.name ?? '').trim();
  const tipo = user?.typeAccess ?? user?.user?.typeAccess;
  const rotulo = !tipo && isOperador(user) ? (nome ? `Portaria · ${nome}` : 'Portaria') : nome;
  return rotulo ? rotulo.slice(0, 120) : null;
}

/** De quais status cada mudança pedida em updateStatusAgendamento pode partir. */
const ORIGENS_TRANSICAO_RESERVA: Record<string, string[]> = {
  aprovado: ['pendente'],
  recusado: ['pendente'],
  cancelado: ['pendente', 'aprovado'],
};

const ROTULO_STATUS_RESERVA: Record<string, string> = {
  aprovado: 'aprovada',
  recusado: 'recusada',
  cancelado: 'cancelada',
};

/** Mensagem do 409 quando a reserva já não está no estado que a tela mostrava. */
function mensagemReservaJaMudou(status: string | null | undefined): string {
  if (!status) return 'Esta reserva não existe mais.';
  if (status === 'pendente') return 'Esta reserva voltou a ficar pendente.';
  return `Esta reserva já foi ${ROTULO_STATUS_RESERVA[status] ?? status}.`;
}

/**
 * Um bloco de horário livre deixa de estar livre se INTERSECTA uma reserva
 * ativa — a mesma regra de sobreposição que insertAgendamento aplica no POST.
 */
export function blocoColideComReserva(
  bloco: { horarioDe: string; horarioAte: string },
  ag: { horaDe: string; horaAte: string },
): boolean {
  const min = (s: string) => {
    const [h, m] = (s || '0:0').split(':').map(Number);
    return h * 60 + (m || 0);
  };
  return min(bloco.horarioDe) < fimEmMinutos(min(ag.horaAte)) && fimEmMinutos(min(bloco.horarioAte)) > min(ag.horaDe);
}

/**
 * `id_condominio` (string) no `data` dos pushes de reserva: o app abre a tela
 * de reservas no condomínio certo quando o push chega com o app fechado.
 */
function dadosCondominio(idCondominio: number | null | undefined): { id_condominio?: string } {
  return idCondominio ? { id_condominio: String(idCondominio) } : {};
}

@Injectable()
export class AreasSociaisService {
  private readonly logger = new Logger(AreasSociaisService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly facial: FacialService,
    private readonly tenant: TenantAccessService,
  ) {
    // Tick novo — lembrete de confirmação (30 min antes) + cancelamento por
    // não-confirmação em áreas opt-in. Mesmo padrão dos ticks de facial.service
    // (setTimeout de warm-up + setInterval). 5 min de intervalo, casando com a
    // janela de 10 min do lembrete (ver `enviarLembretesConfirmacao`).
    setTimeout(() => void executarComLock(this.prisma, 'areas:tickConfirmacaoReservas', () => this.tickConfirmacaoReservas(), { intervaloMinimoMs: 5 * 60 * 1000 }), 5 * 60 * 1000).unref?.();
    setInterval(() => void executarComLock(this.prisma, 'areas:tickConfirmacaoReservas', () => this.tickConfirmacaoReservas(), { intervaloMinimoMs: 5 * 60 * 1000 }), 5 * 60 * 1000).unref?.();
  }

  /**
   * Vazio/ausente/0 vira `null` no banco — "sem limite", o mesmo estado de
   * todas as 8 áreas hoje. Só um inteiro positivo de fato configura um teto.
   */
  private parseLimiteMensal(valor: unknown): number | null {
    if (valor === undefined || valor === null || valor === '') return null;
    const n = Number(valor);
    if (!Number.isInteger(n) || n <= 0) return null;
    return n;
  }

  /**
   * O usuário autenticado é um OPERADOR (síndico/funcionário/porteiro), e não
   * um morador? Usado para isentar a administração do teto mensal por
   * apartamento — a isenção precisa valer em qualquer superfície (app do
   * síndico e portaria-web), não só onde o front lembra de mandar uma flag.
   *
   * Por que não `isOperador()` de tenant.util aqui: aquele helper trata
   * QUALQUER token com `id_condominio` como console da portaria — e o token do
   * morador também traz `id_condominio`, o que isentaria o condomínio inteiro
   * do limite. Aqui o papel vem do `typeAccess` (a mesma fonte que o resto
   * deste service usa para reconhecer 'Morador'), com o token da portaria-web
   * (sem `typeAccess`, mas com `turno` + condomínio) aceito à parte.
   */
  private ehOperador(user?: JwtPayload, typeAccessArg?: string): boolean {
    const tipo = (user?.typeAccess ?? user?.user?.typeAccess ?? typeAccessArg ?? '')
      .toString()
      .toLowerCase();
    if (tipo === 'morador') return false;
    if (
      ['sindico', 'funcionario', 'porteiro', 'operador'].includes(tipo)
    ) {
      return true;
    }
    if (
      (user as any)?.is_sindico === 1 ||
      (user as any)?.is_funcionario === 1 ||
      user?.user?.is_sindico === 1 ||
      user?.user?.is_funcionario === 1
    ) {
      return true;
    }
    // Token do login da portaria-web: `{ sub, nome, id_condominio, turno }`,
    // sem typeAccess nenhum.
    if (!tipo && user?.turno != null && !!user?.id_condominio) return true;
    return false;
  }

  private parseTime(timeStr: string | null | undefined): [number, number] {
    const s = String(timeStr ?? '00:00').trim();
    const match = s.match(/(\d{2}):(\d{2})/);
    if (match) {
      return [Number(match[1]), Number(match[2])];
    }
    return [0, 0];
  }

  /**
   * "Agora" no fuso do condomínio, devolvido como Date cujos acessores locais
   * (getFullYear/getHours/...) já falam o relógio de São Paulo. É essa a forma
   * que o resto do cálculo espera, porque os blocos são montados com
   * `new Date(ano, mês, dia, hora, minuto)` — comparar relógio com relógio.
   */
  private agoraNoFusoDoCondominio(): Date {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE_CONDOMINIO,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
    const p: Record<string, string> = {};
    for (const parte of fmt.formatToParts(new Date())) p[parte.type] = parte.value;
    // hourCycle h23 pode devolver "24" para meia-noite em alguns ICU.
    const hora = p.hour === '24' ? 0 : Number(p.hour);
    return new Date(Number(p.year), Number(p.month) - 1, Number(p.day), hora, Number(p.minute), Number(p.second), 0);
  }

  // Junta uma data (ano/mês/dia) com um horário (hora/minuto), ignorando o
  // "dia" de `time` — no banco hora_inicio/hora_termino são gravados como
  // 1970-01-01 + HH:mm, só o relógio importa.
  //
  // ATENÇÃO: `date`/`time` vêm de colunas DATE/TIME e são lidos com acessores
  // locais, então isto só devolve o relógio certo enquanto o processo estiver
  // em UTC (Railway está; TZ=America/Sao_Paulo no servidor QUEBRARIA isto).
  // A comparação passou a ser contra o "agora" de São Paulo — relógio de
  // parede contra relógio de parede —, então a janela lida aqui precisa ser a
  // do condomínio, não deslocada pelo fuso do processo.
  private combineDateTime(date: Date, time: Date | null | undefined): Date {
    const [h, m] = time ? [time.getHours(), time.getMinutes()] : [0, 0];
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0);
  }

  /**
   * Primeira reserva de `ags` (mesmo dia) cujo horário sobrepõe [de, ate) em
   * minutos — tocar na borda não conta. É a checagem da criação, reusada na
   * aprovação.
   */
  private conflitoDeHorario<T extends { hora_de: Date | null; hora_ate: Date | null }>(
    ags: T[],
    de: number,
    ate: number,
  ): T | undefined {
    return ags.find((a) => {
      if (!a.hora_de || !a.hora_ate) return false;
      const aDe = a.hora_de.getHours() * 60 + a.hora_de.getMinutes();
      const aAte = fimEmMinutos(a.hora_ate.getHours() * 60 + a.hora_ate.getMinutes());
      return de < aAte && fimEmMinutos(ate) > aDe;
    });
  }

  /** Fim da reserva no relógio do condomínio; término 00:00 (ou sem hora) é a meia-noite do fim do dia. */
  private fimDaReserva(data: Date, horaAte: Date | null | undefined): Date {
    const minutos = horaAte ? horaAte.getHours() * 60 + horaAte.getMinutes() : 0;
    if (fimEmMinutos(minutos) === 1440) {
      return new Date(data.getFullYear(), data.getMonth(), data.getDate() + 1, 0, 0, 0, 0);
    }
    return this.combineDateTime(data, horaAte);
  }

  /**
   * Fim da manutenção no relógio do condomínio. Término 00:00 que cairia no
   * início ou antes dele (20:00 → 00:00 no mesmo dia) é a meia-noite do fim
   * do dia — a mesma regra da reserva; com data de término posterior, 00:00
   * segue sendo o começo daquele dia.
   */
  private fimDaManutencao(inicio: Date, dataTermino: Date, horaTermino: Date | null | undefined): Date {
    const fim = this.combineDateTime(dataTermino, horaTermino);
    const meiaNoite = !horaTermino || (horaTermino.getHours() === 0 && horaTermino.getMinutes() === 0);
    if (meiaNoite && fim.getTime() <= inicio.getTime()) {
      return new Date(dataTermino.getFullYear(), dataTermino.getMonth(), dataTermino.getDate() + 1, 0, 0, 0, 0);
    }
    return fim;
  }

  /** Janela [início, fim) de uma linha de manutenção já gravada (com as duas datas). */
  private janelaDaManutencao(m: { data_inicio: Date | null; hora_inicio: Date | null; data_termino: Date | null; hora_termino: Date | null }) {
    const inicio = this.combineDateTime(m.data_inicio as Date, m.hora_inicio);
    return { inicio, fim: this.fimDaManutencao(inicio, m.data_termino as Date, m.hora_termino) };
  }

  // Colisão de intervalos [inicio, fim): true quando o bloco intersecta
  // alguma das janelas (parcial ou totalmente), tocar na borda não conta.
  private colideComJanela(inicioBloco: Date, fimBloco: Date, janelas: Array<{ inicio: Date; fim: Date }>): boolean {
    return janelas.some((j) => inicioBloco < j.fim && fimBloco > j.inicio);
  }

  /**
   * Resolve a imagem recebida do front em uma URL curta que caiba no
   * `varchar(500)` da coluna. Se vier um data URL (upload de arquivo),
   * sobe para o storage (R2) e usa a URL pública retornada. Se o upload
   * falhar ou o storage estiver desativado (e portanto devolver o próprio
   * data URL gigante), caímos na imagem padrão para nunca estourar a coluna.
   */
  private async resolveImagem(imagem: unknown, gravados: Gravados): Promise<string> {
    const valor = typeof imagem === 'string' ? imagem : '';

    // URL do bucket só se for a imagem que a área já tem (exigirArquivoDoRegistro).
    await this.storage.exigirArquivoDoRegistro(valor, gravados);
    if (this.storage.isDataUrl(valor)) {
      const uploaded = await this.storage.uploadDataUrl(valor, 'areas-sociais');
      if (uploaded && !this.storage.isDataUrl(uploaded)) {
        return uploaded;
      }
      this.logger.warn('Upload da imagem da área falhou ou storage desativado; usando imagem padrão.');
      return DEFAULT_AREA_IMAGE;
    }

    return valor;
  }

  // ==========================================
  // GESTÃO DE ÁREAS SOCIAIS
  // ==========================================
  async insert(idCondominio: number, areaSocial: any, user?: JwtPayload) {
    // Cadastrar espaço é de síndico ou funcionário com a flag `areas_sociais`:
    // o porteiro do console (token sem typeAccess) agenda e decide reserva,
    // mas não cria, edita nem exclui o espaço (decisão do dono, rodada 4).
    assertStaff(user, 'criar área social');
    await this.tenant.assertCondominio(idCondominio, user);
    // assertStaff so separa sindico/funcionario do resto. A flag e o que o sindico
    // desliga quando nao quer aquele funcionario mexendo nas areas.
    await this.tenant.assertPermissaoFuncionario(idCondominio, 'areas_sociais', user);
    if (!this.prisma.isConnected) {
      return { success: true };
    }

    // Upload do arquivo de imagem (data URL) ou validação da URL informada.
    const imagemUrl = await this.resolveImagem(areaSocial.imagem, []);

    const horariosStr = sanearHorarios(areaSocial.horarios ?? []);

    await this.prisma.areas_Sociais.create({
      data: {
        nome: areaSocial.nome,
        imagem: imagemUrl,
        precisa_agendar: Number(areaSocial.agendar ?? areaSocial.precisa_agendar ?? 0),
        precisa_autorizacao: Number(areaSocial.autorizacao ?? areaSocial.precisa_autorizacao ?? 0),
        precisa_pagamento: Number(areaSocial.pagar ?? areaSocial.precisa_pagamento ?? 0),
        // Opt-in de confirmação de presença. Default 0 — área nova não muda
        // de comportamento sem o síndico marcar explicitamente.
        exige_confirmacao: Number(areaSocial.exige_confirmacao ?? 0) ? 1 : 0,
        horarios: horariosStr,
        capacidade: Number(areaSocial.capacidade ?? 0),
        // Vazio/ausente = sem limite (comportamento de sempre). Só vira teto
        // de verdade quando o síndico digita um número > 0.
        limite_mensal_apto: this.parseLimiteMensal(areaSocial.limite_mensal_apto),
        id_condominio: Number(idCondominio),
        // Regra é texto livre do síndico; sem regra cadastrada o app não
        // exige aceite nenhum (não faz sentido aceitar "o nada").
        regras: typeof areaSocial.regras === 'string' && areaSocial.regras.trim() !== '' ? areaSocial.regras : null,
      },
    });

    return { success: true };
  }

  async update(idCondominio: number, areaSocial: any, user?: JwtPayload) {
    assertStaff(user, 'editar área social');
    await this.tenant.assertCondominio(idCondominio, user);
    await this.tenant.assertPermissaoFuncionario(idCondominio, 'areas_sociais', user);
    if (!this.prisma.isConnected) {
      return { success: true };
    }

    const imagemUrl = await this.resolveImagem(areaSocial.imagem, async () => {
      const atual = await this.prisma.areas_Sociais.findFirst({
        where: { id: Number(areaSocial.id), id_condominio: Number(idCondominio) },
        select: { imagem: true },
      });
      return [atual?.imagem];
    });

    // Mesma regra de `regras`/`limite_mensal_apto` (ver abaixo): chave ausente
    // = "não mexe nessa coluna". Sem isto, qualquer cliente que não mandasse
    // a grade semanal (a tela de áreas da portaria-web, que até então nem
    // recebia `horarios` na listagem) apagava os horários da área ao salvar
    // qualquer outro campo.
    const horariosPatch = areaSocial.horarios === undefined
      ? {}
      : { horarios: sanearHorarios(areaSocial.horarios ?? []) };

    // Idem para "exige pagamento" e capacidade: nenhuma das duas é editável na
    // tela de áreas da web, que portanto não as envia — e escrever
    // `Number(undefined ?? 0)` desligava o pagamento e zerava a capacidade
    // configuradas em outra superfície. Aceita as duas grafias do campo de
    // pagamento (`pagar` do app antigo, `precisa_pagamento`).
    const pagamentoInformado =
      areaSocial.pagar !== undefined || areaSocial.precisa_pagamento !== undefined;
    const pagamentoPatch = pagamentoInformado
      ? { precisa_pagamento: Number(areaSocial.pagar ?? areaSocial.precisa_pagamento ?? 0) }
      : {};

    const capacidadePatch = areaSocial.capacidade === undefined
      ? {}
      : { capacidade: Number(areaSocial.capacidade ?? 0) };

    // O app publicado não manda `regras` no payload de edição. Se a chave não
    // veio, a coluna nem entra no update — senão o morador/síndico editando
    // capacidade pelo app apagava silenciosamente o texto cadastrado na web.
    // Chave presente e vazia continua significando "apagar as regras".
    const regrasPatch = areaSocial.regras === undefined
      ? {}
      : { regras: typeof areaSocial.regras === 'string' && areaSocial.regras.trim() !== '' ? areaSocial.regras : null };

    // Mesmo cuidado de `regras`: o app publicado não manda `limite_mensal_apto`
    // no payload de edição. Se a chave não veio, a coluna nem entra no
    // update — senão editar qualquer outro campo pela versão antiga do app
    // apagava silenciosamente um teto que o síndico configurou pela web.
    // Chave presente (mesmo null/vazia) significa "aplicar este valor",
    // incluindo limpar o limite de propósito.
    const limitePatch = areaSocial.limite_mensal_apto === undefined
      ? {}
      : { limite_mensal_apto: this.parseLimiteMensal(areaSocial.limite_mensal_apto) };

    // Mesmo cuidado das demais flags opcionais: o app publicado não conhece
    // este campo e não o envia — chave ausente não pode apagar o opt-in que o
    // síndico configurou pela web.
    const exigeConfirmacaoPatch = areaSocial.exige_confirmacao === undefined
      ? {}
      : { exige_confirmacao: Number(areaSocial.exige_confirmacao) ? 1 : 0 };

    await this.prisma.areas_Sociais.updateMany({
      where: {
        id: Number(areaSocial.id),
        id_condominio: Number(idCondominio),
      },
      data: {
        nome: areaSocial.nome,
        ...(imagemUrl ? { imagem: imagemUrl } : {}),
        precisa_agendar: Number(areaSocial.agendar ?? areaSocial.precisa_agendar ?? 0),
        precisa_autorizacao: Number(areaSocial.autorizacao ?? areaSocial.precisa_autorizacao ?? 0),
        ...pagamentoPatch,
        ...horariosPatch,
        ...capacidadePatch,
        ...limitePatch,
        ...regrasPatch,
        ...exigeConfirmacaoPatch,
      },
    });

    return { success: true };
  }

  async remove(id: number, user?: JwtPayload) {
    assertStaff(user, 'remover área social');
    if (!this.prisma.isConnected) return { success: true };
    const area = await this.prisma.areas_Sociais.findUnique({ where: { id: Number(id) } });
    if (!area) throw new NotFoundException('Área social não encontrada');
    await this.tenant.assertEntidade(area.id_condominio, user, `área social #${id}`);
    await this.tenant.assertPermissaoFuncionario(area.id_condominio, 'areas_sociais', user);

    // O terminal ficaria com id_area_social = NULL (SetNull): deixa de ser
    // "de reserva" e passa a receber todos os moradores no próximo sync. O
    // desativado também conta: reativado, voltaria sem espaço. Vem antes das
    // reservas por ser a consulta mais barata e a que exige outra tela.
    const terminais = await this.prisma.facial_Devices.count({ where: { id_area_social: area.id } });
    if (terminais > 0) {
      throw new ConflictException(
        (terminais === 1
          ? 'Este espaço tem um terminal facial ligado a ele. '
          : `Este espaço tem ${terminais} terminais faciais ligados a ele. `) +
          'Em Terminais faciais, ligue o terminal a outro espaço ou exclua o terminal antes de excluir este espaço ' +
          '(terminal desativado também conta). Sem espaço, o terminal passaria a liberar todos os moradores.',
      );
    }

    // O delete leva as reservas em cascata — sem cancelar, sem avisar o
    // morador e sem tirá-lo do terminal. Reserva ativa por acontecer segura a
    // exclusão: cancelar antes avisa o dono pelo caminho de sempre.
    const agora = this.agoraNoFusoDoCondominio();
    const ativas = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: { id_area_social: area.id, status: { in: ['pendente', 'aprovado'] }, data: { gte: hojeBrasilia() } },
      select: { id: true, data: true, hora_de: true, hora_ate: true },
      orderBy: [{ data: 'asc' }, { hora_de: 'asc' }],
    });
    const porAcontecer = ativas.filter((a) => !a.data || this.fimDaReserva(a.data, a.hora_ate) > agora);
    if (porAcontecer.length > 0) {
      const n = porAcontecer.length;
      // As próximas (até 3), para o síndico saber quais cancelar.
      const proximas = porAcontecer
        .slice(0, 3)
        .map((a) => {
          const dia = a.data ? a.data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
          const de = a.hora_de ? a.hora_de.toTimeString().substring(0, 5) : '';
          return `${dia}${de ? ' às ' + de : ''}`.trim();
        })
        .filter(Boolean);
      const lista = proximas.length ? ` (${proximas.join(', ')}${n > proximas.length ? ' e outras' : ''})` : '';
      throw new ConflictException(
        n === 1
          ? `Este espaço tem 1 reserva ativa por acontecer${lista}. Cancele-a antes de excluir o espaço.`
          : `Este espaço tem ${n} reservas ativas por acontecer${lista}. Cancele-as antes de excluir o espaço.`,
      );
    }

    await this.prisma.areas_Sociais.delete({ where: { id: Number(id) } });
    return { success: true };
  }

  async getAll(idCondominio: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    if (!this.prisma.isConnected) {
      return [
        { id: 1, nome: 'Churrasqueira Gourmet', imagem: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?w=600' },
        { id: 2, nome: 'Salão de Festas', imagem: 'https://images.unsplash.com/photo-1519671482749-fd09be7ccebf?w=600' },
      ];
    }

    const areas = await this.prisma.areas_Sociais.findMany({
      where: { id_condominio: Number(idCondominio) },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        nome: true,
        imagem: true,
        capacidade: true,
        limite_mensal_apto: true,
        precisa_agendar: true,
        precisa_autorizacao: true,
        precisa_pagamento: true,
        // Opt-in de confirmação de presença — a tela de áreas da web precisa
        // ler o estado atual para mostrar o toggle já marcado.
        exige_confirmacao: true,
        regras: true,
        // A grade semanal precisa vir na listagem: a tela de áreas da
        // portaria-web edita a partir DESTE payload e devolve o objeto inteiro
        // no update. Sem `horarios` aqui, o front mandava um default de
        // 08:00–22:00 nos 7 dias e substituía a grade real da área a cada
        // salvamento.
        horarios: true,
        _count: { select: { devices: true } },
      },
    });

    const ocupacaoMap = await this.getOcupacaoPorArea(Number(idCondominio));

    return areas.map(a => {
      const { _count, ...rest } = a;
      const temMonitoramento = (_count?.devices ?? 0) > 0;
      // Mesma forma do `get()`: array já parseado. Coluna vazia/corrompida
      // vira [] em vez de derrubar a listagem inteira.
      let horariosObj: any[] = [];
      try {
        horariosObj = a.horarios ? JSON.parse(a.horarios) : [];
      } catch {
        horariosObj = [];
      }
      return {
        ...rest,
        horarios: Array.isArray(horariosObj) ? horariosObj : [],
        imagem: a.imagem && a.imagem.trim() !== '' ? a.imagem : DEFAULT_AREA_IMAGE,
        tem_monitoramento: temMonitoramento,
        ocupacao: temMonitoramento ? (ocupacaoMap.get(a.id) ?? 0) : 0,
      };
    });
  }

  /**
   * Ocupação atual ("quantas pessoas estão dentro agora") por área de lazer,
   * derivada dos acessos faciais/catraca dos dispositivos vinculados à área.
   *
   * Para cada pessoa, entre os dispositivos DAQUELA área, olhamos o último
   * evento entrada/saída do DIA — se for `entrada`, a pessoa está dentro.
   * Contamos pessoas distintas dentro. Reset diário à meia-noite: eventos de
   * ontem não contam (uma `entrada` sem `saída` não fica presa para sempre).
   *
   * Retorna um Map<id_area_social, ocupacao>. Áreas sem ninguém dentro ficam
   * ausentes do Map (o chamador usa 0 como default).
   */
  private async getOcupacaoPorArea(idCondominio: number): Promise<Map<number, number>> {
    const { inicio: inicioDoDia } = intervaloHojeBrasilia();

    // Agrupa por (área, pessoa) e mantém só o último evento do dia via
    // GROUP_CONCAT ordenado desc + primeiro elemento. Portável (MySQL 5.7+) e,
    // como só lemos o primeiro item, o limite de GROUP_CONCAT não afeta.
    const rows = await this.prisma.$queryRaw<Array<{ area: number; ocupacao: bigint | number }>>`
      SELECT sub.area AS area, COUNT(*) AS ocupacao
      FROM (
        SELECT d.id_area_social AS area,
               COALESCE(CONCAT('mor#', af.id_morador), CONCAT('pre#', af.id_prestador),
                        CONCAT('pes#', af.id_pessoa_ref), CONCAT('vis#', af.id_visitante),
                        CONCAT(af.tipo_pessoa, '#', af.id_pessoa), af.face_id) AS pessoa,
               SUBSTRING_INDEX(
                 GROUP_CONCAT(af.evento ORDER BY af.timestamp DESC, af.id DESC), ',', 1
               ) AS ultimo_evento
        FROM Acessos_Facial af
        JOIN Facial_Devices d
          ON d.id = af.id_device AND d.id_area_social IS NOT NULL
        WHERE af.id_condominio = ${idCondominio}
          AND af.evento IN ('entrada', 'saida')
          AND af.timestamp >= ${inicioDoDia}
        GROUP BY d.id_area_social, pessoa
      ) sub
      WHERE sub.ultimo_evento = 'entrada'
      GROUP BY sub.area
    `;

    const map = new Map<number, number>();
    for (const r of rows) {
      map.set(Number(r.area), Number(r.ocupacao));
    }
    return map;
  }

  async get(idCondominio: number, idArea: number, user?: JwtPayload) {
    if (!this.prisma.isConnected) {
      const mockHorarios = Array.from({ length: 7 }).map(() => ({
        horarios: [{ horarioDe: '10:00', horarioAte: '14:00' }, { horarioDe: '15:00', horarioAte: '22:00' }],
      }));
      return {
        id: idArea,
        nome: 'Churrasqueira Gourmet',
        imagem: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?w=600',
        precisa_agendar: 1,
        precisa_autorizacao: 0,
        precisa_pagamento: 0,
        capacidade: 25,
        horarios: mockHorarios,
        agendamentos: [],
        horarios_livres: {
          '15/05/2026': [{ horarioDe: '10:00', horarioAte: '14:00' }],
        },
        manutencoes: [],
        regras: null,
      };
    }

    const area = await this.prisma.areas_Sociais.findUnique({
      where: { id: Number(idArea) },
    });

    if (!area) throw new NotFoundException('Área social não encontrada');
    await this.tenant.assertEntidade(area.id_condominio, user, `área social #${idArea}`);

    let horariosObj: any[] = [];
    try {
      horariosObj = area.horarios ? JSON.parse(area.horarios) : [];
    } catch {
      horariosObj = [];
    }

    // Relógio do condomínio, não o do servidor (ver TIMEZONE_CONDOMINIO).
    const agora = this.agoraNoFusoDoCondominio();
    const hojeBase = new Date(agora);
    hojeBase.setHours(0, 0, 0, 0);

    // Buscar agendamentos futuros (data > ontem) — ontem também sai do "hoje"
    // do condomínio, senão às 21h BRT (já 00h UTC) as reservas do dia atual do
    // morador ficavam de fora e o horário aparecia como livre.
    const ontem = new Date(hojeBase);
    ontem.setDate(ontem.getDate() - 1);

    const agendamentosDb = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        id_area_social: Number(idArea),
        data: { gt: ontem },
      },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: [{ data: 'asc' }, { hora_de: 'asc' }],
    });

    // Lista completa devolvida na resposta — é a agenda da área (síndico vê o
    // histórico), então NÃO filtra por status.
    const agendamentos = agendamentosDb.map(ag => {
      const dataStr = ag.data
        ? ag.data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : '';
      const horaDeStr = ag.hora_de ? ag.hora_de.toTimeString().substring(0, 5) : '';
      const horaAteStr = ag.hora_ate ? ag.hora_ate.toTimeString().substring(0, 5) : '';

      return {
        id: ag.id,
        bloco: ag.apartamento?.bloco ?? '',
        apto: ag.apartamento?.apto ?? '',
        data: dataStr,
        horaDe: horaDeStr,
        horaAte: horaAteStr,
        status: ag.status,
        convidados: ag.convidados ?? null,
        confirmada_em: ag.confirmada_em ?? null,
      };
    });

    // Só reserva 'pendente' ou 'aprovado' ocupa de fato o horário — o mesmo
    // filtro que insertAgendamento usa na checagem de conflito. Sem isso uma
    // reserva recusada continuava sumindo com o horário na tela.
    const agendamentosOcupam = agendamentos.filter(ag => ['pendente', 'aprovado'].includes(ag.status));

    // Manutenções desta área que ainda não terminaram — passadas não afetam
    // horário nenhum. Comparação por data+hora combinadas (não só data), já
    // que a manutenção pode terminar no meio do dia.
    const manutencoesDb = await this.prisma.areas_Sociais_Manutencoes.findMany({
      where: { id_area_social: Number(idArea) },
      orderBy: [{ data_inicio: 'asc' }],
    });
    const manutencoesAtivas = manutencoesDb
      // Linha sem data de início ou término não delimita janela nenhuma: cair
      // no epoch criava 1970 → término, que intersecta TUDO e deixava a área
      // sem nenhum horário disponível.
      .filter(m => m.data_inicio != null && m.data_termino != null)
      .map(m => ({ raw: m, ...this.janelaDaManutencao(m) }))
      .filter(m => m.fim > agora);

    // Calcular horários livres para 60 dias, incluindo hoje
    const horariosLivres: Record<string, any[]> = {};

    for (let i = 0; i < 60; i++) {
      const currDate = new Date(hojeBase);
      currDate.setDate(currDate.getDate() + i);
      // currDate já carrega o dia do condomínio (veio de hojeBase), então a
      // chave dd/MM/yyyy e as comparações abaixo falam do mesmo dia.
      const dataFormatada = currDate.toLocaleDateString('pt-BR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
      });
      // Lógica de dia da semana do legado (Segunda = 0, Domingo = 6)
      const dayRaw = currDate.getDay();
      const weekDay = dayRaw - 1 < 0 ? 6 : dayRaw - 1;
      const ehHoje = i === 0;

      if (horariosObj[weekDay] && Array.isArray(horariosObj[weekDay].horarios) && horariosObj[weekDay].horarios.length > 0) {
        let blocos: any[] = JSON.parse(JSON.stringify(horariosObj[weekDay].horarios));

        // Bloco que atravessa a meia-noite (22:00–02:00) ou com fim antes do
        // início: a reserva desse bloco dá 400, então ele não é oferecido.
        // 00:00/24:00 no fim é o fim do dia e segue valendo.
        blocos = blocos.filter(h => {
          const [hDe, mDe] = this.parseTime(h.horarioDe);
          const [hAte, mAte] = this.parseTime(h.horarioAte);
          return fimEmMinutos(hAte * 60 + mAte) > hDe * 60 + mDe;
        });

        if (ehHoje) {
          // Hoje: descarta bloco cujo fim já passou — oferecer horário vencido
          // troca um defeito por outro.
          blocos = blocos.filter(h => {
            const [hAte, mAte] = this.parseTime(h.horarioAte);
            const fimBloco = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate(), hAte, mAte, 0, 0);
            return fimBloco > agora;
          });
        }

        // Remove bloco que intersecta alguma janela de manutenção ativa.
        blocos = blocos.filter(h => {
          const [hDe, mDe] = this.parseTime(h.horarioDe);
          const [hAte, mAte] = this.parseTime(h.horarioAte);
          const inicioBloco = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate(), hDe, mDe, 0, 0);
          const fimBloco = new Date(currDate.getFullYear(), currDate.getMonth(), currDate.getDate(), hAte, mAte, 0, 0);
          return !this.colideComJanela(inicioBloco, fimBloco, manutencoesAtivas);
        });

        if (blocos.length > 0) {
          horariosLivres[dataFormatada] = blocos;
        }
      }
    }

    // Remover horários já ocupados por reserva ativa (pendente/aprovado)
    agendamentosOcupam.forEach(ag => {
      const dataAg = ag.data;
      if (horariosLivres[dataAg]) {
        horariosLivres[dataAg] = horariosLivres[dataAg].filter(h => !blocoColideComReserva(h, ag));

        if (horariosLivres[dataAg].length === 0) {
          delete horariosLivres[dataAg];
        }
      }
    });

    // Campo adicional para a tela explicar por que um dia sumiu.
    const manutencoes = manutencoesAtivas.map(m => ({
      id: m.raw.id,
      descricao: m.raw.descricao ?? '',
      data_inicio: m.raw.data_inicio
        ? m.raw.data_inicio.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : '',
      hora_inicio: m.raw.hora_inicio ? m.raw.hora_inicio.toTimeString().substring(0, 5) : '',
      data_termino: m.raw.data_termino
        ? m.raw.data_termino.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : '',
      hora_termino: m.raw.hora_termino ? m.raw.hora_termino.toTimeString().substring(0, 5) : '',
    }));

    // Ocupação atual desta área (contador "quantas pessoas estão dentro agora").
    const [ocupacaoMap, devicesCount] = await Promise.all([
      this.getOcupacaoPorArea(area.id_condominio),
      this.prisma.facial_Devices.count({ where: { id_area_social: area.id } }),
    ]);
    const temMonitoramento = devicesCount > 0;

    return {
      id: area.id,
      nome: area.nome,
      imagem: area.imagem && area.imagem.trim() !== '' ? area.imagem : DEFAULT_AREA_IMAGE,
      precisa_agendar: area.precisa_agendar,
      precisa_autorizacao: area.precisa_autorizacao,
      precisa_pagamento: area.precisa_pagamento,
      exige_confirmacao: area.exige_confirmacao ?? 0,
      capacidade: area.capacidade ?? 0,
      limite_mensal_apto: area.limite_mensal_apto ?? null,
      id_condominio: area.id_condominio,
      tem_monitoramento: temMonitoramento,
      ocupacao: temMonitoramento ? (ocupacaoMap.get(area.id) ?? 0) : 0,
      horarios: horariosObj,
      agendamentos,
      horarios_livres: horariosLivres,
      manutencoes,
      regras: area.regras ?? null,
    };
  }

  // ==========================================
  // AGENDAMENTOS E RESERVAS
  // ==========================================
  async insertAgendamento(agendamento: any, userId: number | null, typeAccess: string, user?: JwtPayload) {
    if (!this.prisma.isConnected) return { success: true };

    // A área precisa existir e pertencer ao condomínio do operador — sem
    // isso, um usuário de outro condomínio reserva (ou vê conflitos de)
    // uma área alheia só chutando id_area_social.
    const areaAlvo = await this.prisma.areas_Sociais.findUnique({
      where: { id: Number(agendamento.id_area_social) },
    });
    if (!areaAlvo) throw new NotFoundException('Área social não encontrada');
    await this.tenant.assertEntidade(areaAlvo.id_condominio, user, 'área social');

    // Reserva feita pelo síndico/porteiro em nome de um morador (via web).
    // Neste caso a reserva deve pertencer ao morador do apartamento escolhido
    // (para aparecer em "minhas reservas" e disparar push para ele), e a
    // checagem de isolamento de morador não se aplica.
    const peloSindico = !!agendamento.agendarPeloSindico;
    // Isenção do teto mensal: é PAPEL, não flag. A flag `agendarPeloSindico`
    // só é enviada pela portaria-web; o app do síndico nunca a manda, então
    // amarrar a isenção nela deixava o síndico logado no app preso ao limite
    // do apartamento ("limite atingido", sem override) na hora de reservar
    // para um evento do condomínio. A flag continua valendo para o que ela
    // sempre significou (dono da reserva + auto-aprovação), aqui só somamos o
    // papel autenticado.
    const isentoDoLimite = peloSindico || this.ehOperador(user, typeAccess);
    // Sem essa checagem, qualquer morador mandava agendarPeloSindico:true e
    // auto-aprovava a própria reserva pulando a fila de autorização.
    if (peloSindico) {
      assertOperador(user, 'agendar em nome de outro morador (auto-aprovação)');
      // Reservar em nome de um apartamento nasce 'aprovado' e enrola os
      // moradores dele no facial da área: é gestão de reservas, a mesma
      // decisão que a flag `areas_sociais` já controla no aprovar/recusar.
      // A reserva do próprio funcionário (sem agendarPeloSindico) não passa
      // por aqui — ver areas-sociais.permissao.spec.
      await this.tenant.assertPermissaoFuncionario(areaAlvo.id_condominio, 'areas_sociais', user);
    }
    let donoReservaId: number | null = userId ? Number(userId) : null;

    if (peloSindico) {
      // O apartamento vem do corpo: precisa ser do condomínio da área, senão
      // a reserva (e o push) iam para um morador de outro prédio.
      const aptoAlvo = await this.prisma.apartamentos.findUnique({
        where: { id: Number(agendamento.id_apartamento) },
        select: { id_condominio: true },
      });
      if (!aptoAlvo || aptoAlvo.id_condominio !== areaAlvo.id_condominio) {
        throw new BadRequestException('Apartamento inválido para esta área.');
      }
      // Resolve o morador vinculado ao apartamento; se não houver, o próprio
      // operador é o dono — pelo Users.id real. No token da portaria-web o
      // `sub` é Funcionarios_Portaria.id e a reserva ia para o morador de
      // mesmo número.
      const vinculo = await this.prisma.apartamentos_Users.findFirst({
        where: { id_apto: Number(agendamento.id_apartamento) },
        select: { id_user: true },
        orderBy: { id: 'asc' },
      });
      if (vinculo?.id_user) {
        donoReservaId = vinculo.id_user;
      } else {
        const idOperador = idUsuarioDoToken(user);
        if (!idOperador) {
          throw new BadRequestException(
            'Este apartamento não tem morador vinculado. Vincule um morador antes de reservar em nome dele.',
          );
        }
        donoReservaId = idOperador;
      }
    } else if (typeAccess === 'Morador') {
      // Validação de isolamento para moradores: o apartamento é dele E do condomínio da área
      // (senão a reserva de uma área daqui saía em nome de uma unidade de outro prédio).
      const aptosUser = await this.prisma.apartamentos_Users.findMany({
        where: { id_user: Number(userId), apartamento: { id_condominio: areaAlvo.id_condominio } },
        select: { id_apto: true },
      });
      const idsPermitidos = aptosUser.map(a => a.id_apto);
      if (!idsPermitidos.includes(Number(agendamento.id_apartamento))) {
        throw new ForbiddenException('Você só pode agendar para o seu próprio apartamento.');
      }
    }

    // Operador sem Users.id (porteiro do console) só reserva "em nome do apartamento".
    if (!donoReservaId) {
      throw new BadRequestException('Escolha o apartamento e reserve em nome dele.');
    }
    if (!peloSindico && typeAccess !== 'Morador') {
      // F4-2 (11/12): síndico/funcionário pelo app SEM agendarPeloSindico aceitava qualquer id_apartamento — de
      // outro condomínio inclusive — e, em área sem aprovação, a reserva nascia aprovada e enrolava os moradores
      // dessa unidade no terminal, contornando a flag `areas_sociais`. Agora: unidade do condomínio da área e, se
      // não for a do próprio usuário, a flag (síndico e console passam).
      const aptoAlvo = agendamento.id_apartamento
        ? await this.prisma.apartamentos.findUnique({
            where: { id: Number(agendamento.id_apartamento) },
            select: { id_condominio: true },
          })
        : null;
      if (!aptoAlvo || aptoAlvo.id_condominio !== areaAlvo.id_condominio) {
        throw new BadRequestException('Apartamento inválido para esta área.');
      }
      const daPropriaUnidade = userId
        ? await this.prisma.apartamentos_Users.findFirst({
            where: { id_user: Number(userId), id_apto: Number(agendamento.id_apartamento) },
            select: { id_apto: true },
          })
        : null;
      if (!daPropriaUnidade) {
        await this.tenant.assertOperadorCom(areaAlvo.id_condominio, 'areas_sociais', user, 'reservar área para outra unidade');
      }
    }

    // Converter string DD/MM/YYYY para Date
    const parts = agendamento.data.split('/');
    const dataObj = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));

    // Criar datas para hora_de e hora_ate
    const [hDe, mDe] = this.parseTime(agendamento.horaDe);
    const [hAte, mAte] = this.parseTime(agendamento.horaAte);

    const horaDeObj = new Date(1970, 0, 1, hDe, mDe, 0);
    const horaAteObj = new Date(1970, 0, 1, hAte, mAte, 0);

    // Conferir conflito e gravar sob um lock por área e dia (D2): conferido em
    // memória, dois pedidos juntos no mesmo horário viam o dia livre e os dois
    // gravavam. A aprovação usa o mesmo lock (updateStatusAgendamento).
    const diaDoLock = `${parts[2]}-${String(parts[1]).padStart(2, '0')}-${String(parts[0]).padStart(2, '0')}`;
    const gravado = await comLock(
      this.prisma as any,
      `area:${Number(agendamento.id_area_social)}:${diaDoLock}`,
      async () => {
        // Buscar agendamentos do dia para comparar em memória, evitando problemas de timezone no banco
        const agendamentosDia = await this.prisma.areas_Sociais_Agendamentos.findMany({
          where: {
            id_area_social: Number(agendamento.id_area_social),
            data: dataObj,
            status: { in: ['pendente', 'aprovado'] },
          },
        });

        const requestedDe = hDe * 60 + mDe;
        const requestedAte = hAte * 60 + mAte;
        // 00:00 no término é o fim do dia (1440); fora isso o fim vem depois do início.
        if (fimEmMinutos(requestedAte) <= requestedDe) {
          throw new BadRequestException('O término da reserva precisa ser depois do início.');
        }

        // Reserva no passado não faz sentido (e some da fila, que só lista de ontem
        // em diante). Compara no fuso do condomínio, não no do servidor (UTC).
        const agoraBr = agoraEmBrasilia();
        const diaPedido = `${parts[2]}-${String(parts[1]).padStart(2, '0')}-${String(parts[0]).padStart(2, '0')}`;
        if (diaPedido < agoraBr.dia || (diaPedido === agoraBr.dia && fimEmMinutos(requestedAte) <= agoraBr.minutos)) {
          throw new BadRequestException('Não é possível reservar uma data ou horário que já passou.');
        }

        const conflito = this.conflitoDeHorario(agendamentosDia, requestedDe, requestedAte);

        if (conflito) {
          throw new BadRequestException('Este espaço já possui um agendamento ativo que conflita com o horário solicitado.');
        }

        // Recusa reserva que caia em manutenção — tirar da lista de horarios_livres
        // não basta porque a rota aceita POST direto, sem passar pela tela.
        const manutencoesDb = await this.prisma.areas_Sociais_Manutencoes.findMany({
          where: { id_area_social: Number(agendamento.id_area_social) },
        });
        // Mesma regra do get: manutenção sem data de início/término não bloqueia
        // nada (com o epoch, uma linha meia-boca recusava toda reserva da área).
        const janelasManutencao = manutencoesDb
          .filter(m => m.data_inicio != null && m.data_termino != null)
          .map(m => this.janelaDaManutencao(m));
        const inicioBlocoSolicitado = this.combineDateTime(dataObj, horaDeObj);
        const fimBlocoSolicitado = this.fimDaReserva(dataObj, horaAteObj);
        if (this.colideComJanela(inicioBlocoSolicitado, fimBlocoSolicitado, janelasManutencao)) {
          throw new BadRequestException('Esta área está em manutenção no horário solicitado.');
        }

        // Limite mensal por apartamento (null/0 = sem limite, comportamento de
        // sempre). Reserva feita pelo síndico não conta nem é bloqueada — é a
        // administração resolvendo, não o morador tentando monopolizar a área.
        // O mês é o da DATA SOLICITADA (não o de "agora"): reservar em janeiro
        // para março conta contra março. `dataObj` já foi montado a partir dos
        // componentes DD/MM/YYYY do próprio pedido, então ler ano/mês dele com
        // getFullYear()/getMonth() (sem passar por Intl/UTC) preserva o mesmo
        // calendário que o morador digitou — nada de decidir a virada de mês
        // pelo relógio do servidor.
        if (!isentoDoLimite && areaAlvo.limite_mensal_apto && areaAlvo.limite_mensal_apto > 0) {
          const anoAlvo = dataObj.getFullYear();
          const mesAlvo = dataObj.getMonth();
          const primeiroDiaMes = new Date(anoAlvo, mesAlvo, 1);
          const primeiroDiaProxMes = new Date(anoAlvo, mesAlvo + 1, 1);

          const agendamentosNoMes = await this.prisma.areas_Sociais_Agendamentos.findMany({
            where: {
              id_area_social: Number(agendamento.id_area_social),
              id_apartamento: Number(agendamento.id_apartamento),
              status: { in: ['pendente', 'aprovado'] },
              data: { gte: primeiroDiaMes, lt: primeiroDiaProxMes },
            },
          });

          // Pedido pendente cujo horário já terminou não vai mais acontecer
          // (ninguém decidiu a tempo): não come a cota do mês. Aprovada que já
          // passou continua contando — o apartamento usou a área.
          const agoraBr = this.agoraNoFusoDoCondominio();
          const queContam = agendamentosNoMes.filter(
            (a) => a.status !== 'pendente' || !a.data || this.fimDaReserva(a.data, a.hora_ate) > agoraBr,
          );

          if (queContam.length >= areaAlvo.limite_mensal_apto) {
            const nomeMes = primeiroDiaMes.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
            throw new BadRequestException(
              `Este apartamento já atingiu o limite de ${areaAlvo.limite_mensal_apto} reserva(s) por mês nesta área em ${nomeMes}.`,
            );
          }
        }

        // Convidados é opcional (app antigo não manda o campo — null continua
        // válido e não é checado). Só quando um valor é de fato enviado é que
        // validamos: precisa ser inteiro positivo e, se a área tem capacidade
        // configurada (>0), não pode ultrapassá-la. Capacidade 0/nula = "não
        // configurada" — sem limite nenhum.
        let convidados: number | null = null;
        if (agendamento.convidados !== undefined && agendamento.convidados !== null && agendamento.convidados !== '') {
          const convidadosNum = Number(agendamento.convidados);
          if (!Number.isInteger(convidadosNum) || convidadosNum <= 0) {
            throw new BadRequestException('Número de convidados inválido.');
          }
          if (areaAlvo.capacidade && areaAlvo.capacidade > 0 && convidadosNum > areaAlvo.capacidade) {
            throw new BadRequestException(`Esta área comporta no máximo ${areaAlvo.capacidade} pessoas (incluindo os moradores).`);
          }
          convidados = convidadosNum;
        }

        // Definir status inicial baseado na regra da área.
        // Reserva criada pelo síndico/porteiro já entra aprovada (a própria
        // criação pela administração equivale à aprovação).
        const area = areaAlvo;

        const statusInicial = peloSindico
          ? 'aprovado'
          : area?.precisa_autorizacao === 1 ? 'pendente' : 'aprovado';

        const novo = await this.prisma.areas_Sociais_Agendamentos.create({
          data: {
            id_area_social: Number(agendamento.id_area_social),
            id_user: donoReservaId,
            id_apartamento: Number(agendamento.id_apartamento),
            data: dataObj,
            hora_de: horaDeObj,
            hora_ate: horaAteObj,
            status: statusInicial,
            convidados,
            // Quem agendou fica em criado_por_nome; aprovado_por_nome é só de quem
            // aprovou (updateStatusAgendamento). A reserva da administração nasce
            // aprovada sem "aprovador".
            criado_por_nome: nomeDeQuemAgendou(user),
          },
        });
        return { criado: novo, statusInicial };
      },
      { esperaSegundos: ESPERA_LOCK_DIA_AREA_S, duracaoMaximaMs: DURACAO_LOCK_DIA_AREA_MS },
    );
    if (!gravado.obtido) throw new ConflictException(MSG_DIA_AREA_OCUPADO);
    const { criado, statusInicial } = gravado.valor;

    // Já nasceu aprovada → enrola os moradores do apto no facial da área.
    if (statusInicial === 'aprovado') {
      this.facial
        .syncReservaArea(criado.id)
        .catch((err) => this.logger.warn(`syncReservaArea (insert) ag ${criado.id}: ${err?.message ?? err}`));
    }

    return { success: true, status: statusInicial };
  }

  async removeAgendamento(id: number, userId: number | null, typeAccess: string, user?: JwtPayload) {
    if (!this.prisma.isConnected) return { success: true };

    const agTenantCheck = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id: Number(id) },
      include: { area: { select: { id_condominio: true, controle_acesso_facial: true } } },
    });
    if (!agTenantCheck) throw new NotFoundException('Agendamento não encontrado.');
    await this.tenant.assertEntidade(agTenantCheck.area?.id_condominio, user, `agendamento #${id}`);

    if (typeAccess === 'Morador') {
      if (agTenantCheck.id_user !== Number(userId)) {
        throw new ForbiddenException('Você só pode remover seus próprios agendamentos.');
      }
    }
    // Apagar a reserva de OUTRO morador é gestão de reservas: o funcionário
    // precisa da flag `areas_sociais`. A própria reserva ele apaga como
    // qualquer morador.
    if (agTenantCheck.id_user !== Number(userId)) {
      await this.tenant.assertPermissaoFuncionario(agTenantCheck.area?.id_condominio, 'areas_sociais', user);
    }

    // Reserva usada não sai: apagá-la tirava o uso do limite mensal (o morador
    // reservava de novo) e o console perdia quem usou a área. Mesma regra do
    // cancelar em updateStatusAgendamento.
    const agAntes = agTenantCheck;
    if (
      agAntes.status === 'aprovado' &&
      agAntes.data &&
      this.fimDaReserva(agAntes.data, agAntes.hora_ate) <= this.agoraNoFusoDoCondominio()
    ) {
      throw new ConflictException('Esta reserva já aconteceu.');
    }

    // O "Excluir" do app sobre reserva ativa é o morador desistindo: vira
    // 'cancelado' e fica no histórico (não conta mais no limite). Condicional
    // ao status lido, como em updateStatusAgendamento.
    if (typeAccess === 'Morador' && (agAntes.status === 'aprovado' || agAntes.status === 'pendente')) {
      const { count } = await this.prisma.areas_Sociais_Agendamentos.updateMany({
        where: { id: Number(id), status: agAntes.status },
        data: { status: 'cancelado', aprovado_por_nome: 'Cancelado pelo Morador', aprovado_em: new Date() },
      });
      if (count === 0) {
        const atual = await this.prisma.areas_Sociais_Agendamentos.findUnique({ where: { id: Number(id) } });
        throw new ConflictException(mensagemReservaJaMudou(atual?.status));
      }
      // Sem esperar, como no insert: o sync pode aguardar o lock da área e passar dos 60 s do ALB;
      // falha (ou lock que não vem) deixa a marca de pendente para o tickReservasAreas.
      if (agAntes.status === 'aprovado') {
        this.facial
          .syncReservaArea(Number(id))
          .catch((err) => this.logger.warn(`syncReservaArea (remove) ag ${id}: ${err?.message ?? err}`));
      }
      return { success: true, status: 'cancelado' };
    }

    // Cancelamento (síndico via remove): revoga o acesso facial ANTES
    // de apagar. É 'cancelado', não 'recusado' — recusa é decisão do síndico
    // via updateStatusAgendamento; aqui é a reserva sendo desfeita.
    if (agAntes.status === 'aprovado') {
      await this.prisma.areas_Sociais_Agendamentos.update({
        where: { id: Number(id) },
        data: { status: 'cancelado' },
      });
      // Sem esperar (como no insert e no cancelamento do morador). A linha é apagada logo abaixo, então
      // o sync recebe a reserva já lida (status 'cancelado') em vez de procurá-la pelo id; dentro do
      // lock ele relê só o (área, apto). Falha deixa a marca de pendente para o tickReservasAreas.
      this.facial
        .syncReservaArea(Number(id), { ...agAntes, status: 'cancelado' })
        .catch((err) => this.logger.warn(`syncReservaArea (remove) ag ${id}: ${err?.message ?? err}`));
    }

    await this.prisma.areas_Sociais_Agendamentos.delete({
      where: { id: Number(id) },
    });

    return { success: true };
  }

  /**
   * Morador confirma que vai usar a reserva (resposta ao lembrete de 30 min
   * antes). Mesma checagem de posse do `removeAgendamento`: só o dono, quando
   * o token é de morador — síndico/porteiro confirmando em nome de alguém
   * segue liberado, como já acontece no cancelamento.
   *
   * Idempotente: a segunda chamada não regrava `confirmada_em` (preserva o
   * horário da PRIMEIRA confirmação) nem reexecuta side-effect nenhum — não
   * há nenhum aqui, mas o não-regravar já evita um update supérfluo.
   */
  async confirmarAgendamento(id: number, userId: number | null, typeAccess: string, user?: JwtPayload) {
    if (!this.prisma.isConnected) return { success: true };

    const ag = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id: Number(id) },
      include: { area: { select: { id_condominio: true } } },
    });
    if (!ag) throw new NotFoundException('Agendamento não encontrado.');
    await this.tenant.assertEntidade(ag.area?.id_condominio, user, `agendamento #${id}`);

    if (typeAccess === 'Morador' && ag.id_user !== Number(userId)) {
      throw new ForbiddenException('Você só pode confirmar sua própria reserva.');
    }
    // Confirmar a reserva de OUTRO morador é gestão de reservas: mesma flag do remove/updateStatus.
    if (ag.id_user !== Number(userId)) {
      await this.tenant.assertPermissaoFuncionario(ag.area?.id_condominio, 'areas_sociais', user);
    }

    // Só reserva aprovada se confirma: numa cancelada/recusada/pendente o
    // confirmada_em gravado fazia a tela mostrar uma presença que não vai haver.
    if (ag.status !== 'aprovado') {
      throw new ConflictException(
        ag.status === 'pendente' ? 'Esta reserva ainda não foi aprovada.' : mensagemReservaJaMudou(ag.status),
      );
    }

    if (!ag.confirmada_em) {
      await this.prisma.areas_Sociais_Agendamentos.update({
        where: { id: Number(id) },
        data: { confirmada_em: this.agoraNoFusoDoCondominio() },
      });
    }

    return { success: true };
  }

  // ==========================================
  // CONFIRMAÇÃO DE RESERVA (lembrete + cancelamento por não-confirmação)
  // ==========================================

  /**
   * Roda a cada 5 min (ver construtor). Dois passos independentes — um erro
   * em um não deve impedir o outro de rodar no mesmo ciclo.
   */
  private async tickConfirmacaoReservas() {
    if (!this.prisma.isConnected) return;
    const agora = this.agoraNoFusoDoCondominio();
    try {
      await this.enviarLembretesConfirmacao(agora);
    } catch (e: any) {
      this.logger.warn(`tickConfirmacaoReservas (lembrete) erro: ${e?.message ?? e}`);
    }
    try {
      await this.cancelarReservasNaoConfirmadas(agora);
    } catch (e: any) {
      this.logger.warn(`tickConfirmacaoReservas (cancelamento) erro: ${e?.message ?? e}`);
    }
  }

  /**
   * Busca candidatos amplo (aprovado + lembrete ainda não enviado, ±1 dia) e
   * filtra em memória por `combineDateTime`, igual ao resto do arquivo —
   * evita reimplementar comparação de data/hora no SQL sujeita ao fuso do
   * processo. A janela [agora+25min, agora+35min] é PROPOSITALMENTE mais larga
   * que o intervalo do tick (5 min): um ciclo atrasado ou perdido não faz a
   * reserva pular a janela e nunca receber lembrete.
   */
  private async enviarLembretesConfirmacao(agora: Date) {
    const hojeBase = new Date(agora);
    hojeBase.setHours(0, 0, 0, 0);
    const ontem = new Date(hojeBase);
    ontem.setDate(ontem.getDate() - 1);
    const amanha = new Date(hojeBase);
    amanha.setDate(amanha.getDate() + 1);

    const candidatos = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        status: 'aprovado',
        lembrete_enviado_em: null,
        data: { gte: ontem, lte: amanha },
        // "Confirme para não perder" só faz sentido onde a falta de
        // confirmação cancela; nas outras áreas não há o que confirmar.
        area: { exige_confirmacao: 1 },
      },
      include: {
        user: { select: { fcm_token: true } },
        area: { select: { nome: true, id_condominio: true } },
      },
    });

    const janelaInicio = new Date(agora.getTime() + 25 * 60 * 1000);
    const janelaFim = new Date(agora.getTime() + 35 * 60 * 1000);

    for (const ag of candidatos) {
      if (!ag.data) continue;
      const inicio = this.combineDateTime(ag.data, ag.hora_de);
      // Bordas inclusas de propósito (ver janela acima).
      if (inicio < janelaInicio || inicio > janelaFim) continue;

      // Sem fcm_token o morador nunca teve como receber o lembrete — não
      // gravamos `lembrete_enviado_em`, então o cancelamento (que exige essa
      // coluna preenchida) nunca vai alcançar essa reserva.
      const token = ag.user?.fcm_token;
      if (!token) continue;

      try {
        const resultado = await this.notifications.sendPushNotification(
          token,
          'Vai usar sua reserva?',
          `Sua reserva em ${ag.area?.nome ?? 'área social'} começa em 30 minutos. Confirme para não perder o horário.`,
          { type: 'confirmacao_reserva', id: String(ag.id), ...dadosCondominio(ag.area?.id_condominio) },
        );
        // Só grava quando o envio de fato deu certo (`sendPushNotification`
        // devolve null em qualquer falha/token morto) — é a mesma regra que
        // protege o cancelamento de punir quem nunca recebeu o aviso.
        if (resultado) {
          await this.prisma.areas_Sociais_Agendamentos.update({
            where: { id: ag.id },
            data: { lembrete_enviado_em: agora },
          });
        }
      } catch (err) {
        this.logger.warn(`lembrete confirmação ag ${ag.id}: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  /**
   * Cancela reserva 'aprovado' de área opt-in (`exige_confirmacao=1`) cujo
   * início já passou sem confirmação — MAS só se o lembrete de fato saiu
   * (`lembrete_enviado_em IS NOT NULL`). Sem essa condição, um morador sem
   * `fcm_token` (ou cujo push falhou) seria punido por uma falha nossa: ele
   * nunca teve como confirmar.
   */
  private async cancelarReservasNaoConfirmadas(agora: Date) {
    const hojeBase = new Date(agora);
    hojeBase.setHours(0, 0, 0, 0);
    const ontem = new Date(hojeBase);
    ontem.setDate(ontem.getDate() - 1);
    const amanha = new Date(hojeBase);
    amanha.setDate(amanha.getDate() + 1);

    const candidatos = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        status: 'aprovado',
        confirmada_em: null,
        lembrete_enviado_em: { not: null },
        data: { gte: ontem, lte: amanha },
        area: { exige_confirmacao: 1 },
      },
      include: {
        user: { select: { fcm_token: true } },
        area: { select: { nome: true, id_condominio: true } },
      },
    });

    const cancelados: typeof candidatos = [];
    for (const ag of candidatos) {
      if (!ag.data) continue;
      const inicio = this.combineDateTime(ag.data, ag.hora_de);
      if (inicio > agora) continue; // ainda não começou

      // UPDATE condicional: se o morador confirmou entre o findMany e aqui
      // (ou outra passada já cancelou), não casa e nada é avisado. O update
      // incondicional cancelava a reserva recém-confirmada e mandava
      // "cancelada por falta de confirmação".
      const r = await this.prisma.areas_Sociais_Agendamentos.updateMany({
        where: { id: ag.id, status: 'aprovado', confirmada_em: null },
        data: { status: 'cancelado' },
      });
      if (r.count !== 1) continue;

      // Facial e push são efeitos externos best-effort, fora do caminho que
      // já gravou o cancelamento — mesmo padrão de
      // `notificarCancelamentosPorManutencao`. O facial sai depois do laço,
      // em sequência (sincronizarFacialEmSequencia).
      cancelados.push(ag);

      const token = ag.user?.fcm_token;
      if (token) {
        try {
          await this.notifications.sendPushNotification(
            token,
            'Reserva cancelada',
            `Sua reserva em ${ag.area?.nome ?? 'área social'} foi cancelada por falta de confirmação.`,
            { type: 'reserva_cancelada_confirmacao', id: String(ag.id), ...dadosCondominio(ag.area?.id_condominio) },
          );
        } catch (err) {
          this.logger.warn(`push cancelamento por não-confirmação ag ${ag.id}: ${(err as Error)?.message ?? err}`);
        }
      }
    }
    this.sincronizarFacialEmSequencia(cancelados, 'não-confirmação');
  }

  async getAllAgendamentos(idCondominio: number, user?: JwtPayload) {
    // Lista global de reservas do condomínio (fila de aprovação) — é
    // ferramenta de gestão, não deveria ser lida por um morador qualquer.
    assertOperador(user, 'ver todas as reservas do condomínio');
    await this.tenant.assertCondominio(idCondominio, user);
    if (!this.prisma.isConnected) {
      return [
        {
          id: 1, nomeArea: 'Churrasqueira Gourmet', status: 'pendente', bloco: 'A', apto: '101',
          data_criacao: '14/05/2026 às 10:00', data: '20/05/2026', horaDe: '12:00', horaAte: '16:00',
        },
      ];
    }

    const list = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        area: { id_condominio: Number(idCondominio) },
        // `data` é @db.Date: a reserva de hoje (Brasília) segue na lista.
        data: { gte: hojeBrasilia() },
      },
      include: {
        area: { select: { nome: true, exige_confirmacao: true } },
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: { data: 'desc' },
    });

    return list.map(itemDaFilaConsole);
  }

  /**
   * Detalhe de UMA reserva para o painel do console (clique no card da fila):
   * o item da fila + quando foi atualizada/lembrada/confirmada, as regras do
   * espaço que valem para ela, o titular e os outros moradores da unidade.
   *
   * Mesmas travas da fila (operador + tenant da área). O titular sai do
   * cadastro de Moradores DESTE condomínio — nada além do que a tela Moradores
   * já mostra ao operador, e sem CPF/nascimento/credenciais. Users é global:
   * contato e foto da conta só completam o cadastro se ela não for também de
   * outro condomínio (mesma regra de MoradoresService.findAll/findOne).
   */
  async getAgendamentoDetalhe(id: number, user?: JwtPayload) {
    assertOperador(user, 'ver o detalhe de uma reserva');
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('Reserva inválida.');
    if (!this.prisma.isConnected) throw new NotFoundException('Reserva não encontrada.');

    const ag = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id },
      include: {
        area: {
          select: {
            id: true, nome: true, id_condominio: true, capacidade: true, precisa_autorizacao: true,
            precisa_pagamento: true, exige_confirmacao: true, controle_acesso_facial: true,
            limite_mensal_apto: true, regras: true,
          },
        },
        apartamento: { select: { id: true, bloco: true, apto: true } },
        user: { select: { id: true, name: true, email: true, phone: true, photo: true } },
      },
    });
    if (!ag || !ag.area) throw new NotFoundException('Reserva não encontrada.');
    await this.tenant.assertEntidade(ag.area.id_condominio, user, 'reserva');
    // Regra F3-4 (11/12): o funcionário do app só abre a reserva com a flag `areas_sociais`;
    // contato e foto do morador, só com a flag `apartamentos`. Síndico e console passam direto.
    await this.tenant.assertOperadorCom(ag.area.id_condominio, 'areas_sociais', user, 'ver o detalhe de uma reserva');
    const idCond = ag.area.id_condominio;
    const veContato = await this.tenant.podeOperadorCom(idCond, 'apartamentos', user);
    const unidade = chaveUnidade(ag.apartamento?.bloco, ag.apartamento?.apto);

    // Uma linha de Moradores por unidade: a desta unidade, senão a do condomínio.
    const cadastroDaqui = <T extends { bloco?: string | null; apartamento?: string | null }>(linhas: T[]): T | undefined =>
      linhas.find((m) => chaveUnidade(m.bloco, m.apartamento) === unidade) ?? linhas[0];

    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: ag.id_apartamento },
      select: {
        id_user: true,
        tipo: true,
        user: {
          select: {
            moradores: {
              where: { id_condominio: idCond },
              select: { id: true, nome: true, tipo: true, bloco: true, apartamento: true },
            },
          },
        },
      },
      orderBy: { id: 'asc' },
    });

    let titular: {
      id_morador: number | null; nome: string; tipo: string | null; telefone: string | null;
      email: string | null; foto_pessoa: string | null; vinculado_a_unidade: boolean;
    } | null = null;
    if (ag.id_user != null) {
      const linhas = await this.prisma.moradores.findMany({
        where: { id_user: ag.id_user, id_condominio: idCond },
        select: { id: true, nome: true, tipo: true, bloco: true, apartamento: true, telefone: true, email: true, foto_pessoa: true },
        orderBy: { id: 'asc' },
      });
      const m = cadastroDaqui(linhas);
      const vinculo = vinculos.find((v) => v.id_user === ag.id_user);
      const conta = ag.user;
      // A conta só completa o cadastro daqui (sem cadastro aqui, só o nome).
      const precisaDaConta = veContato && !!m && !!conta && !!((!m.telefone && conta.phone) || (!m.email && conta.email) || (!m.foto_pessoa && conta.photo));
      const contaUsavel = precisaDaConta && !(await usuarioTemVinculoEmOutroCondominio(this.prisma as any, ag.id_user, idCond));
      titular = {
        id_morador: m?.id ?? null,
        nome: m?.nome ?? conta?.name ?? '',
        tipo: vinculo?.tipo ?? m?.tipo ?? null,
        telefone: veContato ? m?.telefone ?? (contaUsavel ? conta?.phone ?? null : null) : null,
        email: veContato ? m?.email ?? (contaUsavel ? conta?.email ?? null : null) : null,
        foto_pessoa: veContato ? m?.foto_pessoa ?? (contaUsavel ? conta?.photo ?? null : null) : null,
        vinculado_a_unidade: !!vinculo,
      };
    }

    // Os outros da unidade: só nome e vínculo. Vínculo sem cadastro aqui é resíduo (fica de fora, como na lista de moradores).
    const outros_moradores = vinculos
      .filter((v) => v.id_user !== ag.id_user)
      .map((v) => {
        const m = cadastroDaqui(v.user?.moradores ?? []);
        return m ? { nome: m.nome, tipo: v.tipo ?? m.tipo ?? null } : null;
      })
      .filter((v): v is { nome: string; tipo: string | null } => !!v);

    // Agendada por outra pessoa (portaria, síndico) em nome da unidade: o titular é o morador mais antigo dela.
    const quemAgendou = (ag.criado_por_nome ?? '').trim().toLowerCase();
    const nomesDoTitular = [titular?.nome, ag.user?.name].map((n) => (n ?? '').trim().toLowerCase()).filter(Boolean);
    const em_nome_da_unidade = !!quemAgendou && !nomesDoTitular.includes(quemAgendou);

    const a = ag.area;
    return {
      ...itemDaFilaConsole(ag),
      atualizado_em: ag.updated_at ? dataHoraBr(ag.updated_at) : null,
      confirmada_em_texto: ag.confirmada_em ? dataHoraBr(ag.confirmada_em) : null,
      lembrete_enviado_em: ag.lembrete_enviado_em ? dataHoraBr(ag.lembrete_enviado_em) : null,
      area: {
        id: a.id,
        nome: a.nome,
        capacidade: a.capacidade ?? null,
        precisa_autorizacao: a.precisa_autorizacao === 1,
        precisa_pagamento: a.precisa_pagamento === 1,
        exige_confirmacao: a.exige_confirmacao === 1,
        // O terminal do espaço deixa entrar os moradores da unidade só na janela da reserva aprovada.
        facial_por_reserva: a.controle_acesso_facial === 1,
        limite_mensal_apto: a.limite_mensal_apto ?? null,
        regras: a.regras ?? null,
      },
      titular,
      outros_moradores,
      em_nome_da_unidade,
    };
  }

  async getAllMeusAgendamentos(idCondominio: number, userId: number, idAptoQuery?: number, user?: JwtPayload) {
    await this.tenant.assertCondominio(idCondominio, user);
    if (!this.prisma.isConnected) {
      return [
        {
          id: 1, nomeArea: 'Churrasqueira Gourmet', status: 'aprovado', bloco: 'A', apto: '101',
          data_criacao: '14/05/2026 às 10:00', data: '20/05/2026', horaDe: '12:00', horaAte: '16:00',
          aprovado_por: 'Síndico', aprovado_em: '14/05/2026 às 10:05', motivo_recusa: null,
        },
      ];
    }

    // Buscar aptos do morador
    const aptosUser = await this.prisma.apartamentos_Users.findMany({
      where: { id_user: Number(userId) },
      select: { id_apto: true },
    });
    const permitidos = aptosUser.map(a => a.id_apto);

    let targetAptoId = idAptoQuery ? Number(idAptoQuery) : permitidos[0];
    if (idAptoQuery && !permitidos.includes(targetAptoId)) {
      throw new ForbiddenException('Acesso negado ao apartamento solicitado.');
    }

    const list = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        area: { id_condominio: Number(idCondominio) },
        id_apartamento: targetAptoId ? targetAptoId : undefined,
        id_user: Number(userId),
        // `data` é @db.Date: a reserva de hoje (Brasília) segue na lista.
        data: { gte: hojeBrasilia() },
      },
      include: {
        // exige_confirmacao: o app mostra "Confirmar presença" só nessas áreas (F2).
        area: { select: { nome: true, exige_confirmacao: true } },
        apartamento: { select: { bloco: true, apto: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    return list.map(ag => ({
      id: ag.id,
      nomeArea: ag.area?.nome ?? '',
      status: ag.status,
      bloco: ag.apartamento?.bloco ?? '',
      apto: ag.apartamento?.apto ?? '',
      data_criacao: dataHoraBr(ag.created_at),
      data: ag.data ? ag.data.toLocaleDateString('pt-BR') : '',
      horaDe: ag.hora_de ? ag.hora_de.toTimeString().substring(0, 5) : '',
      horaAte: ag.hora_ate ? ag.hora_ate.toTimeString().substring(0, 5) : '',
      convidados: ag.convidados ?? null,
      confirmada_em: ag.confirmada_em ?? null,
      exige_confirmacao: ag.area?.exige_confirmacao === 1,
      // `aprovado_por` segue como o app publicado lê (com o "Síndico" genérico).
      aprovado_por: ag.aprovado_por_nome ?? (ag.status === 'aprovado' ? 'Síndico' : null),
      aprovado_em: ag.aprovado_em ? dataHoraBr(ag.aprovado_em) : null,
      // Campos novos (o app ignora): quem agendou e quem de fato decidiu.
      criado_por: ag.criado_por_nome ?? null,
      aprovado_por_nome: ag.aprovado_por_nome ?? null,
      motivo_recusa: ag.motivo_recusa ?? null,
    }));
  }

  async updateStatusAgendamento(id: number, statusRaw: string | boolean, motivo?: string, user?: JwtPayload) {
    if (!this.prisma.isConnected) return { success: true };

    const agAlvo = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id: Number(id) },
      include: { area: { select: { id_condominio: true } } },
    });
    if (!agAlvo) throw new NotFoundException('Agendamento não encontrado.');
    await this.tenant.assertEntidade(agAlvo.area?.id_condominio, user, `agendamento #${id}`);
    // Aprovar/negar reserva de outro morador e acao de operacao.
    await this.tenant.assertPermissaoFuncionario(agAlvo.area?.id_condominio, 'areas_sociais', user);

    let novoStatus = 'pendente';
    if (typeof statusRaw === 'boolean') {
      novoStatus = statusRaw ? 'aprovado' : 'recusado';
    } else {
      novoStatus = String(statusRaw).toLowerCase();
    }

    const idUser = idUsuarioDoToken(user);
    // Porteiro do console (sem typeAccess) é operador; só token sem papel nenhum cai na regra restritiva.
    const typeAccess = user?.typeAccess ?? user?.user?.typeAccess ?? (isOperador(user) ? 'Operador' : 'Morador');

    if (novoStatus === 'cancelado') {
      // Morador cancelando a própria reserva OU Síndico cancelando
      if (typeAccess === 'Morador' && Number(agAlvo.id_user) !== Number(idUser)) {
        throw new ForbiddenException('Você só pode cancelar seus próprios agendamentos.');
      }
    } else {
      assertOperador(user, 'aprovar ou recusar reserva');
    }

    // A transição parte do status ATUAL, não do que a tela achava que era:
    // aprovar/recusar só valem sobre 'pendente'; cancelar, sobre 'aprovado' —
    // e também sobre 'pendente', porque o app do morador oferece cancelar o
    // próprio pedido ainda não decidido (cell_my_agendamento.dart).
    // Só chave própria: "constructor"/"toString" vindos do corpo não podem achar o protótipo.
    const origens = Object.prototype.hasOwnProperty.call(ORIGENS_TRANSICAO_RESERVA, novoStatus)
      ? ORIGENS_TRANSICAO_RESERVA[novoStatus]
      : null;
    if (!origens) throw new BadRequestException('Status de reserva inválido.');
    if (!origens.includes(agAlvo.status)) {
      throw new ConflictException(mensagemReservaJaMudou(agAlvo.status));
    }
    // Cancelar o que já aconteceu não libera horário nenhum e reescreve o histórico.
    if (
      novoStatus === 'cancelado' &&
      agAlvo.data &&
      this.fimDaReserva(agAlvo.data, agAlvo.hora_ate) <= this.agoraNoFusoDoCondominio()
    ) {
      throw new ConflictException('Esta reserva já aconteceu.');
    }

    // Aprovar confere o horário e grava sob o mesmo lock `area:<id>:<dia>` da
    // criação (D2): duas aprovações juntas no mesmo horário viam o dia livre e
    // as duas gravavam. As outras transições só liberam horário — sem lock.
    const gravarTransicao = async () => {
      // Mesma checagem de horário da criação: outra reserva já aprovada no
      // horário (ex.: o horário vagou com um cancelamento e outro apartamento
      // reservou) impede aprovar esta.
      if (novoStatus === 'aprovado' && agAlvo.data && agAlvo.hora_de && agAlvo.hora_ate) {
        const aprovadasNoDia = await this.prisma.areas_Sociais_Agendamentos.findMany({
          where: {
            id_area_social: agAlvo.id_area_social,
            data: agAlvo.data,
            status: 'aprovado',
            NOT: { id: agAlvo.id },
          },
        });
        const de = agAlvo.hora_de.getHours() * 60 + agAlvo.hora_de.getMinutes();
        const ate = agAlvo.hora_ate.getHours() * 60 + agAlvo.hora_ate.getMinutes();
        if (this.conflitoDeHorario(aprovadasNoDia, de, ate)) {
          throw new ConflictException('Já existe outra reserva aprovada neste horário.');
        }
      }

      let aprovadorNome: string | null = null;
      if (novoStatus === 'aprovado' || novoStatus === 'recusado') {
        aprovadorNome = (user as any)?.name ?? user?.nome ?? (user as any)?.user?.name ?? (typeAccess === 'sindico' ? 'Síndico' : 'Administração');
      } else if (novoStatus === 'cancelado') {
        aprovadorNome = typeAccess === 'Morador' ? 'Cancelado pelo Morador' : ((user as any)?.name ?? user?.nome ?? 'Cancelado pelo Síndico');
      }

      // Condicional ao status lido acima: se outra aba/aparelho mudou a reserva
      // entre a leitura e a gravação, nada é gravado e quem chamou recebe 409.
      const { count } = await this.prisma.areas_Sociais_Agendamentos.updateMany({
        where: { id: Number(id), status: agAlvo.status },
        data: {
          status: novoStatus,
          aprovado_por_nome: aprovadorNome,
          aprovado_em: new Date(),
          motivo_recusa: motivo ? String(motivo) : null,
        },
      });
      if (count === 0) {
        const atual = await this.prisma.areas_Sociais_Agendamentos.findUnique({ where: { id: Number(id) } });
        throw new ConflictException(mensagemReservaJaMudou(atual?.status));
      }
    };
    if (novoStatus === 'aprovado' && agAlvo.data) {
      const r = await comLock(
        this.prisma as any,
        `area:${agAlvo.id_area_social}:${agAlvo.data.toISOString().slice(0, 10)}`,
        gravarTransicao,
        { esperaSegundos: ESPERA_LOCK_DIA_AREA_S, duracaoMaximaMs: DURACAO_LOCK_DIA_AREA_MS },
      );
      if (!r.obtido) throw new ConflictException(MSG_DIA_AREA_OCUPADO);
    } else {
      await gravarTransicao();
    }

    const agendamento = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id: Number(id) },
      include: {
        user: true,
        area: true,
      },
    });

    // Check-in por facial: aprovado enrola os moradores do apto no terminal da
    // área (janela do horário); recusado remove. Fire-and-forget.
    this.facial
      .syncReservaArea(Number(id))
      .catch((err) =>
        this.logger.warn(`syncReservaArea (status) ag ${id}: ${err?.message ?? err}`),
      );

    // Push ao dono da reserva só quando quem mudou foi OUTRA pessoa
    // (síndico/portaria): quem acabou de cancelar a própria reserva não
    // precisa de aviso do que ele mesmo fez.
    const mudouPeloDono = idUser != null && Number(agendamento?.id_user) === Number(idUser);
    if (agendamento && !mudouPeloDono && agendamento.user && agendamento.user.fcm_token) {
      const token = agendamento.user.fcm_token;
      const areaNome = agendamento.area?.nome ?? 'Área Social';
      
      let title = 'Status da Reserva Atualizado';
      let body = `O status da sua reserva para ${areaNome} mudou para ${novoStatus}.`;
      
      if (novoStatus === 'aprovado') {
        title = 'Reserva Aprovada! 📅';
        body = `Sua reserva para a área ${areaNome} foi aprovada.`;
      } else if (novoStatus === 'recusado') {
        title = 'Reserva Recusada! ❌';
        body = `Sua reserva para a área ${areaNome} foi recusada.`;
        if (motivo) {
          body += ` Motivo: ${motivo}`;
        }
      } else if (novoStatus === 'cancelado') {
        // Quem muda aqui é outra pessoa que não o dono (administração/portaria).
        title = 'Reserva Cancelada';
        body = `Sua reserva em ${areaNome} foi cancelada pela administração.`;
      } else if (novoStatus === 'pendente') {
        title = 'Reserva Pendente';
        body = `Sua reserva em ${areaNome} voltou a ficar pendente de aprovação.`;
      }

      try {
        await this.notifications.sendPushNotification(token, title, body, {
          type: 'reserva_status',
          id: String(agendamento.id),
          status: novoStatus,
          ...dadosCondominio(agendamento.area?.id_condominio),
        });
      } catch (err) {
        console.error('Erro ao enviar push notification para agendamento:', err);
      }
    }

    return { success: true };
  }

  // ==========================================
  // MANUTENÇÕES
  // ==========================================

  /**
   * Reservas 'pendente'/'aprovado' da área que colidem com a janela de uma
   * manutenção nova ou editada. Usa os mesmos `combineDateTime`/`colideComJanela`
   * do resto do arquivo — nada de reimplementar a checagem de sobreposição.
   * Traz `apartamento` (pro relatório de conflito) e `user` (pro push depois).
   */
  private async detectarAgendamentosAtingidos(idAreaSocial: number, inicio: Date, fim: Date) {
    const candidatos = await this.prisma.areas_Sociais_Agendamentos.findMany({
      where: {
        id_area_social: Number(idAreaSocial),
        status: { in: ['pendente', 'aprovado'] },
      },
      include: {
        apartamento: { select: { bloco: true, apto: true } },
        user: { select: { fcm_token: true } },
      },
    });

    return candidatos.filter((ag) => {
      if (!ag.data) return false;
      const agInicio = this.combineDateTime(ag.data, ag.hora_de);
      const agFim = this.fimDaReserva(ag.data, ag.hora_ate);
      return this.colideComJanela(agInicio, agFim, [{ inicio, fim }]);
    });
  }

  // Formato do relatório de conflito exigido pelo front (409) — snake_case
  // porque é isso que a tela de manutenção espera renderizar na lista.
  private formatarConflito(ag: any) {
    return {
      id: ag.id,
      data: ag.data ? ag.data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '',
      hora_de: ag.hora_de ? ag.hora_de.toTimeString().substring(0, 5) : '',
      hora_ate: ag.hora_ate ? ag.hora_ate.toTimeString().substring(0, 5) : '',
      bloco: ag.apartamento?.bloco ?? '',
      apto: ag.apartamento?.apto ?? '',
    };
  }

  /**
   * Corpo do 409 de "manutenção sobre reservas ativas".
   *
   * `conflitos`/`total` são o que a tela nova consome para montar o diálogo de
   * confirmação e repetir o pedido com `confirmar_cancelamentos: true` (o
   * AllExceptionsFilter preserva essas chaves no body — sem isso, elas nunca
   * chegariam ao cliente).
   *
   * `message` existe para o app JÁ PUBLICADO, que não conhece o fluxo de
   * confirmação e só sabe exibir `message`: em vez de um "Conflict Exception"
   * sem saída, o síndico lê o que aconteceu e o que fazer (atualizar o app).
   */
  private payloadConflitoManutencao(conflitantes: any[]) {
    const n = conflitantes.length;
    return {
      conflitos: conflitantes.map((ag) => this.formatarConflito(ag)),
      total: n,
      message:
        `Existe${n > 1 ? 'm' : ''} ${n} reserva${n > 1 ? 's' : ''} ativa${n > 1 ? 's' : ''} nesta janela de manutenção. ` +
        'Atualize o aplicativo para confirmar o cancelamento dessas reservas, ' +
        'ou cancele-as manualmente antes de agendar a manutenção.',
    };
  }

  // Marca cada reserva atingida como 'cancelado' dentro da MESMA transação
  // que grava a manutenção — ver `insertManutencao`/`updateManutencao`. `tx`
  // é o client transacional do Prisma (interactive transaction), nunca
  // `this.prisma` direto: se a 3ª de 5 atualizações falhar (queda de conexão,
  // por exemplo), o rollback tem que desfazer TUDO — manutenção incluída —
  // em vez de deixar 2 reservas canceladas e 3 "aprovadas" dentro da janela
  // de manutenção (a inconsistência que esta task existe para fechar) e, no
  // insert, uma manutenção órfã que uma nova tentativa duplicaria.
  private async cancelarStatusEmTransacao(tx: PrismaTx, conflitantes: any[]) {
    for (const ag of conflitantes) {
      await tx.areas_Sociais_Agendamentos.update({
        where: { id: ag.id },
        data: { status: 'cancelado' },
      });
    }
  }

  /**
   * Efeitos colaterais EXTERNOS do cancelamento por manutenção — revoga o
   * facial e avisa o dono por push. De propósito FORA da transação: são
   * chamadas de rede best-effort (mesmo padrão de `updateStatusAgendamento`)
   * que não podem fazer um rollback de banco por causa de push fora do ar.
   * Só roda depois que a transação de escrita já confirmou.
   */
  /**
   * Sync facial de várias reservas perdidas de uma vez (manutenção, falta de
   * confirmação): em segundo plano, UM POR VEZ e um por (área, apto) — o sync
   * já recalcula o apto inteiro. Disparar todos juntos abria uma transação de
   * lock por reserva e esgotava o pool de conexões.
   */
  private sincronizarFacialEmSequencia(
    ags: Array<{ id: number; id_area_social: number; id_apartamento: number }>,
    rotulo: string,
  ): void {
    const vistos = new Set<string>();
    const fila = ags.filter((ag) => {
      const chave = `${ag.id_area_social}:${ag.id_apartamento}`;
      if (vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
    void (async () => {
      for (const ag of fila) {
        await this.facial
          .syncReservaArea(Number(ag.id))
          .catch((err) => this.logger.warn(`syncReservaArea (${rotulo}) ag ${ag.id}: ${err?.message ?? err}`));
      }
    })();
  }

  private async notificarCancelamentosPorManutencao(conflitantes: any[], nomeArea: string, idCondominio?: number | null) {
    this.sincronizarFacialEmSequencia(conflitantes, 'manutenção');
    for (const ag of conflitantes) {

      const token = ag.user?.fcm_token;
      if (token) {
        const dataStr = ag.data
          ? ag.data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
          : '';
        const horaDeStr = ag.hora_de ? ag.hora_de.toTimeString().substring(0, 5) : '';
        const horaAteStr = ag.hora_ate ? ag.hora_ate.toTimeString().substring(0, 5) : '';
        try {
          await this.notifications.sendPushNotification(
            token,
            'Reserva cancelada',
            `Sua reserva para ${nomeArea} em ${dataStr} (${horaDeStr}-${horaAteStr}) foi cancelada: a área entrará em manutenção nesse período.`,
            { type: 'reserva_cancelada_manutencao', id: String(ag.id), ...dadosCondominio(idCondominio) },
          );
        } catch (err) {
          this.logger.warn(`push cancelamento por manutenção ag ${ag.id}: ${(err as Error)?.message ?? err}`);
        }
      }
    }
  }

  // Área da manutenção: precisa ser um inteiro positivo. Roda ANTES do
  // findUnique (precisamos dela para tenant/permissão): "abc" virava
  // `findUnique({ id: NaN })` e estourava 500.
  private assertAreaManutencaoInformada(m: any) {
    const id = m?.id_area_social;
    const vazio = id === undefined || id === null || String(id).trim() === '';
    if (vazio || !Number.isInteger(Number(id)) || Number(id) <= 0) {
      throw new BadRequestException('Informe a área, as datas e os horários da manutenção.');
    }
  }

  // Valida e converte os campos da janela de manutenção ANTES de qualquer
  // consulta ou escrita de manutenção: campo ausente estourava 500 (`.split`
  // de undefined), data/hora inválida virava NaN e fim antes do início era
  // gravado sem detectar conflito. A área é validada à parte
  // (`assertAreaManutencaoInformada`, só no insert; no update vem do registro).
  private parseJanelaManutencao(m: any) {
    const vazio = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
    if (!m || vazio(m.data_inicio) || vazio(m.data_termino) || vazio(m.hora_inicio) || vazio(m.hora_termino)) {
      throw new BadRequestException('Informe a área, as datas e os horários da manutenção.');
    }
    const invalido = () => new BadRequestException('Data ou horário da manutenção inválido.');

    // Aceita dd/MM/yyyy e o ISO/Dart ("2026-11-12", "2026-11-12T00:00:00",
    // "2026-11-12 00:00:00.000") que o app Flutter envia. Data impossível
    // (31/02) segue recusada.
    const lerData = (raw: unknown): Date => {
      const s = String(raw).trim();
      const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const iso = br ? null : s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
      if (!br && !iso) throw invalido();
      const [d, mo, a] = br
        ? [Number(br[1]), Number(br[2]), Number(br[3])]
        : [Number(iso![3]), Number(iso![2]), Number(iso![1])];
      const dt = new Date(a, mo - 1, d);
      if (dt.getFullYear() !== a || dt.getMonth() !== mo - 1 || dt.getDate() !== d) throw invalido();
      return dt;
    };
    // Aceita HH:mm(:ss) e "1970-01-01 09:00:00.000" / "...T09:00:00".
    const lerHora = (raw: unknown): Date => {
      const mt = String(raw)
        .trim()
        .match(/^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/);
      if (!mt) throw invalido();
      const [h, mi] = [Number(mt[1]), Number(mt[2])];
      if (h > 23 || mi > 59) throw invalido();
      return new Date(1970, 0, 1, h, mi, 0);
    };

    const dIni = lerData(m.data_inicio);
    const dFim = lerData(m.data_termino);
    const horaInicioObj = lerHora(m.hora_inicio);
    const horaTerminoObj = lerHora(m.hora_termino);
    const inicioJanela = this.combineDateTime(dIni, horaInicioObj);
    const fimJanela = this.fimDaManutencao(inicioJanela, dFim, horaTerminoObj);
    if (fimJanela.getTime() <= inicioJanela.getTime()) {
      throw new BadRequestException('O término da manutenção precisa ser depois do início.');
    }
    return { dIni, dFim, horaInicioObj, horaTerminoObj, inicioJanela, fimJanela };
  }

  async insertManutencao(manutencao: any, user?: JwtPayload) {
    assertOperador(user, 'agendar manutenção');
    // Bloquear a area para manutencao cancela reservas de morador: flag propria.
    if (!this.prisma.isConnected) return { success: true };
    // Sem a área não há como checar tenant/permissão; o resto da janela é
    // validado logo depois deles (a ordem de 403/404 não muda).
    this.assertAreaManutencaoInformada(manutencao);

    const area = await this.prisma.areas_Sociais.findUnique({
      where: { id: Number(manutencao.id_area_social) },
    });
    if (!area) throw new NotFoundException('Área social não encontrada');
    await this.tenant.assertEntidade(area.id_condominio, user, 'área social');
    await this.tenant.assertPermissaoFuncionario(area.id_condominio, 'manutencoes_programadas', user);

    const { dIni, dFim, horaInicioObj, horaTerminoObj, inicioJanela, fimJanela } =
      this.parseJanelaManutencao(manutencao);

    // Reservas já existentes que caem na janela nova — sem isso a manutenção
    // entrava "por cima" de reservas ativas: morador nunca era avisado e, em
    // área com facial, a catraca continuava abrindo pra ele.
    const conflitantes = await this.detectarAgendamentosAtingidos(Number(manutencao.id_area_social), inicioJanela, fimJanela);

    if (conflitantes.length > 0 && manutencao.confirmar_cancelamentos !== true) {
      // Nada é gravado sem confirmação explícita — matar silenciosamente as
      // reservas de outras famílias é pior do que pedir mais um clique.
      throw new ConflictException(this.payloadConflitoManutencao(conflitantes));
    }

    // Manutenção nova + cancelamento das reservas atingidas precisam confirmar
    // juntos ou nenhum dos dois: sem transação, uma falha no meio dos updates
    // deixava a manutenção gravada com só parte das reservas canceladas — e,
    // pior, reexecutar o insert criaria uma SEGUNDA linha de manutenção.
    await this.prisma.$transaction(async (tx) => {
      await tx.areas_Sociais_Manutencoes.create({
        data: {
          id_area_social: Number(manutencao.id_area_social),
          descricao: manutencao.descricao,
          data_inicio: dIni,
          hora_inicio: horaInicioObj,
          data_termino: dFim,
          hora_termino: horaTerminoObj,
        },
      });

      if (conflitantes.length > 0) {
        await this.cancelarStatusEmTransacao(tx, conflitantes);
      }
    });

    // Facial + push são efeitos externos best-effort — de propósito depois
    // da transação já confirmada (ver `notificarCancelamentosPorManutencao`).
    if (conflitantes.length > 0) {
      await this.notificarCancelamentosPorManutencao(conflitantes, area.nome, area.id_condominio);
    }

    return { success: true };
  }

  async updateManutencao(manutencao: any, user?: JwtPayload) {
    assertOperador(user, 'editar manutenção');
    if (!this.prisma.isConnected) return { success: true };

    const atual = await this.prisma.areas_Sociais_Manutencoes.findUnique({
      where: { id: Number(manutencao.id) },
      include: { area: { select: { id_condominio: true, nome: true } } },
    });
    if (!atual) throw new NotFoundException('Manutenção não encontrada.');
    await this.tenant.assertEntidade(atual.area?.id_condominio, user, `manutenção #${manutencao.id}`);
    await this.tenant.assertPermissaoFuncionario(atual.area?.id_condominio, 'manutencoes_programadas', user);

    const { dIni, dFim, horaInicioObj, horaTerminoObj, inicioJanela, fimJanela } =
      this.parseJanelaManutencao(manutencao);

    const conflitantes = await this.detectarAgendamentosAtingidos(atual.id_area_social, inicioJanela, fimJanela);

    if (conflitantes.length > 0 && manutencao.confirmar_cancelamentos !== true) {
      throw new ConflictException(this.payloadConflitoManutencao(conflitantes));
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.areas_Sociais_Manutencoes.update({
        where: { id: Number(manutencao.id) },
        data: {
          descricao: manutencao.descricao,
          data_inicio: dIni,
          hora_inicio: horaInicioObj,
          data_termino: dFim,
          hora_termino: horaTerminoObj,
        },
      });

      if (conflitantes.length > 0) {
        await this.cancelarStatusEmTransacao(tx, conflitantes);
      }
    });

    if (conflitantes.length > 0) {
      await this.notificarCancelamentosPorManutencao(conflitantes, atual.area?.nome ?? 'Área Social', atual.area?.id_condominio);
    }

    return { success: true };
  }

  async removeManutencao(id: number, user?: JwtPayload) {
    assertOperador(user, 'remover manutenção');
    if (!this.prisma.isConnected) return { success: true };
    const atual = await this.prisma.areas_Sociais_Manutencoes.findUnique({
      where: { id: Number(id) },
      include: { area: { select: { id_condominio: true } } },
    });
    if (!atual) throw new NotFoundException('Manutenção não encontrada.');
    await this.tenant.assertEntidade(atual.area?.id_condominio, user, `manutenção #${id}`);
    await this.tenant.assertPermissaoFuncionario(atual.area?.id_condominio, 'manutencoes_programadas', user);
    await this.prisma.areas_Sociais_Manutencoes.delete({ where: { id: Number(id) } });
    return { success: true };
  }

  async updateAgendamento(agendamento: any, user?: JwtPayload) {
    if (!agendamento?.id) {
      throw new BadRequestException('ID do agendamento é obrigatório');
    }
    const atual = await this.prisma.areas_Sociais_Agendamentos.findUnique({
      where: { id: Number(agendamento.id) },
      include: { area: { select: { id_condominio: true } } },
    });
    if (!atual) throw new NotFoundException('Agendamento não encontrado.');
    await this.tenant.assertEntidade(atual.area?.id_condominio, user, `agendamento #${agendamento.id}`);
    // Editar data/horário/status de uma reserva é operação: o vínculo com o
    // condomínio deixava qualquer morador auto-aprovar a própria reserva (o
    // tick facial enrola quem está 'aprovado') ou mexer na do vizinho. Mesmo
    // par de checagens do updateStatusAgendamento. Nenhum cliente usa esta
    // rota hoje — app e portaria-web decidem pelo update-status.
    assertOperador(user, 'editar reserva');
    await this.tenant.assertPermissaoFuncionario(atual.area?.id_condominio, 'areas_sociais', user);

    const updateData: any = {};
    if (agendamento.data) {
      const parts = String(agendamento.data).split('/');
      if (parts.length === 3) {
        updateData.data = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
      } else {
        updateData.data = new Date(agendamento.data);
      }
    }
    if (agendamento.horaDe || agendamento.hora_de) {
      const [hDe, mDe] = this.parseTime(agendamento.horaDe || agendamento.hora_de);
      updateData.hora_de = new Date(1970, 0, 1, hDe, mDe, 0);
    }
    if (agendamento.horaAte || agendamento.hora_ate) {
      const [hAte, mAte] = this.parseTime(agendamento.horaAte || agendamento.hora_ate);
      updateData.hora_ate = new Date(1970, 0, 1, hAte, mAte, 0);
    }
    if (agendamento.convidados !== undefined) {
      updateData.convidados = Number(agendamento.convidados);
    }
    if (agendamento.status) {
      updateData.status = String(agendamento.status);
    }
    // Mesma regra da criação: término (00:00 = fim do dia) depois do início.
    const deFinal: Date | null = updateData.hora_de ?? atual.hora_de ?? null;
    const ateFinal: Date | null = updateData.hora_ate ?? atual.hora_ate ?? null;
    if (
      deFinal && ateFinal &&
      fimEmMinutos(ateFinal.getHours() * 60 + ateFinal.getMinutes()) <= deFinal.getHours() * 60 + deFinal.getMinutes()
    ) {
      throw new BadRequestException('O término da reserva precisa ser depois do início.');
    }

    return this.prisma.areas_Sociais_Agendamentos.update({
      where: { id: Number(agendamento.id) },
      data: updateData,
    });
  }

  async getAllManutencoes(idCondominio: number, idAreaSocial?: number, user?: JwtPayload) {
    // O condomínio é obrigatório: antes, omitir id_condominio fazia Number(undefined)
    // virar NaN (falsy), o assert era pulado e o `where` saía vazio — devolvendo as
    // manutenções de TODOS os condomínios. Passar só id_area_social tinha o mesmo
    // efeito para a área de outro condomínio.
    const condId = Number(idCondominio);
    if (!condId || Number.isNaN(condId)) {
      throw new BadRequestException('id_condominio é obrigatório.');
    }
    await this.tenant.assertEntidade(condId, user, 'listar manutenções');

    const where: any = { area: { id_condominio: condId } };
    if (idAreaSocial) {
      where.id_area_social = Number(idAreaSocial);
    }
    return this.prisma.areas_Sociais_Manutencoes.findMany({
      where,
      orderBy: { id: 'desc' },
      include: {
        area: {
          select: { id: true, nome: true, id_condominio: true },
        },
      },
    });
  }
}
