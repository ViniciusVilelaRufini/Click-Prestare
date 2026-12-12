import { ehJanelaRecorrente } from './visita-passagem.util';
import { mantemLiberadoNaSaida } from '../visitantes/visitantes.service';

const MIN = 60_000;
const H = 60 * MIN;
const DIA = 24 * H;

// 11/12/2026 22:01 em Brasília (01:01 UTC do dia 12) — o caso de produção.
const INICIO_NOITE = new Date(Date.UTC(2026, 11, 12, 1, 1, 0));
const FIM_4H = new Date(INICIO_NOITE.getTime() + 4 * H); // 02:01 de 12/12 (Brasília)
const SAIDA_22_08 = INICIO_NOITE.getTime() + 7 * MIN;

// 11/12/2026 15:00 em Brasília (18:00 UTC).
const AGORA = Date.UTC(2026, 11, 11, 18, 0, 0);
const HOJE_23_59 = new Date(Date.UTC(2026, 11, 12, 2, 59, 59));

describe('visita recorrente = janela maior que 24 h (decisão do dono 11/12, vinculante)', () => {
  describe('ehJanelaRecorrente', () => {
    it('janela de 4 h que atravessa a meia-noite (22:01 → 02:01) não é recorrente', () => {
      expect(ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: FIM_4H })).toBe(false);
    });

    it('visita agendada para amanhã 08–18 não é recorrente', () => {
      const ini = new Date(Date.UTC(2026, 11, 12, 11, 0, 0));
      const fim = new Date(Date.UTC(2026, 11, 12, 21, 0, 0));
      expect(ehJanelaRecorrente({ data_hora_inicio: ini, data_hora_termino: fim })).toBe(false);
    });

    it('exatamente 24 h não é recorrente; 24 h + 1 min é', () => {
      expect(ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + DIA) })).toBe(false);
      expect(
        ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + DIA + MIN) }),
      ).toBe(true);
    });

    it('"esta semana" e "sempre" são recorrentes', () => {
      expect(ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + 7 * DIA) })).toBe(true);
      expect(ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + 365 * DIA) })).toBe(true);
    });

    it('sem início usa created_at; sem término (ou sem base) não é recorrente', () => {
      const fim = new Date(INICIO_NOITE.getTime() + 2 * DIA);
      expect(ehJanelaRecorrente({ data_hora_inicio: null, created_at: INICIO_NOITE, data_hora_termino: fim })).toBe(true);
      expect(ehJanelaRecorrente({ data_hora_inicio: null, created_at: INICIO_NOITE, data_hora_termino: FIM_4H })).toBe(false);
      expect(ehJanelaRecorrente({ data_hora_inicio: null, created_at: null, data_hora_termino: fim })).toBe(false);
      expect(ehJanelaRecorrente({ data_hora_inicio: INICIO_NOITE, data_hora_termino: null })).toBe(false);
    });
  });

  describe('mantemLiberadoNaSaida', () => {
    it('prestador 22:01 → 02:01 que sai às 22:08 perde a liberação (produção 11/12)', () => {
      expect(
        mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, data_hora_inicio: INICIO_NOITE, data_hora_termino: FIM_4H }, SAIDA_22_08),
      ).toBe(false);
    });

    it('visitante com dias_semana 22:01 → 02:01 que sai perde a liberação', () => {
      expect(
        mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'sex', data_hora_inicio: INICIO_NOITE, data_hora_termino: FIM_4H }, SAIDA_22_08),
      ).toBe(false);
    });

    it('visitante de um dia (dias_semana de hoje, até 23:59) perde a liberação na saída', () => {
      const ini = new Date(Date.UTC(2026, 11, 11, 11, 0, 0));
      expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'sex', data_hora_inicio: ini, data_hora_termino: HOJE_23_59 }, AGORA)).toBe(false);
    });

    it('semana / sempre continuam liberados na saída (visitante e prestador)', () => {
      const semana = { data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + 7 * DIA) };
      const sempre = { data_hora_inicio: INICIO_NOITE, data_hora_termino: new Date(INICIO_NOITE.getTime() + 365 * DIA) };
      expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'dom,seg,ter,qua,qui,sex,sab', ...semana }, SAIDA_22_08)).toBe(true);
      expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: 'dom,seg,ter,qua,qui,sex,sab', ...sempre }, SAIDA_22_08)).toBe(true);
      expect(mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, ...semana }, SAIDA_22_08)).toBe(true);
      expect(mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, ...sempre }, SAIDA_22_08)).toBe(true);
    });

    it('recorrente já vencida não mantém', () => {
      const ini = new Date(AGORA - 10 * DIA);
      const fim = new Date(AGORA - DIA);
      expect(mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, data_hora_inicio: ini, data_hora_termino: fim }, AGORA)).toBe(false);
    });

    it('vaga vigente segue mantendo mesmo na janela de um dia', () => {
      expect(
        mantemLiberadoNaSaida({ is_prestador: 1, dias_semana: null, data_hora_inicio: INICIO_NOITE, data_hora_termino: FIM_4H }, SAIDA_22_08, true),
      ).toBe(true);
      expect(mantemLiberadoNaSaida({ is_prestador: 0, dias_semana: null, data_hora_termino: HOJE_23_59 }, AGORA, true)).toBe(true);
    });
  });
});
