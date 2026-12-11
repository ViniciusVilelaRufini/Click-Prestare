import { gerarPinUnicoVisita, janelaVencida, terminoPadraoVisita } from './visita-passagem.util';
import { intervaloHojeBrasilia } from './hora-brasilia.util';

/**
 * Segurança 11/12 (A1): visita sem término nunca mais vale para sempre. Na criação o término
 * nulo vira um padrão (visitante: fim de hoje em Brasília; prestador: 365 dias, fim do dia) e,
 * no portão, término nulo é vencido (falha fechado).
 */
describe('janelaVencida — término nulo', () => {
  it('sem término: vencida (antes "nunca vence")', () => {
    expect(janelaVencida({ data_hora_termino: null })).toBe(true);
    expect(janelaVencida({})).toBe(true);
  });
  it('término futuro: não vencida; passado: vencida', () => {
    expect(janelaVencida({ data_hora_termino: new Date(Date.now() + 60_000) })).toBe(false);
    expect(janelaVencida({ data_hora_termino: new Date(Date.now() - 60_000) })).toBe(true);
  });
});

describe('terminoPadraoVisita', () => {
  const agora = new Date('2026-12-11T15:00:00Z').getTime();
  it('mantém o término informado', () => {
    const t = new Date('2026-12-20T10:00:00Z');
    expect(terminoPadraoVisita(t, 0, agora)).toEqual(t);
    expect(terminoPadraoVisita('2026-12-20T10:00:00Z', 1, agora)).toEqual(t);
  });
  it('visitante sem término: fim de hoje em Brasília', () => {
    expect(terminoPadraoVisita(null, 0, agora)).toEqual(intervaloHojeBrasilia(new Date(agora)).fim);
    expect(terminoPadraoVisita(undefined, null, agora)).toEqual(intervaloHojeBrasilia(new Date(agora)).fim);
  });
  it('início no futuro: a conta parte do início', () => {
    const amanha = new Date(agora + 24 * 60 * 60 * 1000);
    expect(terminoPadraoVisita(null, 0, agora, amanha)).toEqual(intervaloHojeBrasilia(amanha).fim);
    expect(terminoPadraoVisita(null, 0, agora, new Date(agora - 60_000))).toEqual(intervaloHojeBrasilia(new Date(agora)).fim);
  });
  it('prestador sem término: fim do dia daqui a 365 dias', () => {
    const esperado = intervaloHojeBrasilia(new Date(agora + 365 * 24 * 60 * 60 * 1000)).fim;
    expect(terminoPadraoVisita(null, 1, agora)).toEqual(esperado);
  });
});

describe('gerarPinUnicoVisita — A5', () => {
  it('evita o PIN de qualquer visita não vencida, mesmo com liberado=0', async () => {
    const visitas = { findFirst: jest.fn(async () => null) };
    const visitantes = { findFirst: jest.fn(async () => null) };
    await gerarPinUnicoVisita({ visitas, visitantes });
    const where = (visitas.findFirst.mock.calls[0] as any)[0].where;
    expect(where.OR).toEqual([{ data_saida: null }, { data_hora_termino: { gt: expect.any(Date) } }]);
  });
});
