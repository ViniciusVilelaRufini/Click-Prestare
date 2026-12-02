import { origemDiasSemana } from './dias-semana-origem';

describe('origemDiasSemana', () => {
  it('pega os dias e a janela do primeiro registro (na ordem dada) que tem dias', () => {
    const r = origemDiasSemana([
      { dias_semana: '  ', data_hora_inicio: new Date('2026-12-01T10:00:00Z'), data_hora_termino: null },
      { dias_semana: 'ter', data_hora_inicio: new Date('2026-12-01T13:00:00Z'), data_hora_termino: new Date('2026-12-02T02:59:59Z') },
      { dias_semana: 'seg,qua', data_hora_inicio: null, data_hora_termino: null },
    ]);
    expect(r).toEqual({
      dias_semana: 'ter',
      dias_semana_inicio: '2026-12-01T13:00:00.000Z',
      dias_semana_termino: '2026-12-02T02:59:59.000Z',
    });
  });

  it('término nulo (contínuo) sai nulo; sem dias em nenhum registro sai tudo nulo', () => {
    expect(origemDiasSemana([{ dias_semana: 'seg', data_hora_inicio: '2026-12-01T13:00:00Z', data_hora_termino: null }])).toEqual({
      dias_semana: 'seg',
      dias_semana_inicio: '2026-12-01T13:00:00.000Z',
      dias_semana_termino: null,
    });
    expect(origemDiasSemana([{ dias_semana: null }, {}])).toEqual({
      dias_semana: null,
      dias_semana_inicio: null,
      dias_semana_termino: null,
    });
  });
});
