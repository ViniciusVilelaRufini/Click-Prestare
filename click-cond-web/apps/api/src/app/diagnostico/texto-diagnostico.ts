import { Execucao } from './diagnostico.tipos';

/**
 * Texto da mensagem `diagnostico` do "Pedir ajuda" (o console desenha a partir de `dados.execucao`; o texto é o
 * resumo). Fica aqui, puro, para o `SuporteConversasService` (Resolver do painel) e a IA usarem sem import circular.
 */
export function textoDiagnostico(execucao: Execucao): string {
  const rotulo = String(execucao?.rotulo ?? '').trim();
  return rotulo ? `O que verifiquei: ${rotulo}` : 'O que verifiquei';
}
