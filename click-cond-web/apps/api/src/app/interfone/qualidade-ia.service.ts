import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ehResponsavelDaChamada } from './interfone.service';

/*
 * Painel de qualidade da IA no CRM (portaria autônoma, 11/12): quanto a IA resolve sozinha, quanto
 * passa para gente, pedidos ao morador, responsáveis de plantão, custo, latência e eco do meio-duplex.
 * LGPD: só contagens e médias — nunca nome de visitante, CPF, transcrição ou nome de responsável
 * (nem o select puxa essas colunas).
 */

export interface QualidadeIaResumo {
  chamadas_ia: number;
  resolvidas_ia: number;
  atendidas_por_humano: number;
  abandonos: number;
  pedidos: { total: number; autorizados: number; negados: number; expirados: number; pendentes: number };
  tempo_medio_decisao_s: number | null;
  responsavel: {
    chamadas: number;
    atendidas: number;
    por_motivo: { emergencia: number; condominio: number; sem_resposta: number; pedido_do_visitante: number };
  };
  urgentes: number;
  suspeitas: number;
  custo_usd: number;
  latencia_p50_ms_media: number | null;
  eco: { chamadas_com_corte: number; cortado_ms_medio: number | null };
}

export type QualidadeIaCondominio = { id_condominio: number; nome: string } & QualidadeIaResumo;

export interface QualidadeIaResposta {
  periodo: { inicio: string; fim: string; dias: number };
  condominios: QualidadeIaCondominio[];
  total: QualidadeIaResumo;
  /** M5: havia mais chamadas que LIMITE_LINHAS no período; os números cobrem só as mais recentes. */
  truncado: boolean;
}

/** Colunas lidas de Interfone_Chamadas (select enxuto: nada de transcrição, resumo ou nomes). */
export interface LinhaChamadaIa {
  id: number;
  id_condominio: number;
  resultado: string | null;
  atendida_por_tipo: string | null;
  atendida_por_id: number | null;
  ia_responsavel_motivo: string | null;
  ia_responsaveis_tocados: string | null;
  ia_classificacao: string | null;
  ia_metricas: string | null;
}

/** Colunas lidas de Interfone_Pedidos (só estado e horários). */
export interface LinhaPedidoIa {
  id_chamada: number;
  estado: string;
  created_at: Date;
  respondido_em: Date | null;
}

export const DIAS_PADRAO = 7;
export const DIAS_MAX = 90;
/** M5: teto de chamadas lidas por consulta (as mais recentes); acima disso a resposta vem com truncado=true. */
export const LIMITE_LINHAS = 20000;
const LIMITE_PEDIDOS = LIMITE_LINHAS * 5;
const DIA_MS = 24 * 60 * 60 * 1000;
const HUMANOS = ['morador', 'portaria', 'central'];
const ABANDONOS = ['cancelada', 'nao_atendida'];
const MOTIVOS = ['emergencia', 'condominio', 'sem_resposta', 'pedido_do_visitante'] as const;

/** `?dias=`: inteiro de 1 a 90 (vazio = 7). Só dígitos: "1e1", "7.5" e " 7" são recusados. */
export function lerDias(v: unknown): number {
  if (v === undefined || v === null || v === '') return DIAS_PADRAO;
  const n = typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > DIAS_MAX) {
    throw new BadRequestException({ statusCode: 400, motivo: 'dias_invalido', message: `dias deve ser um inteiro de 1 a ${DIAS_MAX}.` });
  }
  return n;
}

/** `?id_condominio=`: opcional; inteiro positivo. */
export function lerIdCondominio(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new BadRequestException({ statusCode: 400, motivo: 'id_condominio_invalido', message: 'id_condominio inválido.' });
  }
  return n;
}

const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** ia_metricas é texto livre do serviço de voz: JSON inválido ou fora do formato vira null. */
function lerMetricas(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    return objeto(JSON.parse(json));
  } catch {
    return null;
  }
}

/** Acumulador por grupo; as médias saem no fim (null quando não houve amostra). */
class Acumulador {
  r: QualidadeIaResumo = {
    chamadas_ia: 0,
    resolvidas_ia: 0,
    atendidas_por_humano: 0,
    abandonos: 0,
    pedidos: { total: 0, autorizados: 0, negados: 0, expirados: 0, pendentes: 0 },
    tempo_medio_decisao_s: null,
    responsavel: { chamadas: 0, atendidas: 0, por_motivo: { emergencia: 0, condominio: 0, sem_resposta: 0, pedido_do_visitante: 0 } },
    urgentes: 0,
    suspeitas: 0,
    custo_usd: 0,
    latencia_p50_ms_media: null,
    eco: { chamadas_com_corte: 0, cortado_ms_medio: null },
  };
  private decisao = { soma: 0, n: 0 };
  private p50 = { soma: 0, n: 0 };
  private cortado = { soma: 0, n: 0 };

  chamada(c: LinhaChamadaIa): void {
    const r = this.r;
    r.chamadas_ia++;
    if (c.resultado === 'atendida_ia') r.resolvidas_ia++;
    if (c.atendida_por_tipo && HUMANOS.includes(c.atendida_por_tipo)) r.atendidas_por_humano++;
    if (c.resultado && ABANDONOS.includes(c.resultado)) r.abandonos++;
    if (c.ia_classificacao === 'urgente') r.urgentes++;
    if (c.ia_classificacao === 'suspeita') r.suspeitas++;

    // M4 (limitação conhecida): `ia_responsaveis_tocados` guarda só os uids (JSON de inteiros), sem o motivo de
    // cada rodada; por isso só o motivo FINAL (`ia_responsavel_motivo`) é contado. Contar por rodada exige
    // gravar o motivo junto (ex.: JSON [{u, m}] ou tabela de rodadas) — mudança de esquema, fora desta entrega.
    if (c.ia_responsavel_motivo) {
      r.responsavel.chamadas++;
      const m = c.ia_responsavel_motivo as (typeof MOTIVOS)[number];
      if (MOTIVOS.includes(m)) r.responsavel.por_motivo[m]++;
      // Responsável atende como morador (Users.id); o id da portaria/central é de outra tabela.
      if (c.atendida_por_tipo === 'morador' && c.atendida_por_id != null && ehResponsavelDaChamada(c, c.atendida_por_id)) {
        r.responsavel.atendidas++;
      }
    }

    const m = lerMetricas(c.ia_metricas);
    if (!m) return;
    r.custo_usd += numero(m['custo_usd']) ?? 0;
    const p50 = numero(objeto(m['latencia_ms'])?.['p50']);
    if (p50 !== null) {
      this.p50.soma += p50;
      this.p50.n++;
    }
    const eco = objeto(m['eco']);
    const cortes = numero(eco?.['cortes']);
    if (cortes !== null && cortes > 0) {
      r.eco.chamadas_com_corte++;
      const ms = numero(eco?.['cortado_ms']);
      if (ms !== null) {
        this.cortado.soma += ms;
        this.cortado.n++;
      }
    }
  }

  pedido(p: LinhaPedidoIa): void {
    const ped = this.r.pedidos;
    ped.total++;
    if (p.estado === 'autorizado') ped.autorizados++;
    else if (p.estado === 'negado') ped.negados++;
    else if (p.estado === 'expirado') ped.expirados++;
    else if (p.estado === 'pendente') ped.pendentes++;
    if (p.respondido_em) {
      const s = (p.respondido_em.getTime() - p.created_at.getTime()) / 1000;
      // Resposta antes do pedido (relógio torto) distorceria a média: fica de fora.
      if (Number.isFinite(s) && s >= 0) {
        this.decisao.soma += s;
        this.decisao.n++;
      }
    }
  }

  fechar(): QualidadeIaResumo {
    const media = (a: { soma: number; n: number }, casas: number) =>
      a.n ? Math.round((a.soma / a.n) * 10 ** casas) / 10 ** casas : null;
    this.r.tempo_medio_decisao_s = media(this.decisao, 1);
    this.r.latencia_p50_ms_media = media(this.p50, 0);
    this.r.eco.cortado_ms_medio = media(this.cortado, 0);
    // Soma de frações de centavo: arredonda para não sair 0.060000000000000005.
    this.r.custo_usd = Math.round(this.r.custo_usd * 1e6) / 1e6;
    return this.r;
  }
}

/**
 * Agregação pura (testável sem banco): por condomínio e total. Pedidos de chamadas fora do
 * conjunto são ignorados. Mais chamadas primeiro; empate pelo nome.
 */
export function agregarQualidadeIa(
  chamadas: LinhaChamadaIa[],
  pedidos: LinhaPedidoIa[],
  nomes: Map<number, string>,
  incluirSemChamadas: number[] = [],
): { condominios: QualidadeIaCondominio[]; total: QualidadeIaResumo } {
  const total = new Acumulador();
  const porCond = new Map<number, Acumulador>();
  const condDaChamada = new Map<number, number>();
  const grupo = (id: number) => {
    let a = porCond.get(id);
    if (!a) porCond.set(id, (a = new Acumulador()));
    return a;
  };
  for (const id of incluirSemChamadas) grupo(id);
  for (const c of chamadas) {
    condDaChamada.set(c.id, c.id_condominio);
    total.chamada(c);
    grupo(c.id_condominio).chamada(c);
  }
  for (const p of pedidos) {
    const cond = condDaChamada.get(p.id_chamada);
    if (cond === undefined) continue;
    total.pedido(p);
    grupo(cond).pedido(p);
  }
  const condominios = [...porCond.entries()]
    .map(([id, a]) => ({ id_condominio: id, nome: nomes.get(id) ?? `Condomínio ${id}`, ...a.fechar() }))
    .sort((x, y) => y.chamadas_ia - x.chamadas_ia || x.nome.localeCompare(y.nome, 'pt-BR'));
  return { condominios, total: total.fechar() };
}

@Injectable()
export class QualidadeIaService {
  constructor(private readonly prisma: PrismaService) {}

  async qualidade(a: { dias: number; idCondominio: number | null; agora?: Date }): Promise<QualidadeIaResposta> {
    const fim = a.agora ?? new Date();
    const inicio = new Date(fim.getTime() - a.dias * DIA_MS);
    // where por ia_iniciada_em usa o índice idx_ifc_ia_iniciada.
    const doPeriodo = { ia_iniciada_em: { gte: inicio, lte: fim }, ...(a.idCondominio ? { id_condominio: a.idCondominio } : {}) };
    const lidas: (LinhaChamadaIa & { ia_iniciada_em: Date | null })[] = await this.prisma.interfone_Chamadas.findMany({
      where: doPeriodo,
      orderBy: { ia_iniciada_em: 'desc' },
      take: LIMITE_LINHAS + 1,
      select: {
        ia_iniciada_em: true,
        id: true,
        id_condominio: true,
        resultado: true,
        atendida_por_tipo: true,
        atendida_por_id: true,
        ia_responsavel_motivo: true,
        ia_responsaveis_tocados: true,
        ia_classificacao: true,
        ia_metricas: true,
      },
    });
    const truncado = lidas.length > LIMITE_LINHAS;
    const chamadas = truncado ? lidas.slice(0, LIMITE_LINHAS) : lidas;
    // Truncado: os pedidos acompanham o mesmo recorte (desde a chamada mais antiga que entrou).
    const maisAntiga = truncado ? chamadas[chamadas.length - 1].ia_iniciada_em : null;
    const doRecorte = maisAntiga ? { ...doPeriodo, ia_iniciada_em: { gte: maisAntiga, lte: fim } } : doPeriodo;
    // Só os pedidos que a IA fez (origem 'ia'); os da central medem o operador, não a IA. Filtro pela
    // relação (mesmo período), não por IN de ids: 90 dias podem ter milhares de chamadas.
    const pedidos: LinhaPedidoIa[] = chamadas.length
      ? await this.prisma.interfone_Pedidos.findMany({
          where: { origem: 'ia', chamada: doRecorte },
          take: LIMITE_PEDIDOS,
          select: { id_chamada: true, estado: true, created_at: true, respondido_em: true },
        })
      : [];
    const ids = [...new Set([...chamadas.map((c) => c.id_condominio), ...(a.idCondominio ? [a.idCondominio] : [])])];
    const conds = ids.length
      ? await this.prisma.condominios.findMany({ where: { id: { in: ids } }, select: { id: true, nome: true } })
      : [];
    const nomes = new Map(conds.map((c) => [c.id, c.nome ?? `Condomínio ${c.id}`]));
    // Filtro por um condomínio sem chamadas: aparece zerado (se existir), para o painel não ficar vazio.
    const extra = a.idCondominio && nomes.has(a.idCondominio) ? [a.idCondominio] : [];
    const { condominios, total } = agregarQualidadeIa(chamadas, pedidos, nomes, extra);
    return { periodo: { inicio: inicio.toISOString(), fim: fim.toISOString(), dias: a.dias }, condominios, total, truncado };
  }
}
