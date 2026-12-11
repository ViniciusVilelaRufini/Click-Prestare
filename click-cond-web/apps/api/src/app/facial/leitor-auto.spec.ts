import { limitePosEntradaAuto, possivelReentrada, INTERVALO_PLAUSIVEL_SAIDA_MS } from './leitor-auto.util';

/** N3 — leitor `auto`: prazo pós-entrada da visita de um dia e alerta de possível reentrada. */
describe('leitor auto (N3)', () => {
  it('visita de um dia: o prazo para sair é o fim do dia da entrada (Brasília), não +24 h', () => {
    const entrada = new Date('2026-12-11T13:00:00Z'); // 10:00 em Brasília
    expect(limitePosEntradaAuto(entrada, true).toISOString()).toBe('2026-12-12T02:59:59.999Z'); // 23:59:59.999 BRT
  });
  it('entrada às 23:30 de Brasília: fim do dia (30 min depois), ainda o menor', () => {
    const entrada = new Date('2026-12-12T02:30:00Z');
    expect(limitePosEntradaAuto(entrada, true).toISOString()).toBe('2026-12-12T02:59:59.999Z');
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
