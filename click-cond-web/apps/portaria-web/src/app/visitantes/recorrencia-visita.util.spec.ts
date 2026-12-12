import { avisoVisitaDeUmDia, ehVisitaRecorrente } from './recorrencia-visita.util';

/**
 * "Visitante recorrente" só quando a visita vale por mais de um dia. O cadastro pelo interfone com
 * validade "hoje" grava `dias_semana` = o dia de hoje (truque para a liberação sobreviver à saída
 * até 23:59): sem este critério a visita de um dia só aparecia como recorrente, com só "Ter" marcado.
 */
describe('ehVisitaRecorrente', () => {
  // 01/12/2026 10:00 e 23:59:59 em Brasília (UTC-3).
  const ini = '2026-12-01T13:00:00.000Z';
  const fimDoDia = '2026-12-02T02:59:59.000Z';

  it('sem dias_semana não é recorrente', () => {
    expect(ehVisitaRecorrente({ dias_semana: null, data_hora_inicio: ini, data_hora_termino: null })).toBe(false);
    expect(ehVisitaRecorrente({ dias_semana: '  ', dias_semana_inicio: ini, dias_semana_termino: null })).toBe(false);
  });

  it('visita de hoje até 23:59 (interfone "hoje") NÃO é recorrente', () => {
    expect(ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: ini, dias_semana_termino: fimDoDia })).toBe(false);
  });

  // Regra do dono 11/12: recorrente = janela > 24 h. Passar da meia-noite não basta.
  it('janela de até 24 h que atravessa a meia-noite NÃO é recorrente; exatamente 24 h também não', () => {
    expect(
      ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: ini, dias_semana_termino: '2026-12-02T03:00:00.000Z' }),
    ).toBe(false);
    // 22:01 → 02:01 (Brasília): o caso de produção.
    expect(
      ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: '2026-12-02T01:01:00.000Z', dias_semana_termino: '2026-12-02T05:01:00.000Z' }),
    ).toBe(false);
    expect(
      ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: ini, dias_semana_termino: '2026-12-02T13:00:00.000Z' }),
    ).toBe(false);
  });

  it('janela maior que 24 h é recorrente (24 h + 1 min, semana)', () => {
    expect(
      ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: ini, dias_semana_termino: '2026-12-02T13:01:00.000Z' }),
    ).toBe(true);
    expect(
      ehVisitaRecorrente({ dias_semana: 'seg,ter,qua,qui,sex', dias_semana_inicio: ini, dias_semana_termino: '2026-12-31T02:59:59.000Z' }),
    ).toBe(true);
  });

  it('término nulo NÃO é recorrente (a API trata término nulo como vencido)', () => {
    expect(ehVisitaRecorrente({ dias_semana: 'seg', dias_semana_inicio: ini, dias_semana_termino: null })).toBe(false);
  });

  it('usa a janela da visita dos dias (dias_semana_*) antes da janela da principal', () => {
    expect(
      ehVisitaRecorrente({
        dias_semana: 'ter',
        dias_semana_inicio: ini,
        dias_semana_termino: fimDoDia,
        data_hora_inicio: ini,
        data_hora_termino: null,
      }),
    ).toBe(false);
  });

  it('API antiga (sem dias_semana_*): cai na janela da principal', () => {
    expect(ehVisitaRecorrente({ dias_semana: 'ter', data_hora_inicio: ini, data_hora_termino: fimDoDia })).toBe(false);
    expect(ehVisitaRecorrente({ dias_semana: 'ter', data_hora_inicio: ini, data_hora_termino: null })).toBe(false);
  });

  it('sem início conhecido não é recorrente (na dúvida, a saída revoga — como a API)', () => {
    expect(ehVisitaRecorrente({ dias_semana: 'ter', dias_semana_inicio: null, dias_semana_termino: fimDoDia })).toBe(false);
  });
});

describe('avisoVisitaDeUmDia', () => {
  const agora = Date.parse('2026-12-01T18:00:00.000Z');

  it('visita de hoje: "Visita de hoje (até 23:59) — sem recorrência"', () => {
    expect(
      avisoVisitaDeUmDia(
        { dias_semana: 'ter', dias_semana_inicio: '2026-12-01T13:00:00.000Z', dias_semana_termino: '2026-12-02T02:59:59.000Z' },
        agora,
      ),
    ).toBe('Visita de hoje (até 23:59) — sem recorrência');
  });

  it('visita de um dia que já passou diz o dia', () => {
    expect(
      avisoVisitaDeUmDia(
        { dias_semana: 'sex', dias_semana_inicio: '2026-11-27T13:00:00.000Z', dias_semana_termino: '2026-11-28T02:59:59.000Z' },
        agora,
      ),
    ).toBe('Visita de um dia só (27/11, até 23:59) — sem recorrência');
  });

  it('recorrente ou sem dias: null', () => {
    expect(
      avisoVisitaDeUmDia({ dias_semana: 'seg', dias_semana_inicio: '2026-12-01T13:00:00.000Z', dias_semana_termino: '2026-12-31T02:59:59.000Z' }, agora),
    ).toBeNull();
    expect(avisoVisitaDeUmDia({ dias_semana: null }, agora)).toBeNull();
  });

  it('sem término não mostra "(até )": null', () => {
    expect(
      avisoVisitaDeUmDia({ dias_semana: 'seg', dias_semana_inicio: '2026-12-01T13:00:00.000Z', dias_semana_termino: null }, agora),
    ).toBeNull();
  });
});
