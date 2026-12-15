import type { Observable } from 'rxjs';
import type { PedidoSuporte } from '../../crm.models';

export const INTERVALO_POLL_SUPORTE_MS = 2000;
export const MAX_ERROS_SEGUIDOS_SUPORTE = 5;
const FINAIS = ['concluido', 'falhou', 'expirado'];

export function pedidoFinalizado(p: PedidoSuporte | null | undefined): boolean {
  return !!p && FINAIS.includes(p.status);
}

/**
 * Consulta o pedido a cada 2 s até ele terminar (concluído, falhou ou expirado).
 * Devolve uma função que interrompe a consulta (usada ao destruir o componente).
 * Uma falha de rede ao consultar não encerra o acompanhamento: tenta de novo,
 * mas após 5 erros seguidos desiste e chama `aoDesistir` (libera o botão).
 */
export function acompanharPedido(
  consultar: () => Observable<PedidoSuporte>,
  aoAtualizar: (p: PedidoSuporte) => void,
  aoDesistir?: () => void,
): () => void {
  let parado = false;
  let errosSeguidos = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const agendar = () => {
    timer = setTimeout(() => {
      timer = null;
      if (parado) return;
      consultar().subscribe({
        next: (p) => {
          if (parado) return;
          errosSeguidos = 0;
          aoAtualizar(p);
          if (!pedidoFinalizado(p)) agendar();
        },
        error: () => {
          if (parado) return;
          errosSeguidos += 1;
          if (errosSeguidos >= MAX_ERROS_SEGUIDOS_SUPORTE) {
            parado = true;
            aoDesistir?.();
            return;
          }
          agendar();
        },
      });
    }, INTERVALO_POLL_SUPORTE_MS);
  };
  agendar();
  return () => {
    parado = true;
    if (timer) clearTimeout(timer);
  };
}
