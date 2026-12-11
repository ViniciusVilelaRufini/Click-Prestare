import {
  ALARME_CRITICO_LIBERADO,
  FASE_TODOS_MS,
  MAX_PASSOS_INDIVIDUAIS,
  PASSO_ESPERA,
  PASSO_INDIVIDUAL_MS,
  PASSO_TODOS,
  RETOQUE_MS,
  TICK_MS,
  esperaEmergenciaMs,
  lerFila,
  proximoEm,
  proximoPasso,
} from './alarme-regras';

describe('alarme-regras', () => {
  it('tempos da spec (D1)', () => {
    expect(PASSO_INDIVIDUAL_MS).toBe(60_000);
    expect(RETOQUE_MS).toBe(30_000);
    expect(MAX_PASSOS_INDIVIDUAIS).toBe(3);
    expect(FASE_TODOS_MS).toBe(180_000);
    expect(TICK_MS).toBe(5_000);
    expect(ALARME_CRITICO_LIBERADO).toBe(false);
  });

  it('espera da emergência = janela de toque do condomínio + 5 s, com os limites do interfone', () => {
    expect(esperaEmergenciaMs(30)).toBe(35_000);
    expect(esperaEmergenciaMs(null)).toBe(35_000);
    expect(esperaEmergenciaMs(5)).toBe(20_000);
    expect(esperaEmergenciaMs(600)).toBe(65_000);
  });

  it('próximo passo: até o 3º individual ou o último da fila; depois, todos', () => {
    expect(proximoPasso(0, 3)).toBe(1);
    expect(proximoPasso(1, 3)).toBe(2);
    expect(proximoPasso(2, 3)).toBe(PASSO_TODOS);
    expect(proximoPasso(2, 5)).toBe(PASSO_TODOS);
    expect(proximoPasso(0, 1)).toBe(PASSO_TODOS);
  });

  it('próximo_em: re-toque de 30 s ou o fim do passo; espera confere a cada tick', () => {
    expect(proximoEm(0, 0, 0, 0).getTime()).toBe(30_000);
    expect(proximoEm(0, 0, 40_000, 0).getTime()).toBe(60_000);
    expect(proximoEm(PASSO_TODOS, 0, 170_000, 0).getTime()).toBe(180_000);
    expect(proximoEm(PASSO_ESPERA, 0, 0, 35_000).getTime()).toBe(5_000);
    expect(proximoEm(PASSO_ESPERA, 0, 33_000, 35_000).getTime()).toBe(35_000);
  });

  it('lerFila tolera lixo', () => {
    expect(lerFila('[3,1,"2"]')).toEqual([3, 1, 2]);
    expect(lerFila('x')).toEqual([]);
    expect(lerFila(null)).toEqual([]);
  });
});
