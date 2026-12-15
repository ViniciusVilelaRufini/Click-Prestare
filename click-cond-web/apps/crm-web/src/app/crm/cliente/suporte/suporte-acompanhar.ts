import type { Observable } from 'rxjs';
import type { PedidoSuporte } from '../../crm.models';

export const INTERVALO_POLL_SUPORTE_MS = 2000;
const FINAIS = ['concluido', 'falhou', 'expirado'];

export function pedidoFinalizado(p: PedidoSuporte | null | undefined): boolean {
  return !!p && FINAIS.includes(p.status);
}

/**
 * Consulta o pedido a cada 2 s até ele terminar (concluído, falhou ou expirado).
 * Devolve uma função que interrompe a consulta (usada ao destruir o componente).
 * Uma falha de rede ao consultar não encerra o acompanhamento: tenta de novo.
 */
export function acompanharPedido(
  consultar: () => Observable<PedidoSuporte>,
  aoAtualizar: (p: PedidoSuporte) => void,
): () => void {
  let parado = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const agendar = () => {
    timer = setTimeout(() => {
      timer = null;
      if (parado) return;
      consultar().subscribe({
        next: (p) => {
          if (parado) return;
          aoAtualizar(p);
          if (!pedidoFinalizado(p)) agendar();
        },
        error: () => {
          if (!parado) agendar();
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
