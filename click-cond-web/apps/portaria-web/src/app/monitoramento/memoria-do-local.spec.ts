import { MemoriaDoLocal, guardarMemoria, lerMemoria, versaoDaMalha } from './memoria-do-local';

const memoria: MemoriaDoLocal = { v: 1, molde: 'a', cameras: { webcam: { posicao: [1, 2, 3], giro: 0.5, inclinacao: 0, rolagem: 0 } }, portas: [0.65], mudancas: { v: 1 } };

describe('memória do local', () => {
  beforeEach(() => localStorage.clear());

  it('cada condomínio lembra só do seu', () => {
    guardarMemoria(1, memoria);
    expect(lerMemoria(1, 'a', 1)).toEqual(memoria);
    expect(lerMemoria(2, 'a', 1)).toBeNull();
  });

  it('molde novo, outro número de portas ou dado estragado: começa do zero', () => {
    guardarMemoria(1, memoria);
    expect(lerMemoria(1, 'b', 1)).toBeNull();
    expect(lerMemoria(1, 'a', 2)).toBeNull();
    localStorage.setItem('prestare.monitoramento.local.1', '{oi');
    expect(lerMemoria(1, 'a', 1)).toBeNull();
    guardarMemoria(1, { ...memoria, cameras: { webcam: { ...memoria.cameras.webcam!, giro: NaN } } });
    expect(lerMemoria(1, 'a', 1)!.cameras).toEqual({});
  });

  it('a versão muda quando o molde muda', () => {
    const m = { pos: [0, 1, 2], idx: [0, 1, 2] };
    expect(versaoDaMalha(m)).toBe(versaoDaMalha({ ...m }));
    expect(versaoDaMalha(m)).not.toBe(versaoDaMalha({ ...m, pos: [0, 1, 2.1] }));
  });
});
