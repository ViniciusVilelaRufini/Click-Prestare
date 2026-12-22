import { Permanencia } from './permanencia';

describe('Permanencia', () => {
  it('uma leitura isolada não vale; confirmada, conta desde a primeira', () => {
    const p = new Permanencia();
    expect(p.ler(true, 0)).toBeNull();
    expect(p.ler(false, 1_000)).toBeNull();
    expect(p.ler(false, 6_000)).toBeNull();
    expect(p.ler(true, 10_000)).toBeNull();
    expect(p.ler(true, 11_000)).toBe(1_000);
  });
  it('o detector pisca por menos de 5 s: é a mesma presença; mais que isso, saiu', () => {
    const p = new Permanencia();
    p.ler(true, 0);
    p.ler(true, 1_000);
    expect(p.ler(false, 5_000)).toBe(5_000);
    expect(p.ler(true, 5_500)).toBe(5_500);
    expect(p.ler(false, 10_500)).toBeNull();
    expect(p.ler(true, 11_000)).toBeNull();
  });
});
