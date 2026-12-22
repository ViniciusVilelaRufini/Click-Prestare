import { LEITURAS_PARA_DESCER, Presenca, textoDaMudanca } from './presenca';

describe('Presenca', () => {
  it('confirma a chegada na segunda leitura igual', () => {
    const p = new Presenca();
    expect(p.ler(1)).toBeNull();
    expect(p.ler(1)).toEqual({ antes: 0, agora: 1 });
    expect(p.ler(1)).toBeNull();
  });

  it('piscada do detector não vira saída; ausência continuada vira', () => {
    const p = new Presenca();
    p.ler(1);
    p.ler(1);
    expect(p.ler(0)).toBeNull();
    expect(p.ler(1)).toBeNull();
    for (let i = 1; i < LEITURAS_PARA_DESCER; i++) expect(p.ler(0)).toBeNull();
    expect(p.ler(0)).toEqual({ antes: 1, agora: 0 });
  });

  it('descreve a mudança', () => {
    expect(textoDaMudanca({ antes: 0, agora: 1 })).toBe('Chegou alguém: 1 pessoa em frente');
    expect(textoDaMudanca({ antes: 3, agora: 2 })).toBe('Saiu alguém: 2 pessoas em frente');
    expect(textoDaMudanca({ antes: 1, agora: 0 })).toBe('Ninguém em frente à câmera');
  });
});
