import { effect, inject, untracked } from '@angular/core';
import { NetworkStatusService } from './network-status.service';

/**
 * Recarrega a tela quando a conexão volta (rede ou servidor) e a última carga falhou.
 * Sem isto, a lista que caiu durante uma publicação (deploy) ficava com o erro para sempre,
 * mesmo com o selo ONLINE de volta. Chamar no construtor (precisa do contexto de injeção).
 */
export function recarregarAoReconectar(carregouComFalha: () => boolean, recarregar: () => void): void {
  const network = inject(NetworkStatusService);
  let tinhaProblema = network.hasConnectionIssue();
  effect(() => {
    const problema = network.hasConnectionIssue();
    const voltou = tinhaProblema && !problema;
    tinhaProblema = problema;
    if (voltou && untracked(carregouComFalha)) untracked(recarregar);
  });
}
