import { documentoFalado } from './documento-falado';

/**
 * Leva 2, D1 (auditoria): o documento chega como a IA escreveu o que ouviu — por extenso, com
 * "ponto", "traço", "meia". Vira algarismos antes de qualquer conferência; letra que sobrar (fora o
 * X final do RG e a sigla do estado no começo) → inválido.
 */
describe('documentoFalado', () => {
  it('por extenso, com meia/uma/duas e separadores ditos → algarismos', () => {
    expect(documentoFalado('quatro cinco três quatro meia meia quatro oito oito cinco dois')).toEqual({ texto: '45346648852', invalido: false });
    expect(documentoFalado('453 ponto 466 traço 488 hífen 52')).toEqual({ texto: '45346648852', invalido: false });
    expect(documentoFalado('zero um dois três quatro cinco seis sete oito nove')).toEqual({ texto: '0123456789', invalido: false });
    expect(documentoFalado('uma duas tres barra 4')).toEqual({ texto: '1234', invalido: false });
    expect(documentoFalado('Quatro, cinco, três. Quatro meia meia')).toEqual({ texto: '453466', invalido: false });
  });

  it('X só no fim (dígito do RG): "xis" ou "x"', () => {
    expect(documentoFalado('um dois três quatro cinco seis sete oito xis')).toEqual({ texto: '12345678X', invalido: false });
    expect(documentoFalado('12.345.678-x')).toEqual({ texto: '12.345.678-x', invalido: false });
    expect(documentoFalado('um xis dois')).toEqual({ texto: null, invalido: true });
  });

  it('letras que sobram → inválido (a IA pergunta de novo)', () => {
    expect(documentoFalado('quatrocentos e cinquenta e três')).toEqual({ texto: null, invalido: true });
    expect(documentoFalado('quatro cinco trez')).toEqual({ texto: null, invalido: true });
    expect(documentoFalado('453PONTO466TRACO52')).toEqual({ texto: null, invalido: true });
    expect(documentoFalado('abc')).toEqual({ texto: null, invalido: true });
  });

  it('já em algarismos (com pontuação) ou com a sigla do estado no começo: como veio', () => {
    expect(documentoFalado('529.982.247-25')).toEqual({ texto: '529.982.247-25', invalido: false });
    expect(documentoFalado('MG-12.345.678')).toEqual({ texto: 'MG-12.345.678', invalido: false });
    expect(documentoFalado('SP7654321')).toEqual({ texto: 'SP7654321', invalido: false });
    expect(documentoFalado('eme gê um dois')).toEqual({ texto: null, invalido: true });
    expect(documentoFalado('MG um dois três')).toEqual({ texto: 'MG123', invalido: false });
    expect(documentoFalado('CPF 529 982 247 25')).toEqual({ texto: '52998224725', invalido: false });
  });

  it('vazio → nada', () => {
    expect(documentoFalado(null)).toEqual({ texto: null, invalido: false });
    expect(documentoFalado('  ')).toEqual({ texto: null, invalido: false });
  });
});

describe('documentoParecido (bloqueio, leva 2 B2)', () => {
  const { documentoParecido } = require('./documento-falado');
  it('igual → exato; a 1 dígito (troca, a mais, a menos) com 7+ dígitos → parecido', () => {
    expect(documentoParecido('529.982.247-25', '52998224725')).toBe('exato');
    expect(documentoParecido('MG-12.345.678', 'mg12345678')).toBe('exato');
    expect(documentoParecido('52998224726', '52998224725')).toBe('parecido');
    expect(documentoParecido('5299822472', '52998224725')).toBe('parecido');
    expect(documentoParecido('529982247255', '52998224725')).toBe('parecido');
    expect(documentoParecido('1234568', '1234567')).toBe('parecido');
  });
  it('2 dígitos de diferença, documento curto ou vazio → null', () => {
    expect(documentoParecido('52998224700', '52998224725')).toBeNull();
    expect(documentoParecido('123457', '123456')).toBeNull();
    expect(documentoParecido(null, '123456')).toBeNull();
    expect(documentoParecido('123456', null)).toBeNull();
  });
});
