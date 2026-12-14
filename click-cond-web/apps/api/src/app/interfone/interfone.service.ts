import { agoraEmBrasilia, decidirDestino, DestinoPortaria, FaixaAgenda } from './destino-portaria';
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { StorageService } from '../common/storage/storage.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { executarComLock } from '../common/lock-distribuido';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { donoDaReserva, liberarReservas, reservarChamada } from './estado-interfone';
import { diaAtual, limiteCota } from '../common/cota-ia';
import { emfMinutosIa, publicarEmf } from './voz-metricas';

/**
 * Cota diária de minutos da portaria virtual por condomínio (frente INFRA, 30/11): estourada, a chamada
 * segue como sem a IA (porteiro online, senão o caminho de antes). Sobrescreve: IA_PORTAO_COTA_MINUTOS_DIA
 * (o env do EB está no limite de 4096: o padrão daqui vale). Métricas IaMinutosDia / IaCotaEstourada.
 */
export const COTA_MINUTOS_IA_DIA = 240;
const chaveMinutosIa = (idCondominio: number, data: string) => `interfone:ia:minutos:${idCondominio}:${data}`;
/**
 * Achado C25 (12/12): teto de minutos de IA por facial na hora do relógio — um portão só (trote discando 0 e
 * falando até o corte) não gasta o dia do prédio inteiro; os outros faciais seguem com a IA. Passado o teto,
 * aquele facial segue como sem a IA até a hora virar.
 *
 * Lente regressão (12/12): 30 min fixos derrubavam o portão de pedestres no pico do jantar (12 a 20 entregas
 * de 1,5 a 3 min). Padrão 60, sobrescrito como a cota do dia: IA_PORTAO_TETO_FACIAL_HORA_MIN (o env do EB
 * está no limite de 4096; o padrão daqui vale). O modo só emergência da voz não tem como ser pedido pela
 * API no começo da chamada (só pelo ia_lotada): estourado o teto, segue o `ia_cota` de antes.
 *
 * Revisão da integração (12/12): com 60 e toda conversa somando, o teto quase nunca disparava — um facial
 * atende uma chamada por vez, então chamadas seguidas somam no máximo ~60 min por hora de relógio, e o trote
 * gastava os 240 min do dia do prédio em ~4 h. Agora só entra aqui a conversa que terminou sem unidade (o
 * perfil do trote; o pedido exige a unidade, então sem unidade também não houve pedido) — quem chama o
 * `somarMinutosIa` decide (InterfoneIaService.fim). As entregas e visitas do pico têm unidade e ficam só na
 * cota do dia, e o padrão cai para 20: o trote para em ~20 a 25 min por hora (a conversa corta aos 5 min).
 */
export const TETO_MINUTOS_IA_FACIAL_HORA = 20;
const HORA_MS = 60 * 60_000;
const chaveMinutosIaFacial = (idFacial: number, agoraMs: number) => `interfone:ia:minutos:facial:${idFacial}:${Math.floor(agoraMs / HORA_MS)}`;
/** C25: avisos aos responsáveis (AlertaPlantaoService, uma vez por dia cada) ao cruzar estas frações da cota. */
const LIMIARES_AVISO_COTA = [0.8, 1] as const;
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import { normalizarFabricante } from '../facial/fabricantes';
import { DadosToque, InterfonePushService } from './interfone-push.service';
import { VozControleClient } from './voz-controle.client';
import { InterfoneFotoService } from './interfone-foto.service';
import { facialAtendeBloco, ramalValido } from './regras';
import { iaAtende, numeroConsole } from './ia-portao';
import { ROTA_TODOS, dadosDaRota, lerPorteiros, type RotaPortaria } from './porteiros-facial';
import { AlertaPlantaoService } from '../plantao/alerta-plantao.service';

/** Anti-trote (Global Constraints do plano). */
export const LIMITE_POR_FACIAL_MIN = 6;
export const LIMITE_POR_UNIDADE_5MIN = 3;
const MIN_MS = 60_000;
/**
 * Achado C26 (12/12): toques da portaria virtual (chamar_morador) na unidade, na janela de 5 min do relógio
 * (`agoraMs`). Somam com as chamadas do ramal no LIMITE_POR_UNIDADE_5MIN, nos dois sentidos: discar o 0 e
 * dizer a unidade não contorna mais o anti-trote do ramal.
 */
export const chaveToquesIaDaUnidade = (idApartamento: number, agoraMs: number) =>
  `interfone:ia:unidade:${idApartamento}:toques:${Math.floor(agoraMs / (5 * MIN_MS))}`;
/**
 * Rede de segurança: chamada não terminal mais velha que isto (contado da
 * criação) é dada como `falha` — o serviço de voz reiniciou e perdeu o
 * `encerrada`. Por estado: pior caso real (toque máximo de 60 s; + 120 s na
 * portaria; + 180 s de conversa) + 60 s de folga. Com a portaria virtual:
 * `ia` = 60 s de toque + 120 s na portaria + 300 s de IA (o corte do agente) + folga.
 */
export const ORFA_APOS_MS = { chamando: 3 * MIN_MS, portaria: 4 * MIN_MS, ia: 9 * MIN_MS, atendida: 7 * MIN_MS } as const;
/**
 * `atendida` que passou pela IA (`ia_iniciada_em` preenchido): + 300 s de IA antes da conversa
 * com quem atendeu. As demais continuam com ORFA_APOS_MS.atendida (Entrega 1).
 */
export const ORFA_ATENDIDA_IA_MS = 12 * MIN_MS;
/** O morador chamado pela IA atende até o toque do condomínio + isto (o serviço também corta no toque). */
export const IA_TOQUE_FOLGA_MS = 5_000;
/**
 * Aviso à IA quando todos os moradores que ela chamou recusaram. O mesmo texto do fim do toque no
 * serviço de voz: "não pode atender" revelaria que há alguém na unidade e que recusou (a IA repete
 * ao visitante) — a recusa nunca é dita.
 */
export const AVISO_RECUSA_IA = 'O morador não atendeu.';
/** Mesmo aviso quando a rodada recusada era de responsáveis de plantão: nunca nome nem papel (R-enum). */
export const AVISO_RECUSA_RESPONSAVEL = 'O responsável não atendeu.';
/** Rótulo da chamada sem unidade no aparelho do responsável (o app mostra no lugar da unidade). */
export const UNIDADE_PLANTAO = 'Portaria — plantão';
/**
 * Revisão final F3: a emergência toca o responsável mesmo com a pessoa bloqueada (socorro não é
 * barrado por cadastro), mas o rótulo do toque e do estado avisa — o humano decide informado.
 */
export const MARCA_PESSOA_BLOQUEADA = ' · pessoa bloqueada';
const MARCA_BLOQUEADO_TTL_MS = 15 * 60_000;
const chaveResponsavelBloqueado = (idChamada: number) => `interfone:ia:responsavel_bloqueado:${idChamada}`;

/** Grava (entre as instâncias) que a rodada de emergência desta chamada foi para uma pessoa bloqueada. */
export function marcarResponsavelBloqueado(estado: EstadoCompartilhado, idChamada: number): Promise<void> {
  return estado.definir(chaveResponsavelBloqueado(idChamada), true, MARCA_BLOQUEADO_TTL_MS);
}

/** A rodada de responsáveis desta chamada foi para uma pessoa bloqueada? Estado indisponível: não sabe → false. */
export async function responsavelBloqueadoNaChamada(estado: EstadoCompartilhado, idChamada: number): Promise<boolean> {
  try {
    return !!(await estado.obter<boolean>(chaveResponsavelBloqueado(idChamada)))?.valor;
  } catch {
    return false;
  }
}

/**
 * Achado C00 (12/12): o morador recusou o toque nesta chamada — o da unidade, que trouxe a chamada à IA
 * (`motivo_portaria: 'recusou'`), ou o do chamar_morador (gravado em avaliarRecusasIa). Para o visitante a
 * recusa segue "não atendeu" (decisão do dono), mas o responsável de plantão, que pode abrir, vê a marca no
 * toque e no estado, e a auditoria do abrir a registra: ele decide com o mesmo contexto que o porteiro tem no
 * console. Se a recusa deve VETAR o plantão é decisão do dono (pendente).
 */
export const MARCA_MORADOR_RECUSOU = ' · morador recusou';
const chaveMoradorRecusou = (idChamada: number) => `interfone:ia:morador_recusou:${idChamada}`;

/** Grava (entre as instâncias) que os moradores chamados nesta chamada recusaram o toque. */
export function marcarMoradorRecusou(estado: EstadoCompartilhado, idChamada: number): Promise<void> {
  return estado.definir(chaveMoradorRecusou(idChamada), true, MARCA_BLOQUEADO_TTL_MS);
}

/** O morador recusou nesta chamada? Pelo motivo gravado ou pela marca. Estado indisponível: só o motivo. */
export async function moradorRecusouNaChamada(estado: EstadoCompartilhado, c: { id: number; motivo_portaria?: string | null }): Promise<boolean> {
  if (c.motivo_portaria === 'recusou') return true;
  try {
    return !!(await estado.obter<boolean>(chaveMoradorRecusou(c.id)))?.valor;
  } catch {
    return false;
  }
}

/** Rótulo da unidade no aparelho do responsável: sem unidade, o do plantão; com as marcas de contexto. */
export function rotuloParaResponsavel(
  c: { apartamento?: { apto: string | null; bloco: string | null } | null },
  marcas?: { bloqueado?: boolean; moradorRecusou?: boolean },
): string {
  return `${unidadeDaChamada(c) || UNIDADE_PLANTAO}${marcas?.bloqueado ? MARCA_PESSOA_BLOQUEADA : ''}${marcas?.moradorRecusou ? MARCA_MORADOR_RECUSOU : ''}`;
}
/**
 * Ligação originada (portaria → unidade, unidade → portaria) não atendida em
 * toque + isto é dada como `falha`: a origem pode nunca conectar (microfone
 * negado, app fechado, JsSIP falhou) e ninguém encerraria.
 */
export const ORIGINADA_FOLGA_MS = 25_000;
const ORFAS_VERIFICA_MS = 15_000;
/** Reserva do "atender": vale para o estado em que foi feita. */
export const RESERVA_ATENDER_MS = 15_000;

/** Tempos de toque: [mínimo, máximo, padrão] em segundos. */
export const TOQUE_APTO_S = [15, 60, 30] as const;
export const TOQUE_PORTARIA_S = [15, 120, 45] as const;

export const RESULTADOS = [
  'atendida_morador',
  'atendida_portaria',
  'atendida_central',
  /** A conversa ficou com a portaria virtual (visitante desligou, a IA encerrou, tempo, controle). */
  'atendida_ia',
  'nao_atendida',
  'recusada',
  'falha',
  'cancelada',
] as const;
export type ResultadoChamada = (typeof RESULTADOS)[number];
/** Quem pode "entrar" numa chamada pelo serviço de voz (o monitor IP e o operador da central também atendem). */
const PAPEIS_ATENDE = ['morador', 'portaria', 'monitor', 'central'] as const;
/** Eventos que o serviço de voz manda (`portaria_esgotada` e `ia_toque_esgotado` só com a IA ligada lá). */
const EVENTOS: readonly string[] = [
  'atendida',
  'toque_esgotado',
  'portaria_esgotada',
  'ia_toque_esgotado',
  'ia_lotada',
  'encerrada',
  // 14/12: morador assistindo à portaria virtual pelo app (spec 2026-12-14-assumir-pedido-ia-ao-vivo).
  'observando',
  'observador_saiu',
];
/** Observadores da chamada no estado compartilhado: `interfone:observador:<id>:<uid>` (TTL: a vida da IA). */
const OBSERVADOR_TTL_MS = 20 * 60_000;
const chaveObservadores = (id: number) => `interfone:observador:${id}:`;

/** Por que a chamada do facial está na portaria (`portaria`: o visitante discou o número da portaria). */
export type MotivoPortaria = 'nao_atendeu' | 'recusou' | 'sem_app' | 'portaria';

/** Payload de `interfone:chamada` na sala `central` (o operador atende vários condomínios). */
export interface ChamadaCentralEvento {
  id: number;
  tipo: string;
  unidade: string;
  motivo: string | null;
  morador_nome: string | null;
  foto_url: string | null;
  id_condominio: number;
  condominio: string;
  portao: string | null;
  /** ISO 8601. */
  criada_em: string;
}

/**
 * Payload de `interfone:ia` na sala `central` quando a chamada entra na portaria virtual (a
 * `/central` acompanha, só leitura). O fim sai como `interfone:ia { id, fim: true, ... }` (ia/fim)
 * e como `interfone:fim { id }` (encerrada), o que chegar primeiro.
 */
export interface ChamadaIaEvento extends ChamadaCentralEvento {
  /** ISO 8601. */
  ia_iniciada_em: string;
}

/**
 * C23 (12/12): o voz viu o registro de uma conta SIP passar a vir de outro IP (de → para). A senha do
 * facial vale de qualquer lugar; IP dinâmico do condomínio também troca, então isto só registra e não
 * bloqueia nada.
 */
export interface TrocaContatoVoz {
  conta: string;
  de: string;
  para: string;
}

/** IPv4 ou IPv6 como o voz tira do contato (sem porta). */
const IP_CONTATO = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{2,39})$/i;
/** Teto de trocas auditadas por lote (o voz informa a cada 60 s). */
const MAX_TROCAS_LOTE = 20;

export type EventoServico =
  /** `nome`: o do token de voz (o serviço repassa); reserva para quando o banco não tem o nome. */
  | { evento: 'atendida'; papel: string; uid: number; nome?: string }
  | { evento: 'toque_esgotado' }
  /** Facial na portaria e o toque da portaria acabou (só com VOZ_IA_ATIVA): IA ou encerrar. */
  | { evento: 'portaria_esgotada' }
  /** O toque do morador chamado pela IA acabou sem ninguém atender. */
  | { evento: 'ia_toque_esgotado' }
  /** R-emerg: a portaria virtual está lotada (ou só sobrou a vaga reservada): portaria ou encerrar. */
  | { evento: 'ia_lotada' }
  | { evento: 'encerrada'; resultado: string; duracao_s: number }
  /** 14/12: um morador passou a assistir à portaria virtual (mudo) / saiu. */
  | { evento: 'observando'; uid: number }
  | { evento: 'observador_saiu'; uid: number };

export type ProximoPasso = 'portaria' | 'ia' | 'encerrar';

export type NovaChamadaFacial =
  | {
      ok: true;
      id: number;
      tipo: 'facial_unidade' | 'facial_portaria';
      /** `ia`: facial_portaria sem porteiro com a IA ligada — o serviço põe a chamada direto na IA. */
      estado: 'chamando' | 'portaria' | 'ia';
      toque_s: number;
      monitores: string[];
    }
  /**
   * `ia_cota` (C25, 12/12): a portaria virtual atenderia, mas a cota do dia (ou o teto do facial na hora)
   * acabou e não há porteiro — o serviço toca "portaria virtual indisponível" (o antigo, sem o motivo,
   * toca o "interfone indisponível" de sempre).
   */
  | { ok: false; motivo: 'nao_encontrado' | 'indisponivel' | 'limite' | 'ia_cota' };

/** Foto do visitante pelo facial (Task A6). Nunca deve atrasar o toque. */
export interface CapturadorFotoInterfone {
  capturar(idChamada: number, device: { id: number; [k: string]: unknown }): Promise<void>;
}

function limitar(v: unknown, [min, max, padrao]: readonly [number, number, number]): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return padrao;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const FMT_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });

/** "HH:MM" no horário de Brasília. */
export function horaBrasiliaHHMM(d: Date): string {
  return FMT_HORA.format(d);
}

const INCLUDE_CHAMADA = {
  condominio: {
    select: {
      id: true,
      nome: true,
      interfone_transferir: true,
      interfone_toque_apto_s: true,
      interfone_toque_portaria_s: true,
      central_contratada: true,
      interfone_numero_portaria: true,
      ia_portao_ativa: true,
    },
  },
  apartamento: { select: { id: true, apto: true, bloco: true } },
  facial: { select: { id: true, nome: true, interfone_dtmf: true, interfone_porteiros: true } },
} as const;

/** Rótulo da unidade da chamada ("Bloco A · Apto 106"); '' sem unidade. */
export function unidadeDaChamada(c: { apartamento?: { apto: string | null; bloco: string | null } | null }): string {
  return c.apartamento ? rotuloAptoBloco(c.apartamento.apto, c.apartamento.bloco) : '';
}

const NUM_EXT =
  String.raw`(?:zero|uma|um|duas|dois|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove|dezesseis|dezessete|dezoito|dezenove|dez|onze|doze|treze|quatorze|catorze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil|\d+)`;
const UNIDADE_FALADA = new RegExp(
  String.raw`(?:\b(na|da|à)\s+)?\bunidade\s+(?:[A-Za-z]\s+)?${NUM_EXT}(?:\s+(?:e\s+)?${NUM_EXT})*`,
  'gi',
);
const PREPOSICAO_SEM_ARTIGO: Record<string, string> = { na: 'em', da: 'de', à: 'a' };

/**
 * O resumo da IA é escrito para a voz ("unidade A cento e seis"). Na lista do console troca esse trecho
 * pelo rótulo do cadastro ("Bloco A · Apto 106"), ajustando a preposição ("na unidade" vira "em").
 * Sem unidade cadastrada na chamada, devolve o texto como veio.
 */
export function resumoComUnidadeLegivel(resumo: string | null | undefined, unidade: string): string | null {
  if (!resumo) return resumo ?? null;
  if (!unidade) return resumo;
  return resumo.replace(UNIDADE_FALADA, (_t, prep: string | undefined) =>
    prep ? `${PREPOSICAO_SEM_ARTIGO[prep.toLowerCase()]} ${unidade}` : unidade,
  );
}

/** Instante no segundo cheio (coluna DATETIME(0)). */
const noSegundo = (ms: number) => new Date(Math.floor(ms / 1000) * 1000);

/** Toque da unidade do condomínio da chamada, em segundos (15–60, padrão 30). */
export function toqueAptoDaChamada(c: { condominio?: { interfone_toque_apto_s?: number | null } | null }): number {
  return limitar(c.condominio?.interfone_toque_apto_s, TOQUE_APTO_S);
}

/**
 * A IA chamou o morador e o toque dele ainda vale (`ia_chamando_em` + toque do condomínio + 5 s)?
 * Só nas chamadas do facial em `ia`. É o que deixa o morador atender e o que o app vê como `chamando`.
 */
export function moradorChamadoPelaIa(
  c: {
    tipo: string;
    estado: string;
    ia_chamando_em?: Date | null;
    condominio?: { interfone_toque_apto_s?: number | null } | null;
  },
  agoraMs: number,
): boolean {
  if (c.estado !== 'ia' || (c.tipo !== 'facial_unidade' && c.tipo !== 'facial_portaria') || !c.ia_chamando_em) return false;
  return agoraMs - c.ia_chamando_em.getTime() <= toqueAptoDaChamada(c) * 1000 + IA_TOQUE_FOLGA_MS;
}

/**
 * Tipo da chamada como o app do morador vê (o app atual só mostra "Abrir portão" em
 * `facial_unidade`): a `facial_portaria` com a unidade que a IA identificou é, para o morador,
 * o interfone do portão chamando a unidade dele.
 */
function tipoParaApp(c: { tipo: string; id_apartamento?: number | null }, opts?: { responsavel?: boolean }): string {
  // O responsável chamado pela IA precisa da tela com vídeo e "Abrir" mesmo sem unidade.
  if (opts?.responsavel) return 'facial_unidade';
  return c.tipo === 'facial_portaria' && c.id_apartamento ? 'facial_unidade' : c.tipo;
}

/**
 * Tipo e estado como o app atual vê, sem versão nova do app: `ia` com o morador chamado (dentro do
 * toque) aparece `chamando` — o app só segue tocando em `chamando` e fecha a tela em qualquer outro.
 */
export function visaoDoApp(
  c: {
    tipo: string;
    estado: string;
    id_apartamento?: number | null;
    ia_chamando_em?: Date | null;
    condominio?: { interfone_toque_apto_s?: number | null } | null;
  },
  agoraMs: number,
  opts?: { responsavel?: boolean },
): { tipo: string; estado: string } {
  return { tipo: tipoParaApp(c, opts), estado: moradorChamadoPelaIa(c, agoraMs) ? 'chamando' : c.estado };
}

/** O que o push do toque leva (o toque da IA no morador usa isto, com o tipo da visão do app). */
export function dadosToqueParaApp(c: {
  tipo: string;
  id_apartamento?: number | null;
  apartamento?: { apto: string | null; bloco: string | null } | null;
  facial?: { nome: string } | null;
  condominio?: { nome?: string | null } | null;
}): DadosToque {
  return {
    tipo: tipoParaApp(c),
    unidade: unidadeDaChamada(c),
    portao: c.facial?.nome ?? 'Portaria',
    condominio: c.condominio?.nome ?? '',
  };
}

/** O toque do responsável: sempre a tela do portão (vídeo e Abrir); sem unidade, "Portaria — plantão". */
export function dadosToqueResponsavel(
  c: {
    apartamento?: { apto: string | null; bloco: string | null } | null;
    facial?: { nome: string } | null;
    condominio?: { nome?: string | null } | null;
  },
  opcoes?: { bloqueado?: boolean; moradorRecusou?: boolean },
): DadosToque {
  return {
    tipo: 'facial_unidade',
    unidade: rotuloParaResponsavel(c, opcoes),
    portao: c.facial?.nome ?? 'Portaria',
    condominio: c.condominio?.nome ?? '',
  };
}

/**
 * O usuário foi tocado como responsável de plantão nesta chamada? Só vale com o motivo gravado
 * (o `chamar` do morador zera o motivo e encerra o papel de responsável na chamada).
 */
export function ehResponsavelDaChamada(
  c: { ia_responsavel_motivo?: string | null; ia_responsaveis_tocados?: string | null },
  uid: number,
): boolean {
  return !!c.ia_responsavel_motivo && (lerIds(c.ia_responsaveis_tocados) ?? []).includes(uid);
}

/** JSON array de ids inteiros (recusas, tocou_ids); null se vazio ou inválido. */
export function lerIds(json: string | null | undefined): number[] | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : null;
  } catch {
    return null;
  }
}

/** Conta SIP do facial na central (sem hífen: o Intelbras só aceita letras, números e '#'). */
export const contaFacial = (id: number) => `fac${id}`;
const contaMonitor = (id: number) => `mon${id}`;

/**
 * Núcleo das chamadas do interfone. A API é dona dos dados: decide quem toca,
 * manda push, avisa o console e grava o registro. O serviço de voz (Asterisk +
 * ARI) só cuida da mídia e consulta/avisa a API pelas rotas internas.
 */
@Injectable()
export class InterfoneService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InterfoneService.name);
  private orfasInterval?: ReturnType<typeof setInterval>;
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Público para os testes (esperas da transferência em segundo plano). */
  dormir: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => {
      const t = setTimeout(r, ms);
      t.unref?.();
    });
  /**
   * Tentativas de forçar a portaria logo depois de responder ao serviço: o
   * serviço só conhece a chamada depois de receber o id, então a primeira
   * tentativa espera um pouco.
   */
  esperasPortariaMs = [800, 1500, 3000];
  /** Trabalho disparado sem esperar (push, eventos do console, foto). */
  private readonly pendentes = new Set<Promise<unknown>>();
  /**
   * Reserva do "atender" entre as instâncias (estado-interfone.ts): quem pediu primeiro fica com a
   * chamada por RESERVA_ATENDER_MS, só enquanto ela estiver no mesmo estado.
   */
  private _estadoComp?: EstadoCompartilhado;
  /** Estado entre as instâncias (tabela estado_compartilhado); a escuta usa o mesmo. */
  get estadoComp(): EstadoCompartilhado {
    return (this._estadoComp ??= new EstadoCompartilhado(this.prisma as any));
  }
  /** Erros de número inexistente por facial (contam para o limite por minuto). */
  private readonly erros = new Map<number, number[]>();
  /** Foto do visitante (InterfoneFotoService; público para os testes trocarem). */
  foto: CapturadorFotoInterfone | null = null;
  /** Minutos de IA por condomínio por dia (público para os testes). */
  cotaMinutosIa = limiteCota('IA_PORTAO_COTA_MINUTOS_DIA', COTA_MINUTOS_IA_DIA);
  /** Minutos de IA por facial na hora (C25; público para os testes). */
  tetoMinutosIaFacialHora = limiteCota('IA_PORTAO_TETO_FACIAL_HORA_MIN', TETO_MINUTOS_IA_FACIAL_HORA);
  /** Aviso aos responsáveis de plantão quando a cota da IA chega perto do fim e acaba (C25; público para os testes). */
  alertaPlantao: Pick<AlertaPlantaoService, 'avisar'> | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly push: InterfonePushService,
    private readonly voz: VozControleClient,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly storage?: StorageService,
    @Optional() fotoService?: InterfoneFotoService,
    @Optional() alertaPlantao?: AlertaPlantaoService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {
    this.foto = fotoService ?? null;
    this.alertaPlantao = alertaPlantao ?? null;
  }

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    this.orfasInterval = setInterval(
      () => void executarComLock(this.prisma, 'interfone:orfas', async () => void (await this.fecharOrfas())),
      ORFAS_VERIFICA_MS,
    );
    this.orfasInterval.unref?.();
  }

  onModuleDestroy() {
    if (this.orfasInterval) clearInterval(this.orfasInterval);
  }

  /**
   * Fecha como `falha` as chamadas em estado não terminal além do prazo do
   * estado (ORFA_APOS_MS), com o mesmo efeito do `encerrada` (push `fim`,
   * evento `interfone:fim`). Devolve quantas fechou. Nunca lança.
   */
  async fecharOrfas(): Promise<number> {
    let fechadas = 0;
    try {
      const agora = this.agora();
      const candidatas = await this.prisma.interfone_Chamadas.findMany({
        where: {
          OR: [
            ...(Object.keys(ORFA_APOS_MS) as (keyof typeof ORFA_APOS_MS)[]).map((estado) => ({
              estado,
              created_at: { lt: new Date(agora - ORFA_APOS_MS[estado]) },
            })),
            // Originadas ainda tocando: o prazo depende do toque do condomínio (filtro abaixo).
            {
              tipo: { in: ['portaria_unidade', 'unidade_portaria', 'portaria_facial', 'unidade_facial'] },
              estado: { in: ['chamando', 'portaria'] },
              created_at: { lt: new Date(agora - TOQUE_APTO_S[0] * 1000 - ORIGINADA_FOLGA_MS) },
            },
          ],
        },
        include: INCLUDE_CHAMADA,
        orderBy: { id: 'asc' },
        take: 200,
      });
      const orfas = candidatas.filter((c) => {
        const idade = agora - c.created_at.getTime();
        // A atendida vinda da IA ganha o tempo da IA (a consulta já a trouxe pelo prazo menor).
        if (c.estado === 'atendida' && c.ia_iniciada_em) return idade > ORFA_ATENDIDA_IA_MS;
        const geral = (ORFA_APOS_MS as Record<string, number>)[c.estado];
        if (geral !== undefined && idade > geral) return true;
        // Console ligando para a unidade ou para o facial: o mesmo toque (o da unidade).
        if ((c.tipo === 'portaria_unidade' || c.tipo === 'portaria_facial' || c.tipo === 'unidade_facial') && c.estado === 'chamando') {
          return idade > limitar(c.condominio?.interfone_toque_apto_s, TOQUE_APTO_S) * 1000 + ORIGINADA_FOLGA_MS;
        }
        if (c.tipo === 'unidade_portaria' && c.estado === 'portaria') {
          return idade > limitar(c.condominio?.interfone_toque_portaria_s, TOQUE_PORTARIA_S) * 1000 + ORIGINADA_FOLGA_MS;
        }
        return false;
      });
      for (const c of orfas) {
        try {
          // Condicional ao estado lido: atendida entre a leitura e a escrita não é sobrescrita.
          if (await this.fecharComo(c, 'falha', null, true)) {
            fechadas++;
            // Originada fechada pelo relógio: o serviço pode ainda ter a origem tocando.
            if (c.tipo === 'portaria_unidade' || c.tipo === 'unidade_portaria' || c.tipo === 'portaria_facial' || c.tipo === 'unidade_facial') {
              this.emSegundoPlano(`encerrar ligação ${c.id} no serviço`, () => this.voz.encerrar(c.id));
            }
          }
        } catch (e: any) {
          this.logger.warn(`Interfone: não fechou a chamada órfã ${c.id}: ${e?.message ?? e}`);
        }
      }
      if (fechadas) this.logger.warn(`Interfone: ${fechadas} chamada(s) órfã(s) fechada(s) como falha.`);
    } catch (e: any) {
      this.logger.warn(`Interfone: rotina de chamadas órfãs falhou: ${e?.message ?? e}`);
    }
    return fechadas;
  }

  /**
   * Roda `fn` em segundo plano: quem chamou (o serviço de voz desiste em 5 s)
   * não espera push nem evento do console. Erros só vão para o log.
   */
  emSegundoPlano(rotulo: string, fn: () => Promise<unknown>): void {
    const p: Promise<unknown> = Promise.resolve()
      .then(fn)
      .catch((e: any) => this.logger.warn(`Interfone: ${rotulo} falhou: ${e?.message ?? e}`))
      .finally(() => this.pendentes.delete(p));
    this.pendentes.add(p);
  }

  /** Para os testes: espera tudo o que foi disparado em segundo plano. */
  async ociosos(): Promise<void> {
    while (this.pendentes.size) await Promise.all([...this.pendentes]);
  }

  /**
   * Reserva a chamada para `chave` (ex.: `morador:7`) no estado atual. Devolve
   * false se outra pessoa já reservou neste mesmo estado e a reserva vale.
   */
  reservar(id: number, chave: string, estado: string, agora: number): Promise<boolean> {
    return reservarChamada(this.estadoComp, id, chave, estado, agora, RESERVA_ATENDER_MS);
  }

  /** Quem segura a reserva valendo neste estado (ex.: `central:5`), ou null. */
  donoDaReserva(id: number, estado: string, agora: number): Promise<string | null> {
    return donoDaReserva(this.estadoComp, id, estado, agora);
  }

  /** Libera a reserva (de qualquer um, ou só se for de `chave`). Nunca lança (só loga). */
  async liberarReserva(id: number, chave?: string): Promise<void> {
    try {
      await liberarReservas(this.estadoComp, id, chave);
    } catch (e: any) {
      this.logger.warn(`Interfone: reserva da chamada ${id} não liberada: ${e?.message ?? e}`);
    }
  }

  /**
   * O condomínio ainda tem minutos de IA hoje e o facial (quando informado) ainda está abaixo do teto da hora
   * (C25)? Banco com erro → true (a cota não derruba a IA).
   */
  async iaDentroDaCota(idCondominio: number, idFacial?: number | null): Promise<boolean> {
    try {
      const { data } = diaAtual(this.agora());
      const usado = Number((await this.estadoComp.obter<number>(chaveMinutosIa(idCondominio, data)))?.valor) || 0;
      if (usado >= this.cotaMinutosIa) {
        this.logger.warn(`[ia] cota diária de minutos estourada no condomínio ${idCondominio} (${usado}/${this.cotaMinutosIa}): chamada sem a IA`);
        return false;
      }
      if (!idFacial) return true;
      const doFacial = Number((await this.estadoComp.obter<number>(chaveMinutosIaFacial(idFacial, this.agora())))?.valor) || 0;
      if (doFacial < this.tetoMinutosIaFacialHora) return true;
      this.logger.warn(`[ia] teto de minutos da hora no facial ${idFacial} (${Math.round(doFacial)}/${this.tetoMinutosIaFacialHora}): chamada sem a IA`);
      return false;
    } catch (e: any) {
      this.logger.warn(`[ia] cota de minutos do condomínio ${idCondominio} não lida: ${e?.message ?? e}`);
      return true;
    }
  }

  /**
   * Soma a duração de uma conversa da IA aos minutos do dia do condomínio (e da hora do facial, C25, só quando
   * `idFacial` vem: o chamador o passa apenas para a conversa do perfil do trote) e publica a métrica. Ao cruzar 80% e 100% da cota, avisa os responsáveis (uma vez por dia cada). Devolve o total do dia.
   */
  async somarMinutosIa(idCondominio: number, duracaoS: unknown, idFacial?: number | null): Promise<number | null> {
    const s = typeof duracaoS === 'number' && Number.isFinite(duracaoS) && duracaoS > 0 ? duracaoS : null;
    if (s === null) return null;
    const agora = this.agora();
    const { data, ttlMs } = diaAtual(agora);
    const total = await this.estadoComp.somar(chaveMinutosIa(idCondominio, data), s / 60, ttlMs);
    publicarEmf(emfMinutosIa({ condominio: idCondominio, minutosHoje: total, cotaMinutos: this.cotaMinutosIa }, agora));
    if (idFacial) {
      await this.estadoComp
        .somar(chaveMinutosIaFacial(idFacial, agora), s / 60, HORA_MS)
        .catch((e: any) => this.logger.warn(`[ia] minutos da hora do facial ${idFacial} não somaram: ${e?.message ?? e}`));
    }
    this.avisarCotaSeCruzou(idCondominio, total - s / 60, total, data, ttlMs);
    return total;
  }

  /**
   * C25 (12/12): a cota acabava em silêncio (só log e métrica). Quem cruza o limiar nesta soma (o `somar` é
   * atômico: só uma conversa cruza) avisa os responsáveis de plantão (motivo alarmes; sem configuração, os
   * síndicos) — a chave do dia e a janela até a meia-noite garantem uma vez por dia. Em segundo plano.
   */
  private avisarCotaSeCruzou(idCondominio: number, antes: number, total: number, data: string, ttlMs: number): void {
    const alerta = this.alertaPlantao;
    const cota = this.cotaMinutosIa;
    if (!alerta || !(cota > 0)) return;
    for (const limiar of LIMIARES_AVISO_COTA) {
      if (!(antes < cota * limiar && total >= cota * limiar)) continue;
      const acabou = limiar >= 1;
      const aviso = acabou
        ? {
            titulo: 'Portaria virtual parou por hoje',
            corpo:
              `A cota diária de ${cota} minutos da portaria virtual acabou. Até a meia-noite, quem discar a portaria ouve que ela está ` +
              'indisponível: os moradores entram por rosto, PIN ou QR Code, e o visitante pode discar o número do apartamento.',
          }
        : {
            titulo: 'Portaria virtual perto do limite de hoje',
            corpo: `A portaria virtual já usou ${Math.round(total)} dos ${cota} minutos de hoje. Quando acabar, ela para até a meia-noite.`,
          };
      this.emSegundoPlano(`aviso da cota de IA do condomínio ${idCondominio}`, () =>
        alerta.avisar({ idCondominio, chave: `ia_cota_${Math.round(limiar * 100)}:${data}`, ...aviso }, new Date(this.agora()), ttlMs),
      );
    }
  }

  private errosRecentes(idFacial: number, agora: number): number {
    const l = (this.erros.get(idFacial) ?? []).filter((t) => t > agora - MIN_MS);
    if (l.length) this.erros.set(idFacial, l);
    else this.erros.delete(idFacial);
    return l.length;
  }

  /** Tentativa sem chamada (número inexistente, portaria sem ninguém): conta para o limite por facial. */
  private tentativaPerdida(idFacial: number, agora: number, motivo: 'nao_encontrado' | 'indisponivel' | 'ia_cota'): NovaChamadaFacial {
    const l = this.erros.get(idFacial) ?? [];
    l.push(agora);
    this.erros.set(idFacial, l);
    if (this.erros.size > 5000) this.erros.clear();
    return { ok: false, motivo };
  }

  private naoEncontrado(idFacial: number, agora: number): NovaChamadaFacial {
    return this.tentativaPerdida(idFacial, agora, 'nao_encontrado');
  }

  // ─────────────────────────────────────────── chamada do facial

  async novaChamadaFacial(conta: string, numero: string): Promise<NovaChamadaFacial> {
    const m = /^fac-?(\d{1,10})$/.exec(String(conta ?? ''));
    if (!m) return { ok: false, motivo: 'indisponivel' };
    const idFacial = Number(m[1]);

    const facial = await this.prisma.facial_Devices.findFirst({
      where: { id: idFacial },
      select: {
        id: true,
        nome: true,
        ativo: true,
        id_condominio: true,
        fabricante: true,
        ip: true,
        porta: true,
        interfone_habilitado: true,
        interfone_blocos: true,
        interfone_porteiros: true,
        condominio: {
          select: {
            nome: true,
            ativo: true,
            interfone_contratado: true,
            interfone_ativo: true,
            interfone_toque_apto_s: true,
            interfone_transferir: true,
            central_contratada: true,
            interfone_numero_portaria: true,
            ia_portao_ativa: true,
          },
        },
      },
    });
    const cond = facial?.condominio;
    if (
      !facial ||
      !cond ||
      facial.ativo !== 1 ||
      facial.interfone_habilitado !== 1 ||
      cond.ativo !== 1 ||
      cond.interfone_contratado !== 1 ||
      cond.interfone_ativo !== 1
    ) {
      return { ok: false, motivo: 'indisponivel' };
    }

    const agora = this.agora();
    // Limite por facial: chamadas criadas + números inexistentes (memória
    // desta réplica) no último minuto — varrer ramais também é trote.
    const doFacial = await this.prisma.interfone_Chamadas.count({
      where: { id_facial: facial.id, created_at: { gte: new Date(agora - MIN_MS) } },
    });
    if (doFacial + this.errosRecentes(facial.id, agora) >= LIMITE_POR_FACIAL_MIN) return { ok: false, motivo: 'limite' };

    const num = String(numero ?? '').trim();
    // "0 = portaria": só com central contratada (sem ela, o número segue o
    // caminho do ramal exatamente como antes). Vem antes do ramal.
    const numPortaria = String(cond.interfone_numero_portaria ?? '').trim();
    if (cond.central_contratada === 1 && numPortaria) {
      // Bancada 29/11 (noite): com a IA ligada, o 0 vai direto à IA, mesmo com o console aberto, e o
      // console é o 00 (o caminho de antes do 0: toca o porteiro e a IA entra se ele não atender).
      // Sem a IA, nada muda: o 0 é o de sempre e o 00 segue o caminho do ramal.
      const ia = iaAtende({ id_condominio: facial.id_condominio, condominio: cond }) && (await this.iaDentroDaCota(facial.id_condominio, facial.id));
      if (num === numPortaria) {
        return ia ? this.chamadaParaPortariaNaIa(facial, num, agora) : this.chamadaParaPortaria(facial, cond, num, agora);
      }
      // Unidade com ramal igual ao número do console continua sendo chamada (o console nunca rouba o ramal).
      if (ia && num === numeroConsole(numPortaria) && !(await this.ramalExiste(facial.id_condominio, num))) {
        return this.chamadaParaPortaria(facial, cond, num, agora);
      }
    }
    if (!ramalValido(num)) return this.naoEncontrado(facial.id, agora);

    const apto = await this.prisma.apartamentos.findFirst({
      where: { id_condominio: facial.id_condominio, interfone_ramal: num },
      select: { id: true, apto: true, bloco: true },
    });
    if (!apto || !facialAtendeBloco(facial.interfone_blocos, apto.bloco)) return this.naoEncontrado(facial.id, agora);

    const daUnidade = await this.prisma.interfone_Chamadas.count({
      where: { id_apartamento: apto.id, tipo: 'facial_unidade', created_at: { gte: new Date(agora - 5 * MIN_MS) } },
    });
    // C26 (12/12): os toques da IA na mesma unidade contam juntos (estado com erro → só o ramal).
    const daIa = await this.estadoComp
      .obter<number>(chaveToquesIaDaUnidade(apto.id, agora))
      .then((e) => Number(e?.valor) || 0)
      .catch(() => 0);
    if (daUnidade + daIa >= LIMITE_POR_UNIDADE_5MIN) return { ok: false, motivo: 'limite' };

    const chamada = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: facial.id_condominio,
        tipo: 'facial_unidade',
        estado: 'chamando',
        id_facial: facial.id,
        id_apartamento: apto.id,
        numero_discado: num,
        created_at: new Date(Math.floor(agora / 1000) * 1000), // DATETIME(0): sem o ms, 23:59:59.6 não vira o dia seguinte
      },
    });

    // Foto do visitante: disparada sem esperar; nunca atrasa nem derruba o toque.
    const foto = this.foto;
    if (foto) this.emSegundoPlano(`foto da chamada ${chamada.id}`, () => foto.capturar(chamada.id, facial));

    // Monitores entram na resposta (o serviço liga para eles); o toque dos
    // celulares vai em segundo plano: o APNs pode levar segundos e o serviço
    // desiste em 5 s.
    const monitores = await this.monitoresDaUnidade(apto.id);
    const unidade = rotuloAptoBloco(apto.apto, apto.bloco);
    this.emSegundoPlano(`toque da chamada ${chamada.id}`, async () => {
      const moradores = await this.moradoresDaUnidade(apto.id);
      const r = await this.push.tocar(chamada.id, moradores, {
        tipo: 'facial_unidade',
        unidade,
        portao: facial.nome,
        condominio: cond.nome,
      });
      await this.gravarTocou(chamada.id, r.ids);
      // Recusas que chegaram antes de saber quem tocou.
      await this.avaliarRecusas(chamada.id);
      // Nenhum celular tocou (sem app novo, push falhou, ninguém com vínculo)
      // e não há monitor na unidade: vai direto para a portaria, se houver.
      if (r.tocou === 0 && monitores.length === 0) {
        await this.prisma.interfone_Chamadas.updateMany({
          where: { id: chamada.id, motivo_portaria: null },
          data: { motivo_portaria: 'sem_app' },
        });
        await this.transferirSemApp(chamada.id);
      }
    });

    return {
      ok: true,
      id: chamada.id,
      tipo: 'facial_unidade',
      estado: 'chamando',
      toque_s: limitar(cond.interfone_toque_apto_s, TOQUE_APTO_S),
      monitores,
    };
  }

  /**
   * O visitante discou o número da portaria (só em condomínio com central
   * contratada): a chamada nasce em `portaria`,
   * sem unidade e sem tocar morador. Destino `local` exige porteiro no
   * console; `central`, porteiro ou operador conectado. Ninguém → indisponível
   * (o facial ouve a mensagem e desliga).
   *
   * Portaria virtual ligada (iaAtende): aqui só chega o número do console
   * (`numeroConsole`, "00"; o "0" vai direto à IA). Sem porteiro no prédio a
   * chamada nasce em `ia` (não exige operador; a central é só da IA); com
   * porteiro, toca nele, sem a sala da central, e a IA entra se ele não atender
   * (`portaria_esgotada`).
   */
  private async chamadaParaPortaria(
    facial: { id: number; id_condominio: number; [k: string]: unknown },
    cond: { central_contratada?: number | null; ia_portao_ativa?: number | null },
    num: string,
    agora: number,
  ): Promise<NovaChamadaFacial> {
    const idCondominio = facial.id_condominio;
    const iaLigada = iaAtende({ id_condominio: idCondominio, condominio: cond });
    const ia = iaLigada && (await this.iaDentroDaCota(idCondominio, facial.id));
    const d = await this.destinoDoCondominio(idCondominio, cond.central_contratada);
    const porteiro = d.porteiro ?? (await this.porteirosOnline(idCondominio));
    if (ia && !porteiro) return this.chamadaParaPortariaNaIa(facial, num, agora);
    // Com a IA ligada a central humana fica de fora: com porteiro, só o console do prédio.
    const destino: DestinoPortaria = ia ? 'local' : d.destino;
    if (!porteiro && (destino === 'local' || !(await this.centralOnline()))) {
      if (destino === 'central') this.registrarSemOperador(idCondominio, null);
      // Rediscar a portaria sem ninguém também é trote: conta para o limite por facial.
      // C25 (12/12): sem a IA só pela cota → `ia_cota` (a frase da portaria virtual indisponível).
      return this.tentativaPerdida(facial.id, agora, iaLigada ? 'ia_cota' : 'indisponivel');
    }
    // Facial direcionado a porteiros escolhidos: só eles recebem (salvaguarda: nenhum online → todos).
    const rota = destino === 'local' || porteiro ? await this.rotaPortaria(idCondominio, facial['interfone_porteiros']) : ROTA_TODOS;

    const chamada = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: idCondominio,
        tipo: 'facial_portaria',
        estado: 'portaria',
        id_facial: facial.id,
        numero_discado: num,
        motivo_portaria: 'portaria',
        // Para onde foi encaminhada: a central só vê e age nas 'central'.
        destino,
        ...dadosDaRota(rota),
        created_at: new Date(Math.floor(agora / 1000) * 1000), // DATETIME(0): sem o ms, 23:59:59.6 não vira o dia seguinte
      },
    });

    // Foto e aviso ao console/central sem esperar: o serviço desiste em 5 s.
    const foto = this.foto;
    if (foto) this.emSegundoPlano(`foto da chamada ${chamada.id}`, () => foto.capturar(chamada.id, facial));
    this.emSegundoPlano(`aviso da chamada ${chamada.id} na portaria`, async () => {
      const c = await this.carregar(chamada.id);
      if (c) await this.emitirEncaminhada(c, 'portaria', destino, porteiro, rota);
    });

    return { ok: true, id: chamada.id, tipo: 'facial_portaria', estado: 'portaria', toque_s: 0, monitores: [] };
  }

  /** Alguma unidade do condomínio tem este ramal? */
  private async ramalExiste(idCondominio: number, ramal: string): Promise<boolean> {
    const apto = await this.prisma.apartamentos.findFirst({
      where: { id_condominio: idCondominio, interfone_ramal: ramal },
      select: { id: true },
    });
    return apto != null;
  }

  /** `facial_portaria` que nasce na portaria virtual: o serviço lê `estado: 'ia'` e a IA atende o facial. */
  private async chamadaParaPortariaNaIa(
    facial: { id: number; id_condominio: number; [k: string]: unknown },
    num: string,
    agora: number,
  ): Promise<NovaChamadaFacial> {
    const iniciadaEm = noSegundo(agora);
    const chamada = await this.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: facial.id_condominio,
        tipo: 'facial_portaria',
        estado: 'ia',
        id_facial: facial.id,
        numero_discado: num,
        motivo_portaria: 'portaria',
        destino: 'central',
        ia_iniciada_em: iniciadaEm,
        created_at: iniciadaEm, // DATETIME(0): sem o ms, 23:59:59.6 não vira o dia seguinte
      },
    });
    const foto = this.foto;
    if (foto) this.emSegundoPlano(`foto da chamada ${chamada.id}`, () => foto.capturar(chamada.id, facial));
    this.emSegundoPlano(`aviso da chamada ${chamada.id} na portaria virtual`, async () => {
      const c = await this.carregar(chamada.id);
      if (c) await this.emitirIa(c, 'portaria', iniciadaEm);
    });
    return { ok: true, id: chamada.id, tipo: 'facial_portaria', estado: 'ia', toque_s: 0, monitores: [] };
  }

  /**
   * Sem ninguém para tocar na unidade: leva para a portaria pelo destino do
   * condomínio (encaminharSemResposta) e pede ao serviço para tocar lá (em
   * segundo plano: o serviço ainda não recebeu o id). Sem para onde levar,
   * deixa tocar — o toque esgota e o serviço encerra com "ninguém atendeu"
   * (o "sem operador" da central é registrado nessa hora, uma vez só).
   */
  private async transferirSemApp(id: number) {
    const c = await this.carregar(id);
    if (!c || c.estado !== 'chamando' || c.tipo !== 'facial_unidade') return;
    const motivo = (c.motivo_portaria as MotivoPortaria | null) ?? 'sem_app';
    const proximo = await this.encaminharSemResposta(c, motivo, { registrarSemOperador: false });
    if (proximo === 'encerrar') return;
    // Portaria virtual: mesmo caminho e mesmas tentativas, com o /ia do controle.
    for (const ms of this.esperasPortariaMs) {
      await this.dormir(ms);
      if (await (proximo === 'ia' ? this.voz.ia(id) : this.voz.portaria(id))) return;
    }
    this.logger.warn(
      `Interfone: serviço de voz não aceitou levar a chamada ${id} para a ${proximo === 'ia' ? 'portaria virtual' : 'portaria'}.`,
    );
  }

  // ─────────────────────────────────────────── eventos do serviço

  async evento(id: number, ev: EventoServico): Promise<{ proximo: ProximoPasso } | { ok: true }> {
    const tipo = (ev as any)?.evento;
    if (!EVENTOS.includes(tipo)) throw new BadRequestException('Evento inválido.');
    const c = await this.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    if (tipo === 'observando' || tipo === 'observador_saiu') {
      const uid = Number((ev as any)?.uid);
      if (!Number.isInteger(uid) || uid <= 0) throw new BadRequestException('Observador inválido.');
      const chave = `${chaveObservadores(c.id)}${uid}`;
      if (tipo === 'observando') await this.estadoComp.definir(chave, true, OBSERVADOR_TTL_MS);
      else await this.estadoComp.remover(chave);
      return { ok: true };
    }
    if (tipo === 'atendida') return this.atendida(c, ev as Extract<EventoServico, { evento: 'atendida' }>);
    if (tipo === 'toque_esgotado') return this.toqueEsgotado(c);
    if (tipo === 'portaria_esgotada') return this.portariaEsgotada(c);
    if (tipo === 'ia_toque_esgotado') return this.iaToqueEsgotado(c);
    if (tipo === 'ia_lotada') return this.iaLotada(c);
    await this.estadoComp.removerPorPrefixo(chaveObservadores(c.id)).catch(() => undefined);
    return this.encerrada(c, ev as Extract<EventoServico, { evento: 'encerrada' }>);
  }

  /** Usuários assistindo à portaria virtual desta chamada (pelos eventos da voz), em ordem. Nunca lança. */
  async observadoresDaChamada(id: number): Promise<number[]> {
    try {
      const itens = await this.estadoComp.listarPorPrefixo<boolean>(chaveObservadores(id));
      return itens
        .map((i) => Number(i.chave.slice(chaveObservadores(id).length)))
        .filter((n) => Number.isInteger(n) && n > 0)
        .sort((a, b) => a - b);
    } catch {
      return [];
    }
  }

  private async atendida(c: ChamadaCarregada, ev: { papel: string; uid: number; nome?: unknown }): Promise<{ ok: true }> {
    const papel = ev?.papel;
    const uid = Number(ev?.uid);
    if (!(PAPEIS_ATENDE as readonly string[]).includes(papel) || !Number.isInteger(uid) || uid <= 0) {
      throw new BadRequestException('Quem atendeu é inválido.');
    }
    // Banco primeiro (Users.name → cadastro de morador; Funcionarios_Portaria.nome; Central_Operadores.nome); sem ele, o nome do token.
    const nome = (await this.nomeDe(papel as (typeof PAPEIS_ATENDE)[number], uid, c.id_condominio)) ?? textoNome(ev?.nome);
    // Também em `ia`, para qualquer papel: o serviço de voz é quem decide quem entra (a resposta do
    // toque_esgotado/portaria_esgotada chega a ele fora da fila e quem entrou antes fica com a
    // chamada). Atendida a partir de `ia`, o `interfone:fim` (emitirFim) tira o card da IA da central.
    // Condicional: o primeiro que entra ganha; o segundo evento não sobrescreve.
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, atendida_em: null, estado: { in: ['chamando', 'portaria', 'ia'] } },
      data: {
        estado: 'atendida',
        atendida_em: new Date(this.agora()),
        atendida_por_tipo: papel,
        atendida_por_id: uid,
        atendida_por_nome: nome,
        // Operador da central que atendeu; outro papel limpa o que o "atender" do operador gravou
        // (menos na ligação que o operador fez para a unidade: ali ele é quem ligou).
        ...(papel === 'central' ? { id_operador_central: uid } : c.tipo === 'portaria_unidade' ? {} : { id_operador_central: null }),
      },
    });
    if (r.count === 0) return { ok: true };
    this.emitirFim(c);
    this.emSegundoPlano(`fim (atendida) da chamada ${c.id}`, async () => {
      const tocados = await this.tocadosDaChamada(c);
      await this.push.fim(
        c.id,
        tocados.filter((u) => !(papel === 'morador' && u === uid)),
      );
    });
    return { ok: true };
  }

  private async toqueEsgotado(c: ChamadaCarregada): Promise<{ proximo: ProximoPasso }> {
    // Só o toque da unidade chamada pelo facial transfere (a portaria que liga
    // para a unidade não transfere para si mesma).
    // Já levada à portaria ou à IA (recusa de todos ou sem app) e o /portaria
    // (ou /ia) do controle se perdeu: segue onde está.
    if (c.estado === 'portaria' && c.tipo === 'facial_unidade') return { proximo: 'portaria' };
    if (c.estado === 'ia' && c.tipo === 'facial_unidade') return { proximo: 'ia' };
    if (c.estado !== 'chamando' || c.tipo !== 'facial_unidade') return { proximo: 'encerrar' };
    const motivo = (c.motivo_portaria as MotivoPortaria | null) ?? 'nao_atendeu';
    // Responde já ao serviço; o console (e a central) toca em segundo plano.
    const proximo = await this.encaminharSemResposta(c, motivo, { emitirEmSegundoPlano: true });
    if (proximo !== 'encerrar') {
      // Os celulares param: na portaria (ou na IA) o morador não atende mais.
      this.emSegundoPlano(`fim do toque da chamada ${c.id}`, async () => this.push.fim(c.id, await this.tocadosDaChamada(c)));
    }
    return { proximo };
  }

  /**
   * O toque da portaria acabou sem ninguém atender (facial em `portaria`; o serviço só pergunta com
   * a IA ligada lá). Com a portaria virtual ligada (iaAtende, qualquer destino), a chamada passa para
   * a IA — gravado antes de responder — e o console do prédio para de tocar. Senão `encerrar`: o
   * mesmo "ninguém atendeu" de hoje.
   */
  private async portariaEsgotada(c: ChamadaCarregada): Promise<{ proximo: 'ia' | 'encerrar' }> {
    if (c.tipo !== 'facial_unidade' && c.tipo !== 'facial_portaria') return { proximo: 'encerrar' };
    if (c.estado !== 'portaria' || !iaAtende(c) || !(await this.iaDentroDaCota(c.id_condominio, c.id_facial))) return { proximo: 'encerrar' };
    const iniciadaEm = noSegundo(this.agora());
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'portaria', atendida_em: null },
      data: { estado: 'ia', ia_iniciada_em: iniciadaEm, destino: 'central' },
    });
    if (r.count === 0) return { proximo: 'encerrar' };
    await this.liberarReserva(c.id);
    // O porteiro não atende mais: o console tira a chamada da tela.
    this.realtime?.emitirPortaria(c.id_condominio, 'interfone:fim', { id: c.id });
    const motivo = (c.motivo_portaria as MotivoPortaria | null) ?? 'nao_atendeu';
    this.emSegundoPlano(`aviso da chamada ${c.id} na portaria virtual`, () => this.emitirIa(c, motivo, iniciadaEm));
    return { proximo: 'ia' };
  }

  /**
   * R-emerg (auditoria 30/11): o serviço de voz não tem vaga de IA para a chamada (lotada, ou só a vaga
   * reservada à emergência). Com porteiro online, a chamada volta para a portaria (`ia` → `portaria`,
   * sem `ia_iniciada_em`: a IA nunca falou) e o console toca; senão `encerrar` (o serviço tenta a vaga
   * reservada no modo emergência ou toca o "indisponível").
   */
  private async iaLotada(c: ChamadaCarregada): Promise<{ proximo: 'portaria' | 'encerrar' }> {
    if (c.estado !== 'ia' || (c.tipo !== 'facial_unidade' && c.tipo !== 'facial_portaria')) return { proximo: 'encerrar' };
    if (!(await this.porteirosOnline(c.id_condominio))) return { proximo: 'encerrar' };
    const rota = await this.rotaPortaria(c.id_condominio, c.facial?.interfone_porteiros);
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'ia', atendida_em: null },
      data: { estado: 'portaria', destino: 'local', ia_iniciada_em: null, ...dadosDaRota(rota) },
    });
    if (r.count === 0) return { proximo: 'encerrar' };
    // O card da IA sai da central; o console do prédio toca.
    if (c.condominio?.central_contratada === 1) this.realtime?.emitirCentral('interfone:fim', { id: c.id });
    const motivo = (c.motivo_portaria as MotivoPortaria | null) ?? 'nao_atendeu';
    this.emSegundoPlano(`aviso da chamada ${c.id} na portaria (IA lotada)`, () => this.emitirEncaminhada(c, motivo, 'local', true, rota));
    return { proximo: 'portaria' };
  }

  /**
   * O toque do morador chamado pela IA acabou: zera `ia_chamando_em` (o morador não entra mais) e
   * para o toque nos celulares. Só na chamada ainda em `ia` (reenvio ou atraso não derrubam a tela
   * de quem já atendeu).
   */
  private async iaToqueEsgotado(c: ChamadaCarregada): Promise<{ ok: true }> {
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'ia', ia_chamando_em: { not: null } },
      data: { ia_chamando_em: null },
    });
    if (r.count > 0) {
      this.emSegundoPlano(`fim do toque da IA na chamada ${c.id}`, async () => this.push.fim(c.id, await this.tocadosDaChamada(c)));
    }
    return { ok: true };
  }

  /**
   * A unidade não atendeu (toque esgotado, todos recusaram, ninguém para
   * tocar): leva a chamada para a portaria conforme o destino do condomínio.
   * - `local`: há porteiro no console e o síndico ligou "transferir" (com
   *   central contratada, transferir é sempre ligado: incluído no contrato).
   * - `central`: transfere sempre; toca no console do
   *   prédio se houver porteiro e sempre na sala `central`. Sem porteiro nem
   *   operador → `encerrar` e registra `sem_operador` (log + métrica).
   * Grava `portaria` + motivo só se a chamada ainda está `chamando`.
   *
   * Portaria virtual ligada (iaAtende; a central é operada só pela IA, sem
   * humano de retaguarda), destino `central`: sem porteiro no prédio → `ia`
   * (grava `ia` + `ia_iniciada_em` antes de responder e avisa a `/central` com
   * `interfone:ia`); com porteiro → toca só no console do prédio (destino
   * gravado `local`, a sala da central não recebe) e a IA entra se ele não
   * atender (`portaria_esgotada`). Sem a IA, exatamente o de antes.
   */
  private async encaminharSemResposta(
    c: ChamadaCarregada,
    motivo: MotivoPortaria,
    opcoes: { registrarSemOperador?: boolean; emitirEmSegundoPlano?: boolean } = {},
  ): Promise<ProximoPasso> {
    const comCentral = c.condominio?.central_contratada === 1;
    const ia = iaAtende(c) && (await this.iaDentroDaCota(c.id_condominio, c.id_facial));
    const d = await this.destinoDoCondominio(c.id_condominio, c.condominio?.central_contratada);
    let destino = d.destino;
    let porteiro: boolean;
    if (destino === 'local') {
      if (!comCentral && c.condominio?.interfone_transferir !== 1) return 'encerrar';
      porteiro = d.porteiro ?? (await this.porteirosOnline(c.id_condominio));
      if (!porteiro) return 'encerrar';
    } else {
      porteiro = d.porteiro ?? (await this.porteirosOnline(c.id_condominio));
      if (ia && !porteiro) return this.levarParaIa(c, motivo, opcoes);
      if (ia) destino = 'local';
      else if (!porteiro && !(await this.centralOnline())) {
        if (opcoes.registrarSemOperador !== false) this.registrarSemOperador(c.id_condominio, c.id);
        return 'encerrar';
      }
    }
    // Facial direcionado a porteiros escolhidos: só eles recebem (salvaguarda: nenhum online → todos).
    const rota = destino === 'local' || porteiro ? await this.rotaPortaria(c.id_condominio, c.facial?.interfone_porteiros) : ROTA_TODOS;
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'chamando' },
      // `destino`: a central só vê e age nas 'central' (com porteiro online toca nos dois e segue 'central').
      data: { estado: 'portaria', motivo_portaria: motivo, destino, ...dadosDaRota(rota) },
    });
    if (r.count === 0) return 'encerrar';
    await this.liberarReserva(c.id);
    const emitir = () => this.emitirEncaminhada(c, motivo, destino, porteiro, rota);
    if (opcoes.emitirEmSegundoPlano) this.emSegundoPlano(`aviso da chamada ${c.id} na portaria`, emitir);
    else await emitir();
    return 'portaria';
  }

  /** `chamando` → `ia` (condicional), com o motivo; avisa a `/central`. */
  private async levarParaIa(
    c: ChamadaCarregada,
    motivo: MotivoPortaria,
    opcoes: { emitirEmSegundoPlano?: boolean },
  ): Promise<'ia' | 'encerrar'> {
    const iniciadaEm = noSegundo(this.agora());
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'chamando' },
      data: { estado: 'ia', motivo_portaria: motivo, destino: 'central', ia_iniciada_em: iniciadaEm },
    });
    if (r.count === 0) return 'encerrar';
    await this.liberarReserva(c.id);
    const emitir = () => this.emitirIa(c, motivo, iniciadaEm);
    if (opcoes.emitirEmSegundoPlano) this.emSegundoPlano(`aviso da chamada ${c.id} na portaria virtual`, emitir);
    else await emitir();
    return 'ia';
  }

  /** `interfone:ia` na sala `central`: a chamada entrou na portaria virtual (a `/central` acompanha). */
  private async emitirIa(c: ChamadaCarregada, motivo: MotivoPortaria | string, iniciadaEm: Date): Promise<void> {
    const evento: ChamadaIaEvento = {
      id: c.id,
      tipo: c.tipo,
      unidade: unidadeDaChamada(c),
      motivo,
      morador_nome: null,
      foto_url: await this.fotoUrl(c.foto),
      id_condominio: c.id_condominio,
      condominio: c.condominio?.nome ?? '',
      portao: c.facial?.nome ?? null,
      criada_em: c.created_at.toISOString(),
      ia_iniciada_em: iniciadaEm.toISOString(),
    };
    this.realtime?.emitirCentral('interfone:ia', evento);
  }

  /**
   * Avisa quem atende: console do prédio (destino local, ou central com
   * porteiro conectado) e, no destino central, a sala `central`.
   */
  private async emitirEncaminhada(
    c: ChamadaCarregada,
    motivo: MotivoPortaria,
    destino: DestinoPortaria,
    porteiro: boolean,
    rota: RotaPortaria = ROTA_TODOS,
  ): Promise<void> {
    const base = {
      id: c.id,
      tipo: c.tipo,
      unidade: unidadeDaChamada(c),
      motivo,
      morador_nome: null,
      foto_url: await this.fotoUrl(c.foto),
      portao: c.facial?.nome ?? null,
    };
    if (destino === 'local' || porteiro) this.emitirParaPortaria(c.id_condominio, base, rota.ids);
    if (destino === 'central') {
      const evento: ChamadaCentralEvento = {
        ...base,
        id_condominio: c.id_condominio,
        condominio: c.condominio?.nome ?? '',
        portao: c.facial?.nome ?? null,
        criada_em: c.created_at.toISOString(),
      };
      this.realtime?.emitirCentral('interfone:chamada', evento);
    }
  }

  /** `interfone:fim` no console e, em condomínio da central, na sala central (a fila do operador tira a chamada). */
  private emitirFim(c: ChamadaCarregada): void {
    this.realtime?.emitirPortaria(c.id_condominio, 'interfone:fim', { id: c.id });
    if (c.condominio?.central_contratada === 1) this.realtime?.emitirCentral('interfone:fim', { id: c.id });
  }

  /** Central contratada sem ninguém para atender: log + métrica EMF `CentralSemOperador` (CloudWatch). */
  private registrarSemOperador(idCondominio: number, idChamada: number | null): void {
    this.logger.warn(`[central] sem_operador condominio=${idCondominio} chamada=${idChamada ?? '-'}`);
    console.log(
      JSON.stringify({
        _aws: {
          Timestamp: this.agora(),
          CloudWatchMetrics: [{ Namespace: 'Prestare/Interfone', Dimensions: [[]], Metrics: [{ Name: 'CentralSemOperador', Unit: 'Count' }] }],
        },
        CentralSemOperador: 1,
        condominio: idCondominio,
        chamada: idChamada,
      }),
    );
  }

  /** `interfone:chamada` para os porteiros do condomínio (chamada do facial transferida). */
  async emitirChamadaPortaria(c: ChamadaCarregada, motivo: MotivoPortaria | string): Promise<void> {
    this.emitirParaPortaria(
      c.id_condominio,
      {
        id: c.id,
        tipo: c.tipo,
        unidade: unidadeDaChamada(c),
        motivo,
        morador_nome: null,
        foto_url: await this.fotoUrl(c.foto),
        portao: c.facial?.nome ?? null,
      },
      lerPorteiros(c.porteiros_ids),
    );
  }

  /**
   * Payload do contrato de `interfone:chamada`. `portao`: o facial da chamada (o `ligarPortaria` do app não manda).
   * `porteiros`: a chamada do facial direcionada a porteiros escolhidos toca só nas salas deles; sem lista, todos.
   */
  emitirParaPortaria(
    idCondominio: number,
    dados: {
      id: number;
      tipo: string;
      unidade: string;
      motivo: string | null;
      morador_nome: string | null;
      foto_url: string | null;
      portao?: string | null;
    },
    porteiros?: number[] | null,
  ) {
    if (porteiros?.length) this.realtime?.emitirPorteiros(porteiros, 'interfone:chamada', dados);
    else this.realtime?.emitirPortaria(idCondominio, 'interfone:chamada', dados);
  }

  private async encerrada(c: ChamadaCarregada, ev: { resultado: string; duracao_s: number }): Promise<{ ok: true }> {
    const resultado = ev?.resultado;
    if (!(RESULTADOS as readonly string[]).includes(resultado)) throw new BadRequestException('Resultado inválido.');
    const dur = Number(ev?.duracao_s);
    const duracao = Number.isFinite(dur) && dur >= 0 ? Math.min(Math.round(dur), 24 * 3600) : null;
    await this.fecharComo(c, resultado as ResultadoChamada, duracao);
    return { ok: true };
  }

  /** Encerra (uma vez só) e para tudo: push `fim`, `interfone:fim` e, se não atendida, o aviso de perdida. */
  /**
   * Encerra (uma vez só) e para tudo. Público para as ações (ex.: todos
   * recusaram sem portaria → `recusada` gravada antes de o serviço mandar o
   * `encerrada`, que então é descartado pela idempotência).
   */
  async encerrarComo(c: ChamadaCarregada, resultado: ResultadoChamada, duracao: number | null = null): Promise<boolean> {
    return this.fecharComo(c, resultado, duracao, true);
  }

  /**
   * `condicional`: só grava se a chamada ainda está no estado lido (rotina de
   * órfãs, ações). O `encerrada` do serviço de voz é a palavra final e grava
   * em qualquer estado não terminal.
   */
  private async fecharComo(c: ChamadaCarregada, resultado: ResultadoChamada, duracao: number | null, condicional = false): Promise<boolean> {
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: condicional && c.estado !== 'encerrada' ? c.estado : { not: 'encerrada' } },
      data: { estado: 'encerrada', resultado, duracao_s: duracao, encerrada_em: new Date(this.agora()) },
    });
    if (r.count === 0) return false;
    await this.liberarReserva(c.id);
    this.emitirFim(c);
    this.emSegundoPlano(`fim da chamada ${c.id}`, async () => {
      await this.push.fim(c.id, await this.tocadosDaChamada(c));
      // "Chamada perdida" é da unidade: o responsável de plantão não recebe.
      if (resultado === 'nao_atendida' && c.tipo === 'facial_unidade' && c.id_apartamento) {
        await this.push.perdida(c.id, await this.moradoresDaUnidade(c.id_apartamento), horaBrasiliaHHMM(c.created_at));
      }
    });
    return true;
  }

  // ─────────────────────────────────────────── consultas do serviço

  async dadosParaServico(id: number) {
    const c = await this.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    // Monitor IP toca quando alguém chama a unidade (facial ou portaria).
    // A unidade que liga (para a portaria ou para o facial) não toca o próprio monitor.
    const comMonitor = c.tipo !== 'unidade_portaria' && c.tipo !== 'unidade_facial' && c.id_apartamento;
    return {
      id: c.id,
      tipo: c.tipo,
      estado: c.estado,
      // 12/12 (C27): o voz limita as sessões de IA por condomínio (um prédio não lota o pool dos outros).
      id_condominio: c.id_condominio,
      // facial_portaria nasce na portaria: não toca a unidade.
      toque_s: c.tipo === 'facial_portaria' ? 0 : limitar(c.condominio?.interfone_toque_apto_s, TOQUE_APTO_S),
      toque_portaria_s: limitar(c.condominio?.interfone_toque_portaria_s, TOQUE_PORTARIA_S),
      monitores: comMonitor ? await this.monitoresDaUnidade(c.id_apartamento as number) : [],
      // Console ligando para o facial: a conta SIP que o serviço de voz chama (PJSIP/fac<id>).
      // Morador ligando para o facial pelo app (unidade_facial): o mesmo.
      ...((c.tipo === 'portaria_facial' || c.tipo === 'unidade_facial') && c.id_facial ? { conta_facial: contaFacial(c.id_facial) } : {}),
    };
  }

  /** Contas SIP que o serviço registra: faciais habilitados e monitores de condomínios com o módulo ligado. */
  async contas() {
    const condOk = { ativo: 1, interfone_contratado: 1, interfone_ativo: 1 };
    const [faciais, monitores] = await Promise.all([
      this.prisma.facial_Devices.findMany({
        where: { interfone_habilitado: 1, ativo: 1, interfone_senha: { not: null }, condominio: condOk },
        select: { id: true, id_condominio: true, fabricante: true, interfone_senha: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.interfone_Monitores.findMany({
        where: { ativo: 1, condominio: condOk },
        select: { id: true, id_condominio: true, id_apartamento: true, senha: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    return {
      faciais: faciais.map((f) => ({
        conta: contaFacial(f.id),
        senha: f.interfone_senha as string,
        id_condominio: f.id_condominio,
        // Intelbras/Dahua mandam o DTMF por SIP INFO; os demais, RFC 4733.
        dtmf_modo: normalizarFabricante(f.fabricante) === 'intelbras' ? ('info' as const) : ('rfc4733' as const),
      })),
      monitores: monitores.map((m) => ({
        conta: contaMonitor(m.id),
        senha: m.senha,
        id_condominio: m.id_condominio,
        id_apartamento: m.id_apartamento,
      })),
    };
  }

  /**
   * Estado de registro das contas na central (a cada 60 s, a lista inteira).
   * Só os faciais guardam (o console mostra). Em lote: registrados passam a 1
   * (com a hora da passagem), os demais da lista a 0, e facial que saiu da
   * lista (desabilitado, módulo desligado) também volta a 0.
   */
  async registros(
    contas: { conta: string; registrado: boolean }[],
    trocas?: TrocaContatoVoz[],
  ): Promise<{ ok: true; atualizados: number }> {
    if (!Array.isArray(contas)) throw new BadRequestException('contas deve ser uma lista.');
    if (Array.isArray(trocas) && trocas.length) await this.auditarTrocasDeContato(trocas);
    const sim = new Set<number>();
    const nao = new Set<number>();
    for (const item of contas.slice(0, 5000)) {
      const m = /^fac-?(\d{1,10})$/.exec(String(item?.conta ?? ''));
      if (!m) continue;
      (item.registrado === true ? sim : nao).add(Number(m[1]));
    }
    for (const id of sim) nao.delete(id);
    const agora = new Date(this.agora());
    const [a, b, c] = await Promise.all([
      sim.size
        ? this.prisma.facial_Devices.updateMany({
            where: { id: { in: [...sim] }, interfone_registrado: 0 },
            data: { interfone_registrado: 1, interfone_registrado_em: agora },
          })
        : { count: 0 },
      nao.size
        ? this.prisma.facial_Devices.updateMany({ where: { id: { in: [...nao] }, interfone_registrado: 1 }, data: { interfone_registrado: 0 } })
        : { count: 0 },
      this.prisma.facial_Devices.updateMany({
        where: { interfone_registrado: 1, id: { notIn: [...sim, ...nao] } },
        data: { interfone_registrado: 0 },
      }),
    ]);
    return { ok: true, atualizados: a.count + b.count + c.count };
  }

  /**
   * C23 (12/12): a conta SIP do facial vale de qualquer IP (o condomínio pode ter IP dinâmico, então não
   * dá para prender o registro a um IP). Quem tiver a senha registra de casa e, com remove_existing, tira
   * o registro do aparelho real. O voz percebe o registro vindo de outro IP e manda aqui: vira auditoria
   * do condomínio (Relatórios), sem bloquear nada. Só faciais (fac<id>) que existem; IPs conferidos.
   */
  private async auditarTrocasDeContato(trocas: TrocaContatoVoz[]): Promise<void> {
    for (const t of trocas.slice(0, MAX_TROCAS_LOTE)) {
      const m = /^fac-?(\d{1,10})$/.exec(String(t?.conta ?? ''));
      const de = String(t?.de ?? '');
      const para = String(t?.para ?? '');
      if (!m || !IP_CONTATO.test(de) || !IP_CONTATO.test(para) || de === para) continue;
      const id = Number(m[1]);
      const facial = await this.prisma.facial_Devices
        .findFirst({ where: { id }, select: { id: true, id_condominio: true, nome: true } })
        .catch(() => null);
      if (!facial) continue;
      this.logger.warn(`[registros] fac${id} (condomínio ${facial.id_condominio}) passou a registrar de ${para} (antes ${de})`);
      await this.auditoria?.registrar({
        id_condominio: facial.id_condominio,
        usuario_nome: (facial.nome || `Facial ${id}`).slice(0, 120),
        manterNome: true,
        autor_id: null,
        autor_tipo: 'sistema',
        acao: 'INTERFONE_CONTATO_TROCOU',
        modulo: 'interfone',
        entidade_id: id,
        descricao: `O interfone do facial "${facial.nome || id}" passou a registrar de outro IP (${de} → ${para}). Se o condomínio não trocou de internet, confira quem tem a senha SIP e gere uma nova.`,
        detalhes: { conta: `fac${id}`, ip_anterior: de, ip_novo: para },
      });
    }
  }

  // ─────────────────────────────────────────── apoio

  /** Há porteiro com o console aberto? Sem gateway (testes, boot) = não. */
  async porteirosOnline(idCondominio: number): Promise<boolean> {
    return (await this.realtime?.porteirosOnline(idCondominio)) ?? false;
  }

  /**
   * Para quem a chamada do facial toca no console (`interfone_porteiros` do facial). Sem lista = todos (sem
   * consulta nenhuma). Com lista: só os porteiros ainda ativos do condomínio (excluído, desativado ou de outro
   * condomínio sai sozinho; nenhum sobrou = todos, como sem configuração); algum deles com o console aberto →
   * só eles; nenhum → salvaguarda: todos os porteiros online e a chamada marcada. Banco com erro → todos.
   * Nunca lança: a rota nunca derruba a chamada.
   */
  async rotaPortaria(idCondominio: number, porteirosDoFacial: unknown): Promise<RotaPortaria> {
    const escolhidos = lerPorteiros(typeof porteirosDoFacial === 'string' ? porteirosDoFacial : null);
    if (!escolhidos) return ROTA_TODOS;
    try {
      const ativos = await this.prisma.funcionarios_Portaria.findMany({
        where: { id: { in: escolhidos }, id_condominio: idCondominio, ativo: 1 },
        select: { id: true },
      });
      const validos = escolhidos.filter((id) => ativos.some((a) => a.id === id));
      if (!validos.length) return ROTA_TODOS;
      const online = await Promise.all(validos.map((id) => this.realtime?.porteiroOnline(id) ?? Promise.resolve(false)));
      if (online.some(Boolean)) return { ids: validos, salvaguarda: false };
      this.logger.warn(`Interfone: nenhum porteiro escolhido online no condomínio ${idCondominio}; chamada para todos (salvaguarda).`);
      return { ids: null, salvaguarda: true };
    } catch (e) {
      this.logger.warn(`Interfone: porteiros do facial não lidos no condomínio ${idCondominio}: ${(e as Error)?.message ?? e}`);
      return ROTA_TODOS;
    }
  }

  /** Há operador da central conectado? Sem gateway = não. */
  async centralOnline(): Promise<boolean> {
    return (await this.realtime?.centralOnline()) ?? false;
  }

  /**
   * Destino sem consulta extra para quem não contratou a central (o caso de
   * hoje; `porteiro: null` = não consultado). Com central, o porteiro online
   * é consultado uma vez e devolvido junto. Agenda ilegível em condomínio da
   * central → `central`: toca na central e, se houver porteiro, também no prédio.
   */
  private async destinoDoCondominio(
    idCondominio: number,
    centralContratada: number | null | undefined,
  ): Promise<{ destino: DestinoPortaria; porteiro: boolean | null }> {
    if (centralContratada !== 1) return { destino: 'local', porteiro: null };
    const porteiro = await this.porteirosOnline(idCondominio);
    try {
      return { destino: await this.destinoPortaria(idCondominio, new Date(this.agora()), porteiro), porteiro };
    } catch (e) {
      this.logger.warn(`Interfone: destino da portaria do condomínio ${idCondominio} não veio do banco: ${(e as Error)?.message ?? e}`);
      return { destino: 'central', porteiro };
    }
  }

  /**
   * Para onde vai a chamada da portaria agora: porteiro local ou central
   * (agenda + salvaguarda). `porteiroOnline`: já consultado por quem chama.
   */
  async destinoPortaria(idCondominio: number, agora = new Date(), porteiroOnline?: boolean): Promise<DestinoPortaria> {
    const cond = await this.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { central_contratada: true } });
    if (!cond?.central_contratada) return 'local';
    const momento = agoraEmBrasilia(agora);
    const faixas = await this.prisma.portaria_Agenda.findMany({
      where: { id_condominio: idCondominio, dia_semana: momento.diaSemana },
      select: { dia_semana: true, inicio: true, fim: true, destino: true },
    });
    return decidirDestino(true, faixas as FaixaAgenda[], momento, porteiroOnline ?? (await this.porteirosOnline(idCondominio)));
  }

  /**
   * Moradores vinculados à unidade: basta existir a linha em Apartamentos_Users. O vencimento não conta — no resto
   * do sistema é só exibição ("dias restantes") e todo vínculo feito pelo app nasce com hoje + 45 dias.
   */
  async moradoresDaUnidade(idApartamento: number): Promise<number[]> {
    const usuarios = await this.prisma.users.findMany({
      where: { apartamentosUsers: { some: { id_apto: idApartamento } } },
      select: { id: true },
    });
    return usuarios.map((u) => u.id);
  }

  private async monitoresDaUnidade(idApartamento: number): Promise<string[]> {
    const ms = await this.prisma.interfone_Monitores.findMany({
      where: { id_apartamento: idApartamento, ativo: 1 },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return ms.map((m) => contaMonitor(m.id));
  }

  /**
   * Todos em que o toque SAIU recusaram? Então a chamada do facial segue o
   * destino da portaria como "não atendeu" (`recusou`, encaminharSemResposta);
   * sem para onde levar (ou ligação da portaria), grava `recusada` e só
   * então pede ao serviço para encerrar (o `encerrada nao_atendida` que ele
   * manda depois é descartado: sem "Chamada perdida" para quem recusou).
   * Unidade com monitor ativo não entra: o toque segue e a transferência
   * acontece no toque esgotado. Com a portaria virtual ligada, o destino pode
   * ser a IA (`voz.ia`).
   *
   * Chamada em `ia` com o morador chamado pela IA: todos em que esse toque
   * saiu recusaram → zera `ia_chamando_em` e avisa a IA (a chamada segue com
   * ela; não encerra).
   */
  async avaliarRecusas(id: number): Promise<void> {
    const c = await this.carregar(id);
    if (c?.estado === 'ia') return this.avaliarRecusasIa(c);
    if (!c || c.estado !== 'chamando' || (c.tipo !== 'facial_unidade' && c.tipo !== 'portaria_unidade')) return;
    if (!todosRecusaram(c)) return;
    if (c.id_apartamento && (await this.prisma.interfone_Monitores.count({ where: { id_apartamento: c.id_apartamento, ativo: 1 } })) > 0) {
      return;
    }
    const proximo = c.tipo === 'facial_unidade' ? await this.encaminharSemResposta(c, 'recusou') : 'encerrar';
    if (proximo === 'portaria') {
      await this.voz.portaria(c.id);
      return;
    }
    if (proximo === 'ia') {
      await this.voz.ia(c.id);
      return;
    }
    // Condicional ao estado lido: chamada que mudou entretanto (atendida, já na portaria) não é encerrada.
    if (await this.encerrarComo(c, 'recusada')) await this.voz.encerrar(c.id);
  }

  /** Recusa de todos os moradores que a IA chamou: a IA fica sabendo e o toque deixa de valer. */
  private async avaliarRecusasIa(c: ChamadaCarregada): Promise<void> {
    if (!c.ia_chamando_em || !todosRecusaram(c)) return;
    // Condicional ao toque lido: um novo chamar_morador entre a leitura e a escrita não é apagado.
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'ia', ia_chamando_em: c.ia_chamando_em },
      data: { ia_chamando_em: null },
    });
    if (r.count !== 1) return;
    const tocaram = lerIds(c.tocou_ids) ?? [];
    const rodadaDeResponsaveis = !!c.ia_responsavel_motivo && tocaram.every((u) => ehResponsavelDaChamada(c, u));
    // C00 (12/12): a recusa dos moradores fica gravada para o responsável decidir informado (a IA ouve "não atendeu").
    if (!rodadaDeResponsaveis) {
      await marcarMoradorRecusou(this.estadoComp, c.id).catch((e) =>
        this.logger.warn(`Interfone: marca de recusa do morador não gravou na chamada ${c.id}: ${(e as Error)?.message ?? e}`),
      );
    }
    if (!(await this.voz.avisoIa(c.id, rodadaDeResponsaveis ? AVISO_RECUSA_RESPONSAVEL : AVISO_RECUSA_IA))) {
      this.logger.warn(`Interfone: aviso de recusa não chegou à IA da chamada ${c.id}.`);
    }
  }

  /**
   * Ciclos 14/12 (item 10): o toque da IA (morador ou responsável) não saiu em nenhum aparelho — zera
   * `ia_chamando_em` e a IA ouve que ninguém atendeu, em vez de esperar o toque inteiro.
   * Revisão: condicional ao `chamandoEm` que ESTE toque gravou (não ao lido agora: o push pode demorar e a IA
   * já ter aberto outra rodada) e ao tipo da rodada (o horário é truncado no segundo): morador = sem
   * `ia_responsavel_motivo`, responsável = com ele. Fora de `ia` ou outra rodada no lugar: nada, sem aviso.
   */
  async semAparelhoNoToque(id: number, quem: 'morador' | 'responsavel', chamandoEm: Date): Promise<void> {
    const r = await this.prisma.interfone_Chamadas.updateMany({
      where: { id, estado: 'ia', ia_chamando_em: chamandoEm, ia_responsavel_motivo: quem === 'responsavel' ? { not: null } : null },
      data: { ia_chamando_em: null },
    });
    if (r.count !== 1) return;
    if (!(await this.voz.avisoIa(id, quem === 'responsavel' ? AVISO_RECUSA_RESPONSAVEL : AVISO_RECUSA_IA))) {
      this.logger.warn(`Interfone: aviso de toque sem aparelho não chegou à IA da chamada ${id}.`);
    }
  }

  /** Aviso `[sistema]` à IA da chamada (o serviço de voz entrega ao agente). false = não chegou. */
  avisarIa(id: number, texto: string): Promise<boolean> {
    return this.voz.avisoIa(id, texto);
  }

  /** Grava em `tocou_ids` os usuários em que o toque saiu. */
  async gravarTocou(id: number, ids: number[]): Promise<void> {
    await this.prisma.interfone_Chamadas.updateMany({ where: { id }, data: { tocou_ids: JSON.stringify(ids ?? []) } });
  }

  /** Users.id em que o toque saiu (`tocou_ids`), ou null se ainda não gravado. */
  tocouDaChamada(c: { tocou_ids?: string | null }): number[] | null {
    return lerIds(c.tocou_ids);
  }

  /** Quem tocou nesta chamada: os moradores da unidade e os responsáveis de plantão chamados pela IA. */
  private async tocadosDaChamada(c: ChamadaCarregada): Promise<number[]> {
    // A unidade que ligou (portaria ou facial) não tocou em ninguém: nada de push de fim aos moradores.
    if (c.tipo === 'unidade_portaria' || c.tipo === 'unidade_facial') return [];
    // Antes do retorno sem unidade: a chamada da portaria sem unidade pode ter tocado só responsáveis.
    const responsaveis = lerIds(c.ia_responsaveis_tocados) ?? [];
    if (!c.id_apartamento) return responsaveis;
    const moradores = await this.moradoresDaUnidade(c.id_apartamento);
    return [...new Set([...moradores, ...responsaveis])];
  }

  /** Nome de quem atendeu pelo banco, ou null (sem cadastro, nome em branco ou banco falhando). */
  private async nomeDe(papel: (typeof PAPEIS_ATENDE)[number], uid: number, idCondominio: number): Promise<string | null> {
    try {
      if (papel === 'morador') {
        const u = await this.prisma.users.findUnique({ where: { id: uid }, select: { name: true } });
        const doUsuario = textoNome(u?.name);
        if (doUsuario) return doUsuario;
        // Users.name pode estar vazio: o nome do morador também fica no cadastro dele no condomínio.
        const m = await this.prisma.moradores.findFirst({
          where: { id_user: uid, id_condominio: idCondominio },
          orderBy: { id: 'desc' },
          select: { nome: true },
        });
        return textoNome(m?.nome);
      }
      if (papel === 'portaria') {
        return textoNome((await this.prisma.funcionarios_Portaria.findUnique({ where: { id: uid }, select: { nome: true } }))?.nome);
      }
      if (papel === 'central') {
        return textoNome((await this.prisma.central_Operadores.findUnique({ where: { id: uid }, select: { nome: true } }))?.nome);
      }
      return textoNome((await this.prisma.interfone_Monitores.findUnique({ where: { id: uid }, select: { nome: true } }))?.nome);
    } catch (e) {
      this.logger.warn(`Interfone: nome de quem atendeu (${papel} ${uid}) não veio do banco: ${(e as Error)?.message ?? e}`);
      return null;
    }
  }

  private async fotoUrl(foto: string | null | undefined): Promise<string | null> {
    if (!foto) return null;
    try {
      return this.storage ? await this.storage.assinarUrl(foto) : foto;
    } catch {
      return null;
    }
  }

  /** Chamada com condomínio, unidade e facial. Público só para tipar `ChamadaCarregada`. */
  carregar(id: number) {
    if (!Number.isInteger(id) || id <= 0) return Promise.resolve(null);
    return this.prisma.interfone_Chamadas.findUnique({ where: { id }, include: INCLUDE_CHAMADA });
  }
}

type ChamadaCarregada = NonNullable<Awaited<ReturnType<InterfoneService['carregar']>>>;

/** Todos em que o toque SAIU (`tocou_ids`) recusaram (`recusas`)? Falso sem nenhum dos dois. */
function todosRecusaram(c: { recusas?: string | null; tocou_ids?: string | null }): boolean {
  const recusas = lerIds(c.recusas) ?? [];
  const tocaram = lerIds(c.tocou_ids) ?? [];
  return recusas.length > 0 && tocaram.length > 0 && tocaram.every((u) => recusas.includes(u));
}

/** Nome limpo e cortado em 120, ou null se não for texto ou estiver em branco. */
function textoNome(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, 120) : null;
}
