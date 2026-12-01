import { categoriaDaEmpresa, categoriaDaEntrega, empresaDeEntregaNoTexto, pedeDeixarNaPortaria } from './entrega-interfone';

/** Decisão do dono (01/12): Delivery só para comida; o resto (inclusive empresa desconhecida) é Encomendas. */
describe('entrega do interfone — comida x pacote', () => {
  it.each([
    ['iFood', 'comida'],
    ['ifood', 'comida'],
    ['Rappi', 'comida'],
    ['99 Food', 'comida'],
    ['Uber Eats', 'comida'],
    ['Aiqfome', 'comida'],
    ['Zé Delivery', 'comida'],
    ['Keeta', 'comida'],
    ['Anota Aí', 'comida'],
    ['Mercado Livre', 'pacote'],
    ['Amazon', 'pacote'],
    ['Correios', 'pacote'],
    ['Sedex', 'pacote'],
    ['Shopee', 'pacote'],
    ['Shein', 'pacote'],
    ['Magazine Luiza', 'pacote'],
    ['Americanas', 'pacote'],
    ['AliExpress', 'pacote'],
    ['Jadlog', 'pacote'],
    ['Loggi', 'pacote'],
    ['Total Express', 'pacote'],
  ])('%s → %s', (empresa, categoria) => {
    expect(categoriaDaEmpresa(empresa)).toBe(categoria);
    expect(categoriaDaEntrega({ empresa })).toBe(categoria);
  });

  it('nome normalizado na lista única', () => {
    expect(empresaDeEntregaNoTexto('pedido do IFOOD')).toBe('iFood');
    expect(empresaDeEntregaNoTexto('magazine luiza')).toBe('Magalu');
    expect(empresaDeEntregaNoTexto('Pizzaria do Zé')).toBeNull();
  });

  it('empresa desconhecida ou não dita → pacote (Encomendas)', () => {
    expect(categoriaDaEntrega({ empresa: null })).toBe('pacote');
    expect(categoriaDaEntrega({ empresa: 'Transportadora Xis', nomeEntregador: 'Rodrigo', motivo: 'Entrega de móveis' })).toBe('pacote');
    expect(categoriaDaEntrega({ empresa: 'Uber' })).toBe('pacote');
  });

  it('empresa citada no nome digitado pelo porteiro ou no motivo', () => {
    expect(categoriaDaEntrega({ empresa: null, nomeEntregador: 'João iFood' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: null, motivo: 'pacote do Mercado Livre' })).toBe('pacote');
  });

  it('comida sem aplicativo ("lanche", "pizza", "restaurante") → comida', () => {
    expect(categoriaDaEntrega({ empresa: null, motivo: 'deixar um lanche' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: 'Pizzaria do Zé' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: null, motivo: 'entrega do restaurante' })).toBe('comida');
    // A empresa conhecida manda sobre a palavra.
    expect(categoriaDaEntrega({ empresa: 'Amazon', motivo: 'lanche' })).toBe('pacote');
  });

  it('"deixe na portaria" na resposta do morador', () => {
    expect(pedeDeixarNaPortaria('Deixe na portaria')).toBe(true);
    expect(pedeDeixarNaPortaria('pode deixar na portaria, obrigado')).toBe(true);
    expect(pedeDeixarNaPortaria('Já desço')).toBe(false);
    expect(pedeDeixarNaPortaria('não deixe na portaria')).toBe(false);
    expect(pedeDeixarNaPortaria(null)).toBe(false);
  });
});
