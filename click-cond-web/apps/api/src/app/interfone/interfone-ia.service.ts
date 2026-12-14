import { createHash } from 'node:crypto';
import { limiteCota } from '../common/cota-ia';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { rotuloAptoBloco } from '../visitantes/rotulo-apto-bloco.util';
import {
  InterfoneService,
  LIMITE_POR_UNIDADE_5MIN,
  chaveToquesIaDaUnidade,
  dadosToqueParaApp,
  dadosToqueResponsavel,
  lerIds,
  marcarResponsavelBloqueado,
  moradorRecusouNaChamada,
  toqueAptoDaChamada,
  unidadeDaChamada,
} from './interfone.service';
import { InterfonePedidosService, TIPOS_PEDIDO } from './interfone-pedidos.service';
import type { SituacaoPedidoIa, TipoPedido } from './interfone-pedidos.service';
import { InterfonePushService } from './interfone-push.service';
import { esperadosHojeParaConferir } from './esperados-hoje';
import type { EsperadoParaConferir } from './esperados-hoje';
import { ORIENTACAO_OUTRA_UNIDADE, ORIENTACAO_OUTRO_PORTAO, acharUnidade, comNumeroAnterior, numeroDaUnidade, textoSimples } from './unidade-falada';
import { nomeProprio, nomesBatem, primeirosNomesBatem, semTratamento } from './nome-falado';
import { unicoPeloNomeFalado } from './nome-tolerante';
import { nomePeloCadastro } from './nome-pelo-cadastro';
import { cpfValido } from '../common/documento.util';
import {
  CONSULTAS_COM_PEDIDO_DE_NOME,
  FALA_PELO_NOME,
  LIMITES_NOME_MORADOR,
  ORIENTACAO_PEDIR_NOME_COMPLETO,
  ORIENTACAO_PEDIR_UNIDADE,
  ROTULO_PELO_NOME,
  acharUnidadeDoMorador,
  nomeDoMoradorCompleto,
} from './morador-falado';
import type { MoradorDaUnidade } from './morador-falado';
import { cpfDitoInvalido, documentoFalado, documentoQueIdentifica, tipoDoDocumentoDito } from './documento-falado';
import { facialAtendeBloco } from './regras';
import { empresaFalada } from './empresa-falada';
import { iaAtende } from './ia-portao';
import { InterfoneIaAlertaService } from './interfone-ia-alerta.service';
import type { ResultadoAlertaIa, TipoAlertaIa } from './interfone-ia-alerta.service';
import { ChatIaService } from '../chat-ia/chat-ia.service';
import { InterfoneFotoService } from './interfone-foto.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from './estado-interfone';
import type { RespostaFotoRosto } from './interfone-foto.service';
import { mascararDocumentosNoTexto } from './documento-no-texto';
import { tokensDeNomes } from './nomes-conhecidos';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import type { SituacaoDoCadastro } from './cadastro-incompleto';

type ChamadaCarregada = NonNullable<Awaited<ReturnType<InterfoneService['carregar']>>>;

/** O que a IA sabe da chamada ao começar. Nenhum nome de pessoa. */
export interface ContextoIa {
  condominio: string;
  portao: string | null;
  tipo: 'facial_unidade' | 'facial_portaria';
  /** Rótulo da unidade discada no facial (só `facial_unidade`); null na `facial_portaria`. */
  unidade: string | null;
  /** `nao_atendeu` | `recusou` | `sem_app` | `portaria` (motivo_portaria da chamada). */
  motivo: string;
  instrucao_entregas: string | null;
  /**
   * Há responsável de plantão para "morador não atende" agora (revisão final F23)? Sem ele a IA não
   * oferece chamar o responsável no sem resposta (o padrão dos síndicos não cobre esse motivo).
   */
  responsavel_sem_resposta: boolean;
}

export type RespostaUnidade =
  | { encontrada: true; rotulo: string; diga?: string }
  | { encontrada: false; blocos?: string[] }
  | { encontrada: false; orientacao: string; diga?: string };

export { FALA_PELO_NOME, LIMITES_NOME_MORADOR, ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE, ROTULO_PELO_NOME };
// Ciclos 14/12 (item 2): a unidade que não existe voltava `{ encontrada: false }` calado e a IA pedia a mesma
// unidade em loop. 1ª vez na chamada: pedir de novo, devagar; da 2ª em diante: sair pelo nome ou pelo responsável.
export const ORIENTACAO_UNIDADE_NAO_ACHADA = 'Não encontrei essa unidade. Diga só que não encontrou e peça o bloco e o número do apartamento de novo, devagar.';
export const ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA =
  'Não encontrei essa unidade de novo. Não peça a unidade outra vez: pergunte o nome do morador (identificar_unidade com nome_morador) ou ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).';
export const ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA_SEM_NOME =
  'Não encontrei essa unidade de novo. Não peça a unidade outra vez: ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).';
// Ciclos 14/12 (item 13): facial_portaria com pedido feito não troca a unidade — sem orientação a IA dizia "não achei"
// de uma unidade que existe e o visitante repetia.
export const ORIENTACAO_PEDIDO_JA_ENVIADO =
  'O aviso já foi enviado para a unidade identificada antes e ela não pode ser trocada nesta chamada. Diga que o aviso já foi enviado; se a unidade estava errada, peça para a pessoa chamar de novo pelo interfone e dizer a unidade certa.';
const HORA_MS = 60 * 60_000;
const CHAMADA_TTL_MS = 15 * 60_000;
const MORADORES_LIDOS_MAX = 20000;
/** Nomes do condomínio para o detector de língua do serviço de voz (ia/nomes): 10 min por condomínio. */
const NOMES_TTL_MS = 10 * 60_000;
const NOMES_CACHE_MAX = 500;
/**
 * `seguir_sem_documento` (desencontros 12/12): o documento dito não conferiu pela 2ª vez nesta chamada e a
 * resposta já é sem ele (a conferência pelo nome, o aviso sem o documento) — a IA não pede de novo.
 */
export type RespostaEsperado = {
  esperado: 'convite' | 'convite_fora_do_horario' | 'entrega' | 'nao' | 'documento_invalido' | 'sem_unidade';
  seguir_sem_documento?: true;
  /**
   * IA completa o cadastro (14/12): o visitante já tem cadastro na unidade e o que falta (foto, cpf) que o
   * servidor completa quando o morador autorizar. Ausente: não achou, várias, só pela tolerância, bloqueado
   * ou erro. Nunca leva nome, documento, foto, unidade nem id.
   */
  cadastro?: SituacaoDoCadastro;
};
/** Teto da consulta do cadastro no esperados_hoje (14/12): passou, a resposta sai sem `cadastro`. */
const CADASTRO_TETO_MS = 1500;
export type RespostaPedidoIa =
  | { ok: true; estado: 'pendente'; seguir_sem_documento?: true }
  // 14/12 (spec 2026-12-14-ia-convite-pin): o PIN certo do convite — autorizado pelo convite, sem o morador.
  | { ok: true; estado: 'autorizado'; pelo_convite: true; portao_aberto?: false }
  | {
      ok: false;
      motivo: 'sem_unidade' | 'sem_contato' | 'pedido_pendente' | 'limite_pedidos' | 'documento_invalido' | 'ja_autorizado' | 'pin_incorreto' | 'pin_bloqueado' | 'nao_permitido';
    };
/**
 * 14/12 (spec 2026-12-14-ia-convite-pin): PINs errados do convite. Por chamada, o 2º errado bloqueia a conferência
 * naquela chamada; no condomínio, o 6º errado na mesma hora (janela fixa da hora cheia) a desliga por 1 hora e
 * alerta o síndico uma vez. O PIN em si nunca é guardado.
 */
export const PIN_ERRADOS_POR_CHAMADA = 2;
export const PIN_ERRADOS_CONDOMINIO = 6;
export const PIN_JANELA_CONDOMINIO_MS = 3_600_000;
export const MOTIVO_ALERTA_PIN = 'Muitos PINs de convite errados na portaria virtual (possível tentativa de adivinhar um PIN).';
/**
 * Desencontros 12/12 (caçador documento#0 e #6): no 2º documento_invalido da chamada (esperados_hoje e
 * avisar_morador somados), a API segue sem o documento — o mesmo corte do meio-duplex se repete e o
 * avisar_morador não tinha teto (o morador nunca era avisado); o convidado com o nome certo perdia o convite.
 */
export const DOCUMENTO_INVALIDO_TETO = 2;
/** `morador_acompanhando` (14/12): o morador da unidade já assiste pela câmera do app e pode assumir. */
export type RespostaChamar =
  | { ok: true; toque_s: number }
  | { ok: false; motivo: 'sem_unidade' | 'sem_contato' | 'nao_permitido' | 'morador_acompanhando' };

/** Por que a IA chama o responsável de plantão (`pedido_do_visitante` usa a lista de `condominio`). */
export type MotivoChamadaResponsavel = 'emergencia' | 'condominio' | 'sem_resposta' | 'pedido_do_visitante';
const MOTIVOS_CHAMADA_RESPONSAVEL: ReadonlySet<string> = new Set(['emergencia', 'condominio', 'sem_resposta', 'pedido_do_visitante']);
/** Resposta de `ia/responsavel`: nunca nome, papel ou contato de quem foi chamado (R-enum). `ids` (acumulado das rodadas) só serve à voz
 *  (M2: saber quem atendeu); a voz não o repassa ao modelo. */
export type RespostaResponsavel =
  | { ok: true; destino: 'responsavel'; chamando: number; toque_s: number; ids: number[] }
  | { ok: false; motivo: 'motivo_invalido' | 'sem_responsavel' | 'nao_permitido' | 'ja_autorizado' };

export interface PedidoIaEntrada {
  nome?: unknown;
  motivo?: unknown;
  tipo?: unknown;
  /** Documento dito pelo visitante (opcional; a IA confirmou em voz). Só fica no pedido. */
  documento?: unknown;
  /** 14/12 (spec 2026-12-14-ia-convite-pin): o PIN do convite que o convidado disse (6 dígitos). Nunca é gravado. */
  pin_convite?: unknown;
  /**
   * O que o visitante disse que o documento é: `cpf` | `rg` | `outro` (opcional; o serviço de voz
   * antigo não manda). `cpf` com documento que não é CPF válido de 11 dígitos → `documento_invalido`.
   */
  documento_tipo?: unknown;
  empresa?: unknown;
  /**
   * Visita/serviço (LGPD, revisão final I4): o próprio visitante autorizou, por voz, o rosto no
   * reconhecimento facial (`consentimento_rosto`) e disse ter 18 anos ou mais (`maior_idade`).
   * Só o `true` dos dois vale; qualquer outra coisa (inclusive ausente) é "sem foto".
   */
  consentimento_rosto?: unknown;
  maior_idade?: unknown;
  /**
   * C06 (12/12): prova do sim que a voz conferiu na transcrição — `{ versao, rosto, idade }` com as
   * falas do visitante mascaradas. Só vale com o sim ao rosto e à idade; formato errado é ignorado.
   */
  prova_consentimento?: unknown;
}

/** O relatório que o agente manda no fim (`RelatorioIa` do serviço de voz). */
export interface FimIaEntrada {
  resumo?: unknown;
  classificacao?: unknown;
  transcricao?: unknown;
  motivo_fim?: unknown;
  metricas?: unknown;
}

export type { TipoAlertaIa };

/**
 * Quem registra o alerta da portaria virtual (Guarita_Alertas, `alerta:novo`, push e e-mail ao
 * síndico, cotas por tipo) — o InterfoneIaAlertaService. `entregue` só quando chegou a algum
 * destino (na emergência: push aceito ou e-mail enviado a um síndico).
 */
export interface AlertasIa {
  alertar(c: ChamadaCarregada, entrada: { motivo: string; tipo: TipoAlertaIa; soConsole?: boolean }): Promise<ResultadoAlertaIa>;
}

/** Quem responde a dúvida pelos documentos do condomínio — o ChatIaService. Nunca lança. */
export interface PerguntasIa {
  responderPortaria(idCondominio: number, pergunta: string): Promise<string>;
}

/** Quem tira e confere a foto do rosto — o InterfoneFotoService. Nunca lança. */
export interface FotosIa {
  fotoDoRosto(idChamada: number): Promise<RespostaFotoRosto>;
}

/** Motivos de `ia/foto` que a IA pode receber (o resto vira `falhou`). */
const MOTIVOS_FOTO: ReadonlySet<string> = new Set([
  'sem_rosto',
  'mais_de_um',
  'rosto_pequeno',
  'fora_do_centro',
  'de_lado',
  'escuro',
  'borrado',
  'sem_camera',
  'falhou',
]);

/** Resposta de `ia/foto`: a da conferência ou `pedido_em_andamento` (auditoria M2: a foto do pedido não muda). */
export type RespostaFotoIa = RespostaFotoRosto | { ok: false; motivo: 'pedido_em_andamento' };

/** Resposta de `ia/alerta`: a IA só diz que avisou o síndico com `ok: true`. */
export type RespostaAlertaIa = { ok: true } | { ok: false; motivo: 'limite' | 'tipo_invalido' | 'sem_destino' | 'falha' };

/**
 * Achado C16 (12/12): o selo "esperado hoje" não vai mais no texto do motivo (o visitante o imitava ditando
 * "visita, esperado hoje"); fica em Interfone_Pedidos.esperado_hoje e vai ao app, à central e ao push como
 * campo próprio. Do motivo que a IA anota saem as frases que imitam o selo (o app antigo só mostra o texto).
 */
// Revisão 12/12: o selo novo se escreve "convite de hoje" (push e central) e passava intacto, como também
// "esperada pra hoje", "convidado hoje" e "é esperado hoje". Sem \b nas pontas: ele não vê letra acentuada.
// Lente segurança-LGPD (12/12): só as variantes com "hoje" — "convidado para o aniversário" e "tem convite
// para a festa" são o contexto que o morador precisa e ficavam pela metade ("tenho").
// Desencontros 12/12 (verificação motivo-tipo#9): a frase SEM assunto ("tenho um convite para hoje", "fui
// convidado pra hoje") sai inteira, com o verbo e o artigo da frente — antes sobrava "Tenho um" ou "fui"; a
// frase COM assunto ("convite para a festa de hoje") perde só o "hoje" e o assunto fica para o morador.
const SELO_IMITADO = [
  /\(?\s*(?<!\p{L})(?:(?:é|e|está|esta|estou|sou|foi|fui|tá|ta)\s+)?(?:esperad|aguardad)[oa]s?\s+(?:(?:para|pra)\s+|p\/\s*)?hoje(?!\p{L})\s*\)?/giu,
  /(?<!\p{L})(?:(?:tem|tenho|têm|com|recebi|recebeu|ganhei|ganhou)\s+)?(?:(?:o|um|os|uns)\s+)?convit[eo]s?\s+(?:(?:de|para|pra)\s+|p\/\s*)?hoje(?!\p{L})/giu,
  /(?<=(?<!\p{L})convit[eo]s?(?!\p{L})[^,;.()]*?)\s+(?:(?:de|para|pra)\s+|p\/\s*)?hoje(?!\p{L})/giu,
  /(?<!\p{L})(?:(?:fui|foi|sou|é|e|está|esta|estou|tá|ta)\s+)?convidad[oa]s?\s+(?:(?:de|para|pra)\s+)?hoje(?!\p{L})/giu,
  /(?<=(?<!\p{L})convidad[oa]s?\s+(?:para|pra|de|do|da|dos|das|ao|à|no|na)(?!\p{L})[^,;.()]*?)\s+(?:(?:de|para|pra)\s+|p\/\s*)?hoje(?!\p{L})/giu,
];
/** O que sobra no NOME parecido com o selo (o selo verdadeiro do push vem antes do nome). */
const PALAVRA_DO_SELO = /(?<!\p{L})(?:convit[eo]s?|convidad[oa]s?|esperad[oa]s?|aguardad[oa]s?)(?!\p{L})/iu;

/** Sem os parênteses que ficaram sem par depois de tirar o selo ("visita (é esperado hoje" → "visita"). */
function semParentesesSoltos(t: string): string {
  const abertos: number[] = [];
  const tirar = new Set<number>();
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(') abertos.push(i);
    else if (t[i] === ')') {
      if (abertos.length) abertos.pop();
      else tirar.add(i);
    }
  }
  for (const i of abertos) tirar.add(i);
  return tirar.size ? t.split('').filter((_, i) => !tirar.has(i)).join('') : t;
}

/**
 * Lente segurança-LGPD (12/12): o selo verdadeiro do push é "Convite de hoje: " ANTES do nome — o nome ditado
 * "Convite de hoje Maria" virava "Convite De Hoje Maria pede para entrar…". Tira as frases do selo (como no
 * motivo); sobrou palavra do selo ("Maria esperada", "Convite Maria") ou nada → null (a IA recebe nome
 * inválido e pergunta de novo).
 */
export function nomeSemSelo(nome: string): string | null {
  const t = motivoSemSelo(nome);
  return !t || PALAVRA_DO_SELO.test(t) ? null : t;
}

/** O motivo da IA sem as frases que imitam o selo "esperado hoje" (e sem a pontuação que sobra); null se vazio. */
export function motivoSemSelo(motivo: string | null): string | null {
  if (!motivo) return motivo;
  let t = motivo;
  for (const re of SELO_IMITADO) t = t.replace(re, ' ');
  t = semParentesesSoltos(t)
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+([,;.:])/g, '$1')
    .replace(/([,;])(?:\s*[,;])+/g, '$1')
    // "Vim pro churrasco,." e "Visita,." (a frase do selo saiu entre a vírgula e o ponto).
    .replace(/[,;]+(?=[.:])/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;.\-–—]+|[\s,;\-–—]+$/g, '')
    .trim();
  return t || null;
}
export const PORTARIA_VIRTUAL_NOME = 'Portaria virtual';
/** Resposta de `ia/pergunta` sem o serviço de documentos (ou com ele falhando). */
export const SEM_RESPOSTA = 'Não encontrei essa informação nos documentos do condomínio.';
const TEXTO_MAX = 200;
const RESUMO_MAX = 500;
const FALAS_MAX = 200;
const FALA_MAX = 500;
const UNIDADES_LIDAS_MAX = 5000;
const PAPEIS_FALA = ['visitante', 'ia', 'sistema'];
const CLASSIFICACOES = ['normal', 'suspeita', 'urgente'];
const MOTIVOS_FIM = ['ia', 'tempo', 'silencio', 'origem', 'erro', 'morador'];
const MOTIVO_FALHA = 'A portaria virtual falhou durante o atendimento.';
const MOTIVO_SUSPEITA = 'Atendimento classificado como suspeito.';
/**
 * Limites por chamada do plano (o agente do serviço de voz já os aplica; a API confere de novo, na
 * memória desta réplica). Os pedidos têm o limite próprio (3 por chamada, InterfonePedidosService).
 */
// 12/12 (regressão do sintético): unidade 3 → 5 — cabem as 4 consultas pelo nome do morador da chamada
// legítima (LIMITES_NOME_MORADOR.chamada) e mais uma pela unidade dita.
export const LIMITES_POR_CHAMADA = { unidade: 5, esperado: 3, pergunta: 3, alerta: 4, chamar: 2, foto: 4, responsavel: 3 };
export type RotaLimitada = keyof typeof LIMITES_POR_CHAMADA;
/** Conta de uso esquecida depois disto (a chamada mais longa com IA não passa de 10 min). */
const USOS_VALIDADE_MS = 15 * 60_000;
/**
 * Limite suave de emergência (11/12): por condomínio, até tantas CHAMADAS distintas na janela tocam
 * mesmo quem desligou o "receber interfone" (repetir a rodada na mesma chamada não gasta); acima disso
 * a rodada continua, respeitando a preferência. Socorro nunca é bloqueado; só o trote repetido deixa
 * de acordar quem pediu para não ser tocado.
 */
export const LIMITE_EMERGENCIA_SEM_PREFERENCIA = { chamadas: 3, janelaMs: 10 * 60_000 } as const;
/**
 * Achado C03 (12/12): teto por hora, ENTRE chamadas, do plantão fora da emergência (condominio,
 * pedido_do_visitante, sem_resposta) — o trote que desliga e liga de novo tocava o celular do síndico a
 * noite toda. Conta CHAMADAS (cada uma uma vez, só com a rodada gravada). Acima: `sem_responsavel` e um
 * registro só no console por facial e hora. A emergência nunca entra aqui (tem o limite suave acima).
 */
export const LIMITE_PLANTAO_POR_HORA = { facial: 3, condominio: 10 } as const;
/**
 * Lente regressão (12/12): na 4ª chamada legítima da hora (sem_resposta de entregas a moradores ausentes) o
 * visitante ouvia "Não consegui chamar o responsável agora". O teto é lido do env, como as cotas
 * (IA_PLANTAO_TETO_HORA_FACIAL / IA_PLANTAO_TETO_HORA_CONDOMINIO); sem env, LIMITE_PLANTAO_POR_HORA.
 */
const limitePlantaoDoEnv = (): { facial: number; condominio: number } => ({
  facial: limiteCota('IA_PLANTAO_TETO_HORA_FACIAL', LIMITE_PLANTAO_POR_HORA.facial),
  condominio: limiteCota('IA_PLANTAO_TETO_HORA_CONDOMINIO', LIMITE_PLANTAO_POR_HORA.condominio),
});
/**
 * Achado C17 (12/12): o pedido só expira depois de a chamada acabar, então o "expirou" nunca chegava à IA
 * e, depois de 45 s de espera calada, o agente dispensava o visitante por "silêncio" — sem a oferta do
 * plantão do sem_resposta. Passado este prazo com o pedido ainda pendente e a chamada na IA, ela recebe o
 * aviso abaixo (uma vez por pedido) e oferece o próximo passo. O pedido segue pendente: o morador ainda
 * pode autorizar pelo app (janela P4). Abaixo dos 45 s de silêncio do agente.
 */
export const PRAZO_PEDIDO_SEM_RESPOSTA_MS = 35_000;
export const AVISO_PEDIDO_SEM_RESPOSTA = 'O morador ainda não respondeu pelo aplicativo.';
/**
 * O corte do agente (300 s de IA, interfone.service.ts ORFA_APOS_MS) e o mínimo de IA pela frente para o aviso
 * ainda mandar esperar o morador (os 45 s de silêncio do agente com o pedido pendente).
 */
const IA_CORTE_MS = 300_000;
const IA_RESTANTE_PARA_ESPERAR_MS = 45_000;
/**
 * O serviço de voz corta o aviso em 300 caracteres (MAX_AVISO_IA): aviso + orientação cabem nisso.
 * Desencontros 12/12: o sem_resposta com o nome já dito (o executor exige o nome; sem ele a IA gastava uma
 * rodada); sem tempo de IA pela frente, o aviso não manda esperar (o fim da chamada vinha logo depois e o
 * desmentia).
 */
const orientacaoPedidoSemResposta = (comResponsavel: boolean, semTempo = false) =>
  comResponsavel
    ? 'Diga isso e que ele ainda pode responder; ofereça chamar o responsável do condomínio e, se a pessoa aceitar, chame ' +
      'chamar_responsavel com motivo sem_resposta e o nome que ela já disse, sem novo cadastro. Se ela não quiser esperar, despeça-se.'
    : semTempo
      ? 'Diga isso e que ele ainda pode autorizar pelo aplicativo; não diga para esperar, a chamada está acabando.'
      : 'Diga isso e que ele ainda pode responder; ela pode esperar mais um pouco. Se ela não quiser esperar, despeça-se.';
const MOTIVO_VARREDURA_PELO_NOME = 'muitos nomes de morador diferentes não achados neste portão na última hora (possível varredura de quem mora no condomínio)';
const MOTIVO_NOMES_NUMA_CHAMADA = 'muitas consultas pelo nome de morador numa só chamada; a IA passou a pedir o bloco e o apartamento';
const MOTIVO_TETO_PLANTAO = 'muitas chamadas ao responsável de plantão neste portão na última hora; as próximas ficam só no console';


export function foraDaIa(): ConflictException {
  return new ConflictException({ statusCode: 409, motivo: 'fora_da_ia', message: 'A chamada não está com a portaria virtual.' });
}

function invalido(campo: string): BadRequestException {
  return new BadRequestException(`${campo} inválido.`);
}

/** Texto obrigatório de 1 a 200 caracteres (400 fora disso). */
function textoObrigatorio(v: unknown, campo: string): string {
  if (typeof v !== 'string') throw invalido(campo);
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || t.length > TEXTO_MAX) throw invalido(campo);
  return t;
}

/** Interfone_Pedidos.consentimento_prova e Consentimentos_Terceiros.prova (VARCHAR 500). */
export const PROVA_CONSENTIMENTO_MAX = 500;

/**
 * C06 (12/12): a prova do consentimento que a voz manda (`{ versao, rosto, idade }`) como JSON curto
 * para o pedido, com o documento mascarado de novo aqui (a voz já mascara; o servidor não confia).
 * Formato errado → null (o pedido segue sem prova, como o da voz antiga).
 *
 * Lente segurança-LGPD + interação (12/12): (1) a máscara é a da transcrição (limparFala e, como na janela
 * do documento, semDigitos de 3+ dígitos: "o final do CPF é 488 52" e o telefone por extenso saíam crus);
 * (2) o JSON NUNCA passa de PROVA_CONSENTIMENTO_MAX — as falas encurtam até o JSON.stringify caber (aspas e
 * barras escapadas passavam de 500 e o corte de quem grava deixava o JSON ilegível, descartado calado).
 */
export function provaDoConsentimento(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const curto = (x: unknown, max: number) => {
    if (typeof x !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const t = x.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    return semDigitos(limparFala(mascararDocumentosNoTexto(t) ?? ''), DIGITOS_NA_JANELA).slice(0, max).trim() || null;
  };
  const versao = typeof o['versao'] === 'string' && /^[\w.-]{1,20}$/.test(o['versao']) ? o['versao'] : null;
  const rostoDito = curto(o['rosto'], 200);
  const idadeDita = curto(o['idade'], 200);
  if (!versao || !rostoDito || !idadeDita) return null;
  let rosto: string = rostoDito;
  let idade: string = idadeDita;
  // 12/12 (dono): a idade dita, em anos, quando a pessoa disse o número ("tenho 22"). Só 18–120.
  const anos = o['idade_anos'];
  const idadeAnos = typeof anos === 'number' && Number.isInteger(anos) && anos >= 18 && anos <= 120 ? anos : null;
  // Cada caractere tirado encurta o JSON em 1 ou mais: tira a sobra da fala mais longa (no JSON) até caber.
  for (let i = 0; i < 20; i++) {
    const json: string = JSON.stringify(idadeAnos != null ? { versao, rosto, idade, idade_anos: idadeAnos } : { versao, rosto, idade });
    if (json.length <= PROVA_CONSENTIMENTO_MAX) return json;
    const sobra: number = json.length - PROVA_CONSENTIMENTO_MAX;
    if (JSON.stringify(rosto).length >= JSON.stringify(idade).length) rosto = rosto.slice(0, Math.max(1, rosto.length - sobra)).trimEnd() || rosto.slice(0, 1);
    else idade = idade.slice(0, Math.max(1, idade.length - sobra)).trimEnd() || idade.slice(0, 1);
  }
  return null;
}

/** Texto opcional numa linha, cortado em 200; null se vazio ou não for texto. */
function textoOpcional(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  return v.replace(/\s+/g, ' ').trim().slice(0, TEXTO_MAX) || null;
}

/** Um número dito (por extenso ou em algarismos), como a IA escreve o que ouviu. */
const NUMERO_FALADO =
  String.raw`(?:zero|uma|um|duas|dois|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove|dezesseis|dezessete|dezoito|dezenove|dez|onze|doze|treze|quatorze|catorze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil|\d+)`;
/** Entre dois números ditos: espaço/pontuação e, às vezes, "e", "ponto", "traço", "hífen", "barra". */
const ENTRE_NUMEROS = String.raw`(?:[\s,.\-\/()]+(?:(?:e|ponto|tra[çc]o|h[ií]fen|barra)\s+)?)`;
const SEQUENCIA_FALADA = `${NUMERO_FALADO}(?:${ENTRE_NUMEROS}${NUMERO_FALADO})*`;
/** Depois de CPF/RG/documento/telefone, qualquer número dito (até um só) sai. */
const DEPOIS_DE_DOCUMENTO = new RegExp(
  String.raw`(\b(?:cpf|rg|cnh|documento|identidade|telefone|celular|whatsapp|zap)\b(?:\s*(?:n[º°o]\.?|n[uú]mero|é|:|-))*\s*)\b` +
    SEQUENCIA_FALADA +
    String.raw`\b`,
  'gi',
);
/** Sem palavra-chave: 4 ou mais números ditos em seguida (CPF ou telefone por extenso). */
const SEQUENCIA_LONGA = new RegExp(String.raw`\b` + NUMERO_FALADO + `(?:${ENTRE_NUMEROS}${NUMERO_FALADO}){3,}` + String.raw`\b`, 'gi');

/**
 * Resumo da IA para o histórico: até 500 caracteres e sem telefone nem documento — sequência de 8 ou
 * mais dígitos (com ou sem separadores), números ditos por extenso depois de CPF/RG/documento/telefone
 * e qualquer sequência de 4 ou mais números ditos viram "[removido]". Unidade, bloco e horário ficam.
 * Null se vazio ou não for texto.
 */
export function limparResumo(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v
    .replace(/[+(]*\d(?:[\s().\-\/]*\d){7,}/g, '[removido]')
    .replace(DEPOIS_DE_DOCUMENTO, '$1[removido]')
    .replace(SEQUENCIA_LONGA, '[removido]')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, RESUMO_MAX) : null;
}

/** A partir de quantos dígitos (ditos ou escritos) uma sequência na transcrição é documento ou telefone. */
const DIGITOS_SENSIVEIS_FALA = 9;
const ALGARISMOS_FALA = /[+(]*\d(?:[\s().\-\/]*\d)+/g;
const SEQUENCIA_FALA = new RegExp(String.raw`\b` + SEQUENCIA_FALADA + String.raw`\b`, 'gi');

/** Quantos dígitos a sequência dita tem, mais ou menos: algarismos um a um; cada palavra, um. */
function pesoDaSequencia(seq: string): number {
  let peso = 0;
  for (const t of seq.toLowerCase().split(/[\s,.\-\/()]+/)) {
    if (!t || /^(e|ponto|tra[çc]o|h[ií]fen|barra)$/.test(t)) continue;
    peso += /^\d+$/.test(t) ? t.length : 1;
  }
  return peso;
}

/**
 * Uma fala da transcrição sem CPF, RG ou telefone (leva 2, F2; o voz mascara igual antes de mandar):
 * sequência de 9 ou mais dígitos, em algarismos (com pontuação) ou ditos por extenso ("quatro cinco
 * três…", "quatrocentos e cinquenta e três, …"), vira "[removido]". Unidade, bloco e horário ficam.
 */
export function limparFala(texto: string): string {
  return texto
    .replace(ALGARISMOS_FALA, (m) => (m.replace(/\D/g, '').length >= DIGITOS_SENSIVEIS_FALA ? '[removido]' : m))
    .replace(SEQUENCIA_FALA, (m) => (pesoDaSequencia(m) >= DIGITOS_SENSIVEIS_FALA ? '[removido]' : m));
}

/** Na janela do documento (M2), a partir de quantos dígitos a sequência sai. */
const DIGITOS_NA_JANELA = 3;
/**
 * A fala (da IA ou do visitante) pede, repete ou anuncia o documento — ou o telefone (lente segurança-LGPD,
 * 12/12, espelho do voz: o telefone ditado em pausas com uma fala curta da IA no meio ficava inteiro).
 */
const PEDE_DOCUMENTO = /\b(cpf|rg|cnh|documento|identidade|telefone|celular|whatsapp|zap)\b/i;
/**
 * 14/12 (spec 2026-12-14-ia-convite-pin; revisão final I6/minor 14; espelho do PEDE_PIN do voz): a PERGUNTA do PIN do
 * convite (ou "código"/"senha" dito) abre a janela no modo PIN — toda cifra do visitante sai. A dica "use o QR Code ou
 * o PIN no leitor" (sem pergunta) não abre.
 */
const PEDE_PIN = /\bpin\b[^.!]*\?|seis n[uú]meros|\bc[oó]digo\b|\bsenha\b/i;
/**
 * Palavras de uma fala da IA que só convida a falar ("Pode dizer, por favor.", "Estou ouvindo.",
 * "Sim, pode continuar."): a fala feita só delas não fecha a janela (chamada 34, 11/12).
 */
const PALAVRAS_CONVITE = new Set(
  ('pode podes dizer diga falar fale continuar continue prossiga seguir siga ditar repetir repita sim claro ok certo ' +
    'tudo bem pois não por favor estou ouvindo escutando te escuto à vontade vá em frente então com calma devagar ' +
    'pausadamente mais uma vez o os seu número números aham uhum isso perfeito ótimo').split(' '),
);
/** Falas seguidas da IA sem número (nem do documento) que fecham a janela sem a confirmação. */
const FALAS_PARA_FECHAR = 4;
/** Entre duas falas emendadas: separador de fala (a SEQUENCIA_FALA atravessa). */
const EMENDA = ', ';

/** Sequências de `min` ou mais dígitos (algarismos ou por extenso) viram "[removido]". */
function semDigitos(texto: string, min: number): string {
  return texto
    .replace(ALGARISMOS_FALA, (m) => (m.replace(/\D/g, '').length >= min ? '[removido]' : m))
    .replace(SEQUENCIA_FALA, (m) => (pesoDaSequencia(m) >= min ? '[removido]' : m));
}

/** A fala tem uma sequência de `min` ou mais dígitos? */
const temDigitos = (texto: string, min: number): boolean => semDigitos(texto, min) !== texto;

/** A fala da IA só convida a falar (todas as palavras são de PALAVRAS_CONVITE)? */
function soConvite(texto: string): boolean {
  const p = texto.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  return p.length > 0 && p.every((x) => PALAVRAS_CONVITE.has(x));
}

/**
 * Falas SEGUIDAS do visitante (sem fala da IA no meio; [sistema] não separa) lidas como uma só, como
 * se o ASR não tivesse cortado nas pausas: a sequência de 9 ou mais dígitos que atravessa a emenda
 * sai de cada fala em que tem um pedaço. Devolve os textos (brutos) com esses pedaços cortados.
 */
function cortarEmendas(falas: { papel: string; texto: string }[]): string[] {
  const textos = falas.map((f) => f.texto);
  let trecho: number[] = [];
  const cortar = () => {
    if (trecho.length > 1) {
      const inicio: number[] = [];
      let pos = 0;
      for (const i of trecho) {
        inicio.push(pos);
        pos += textos[i].length + EMENDA.length;
      }
      const cortes: [number, number][][] = trecho.map(() => []);
      for (const m of trecho.map((i) => textos[i]).join(EMENDA).matchAll(SEQUENCIA_FALA)) {
        if (pesoDaSequencia(m[0]) < DIGITOS_SENSIVEIS_FALA) continue;
        trecho.forEach((i, k) => {
          const de = Math.max(m.index ?? 0, inicio[k]);
          const ate = Math.min((m.index ?? 0) + m[0].length, inicio[k] + textos[i].length);
          if (de < ate) cortes[k].push([de - inicio[k], ate - inicio[k]]);
        });
      }
      trecho.forEach((i, k) => {
        for (const [de, ate] of cortes[k].reverse()) textos[i] = `${textos[i].slice(0, de)}[removido]${textos[i].slice(ate)}`;
      });
    }
    trecho = [];
  };
  falas.forEach((f, i) => {
    if (f.papel === 'visitante') trecho.push(i);
    else if (f.papel !== 'sistema') cortar();
  });
  cortar();
  return textos;
}

/**
 * Falas válidas da transcrição (papel conhecido, texto mascarado), no máximo 200 de até 500 caracteres.
 * Sem documento nem telefone (revisão final M2; vazamento de 11/12; o voz mascara igual, em
 * mascararTranscricao). Além do limparFala de cada fala (9+ dígitos):
 *
 * 1. Janela do documento: a fala da IA ou do visitante com cpf/rg/cnh/documento/identidade (12/12: ou
 *    telefone/celular/whatsapp/zap) abre a
 *    janela; dentro dela, toda sequência de 3 ou mais dígitos sai das falas do visitante e da IA (o CPF
 *    ditado em pedaços, uma fala por pausa do ASR, e a confirmação em grupos). A janela só fecha numa
 *    fala da IA sem a palavra do documento, sem número e que não seja só convite a falar ("Pode
 *    dizer", "Estou ouvindo", "Sim, pode continuar") — e, ainda assim, só quando a IA já repetiu o
 *    número dentro da janela (a confirmação: o documento foi dado e conferido) ou quando é a
 *    FALAS_PARA_FECHAR-ésima fala assim desde o último número dito (o visitante recusou ou não tem).
 *    O convite nunca fecha: na chamada 34 o "Pode dizer, por favor." fechava a janela antes do CPF.
 * 2. Soma entre falas (cortarEmendas): falas SEGUIDAS do visitante (sem fala da IA no meio; [sistema]
 *    não separa) são lidas emendadas; a sequência que soma 9 ou mais dígitos atravessando a emenda sai
 *    de todas as falas em que tem pedaço, com ou sem janela (o "quatro cinco" da chamada 230, o "cinco
 *    dois" final da chamada 34, o telefone ditado em pausas). Unidade, bloco, idade e horário (poucos
 *    dígitos, em sequências separadas por palavras) ficam.
 *
 * [sistema] não abre nem fecha a janela.
 */
function limparTranscricao(v: unknown): { papel: string; texto: string; t_s: number }[] {
  if (!Array.isArray(v)) return [];
  const validas: { papel: string; texto: string; t_s: number }[] = [];
  for (const f of v) {
    if (validas.length >= FALAS_MAX) break;
    if (!f || typeof f !== 'object' || !PAPEIS_FALA.includes((f as any).papel) || typeof (f as any).texto !== 'string') continue;
    const t = Number((f as any).t_s);
    validas.push({ papel: (f as any).papel, texto: (f as any).texto, t_s: Number.isFinite(t) && t >= 0 ? Math.round(t * 10) / 10 : 0 });
  }
  const cortados = cortarEmendas(validas);
  let janela = false;
  let modoPin = false;
  let repetiu = false;
  let semNumero = 0;
  return validas.map(({ papel, texto: bruto, t_s }, i) => {
    if (papel === 'ia' || papel === 'visitante') {
      const pedePin = PEDE_PIN.test(bruto);
      if (pedePin || PEDE_DOCUMENTO.test(bruto)) {
        if (!janela) {
          repetiu = false;
          modoPin = false;
        }
        if (pedePin) modoPin = true;
        janela = true;
        semNumero = 0;
        if (papel === 'ia' && temDigitos(bruto, DIGITOS_NA_JANELA)) repetiu = true;
      } else if (janela && papel === 'visitante') {
        // O visitante disse número: pode estar ditando; a contagem para fechar recomeça.
        if (temDigitos(bruto, 1)) semNumero = 0;
      } else if (janela) {
        if (temDigitos(bruto, DIGITOS_NA_JANELA)) {
          // A IA repetiu o número (a confirmação).
          repetiu = true;
          semNumero = 0;
        } else if (!soConvite(bruto)) {
          semNumero += 1;
          if (repetiu || semNumero >= FALAS_PARA_FECHAR) janela = false;
        }
      }
    }
    const limpo = limparFala(cortados[i]);
    // Modo PIN: do visitante, qualquer cifra (o PIN ditado aos pedaços).
    const texto = janela && papel !== 'sistema' ? semDigitos(limpo, modoPin && papel === 'visitante' ? 1 : DIGITOS_NA_JANELA) : limpo;
    return { papel, texto: texto.slice(0, FALA_MAX), t_s };
  });
}

const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Só os campos conhecidos das métricas do agente (modelo, duração, latências, uso, custo, ferramentas). */
function limparMetricas(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const m = v as Record<string, any>;
  const out: Record<string, unknown> = {};
  if (typeof m['modelo'] === 'string') out['modelo'] = m['modelo'].slice(0, 80);
  for (const k of ['duracao_s', 'turnos', 'custo_usd']) if (numero(m[k]) !== null) out[k] = m[k];
  // eco: telemetria do meio-duplex do voz (caudas, cortes, cortado_ms...), análise de 10/12.
  for (const k of ['latencia_ms', 'latencia_modelo_ms', 'uso', 'ferramentas', 'eco']) {
    const sub = m[k];
    if (!sub || typeof sub !== 'object' || Array.isArray(sub)) continue;
    const limpo: Record<string, number> = {};
    for (const [chave, valor] of Object.entries(sub).slice(0, 20)) {
      if (/^[a-z0-9_]{1,40}$/i.test(chave) && numero(valor) !== null) limpo[chave] = valor as number;
    }
    out[k] = limpo;
  }
  return Object.keys(out).length ? out : null;
}

export { nomesBatem };

/**
 * O visitante é um dos convites de hoje? Pelo nome (nomesBatem) ou pelo documento dito — válido
 * (documentoDoPedido: CPF/CNPJ com dígito certo ou outro documento) — igual ao do convite, com o
 * mesmo primeiro nome (o sobrenome a IA ouve errado; o documento sozinho não basta).
 *
 * Análise de 10/12 (o começo do nome some: "nícius vilela", "mica vilela" por Érica): nenhum convite
 * batendo assim, a busca tolerante SÓ NO NOME (nome-tolerante.ts, uso 'convite'), e só quando dá um
 * único nome na lista (dois convidados casando → nenhum). O convite não abre o portão: a IA orienta
 * QR Code/PIN e segue para o aviso. O selo "(esperado hoje)" (temConviteHoje) continua exigindo o documento.
 */
function convitesQueBatem(lista: EsperadoParaConferir[], nome: string, documento: string | null, documentoTipo?: unknown): EsperadoParaConferir[] {
  const doc = documentoQueIdentifica(documento, documentoTipo);
  const convites = lista.filter((e) => e.tipo === 'convite');
  // Revisão 12/12: o nome dito chega sem o tratamento (semTratamento); o convite cadastrado como "Dona Cida" ou
  // "Seu Zé" (comum para diarista e prestador) é comparado também sem ele (só amplia).
  const estritos = convites.filter((e) => {
    const nomes = [e.nome, semTratamento(e.nome)];
    return nomes.some((n) => nomesBatem(n, nome)) || (!!doc && e.documento === doc && nomes.some((n) => primeirosNomesBatem(n, nome)));
  });
  return estritos.length ? estritos : unicoPeloNomeFalado(convites.map((e) => ({ ...e, nome: semTratamento(e.nome) })), nome, 'convite').itens;
}

/**
 * Ferramentas da portaria virtual: o que o agente de IA do serviço de voz pode pedir à API sobre a
 * chamada que ele atende (rotas `interno/interfone/chamadas/:id/ia/*`).
 *
 * Regras de todas as rotas (Review Focus 1 e 2 do plano):
 * - só a chamada do facial em `ia`, de condomínio em que a IA atende (lista + central + chave do
 *   CRM); senão 409 `fora_da_ia` — menos o `fim`, que só exige que ela tenha passado pela IA;
 * - nenhuma abre o portão: a IA só cria o pedido, e o portão abre pelo Autorizar do morador
 *   (InterfonePedidosService → abrirPorPedido) ou pelo convite/PIN no leitor;
 * - nenhuma resposta leva nome, telefone, e-mail ou documento de morador: só estrutura do prédio
 *   (rótulos de unidade e bloco), estados e a mensagem que o morador escreveu para o visitante.
 */
@Injectable()
export class InterfoneIaService {
  private readonly logger = new Logger(InterfoneIaService.name);
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Alertas ao síndico. Sem ele, o alerta só vai para o log. Público para os testes. */
  alertas: AlertasIa | null;
  /** Dúvidas pelos documentos. Sem ele, a frase padrão. Público para os testes. */
  perguntas: PerguntasIa | null;
  /** Foto do rosto conferida (tirar_foto). Sem ele, `sem_camera`. Público para os testes. */
  fotos: FotosIa | null;
  /** Responsáveis de plantão (chamar_responsavel). Sem ele, `sem_responsavel`. Público para os testes. */
  responsaveis: Pick<ResponsaveisService, 'daHora'> | null;
  /** Público para os testes. */
  limites: Record<RotaLimitada, number> = { ...LIMITES_POR_CHAMADA };
  /**
   * Usos por chamada e a marca `pelo_nome` (a unidade desta chamada foi achada pelo nome do morador,
   * revisão C1): entre as instâncias, no EstadoCompartilhado, com o prazo da chamada (USOS_VALIDADE_MS).
   */
  private _estadoComp?: EstadoCompartilhado;
  private get estadoComp(): EstadoCompartilhado {
    return (this._estadoComp ??= new EstadoCompartilhado(this.prisma as any));
  }
  /** Teto de vínculos (e cadastros de morador) lidos no caminho pelo nome; bateu → neutra (revisão M1). Público para os testes. */
  moradoresLidosMax = MORADORES_LIDOS_MAX;
  /** Tokens de nome por condomínio (rota ia/nomes), com o prazo. */
  private readonly cacheNomes = new Map<number, { ate: number; nomes: string[] }>();
  /** Tetos das consultas pelo nome do morador (R-enum). Público para os testes. */
  limitesNomeMorador: { chamada: number; facial: number; condominio: number } = { ...LIMITES_NOME_MORADOR };
  /** Toques e avisos sem resposta da IA por unidade em 5 min, entre chamadas (C26). Público para os testes. */
  limitePorUnidade5min = LIMITE_POR_UNIDADE_5MIN;
  /** Prazo do pedido sem resposta (C17): agenda fora da fila de segundo plano. Público para os testes. */
  agendar: (fn: () => unknown, ms: number) => void = (fn, ms) => {
    const t = setTimeout(() => void Promise.resolve().then(fn).catch(() => undefined), ms);
    t.unref?.();
  };
  /** Teto por hora do plantão fora da emergência (C03). Público para os testes. */
  limitePlantaoPorHora: { facial: number; condominio: number } = limitePlantaoDoEnv();
  /** O que falta no cadastro do visitante (14/12). Sem ele, o esperados_hoje sai sem `cadastro`. Público para os testes. */
  cadastros: Pick<InterfoneCadastroService, 'situacaoDoCadastro'> | null;
  /** Teto da consulta do cadastro (14/12). Público para os testes. */
  cadastroTetoMs = CADASTRO_TETO_MS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly nucleo: InterfoneService,
    private readonly pedidos: InterfonePedidosService,
    private readonly push: InterfonePushService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() alertas?: InterfoneIaAlertaService,
    @Optional() chatIa?: ChatIaService,
    @Optional() fotos?: InterfoneFotoService,
    @Optional() responsaveis?: ResponsaveisService,
    @Optional() cadastros?: InterfoneCadastroService,
  ) {
    this.cadastros = cadastros ?? null;
    this.alertas = alertas ?? null;
    this.perguntas = chatIa ?? null;
    this.fotos = fotos ?? null;
    this.responsaveis = responsaveis ?? null;
  }

  /** A chamada em `ia` de condomínio liberado; senão 404 / 409 `fora_da_ia`. */
  private async naIa(id: number): Promise<ChamadaCarregada> {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    if (c.estado !== 'ia' || (c.tipo !== 'facial_unidade' && c.tipo !== 'facial_portaria') || !iaAtende(c)) throw foraDaIa();
    return c;
  }

  /** Conta um uso da rota nesta chamada; passou do limite → 429 `limite`. */
  private async contar(id: number, rota: RotaLimitada): Promise<void> {
    // Atômico entre as instâncias; banco com erro → lança (a ferramenta falha, nunca passa do limite).
    if (!(await this.estadoComp.incrementarSeAbaixo(`interfone:ia:uso:${id}:${rota}`, this.limites[rota], USOS_VALIDADE_MS))) {
      throw new HttpException({ statusCode: 429, motivo: 'limite', message: 'Limite desta ferramenta na chamada.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // ─────────────────────────────────────────── contexto

  async contexto(id: number): Promise<ContextoIa> {
    const c = await this.naIa(id);
    const cond = await this.prisma.condominios.findUnique({ where: { id: c.id_condominio }, select: { instrucao_entregas: true } });
    const portaria = c.tipo === 'facial_portaria';
    return {
      condominio: c.condominio?.nome ?? '',
      portao: c.facial?.nome ?? null,
      tipo: portaria ? 'facial_portaria' : 'facial_unidade',
      unidade: portaria ? null : unidadeDaChamada(c) || null,
      motivo: c.motivo_portaria ?? (portaria ? 'portaria' : 'nao_atendeu'),
      instrucao_entregas: cond?.instrucao_entregas?.trim() || null,
      responsavel_sem_resposta: await this.temResponsavelSemResposta(c.id_condominio),
    };
  }

  /** Só o booleano (nunca quem): falha na leitura → false (a IA não promete o que pode falhar). */
  private async temResponsavelSemResposta(idCondominio: number): Promise<boolean> {
    if (!this.responsaveis) return false;
    try {
      return (await this.responsaveis.daHora(idCondominio, 'sem_resposta', new Date(this.agora()))).length > 0;
    } catch (e) {
      this.logger.warn(`[ia] responsáveis de "sem resposta" indisponíveis (condomínio ${idCondominio}): ${(e as Error)?.message ?? e}`);
      return false;
    }
  }

  // ─────────────────────────────────────────── nomes do condomínio

  /**
   * Tokens de nome do condomínio (moradores, pessoas cadastradas, visitantes e prestadores) para o
   * detector de língua do serviço de voz: nome não conta como evidência de outra língua. Só palavras
   * soltas, sem vínculo com pessoa ou unidade (tokensDeNomes); o serviço de voz nunca as passa à IA.
   * Cache por condomínio (NOMES_TTL_MS) nesta instância: uma leitura por condomínio, não por chamada.
   */
  async nomes(id: number): Promise<{ nomes: string[] }> {
    const c = await this.naIa(id);
    const agora = this.agora();
    const guardado = this.cacheNomes.get(c.id_condominio);
    if (guardado && guardado.ate > agora) return { nomes: guardado.nomes };
    const onde = { where: { id_condominio: c.id_condominio }, select: { nome: true }, take: this.moradoresLidosMax };
    const listas = await Promise.all([
      this.prisma.moradores.findMany(onde),
      this.prisma.pessoas.findMany(onde),
      this.prisma.visitantes.findMany(onde),
      this.prisma.prestadores_servico.findMany(onde),
    ]);
    const nomes = tokensDeNomes(listas.flat().map((p) => p.nome));
    this.cacheNomes.delete(c.id_condominio);
    this.cacheNomes.set(c.id_condominio, { ate: agora + NOMES_TTL_MS, nomes });
    // Teto de condomínios em memória: sai o mais antigo (o Map guarda a ordem de inserção).
    while (this.cacheNomes.size > NOMES_CACHE_MAX) this.cacheNomes.delete(this.cacheNomes.keys().next().value as number);
    return { nomes };
  }

  // ─────────────────────────────────────────── identificar_unidade

  /**
   * Procura a unidade dita entre as do condomínio que o facial chama. Ambíguo → os blocos (estrutura
   * do prédio). `facial_portaria`: grava a unidade na chamada (trocar só enquanto não houver pedido).
   * `facial_unidade`: a unidade é a discada — outra → `encontrada: false`. Nunca diz se há morador.
   *
   * `nomeMorador` (bancada 29/11, quem não sabe a unidade): sem texto, ou com um texto que não acha
   * a unidade, procura os moradores dessas unidades pelo nome (acharUnidadeDoMorador). Uma unidade só
   * → `encontrada: true` com o ROTULO_PELO_NOME (a unidade real fica na chamada, para o aviso e o
   * chamar); senão → ORIENTACAO_PEDIR_UNIDADE, a mesma para "ninguém" e "mais de um".
   */
  async unidade(id: number, texto: unknown, nomeMorador?: unknown): Promise<RespostaUnidade> {
    const temNome = nomeMorador !== undefined && nomeMorador !== null;
    const t = (texto !== undefined && texto !== null) || !temNome ? textoObrigatorio(texto, 'texto') : null;
    // Desencontros 12/12: "Dona Maria Aparecida" é a Maria Aparecida — o tratamento não entra na busca nem no
    // teto de nomes não achados (o mesmo nome com e sem "Dona" conta uma vez).
    const nome = temNome ? semTratamento(textoObrigatorio(nomeMorador, 'nome_morador')) : null;
    const c = await this.naIa(id);
    await this.contar(c.id, 'unidade');
    // Revisão C1: depois de a unidade vir pelo nome, toda consulta devolve a mesma resposta (nem o
    // texto pode comparar com a unidade escondida).
    const peloNome = { encontrada: true as const, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME };
    const achadaPeloNome = !!(await this.estadoComp.obter(`interfone:ia:pelo_nome:${c.id}`));
    // Integração dos desencontros (12/12, unidade#6): a unidade achada pelo nome travava a chamada ("é o Roberto"
    // dito pelo visitante, homônimo). Antes do pedido, a unidade que a pessoa diz depois troca a do nome — sempre
    // que ela existe, igual ou não à escondida (a resposta não compara as duas); com pedido, nada muda.
    if (achadaPeloNome && (!t || (await this.prisma.interfone_Pedidos.count({ where: { id_chamada: c.id } })) > 0)) return peloNome;
    const facial = c.id_facial
      ? await this.prisma.facial_Devices.findFirst({ where: { id: c.id_facial }, select: { interfone_blocos: true } })
      : null;
    const todos = await this.prisma.apartamentos.findMany({
      where: { id_condominio: c.id_condominio },
      select: { id: true, apto: true, bloco: true },
      orderBy: { id: 'asc' },
      take: UNIDADES_LIDAS_MAX,
    });
    const aptos = todos.filter((a) => facialAtendeBloco(facial?.interfone_blocos ?? null, a.bloco));
    if (t) {
      // Desencontros 12/12 (unidade#2): a resposta à escolha do bloco ("B", "o bê", "do A") vem sem o número —
      // junta o da consulta anterior desta chamada. O bloco dito é comparado com os do condomínio inteiro.
      const texto = comNumeroAnterior(t, await this.numeroAnterior(c.id), aptos);
      const r = acharUnidade(texto, aptos, { blocosDoCondominio: todos.map((a) => a.bloco) });
      await this.guardarNumero(c.id, numeroDaUnidade(texto, aptos));
      if (r.tipo === 'achou') {
        const a = r.apto;
        if (await this.fixarUnidade(c, a.id)) {
          if (achadaPeloNome) await this.estadoComp.definir(`interfone:ia:pelo_nome:${c.id}`, false, USOS_VALIDADE_MS);
          return { encontrada: true, rotulo: rotuloAptoBloco(a.apto, a.bloco) };
        }
        // Desencontros 12/12 (unidade#12): "digitei errado, é o 107" na chamada discada — a outra unidade existe,
        // mas a chamada é da discada: a IA orienta chamar de novo (antes dizia que não achou).
        if (c.tipo === 'facial_unidade') return { encontrada: false, orientacao: ORIENTACAO_OUTRA_UNIDADE };
        // Ciclos 14/12 (item 13): facial_portaria só recusa a troca quando já há pedido — a IA diz que o aviso já saiu.
        return c.tipo === 'facial_portaria' ? { encontrada: false, orientacao: ORIENTACAO_PEDIDO_JA_ENVIADO } : { encontrada: false };
      }
      if (achadaPeloNome) return peloNome; // a unidade dita não achou: fica a do nome
      if (!nome) {
        if (r.tipo === 'ambiguo') return { encontrada: false, blocos: r.blocos };
        if (r.tipo === 'outro_portao') return { encontrada: false, orientacao: ORIENTACAO_OUTRO_PORTAO };
        // Ciclos 14/12 (item 2): só sem nome_morador — com ele, a resposta neutra abaixo segue igual (R-enum).
        return { encontrada: false, orientacao: await this.orientacaoUnidadeNaoAchada(c) };
      }
    }
    // R-enum: com o nome, a mesma fala (`diga`) em toda resposta, achando ou não.
    const neutra = { encontrada: false as const, orientacao: ORIENTACAO_PEDIR_UNIDADE, ...(nome ? { diga: FALA_PELO_NOME } : {}) };
    // Revisão C1: o nome só é consultado quando a chamada não tem unidade (facial_portaria sem unidade
    // e sem pedido). Com unidade conhecida pelo visitante, a resposta confirmaria quem mora nela.
    if (c.tipo !== 'facial_portaria' || c.id_apartamento != null) return neutra;
    if ((await this.prisma.interfone_Pedidos.count({ where: { id_chamada: c.id } })) > 0) return neutra;
    if (!(await this.dentroDosLimitesDoNome(c))) return neutra;
    const moradores = await this.moradoresDasUnidades(c.id_condominio, todos.map((a) => a.id));
    if (!moradores) return neutra;
    // Análise de 10/12: ninguém pela regra estrita → a busca tolerante (homófono, início cortado),
    // com a mesma resposta e sem consulta a mais (R-enum).
    const achado = acharUnidadeDoMorador(nome ?? '', moradores, new Set(aptos.map((a) => a.id)), { tolerante: true });
    if (achado.tipo !== 'unica') await this.registrarNomeNaoAchado(c, nome ?? '');
    if (achado.tipo !== 'unica' || !(await this.fixarUnidade(c, achado.idApartamento))) {
      // Bancada 01/12: ainda resta consulta pelo nome → nome completo antes de bloco e apartamento.
      // A mesma resposta para "ninguém" e "vários" (R-enum). Desencontros 12/12: o nome já veio completo
      // (decidido só pelo que foi dito) → bloco e apartamento, sem pedir de novo o que a pessoa acabou de dizer.
      if (nomeDoMoradorCompleto(nome ?? '')) return neutra;
      return (await this.restaConsultaPeloNome(c)) ? { ...neutra, orientacao: ORIENTACAO_PEDIR_NOME_COMPLETO } : neutra;
    }
    await this.estadoComp.definir(`interfone:ia:pelo_nome:${c.id}`, true, USOS_VALIDADE_MS);
    // Só a regra no log (nunca o nome nem a unidade): quanto a busca tolerante acha em produção.
    if (achado.tolerante) this.logger.log(`[ia] chamada ${c.id}: unidade pelo nome tolerante (${achado.tolerante}).`);
    return { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME };
  }

  /**
   * Ciclos 14/12 (item 2): conta a unidade não achada na chamada. 1ª → pedir de novo; da 2ª em diante → sair pelo
   * nome do morador (só facial_portaria sem unidade, onde a consulta pelo nome vale) ou pelo responsável.
   * Estado com erro → trata como a 1ª (a IA pede de novo, como antes).
   */
  private async orientacaoUnidadeNaoAchada(c: ChamadaCarregada): Promise<string> {
    let vezes = 1;
    try {
      vezes = await this.estadoComp.somar(`interfone:ia:unidade_nao_achada:${c.id}`, 1, USOS_VALIDADE_MS);
    } catch (e) {
      this.logger.warn(`[ia] chamada ${c.id}: conta da unidade não achada indisponível (${(e as Error)?.message ?? e}).`);
    }
    if (vezes < 2) return ORIENTACAO_UNIDADE_NAO_ACHADA;
    return c.tipo === 'facial_portaria' && c.id_apartamento == null ? ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA : ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA_SEM_NOME;
  }

  /** Desencontros 12/12: o número da última consulta da unidade que existe no condomínio (null sem ele ou com o estado fora). */
  private async numeroAnterior(idChamada: number): Promise<string | null> {
    try {
      const e = await this.estadoComp.obter<string>(`interfone:ia:unidade_numero:${idChamada}`);
      return typeof e?.valor === 'string' && e.valor ? e.valor : null;
    } catch {
      return null;
    }
  }

  /** Guarda o número dito (só estrutura do prédio) para a escolha do bloco que vier sem ele. Nunca lança. */
  private async guardarNumero(idChamada: number, numero: string | null): Promise<void> {
    if (!numero) return;
    try {
      await this.estadoComp.definir(`interfone:ia:unidade_numero:${idChamada}`, numero, USOS_VALIDADE_MS);
    } catch (e) {
      this.logger.warn(`[ia] chamada ${idChamada}: número da unidade não guardado (${(e as Error)?.message ?? e}).`);
    }
  }

  /**
   * A IA ainda deve pedir o nome completo (e não o bloco e o apartamento)? Só nas primeiras
   * CONSULTAS_COM_PEDIDO_DE_NOME (bancada 01/12) — 12/12: o teto da chamada subiu para 4 para não barrar
   * o nome certo dito depois de um ambíguo e de um mal ouvido, mas a orientação não muda (pedir o nome
   * uma terceira vez cansa quem está no portão). Estado indisponível: não (pede a unidade).
   */
  private async restaConsultaPeloNome(c: ChamadaCarregada): Promise<boolean> {
    try {
      const usado = Number((await this.estadoComp.obter<number>(`ia:nome-morador:chamada:${c.id}`))?.valor) || 0;
      return usado < Math.min(CONSULTAS_COM_PEDIDO_DE_NOME, this.limitesNomeMorador.chamada);
    } catch {
      return false;
    }
  }

  /**
   * R-enum: mais uma consulta pelo nome cabe nos tetos? Estado indisponível: não (falha fechado — a IA
   * pede o bloco e o apartamento).
   *
   * 12/12 (regressão do sintético: "vinícius" ambíguo, o ASR devolve "e seus gônis vieira" e a 3ª
   * consulta, com o nome CERTO, voltava encontrada:false pelo teto da própria chamada): a chamada tem
   * LIMITES_NOME_MORADOR.chamada (4) consultas; o teto do facial e do condomínio, na hora corrente, não
   * conta mais toda consulta — conta NOMES DIFERENTES não achados (registrarNomeNaoAchado), o desenho da
   * varredura de quem mora no prédio. Barrou (qualquer teto): a resposta neutra de sempre e o registro só
   * no console ao síndico — nunca um "não encontrado" calado para quem pode morar ali.
   */
  private async dentroDosLimitesDoNome(c: ChamadaCarregada): Promise<boolean> {
    const lim = this.limitesNomeMorador;
    const hora = Math.floor(this.agora() / HORA_MS);
    try {
      if (!(await this.estadoComp.incrementarSeAbaixo(`ia:nome-morador:chamada:${c.id}`, lim.chamada, CHAMADA_TTL_MS))) {
        this.logger.warn(`[ia] chamada ${c.id}: teto de consultas pelo nome do morador (chamada) — resposta neutra.`);
        await this.avisarVarreduraPeloNome(c, hora, 'chamada');
        return false;
      }
      for (const [qual, limite] of [['facial', lim.facial], ['condominio', lim.condominio]] as const) {
        const e = await this.estadoComp.obter<number>(this.chaveNaoAchados(c, qual, hora));
        if ((Number(e?.valor) || 0) >= limite) {
          this.logger.warn(`[ia] chamada ${c.id}: teto de nomes não achados (${qual}) — resposta neutra.`);
          await this.avisarVarreduraPeloNome(c, hora, 'portao');
          return false;
        }
      }
      return true;
    } catch (e) {
      this.logger.warn(`[ia] chamada ${c.id}: limite das consultas pelo nome indisponível (${(e as Error)?.message ?? e}) — resposta neutra.`);
      return false;
    }
  }

  /** Contador, na hora, dos nomes diferentes não achados por facial ou por condomínio. */
  private chaveNaoAchados(c: ChamadaCarregada, qual: 'facial' | 'condominio', hora: number): string {
    return qual === 'facial' ? `ia:nome-morador:facial:${c.id_facial ?? 0}:${hora}` : `ia:nome-morador:condominio:${c.id_condominio}:${hora}`;
  }

  /**
   * 12/12: o nome dito não achou UMA unidade — conta no teto do facial e do condomínio uma vez por nome
   * diferente na hora (o mesmo nome repetido, ou mal ouvido igual, não soma). O estado guarda só um resumo
   * (hash) do nome normalizado, nunca o nome. Nunca lança (o teto é defesa; a consulta já respondeu).
   */
  private async registrarNomeNaoAchado(c: ChamadaCarregada, nome: string): Promise<void> {
    const hora = Math.floor(this.agora() / HORA_MS);
    const resumo = createHash('sha256').update(textoSimples(nome)).digest('hex').slice(0, 16);
    for (const qual of ['facial', 'condominio'] as const) {
      const chave = this.chaveNaoAchados(c, qual, hora);
      try {
        if (await this.estadoComp.criarSeAusente(`${chave}:nome:${resumo}`, 1, HORA_MS)) await this.estadoComp.somar(chave, 1, HORA_MS);
      } catch (e) {
        this.logger.warn(`[ia] chamada ${c.id}: nome não achado não contou no teto (${qual}): ${(e as Error)?.message ?? e}`);
      }
    }
  }

  /**
   * Achado C02 (12/12): consultas pelo nome em série num portão (varredura de quem mora no prédio) passam do
   * teto da hora — o síndico passa a ver no console (sem push nem e-mail), uma vez por portão e hora, sem
   * nenhum nome. Risco que fica (decisão do dono pendente): a confirmação de UM alvo cabe nos tetos — com o
   * nome achado a IA segue o atendimento, sem ele pede o nome completo ou a unidade; a primeira fala é a
   * mesma, o passo seguinte não. Nunca lança.
   */
  private async avisarVarreduraPeloNome(c: ChamadaCarregada, hora: number, qual: 'portao' | 'chamada'): Promise<void> {
    const alertas = this.alertas;
    if (!alertas) return;
    // 12/12: o teto da chamada também registra (o visitante pode ter dito o nome de quem mora ali e ouviu
    // a neutra) — janela própria, para um não calar o outro.
    const chave = `ia:nome-morador:aviso:${qual === 'chamada' ? 'chamada:' : ''}${c.id_facial ?? 0}:${hora}`;
    if (!(await adquirirJanela(this.estadoComp, chave, this.agora(), HORA_MS).catch(() => false))) return;
    const motivo = qual === 'chamada' ? MOTIVO_NOMES_NUMA_CHAMADA : MOTIVO_VARREDURA_PELO_NOME;
    this.nucleo.emSegundoPlano(`aviso de consultas pelo nome na chamada ${c.id}`, () =>
      alertas.alertar(c, { motivo, tipo: 'ia_suspeita', soConsole: true }),
    );
  }

  /**
   * A chamada fica com a unidade `idApartamento`? Já é a dela → sim. `facial_unidade` (a discada) ou
   * `facial_portaria` com pedido feito (o pedido e o toque vão para a atual) → não. Senão grava.
   */
  private async fixarUnidade(c: ChamadaCarregada, idApartamento: number): Promise<boolean> {
    if (c.id_apartamento === idApartamento) return true;
    if (c.tipo !== 'facial_portaria') return false;
    if ((await this.prisma.interfone_Pedidos.count({ where: { id_chamada: c.id } })) > 0) return false;
    const w = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'ia', id_apartamento: c.id_apartamento ?? null },
      data: { id_apartamento: idApartamento },
    });
    if (w.count !== 1) throw foraDaIa();
    return true;
  }

  /**
   * Moradores vinculados às unidades (Apartamentos_Users), com o nome do usuário e o do cadastro de
   * morador. Null quando bate o teto de leitura (revisão M1: um homônimo cortado faria "unica" errado).
   */
  private async moradoresDasUnidades(idCondominio: number, idsApartamento: number[]): Promise<MoradorDaUnidade[] | null> {
    if (!idsApartamento.length) return [];
    const teto = this.moradoresLidosMax;
    const vinculos = await this.prisma.apartamentos_Users.findMany({
      where: { id_apto: { in: idsApartamento } },
      select: { id_apto: true, id_user: true, user: { select: { name: true } } },
      take: teto,
    });
    if (vinculos.length >= teto) return null;
    const idsUser = [...new Set(vinculos.map((v) => v.id_user))];
    const cadastros = idsUser.length
      ? await this.prisma.moradores.findMany({ where: { id_user: { in: idsUser }, id_condominio: idCondominio }, select: { id_user: true, nome: true }, take: teto })
      : [];
    if (cadastros.length >= teto) return null;
    const nomesDoUser = new Map<number, Set<string>>();
    const juntar = (idUser: number, nome: string | null | undefined) => {
      const n = (nome ?? '').trim();
      if (!n) return;
      const s = nomesDoUser.get(idUser) ?? new Set<string>();
      s.add(n);
      nomesDoUser.set(idUser, s);
    };
    for (const v of vinculos) juntar(v.id_user, v.user?.name);
    for (const m of cadastros) juntar(m.id_user, m.nome);
    return vinculos.flatMap((v) => [...(nomesDoUser.get(v.id_user) ?? [])].map((nome) => ({ idPessoa: v.id_user, nome, idApartamento: v.id_apto })));
  }

  // ─────────────────────────────────────────── esperados_hoje

  /**
   * O visitante é um convite liberado de hoje da unidade? Pelo nome dito (nomesBatem: sem acento,
   * grafia de fala, primeiro e último nome) ou pelo documento dito (válido) igual ao do convite com
   * o mesmo primeiro nome. `convite_fora_do_horario`: bate com convite de hoje que ainda não começou (o
   * QR Code/PIN ainda não abre); o que já terminou responde `nao`. `entrega`: há entrega esperada hoje e o visitante disse entrega (`tipo`;
   * sem `tipo`, o pedido da chamada é de entrega). `sem_unidade`: a chamada ainda não tem unidade.
   * `documento_invalido`: disse que é CPF (ou RG com 11 dígitos) e o anotado não é um CPF (a IA
   * pergunta de novo; gasta uma das 3 consultas). Nunca devolve nomes, documentos nem horários.
   */
  async esperado(id: number, nome: unknown, documento?: unknown, documentoTipo?: unknown, tipo?: unknown): Promise<RespostaEsperado> {
    // Desencontros 12/12: "Meu nome é Carlos…" e "Seu Carlos…" conferem o convite do Carlos.
    const n = semTratamento(textoObrigatorio(nome, 'nome'));
    if (tipo != null && (typeof tipo !== 'string' || !(TIPOS_PEDIDO as readonly string[]).includes(tipo))) throw invalido('tipo');
    // Desencontros 12/12: o tipo dito decide a leitura (passaporte e RNM com letras; órgão emissor no fim); o RG
    // com letra mandado como cpf é o RG.
    const tipoDito = tipoDoDocumentoDito(textoOpcional(documento), documentoTipo);
    const falado = documentoFalado(textoOpcional(documento), tipoDito);
    let doc = falado.texto;
    let docTipo = tipoDito;
    const c = await this.naIa(id);
    // Sem unidade (facial_portaria antes de identificar_unidade): a IA identifica primeiro (leva 2,
    // E1). Não é "não tem convite" e não gasta a consulta.
    if (!c.id_apartamento) return { esperado: 'sem_unidade' };
    // documento_invalido gasta a vez (leva 2, A5): depois de 3, a IA segue sem documento.
    await this.contar(c.id, 'esperado');
    let semDocumento = false;
    if (falado.invalido || cpfDitoInvalido(doc, tipoDito)) {
      // Desencontros 12/12: no 2º da chamada, a conferência segue só pelo nome (o convite do nome certo fica).
      if (!(await this.documentoInvalidoNoTeto(c.id))) return { esperado: 'documento_invalido' };
      doc = null;
      docTipo = undefined;
      semDocumento = true;
    }
    // IA completa o cadastro (14/12): visita ou serviço (o tipo não é entrega nem outro) leva o que falta
    // no cadastro do visitante; a entrega esperada nunca.
    const comCadastro = tipo !== 'entrega' && tipo !== 'outro';
    const idApartamento = c.id_apartamento;
    const resposta = async (esperado: RespostaEsperado['esperado']): Promise<RespostaEsperado> => {
      const r: RespostaEsperado = semDocumento ? { esperado, seguir_sem_documento: true } : { esperado };
      if (!comCadastro || esperado === 'entrega') return r;
      const cadastro = await this.situacaoDoCadastro(c.id, c.id_condominio, idApartamento, n, doc, semDocumento);
      return cadastro ? { ...r, cadastro } : r;
    };
    const lista = await esperadosHojeParaConferir(this.prisma, c.id_apartamento, this.agora());
    // Entregador (leva 2, E2): com tipo entrega, a entrega esperada hoje na unidade basta.
    if (tipo === 'entrega' && lista.some((e) => e.tipo === 'entrega')) return resposta('entrega');
    // Bancada 29/11 (chamada 52): convite de hoje que ainda não começou (ou já terminou) não abre
    // no leitor — a IA avisa o morador sem orientar QR Code/PIN. Um que bata no horário vence.
    const convites = convitesQueBatem(lista, n, doc, docTipo);
    if (convites.some((e) => e.no_horario)) return resposta('convite');
    // Rodada 2 (revisão M2): só antes do início; o convite de hoje que já terminou cai no "nao".
    if (convites.some((e) => e.antes_do_inicio)) return resposta('convite_fora_do_horario');
    if (tipo != null) return resposta('nao');
    // Serviço de voz sem `tipo`: a entrega vale com o pedido de entrega já feito na chamada.
    if (lista.some((e) => e.tipo === 'entrega')) {
      const ultimo = await this.prisma.interfone_Pedidos.findFirst({
        where: { id_chamada: c.id },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        select: { tipo: true },
      });
      if (ultimo?.tipo === 'entrega') return resposta('entrega');
    }
    return resposta('nao');
  }

  /**
   * IA completa o cadastro (14/12): o que falta no cadastro do visitante (InterfoneCadastroService, a régua
   * do cadastro). Nunca lança e nunca segura a resposta além de `cadastroTetoMs`: sem o serviço, com erro,
   * fora do formato ou no teto, null (a resposta sai sem `cadastro`, o fluxo de sempre). O documento que
   * ficou de fora (seguir_sem_documento) não vira convite para dizer o CPF: a IA não pede de novo.
   */
  private async situacaoDoCadastro(
    idChamada: number,
    idCondominio: number,
    idApartamento: number,
    nome: string,
    documento: string | null,
    semDocumento: boolean,
  ): Promise<SituacaoDoCadastro | null> {
    if (!this.cadastros) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const teto = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), this.cadastroTetoMs);
        (timer as any)?.unref?.();
      });
      const s = await Promise.race([this.cadastros.situacaoDoCadastro(idCondominio, idApartamento, nomeSemSelo(nome) ?? nome, documento), teto]);
      if (!s || s.achado !== true || !Array.isArray(s.falta)) return null;
      const falta = s.falta.filter((f) => f === 'foto' || (f === 'cpf' && !semDocumento));
      return { achado: true, falta };
    } catch (e) {
      this.logger.warn(`[ia] chamada ${idChamada}: cadastro do visitante não conferido (${(e as Error)?.message ?? e}).`);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Conta um documento_invalido da chamada (esperados_hoje e avisar_morador somados) e diz se chegou ao teto
   * (DOCUMENTO_INVALIDO_TETO): aí a resposta já sai sem o documento. Estado indisponível: não (a IA pergunta
   * de novo, como antes; o serviço de voz tem a própria desistência no esperados_hoje).
   */
  private async documentoInvalidoNoTeto(idChamada: number): Promise<boolean> {
    try {
      return (await this.estadoComp.somar(`interfone:ia:documento_invalido:${idChamada}`, 1, USOS_VALIDADE_MS)) >= DOCUMENTO_INVALIDO_TETO;
    } catch (e) {
      this.logger.warn(`[ia] chamada ${idChamada}: conta do documento inválido indisponível (${(e as Error)?.message ?? e}).`);
      return false;
    }
  }

  // ─────────────────────────────────────────── avisar_morador

  /**
   * Pedido ao morador (`origem: 'ia'`, `cadastrar`: autorizar também cadastra o visitante até
   * 23:59 — só quando todo aparelho da unidade com a tela do pedido tem a INTERFONE_VERSAO_CADASTRO;
   * com algum na v2, o pedido sai igual e Autorizar só abre uma vez). Sem unidade → `sem_unidade`; nenhum morador com o app do pedido → `sem_contato` (sem
   * dizer por quê). `esperado_hoje` (C16: campo próprio, nunca no motivo) quando o documento bate com um convite de hoje.
   */
  async pedido(id: number, b: PedidoIaEntrada | null | undefined): Promise<RespostaPedidoIa> {
    // Bancada 29/11 (tarde): a IA anota em minúsculas ("nisio villela ruffini"); o pedido, o app do
    // morador e a Pessoa nova recebem o nome como nome próprio (visitante e entregador).
    const semSelo = nomeSemSelo(textoObrigatorio(b?.nome, 'nome'));
    if (!semSelo) throw invalido('nome');
    // Desencontros 12/12: sem "meu nome é" e sem "Seu"/"Dr." — o pedido saía "Meu Nome É Vinicius Vilela".
    const nomeOuvido = nomeProprio(semTratamento(semSelo));
    const tipo = b?.tipo;
    if (typeof tipo !== 'string' || !(TIPOS_PEDIDO as readonly string[]).includes(tipo)) throw invalido('tipo');
    // Documento por extenso vira algarismos (leva 2, D1): é o que fica no pedido e o que identifica.
    // Desencontros 12/12: com o tipo dito (passaporte e RNM com letras; órgão emissor do RG no fim).
    const tipoDito = tipoDoDocumentoDito(textoOpcional(b?.documento), b?.documento_tipo);
    const falado = documentoFalado(textoOpcional(b?.documento), tipoDito);
    let documento = falado.texto;
    let documentoTipo = tipoDito;
    const c = await this.naIa(id);
    // Ciclos 14/12 (item 4): o morador já autorizou nesta chamada — outro aviso faria o morador autorizar de novo em loop.
    if (await this.moradorAutorizou(c.id)) return { ok: false, motivo: 'ja_autorizado' };
    // Letra que sobrou, ou disse CPF e o anotado não é um CPF: a IA pergunta de novo (nenhum pedido sai).
    // Desencontros 12/12: no 2º da chamada (DOCUMENTO_INVALIDO_TETO), o aviso sai sem o documento.
    let semDocumento = false;
    if (falado.invalido || cpfDitoInvalido(documento, tipoDito)) {
      if (!(await this.documentoInvalidoNoTeto(c.id))) return { ok: false, motivo: 'documento_invalido' };
      documento = null;
      documentoTipo = undefined;
      semDocumento = true;
    }
    if (!c.id_apartamento) return { ok: false, motivo: 'sem_unidade' };
    // 14/12 (spec 2026-12-14-ia-convite-pin): com o PIN do convite, o servidor confere antes de tudo; errado não
    // cria pedido. Certo: o pedido sai sem aviso aos moradores e é autorizado pelo convite.
    const comPin = b?.pin_convite !== undefined && b?.pin_convite !== null && b?.pin_convite !== '';
    if (comPin) {
      // Revisão final 14/12 (I3): o PIN não passa por cima do "Negar" do morador nesta chamada.
      if (await this.moradorNegou(c.id)) return { ok: false, motivo: 'nao_permitido' };
      const conferido = await this.conferirPinDoConvite(c, nomeOuvido, documento, documentoTipo, b?.pin_convite);
      if (conferido.r !== 'certo') return { ok: false, motivo: conferido.r };
      return this.pedidoPeloConvite(c, b, nomeOuvido, documento, documentoTipo, tipo as TipoPedido, conferido.pin ?? '', conferido.idVisita ?? null);
    }
    const moradores = await this.nucleo.moradoresDaUnidade(c.id_apartamento);
    if (!(await this.push.podemReceberPedido(moradores)).length) {
      await this.marcarMorador(c.id, 'sem_contato');
      return { ok: false, motivo: 'sem_contato' };
    }
    // C26 (12/12): avisos sem resposta (ou negados) seguidos à mesma unidade, de chamadas diferentes, param
    // no limite do ramal; os autorizados não contam (entregas seguidas passam). Sem a marca de sem contato.
    if (!(await this.pedidosNaUnidadeDentroDoLimite(c.id, c.id_apartamento))) return { ok: false, motivo: 'sem_contato' };
    // Pedido do dono (10/12): com o documento de quem já está cadastrado e o nome ouvido sendo o dela,
    // o pedido leva a grafia do cadastro ("Guinardelli" → "Ghirardelli"). Entrega fica como foi dita.
    const nome = tipo === 'entrega' ? nomeOuvido : await this.grafiaDoCadastro(c.id, c.id_condominio, nomeOuvido, documento, documentoTipo);
    // Leva 3, R4: na entrega, o nome do aplicativo ouvido errado ("happy") volta ao conhecido (Rappi), na
    // empresa e no motivo; em serviço e visita fica como foi dito ("Americano Pinturas": revisão r1).
    let motivo = motivoSemSelo(textoOpcional(b?.motivo));
    if (tipo === 'entrega') motivo = empresaFalada(motivo);
    // C16 (12/12): o selo vai em campo próprio, só pelo documento conferido (nunca colado no motivo).
    const esperadoHoje = await this.temConviteHoje(c.id_apartamento, nomeOuvido, documento, documentoTipo);
    // Auditoria 01/12 B13: o motivo (app do morador, console, central) sem o documento inteiro; ele
    // fica só no campo `documento` do pedido.
    motivo = mascararDocumentosNoTexto(motivo);
    try {
      await this.pedidos.criar({
        idChamada: c.id,
        idApartamento: c.id_apartamento,
        nome,
        // Revisão 10/12: bloqueio, vínculo e rosto conferem o nome OUVIDO, nunca a grafia do cadastro.
        nomeOuvido: nome !== nomeOuvido ? nomeOuvido : null,
        motivo,
        tipo: tipo as TipoPedido,
        origem: 'ia',
        documento,
        empresa: tipo === 'entrega' ? empresaFalada(textoOpcional(b?.empresa)) : textoOpcional(b?.empresa),
        // Só cadastra se todo aparelho que recebe a tela do pedido avisa que Autorizar cadastra (I2).
        cadastrar: await this.push.todosCadastram(moradores),
        // O rosto só vai ao facial com o sim do próprio visitante, maior de idade (I4).
        consentimentoRosto: b?.consentimento_rosto === true && b?.maior_idade === true,
        consentimentoProva: b?.consentimento_rosto === true && b?.maior_idade === true ? provaDoConsentimento(b?.prova_consentimento) : null,
        esperadoHoje,
      });
    } catch (e: any) {
      const m = e?.response?.motivo;
      if (m === 'pedido_pendente' || m === 'limite_pedidos') return { ok: false, motivo: m };
      throw e;
    }
    // C17 (12/12): sem resposta no prazo, a IA fica sabendo e oferece o próximo passo.
    const idChamada = c.id;
    this.agendar(() => this.avisarPedidoSemResposta(idChamada), PRAZO_PEDIDO_SEM_RESPOSTA_MS);
    return semDocumento ? { ok: true, estado: 'pendente', seguir_sem_documento: true } : { ok: true, estado: 'pendente' };
  }

  /**
   * 14/12 (spec 2026-12-14-ia-convite-pin): o PIN dito é o `codigo_acesso` de um convite de hoje, no horário, da pessoa
   * que falou (o casamento de nome/documento do esperados_hoje)? O PIN de outro convite da unidade não vale. Errado
   * conta nos limites (PIN_ERRADOS_*); com o limite batido, `pin_bloqueado` (nem o certo vale).
   */
  private async conferirPinDoConvite(
    c: { id: number; id_condominio: number; id_apartamento: number | null },
    nome: string,
    documento: string | null,
    documentoTipo: unknown,
    dito: unknown,
  ): Promise<{ r: 'certo' | 'pin_incorreto' | 'pin_bloqueado'; pin?: string; idVisita?: number | null }> {
    const agora = this.agora();
    const chaveChamada = `interfone:ia:pin_errado:${c.id}`;
    const hora = Math.floor(agora / PIN_JANELA_CONDOMINIO_MS);
    const chaveCond = `interfone:ia:pin_errado_cond:${c.id_condominio}:${hora}`;
    const chaveTrava = `interfone:ia:pin_travado:${c.id_condominio}`;
    try {
      const trava = await this.estadoComp.obter<{ ate: number }>(chaveTrava);
      if (trava && Number(trava.valor?.ate) > agora) return { r: 'pin_bloqueado' };
      const naChamada = await this.estadoComp.obter<number>(chaveChamada);
      if (Number(naChamada?.valor ?? 0) >= PIN_ERRADOS_POR_CHAMADA) return { r: 'pin_bloqueado' };
      // Revisão final 14/12 (minor 10): o contador do condomínio também barra, mesmo se a trava não foi gravada.
      const noCondAgora = await this.estadoComp.obter<number>(chaveCond);
      if (Number(noCondAgora?.valor ?? 0) >= PIN_ERRADOS_CONDOMINIO) return { r: 'pin_bloqueado' };
    } catch (e) {
      // Sem o estado não há como contar: falha fechado (a IA avisa o morador, como antes).
      this.logger.warn(`[ia] chamada ${c.id}: conferência do PIN sem estado (${(e as Error)?.message ?? e}).`);
      return { r: 'pin_bloqueado' };
    }
    const pin = typeof dito === 'string' || typeof dito === 'number' ? String(dito).replace(/\D/g, '') : '';
    let achado: EsperadoParaConferir | undefined;
    if (pin.length === 6 && c.id_apartamento) {
      const lista = await esperadosHojeParaConferir(this.prisma, c.id_apartamento, agora);
      achado = convitesQueBatem(lista, nome, documento, documentoTipo).find((e) => e.no_horario && e.pin === pin);
    }
    if (achado) return { r: 'certo', pin, idVisita: achado.id_visita ?? null };
    const naChamada = await this.estadoComp.somar(chaveChamada, 1, USOS_VALIDADE_MS);
    const noCond = await this.estadoComp.somar(chaveCond, 1, PIN_JANELA_CONDOMINIO_MS * 2);
    this.logger.warn(`[ia] chamada ${c.id}: PIN do convite errado (${naChamada} na chamada, ${noCond} no condomínio nesta hora).`);
    if (noCond >= PIN_ERRADOS_CONDOMINIO) {
      await this.estadoComp.definir(chaveTrava, { ate: agora + PIN_JANELA_CONDOMINIO_MS }, PIN_JANELA_CONDOMINIO_MS * 2);
      this.alertarPinsErrados(c.id, c.id_condominio, agora);
      return { r: 'pin_bloqueado' };
    }
    return { r: naChamada >= PIN_ERRADOS_POR_CHAMADA ? 'pin_bloqueado' : 'pin_incorreto' };
  }

  /** Alerta de suspeita ao síndico, uma vez por hora no condomínio (em segundo plano; nunca lança). */
  private alertarPinsErrados(idChamada: number, idCondominio: number, agora: number): void {
    const alertas = this.alertas;
    if (!alertas) return;
    this.nucleo.emSegundoPlano(`alerta de PINs errados da chamada ${idChamada}`, async () => {
      if (!(await adquirirJanela(this.estadoComp, `interfone:ia:alerta-pin:${idCondominio}`, agora, PIN_JANELA_CONDOMINIO_MS))) return;
      const ch = await this.nucleo.carregar(idChamada);
      if (ch) await alertas.alertar(ch, { motivo: MOTIVO_ALERTA_PIN, tipo: 'ia_suspeita' });
    });
  }

  /**
   * PIN certo: o pedido nasce sem aviso aos moradores (com a foto e o consentimento de sempre) e é autorizado pelo
   * convite (InterfonePedidosService.autorizarPeloConvite: bloqueio, abrir, cadastro). Pessoa bloqueada:
   * `nao_permitido` (sem dizer por quê).
   */
  private async pedidoPeloConvite(
    c: { id: number; id_condominio: number; id_apartamento: number | null },
    b: PedidoIaEntrada | null | undefined,
    nome: string,
    documento: string | null,
    documentoTipo: unknown,
    tipo: TipoPedido,
    pin: string,
    idVisita: number | null,
  ): Promise<RespostaPedidoIa> {
    const nomeDoPedido = await this.grafiaDoCadastro(c.id, c.id_condominio, nome, documento, documentoTipo);
    // Revisão final 14/12 (minor 13): o PIN dito no motivo nunca fica no pedido (console e app o leriam).
    const semPin = (t: string | null) => (t && pin ? t.split(pin).join('******') : t);
    let r: { id: number };
    try {
      r = await this.pedidos.criar({
        idChamada: c.id,
        idApartamento: c.id_apartamento as number,
        nome: nomeDoPedido,
        nomeOuvido: nomeDoPedido !== nome ? nome : null,
        motivo: semPin(mascararDocumentosNoTexto(motivoSemSelo(textoOpcional(b?.motivo)))),
        tipo,
        origem: 'ia',
        documento,
        empresa: textoOpcional(b?.empresa),
        // O cadastro (a foto desta chamada na pessoa do convite) vale sem app nenhum: quem autoriza é o convite.
        cadastrar: true,
        consentimentoRosto: b?.consentimento_rosto === true && b?.maior_idade === true,
        consentimentoProva: b?.consentimento_rosto === true && b?.maior_idade === true ? provaDoConsentimento(b?.prova_consentimento) : null,
        esperadoHoje: true,
        semAviso: true,
      });
    } catch (e: any) {
      const m = e?.response?.motivo;
      if (m === 'pedido_pendente' || m === 'limite_pedidos') return { ok: false, motivo: m };
      throw e;
    }
    let resultado: 'aberto' | 'nao_abriu' | 'negado';
    try {
      resultado = await this.pedidos.autorizarPeloConvite(r.id, idVisita);
    } catch (e: any) {
      // Revisão final 14/12 (I7): o pedido criado sem aviso não fica pendente sem ninguém saber dele — expira, e a
      // IA avisa o morador do jeito de sempre (sem o PIN).
      this.logger.warn(`[ia] chamada ${c.id}: autorização pelo convite falhou (${e?.message ?? e}); pedido ${r.id} expirado.`);
      await this.prisma.interfone_Pedidos.updateMany({ where: { id: r.id, estado: 'pendente' }, data: { estado: 'expirado' } }).catch(() => undefined);
      return { ok: false, motivo: 'pin_bloqueado' };
    }
    if (resultado === 'negado') return { ok: false, motivo: 'nao_permitido' };
    this.logger.log(`[ia] chamada ${c.id}: pedido ${r.id} autorizado pelo PIN do convite (${resultado}).`);
    return resultado === 'aberto' ? { ok: true, estado: 'autorizado', pelo_convite: true } : { ok: true, estado: 'autorizado', pelo_convite: true, portao_aberto: false };
  }

  /**
   * C17: o último pedido da chamada segue pendente e a chamada segue na IA → aviso "ainda não respondeu" com
   * a orientação (oferta do plantão só com responsável de sem_resposta), uma vez por pedido, e a marca que
   * libera o sem_resposta (o morador foi tentado). Nada do morador no aviso. Nunca lança (só loga).
   */
  async avisarPedidoSemResposta(idChamada: number): Promise<void> {
    try {
      const c = await this.nucleo.carregar(idChamada);
      if (!c || c.estado !== 'ia') return;
      const p = await this.prisma.interfone_Pedidos.findFirst({
        where: { id_chamada: idChamada },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        select: { id: true, estado: true, origem: true },
      });
      if (!p || p.estado !== 'pendente' || p.origem !== 'ia') return;
      if (!(await this.estadoComp.criarSeAusente(`interfone:ia:pedido_sem_resposta:${p.id}`, true, USOS_VALIDADE_MS))) return;
      await this.marcarMorador(c.id, 'sem_resposta');
      const comResponsavel = await this.temResponsavelSemResposta(c.id_condominio);
      const iniciada = c.ia_iniciada_em ? new Date(c.ia_iniciada_em).getTime() : null;
      const semTempo = iniciada != null && IA_CORTE_MS - (this.agora() - iniciada) < IA_RESTANTE_PARA_ESPERAR_MS;
      const texto = `${AVISO_PEDIDO_SEM_RESPOSTA} ${orientacaoPedidoSemResposta(comResponsavel, semTempo)}`;
      // Desencontros 12/12: o morador pode ter respondido enquanto o aviso era montado — aí "ainda não respondeu"
      // chegaria depois de "O morador autorizou" e a IA desmentiria a resposta. Confere de novo logo antes.
      const agora = await this.prisma.interfone_Pedidos.findFirst({ where: { id: p.id }, select: { estado: true } });
      if (agora?.estado !== 'pendente') return;
      if (!(await this.nucleo.avisarIa(c.id, texto))) this.logger.warn(`[ia] chamada ${c.id}: aviso de pedido sem resposta não chegou à IA.`);
    } catch (e) {
      this.logger.warn(`[ia] chamada ${idChamada}: aviso de pedido sem resposta falhou: ${(e as Error)?.message ?? e}`);
    }
  }

  /**
   * R-enum: o "(esperado hoje)" que o morador lê só quando o DOCUMENTO dito (válido) é o do convite de
   * hoje, com o mesmo primeiro nome. O nome sozinho não basta: quem ouviu o nome do convidado na rua
   * ganharia o selo.
   */
  /**
   * A grafia do cadastro quando o documento dito acha UMA Pessoa do condomínio e o nome ouvido é o dela
   * (nome-pelo-cadastro.ts). Sem documento que identifica, ou sem cadastro que bate: o nome ouvido.
   * O log leva só a Pessoa e a régua, nunca os nomes. Falha na leitura não segura o pedido.
   */
  private async grafiaDoCadastro(idChamada: number, idCondominio: number, nomeOuvido: string, documento: string | null, documentoTipo?: unknown): Promise<string> {
    const doc = documentoQueIdentifica(documento, documentoTipo);
    if (!doc) return nomeOuvido;
    try {
      const pessoas = await this.prisma.pessoas.findMany({
        where: { id_condominio: idCondominio, doc_identificacao: doc },
        select: { id: true, nome: true, bloqueado: true },
        take: 2,
      });
      const achado = nomePeloCadastro(nomeOuvido, pessoas, { cpfValido: /^\d{11}$/.test(doc) && cpfValido(doc) });
      if (!achado || achado.nome === nomeOuvido) return nomeOuvido;
      this.logger.log(`[ia] chamada ${idChamada}: pedido com a grafia do cadastro da Pessoa ${achado.idPessoa} (${achado.regra}).`);
      return achado.nome;
    } catch (e: any) {
      this.logger.warn(`[ia] chamada ${idChamada}: grafia do cadastro indisponível (${e?.message ?? e}).`);
      return nomeOuvido;
    }
  }

  private async temConviteHoje(idApartamento: number, nome: string, documento: string | null, documentoTipo?: unknown): Promise<boolean> {
    const doc = documentoQueIdentifica(documento, documentoTipo);
    if (!doc) return false;
    const lista = await esperadosHojeParaConferir(this.prisma, idApartamento, this.agora());
    // Revisão 12/12: o convite cadastrado com tratamento ("Dona Cida") também sem ele, como em convitesQueBatem.
    return lista.some((e) => e.tipo === 'convite' && e.documento === doc && [e.nome, semTratamento(e.nome)].some((n) => primeirosNomesBatem(n, nome)));
  }

  // ─────────────────────────────────────────── situacao_do_pedido

  /** Estado do último pedido, a mensagem do morador, se o portão abriu e se cadastrou — sem quem respondeu. */
  async situacao(id: number): Promise<SituacaoPedidoIa> {
    const c = await this.naIa(id);
    return this.pedidos.situacaoParaIa(c.id);
  }

  // ─────────────────────────────────────────── chamar_morador

  /**
   * Toca nos moradores da unidade para falarem com o visitante. Grava `ia_chamando_em` (o `atender`
   * do morador em `ia` exige) e zera `recusas`/`tocou_ids` antes (a recusa do toque inicial não pode
   * virar "todos recusaram"). O push sai em segundo plano (o APNs pode levar segundos e o serviço de
   * voz desiste em 5 s); depois grava quem tocou e confere as recusas que chegaram antes.
   * `toque_s`: a mesma janela que o `atender` aceita.
   */
  async chamar(id: number, b?: { nome?: unknown; documento?: unknown } | null): Promise<RespostaChamar> {
    const c = await this.naIa(id);
    await this.contar(c.id, 'chamar');
    if (!c.id_apartamento) return { ok: false, motivo: 'sem_unidade' };
    // Revisão final I2a: pedido de pessoa bloqueada não vira toque ao morador (o abrir do toque não
    // confere bloqueio). C01 (12/12): o pedido em qualquer estado, não só o negado; revisão 12/12: sem
    // pedido ("quero falar com o 101"), o nome/documento que a IA confirmou. A IA só sabe que não é
    // permitido; o síndico é alertado.
    // Lente regressão (12/12): o chamar_morador não abre o portão — conferência indisponível segue como não
    // bloqueado (fica no log); o plantão, que pode abrir, segue com a falha fechada.
    if (await this.pedidos.bloqueioNaChamada(c.id, this.ditoNaChamada(c, b), { falhaAberta: true })) return { ok: false, motivo: 'nao_permitido' };
    const moradores = await this.nucleo.moradoresDaUnidade(c.id_apartamento);
    // 14/12: morador da unidade assistindo pela câmera (tela ao vivo do pedido) — não toca o celular dele de
    // novo; ele tem o "Falar com o visitante" na tela.
    const assistindo = await this.nucleo.observadoresDaChamada(c.id);
    if (assistindo.some((u) => moradores.includes(u))) return { ok: false, motivo: 'morador_acompanhando' };
    if (!(await this.push.podemTocar(moradores)).length) {
      await this.marcarMorador(c.id, 'sem_contato');
      return { ok: false, motivo: 'sem_contato' };
    }
    // C26 (12/12): o anti-trote do ramal vale aqui também. Para a IA, "não dá para ligar agora" (sem dizer
    // por quê) — e sem a marca de sem contato: o trote não ganha o plantão do sem_resposta.
    if (!(await this.toqueNaUnidadeDentroDoLimite(c.id, c.id_apartamento))) return { ok: false, motivo: 'sem_contato' };
    // Ciclos 14/12 (item 10, revisão): o toque guarda o ia_chamando_em que gravou — o sem aparelho só zera ESTA rodada.
    const chamandoEm = new Date(Math.floor(this.agora() / 1000) * 1000);
    const w = await this.prisma.interfone_Chamadas.updateMany({
      where: { id: c.id, estado: 'ia' },
      // Sem o motivo, quem tocou como responsável numa rodada anterior deixa de atender esta chamada.
      data: { ia_chamando_em: chamandoEm, recusas: null, tocou_ids: '[]', ia_responsavel_motivo: null },
    });
    if (w.count !== 1) throw foraDaIa();
    // Revisão final F9/F17: a rodada de responsáveis acabou (o motivo foi zerado) — o celular deles
    // para de tocar já, senão o Atender dá 403. Morador da unidade fica de fora: o toque novo é dele.
    const responsaveisTocando = c.ia_responsavel_motivo
      ? (lerIds(c.ia_responsaveis_tocados) ?? []).filter((u) => !moradores.includes(u))
      : [];
    if (responsaveisTocando.length) {
      this.nucleo.emSegundoPlano(`fim do toque dos responsáveis na chamada ${c.id}`, () => this.push.fim(c.id, responsaveisTocando));
    }
    this.nucleo.emSegundoPlano(`toque da IA na chamada ${c.id}`, async () => {
      const r = await this.push.tocar(c.id, moradores, dadosToqueParaApp(c));
      // 11/12: tocou alguém ou o push não alcançou ninguém — os dois liberam o sem_resposta (I2).
      await this.marcarMorador(c.id, r.tocou > 0 ? 'tocado' : 'sem_contato');
      await this.nucleo.gravarTocou(c.id, r.ids);
      await this.nucleo.avaliarRecusas(c.id);
      if (r.tocou === 0) {
        this.logger.warn(`Interfone: o toque da IA na chamada ${c.id} não saiu em nenhum aparelho.`);
        // Ciclos 14/12 (item 10): sem aparelho, a IA esperava o toque inteiro calada — avisa já que o morador não atendeu.
        await this.nucleo.semAparelhoNoToque(c.id, 'morador', chamandoEm);
      }
    });
    return { ok: true, toque_s: toqueAptoDaChamada(c) };
  }

  /**
   * C26: mais um toque da IA na unidade cabe no LIMITE_POR_UNIDADE_5MIN, somado às chamadas do ramal na
   * janela? Conta este toque. Estado com erro → só o ramal decide (o toque não cai por falha do estado).
   */
  private async toqueNaUnidadeDentroDoLimite(idChamada: number, idApartamento: number): Promise<boolean> {
    const agora = this.agora();
    // A própria chamada não conta: o toque dela pelo ramal já passou pelo limite (o por chamada segue valendo).
    const doRamal = await this.prisma.interfone_Chamadas.count({
      where: { id: { not: idChamada }, id_apartamento: idApartamento, tipo: 'facial_unidade', created_at: { gte: new Date(agora - 5 * 60_000) } },
    });
    const teto = this.limitePorUnidade5min - doRamal;
    try {
      if (teto > 0 && (await this.nucleo.estadoComp.incrementarSeAbaixo(chaveToquesIaDaUnidade(idApartamento, agora), teto, 5 * 60_000))) return true;
    } catch (e) {
      this.logger.warn(`[ia] chamada ${idChamada}: limite por unidade não conferido (${(e as Error)?.message ?? e}) — só o ramal`);
      return teto > 0;
    }
    this.logger.warn(`[ia] chamada ${idChamada}: limite de toques por unidade em 5 min — chamar_morador recusado`);
    return false;
  }

  /** C26: pedidos da IA à unidade sem resposta ou negados nos últimos 5 min (de qualquer chamada) abaixo do limite? */
  private async pedidosNaUnidadeDentroDoLimite(idChamada: number, idApartamento: number): Promise<boolean> {
    const n = await this.prisma.interfone_Pedidos.count({
      where: {
        // Os da própria chamada já têm o limite por chamada (PEDIDOS_POR_CHAMADA_MAX).
        id_chamada: { not: idChamada },
        id_apartamento: idApartamento,
        origem: 'ia',
        estado: { in: ['pendente', 'expirado', 'negado'] },
        created_at: { gte: new Date(this.agora() - 5 * 60_000) },
      },
    });
    if (n < this.limitePorUnidade5min) return true;
    this.logger.warn(`[ia] chamada ${idChamada}: limite de avisos sem resposta à unidade em 5 min — avisar_morador recusado`);
    return false;
  }

  // ─────────────────────────────────────────── chamar_responsavel

  /**
   * Toca nos responsáveis de plantão do motivo (ResponsaveisService.daHora; sem configuração, os
   * síndicos), com a mesma janela do `chamar` do morador. Emergência toca todos de uma vez, mesmo com
   * o interfone desligado, até o limite suave (LIMITE_EMERGENCIA_SEM_PREFERENCIA: passou de 3 chamadas
   * no condomínio em 10 min, só quem recebe interfone); os demais motivos tocam o próximo da ordem que
   * ainda não tocou. Fora da emergência, pedido NEGADO pelo morador nesta chamada → `nao_permitido` em
   * qualquer motivo, sem gastar uso. `sem_resposta` só vale depois de o morador ter sido tentado ou de
   * não ter sido possível falar com ele (tentouMorador). Não exige unidade. `ia_responsaveis_tocados`
   * acumula as rodadas: é a lista de quem pode atender e abrir.
   * Nunca devolve quem foi chamado (R-enum); só quantos.
   */
  async responsavel(
    id: number,
    b: { motivo?: unknown; resumo?: unknown; nome?: unknown; documento?: unknown } | null | undefined,
  ): Promise<RespostaResponsavel> {
    let c = await this.naIa(id);
    const motivo = b?.motivo;
    if (typeof motivo !== 'string' || !MOTIVOS_CHAMADA_RESPONSAVEL.has(motivo)) return { ok: false, motivo: 'motivo_invalido' };
    const m = motivo as MotivoChamadaResponsavel;
    const emergencia = m === 'emergencia';
    // Ruling 11/12 (I1): o morador negou nesta chamada → o plantão não vira o caminho para entrar
    // contra a vontade dele, em nenhum motivo. Emergência passa (é a vida de alguém). Antes de contar.
    if (!emergencia && (await this.moradorNegou(c.id))) return { ok: false, motivo: 'nao_permitido' };
    // Revisão final F6/F19/F35: "morador não atende" só depois de tentar o morador nesta chamada
    // (chamar_morador ou um aviso pelo app). Antes de contar: a IA pode tentar de novo depois.
    // Integração dos desencontros (12/12, sim-nao#11): a oferta do plantão e o "O morador autorizou" chegavam
    // juntos e o "Pode" da pessoa tocava o plantão para quem já estava autorizado. Antes de contar.
    if (m === 'sem_resposta' && (await this.moradorAutorizou(c.id))) return { ok: false, motivo: 'ja_autorizado' };
    if (m === 'sem_resposta' && !(await this.tentouMorador(c))) return { ok: false, motivo: 'nao_permitido' };
    await this.contar(c.id, 'responsavel');
    // Pessoa bloqueada não vira toque; emergência passa (é a vida de alguém, não a visita), mas com a
    // marca "pessoa bloqueada" para o responsável decidir informado (revisão final F3). C01 (12/12): o
    // pedido da IA em qualquer estado e, sem ele, o nome/documento que a IA confirmou (opcionais).
    const bloqueado = await this.pedidos.bloqueioNaChamada(c.id, this.ditoNaChamada(c, b));
    if (!emergencia && bloqueado) return { ok: false, motivo: 'nao_permitido' };
    if (!this.responsaveis) return { ok: false, motivo: 'sem_responsavel' };
    // C03 (12/12): trote em série não toca o plantão sem fim (emergência passa sempre).
    if (!emergencia && !(await this.plantaoDentroDoTeto(c))) return { ok: false, motivo: 'sem_responsavel' };
    const flag = m === 'pedido_do_visitante' ? 'condominio' : m;
    const lista = (await this.responsaveis.daHora(c.id_condominio, flag, new Date(this.agora()))).map((r) => r.idUser);
    // Limite suave (11/12): passou de 3 chamadas de emergência em 10 min no condomínio → esta toca só
    // quem não desligou o interfone; ninguém → sem_responsavel, como os outros motivos.
    const semPreferencia = emergencia && lista.length > 0 && (await this.emergenciaDentroDoLimite(c.id_condominio, c.id));
    if (emergencia && lista.length > 0 && !semPreferencia) {
      this.logger.warn(`[ia] chamada ${c.id}: limite suave de emergência do condomínio ${c.id_condominio} — rodada respeita "receber interfone"`);
    }
    const opcoes = { ignorarPreferencia: semPreferencia };
    let rodada: number[] = [];
    let acumulados: number[] = [];
    // Ciclos 14/12 (item 10, revisão): o ia_chamando_em desta rodada, para o sem aparelho não zerar uma rodada mais nova.
    let chamandoEm = new Date(Math.floor(this.agora() / 1000) * 1000);
    // Revisão final F18: grava só se `ia_responsaveis_tocados` ainda é o que foi lido; outra rodada
    // gravou antes (duas chamadas juntas, duas réplicas) → relê e escolhe de novo, uma vez.
    for (let tentativa = 0; ; tentativa++) {
      const ja = lerIds(c.ia_responsaveis_tocados) ?? [];
      const candidatos = emergencia ? lista : lista.filter((u) => !ja.includes(u));
      const alcancaveis = candidatos.length ? await this.push.podemTocar(candidatos, opcoes) : [];
      // Fora da emergência, o próximo da ordem que o toque alcança: quem está sem app não trava a fila.
      const proximo = candidatos.find((u) => alcancaveis.includes(u));
      // Emergência acima do limite suave: só quem o toque alcança (o `chamando` não conta quem desligou).
      rodada = semPreferencia ? lista : emergencia ? alcancaveis : proximo !== undefined ? [proximo] : [];
      if (!alcancaveis.length || !rodada.length) return { ok: false, motivo: 'sem_responsavel' };
      acumulados = [...new Set([...ja, ...rodada])];
      chamandoEm = new Date(Math.floor(this.agora() / 1000) * 1000);
      const w = await this.prisma.interfone_Chamadas.updateMany({
        where: { id: c.id, estado: 'ia', ia_responsaveis_tocados: c.ia_responsaveis_tocados ?? null },
        data: {
          ia_chamando_em: chamandoEm,
          recusas: null,
          tocou_ids: '[]',
          ia_responsavel_motivo: m,
          ia_responsaveis_tocados: JSON.stringify(acumulados),
        },
      });
      if (w.count === 1) break;
      if (tentativa >= 1) throw foraDaIa();
      c = await this.naIa(id);
    }
    // Só a rodada gravada gasta a cota (sem_responsavel e fora da IA não contam).
    if (semPreferencia) await this.contarEmergencia(c.id_condominio, c.id);
    if (!emergencia) await this.contarPlantao(c);
    if (bloqueado) {
      // Antes do toque: o primeiro GET do app do responsável já vê a marca. Falhou → o rótulo do push ainda avisa.
      await marcarResponsavelBloqueado(this.estadoComp, c.id).catch((e) =>
        this.logger.warn(`[ia] chamada ${c.id}: marca de pessoa bloqueada não gravou: ${(e as Error)?.message ?? e}`),
      );
    }
    // C00 (12/12): a recusa do morador nesta chamada vai no rótulo do toque (o app relê pelo estado). Revisão
    // 12/12: na emergência, o pedido negado também (fora dela, o pedido negado já devolveu nao_permitido).
    const moradorRecusou = (await moradorRecusouNaChamada(this.nucleo.estadoComp, c)) || (emergencia && (await this.moradorNegou(c.id)));
    // Sem nomes no log: só o motivo e quantos.
    this.logger.log(
      `[ia] chamada ${c.id}: responsável chamado (${m}, ${rodada.length}${bloqueado ? ', pessoa bloqueada' : ''}${moradorRecusou ? ', morador recusou' : ''})`,
    );
    const chamada = c;
    const tocar = rodada;
    this.nucleo.emSegundoPlano(`toque do responsável na chamada ${c.id}`, async () => {
      const r = await this.push.tocar(chamada.id, tocar, dadosToqueResponsavel(chamada, { bloqueado, moradorRecusou }), opcoes);
      await this.nucleo.gravarTocou(chamada.id, r.ids);
      await this.nucleo.avaliarRecusas(chamada.id);
      if (r.tocou === 0) {
        this.logger.warn(`Interfone: o toque do responsável na chamada ${chamada.id} não saiu em nenhum aparelho.`);
        // Ciclos 14/12 (item 10): o mesmo no toque do responsável — a IA não espera o toque de quem não tem aparelho.
        await this.nucleo.semAparelhoNoToque(chamada.id, 'responsavel', chamandoEm);
      }
    });
    return { ok: true, destino: 'responsavel', chamando: rodada.length, toque_s: toqueAptoDaChamada(c), ids: acumulados };
  }

  /**
   * A IA tentou o morador nesta chamada e ele não respondeu (Ruling 40 refinado, 11/12): um chamar que
   * tocou alguém, ou um pedido expirado / pendente há mais que o toque. Também vale quando não deu para
   * falar com ele (Ruling 11/12, I2: chamar/avisar sem_contato ou push que não alcançou ninguém —
   * o morador sem app). sem_unidade e nao_permitido não contam. Pedido NEGADO veta (ver moradorNegou).
   */
  private async tentouMorador(c: ChamadaCarregada): Promise<boolean> {
    if (await this.estadoComp.obter(`interfone:ia:morador_tocado:${c.id}`)) return true;
    if (await this.estadoComp.obter(`interfone:ia:morador_sem_contato:${c.id}`)) return true;
    // C17: a IA já avisou que o pedido seguia sem resposta (prazo do pedido, menor que o toque).
    if (await this.estadoComp.obter(`interfone:ia:morador_sem_resposta:${c.id}`)) return true;
    const pedidos: Array<{ estado: string; created_at: Date }> = await this.prisma.interfone_Pedidos.findMany({
      where: { id_chamada: c.id },
      select: { estado: true, created_at: true },
    });
    const limite = this.agora() - toqueAptoDaChamada(c) * 1000;
    return pedidos.some((p) => p.estado === 'expirado' || (p.estado === 'pendente' && new Date(p.created_at).getTime() <= limite));
  }

  /** C01: o nome (e o documento, se veio) que a IA confirmou no chamar_morador/chamar_responsavel; null sem nome. */
  private ditoNaChamada(
    c: { id_condominio: number },
    b: { nome?: unknown; documento?: unknown } | null | undefined,
  ): { idCondominio: number; nome: string; documento: string | null } | null {
    // Desencontros 12/12: o bloqueio de "João Batista Lima" pega "Seu João Batista Lima".
    const dito = textoOpcional(b?.nome);
    const nome = dito ? semTratamento(dito) : null;
    return nome ? { idCondominio: c.id_condominio, nome, documento: documentoFalado(textoOpcional(b?.documento)).texto } : null;
  }

  /** Algum pedido desta chamada foi negado pelo morador (Ruling 11/12, I1). */
  private async moradorAutorizou(idChamada: number): Promise<boolean> {
    const autorizado = await this.prisma.interfone_Pedidos.findFirst({ where: { id_chamada: idChamada, estado: 'autorizado' }, select: { id: true } });
    return !!autorizado;
  }

  private async moradorNegou(idChamada: number): Promise<boolean> {
    const negado = await this.prisma.interfone_Pedidos.findFirst({ where: { id_chamada: idChamada, estado: 'negado' }, select: { id: true } });
    return !!negado;
  }

  /**
   * Marca, para o sem_resposta, que o morador foi tocado ou que não deu para falar com ele. Falha só
   * loga: a marca não pode impedir o toque, gravar quem tocou nem conferir as recusas (M1, 11/12).
   */
  private async marcarMorador(idChamada: number, marca: 'tocado' | 'sem_contato' | 'sem_resposta'): Promise<void> {
    await this.estadoComp
      .definir(`interfone:ia:morador_${marca}:${idChamada}`, true, USOS_VALIDADE_MS)
      .catch((e) => this.logger.warn(`[ia] chamada ${idChamada}: marca morador_${marca} não gravou: ${(e as Error)?.message ?? e}`));
  }

  /**
   * Esta chamada de emergência ainda ignora a preferência (LIMITE_EMERGENCIA_SEM_PREFERENCIA): já é uma
   * das chamadas contadas na janela do condomínio, ou ainda cabe uma. Só confere; quem conta é
   * contarEmergencia, depois da rodada gravada. Janela fixa a partir da 1ª chamada, no relógio do
   * serviço. Estado com erro → true (na dúvida, o socorro toca todos).
   */
  private async emergenciaDentroDoLimite(idCondominio: number, idChamada: number): Promise<boolean> {
    try {
      const e = await this.estadoComp.obter<{ em: number; ids: number[] }>(`interfone:ia:emergencia:${idCondominio}`);
      const ids = this.chamadasDaJanela(e?.valor);
      return ids.includes(idChamada) || ids.length < LIMITE_EMERGENCIA_SEM_PREFERENCIA.chamadas;
    } catch (err) {
      this.logger.warn(`[ia] limite de emergência do condomínio ${idCondominio} não conferiu: ${(err as Error)?.message ?? err}`);
      return true;
    }
  }

  /**
   * Põe a chamada na janela do condomínio (uma vez por chamada). Duas chamadas ao mesmo tempo podem
   * passar do limite por uma — é suave: nunca bloqueia o socorro. Falha só loga.
   */
  private async contarEmergencia(idCondominio: number, idChamada: number): Promise<void> {
    const chave = `interfone:ia:emergencia:${idCondominio}`;
    const { janelaMs } = LIMITE_EMERGENCIA_SEM_PREFERENCIA;
    const ttl = janelaMs + 60_000;
    const agora = this.agora();
    try {
      for (let i = 0; i < 5; i++) {
        const e = await this.estadoComp.obter<{ em: number; ids: number[] }>(chave);
        if (!e) {
          if (await this.estadoComp.criarSeAusente(chave, { em: agora, ids: [idChamada] }, ttl)) return;
          continue;
        }
        const ids = this.chamadasDaJanela(e.valor);
        if (ids.includes(idChamada)) return;
        const para = ids.length ? { em: Number(e.valor.em), ids: [...ids, idChamada] } : { em: agora, ids: [idChamada] };
        if (await this.estadoComp.substituirSe(chave, e.valor, para, ttl)) return;
      }
    } catch (err) {
      this.logger.warn(`[ia] limite de emergência do condomínio ${idCondominio} não contou: ${(err as Error)?.message ?? err}`);
    }
  }

  private chavesDoPlantao(c: ChamadaCarregada): { facial: string; condominio: string; chamada: string } {
    const hora = Math.floor(this.agora() / HORA_MS);
    return {
      facial: `interfone:ia:plantao:facial:${c.id_facial ?? 0}:${hora}`,
      condominio: `interfone:ia:plantao:condominio:${c.id_condominio}:${hora}`,
      chamada: `interfone:ia:plantao:contada:${c.id}`,
    };
  }

  /**
   * C03: esta chamada ainda pode tocar o plantão fora da emergência? Já contada → sim (as rodadas dela não
   * gastam de novo). Senão, o facial e o condomínio abaixo do teto da hora. Acima, registra no console uma
   * vez por facial e hora (sem push nem e-mail) e loga sem nomes. Estado com erro → sim (não derruba o plantão).
   */
  private async plantaoDentroDoTeto(c: ChamadaCarregada): Promise<boolean> {
    const k = this.chavesDoPlantao(c);
    const lim = this.limitePlantaoPorHora;
    try {
      if (await this.estadoComp.obter(k.chamada)) return true;
      const usado = async (chave: string) => Number((await this.estadoComp.obter<number>(chave))?.valor) || 0;
      if ((await usado(k.facial)) < lim.facial && (await usado(k.condominio)) < lim.condominio) return true;
    } catch (e) {
      this.logger.warn(`[ia] chamada ${c.id}: teto do plantão não conferido (${(e as Error)?.message ?? e}) — segue`);
      return true;
    }
    this.logger.warn(`[ia] chamada ${c.id}: teto por hora do plantão (facial ${c.id_facial ?? '-'}, condomínio ${c.id_condominio}) — sem toque`);
    const alertas = this.alertas;
    const primeira = await adquirirJanela(this.estadoComp, `${k.facial}:aviso`, this.agora(), HORA_MS).catch(() => false);
    if (alertas && primeira) {
      this.nucleo.emSegundoPlano(`teto do plantão na chamada ${c.id}`, () => alertas.alertar(c, { motivo: MOTIVO_TETO_PLANTAO, tipo: 'ia_suspeita', soConsole: true }));
    }
    return false;
  }

  /** C03: conta a chamada no teto da hora (uma vez por chamada, depois da rodada gravada). Falha só loga. */
  private async contarPlantao(c: ChamadaCarregada): Promise<void> {
    const k = this.chavesDoPlantao(c);
    try {
      if (!(await this.estadoComp.criarSeAusente(k.chamada, true, USOS_VALIDADE_MS))) return;
      await this.estadoComp.somar(k.facial, 1, HORA_MS);
      await this.estadoComp.somar(k.condominio, 1, HORA_MS);
    } catch (e) {
      this.logger.warn(`[ia] chamada ${c.id}: teto do plantão não contou: ${(e as Error)?.message ?? e}`);
    }
  }

  /** As chamadas contadas na janela ainda aberta (janela vencida → nenhuma). */
  private chamadasDaJanela(v: { em: number; ids: number[] } | undefined): number[] {
    if (!v || this.agora() - Number(v.em) >= LIMITE_EMERGENCIA_SEM_PREFERENCIA.janelaMs) return [];
    return Array.isArray(v.ids) ? v.ids : [];
  }

  // ─────────────────────────────────────────── tirar_foto

  /**
   * Foto do rosto de quem está no portão para o cadastro (InterfoneFotoService.fotoDoRosto: novo
   * snapshot do facial, conferido; aprovado vira a foto da chamada). À IA só volta `ok` ou o motivo
   * — nunca imagem, caixa ou erro técnico.
   */
  async foto(id: number): Promise<RespostaFotoIa> {
    const c = await this.naIa(id);
    await this.contar(c.id, 'foto');
    // Auditoria M2 (01/12): depois do aviso ao morador, a foto do pedido é a que ele viu e vai aprovar —
    // nenhuma foto nova (outra pessoa pode estar na frente da câmera). Pedido negado ou expirado libera.
    if (await this.pedidoEmAndamento(c.id)) {
      this.logger.warn(`Interfone: tirar_foto recusado na chamada ${c.id} — pedido ao morador em andamento (a foto do pedido fica).`);
      return { ok: false, motivo: 'pedido_em_andamento' };
    }
    if (!this.fotos) return { ok: false, motivo: 'sem_camera' };
    try {
      const r = await this.fotos.fotoDoRosto(c.id);
      if (r?.ok === true) return { ok: true };
      const motivo = (r as { motivo?: unknown })?.motivo;
      return { ok: false, motivo: typeof motivo === 'string' && MOTIVOS_FOTO.has(motivo) ? (motivo as any) : 'falhou' };
    } catch (e: any) {
      this.logger.warn(`Interfone: tirar_foto da chamada ${c.id} falhou: ${e?.message ?? e}`);
      return { ok: false, motivo: 'falhou' };
    }
  }

  /** Pedido pendente ou autorizado na chamada? Banco com erro: sim (na dúvida, nenhuma foto nova). */
  private async pedidoEmAndamento(idChamada: number): Promise<boolean> {
    try {
      const p = await this.prisma.interfone_Pedidos.findFirst({
        where: { id_chamada: idChamada, estado: { in: ['pendente', 'autorizado'] } },
        select: { id: true },
      });
      return !!p;
    } catch (e: any) {
      this.logger.warn(`Interfone: pedidos da chamada ${idChamada} não conferidos antes do tirar_foto: ${e?.message ?? e}`);
      return true;
    }
  }

  // ─────────────────────────────────────────── perguntar_condominio / alertar_sindico

  /**
   * Dúvida sobre o condomínio, pelos documentos (`ChatIaService.responderPortaria`: só
   * `documento`, sem nomes, até 6 s). Depois da guarda, nunca lança: falha → frase padrão.
   */
  async pergunta(id: number, pergunta: unknown): Promise<{ resposta: string }> {
    const texto = textoObrigatorio(pergunta, 'pergunta');
    const c = await this.naIa(id);
    await this.contar(c.id, 'pergunta');
    const perguntas = this.perguntas;
    if (!perguntas) return { resposta: SEM_RESPOSTA };
    try {
      return { resposta: (await perguntas.responderPortaria(c.id_condominio, texto)) || SEM_RESPOSTA };
    } catch (e) {
      this.logger.error(`[ia] dúvida da chamada ${c.id} sem resposta: ${(e as Error)?.message ?? e}`);
      return { resposta: SEM_RESPOSTA };
    }
  }

  /**
   * Alerta ao síndico pedido pela IA (urgente → `ia_urgente`, senão `ia_suspeita`). Espera o
   * serviço de alertas (cotas por tipo, registro e o primeiro aviso confirmado, até 3 s desde o
   * início) e responde `{ ok: true }` só quando ele entregou; senão `{ ok: false, motivo }`, e a
   * IA não diz ao visitante que avisou. Depois da guarda, nunca lança.
   */
  async alerta(id: number, b: { motivo?: unknown; urgente?: unknown } | null | undefined): Promise<RespostaAlertaIa> {
    const motivo = textoObrigatorio(b?.motivo, 'motivo');
    if (typeof b?.urgente !== 'boolean') throw invalido('urgente');
    const c = await this.naIa(id);
    await this.contar(c.id, 'alerta');
    const tipo: TipoAlertaIa = b.urgente ? 'ia_urgente' : 'ia_suspeita';
    const alertas = this.alertas;
    if (!alertas) {
      this.logger.error(`[ia] alerta ${tipo} da chamada ${c.id} sem serviço de alertas.`);
      return { ok: false, motivo: 'sem_destino' };
    }
    try {
      const r = await alertas.alertar(c, { motivo, tipo });
      return r.entregue ? { ok: true } : { ok: false, motivo: r.motivo };
    } catch (e) {
      this.logger.error(`[ia] alerta ${tipo} da chamada ${c.id} falhou: ${(e as Error)?.message ?? e}`);
      return { ok: false, motivo: 'falha' };
    }
  }

  // ─────────────────────────────────────────── fim

  /**
   * Relatório do agente no fim da conversa: grava uma vez só (o segundo `fim` é ignorado) o resumo
   * (sem telefone/documento), a transcrição, a classificação e as métricas; quando o resultado foi
   * da IA, a chamada fica como atendida pela "Portaria virtual". Suspeita → alerta `ia_suspeita`;
   * erro → alerta `ia_indisponivel` + métrica `IaPortaoFalha`; sempre `IaPortaoMinutos` e
   * `IaPortaoCustoUsd`; e `interfone:ia { id, fim, resumo }` na central. Só para chamada que passou
   * pela IA (qualquer estado: o `encerrada` pode ter chegado antes).
   */
  async fim(id: number, b: FimIaEntrada | null | undefined): Promise<{ ok: true }> {
    const c = await this.nucleo.carregar(id);
    if (!c) throw new NotFoundException('Chamada não encontrada.');
    if (!c.ia_iniciada_em) throw foraDaIa();
    const resumo = limparResumo(b?.resumo);
    const classificacao = typeof b?.classificacao === 'string' && CLASSIFICACOES.includes(b.classificacao) ? b.classificacao : null;
    const motivoFim = typeof b?.motivo_fim === 'string' && MOTIVOS_FIM.includes(b.motivo_fim) ? b.motivo_fim : null;
    const metricas = limparMetricas(b?.metricas);
    const w = await this.prisma.interfone_Chamadas.updateMany({
      // A transcrição sempre é gravada (no mínimo "[]"): é ela que marca "fim já recebido".
      where: { id: c.id, ia_resumo: null, ia_transcricao: null },
      data: {
        ia_resumo: resumo,
        ia_transcricao: JSON.stringify(limparTranscricao(b?.transcricao)),
        ia_classificacao: classificacao,
        ia_metricas: metricas ? JSON.stringify(metricas) : null,
      },
    });
    if (w.count !== 1) return { ok: true };
    // Resultado da IA (não do morador que entrou, nem da falha): "atendida pela Portaria virtual".
    if (motivoFim !== 'morador' && motivoFim !== 'erro') {
      await this.prisma.interfone_Chamadas.updateMany({
        where: { id: c.id, atendida_por_tipo: null },
        data: { atendida_por_tipo: 'ia', atendida_por_nome: PORTARIA_VIRTUAL_NOME },
      });
    }
    if (classificacao === 'suspeita') this.alertar(c, { motivo: resumo ?? MOTIVO_SUSPEITA, tipo: 'ia_suspeita' });
    if (motivoFim === 'erro') this.alertar(c, { motivo: MOTIVO_FALHA, tipo: 'ia_indisponivel' });
    this.metricas(c, metricas, motivoFim === 'erro');
    // Cota diária de minutos da IA por condomínio (frente INFRA): soma em segundo plano. Revisão da integração
    // (12/12): o teto do facial na hora (C25) recebe só a conversa que terminou sem unidade — o perfil do
    // trote (o pedido exige a unidade); entrega e visita do pico ficam só na cota do dia.
    const noTetoDoFacial = c.id_apartamento == null ? c.id_facial : null;
    this.nucleo.emSegundoPlano(`minutos de IA da chamada ${c.id}`, () => this.nucleo.somarMinutosIa(c.id_condominio, metricas?.['duracao_s'], noTetoDoFacial));
    this.realtime?.emitirCentral('interfone:ia', { id: c.id, fim: true, resumo });
    return { ok: true };
  }

  // ─────────────────────────────────────────── apoio

  /** Alerta do `fim` em segundo plano (nunca atrasa a resposta ao serviço de voz). */
  private alertar(c: ChamadaCarregada, entrada: { motivo: string; tipo: TipoAlertaIa }): void {
    const alertas = this.alertas;
    if (!alertas) {
      this.logger.warn(`[ia] alerta ${entrada.tipo} da chamada ${c.id} sem serviço de alertas.`);
      return;
    }
    this.nucleo.emSegundoPlano(`alerta ${entrada.tipo} da chamada ${c.id}`, () => alertas.alertar(c, entrada));
  }

  /** Métricas EMF (CloudWatch, `Prestare/Interfone`): minutos e custo sempre; falha no erro. */
  private metricas(c: ChamadaCarregada, m: Record<string, unknown> | null, falhou: boolean): void {
    const minutos = Math.round(((numero(m?.['duracao_s']) ?? 0) / 60) * 1000) / 1000;
    const custo = numero(m?.['custo_usd']) ?? 0;
    const nomes = [
      { Name: 'IaPortaoMinutos', Unit: 'None' },
      { Name: 'IaPortaoCustoUsd', Unit: 'None' },
      ...(falhou ? [{ Name: 'IaPortaoFalha', Unit: 'Count' }] : []),
    ];
    console.log(
      JSON.stringify({
        _aws: { Timestamp: this.agora(), CloudWatchMetrics: [{ Namespace: 'Prestare/Interfone', Dimensions: [[]], Metrics: nomes }] },
        IaPortaoMinutos: minutos,
        IaPortaoCustoUsd: custo,
        ...(falhou ? { IaPortaoFalha: 1 } : {}),
        condominio: c.id_condominio,
        chamada: c.id,
      }),
    );
  }
}
