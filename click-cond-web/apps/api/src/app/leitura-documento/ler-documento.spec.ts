import {
  extrairLeituraDocumento,
  normalizarCpfLido,
  normalizarNascimentoLido,
  normalizarNomeLido,
  respostaDocumentoVazia,
} from './ler-documento';

const HOJE = new Date('2026-12-17T12:00:00-03:00');

describe('extrairLeituraDocumento', () => {
  it('JSON puro ou dentro de cerca ``` e lixo vira vazio', () => {
    expect(extrairLeituraDocumento('```json\n{"tipo":"CNH","nome":"Ana Souza"}\n```', HOJE).leitura.tipo).toBe('cnh');
    expect(extrairLeituraDocumento('{"tipo":"RG","nome":"Ana Souza"}', HOJE).leitura).toMatchObject({ tipo: 'rg', nome: 'Ana Souza' });
    expect(extrairLeituraDocumento('Aqui está: {"tipo":"CIN","cpf":"52998224725"} pronto', HOJE).leitura).toMatchObject({
      tipo: 'cin',
      cpf: '52998224725',
    });
    expect(extrairLeituraDocumento('não sei', HOJE)).toEqual(respostaDocumentoVazia());
    expect(extrairLeituraDocumento('', HOJE)).toEqual(respostaDocumentoVazia());
    expect(extrairLeituraDocumento('[1,2]', HOJE)).toEqual(respostaDocumentoVazia());
  });

  it('rg e órgão emissor saneados; tipo fora da lista vira outro', () => {
    const r = extrairLeituraDocumento('{"tipo":"passaporte","rg":"12.345.678-9","orgao_emissor":"ssp/sp"}', HOJE);
    expect(r.leitura).toMatchObject({ tipo: 'outro', rg: '12.345.678-9', orgao_emissor: 'SSP/SP' });
  });

  it('campo lido com tipo ausente, nulo ou ilegível: tipo vira outro', () => {
    expect(extrairLeituraDocumento('{"nome":"Ana Souza"}', HOJE).leitura.tipo).toBe('outro');
    expect(extrairLeituraDocumento('{"tipo":null,"cpf":"52998224725"}', HOJE).leitura.tipo).toBe('outro');
    expect(extrairLeituraDocumento('{"tipo":"N/A","rg":"12.345.678-9"}', HOJE).leitura.tipo).toBe('outro');
  });

  it('rg sem dígito, longo demais ou com caractere estranho vira null; órgão com dígito ou longo vira null', () => {
    const r = extrairLeituraDocumento(
      '{"nome":"Ana Souza","rg":"ABC","orgao_emissor":"SSP1"}',
      HOJE,
    );
    expect(r.leitura).toMatchObject({ rg: null, orgao_emissor: null });
    expect(extrairLeituraDocumento('{"rg":"123456789012345678901"}', HOJE).leitura.rg).toBeNull();
    expect(extrairLeituraDocumento('{"rg":"12#34"}', HOJE).leitura.rg).toBeNull();
    expect(extrairLeituraDocumento('{"rg":"MG-12.345.678"}', HOJE).leitura.rg).toBe('MG-12.345.678');
    expect(extrairLeituraDocumento('{"rg":"123","orgao_emissor":"SECRETARIA DE SEGURANCA"}', HOJE).leitura.orgao_emissor).toBeNull();
    expect(extrairLeituraDocumento('{"rg":"123","orgao_emissor":"DETRAN-SP"}', HOJE).leitura.orgao_emissor).toBe('DETRAN-SP');
  });

  it('placeholders viram ausentes; tipo null quando nenhum outro campo foi lido', () => {
    const r = extrairLeituraDocumento('{"tipo":"RG","nome":"N/A","cpf":"null","nascimento":"-","rg":"ilegível"}', HOJE);
    expect(r).toEqual(respostaDocumentoVazia());
  });

  it('confiança: alta por padrão, baixa nas chaves de "duvidas", e só para campos válidos', () => {
    const r = extrairLeituraDocumento(
      '{"nome":"Ana Souza","cpf":"52998224725","nascimento":"31/02/1990","duvidas":["cpf","nascimento"]}',
      HOJE,
    );
    expect(r.confianca).toEqual({ nome: 'alta', cpf: 'baixa' });
    expect(r.leitura.nascimento).toBeNull();
  });

  it('duvidas que não é lista é ignorada', () => {
    const r = extrairLeituraDocumento('{"nome":"Ana Souza","duvidas":"nome"}', HOJE);
    expect(r.confianca).toEqual({ nome: 'alta' });
  });
});

describe('normalizarCpfLido', () => {
  it('CPF: só dígitos com DV certo', () => {
    expect(normalizarCpfLido('529.982.247-25')).toBe('52998224725');
    expect(normalizarCpfLido('529.982.247-24')).toBeNull();
    expect(normalizarCpfLido('111.111.111-11')).toBeNull();
    expect(normalizarCpfLido(52998224725)).toBe('52998224725');
    expect(normalizarCpfLido(null)).toBeNull();
    expect(normalizarCpfLido('5299822472')).toBeNull();
  });
});

describe('normalizarNascimentoLido', () => {
  it('nascimento: DD/MM/AAAA ou AAAA-MM-DD, real, passado, idade ≤ 120', () => {
    expect(normalizarNascimentoLido('19/04/1980', HOJE)).toBe('1980-04-19');
    expect(normalizarNascimentoLido('1980-04-19', HOJE)).toBe('1980-04-19');
    expect(normalizarNascimentoLido('31/02/1980', HOJE)).toBeNull();
    expect(normalizarNascimentoLido('18/12/2026', HOJE)).toBeNull();
    expect(normalizarNascimentoLido('01/01/1900', HOJE)).toBeNull();
  });

  it('hoje não é passado; ontem é; 29/02 só em ano bissexto; lixo vira null', () => {
    expect(normalizarNascimentoLido('17/12/2026', HOJE)).toBeNull();
    expect(normalizarNascimentoLido('16/12/2026', HOJE)).toBe('2026-12-16');
    expect(normalizarNascimentoLido('29/02/2000', HOJE)).toBe('2000-02-29');
    expect(normalizarNascimentoLido('29/02/1999', HOJE)).toBeNull();
    expect(normalizarNascimentoLido('abc', HOJE)).toBeNull();
    expect(normalizarNascimentoLido(19800419, HOJE)).toBeNull();
  });

  it('idade de exatamente 120 anos passa; 120 e um dia não', () => {
    expect(normalizarNascimentoLido('17/12/1906', HOJE)).toBe('1906-12-17');
    expect(normalizarNascimentoLido('16/12/1906', HOJE)).toBeNull();
  });

  it('hoje é calculado no fuso -03:00', () => {
    // 01:00 UTC do dia 18 ainda é dia 17 em São Paulo.
    const quaseMeiaNoite = new Date('2026-12-18T01:00:00Z');
    expect(normalizarNascimentoLido('17/12/2026', quaseMeiaNoite)).toBeNull();
    expect(normalizarNascimentoLido('16/12/2026', quaseMeiaNoite)).toBe('2026-12-16');
  });
});

describe('normalizarNomeLido', () => {
  it('nome: CAIXA ALTA vira nome normal com partículas minúsculas; placeholder vira null', () => {
    expect(normalizarNomeLido('MARIA DA SILVA  DOS SANTOS')).toBe('Maria da Silva dos Santos');
    expect(normalizarNomeLido('João de Souza')).toBe('João de Souza');
    expect(normalizarNomeLido('ilegível')).toBeNull();
    expect(normalizarNomeLido('12345')).toBeNull();
  });

  it('acentos em caixa alta, partícula "E", tamanho mínimo e máximo', () => {
    expect(normalizarNomeLido('JOSÉ E ÂNGELA')).toBe('José e Ângela');
    expect(normalizarNomeLido('  ANA  ')).toBe('Ana');
    expect(normalizarNomeLido('Al')).toBeNull();
    expect(normalizarNomeLido('A'.repeat(121))).toBeNull();
    expect(normalizarNomeLido(42)).toBeNull();
  });
});
