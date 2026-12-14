import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';
import { TOLERANCIA_JANELA_MS } from '../common/janela-visita';
import { diaPermitido, diaSemanaBrt } from '../facial/escolha-visita.util';
import { horaBrasiliaHHMM } from './interfone.service';
import { normalizarDocumento } from './documento-falado';

/**
 * Quem a unidade espera hoje: convites liberados e entregas. Usado pelo contexto do operador da
 * central (nomes e horários) e pela portaria virtual (`ia/esperado`, que só diz se bate — nunca
 * devolve nomes nem horários).
 */
export interface EsperadoHoje {
  nome: string;
  /** HH:MM (Brasília) do início da visita ou da previsão da entrega; null sem hora no dia. */
  horario: string | null;
  tipo: 'convite' | 'entrega';
}

/** Entrega ainda por acontecer (delivery_atendimentos.status). */
export const STATUS_ENTREGA_ESPERADA = ['AGENDADA', 'CHEGOU', 'AGUARDANDO_AUTORIZACAO'];
export const ESPERADOS_MAX = 20;

/** O pedaço do Prisma que a consulta usa (o PrismaService real ou o banco falso dos testes). */
type PrismaEsperados = {
  visitas: { findMany(a: unknown): Promise<any[]> };
  visitantes: { findMany(a: unknown): Promise<any[]> };
  deliveryAtendimentos: { findMany(a: unknown): Promise<any[]> };
};

/**
 * Esperado com o documento normalizado do convite (Pessoa da visita ou visitante antigo; null na
 * entrega ou sem documento). Só para a portaria virtual conferir, por dentro da API, o documento
 * que o visitante disse — nunca sai da API (nem para a IA, nem para o console da central).
 */
export interface EsperadoParaConferir extends EsperadoHoje {
  documento: string | null;
  /**
   * Convite: agora está dentro de [data_hora_inicio, data_hora_termino + TOLERANCIA_JANELA_MS] (o
   * QR Code/PIN abre no leitor); false = convite de hoje ainda fora do horário (bancada 29/11: começa 16:57, ligou
   * 16:01). Entrega: sempre true (não tem janela).
   */
  no_horario: boolean;
  /**
   * Convite que ainda vai começar hoje (agora < início). Rodada 2 (revisão M2): fora do horário por
   * já ter terminado não é "ainda não está no horário". Entrega: sempre false.
   */
  antes_do_inicio: boolean;
  /**
   * 14/12 (spec 2026-12-14-ia-convite-pin): o PIN do convite (codigo_acesso), só em dígitos — a portaria virtual
   * confere o PIN que o convidado disse. Nunca sai da API. Entrega ou sem PIN: null.
   */
  pin: string | null;
  /** Revisão 14/12: a Visita do convite (a foto do PIN certo vai só para ela); cadastro antigo e entrega: null. */
  id_visita: number | null;
}

/**
 * Convites (Visitas e o cadastro antigo de Visitantes) e entregas de hoje para a unidade. Convite
 * só liberado (pendente, negado ou revogado não entra) e, se recorrente, só no dia da semana de
 * hoje (Brasília). Sem documento: é o que vai para o contexto do operador da central.
 */
export async function esperadosHoje(prisma: PrismaEsperados, idApartamento: number, agoraMs: number): Promise<EsperadoHoje[]> {
  return (await consultar(prisma, idApartamento, agoraMs, false)).map(({ nome, horario, tipo }) => ({ nome, horario, tipo }));
}

/** Os mesmos esperados de hoje com o documento de cada convite (ver EsperadoParaConferir). */
export function esperadosHojeParaConferir(prisma: PrismaEsperados, idApartamento: number, agoraMs: number): Promise<EsperadoParaConferir[]> {
  return consultar(prisma, idApartamento, agoraMs, true);
}

/** A consulta; o documento só é pedido ao banco quando `comDocumento`. */
async function consultar(prisma: PrismaEsperados, idApartamento: number, agoraMs: number, comDocumento: boolean): Promise<EsperadoParaConferir[]> {
  const { inicio, fim } = intervaloHojeBrasilia(new Date(agoraMs));
  const hoje = { diaSemana: diaSemanaBrt(agoraMs) };
  const doDia = [
    { data_hora_inicio: { gte: inicio, lte: fim } },
    { data_hora_inicio: { lte: fim }, data_hora_termino: { gte: inicio } },
  ];
  const janela = { bloqueado: 0, liberado: 1, data_saida: null, OR: doDia };
  // Visitas: a longa que já saiu e segue liberada com término no futuro (mesmo PIN, volta) também
  // é esperada (onda DADOS, item 4) — `data_saida` preenchido não a tira da lista.
  const janelaVisitas = {
    bloqueado: 0,
    liberado: 1,
    AND: [{ OR: [{ data_saida: null }, { data_hora_termino: { gt: new Date(agoraMs) } }] }, { OR: doDia }],
  };
  const [visitas, antigos, entregas] = await Promise.all([
    prisma.visitas.findMany({
      where: { id_apartamento: idApartamento, ...janelaVisitas },
      select: { data_hora_inicio: true, data_hora_termino: true, dias_semana: true, ...(comDocumento ? { id: true, codigo_acesso: true } : {}), pessoa: { select: { nome: true, ...(comDocumento ? { doc_identificacao: true } : {}) } } },
      take: ESPERADOS_MAX,
    }),
    prisma.visitantes.findMany({
      where: { id_apartamento: idApartamento, ...janela },
      select: { nome: true, data_hora_inicio: true, data_hora_termino: true, dias_semana: true, ...(comDocumento ? { doc_identificacao: true, codigo_acesso: true } : {}) },
      take: ESPERADOS_MAX,
    }),
    prisma.deliveryAtendimentos.findMany({
      where: {
        id_apartamento: idApartamento,
        status: { in: STATUS_ENTREGA_ESPERADA },
        OR: [{ previsao_em: { gte: inicio, lte: fim } }, { previsao_em: null, created_at: { gte: inicio, lte: fim } }],
      },
      select: { estabelecimento: true, previsao_em: true },
      take: ESPERADOS_MAX,
    }),
  ]);
  // Hora só quando cai no dia (visita de vários dias que começou antes: sem hora).
  const hora = (d: Date | null | undefined) => (d && d >= inicio && d <= fim ? horaBrasiliaHHMM(d) : null);
  // Dentro da janela em que o PIN abre: a partir do início exato até o término mais a tolerância do
  // portão (TOLERANCIA_JANELA_MS, a mesma do leitor). Sem início ou sem término: aberto daquele lado.
  const noHorario = (v: { data_hora_inicio?: Date | null; data_hora_termino?: Date | null }) =>
    (!v.data_hora_inicio || new Date(v.data_hora_inicio).getTime() <= agoraMs) &&
    (!v.data_hora_termino || agoraMs <= new Date(v.data_hora_termino).getTime() + TOLERANCIA_JANELA_MS);
  const antesDoInicio = (v: { data_hora_inicio?: Date | null }) => !!v.data_hora_inicio && agoraMs < new Date(v.data_hora_inicio).getTime();
  const doc = (d: unknown) => (comDocumento && typeof d === 'string' ? normalizarDocumento(d) : null);
  // Revisão 14/12: só código de números (com espaço, ponto ou traço); com letras nunca vira PIN tirando as letras.
  const pin = (p: unknown) => {
    if (!comDocumento || typeof p !== 'string' || !/^[\d\s.-]+$/.test(p.trim())) return null;
    return p.replace(/\D/g, '') || null;
  };
  const lista: EsperadoParaConferir[] = [
    ...visitas.filter((v) => diaPermitido(v, hoje)).map((v) => ({ nome: String(v.pessoa?.nome ?? '').trim(), horario: hora(v.data_hora_inicio), tipo: 'convite' as const, documento: doc(v.pessoa?.doc_identificacao), no_horario: noHorario(v), antes_do_inicio: antesDoInicio(v), pin: pin(v.codigo_acesso), id_visita: comDocumento && Number.isInteger(v.id) ? v.id : null })),
    ...antigos.filter((v) => diaPermitido(v, hoje)).map((v) => ({ nome: String(v.nome ?? '').trim(), horario: hora(v.data_hora_inicio), tipo: 'convite' as const, documento: doc(v.doc_identificacao), no_horario: noHorario(v), antes_do_inicio: antesDoInicio(v), pin: pin(v.codigo_acesso), id_visita: null })),
    ...entregas.map((e) => ({ nome: String(e.estabelecimento ?? '').trim() || 'Entrega', horario: hora(e.previsao_em), tipo: 'entrega' as const, documento: null, no_horario: true, antes_do_inicio: false, pin: null, id_visita: null })),
  ].filter((x) => x.nome);
  lista.sort((a, b) => {
    if (a.horario !== b.horario) {
      if (a.horario === null) return 1;
      if (b.horario === null) return -1;
      return a.horario < b.horario ? -1 : 1;
    }
    return a.nome.localeCompare(b.nome, 'pt-BR');
  });
  return lista.slice(0, ESPERADOS_MAX).map((x) => ({ ...x, nome: x.nome.slice(0, 120) }));
}
