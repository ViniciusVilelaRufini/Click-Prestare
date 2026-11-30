import { casaUnidade, normalizarPlaca, palavrasDaBusca } from './busca-unidade.util';

describe('busca-unidade', () => {
  it('separa letras de dígitos e ignora bloco/apto', () => {
    expect(palavrasDaBusca('b104')).toEqual(['b', '104']);
    expect(palavrasDaBusca('Bloco B 104')).toEqual(['b', '104']);
    expect(palavrasDaBusca('Apto 12')).toEqual(['12']);
  });

  it.each(['b 104', 'b104', 'Bloco B 104', 'B-104'])('"%s" acha Bloco B · 104', (t) => {
    expect(casaUnidade(t, 'Bloco B', '104')).toBe(true);
    expect(casaUnidade(t, 'B', '104')).toBe(true);
  });

  it('bloco errado não casa', () => {
    expect(casaUnidade('b 104', 'Bloco C', '104')).toBe(false);
  });

  it('a 106 acha Bloco A · 106', () => {
    expect(casaUnidade('a 106', 'Bloco A', '106')).toBe(true);
  });

  it('busca vazia casa tudo e prefixo de número casa', () => {
    expect(casaUnidade('', 'A', '1')).toBe(true);
    expect(casaUnidade('a 2', 'Bloco A', '201')).toBe(true);
  });

  it('apto com letra ("10A") continua achável', () => {
    expect(casaUnidade('10a', null, '10A')).toBe(true);
  });

  // Revisão final W3/A3: em OR com o nome, "Ap" sozinho casava toda unidade e a lista mostrava tudo.
  it.each(['ap', 'Ap', 'apto', 'bloco', 'Apartamento', 'bloco apto'])('"%s" sozinho (só palavra ignorada) não casa unidade alguma', (t) => {
    expect(casaUnidade(t, 'Bloco B', '104')).toBe(false);
  });

  // Revisão final A5: termo só numérico casa por trecho do número do apto, como antes ("04" acha 104).
  it('termo só numérico casa por trecho do apto', () => {
    expect(casaUnidade('04', 'Bloco B', '104')).toBe(true);
    expect(casaUnidade('apto 04', 'Bloco B', '104')).toBe(true);
    expect(casaUnidade('05', 'Bloco B', '104')).toBe(false);
    expect(casaUnidade('b 04', 'Bloco B', '104')).toBe(false);
  });

  it('normalizarPlaca', () => {
    expect(normalizarPlaca('abc-123')).toBe('ABC123');
    expect(normalizarPlaca('ABC 1D23')).toBe('ABC1D23');
  });
});
