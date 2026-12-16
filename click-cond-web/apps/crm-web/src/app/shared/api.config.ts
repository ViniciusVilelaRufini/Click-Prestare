export const API_BASE = '/api';

/**
 * Origem do Socket.IO (tela do console). O /api do CRM passa pelo rewrite do Vercel, que não carrega WebSocket:
 * o socket conecta direto na API. Em desenvolvimento local, na porta 3000.
 */
export const REALTIME_ORIGIN = (() => {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' ? 'http://localhost:3000' : 'https://api.prestarecondominios.com.br';
})();
