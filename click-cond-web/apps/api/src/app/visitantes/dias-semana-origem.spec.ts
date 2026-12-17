import { diasDaVisitaDeHoje, diasHerdaveis, origemDiasSemana } from './dias-semana-origem';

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

// Produção 17/12/2026: visita 1000128 (quarta 10:37 → 23:59:59 de Brasília, 'qua') — um dia só.
describe('diasHerdaveis', () => {
  it('não herda o dia de uma visita de um dia que vai até 23:59 de Brasília (02:59 UTC do dia seguinte)', () => {
    expect(
      diasHerdaveis({
        dias_semana: 'qua',
        data_hora_inicio: '2026-12-16T13:37:48.000Z',
        data_hora_termino: '2026-12-17T02:59:59.000Z',
      }),
    ).toBeNull();
  });

  it('herda os dias de uma visita recorrente (janela > 24 h)', () => {
    expect(
      diasHerdaveis({ dias_semana: 'seg,qua', data_hora_inicio: '2026-12-01T11:00:00Z', data_hora_termino: '2026-12-31T21:00:00Z' }),
    ).toBe('seg,qua');
  });

  it('sem origem ou sem dias: null', () => {
    expect(diasHerdaveis(null)).toBeNull();
    expect(diasHerdaveis({ dias_semana: ' ', data_hora_inicio: '2026-12-01T11:00:00Z', data_hora_termino: '2026-12-31T21:00:00Z' })).toBeNull();
  });
});

describe('diasDaVisitaDeHoje', () => {
  const quinta1336 = new Date('2026-12-17T16:36:00.000Z');

  it('um dia só, começa hoje (quinta) e os dias não incluem quinta: null, com os dias descartados', () => {
    expect(
      diasDaVisitaDeHoje('qua', new Date('2026-12-17T16:36:00Z'), new Date('2026-12-17T20:36:00Z'), quinta1336),
    ).toEqual({ dias: null, descartados: 'qua' });
  });

  it('o dia de hoje é o de Brasília: quinta 21:30 (sexta 00:30 UTC) com "qui" fica como veio', () => {
    const quinta2130 = new Date('2026-12-18T00:30:00.000Z');
    expect(diasDaVisitaDeHoje('qui', quinta2130, new Date('2026-12-18T02:59:59Z'), quinta2130)).toEqual({ dias: 'qui', descartados: null });
    expect(diasDaVisitaDeHoje('sex', quinta2130, new Date('2026-12-18T02:59:59Z'), quinta2130)).toEqual({ dias: null, descartados: 'sex' });
  });

  it('janela de vários dias (recorrência de verdade) não muda', () => {
    expect(diasDaVisitaDeHoje('qua', quinta1336, new Date('2027-01-16T20:36:00Z'), quinta1336)).toEqual({ dias: 'qua', descartados: null });
  });

  it('sem término (vira recorrência de 1 ano), início em outro dia ou sem dias: não muda', () => {
    expect(diasDaVisitaDeHoje('qua', quinta1336, null, quinta1336)).toEqual({ dias: 'qua', descartados: null });
    expect(
      diasDaVisitaDeHoje('qua', new Date('2026-12-23T13:00:00Z'), new Date('2026-12-23T17:00:00Z'), quinta1336),
    ).toEqual({ dias: 'qua', descartados: null });
    expect(diasDaVisitaDeHoje(null, quinta1336, new Date('2026-12-17T20:36:00Z'), quinta1336)).toEqual({ dias: null, descartados: null });
  });
});
