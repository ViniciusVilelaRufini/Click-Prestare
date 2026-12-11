import { horaMinutoBrasilia } from './hora-brasilia.util';

describe('horaMinutoBrasilia (regras de horário dos leitores)', () => {
  it('converte UTC para o relógio de Brasília (UTC-3), não a hora do servidor', () => {
    expect(horaMinutoBrasilia(new Date(Date.UTC(2026, 11, 11, 11, 5)))).toBe('08:05');
    expect(horaMinutoBrasilia(new Date(Date.UTC(2026, 11, 11, 20, 0)))).toBe('17:00');
    expect(horaMinutoBrasilia(new Date(Date.UTC(2026, 11, 12, 2, 30)))).toBe('23:30');
    expect(horaMinutoBrasilia(new Date(Date.UTC(2026, 11, 12, 3, 0)))).toBe('00:00');
  });
});
