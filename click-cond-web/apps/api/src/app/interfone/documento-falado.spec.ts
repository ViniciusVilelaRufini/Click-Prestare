import { documentoFalado, normalizarDocumento, tipoDoDocumentoDito } from './documento-falado';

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

/**
 * Desencontros 12/12 (caçador documento#1 e #8): passaporte, RNM/CRNM e RG com o órgão emissor ou a UF no
 * fim viravam documento_invalido sempre, e o entregador imigrante nunca tinha a entrega avisada; o CPF
 * ditado em grupos ("trezentos e vinte e um, seiscentos e cinquenta e quatro…") também.
 */
describe('documentoFalado — outros documentos, órgão emissor e CPF em grupos (desencontros 12/12)', () => {
  const ok = (v: string, tipo?: string) => {
    const r = documentoFalado(v, tipo);
    return r.invalido ? 'invalido' : normalizarDocumento(r.texto);
  };

  it('tipo outro (passaporte, RNM/CRNM): as letras fazem parte do documento', () => {
    expect(documentoFalado('V123456-7', 'outro')).toEqual({ texto: 'V1234567', invalido: false });
    expect(documentoFalado('FZ123456', 'outro')).toEqual({ texto: 'FZ123456', invalido: false });
    expect(ok('F Z um dois três quatro cinco seis', 'outro')).toBe('FZ123456');
    expect(ok('V, um dois três quatro cinco seis, traço sete', 'outro')).toBe('V1234567');
    expect(ok('RNM V123456-7', 'outro')).toBe('V1234567');
    expect(ok('passaporte FZ 123456', 'outro')).toBe('FZ123456');
    expect(ok('é o RNM V123456-7', 'outro')).toBe('V1234567');
    expect(ok('V123456-7, é o RNM', 'outro')).toBe('V1234567');
    expect(ok('A1234567', 'outro')).toBe('A1234567');
    // sem dígito suficiente ou palavra solta: inválido, como antes
    expect(ok('FZ', 'outro')).toBe('invalido');
    expect(ok('não sei o número', 'outro')).toBe('invalido');
  });

  it('RG com o órgão emissor ou a UF no fim: o fim é ignorado; letra do estado no começo fica', () => {
    expect(ok('12.345.678-9 SSP/SP', 'rg')).toBe('123456789');
    expect(ok('12.345.678-9 de SP', 'rg')).toBe('123456789');
    expect(ok('12.345.678-X SSP SP', 'rg')).toBe('12345678X');
    expect(ok('um dois três quatro cinco seis sete oito nove, SSP de São Paulo', 'rg')).toBe('123456789');
    expect(ok('M 8123456', 'rg')).toBe('M8123456');
    expect(ok('12.345.678-9 SSP/SP')).toBe('123456789');
    // Revisão 12/12: "é", "o" e "a" soltos no começo são o verbo e o artigo da frase, não a letra do estado; letra
    // que não é inicial de estado também não ("Z 8123456" continua inválido, como antes).
    expect(ok('é 12.345.678-9', 'rg')).toBe('123456789');
    expect(ok('o RG é 12.345.678-9', 'rg')).toBe('123456789');
    expect(ok('a 8123456', 'rg')).toBe('8123456');
    expect(ok('Z 8123456', 'rg')).toBe('invalido');
    // CPF continua só com o CPF
    expect(ok('quatrocentos e cinquenta', 'cpf')).toBe('invalido');
  });

  it('CPF ditado em grupos por extenso: aceito com 11 dígitos e dígito verificador certo', () => {
    expect(ok('trezentos e vinte e um ponto seiscentos e cinquenta e quatro ponto novecentos e oitenta e sete traço noventa e um', 'cpf')).toBe('32165498791');
    expect(ok('Quinhentos e vinte e nove, novecentos e oitenta e dois, duzentos e quarenta e sete, vinte e cinco', 'cpf')).toBe('52998224725');
    expect(ok('Meia meia três, um meia dois, zero nove meia, quatorze', 'cpf')).toBe('66316209614');
    expect(ok('Quinhentos e vinte e nove, novecentos e oitenta e dois, duzentos e quarenta e sete, vinte e cinco')).toBe('52998224725');
    // dígito verificador errado ou poucos dígitos: inválido como antes
    expect(ok('trezentos e cinco zero zero um cento e dez quarenta', 'cpf')).toBe('invalido');
    expect(ok('quatrocentos e cinquenta e três')).toBe('invalido');
    expect(ok('quatrocentos e cinquenta e três', 'rg')).toBe('invalido');
  });

  // Integração (12/12): o serviço de voz manda até 120 caracteres (o CPF por extenso); o lido vai a um VARCHAR(50).
  it('o documento lido com mais de 50 caracteres é inválido (a IA pergunta de novo)', () => {
    expect(ok('1'.repeat(51))).toBe('invalido');
    expect(ok('um '.repeat(51).trim(), 'rg')).toBe('invalido');
    expect(documentoFalado('1'.repeat(50)).invalido).toBe(false);
  });
});

describe('tipoDoDocumentoDito — o RG mandado como cpf (desencontros 12/12, documento#7)', () => {
  it('com letra (X no fim, UF no começo) ou órgão emissor no fim é o RG', () => {
    for (const d of ['12.345.678-X', 'um dois três quatro cinco seis sete oito xis', 'MG-12.345.678', '12.345.678-9 SSP/SP', '12.345.678-9 SSP SP']) {
      expect({ d, t: tipoDoDocumentoDito(d, 'cpf') }).toEqual({ d, t: 'rg' });
    }
  });

  it('só algarismos (o CPF cortado ou o CPF certo), outro tipo ou sem documento: o tipo fica como veio', () => {
    expect(tipoDoDocumentoDito('29.982.247-25', 'cpf')).toBe('cpf');
    expect(tipoDoDocumentoDito('529.982.247-25', 'cpf')).toBe('cpf');
    expect(tipoDoDocumentoDito('cpf cinco dois nove nove oito dois dois quatro sete dois', 'cpf')).toBe('cpf');
    expect(tipoDoDocumentoDito('12.345.678-X', 'rg')).toBe('rg');
    expect(tipoDoDocumentoDito('V123456-7', 'outro')).toBe('outro');
    expect(tipoDoDocumentoDito(null, 'cpf')).toBe('cpf');
    expect(tipoDoDocumentoDito('12.345.678-X', undefined)).toBeUndefined();
    // Revisão 12/12: o "é"/"o" da frase antes do CPF cortado não é a letra do estado — segue cpf (e documento_invalido).
    for (const d of ['é 1234567890', 'o 1234567890', 'é 12345', 'É o 529.982.247-2']) {
      expect({ d, t: tipoDoDocumentoDito(d, 'cpf') }).toEqual({ d, t: 'cpf' });
    }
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
