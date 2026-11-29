/**
 * De onde veio uma abertura gravada em `Acessos_Facial` sem reconhecimento: o `face_id` do evento
 * guarda a origem (FacialService.abrirDispositivoInterno grava `ctx.credencial || ctx.origem`).
 *
 * - `interfone:pedido:<id>`: portão aberto porque o morador autorizou o pedido <id> do interfone
 *   (Interfone_Pedidos). O dashboard busca o pedido para mostrar quem autorizou; o cadastro da
 *   visita (InterfoneCadastroService) completa o `id_pessoa` do evento depois.
 * - `interfone`: aberto pela chamada do interfone sem pedido (porteiro ou central abrindo direto).
 * - `credencial_qr` / `cred:<id>`: QR Code dinâmico ou PIN.
 * - `delivery_portao` / `delivery:<id>`: passe do entregador.
 */
export type OrigemAcesso =
  | { tipo: 'pedido_interfone'; idPedido: number }
  | { tipo: 'interfone' }
  | { tipo: 'credencial' }
  | { tipo: 'delivery' };

const PREFIXO_PEDIDO = 'interfone:pedido:';

/** `face_id` da abertura pelo pedido do interfone. */
export function marcaPedidoInterfone(idPedido: number): string {
  return `${PREFIXO_PEDIDO}${idPedido}`;
}

/** A origem pelo `face_id` do evento; null = reconhecimento/leitura de verdade (ou desconhecida). */
export function origemDoAcesso(faceId: string | null | undefined): OrigemAcesso | null {
  const f = typeof faceId === 'string' ? faceId.trim() : '';
  if (!f) return null;
  if (f.startsWith(PREFIXO_PEDIDO)) {
    const id = Number(f.slice(PREFIXO_PEDIDO.length));
    return Number.isInteger(id) && id > 0 ? { tipo: 'pedido_interfone', idPedido: id } : { tipo: 'interfone' };
  }
  if (f === 'interfone') return { tipo: 'interfone' };
  if (f === 'credencial_qr' || f.startsWith('cred:')) return { tipo: 'credencial' };
  if (f === 'delivery_portao' || f.startsWith('delivery:')) return { tipo: 'delivery' };
  return null;
}
