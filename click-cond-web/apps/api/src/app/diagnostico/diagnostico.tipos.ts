export type EstadoVerificacao = 'ok' | 'problema' | 'alerta' | 'nao_se_aplica' | 'nao_verificado';
export interface Verificacao { codigo: string; titulo: string; estado: EstadoVerificacao; texto: string; detalhe?: string }
export type Autonomia = 'sozinha' | 'confirmar' | 'guia' | 'escalar';
export interface CorrecaoOferecida {
  codigo: string; titulo: string; autonomia: Autonomia; soSindico?: boolean;
  roteiroId?: string;                       // autonomia 'guia'
  /** Só `confirmar`: o texto da caixa de confirmação que o console mostra antes de aplicar (ação que não se desfaz). */
  confirmacao?: string;
  executar?: (quem: QuemAge) => Promise<{ ok: boolean; texto: string }>; // 'sozinha' | 'confirmar'
}
export type TipoAlvo = 'morador' | 'visitante' | 'pessoa' | 'prestador' | 'aparelho' | 'portaria' | 'encomenda' | 'delivery' | 'porteiro' | 'unidade' | 'funcionario';
export interface Alvo { tipo: TipoAlvo; id: number | null }
export interface QuemAge { tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | 'ia'; id: number | null; nome: string }
/** De onde veio o pedido de diagnóstico: chat "Pedir ajuda", botão Resolver do painel Saúde ou chamado automático. */
export type OrigemDiagnostico = 'chat' | 'painel' | 'chamado';
export interface ContextoFicha {
  idCondominio: number; quem: QuemAge; idConversa?: number | null;
  /** Padrão: 'chat' quando há conversa; senão nulo. */
  origem?: OrigemDiagnostico;
  /** Chamado automático (Ocorrencias.id) que pediu o diagnóstico. */
  idOcorrencia?: number | null;
  /**
   * I1 (20/12): quem clicou passou pela caixa de confirmação (`body.confirmado === true` no POST da correção).
   * Correção com `confirmacao` só roda com isto (aba antiga do console e CRM antigo não mandam).
   */
  confirmado?: boolean;
}
/** `alvo`: quando a ficha diagnosticou outro tipo de cadastro que o pedido (ex.: visitante → pessoa), o alvo efetivo. */
export interface ResultadoFicha { alvo?: Alvo; rotulo: string; verificacoes: Verificacao[]; achados: string[]; correcoes: CorrecaoOferecida[] }
export interface Ficha { id: 'pessoa' | 'aparelhos' | 'convite' | 'entrega' | 'login' | 'app' | 'interfone'; alvos: TipoAlvo[]; conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> }
export interface CorrecaoPublica { id: string; codigo: string; titulo: string; autonomia: Autonomia; soSindico: boolean; roteiroId?: string; confirmacao?: string; estado: 'oferecida' | 'aplicada' | 'falhou'; texto?: string }
export interface Execucao { id: string; ficha: string; rotulo: string; verificacoes: Verificacao[]; achados: string[]; correcoes: CorrecaoPublica[]; duracaoMs: number }

/** Código da verificação sem o id do aparelho: 'online:12' → 'online' (para agregar no placar). */
export const codigoBase = (codigo: string): string => String(codigo ?? '').split(':')[0];

const TETO_PROBLEMAS = 500;

/**
 * Chave do "mesmo achado" (R9): códigos das verificações com estado 'problema', na ordem e sem repetir, em CSV de até
 * 500 caracteres (o código que não cabe inteiro fica de fora). Frases livres não servem: têm nome e mudam de texto.
 */
export function problemasDe(verificacoes: Verificacao[]): string {
  const vistos = new Set<string>();
  let saida = '';
  for (const v of verificacoes ?? []) {
    if (!v || v.estado !== 'problema') continue;
    const codigo = String(v.codigo ?? '').replace(/,/g, '').trim();
    if (!codigo || vistos.has(codigo)) continue;
    const proximo = saida ? `${saida},${codigo}` : codigo;
    if (proximo.length > TETO_PROBLEMAS) break;
    vistos.add(codigo);
    saida = proximo;
  }
  return saida;
}
