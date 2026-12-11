import { sanitizarTelemetria } from './agent-bridge.service';

/** N2 — a telemetria do agente leva o desvio do relógio do aparelho contra a nuvem. */
describe('sanitizarTelemetria — desvio do relógio do aparelho (N2)', () => {
  const base = { versao: 'x', so: 'win', iniciado_em: 'agora', eventos_pendentes: 0 };
  const disp = (extra: Record<string, unknown>) =>
    sanitizarTelemetria({ ...base, dispositivos: [{ id: 1, driver: 'dahua-facial', ...extra }] }).dispositivos[0];

  it('número vira inteiro', () => {
    expect(disp({ relogio_desvio_s: -3600.4 }).relogio_desvio_s).toBe(-3600);
  });
  it('ausente, texto ou absurdo é descartado', () => {
    expect('relogio_desvio_s' in disp({})).toBe(false);
    expect('relogio_desvio_s' in disp({ relogio_desvio_s: '120' })).toBe(false);
    expect('relogio_desvio_s' in disp({ relogio_desvio_s: 1e12 })).toBe(false);
  });
});
