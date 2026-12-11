import { valeAlemDeHoje } from './visita-passagem.util';
import { mantemLiberadoNaSaida } from '../visitantes/visitantes.service';

// 11/12/2026 15:00 em Brasília (18:00 UTC).
const AGORA = Date.UTC(2026, 11, 11, 18, 0, 0);
const HOJE_23_59 = new Date(Date.UTC(2026, 11, 12, 2, 59, 59));
const AMANHA_18H = new Date(Date.UTC(2026, 11, 12, 21, 0, 0));

describe('visita recorrente = vale além de hoje (decisão do dono 11/12)', () => {
  it('valeAlemDeHoje: término hoje (mesmo às 23:59) não; amanhã sim; sem término não', () => {
    expect(valeAlemDeHoje(HOJE_23_59, AGORA)).toBe(false);
    expect(valeAlemDeHoje(new Date(AGORA + 3_600_000), AGORA)).toBe(false);
    expect(valeAlemDeHoje(AMANHA_18H, AGORA)).toBe(true);
    expect(valeAlemDeHoje(null, AGORA)).toBe(false);
  });

  it('visitante de um dia (dias_semana de hoje, até 23:59) perde a liberação na saída', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'sex', data_hora_termino: HOJE_23_59 }, AGORA)).toBe(false);
  });

  it('visitante recorrente (semana) continua liberado na saída', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'dom,seg,ter,qua,qui,sex,sab', data_hora_termino: AMANHA_18H }, AGORA)).toBe(true);
  });

  // Segurança 11/12 (A2): o prestador de um dia perde na saída como o visitante; a vaga vigente mantém.
  it('prestador de um dia perde; vaga vigente segue mantendo', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, data_hora_termino: HOJE_23_59 }, AGORA)).toBe(false);
    expect(mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, data_hora_termino: HOJE_23_59 }, AGORA, true)).toBe(true);
    expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: null, data_hora_termino: HOJE_23_59 }, AGORA, true)).toBe(true);
  });
});
