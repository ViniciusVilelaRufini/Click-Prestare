/**
 * Catálogo das ações de suporte remoto (spec 2026-12-15-suporte-remoto-agente, seção 1).
 * Um arquivo só: o painel do CRM, a API e (projeto 4) a IA leem daqui o que existe, quem pode pedir,
 * se pede confirmação e quem executa. `descricao` é uma frase que também serve de descrição de
 * ferramenta para a IA.
 */

import { VERSAO_AGENTE_COM_SUPORTE_APARELHO } from '../facial/agent-bridge.service';

export type ExecutorSuporte = 'agente' | 'fila_aparelho' | 'nuvem';

export interface ArgSuporte {
  tipo: 'numero' | 'texto' | 'lista';
  /** Só para tipo 'lista': valores aceitos. */
  opcoes?: string[];
  /** Só para tipo 'numero': valor máximo aceito. */
  max?: number;
  padrao?: unknown;
}

export interface AcaoSuporte {
  /** ex.: 'aparelho.ping' */
  id: string;
  titulo: string;
  /** Uma frase; serve de descrição de ferramenta para a IA no projeto 4. */
  descricao: string;
  alvo: 'agente' | 'aparelho' | 'condominio';
  natureza: 'le' | 'age';
  /** Nesta fase só 'operadora' é usado. */
  quemPode: Array<'operadora' | 'sindico' | 'porteiro'>;
  /** UI; a API exige `confirmado: true` quando diferente de 'nenhuma'. */
  confirmacao: 'nenhuma' | 'simples' | 'digitar_nome';
  /** Gate por telemetria.versao do agente. */
  versaoMinimaAgente?: string;
  /** Aparelho: marcas suportadas (vazio = todas). */
  marcas?: Array<'dahua' | 'hikvision' | 'control_id'>;
  /** Esquema simples dos argumentos aceitos. */
  args?: Record<string, ArgSuporte>;
  executor: ExecutorSuporte;
}

export const CATALOGO_SUPORTE: readonly AcaoSuporte[] = [
  {
    id: 'agente.estado',
    titulo: 'Estado do agente',
    descricao: 'Mostra se o agente local está online, o último contato, a versão, a fila offline e o estado de cada aparelho.',
    alvo: 'agente',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    executor: 'nuvem',
  },
  {
    id: 'agente.registros',
    titulo: 'Registros do agente',
    descricao: 'Traz as últimas linhas do registro do agente local, com filtro por texto e por nível (erro, aviso ou tudo).',
    alvo: 'agente',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    args: {
      linhas: { tipo: 'numero', padrao: 500, max: 5000 },
      nivel: { tipo: 'lista', opcoes: ['erro', 'aviso', 'tudo'], padrao: 'tudo' },
      texto: { tipo: 'texto' },
    },
    executor: 'agente',
  },
  {
    id: 'agente.reiniciar',
    titulo: 'Reiniciar o agente',
    descricao: 'Reinicia o agente local quando estiver ocioso; o serviço do Windows o religa sozinho.',
    alvo: 'agente',
    natureza: 'age',
    quemPode: ['operadora'],
    confirmacao: 'simples',
    executor: 'agente',
  },
  {
    id: 'agente.atualizar',
    titulo: 'Atualizar o agente',
    descricao: 'Manda o agente local baixar e instalar a versão mais recente agora.',
    alvo: 'agente',
    natureza: 'age',
    quemPode: ['operadora'],
    confirmacao: 'simples',
    executor: 'nuvem',
  },
  {
    id: 'agente.fila_ver',
    titulo: 'Fila offline do agente',
    descricao: 'Mostra quantos eventos estão guardados no agente, o mais antigo e o erro que trava o primeiro da fila.',
    alvo: 'agente',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    executor: 'agente',
  },
  {
    id: 'rede.procurar',
    titulo: 'Procurar aparelhos na rede',
    descricao: 'Faz uma varredura completa da rede do condomínio e mostra os aparelhos encontrados.',
    alvo: 'condominio',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    executor: 'nuvem',
  },
  {
    id: 'aparelho.ping',
    titulo: 'Testar comunicação com o aparelho',
    descricao: 'Verifica se o aparelho responde na rede e em quanto tempo.',
    alvo: 'aparelho',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    executor: 'fila_aparelho',
  },
  {
    id: 'aparelho.foto',
    titulo: 'Foto da câmera do aparelho',
    descricao: 'Tira uma foto agora pela câmera do aparelho para ver o que ele está enxergando.',
    alvo: 'aparelho',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    executor: 'fila_aparelho',
  },
  {
    id: 'aparelho.abrir_porta_teste',
    titulo: 'Abrir a porta (teste)',
    descricao: 'Aciona a abertura da porta ou do portão do aparelho para testar o acionamento; gera evento de acesso.',
    alvo: 'aparelho',
    natureza: 'age',
    quemPode: ['operadora'],
    confirmacao: 'digitar_nome',
    executor: 'fila_aparelho',
  },
  {
    id: 'aparelho.info',
    titulo: 'Informações do aparelho',
    descricao: 'Lê do aparelho o modelo, o firmware, o número de série e a hora que ele marca.',
    alvo: 'aparelho',
    natureza: 'le',
    quemPode: ['operadora'],
    confirmacao: 'nenhuma',
    versaoMinimaAgente: VERSAO_AGENTE_COM_SUPORTE_APARELHO,
    marcas: ['dahua'],
    executor: 'fila_aparelho',
  },
  {
    id: 'aparelho.relogio_acertar',
    titulo: 'Acertar o relógio do aparelho',
    descricao: 'Acerta o relógio do aparelho pela hora do servidor e informa quanto ele estava fora.',
    alvo: 'aparelho',
    natureza: 'age',
    quemPode: ['operadora'],
    confirmacao: 'simples',
    versaoMinimaAgente: VERSAO_AGENTE_COM_SUPORTE_APARELHO,
    marcas: ['dahua'],
    executor: 'fila_aparelho',
  },
  {
    id: 'aparelho.reiniciar',
    titulo: 'Reiniciar o aparelho',
    descricao: 'Reinicia o aparelho; ele fica fora do ar por cerca de 1 minuto e não libera ninguém nesse intervalo.',
    alvo: 'aparelho',
    natureza: 'age',
    quemPode: ['operadora'],
    confirmacao: 'digitar_nome',
    versaoMinimaAgente: VERSAO_AGENTE_COM_SUPORTE_APARELHO,
    marcas: ['dahua'],
    executor: 'fila_aparelho',
  },
];

/** Tempo máximo para o agente concluir cada pedido de nível de agente (depois disso vira 'expirado'). */
export const PRAZO_EXECUCAO_MS: Record<string, number> = {
  'agente.registros': 60_000,
  'agente.reiniciar': 360_000,
  'agente.fila_ver': 60_000,
  // rede.procurar é da nuvem, mas espera a descoberta chegar (até 60 s) com folga.
  'rede.procurar': 300_000,
};

/** Tempo máximo para o agente buscar (entregar) um pedido pendente. */
export const PRAZO_ENTREGA_MS = 120_000;

export function acaoDoCatalogo(id: string): AcaoSuporte | null {
  return CATALOGO_SUPORTE.find(a => a.id === id) ?? null;
}

const FRASES: Record<string, { pedido: string; concluido: string }> = {
  'agente.estado': { pedido: 'pediu o estado do agente', concluido: 'consultou o estado do agente' },
  'agente.registros': { pedido: 'pediu os registros do agente', concluido: 'leu os registros do agente' },
  'agente.reiniciar': { pedido: 'pediu o reinício do agente', concluido: 'reiniciou o agente' },
  'agente.atualizar': { pedido: 'pediu a atualização do agente', concluido: 'mandou o agente atualizar' },
  'agente.fila_ver': { pedido: 'pediu a fila de eventos do agente', concluido: 'verificou a fila de eventos do agente' },
  'rede.procurar': { pedido: 'pediu a procura de aparelhos na rede', concluido: 'procurou aparelhos na rede' },
  'aparelho.ping': { pedido: 'pediu o teste de conexão do aparelho', concluido: 'testou a conexão do aparelho' },
  'aparelho.foto': { pedido: 'pediu uma foto do aparelho', concluido: 'tirou uma foto do aparelho' },
  'aparelho.abrir_porta_teste': { pedido: 'pediu a abertura de teste da porta do aparelho', concluido: 'abriu a porta de teste do aparelho' },
  'aparelho.info': { pedido: 'pediu as informações do aparelho', concluido: 'consultou as informações do aparelho' },
  'aparelho.relogio_acertar': { pedido: 'pediu o acerto do relógio do aparelho', concluido: 'acertou o relógio do aparelho' },
  'aparelho.reiniciar': { pedido: 'pediu o reinício do aparelho', concluido: 'reiniciou o aparelho' },
};

/** Frase pt-BR para o log de auditoria (nome do aparelho entra só nas ações de aparelho). */
export function descricaoAuditoria(
  acao: string,
  fase: 'pedido' | 'concluido' | 'falhou',
  nomeAparelho?: string | null,
  erro?: string | null,
): string {
  const f = FRASES[acao];
  const alvo = acao.startsWith('aparelho.') && nomeAparelho ? ` ${nomeAparelho}` : '';
  if (!f) return `Suporte Prestare: ${acao} (${fase})`;
  if (fase === 'pedido') return `Suporte Prestare ${f.pedido}${alvo}`;
  if (fase === 'concluido') return `Suporte Prestare ${f.concluido}${alvo}`;
  const motivo = erro ? `: ${String(erro).slice(0, 120)}` : '';
  return `Suporte Prestare ${f.pedido}${alvo} (falhou${motivo})`;
}

/** Normaliza `args` pelo esquema do catálogo: chaves desconhecidas saem, número limitado, lista só com opções, texto aparado. */
export function normalizarArgs(acao: AcaoSuporte, args: unknown): Record<string, unknown> | undefined {
  if (!acao.args) return undefined;
  const entrada = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const saida: Record<string, unknown> = {};
  for (const [nome, def] of Object.entries(acao.args)) {
    const v = entrada[nome];
    if (def.tipo === 'numero') {
      let n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : (def.padrao as number | undefined);
      if (n !== undefined) {
        n = Math.max(1, def.max !== undefined ? Math.min(n, def.max) : n);
        saida[nome] = n;
      }
    } else if (def.tipo === 'lista') {
      const ok = typeof v === 'string' && (def.opcoes ?? []).includes(v);
      const val = ok ? v : def.padrao;
      if (val !== undefined) saida[nome] = val;
    } else {
      const t = typeof v === 'string' ? v.trim().slice(0, 200) : '';
      if (t) saida[nome] = t;
    }
  }
  return saida;
}
