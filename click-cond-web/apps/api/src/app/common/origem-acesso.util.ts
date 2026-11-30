/**
 * De onde veio uma abertura gravada em `Acessos_Facial` sem reconhecimento: o `face_id` do evento
 * guarda a origem (FacialService.abrirDispositivoInterno grava `ctx.credencial || ctx.origem`).
 *
 * - `interfone:pedido:<id>`: portão aberto porque o morador autorizou o pedido <id> do interfone
 *   (Interfone_Pedidos). O dashboard busca o pedido para mostrar quem autorizou; o cadastro da
 *   visita (InterfoneCadastroService) completa o `id_pessoa` do evento depois.
 * - `interfone:portaria:<idChamada>`: o porteiro que atendeu a chamada <idChamada> cadastrou o
 *   visitante (ou a entrega) e abriu ("Cadastrar e abrir portão"). O dashboard busca a chamada para
 *   mostrar o porteiro que liberou (bancada 30/11, chamada 64).
 * - `interfone:morador:<idChamada>`: o morador que atendeu no app a chamada <idChamada> cadastrou o
 *   visitante ouvido pela IA e abriu ("Deslize para abrir e cadastrar"). O dashboard busca a chamada
 *   para mostrar o morador que liberou (30/11).
 * - `interfone`: aberto pela chamada do interfone sem pedido (porteiro ou central abrindo direto).
 * - `credencial_qr` / `cred:<id>`: QR Code dinâmico ou PIN.
 * - `delivery_portao` / `delivery:<id>`: passe do entregador.
 */
export type OrigemAcesso =
  | { tipo: 'pedido_interfone'; idPedido: number }
  | { tipo: 'portaria_interfone'; idChamada: number }
  | { tipo: 'morador_interfone'; idChamada: number }
  | { tipo: 'interfone'; idChamada?: number }
  | { tipo: 'credencial' }
  | { tipo: 'delivery' };

const PREFIXO_PEDIDO = 'interfone:pedido:';

/** `face_id` da abertura pelo pedido do interfone. */
export function marcaPedidoInterfone(idPedido: number): string {
  return `${PREFIXO_PEDIDO}${idPedido}`;
}

const PREFIXO_PORTARIA = 'interfone:portaria:';

/** `face_id` da abertura pelo cadastro do porteiro na chamada do interfone. */
export function marcaPortariaInterfone(idChamada: number): string {
  return `${PREFIXO_PORTARIA}${idChamada}`;
}

const PREFIXO_MORADOR = 'interfone:morador:';

/** `face_id` da abertura pelo cadastro do morador que atendeu a chamada no app. */
export function marcaMoradorInterfone(idChamada: number): string {
  return `${PREFIXO_MORADOR}${idChamada}`;
}

/** A origem pelo `face_id` do evento; null = reconhecimento/leitura de verdade (ou desconhecida). */
export function origemDoAcesso(faceId: string | null | undefined): OrigemAcesso | null {
  const f = typeof faceId === 'string' ? faceId.trim() : '';
  if (!f) return null;
  if (f.startsWith(PREFIXO_PEDIDO)) {
    const id = Number(f.slice(PREFIXO_PEDIDO.length));
    return Number.isInteger(id) && id > 0 ? { tipo: 'pedido_interfone', idPedido: id } : { tipo: 'interfone' };
  }
  if (f.startsWith(PREFIXO_PORTARIA)) {
    const id = Number(f.slice(PREFIXO_PORTARIA.length));
    return Number.isInteger(id) && id > 0 ? { tipo: 'portaria_interfone', idChamada: id } : { tipo: 'interfone' };
  }
  if (f.startsWith(PREFIXO_MORADOR)) {
    const id = Number(f.slice(PREFIXO_MORADOR.length));
    return Number.isInteger(id) && id > 0 ? { tipo: 'morador_interfone', idChamada: id } : { tipo: 'interfone' };
  }
  if (f === 'interfone') return { tipo: 'interfone' };
  if (f === 'credencial_qr' || f.startsWith('cred:')) return { tipo: 'credencial' };
  if (f === 'delivery_portao' || f.startsWith('delivery:')) return { tipo: 'delivery' };
  return null;
}
