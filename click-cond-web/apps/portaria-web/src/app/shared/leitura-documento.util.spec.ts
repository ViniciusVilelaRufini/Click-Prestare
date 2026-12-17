import { aplicarLeituraDocumento, leituraVazia, resumoLeitura, type RespostaLeituraDocumento } from './leitura-documento.util';

const r = (l: object, c = {}): RespostaLeituraDocumento => ({
  leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l },
  confianca: c,
});

describe('aplicarLeituraDocumento', () => {
  it('preenche só o vazio e formata', () => {
    const res = aplicarLeituraDocumento(
      { nome: '', documento: '___.___.___-__', nascimento: '' },
      ['nome', 'documento', 'nascimento'],
      r({ nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' }, { nome: 'alta', cpf: 'baixa', nascimento: 'alta' }),
    );
    expect(res.valores).toEqual({ nome: 'Ana Souza', documento: '529.982.247-25', nascimento: '19/04/1980' });
    expect(res.preenchidos).toEqual(['nome', 'documento', 'nascimento']);
    expect(res.baixaConfianca).toEqual(['documento']);
    expect(res.divergentes).toEqual([]);
  });

  it('nunca sobrescreve; valor diferente vira divergente; igual não', () => {
    const res = aplicarLeituraDocumento(
      { nome: 'ANA souza', documento: '529.982.247-26' },
      ['nome', 'documento'],
      r({ nome: 'Ana Souza', cpf: '52998224725' }),
    );
    expect(res.valores).toEqual({});
    expect(res.preenchidos).toEqual([]);
    expect(res.divergentes).toEqual(['documento']);
  });

  it('nome compara sem acento e sem caixa; documento pelos dígitos; data pelo valor', () => {
    const res = aplicarLeituraDocumento(
      { nome: 'joao  da conceicao', documento: '52998224725', nascimento: '19/04/1980' },
      ['nome', 'documento', 'nascimento'],
      r({ nome: 'João da Conceição', cpf: '52998224725', nascimento: '1980-04-19' }),
    );
    expect(res.divergentes).toEqual([]);
    expect(res.valores).toEqual({});

    const outra = aplicarLeituraDocumento({ nascimento: '20/04/1980' }, ['nascimento'], r({ nascimento: '1980-04-19' }));
    expect(outra.divergentes).toEqual(['nascimento']);
    const iso = aplicarLeituraDocumento({ nascimento: '1980-04-19' }, ['nascimento'], r({ nascimento: '1980-04-19' }));
    expect(iso.divergentes).toEqual([]);
  });

  it('só os campos pedidos pela tela', () => {
    expect(aplicarLeituraDocumento({}, ['nome'], r({ nome: 'Ana', cpf: '52998224725' })).valores).toEqual({ nome: 'Ana' });
  });

  it('campo sem letra nem dígito conta como vazio; null e undefined também', () => {
    const res = aplicarLeituraDocumento(
      { nome: '  ', documento: null, nascimento: '__/__/____' },
      ['nome', 'documento', 'nascimento'],
      r({ nome: 'Ana', cpf: '52998224725', nascimento: '1980-04-19' }),
    );
    expect(res.preenchidos).toEqual(['nome', 'documento', 'nascimento']);
  });

  it('o RG nunca entra no documento', () => {
    const res = aplicarLeituraDocumento({ documento: '' }, ['documento'], r({ rg: '12.345.678-9' }));
    expect(res.valores).toEqual({});
    expect(res.preenchidos).toEqual([]);
  });

  it('ordem fixa nome, documento, nascimento, qualquer que seja a ordem pedida', () => {
    const res = aplicarLeituraDocumento({}, ['nascimento', 'documento', 'nome'], r({ nome: 'Ana', cpf: '52998224725', nascimento: '1980-04-19' }));
    expect(res.preenchidos).toEqual(['nome', 'documento', 'nascimento']);
  });
});

describe('leituraVazia', () => {
  it('sem nome, CPF nem nascimento é vazia', () => {
    expect(leituraVazia(r({}))).toBe(true);
    expect(leituraVazia(r({ rg: '123' }))).toBe(true);
    expect(leituraVazia(r({ nome: 'Ana' }))).toBe(false);
    expect(leituraVazia(r({ cpf: '52998224725' }))).toBe(false);
    expect(leituraVazia(r({ nascimento: '1980-04-19' }))).toBe(false);
  });
});

describe('resumoLeitura', () => {
  it('resumo', () => {
    expect(resumoLeitura({ valores: {}, preenchidos: ['nome', 'documento'], divergentes: [], baixaConfianca: [] })).toBe(
      'Preenchido do documento: nome, CPF — confira.',
    );
    expect(resumoLeitura({ valores: {}, preenchidos: ['nome', 'documento', 'nascimento'], divergentes: [], baixaConfianca: [] })).toBe(
      'Preenchido do documento: nome, CPF, data de nascimento — confira.',
    );
    expect(resumoLeitura({ valores: {}, preenchidos: [], divergentes: [], baixaConfianca: [] })).toBe(
      'Nada a preencher: os campos já estavam preenchidos.',
    );
  });
});

describe('documento mascarado', () => {
  it('compara só os dígitos que aparecem', () => {
    const lido = r({ cpf: '52998224725' });
    expect(aplicarLeituraDocumento({ documento: '***.***.*47-25' }, ['documento'], lido).divergentes).toEqual([]);
    expect(aplicarLeituraDocumento({ documento: '***.***.*47-26' }, ['documento'], lido).divergentes).toEqual(['documento']);
  });
});
