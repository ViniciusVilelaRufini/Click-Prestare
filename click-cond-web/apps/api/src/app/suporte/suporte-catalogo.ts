/**
 * Catálogo das ações de suporte remoto (spec 2026-12-15-suporte-remoto-agente, seção 1).
 * Um arquivo só: o painel do CRM, a API e (projeto 4) a IA leem daqui o que existe, quem pode pedir,
 * se pede confirmação e quem executa. `descricao` é uma frase que também serve de descrição de
 * ferramenta para a IA.
 */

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
];

/** Tempo máximo para o agente concluir cada pedido de nível de agente (depois disso vira 'expirado'). */
export const PRAZO_EXECUCAO_MS: Record<string, number> = {
  'agente.registros': 60_000,
  'agente.reiniciar': 360_000,
  'agente.fila_ver': 60_000,
};

/** Tempo máximo para o agente buscar (entregar) um pedido pendente. */
export const PRAZO_ENTREGA_MS = 120_000;

export function acaoDoCatalogo(id: string): AcaoSuporte | null {
  return CATALOGO_SUPORTE.find(a => a.id === id) ?? null;
}
