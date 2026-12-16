/**
 * Token do SuporteTelaService para quem não pode importar a classe (o RealtimeGateway: o serviço importa o
 * SuporteConversasService, que importa o gateway, e o ciclo de import deixaria a classe indefinida).
 */
export const SUPORTE_TELA = 'SUPORTE_TELA';
