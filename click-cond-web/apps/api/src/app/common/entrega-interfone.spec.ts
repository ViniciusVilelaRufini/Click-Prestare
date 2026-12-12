import { categoriaDaEmpresa, categoriaDaEntrega, empresaDeEntregaNoTexto, pedeDeixarNaPortaria } from './entrega-interfone';
import { empresaFalada } from '../interfone/empresa-falada';
import { compatibilidadeComAviso } from '../delivery/entrega-interfone';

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
  });

  it('dono 01/12: "Uber" e "99" sozinhos são comida (Delivery); Uber Flash/Envios e 99 Entrega são pacote', () => {
    expect(categoriaDaEntrega({ empresa: 'Uber' })).toBe('comida');
    expect(empresaDeEntregaNoTexto('Uber')).toBe('Uber');
    expect(categoriaDaEntrega({ empresa: '99' })).toBe('comida');
    expect(empresaDeEntregaNoTexto('99')).toBe('99');
    expect(categoriaDaEntrega({ empresa: 'noventa e nove' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: null, motivo: 'sou entregador do 99' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: null, motivo: 'pedido pelo app 99' })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: 'Uber Flash' })).toBe('pacote');
    expect(empresaDeEntregaNoTexto('uber flash')).toBe('Uber Flash');
    expect(categoriaDaEntrega({ empresa: 'Uber Envios' })).toBe('pacote');
    expect(empresaDeEntregaNoTexto('Uber Envios')).toBe('Uber Envios');
    expect(categoriaDaEntrega({ empresa: '99 Entrega' })).toBe('pacote');
    expect(empresaDeEntregaNoTexto('99Entrega')).toBe('99 Entrega');
    expect(categoriaDaEntrega({ empresa: 'Uber Eats' })).toBe('comida');
  });

  it('"99" não casa com número qualquer (apto, valor, telefone, documento)', () => {
    for (const t of ['apto 99', 'R$ 99', 'Bloco A 99', '(17) 99660-8148', '99 caixas', 'casa 99', 'João 99']) {
      expect(empresaDeEntregaNoTexto(t)).toBeNull();
    }
    expect(categoriaDaEntrega({ empresa: null, nomeEntregador: 'Rodrigo', motivo: 'entregar no apto 99' })).toBe('pacote');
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

// Desencontros 12/12 (verificação motivo-tipo#2 e #10): sem a troca acidental por "Zé Delivery", o
// "delivery" dito continua comida; o app ouvido de outro jeito volta ao nome e cai em comida.
describe('entrega do interfone — "delivery" e apps ouvidos de outro jeito (desencontros 12/12)', () => {
  it('"É delivery" sem aplicativo conhecido continua comida; o aviso do iFood casa com "iFood, delivery"', () => {
    expect(categoriaDaEntrega({ empresa: empresaFalada('delivery'), motivo: empresaFalada('É delivery') })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: null, motivo: empresaFalada('Delivery do Bar do João') })).toBe('comida');
    expect(compatibilidadeComAviso('iFood', empresaFalada('iFood, delivery'))).toBe(2);
    expect(compatibilidadeComAviso('Delivery Much', empresaFalada('Delivery Much'))).toBe(2);
  });

  it('Keeta ouvido "Quita" é comida; "que tá pago" não vira Keeta', () => {
    expect(categoriaDaEntrega({ empresa: empresaFalada('Quita') })).toBe('comida');
    expect(categoriaDaEntrega({ empresa: empresaFalada('aí que fome') })).toBe('comida');
    expect(categoriaDaEntrega({ motivo: empresaFalada('entrega de um pacote que tá pago') })).toBe('pacote');
  });
});
