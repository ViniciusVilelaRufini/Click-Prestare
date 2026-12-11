import { limitePosEntradaAuto, possivelReentrada, INTERVALO_PLAUSIVEL_SAIDA_MS } from './leitor-auto.util';

/** N3 — leitor `auto`: prazo pós-entrada da visita de um dia e alerta de possível reentrada. */
describe('leitor auto (N3)', () => {
  // Regressão 11/12 (I2): com o limite no fim do dia, quem entrava às 21h não saía depois da meia-noite.
  it('visita de um dia: entrada + 24 h (como antes do N3)', () => {
    const entrada = new Date('2026-12-11T13:00:00Z'); // 10:00 em Brasília
    expect(limitePosEntradaAuto(entrada, true).toISOString()).toBe('2026-12-12T13:00:00.000Z');
  });
  it('convidado das 21h consegue sair depois da meia-noite', () => {
    const entrada = new Date('2026-12-12T00:00:00Z'); // 11/12 21:00 BRT
    const limite = limitePosEntradaAuto(entrada, true);
    expect(limite.getTime()).toBeGreaterThan(new Date('2026-12-12T03:30:00Z').getTime()); // 00:30 BRT
  });
  it('nunca menos que o fim do dia da entrada + 6 h (entrada de madrugada)', () => {
    const entrada = new Date('2026-12-11T04:00:00Z'); // 11/12 01:00 BRT; +24 h = 12/12 01:00 BRT
    // fim do dia 11/12 (23:59:59.999 BRT = 12/12 02:59:59.999Z) + 6 h = 12/12 08:59:59.999Z
    expect(limitePosEntradaAuto(entrada, true).toISOString()).toBe('2026-12-12T08:59:59.999Z');
  });
  it('visita que vale além de hoje segue com +24 h', () => {
    const entrada = new Date('2026-12-11T13:00:00Z');
    expect(limitePosEntradaAuto(entrada, false).toISOString()).toBe('2026-12-12T13:00:00.000Z');
  });
  it('possível reentrada: saída inferida muito depois da entrada, ou sem entrada', () => {
    const entrada = new Date('2026-12-11T13:00:00Z');
    expect(possivelReentrada(entrada, new Date(entrada.getTime() + 30 * 60_000))).toBe(false);
    expect(possivelReentrada(entrada, new Date(entrada.getTime() + INTERVALO_PLAUSIVEL_SAIDA_MS + 1))).toBe(true);
    expect(possivelReentrada(null, new Date())).toBe(true);
  });
});

import { deveAlertarReentrada } from './leitor-auto.util';

describe('deveAlertarReentrada (N3)', () => {
  const entrada = new Date('2026-12-11T13:00:00Z');
  const tarde = new Date(entrada.getTime() + 7 * 60 * 60 * 1000);
  it('saída inferida pela alternância, 7 h depois da entrada → alerta', () => {
    expect(deveAlertarReentrada({ direcaoInferida: true, evento: 'saida', tipoPessoa: 'visitante', entrada, instante: tarde })).toBe(true);
  });
  it('saída informada pelo leitor (não inferida), entrada, morador ou saída rápida → sem alerta', () => {
    expect(deveAlertarReentrada({ direcaoInferida: false, evento: 'saida', tipoPessoa: 'visitante', entrada, instante: tarde })).toBe(false);
    expect(deveAlertarReentrada({ direcaoInferida: true, evento: 'entrada', tipoPessoa: 'visitante', entrada, instante: tarde })).toBe(false);
    expect(deveAlertarReentrada({ direcaoInferida: true, evento: 'saida', tipoPessoa: 'morador', entrada, instante: tarde })).toBe(false);
    expect(deveAlertarReentrada({ direcaoInferida: true, evento: 'saida', tipoPessoa: 'visitante', entrada, instante: new Date(entrada.getTime() + 60_000) })).toBe(false);
  });
});
