'use strict';

/** N2 — acerto do relógio em Brasília e medição do desvio (aparelho FALSO em 127.0.0.1). */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const dahua = require('../src/drivers/dahua-facial');
const { desvioDo, formatarHoraSP } = require('../src/lib/relogio-sp');
const { SupervisorDispositivo } = require('../src/core/supervisor');

function aparelho(horaDoAparelho) {
  const chamadas = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      chamadas.push(req.url);
      if (/getCurrentTime/.test(req.url)) return res.end(`result=${horaDoAparelho()}\r\n`);
      res.end('OK');
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({
        chamadas,
        device: { id: 77001 + Math.floor(Math.random() * 1000), nome: 'Falso', fabricante: 'intelbras', ip: '127.0.0.1', porta: server.address().port },
        fechar: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('aparelho 1 h atrasado (fuso de Cuiabá): desvio medido, alerta, e o acerto grava a hora de Brasília', async () => {
  const antes = process.env.TZ;
  process.env.TZ = 'America/Cuiaba'; // Windows da portaria em outro fuso
  const ap = await aparelho(() => formatarHoraSP(new Date(Date.now() - 3600 * 1000)));
  try {
    await dahua.acertarRelogio(ap.device, true);
    const d = desvioDo(ap.device.id);
    assert.ok(d, 'desvio medido');
    assert.equal(d.alerta, true);
    assert.ok(Math.abs(d.desvio_s + 3600) < 30);
    const set = ap.chamadas.find((u) => /setCurrentTime/.test(u));
    const gravada = decodeURIComponent(set.split('time=')[1]);
    const esperado = formatarHoraSP(new Date());
    assert.equal(gravada.slice(0, 13), esperado.slice(0, 13)); // mesma hora de Brasília
  } finally {
    if (antes === undefined) delete process.env.TZ;
    else process.env.TZ = antes;
    await ap.fechar();
  }
});

test('aparelho em dia: sem alerta', async () => {
  const ap = await aparelho(() => formatarHoraSP(new Date()));
  try {
    await dahua.acertarRelogio(ap.device, true);
    assert.equal(desvioDo(ap.device.id).alerta, false);
  } finally {
    await ap.fechar();
  }
});

test('telemetria (saude) leva o desvio e o alerta vira ultimo_erro', async () => {
  const ap = await aparelho(() => formatarHoraSP(new Date(Date.now() + 10 * 60 * 1000)));
  try {
    await dahua.acertarRelogio(ap.device, true);
    const sup = new SupervisorDispositivo(ap.device, { resolverDriver: () => null, log: { error() {}, log() {} } });
    const s = sup.saude();
    assert.ok(Math.abs(s.relogio_desvio_s - 600) < 30);
    assert.match(s.ultimo_erro, /Relógio do aparelho 10 min adiantado/);
  } finally {
    await ap.fechar();
  }
});
