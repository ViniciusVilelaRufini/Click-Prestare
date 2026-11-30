import {
  dataHoraSaoPaulo, diaMesSaoPaulo, diaSaoPaulo, formatarSaoPauloLocal, horaSaoPaulo, instanteSaoPaulo, minutosDoDiaSaoPaulo,
} from './sao-paulo-time';

describe('sao-paulo-time', () => {
  it('formata em Brasilia independente do fuso do navegador', () => {
    // 2026-11-26T02:30Z = 25/11 23:30 em Brasilia
    expect(formatarSaoPauloLocal(Date.parse('2026-11-26T02:30:00Z'))).toBe('2026-11-25T23:30');
  });
  it('le o texto local como Brasilia e faz ida e volta', () => {
    const ms = instanteSaoPaulo('2026-11-25T23:30');
    expect(new Date(ms).toISOString()).toBe('2026-11-26T02:30:00.000Z');
    expect(formatarSaoPauloLocal(ms)).toBe('2026-11-25T23:30');
    expect(instanteSaoPaulo('')).toBeNaN();
  });

  it('formatadores de exibicao usam Brasilia (02:30Z = 25/11 23:30)', () => {
    const iso = '2026-11-26T02:30:00Z';
    expect(horaSaoPaulo(iso)).toBe('23:30');
    expect(diaSaoPaulo(iso)).toBe('2026-11-25');
    expect(diaMesSaoPaulo(iso)).toBe('25/11');
    expect(dataHoraSaoPaulo(iso)).toBe('25/11/2026 23:30');
    expect(dataHoraSaoPaulo(iso, true)).toBe('25/11/26 23:30');
    expect(minutosDoDiaSaoPaulo(Date.parse(iso))).toBe(23 * 60 + 30);
  });
  it('entrada invalida devolve vazio', () => {
    expect(horaSaoPaulo('lixo')).toBe('');
    expect(diaSaoPaulo(NaN)).toBe('');
    expect(dataHoraSaoPaulo(null)).toBe('');
  });
});
