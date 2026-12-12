/**
 * Selo "convite de hoje" (C16, 12/12): calculado pelo servidor (o documento dito confere com um convite de
 * hoje da unidade — Interfone_Pedidos.esperado_hoje), nunca texto livre que o visitante dita.
 *
 * Lente segurança-LGPD (12/12): o app das lojas não lê `esperado_hoje` (nem o `esperado` do push) e só mostra o
 * motivo. Até o app novo sair, o motivo EXIBIDO ao app (GET do pedido, resposta do autorizar, histórico e o
 * motivo dos dados do push) leva o selo na frente — sem gravar no motivo, que fica limpo no banco, na central
 * e no console. O app que mostrar o selo à parte usa `motivo_sem_selo`.
 */
export const SELO_CONVITE_HOJE = 'Convite de hoje';

/** "Convite de hoje · <motivo>" com o selo; só "Convite de hoje" sem motivo; sem o selo, o motivo como veio. */
export function motivoComSelo(motivo: string | null | undefined, esperadoHoje: boolean): string | null {
  const m = typeof motivo === 'string' ? motivo.trim() : '';
  if (!esperadoHoje) return m || null;
  return m ? `${SELO_CONVITE_HOJE} · ${m}` : SELO_CONVITE_HOJE;
}
