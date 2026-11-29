import { empresaFalada } from './empresa-falada';

/**
 * Leva 3, R4 (visitante sintético com o Nova Sonic real): o reconhecimento de voz escreve o nome do
 * aplicativo como ouviu ("happy" no lugar de Rappi, "ifud" no lugar de iFood). A empresa (e o motivo
 * da entrega) volta ao nome conhecido; sem nome conhecido por perto, fica o que foi dito.
 */
describe('empresaFalada', () => {
  it('nomes ouvidos errado viram o nome conhecido', () => {
    expect(empresaFalada('happy')).toBe('Rappi');
    expect(empresaFalada('Happy')).toBe('Rappi');
    expect(empresaFalada('rapi')).toBe('Rappi');
    expect(empresaFalada('ifud')).toBe('iFood');
    expect(empresaFalada('ai fude')).toBe('iFood');
    expect(empresaFalada('I food')).toBe('iFood');
    expect(empresaFalada('mercado livri')).toBe('Mercado Livre');
    expect(empresaFalada('Mercado libre')).toBe('Mercado Livre');
    expect(empresaFalada('amazon')).toBe('Amazon');
    expect(empresaFalada('chopi')).toBe('Shopee');
    expect(empresaFalada('shoppe')).toBe('Shopee');
    expect(empresaFalada('correio')).toBe('Correios');
    expect(empresaFalada('zé delivery')).toBe('Zé Delivery');
    expect(empresaFalada('ze delivere')).toBe('Zé Delivery');
    expect(empresaFalada('aiqfome')).toBe('Aiqfome');
    expect(empresaFalada('lalamov')).toBe('Lalamove');
    expect(empresaFalada('loggi')).toBe('Loggi');
    expect(empresaFalada('magazine luiza')).toBe('Magalu');
    expect(empresaFalada('noventa e nove')).toBe('99');
    expect(empresaFalada('jadlogue')).toBe('Jadlog');
    expect(empresaFalada('total expres')).toBe('Total Express');
    expect(empresaFalada('ali express')).toBe('AliExpress');
    expect(empresaFalada('americana')).toBe('Americanas');
    expect(empresaFalada('xein')).toBe('Shein');
    expect(empresaFalada('UBER')).toBe('Uber');
  });

  it('o nome dentro de uma frase é trocado no lugar (motivo da entrega)', () => {
    expect(empresaFalada('entrega do happy')).toBe('entrega do Rappi');
    expect(empresaFalada('pedido do ifud para o 106')).toBe('pedido do iFood para o 106');
    expect(empresaFalada('encomenda do mercado livri')).toBe('encomenda do Mercado Livre');
    expect(empresaFalada('Uber Eats')).toBe('Uber Eats');
  });

  it('sem nome conhecido, fica o que foi dito (palavras comuns não viram empresa)', () => {
    expect(empresaFalada('Fibra Net')).toBe('Fibra Net');
    expect(empresaFalada('entrega de pizza')).toBe('entrega de pizza');
    expect(empresaFalada('entrega do rapaz da farmácia')).toBe('entrega do rapaz da farmácia');
    expect(empresaFalada('uma caixa do mercado')).toBe('uma caixa do mercado');
    expect(empresaFalada('compras da loja')).toBe('compras da loja');
    expect(empresaFalada('apartamento 99 do bloco A')).toBe('apartamento 99 do bloco A');
    expect(empresaFalada('entrega no correr do dia')).toBe('entrega no correr do dia');
    expect(empresaFalada('sobre a obra')).toBe('sobre a obra');
    expect(empresaFalada('Correia Instalações')).toBe('Correia Instalações');
  });

  it('revisão r1: chave curta não vira empresa ("apê" não é Rappi); nome de até 6 letras só igual ("Magali" não é Magalu)', () => {
    expect(empresaFalada('entrega no apê 106')).toBe('entrega no apê 106');
    expect(empresaFalada('apê')).toBe('apê');
    expect(empresaFalada('api')).toBe('api');
    expect(empresaFalada('hapi')).toBe('hapi');
    expect(empresaFalada('Magali')).toBe('Magali');
    expect(empresaFalada('amazom')).toBe('amazom');
    expect(empresaFalada('magalu')).toBe('Magalu');
    // "happy" só como a palavra inteira (nunca pela chave fonética curta)
    expect(empresaFalada('happy')).toBe('Rappi');
    expect(empresaFalada('Happy!')).toBe('Rappi!');
    expect(empresaFalada('rapi')).toBe('Rappi');
    expect(empresaFalada('RAPPI')).toBe('Rappi');
  });

  it('vazio e nulo passam como vieram', () => {
    expect(empresaFalada(null)).toBeNull();
    expect(empresaFalada('')).toBe('');
  });
});
