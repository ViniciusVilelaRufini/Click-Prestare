'use strict';

/** N2 — datas/validades e o acerto do relógio em Brasília, qualquer que seja o fuso do Windows. */
const test = require('node:test');
const assert = require('node:assert/strict');

const INSTANTE = new Date('2026-12-11T19:04:05Z'); // 16:04:05 em Brasília

for (const tz of ['America/Sao_Paulo', 'America/Cuiaba', 'America/Rio_Branco', 'UTC', 'Asia/Tokyo']) {
  test(`fuso do Windows ${tz}: hora formatada continua em Brasília`, () => {
    const antes = process.env.TZ;
    process.env.TZ = tz;
    try {
      const { formatDahuaTime, hikIsoComOffset } = require('../src/lib/dahua-formato');
      assert.equal(formatDahuaTime(INSTANTE), '2026-12-11 16:04:05');
      assert.equal(hikIsoComOffset(INSTANTE), '2026-12-11T16:04:05-03:00');
    } finally {
      if (antes === undefined) delete process.env.TZ;
      else process.env.TZ = antes;
    }
  });
}

test('meia-noite em Brasília sai 00, não 24', () => {
  const { formatarHoraSP } = require('../src/lib/relogio-sp');
  assert.equal(formatarHoraSP(new Date('2026-12-12T03:00:00Z')), '2026-12-12 00:00:00');
});

test('lerHoraSP: hora de parede de Brasília → instante', () => {
  const { lerHoraSP } = require('../src/lib/relogio-sp');
  assert.equal(lerHoraSP('result=2026-12-11 16:04:05').toISOString(), INSTANTE.toISOString());
  assert.equal(lerHoraSP('lixo'), null);
});

test('desvio do relógio do aparelho: alerta só acima de 2 min', () => {
  const { avaliarDesvio } = require('../src/lib/relogio-sp');
  const nuvem = INSTANTE;
  assert.deepEqual(avaliarDesvio(new Date(nuvem.getTime() + 119000), nuvem), { desvio_s: 119, alerta: false });
  assert.deepEqual(avaliarDesvio(new Date(nuvem.getTime() - 121000), nuvem), { desvio_s: -121, alerta: true });
  // Aparelho com fuso de Cuiabá (1 h atrás): alerta.
  assert.equal(avaliarDesvio(new Date(nuvem.getTime() - 3600000), nuvem).alerta, true);
});
