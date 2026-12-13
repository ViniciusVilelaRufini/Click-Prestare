'use strict';
/**
 * C1 (PIN/QR no facial): o agente que sabe gravar a credencial do visitante
 * (senha/cartão no mesmo usuário do rosto, conflito com ID manual, desfazer)
 * declara `credencial_facial` em todo poll e na telemetria. Sem ela, a nuvem
 * trata o terminal como "só rosto" (pessoa_N) — um agente antigo ignoraria a
 * credencial e gravaria o usuário com ID = PIN.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { CAPACIDADES, urlComCapacidades } = require('../src/core/capacidades');

test('C1: declara credencial_facial no poll e na telemetria', () => {
  assert.ok(CAPACIDADES.includes('credencial_facial'));
  const url = urlComCapacidades('/api/facial/agent/condo/T/poll');
  const lista = new URL(url, 'http://x').searchParams.get('capacidades').split(',');
  assert.ok(lista.includes('credencial_facial'), url);
  const telemetria = require('../src/core/telemetria');
  const payload = telemetria.montarPayload({
    supervisor: { saudeTodos: () => [] },
    pendentes: () => 0,
    iniciadoEm: 'x',
  });
  assert.ok(payload.capacidades.includes('credencial_facial'));
});
