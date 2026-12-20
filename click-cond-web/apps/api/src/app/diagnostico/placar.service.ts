import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FotoQualidadeService } from './foto-qualidade.service';
import { CorrecaoPublica, Execucao, Verificacao, codigoBase } from './diagnostico.tipos';

/**
 * Placar da IA de diagnóstico (R11): leitura pura de `diagnostico_execucoes` e dos contadores do Rekognition.
 * **Nada muda comportamento sozinho**: nenhum código lê o placar para decidir algo. Sem `alvo_rotulo`, sem achados
 * (frases com nome) e sem nome de pessoa: só códigos e títulos das verificações, ids e nomes de condomínio e aparelho.
 */
export interface Placar {
  periodo: { dias: number; de: string; ate: string; cortado: boolean };
  definicoes: string[];
  origens: { chat: number; painel: number; chamado: number; outra: number };
  fichas: Array<{
    ficha: string; execucoes: number; comProblema: number; sucesso: number; falha: number; semRetorno: number;
    voltaram: number; taxa: number | null; achadoMaisComum: { codigo: string; titulo: string; vezes: number } | null;
    nuncaEncontra: Array<{ codigo: string; titulo: string; rodou: number }>;
    maisFalhaAoRodar: Array<{ codigo: string; titulo: string; naoVerificadoPct: number }>;
  }>;
  correcoes: Array<{
    ficha: string; codigo: string; titulo: string; oferecida: number; aplicada: number; falhou: number;
    sucesso: number; falha: number; voltou: number; taxa: number | null;
  }>;
  condominios: Array<{ id: number; nome: string; execucoes: number; comProblema: number; chamadosAutomaticos: number; achadoMaisComum: string | null }>;
  aparelhos: Array<{ id: number; nome: string; idCondominio: number; condominio: string; offline: number; chamadosAutomaticos: number }>;
  custo: {
    /** Escopo do custo: os contadores do Rekognition são globais; com filtro por condomínio saem do JSON. */
    escopo: 'global' | 'condominio';
    rekognition?: Array<{ dia: string; origem: string; imagens: number }>;
    estimativaUsd?: number;
    varreduras: number;
    /** Passadas da varredura noturna por motivo da parada (valores gravados em `saude_varreduras.parou`). */
    varredurasPorParada: Record<ParadaVarredura, number>;
  };
}

export type ParadaVarredura = 'fim' | 'teto' | 'tempo' | 'teto_dia' | 'desligada' | 'erro';
const PARADAS: ParadaVarredura[] = ['fim', 'teto', 'tempo', 'teto_dia', 'desligada', 'erro'];

/** Só as colunas que o placar lê (sem `alvo_rotulo` e sem `achados`). */
export interface LinhaPlacar {
  id: string;
  id_condominio: number;
  ficha: string;
  alvo_tipo: string;
  alvo_id: number | null;
  verificacoes: string;
  correcoes: string;
  resolveu: number | null;
  origem: string | null;
  id_ocorrencia: number | null;
  problemas: string | null;
  voltou_em: Date | null;
  criada_em: Date;
}

export const DEFINICOES_PLACAR: string[] = [
  'Sucesso: a pessoa respondeu "Resolveu" (ou o chamado fechou porque o aparelho voltou) e o problema não voltou em 7 dias.',
  'Falha: a pessoa respondeu "Não resolveu" ou o mesmo problema voltou em até 7 dias.',
  'Sem retorno: ninguém respondeu; fica fora da taxa e aparece à parte.',
  'Taxa de resolução: sucesso ÷ (sucesso + falha).',
  'Voltou: o mesmo problema (mesmo código de verificação, mesmo alvo) apareceu de novo em até 7 dias depois de dado como resolvido.',
  'Verificação que nunca encontra nada: rodou 30 vezes ou mais e nunca deu problema nem alerta.',
  'Verificação que mais falha ao rodar: não conseguiu verificar em mais de 20% das vezes.',
  'Execuções de antes de 16/12/2026 não têm origem nem "voltou": entram só na contagem.',
];

/**
 * Lista de permitidos: o título publicado de cada correção vem deste catálogo (fixo por código-base, sem nome de
 * pessoa nem de aparelho). Código fora do catálogo: o placar publica o próprio código, nunca o título gravado.
 * Correção nova nas fichas precisa entrar aqui (há teste que percorre os códigos das fichas).
 */
export const TITULO_CORRECAO: Record<string, string> = {
  escalar: 'Falar com atendente',
  reiniciar_agente: 'Reiniciar o programa do computador da portaria',
  atualizar_agente: 'Atualizar o programa da portaria',
  acertar_relogio: 'Acertar o relógio do aparelho',
  reiniciar_aparelho: 'Reiniciar o aparelho',
  conferir_cadastros: 'Conferir os cadastros do aparelho',
  enviar_link_senha: 'Enviar link de nova senha',
  enviar_acesso: 'Enviar o acesso ao app (passo a passo)',
  editar_cadastro: 'Completar o cadastro (passo a passo)',
  push_teste: 'Mandar aviso de teste ao celular',
  push_teste_unidade: 'Mandar aviso de teste aos celulares da unidade',
  avisar_sindico: 'Avisar o síndico que ninguém atende o interfone',
  ver_chamadas: 'Ver as chamadas do interfone (passo a passo)',
  renovar_visita: 'Fazer uma nova visita (passo a passo)',
  regravar_pin: 'Regravar o PIN no facial',
  lembrar_biometria: 'Lembrar de responder sobre a biometria no app',
  pedir_foto_app: 'Pedir foto nova pelo app',
  regravar_rosto: 'Regravar o rosto no facial',
  foto_no_balcao: 'Tirar a foto agora (passo a passo)',
  ajustar_dias: 'Mudar os dias de acesso (passo a passo)',
  reenviar_aviso: 'Reenviar o aviso ao morador',
  corrigir_unidade: 'Corrigir a unidade da encomenda',
  liberar_entrega: 'Atender a entrega no detalhe do delivery',
  reativar: 'Como reativar o porteiro',
  destravar_login: 'Destravar o login do porteiro',
  descartar_duplicado: 'Não é a mesma pessoa (tirar o aviso)',
  descartar_trocado: 'A foto está certa (tirar o aviso)',
  tirar_foto: 'Tirar a foto do cadastro duplicado',
};

const PAGINA = 2_000;
const TETO_LINHAS = 50_000;
const DIA_MS = 86_400_000;
const NUNCA_ENCONTRA_MIN = 30;
const FALHA_AO_RODAR_PCT = 20;
const USD_POR_IMAGEM = 0.001;
const MAX_LISTA = 20;

export const normalizarDias = (d: unknown): 7 | 30 | 90 => {
  const n = Number(d);
  return n === 7 || n === 90 ? n : 30;
};

function lerJson<T>(texto: unknown): T[] {
  try {
    const j = typeof texto === 'string' ? JSON.parse(texto) : texto;
    return Array.isArray(j) ? j.filter((x) => x && typeof x === 'object') : [];
  } catch {
    return [];
  }
}

/** Título da verificação sem o nome do aparelho ("Entrada: comunicação" → "comunicação" para `online:12`). */
function tituloVerificacao(codigo: string, titulo: unknown): string {
  const t = String(titulo ?? '').trim();
  if (!codigo.includes(':')) return t || codigo;
  const i = t.lastIndexOf(': ');
  return (i >= 0 ? t.slice(i + 2) : t).trim() || codigoBase(codigo);
}

const taxa = (s: number, f: number): number | null => (s + f > 0 ? Math.round((s / (s + f)) * 1000) / 1000 : null);

type Classe = 'sucesso' | 'falha' | 'semRetorno';
const classe = (l: LinhaPlacar): Classe =>
  l.voltou_em || l.resolveu === 0 ? 'falha' : l.resolveu === 1 ? 'sucesso' : 'semRetorno';

/** Códigos com problema da linha: a coluna `problemas` (entrega 4) ou, nas linhas antigas, as verificações. */
function codigosProblema(l: LinhaPlacar, vs: Verificacao[]): string[] {
  if (l.problemas != null) return String(l.problemas).split(',').map((c) => c.trim()).filter(Boolean);
  return [...new Set(vs.filter((v) => v.estado === 'problema').map((v) => String(v.codigo ?? '')).filter(Boolean))];
}

function maisComum(contagem: Map<string, number>): [string, number] | null {
  let melhor: [string, number] | null = null;
  for (const [k, n] of contagem) if (!melhor || n > melhor[1] || (n === melhor[1] && k < melhor[0])) melhor = [k, n];
  return melhor;
}

const somar = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

/** Função pura do placar (sem o custo, que vem dos contadores). */
export function calcularPlacar(
  linhas: LinhaPlacar[],
  nomes: { condominios: Map<number, string>; aparelhos: Map<number, { nome: string; idCondominio: number }> },
  dias: number,
  opcoes: { agora?: Date; cortado?: boolean } = {},
): Omit<Placar, 'custo'> {
  const agora = opcoes.agora ?? new Date();
  const d = normalizarDias(dias);
  const origens = { chat: 0, painel: 0, chamado: 0, outra: 0 };

  type AcFicha = {
    execucoes: number; comProblema: number; sucesso: number; falha: number; semRetorno: number; voltaram: number;
    achados: Map<string, number>; rodou: Map<string, number>; ruim: Map<string, number>; naoVerif: Map<string, number>;
  };
  const fichas = new Map<string, AcFicha>();
  const titulos = new Map<string, string>(); // `${ficha}|${base}` → título da verificação
  type AcCorr = { ficha: string; codigo: string; titulo: string; tituloEm: number; oferecida: number; aplicada: number; falhou: number; sucesso: number; falha: number; voltou: number };
  const correcoes = new Map<string, AcCorr>();
  type AcCond = { execucoes: number; comProblema: number; chamados: Set<string>; achados: Map<string, number> };
  const conds = new Map<number, AcCond>();
  const tituloBase = new Map<string, string>(); // base → título (para o achado do condomínio)
  type AcAp = { idCondominio: number; offline: number; chamados: Set<string> };
  const aparelhos = new Map<number, AcAp>();
  const ap = (id: number, idCondominio: number): AcAp => {
    let a = aparelhos.get(id);
    if (!a) aparelhos.set(id, (a = { idCondominio: nomes.aparelhos.get(id)?.idCondominio ?? idCondominio, offline: 0, chamados: new Set() }));
    return a;
  };

  for (const l of linhas ?? []) {
    if (!l) continue;
    const origem = l.origem === 'chat' || l.origem === 'painel' || l.origem === 'chamado' ? l.origem : 'outra';
    origens[origem]++;
    const vs = lerJson<Verificacao>(l.verificacoes);
    const cs = lerJson<CorrecaoPublica>(l.correcoes);
    const c = classe(l);
    const codigos = codigosProblema(l, vs);
    const temProblema = codigos.length > 0;

    let f = fichas.get(l.ficha);
    if (!f) {
      f = { execucoes: 0, comProblema: 0, sucesso: 0, falha: 0, semRetorno: 0, voltaram: 0, achados: new Map(), rodou: new Map(), ruim: new Map(), naoVerif: new Map() };
      fichas.set(l.ficha, f);
    }
    f.execucoes++;
    if (temProblema) f.comProblema++;
    f[c]++;
    if (l.voltou_em) f.voltaram++;

    for (const v of vs) {
      const codigo = String(v.codigo ?? '');
      if (!codigo) continue;
      const base = codigoBase(codigo);
      const tk = `${l.ficha}|${base}`;
      if (!titulos.has(tk)) titulos.set(tk, tituloVerificacao(codigo, v.titulo));
      if (!tituloBase.has(base)) tituloBase.set(base, tituloVerificacao(codigo, v.titulo));
      if (v.estado === 'nao_se_aplica') continue;
      somar(f.rodou, base);
      if (v.estado === 'problema' || v.estado === 'alerta') somar(f.ruim, base);
      if (v.estado === 'nao_verificado') somar(f.naoVerif, base);
    }
    const bases = [...new Set(codigos.map(codigoBase))];
    for (const b of bases) somar(f.achados, b);

    let cd = conds.get(l.id_condominio);
    if (!cd) conds.set(l.id_condominio, (cd = { execucoes: 0, comProblema: 0, chamados: new Set(), achados: new Map() }));
    cd.execucoes++;
    if (temProblema) cd.comProblema++;
    // A reverificação grava uma 2ª execução do mesmo chamado: conta o chamado, não a execução.
    const chaveChamado = l.id_ocorrencia ? `o${l.id_ocorrencia}` : `l${l.id}`;
    if (origem === 'chamado') cd.chamados.add(chaveChamado);
    for (const b of bases) somar(cd.achados, b);

    for (const codigo of new Set(codigos)) {
      const m = /^online:(\d+)$/.exec(codigo);
      if (m) ap(Number(m[1]), l.id_condominio).offline++;
    }
    if (origem === 'chamado' && l.alvo_tipo === 'aparelho' && Number.isInteger(l.alvo_id) && (l.alvo_id as number) > 0) {
      ap(l.alvo_id as number, l.id_condominio).chamados.add(chaveChamado);
    }

    const criada = new Date(l.criada_em).getTime() || 0;
    const vistas = new Set<string>();
    for (const corr of cs) {
      const base = codigoBase(String(corr.codigo ?? ''));
      if (!base || vistas.has(base)) continue;
      vistas.add(base);
      const k = `${l.ficha}|${base}`;
      let a = correcoes.get(k);
      if (!a) correcoes.set(k, (a = { ficha: l.ficha, codigo: base, titulo: '', tituloEm: -1, oferecida: 0, aplicada: 0, falhou: 0, sucesso: 0, falha: 0, voltou: 0 }));
      if (criada > a.tituloEm) {
        a.tituloEm = criada;
        a.titulo = Object.prototype.hasOwnProperty.call(TITULO_CORRECAO, base) ? TITULO_CORRECAO[base] : base;
      }
      a.oferecida++;
      if (corr.estado === 'aplicada') {
        a.aplicada++;
        if (c === 'sucesso') a.sucesso++;
        if (c === 'falha') a.falha++;
        if (l.voltou_em) a.voltou++;
      } else if (corr.estado === 'falhou') {
        a.falhou++;
      }
    }
  }

  const saidaFichas: Placar['fichas'] = [...fichas.entries()]
    .map(([ficha, f]) => {
      const top = maisComum(f.achados);
      const titulo = (b: string) => titulos.get(`${ficha}|${b}`) ?? b;
      const nunca = [...f.rodou.entries()]
        .filter(([b, n]) => n >= NUNCA_ENCONTRA_MIN && !f.ruim.get(b))
        .map(([b, n]) => ({ codigo: b, titulo: titulo(b), rodou: n }))
        .sort((x, y) => y.rodou - x.rodou || x.codigo.localeCompare(y.codigo))
        .slice(0, MAX_LISTA);
      const falha = [...f.rodou.entries()]
        .map(([b, n]) => ({ codigo: b, titulo: titulo(b), naoVerificadoPct: Math.round(((f.naoVerif.get(b) ?? 0) / n) * 1000) / 10 }))
        .filter((x) => x.naoVerificadoPct > FALHA_AO_RODAR_PCT)
        .sort((x, y) => y.naoVerificadoPct - x.naoVerificadoPct || x.codigo.localeCompare(y.codigo))
        .slice(0, MAX_LISTA);
      return {
        ficha,
        execucoes: f.execucoes,
        comProblema: f.comProblema,
        sucesso: f.sucesso,
        falha: f.falha,
        semRetorno: f.semRetorno,
        voltaram: f.voltaram,
        taxa: taxa(f.sucesso, f.falha),
        achadoMaisComum: top ? { codigo: top[0], titulo: titulo(top[0]), vezes: top[1] } : null,
        nuncaEncontra: nunca,
        maisFalhaAoRodar: falha,
      };
    })
    .sort((a, b) => b.execucoes - a.execucoes || a.ficha.localeCompare(b.ficha));

  const saidaCorrecoes: Placar['correcoes'] = [...correcoes.values()]
    .map(({ tituloEm: _t, ...a }) => ({ ...a, taxa: taxa(a.sucesso, a.falha) }))
    .sort((a, b) => b.oferecida - a.oferecida || a.codigo.localeCompare(b.codigo));

  const saidaConds: Placar['condominios'] = [...conds.entries()]
    .map(([id, c]) => {
      const top = maisComum(c.achados);
      return {
        id,
        nome: nomes.condominios.get(id) ?? `Condomínio ${id}`,
        execucoes: c.execucoes,
        comProblema: c.comProblema,
        chamadosAutomaticos: c.chamados.size,
        achadoMaisComum: top ? tituloBase.get(top[0]) ?? top[0] : null,
      };
    })
    .sort((a, b) => b.execucoes - a.execucoes || a.id - b.id);

  const saidaAparelhos: Placar['aparelhos'] = [...aparelhos.entries()]
    .filter(([, a]) => a.offline > 0 || a.chamados.size > 0)
    .map(([id, a]) => ({
      id,
      nome: nomes.aparelhos.get(id)?.nome ?? `Aparelho ${id}`,
      idCondominio: a.idCondominio,
      condominio: nomes.condominios.get(a.idCondominio) ?? `Condomínio ${a.idCondominio}`,
      offline: a.offline,
      chamadosAutomaticos: a.chamados.size,
    }))
    .sort((a, b) => b.offline - a.offline || b.chamadosAutomaticos - a.chamadosAutomaticos || a.id - b.id);

  return {
    periodo: {
      dias: d,
      de: new Date(agora.getTime() - d * DIA_MS).toISOString(),
      ate: agora.toISOString(),
      cortado: !!opcoes.cortado,
    },
    definicoes: [...DEFINICOES_PLACAR],
    origens,
    fichas: saidaFichas,
    correcoes: saidaCorrecoes,
    condominios: saidaConds,
    aparelhos: saidaAparelhos,
  };
}

const SELECT_LINHA = {
  id: true, id_condominio: true, ficha: true, alvo_tipo: true, alvo_id: true, verificacoes: true, correcoes: true,
  resolveu: true, origem: true, id_ocorrencia: true, problemas: true, voltou_em: true, criada_em: true,
} as const;

@Injectable()
export class PlacarService {
  private readonly logger = new Logger(PlacarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fotos: FotoQualidadeService,
  ) {}

  /** Só lê (`findMany`): páginas de 2.000, até 50.000 linhas (marca `cortado`). */
  async calcular(dias: 7 | 30 | 90, idCondominio?: number): Promise<Placar> {
    const d = normalizarDias(dias);
    const agora = new Date();
    const de = new Date(agora.getTime() - d * DIA_MS);
    const porCondominio = Number.isInteger(idCondominio) && (idCondominio as number) > 0;
    const filtroCond = porCondominio ? { id_condominio: idCondominio as number } : {};

    const linhas: LinhaPlacar[] = [];
    let cortado = false;
    for (let skip = 0; ; skip += PAGINA) {
      // Pede uma linha a mais que o teto: só passa de 50.000 se houver mesmo a 50.001ª.
      const take = Math.min(PAGINA, TETO_LINHAS + 1 - linhas.length);
      const pagina: LinhaPlacar[] = await this.prisma.diagnostico_Execucoes.findMany({
        where: { criada_em: { gte: de }, ...filtroCond },
        select: SELECT_LINHA,
        orderBy: [{ criada_em: 'asc' }, { id: 'asc' }],
        skip,
        take,
      }) as any;
      linhas.push(...pagina);
      if (pagina.length < take) break;
      if (linhas.length > TETO_LINHAS) {
        cortado = true;
        linhas.length = TETO_LINHAS;
        break;
      }
    }

    const idsCond = [...new Set(linhas.map((l) => l.id_condominio))];
    const idsAp = new Set<number>();
    for (const l of linhas) {
      for (const c of String(l.problemas ?? '').split(',')) {
        const m = /^online:(\d+)$/.exec(c.trim());
        if (m) idsAp.add(Number(m[1]));
      }
      if (l.origem === 'chamado' && l.alvo_tipo === 'aparelho' && l.alvo_id) idsAp.add(l.alvo_id);
    }
    const [conds, aps, rekognition, varreduras] = await Promise.all([
      idsCond.length
        ? this.prisma.condominios.findMany({ where: { id: { in: idsCond } }, select: { id: true, nome: true } })
        : Promise.resolve([] as Array<{ id: number; nome: string }>),
      idsAp.size
        ? this.prisma.facial_Devices.findMany({ where: { id: { in: [...idsAp] } }, select: { id: true, nome: true, id_condominio: true } })
        : Promise.resolve([] as Array<{ id: number; nome: string; id_condominio: number }>),
      this.fotos.usoPorDia(d).catch(() => []),
      this.prisma.saude_Varreduras.findMany({ where: { iniciada_em: { gte: de }, ...filtroCond }, select: { parou: true } })
        .catch((e: any) => {
          this.logger.warn(`Placar: passadas da varredura ilegíveis: ${e?.message ?? e}`);
          return [] as Array<{ parou: string | null }>;
        }),
    ]);

    const nomes = {
      condominios: new Map<number, string>((conds as any[]).map((c) => [c.id, c.nome])),
      aparelhos: new Map<number, { nome: string; idCondominio: number }>((aps as any[]).map((a) => [a.id, { nome: a.nome, idCondominio: a.id_condominio }])),
    };
    const base = calcularPlacar(linhas, nomes, d, { agora, cortado });

    const porParada = Object.fromEntries(PARADAS.map((p) => [p, 0])) as Record<ParadaVarredura, number>;
    for (const v of varreduras as Array<{ parou: string | null }>) {
      const p = (v.parou ?? 'fim') as ParadaVarredura;
      if (p in porParada) porParada[p]++;
    }
    const imagens = (rekognition as Array<{ imagens: number }>).reduce((s, r) => s + (Number(r.imagens) || 0), 0);
    return {
      ...base,
      custo: {
        escopo: porCondominio ? 'condominio' : 'global',
        ...(porCondominio
          ? {}
          : {
              rekognition: rekognition as Placar['custo']['rekognition'],
              estimativaUsd: Math.round(imagens * USD_POR_IMAGEM * 1000) / 1000,
            }),
        varreduras: (varreduras as unknown[]).length,
        varredurasPorParada: porParada,
      },
    };
  }

  /** Execuções ligadas ao chamado (modal do chamado no CRM, Task 13). O alvo é aparelho: sem `alvo_rotulo`. */
  async daOcorrencia(idOcorrencia: number): Promise<Array<Execucao & { criadaEm: string; origem: string | null; resolveu: boolean | null; voltouEm: string | null }>> {
    if (!Number.isInteger(idOcorrencia) || idOcorrencia <= 0) return [];
    const linhas: any[] = await this.prisma.diagnostico_Execucoes.findMany({
      where: { id_ocorrencia: idOcorrencia },
      select: {
        id: true, ficha: true, verificacoes: true, achados: true, correcoes: true, duracao_ms: true, criada_em: true,
        origem: true, resolveu: true, voltou_em: true,
      },
      orderBy: { criada_em: 'asc' },
      take: 20,
    });
    return linhas.map((l) => ({
      id: l.id,
      ficha: l.ficha,
      rotulo: '',
      verificacoes: lerJson<Verificacao>(l.verificacoes).map((v) => ({ codigo: v.codigo, titulo: v.titulo, estado: v.estado, texto: v.texto })),
      achados: (() => {
        try {
          const j = typeof l.achados === 'string' ? JSON.parse(l.achados) : l.achados;
          return Array.isArray(j) ? j.filter((a) => typeof a === 'string') : [];
        } catch {
          return [];
        }
      })(),
      correcoes: lerJson<CorrecaoPublica>(l.correcoes),
      duracaoMs: l.duracao_ms ?? 0,
      criadaEm: new Date(l.criada_em).toISOString(),
      origem: l.origem ?? null,
      resolveu: l.resolveu === null || l.resolveu === undefined ? null : l.resolveu === 1,
      voltouEm: l.voltou_em ? new Date(l.voltou_em).toISOString() : null,
    }));
  }
}
