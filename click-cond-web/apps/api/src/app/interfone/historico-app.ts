/**
 * Histórico do interfone no app do morador (redesenho 30/11, contrato interfone-app-contrato.md):
 * o que cada chamada vira na lista — título, origem (ícone), frase do estado, tom e o selo de não
 * atendida. Puro (sem banco): o serviço junta a chamada, o último pedido do portão e o que a
 * abertura gravou (Acessos_Facial) e chama `enriquecerChamada`.
 *
 * LGPD: nada da IA (resumo, transcrição) entra aqui; só nome, motivo, tipo, quem atendeu e o portão.
 */
import { nomeProprio } from './nome-falado';
import { motivoComSelo } from './selo-convite';

export type OrigemHistorico = 'facial' | 'portaria_virtual' | 'portaria' | 'voce_portaria' | 'voce_portao' | 'entrega';
export type TomHistorico = 'ok' | 'alerta' | 'neutro';

/** O morador liga para o facial do condomínio pelo app (contrato item 5). */
export const TIPO_UNIDADE_FACIAL = 'unidade_facial';

export interface ChamadaHistorico {
  id: number;
  tipo: string;
  estado: string;
  resultado: string | null;
  created_at: Date;
  atendida_em?: Date | null;
  atendida_por_tipo?: string | null;
  atendida_por_id?: number | null;
  atendida_por_nome?: string | null;
  encerrada_em?: Date | null;
  foto?: string | null;
  porta_aberta_em?: Date | null;
  porta_aberta_por_nome?: string | null;
  recusas?: string | null;
  ia_iniciada_em?: Date | null;
  ia_chamando_em?: Date | null;
}

export interface PedidoHistorico {
  id: number;
  id_chamada: number;
  nome_falado: string | null;
  motivo: string | null;
  tipo: string | null;
  empresa: string | null;
  estado: string;
  respondido_por_id: number | null;
  respondido_por_nome: string | null;
  id_visita: number | null;
  /** C16: o selo "convite de hoje" calculado pelo servidor (1/0). */
  esperado_hoje?: number | null;
}

/** Evento de abertura gravado com a chamada (Acessos_Facial.id_chamada). */
export interface AcessoHistorico {
  tipo_pessoa: string | null;
  id_visita: number | null;
}

/** Visita da unidade ligada à chamada (pelo pedido ou pela abertura). */
export interface VisitaHistorico {
  id: number;
  nome: string | null;
  /** A pessoa entrou pelo PIN/rosto do convite depois de o pedido ser criado. */
  entrou_pelo_convite?: boolean;
}

export interface ExtrasHistorico {
  titulo: string;
  origem: OrigemHistorico;
  estado_rotulo: string;
  estado_tom: TomHistorico;
  nao_atendida: boolean;
  /** ISO 8601 UTC. */
  porta_aberta_em: string | null;
  motivo: string | null;
  empresa: string | null;
  id_visita: number | null;
  pode_cadastrar: boolean;
  duracao_s: number | null;
}

const TIPOS_FACIAL = ['facial_unidade', 'facial_portaria'];
const TIPOS_PORTARIA = ['unidade_portaria', 'portaria_unidade'];

function primeiroNome(nome: string | null | undefined): string | null {
  const p = String(nome ?? '').trim().split(/\s+/)[0];
  return p ? p : null;
}

function lerIds(json: string | null | undefined): number[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((n) => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
}

function rotuloDoTipo(tipo: string): string {
  if (tipo === TIPO_UNIDADE_FACIAL) return 'Portão (você ligou)';
  if (TIPOS_PORTARIA.includes(tipo)) return 'Portaria';
  return 'Portão';
}

/** "Você ..." quando foi o próprio morador; senão o primeiro nome de quem foi (ou "Morador"). */
function quem(ehVoce: boolean, nome: string | null | undefined, verbo: string): string {
  if (ehVoce) return `Você ${verbo}`;
  return `${primeiroNome(nome) ?? 'Morador'} ${verbo}`;
}

/**
 * Auditoria 12/12 (C15, LGPD Art. 6º, III — minimização): quem atendeu e quem abriu, como o app do
 * morador `uid` recebe. Porteiro, operador da central (funcionário que atende vários condomínios),
 * responsável de plantão e outro morador: só o primeiro nome — a mesma regra que a central já usa na
 * direção contrária (nomesDoHistorico). Inteiros só o próprio morador e o rótulo da portaria virtual.
 * A coluna de quem abriu não guarda o papel: é o próprio morador quando bate com o nome dele como quem
 * atendeu ou como quem autorizou o pedido da unidade. O nome completo fica no console e na auditoria.
 */
export function nomesParaApp(
  c: Pick<ChamadaHistorico, 'atendida_por_tipo' | 'atendida_por_id' | 'atendida_por_nome' | 'porta_aberta_por_nome'>,
  uid: number,
  pedido?: Pick<PedidoHistorico, 'estado' | 'respondido_por_id' | 'respondido_por_nome'> | null,
): { atendida_por_nome: string | null; porta_aberta_por_nome: string | null } {
  const atendeu = c.atendida_por_nome ?? null;
  const abriu = c.porta_aberta_por_nome ?? null;
  const atendeuEuMesmo = c.atendida_por_tipo === 'morador' && c.atendida_por_id === uid;
  const inteiroAtendeu = atendeuEuMesmo || c.atendida_por_tipo === 'ia';
  const autorizeiEu = pedido?.estado === 'autorizado' && pedido.respondido_por_id === uid;
  const abriEuMesmo = abriu !== null && ((atendeuEuMesmo && abriu === atendeu) || (autorizeiEu && abriu === (pedido?.respondido_por_nome ?? null)));
  return {
    atendida_por_nome: inteiroAtendeu ? atendeu : primeiroNome(atendeu),
    porta_aberta_por_nome: abriEuMesmo ? abriu : primeiroNome(abriu),
  };
}

/**
 * Os campos novos de um item do histórico, do ponto de vista do morador `uid`.
 * `pedido`: o último pedido do portão da chamada; `acessos`: as aberturas gravadas com ela;
 * `visita`: a visita da UNIDADE ligada à chamada (outra unidade não entra).
 */
export function enriquecerChamada(
  c: ChamadaHistorico,
  uid: number,
  ctx: { pedido?: PedidoHistorico | null; acessos?: AcessoHistorico[]; visita?: VisitaHistorico | null } = {},
): ExtrasHistorico {
  const pedido = ctx.pedido ?? null;
  const acessos = ctx.acessos ?? [];
  const visita = ctx.visita ?? null;
  const ehFacial = TIPOS_FACIAL.includes(c.tipo);
  const entrega = ehFacial && (pedido?.tipo === 'entrega' || acessos.some((a) => a.tipo_pessoa === 'entregador'));

  let origem: OrigemHistorico;
  if (c.tipo === TIPO_UNIDADE_FACIAL) origem = 'voce_portao';
  else if (c.tipo === 'unidade_portaria') origem = 'voce_portaria';
  else if (c.tipo === 'portaria_unidade') origem = 'portaria';
  else if (entrega) origem = 'entrega';
  else if (c.ia_iniciada_em) origem = 'portaria_virtual';
  else origem = 'facial';

  // Título: o nome do visitante (cadastro da visita aberta pela chamada, ou o dito no pedido).
  const nomeVisita = String(visita?.nome ?? '').trim();
  const nomePedido = nomeProprio(String(pedido?.nome_falado ?? ''));
  const nomeVisitante = ehFacial ? nomeVisita || nomePedido : '';
  const titulo = nomeVisitante || (entrega ? 'Entrega' : rotuloDoTipo(c.tipo));

  const portaAberta = c.porta_aberta_em ?? null;
  const atendidaPorMorador = c.atendida_por_tipo === 'morador';
  const atendidaPorMim = atendidaPorMorador && c.atendida_por_id === uid;
  const recusou = lerIds(c.recusas).includes(uid);

  let rotulo: string;
  let tom: TomHistorico;
  let naoAtendida = false;

  if (c.estado !== 'encerrada') {
    rotulo = 'Em andamento';
    tom = 'neutro';
  } else if (c.tipo === TIPO_UNIDADE_FACIAL) {
    // O morador ligou para o portão: abriu, viu (o facial atendeu) ou não completou.
    if (portaAberta) [rotulo, tom] = ['Você abriu', 'ok'];
    else if (c.resultado === 'atendida_morador' || c.atendida_em) [rotulo, tom] = ['Você viu o portão', 'neutro'];
    else if (c.resultado === 'cancelada') [rotulo, tom] = ['Desligou antes de atender', 'neutro'];
    else if (c.resultado === 'falha') [rotulo, tom] = ['Falhou', 'alerta'];
    else [rotulo, tom] = ['Não atendida', 'neutro'];
  } else if (c.tipo === 'unidade_portaria') {
    // O morador ligou para a portaria.
    if (c.resultado === 'atendida_portaria' || c.resultado === 'atendida_central') [rotulo, tom] = ['Portaria atendeu', 'ok'];
    else if (c.resultado === 'cancelada') [rotulo, tom] = ['Desligou antes de atender', 'neutro'];
    // Sem atender e sem fim normal: o console caiu / não havia porteiro para pegar a ligação.
    else if (c.resultado === 'falha') [rotulo, tom] = ['Falhou: portaria offline', 'alerta'];
    else [rotulo, tom] = ['Não atendida', 'alerta'];
  } else {
    // Alguém chamou a unidade (facial, portaria virtual ou a portaria).
    const pedidoAutorizado = pedido?.estado === 'autorizado';
    const pedidoNegado = pedido?.estado === 'negado';
    const pedidoPorMim = !!pedido && pedido.respondido_por_id === uid;
    if (portaAberta) {
      if (pedidoAutorizado) [rotulo, tom] = [quem(pedidoPorMim, pedido?.respondido_por_nome, 'autorizou'), 'ok'];
      else if (atendidaPorMorador) [rotulo, tom] = [quem(atendidaPorMim, c.porta_aberta_por_nome ?? c.atendida_por_nome, 'abriu'), 'ok'];
      else [rotulo, tom] = ['Portaria abriu', 'ok'];
    } else if (pedidoAutorizado && visita?.entrou_pelo_convite) {
      [rotulo, tom] = ['A IA abriu com seu convite', 'ok'];
    } else if (pedidoAutorizado) {
      [rotulo, tom] = [quem(pedidoPorMim, pedido?.respondido_por_nome, 'autorizou'), 'ok'];
    } else if (pedidoNegado) {
      [rotulo, tom] = [pedidoPorMim ? 'Você recusou' : quem(false, pedido?.respondido_por_nome, 'recusou'), 'neutro'];
    } else if (atendidaPorMorador) {
      [rotulo, tom] = [atendidaPorMim ? 'Você atendeu' : quem(false, c.atendida_por_nome, 'atendeu'), 'ok'];
    } else if (c.resultado === 'atendida_portaria' || c.resultado === 'atendida_central') {
      [rotulo, tom] = ['Portaria atendeu', 'ok'];
    } else if (c.resultado === 'recusada' || recusou) {
      [rotulo, tom] = [recusou ? 'Você recusou' : 'Recusada', 'neutro'];
    } else if (c.resultado === 'cancelada') {
      [rotulo, tom] = ['Desligou antes de atender', 'neutro'];
    } else if (c.resultado === 'falha') {
      [rotulo, tom] = ['Falhou', 'alerta'];
    } else {
      // Tocou para a unidade (facial direto, portaria ligando, ou a IA chamou o morador) e ninguém
      // atendeu nem abriu. A IA que só conversou sem chamar o morador não tocou na unidade.
      const tocouNaUnidade = c.tipo === 'facial_unidade' || c.tipo === 'portaria_unidade' || !!c.ia_chamando_em;
      if (tocouNaUnidade) {
        [rotulo, tom] = ['Não atendida', 'alerta'];
        naoAtendida = true;
      } else {
        [rotulo, tom] = ['Portaria virtual atendeu', 'neutro'];
      }
    }
  }

  const idVisita = visita?.id ?? null;
  const duracao =
    c.atendida_em && c.encerrada_em ? Math.max(0, Math.round((c.encerrada_em.getTime() - c.atendida_em.getTime()) / 1000)) : null;

  return {
    titulo,
    origem,
    estado_rotulo: rotulo,
    estado_tom: tom,
    nao_atendida: naoAtendida,
    porta_aberta_em: portaAberta ? portaAberta.toISOString() : null,
    // C16 (12/12): o app das lojas não lê esperado_hoje — o selo do servidor vai no motivo exibido.
    motivo: ehFacial ? motivoComSelo(String(pedido?.motivo ?? ''), pedido?.esperado_hoje === 1) : null,
    empresa: entrega ? (String(pedido?.empresa ?? '').trim() || null) : null,
    id_visita: idVisita,
    // Tem nome ou foto do visitante, mas nenhum cadastro saiu da chamada (entrega não se cadastra).
    pode_cadastrar: ehFacial && !entrega && idVisita === null && (!!nomeVisitante || !!c.foto) && c.estado === 'encerrada',
    duracao_s: duracao,
  };
}
