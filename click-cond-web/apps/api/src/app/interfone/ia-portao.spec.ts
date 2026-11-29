import { condominiosComIa, iaAtende, numeroConsole } from './ia-portao';

/** As três travas da API: lista IA_PORTAO_CONDOMINIOS, central contratada e IA ligada no condomínio. */
describe('condominiosComIa (IA_PORTAO_CONDOMINIOS)', () => {
  it('lista vazia ou ausente → ninguém', () => {
    expect(condominiosComIa({}).size).toBe(0);
    expect(condominiosComIa({ IA_PORTAO_CONDOMINIOS: '' }).size).toBe(0);
    expect(condominiosComIa({ IA_PORTAO_CONDOMINIOS: '   ' }).size).toBe(0);
  });

  it('"1" libera só o 1; "1,7" libera os dois (espaços e vírgula sobrando não atrapalham)', () => {
    expect([...condominiosComIa({ IA_PORTAO_CONDOMINIOS: '1' })]).toEqual([1]);
    expect([...condominiosComIa({ IA_PORTAO_CONDOMINIOS: ' 1 , 7 ,' })].sort()).toEqual([1, 7]);
  });

  it('valor inválido → conjunto vazio (falha fechado)', () => {
    for (const v of ['abc', '1,abc', '1;7', '-1', '0', '1.5', '1 7']) {
      expect(condominiosComIa({ IA_PORTAO_CONDOMINIOS: v }).size).toBe(0);
    }
  });

  it('lê process.env por padrão', () => {
    const antes = process.env['IA_PORTAO_CONDOMINIOS'];
    try {
      process.env['IA_PORTAO_CONDOMINIOS'] = '3';
      expect([...condominiosComIa()]).toEqual([3]);
    } finally {
      if (antes === undefined) delete process.env['IA_PORTAO_CONDOMINIOS'];
      else process.env['IA_PORTAO_CONDOMINIOS'] = antes;
    }
  });
});

describe('iaAtende', () => {
  const ENV = { IA_PORTAO_CONDOMINIOS: '1' };
  const ligado = { central_contratada: 1, ia_portao_ativa: 1 };

  it('as três travas ligadas → true', () => {
    expect(iaAtende({ id_condominio: 1, condominio: ligado }, ENV)).toBe(true);
  });

  it('condomínio fora da lista → false', () => {
    expect(iaAtende({ id_condominio: 2, condominio: ligado }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1, condominio: ligado }, {})).toBe(false);
  });

  it('sem central ou com ia_portao_ativa=0 → false', () => {
    expect(iaAtende({ id_condominio: 1, condominio: { central_contratada: 0, ia_portao_ativa: 1 } }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1, condominio: { central_contratada: 1, ia_portao_ativa: 0 } }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1, condominio: { central_contratada: 1, ia_portao_ativa: null } }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1, condominio: { central_contratada: 1 } }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1, condominio: null }, ENV)).toBe(false);
    expect(iaAtende({ id_condominio: 1 }, ENV)).toBe(false);
  });
});

describe('numeroConsole (bancada 29/11 noite: 0 = IA, 00 = console)', () => {
  it('é o número da portaria duas vezes', () => {
    expect(numeroConsole('0')).toBe('00');
    expect(numeroConsole('9')).toBe('99');
    expect(numeroConsole(' 0 ')).toBe('00');
  });

  it('sem número da portaria → sem console', () => {
    expect(numeroConsole('')).toBeNull();
    expect(numeroConsole(null)).toBeNull();
    expect(numeroConsole(undefined)).toBeNull();
  });
});
