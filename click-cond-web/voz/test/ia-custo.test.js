import { test } from 'node:test';
import assert from 'node:assert/strict';
import { custoUsd, lerPrecos, PRECOS_USD_POR_MILHAO } from '../src/ia/custo.js';

const silencio = { info() {}, warn() {}, error() {} };

test('custo por milhão de tokens nos dois modelos da prova', () => {
  const uso = { falaEntrada: 1_000_000, falaSaida: 1_000_000, textoEntrada: 1_000_000, textoSaida: 1_000_000 };
  for (const modelo of ['amazon.nova-2-5-sonic', 'amazon.nova-2-sonic-v1:0']) {
    assert.ok(Math.abs(custoUsd(modelo, uso) - (3 + 12 + 0.33 + 2.75)) < 1e-9);
  }
  assert.equal(custoUsd('outro', uso), null);
});

test('VOZ_IA_PRECOS em JSON ou base64 sobrescreve; inválido mantém o padrão', () => {
  const json = '{"amazon.nova-2-5-sonic":{"falaSaida":10}}';
  for (const texto of [json, Buffer.from(json).toString('base64')]) {
    const t = lerPrecos(texto, silencio);
    assert.equal(t['amazon.nova-2-5-sonic'].falaSaida, 10);
    assert.equal(t['amazon.nova-2-5-sonic'].falaEntrada, 3);
  }
  assert.deepEqual(lerPrecos('{quebrado', silencio), JSON.parse(JSON.stringify(PRECOS_USD_POR_MILHAO)));
  assert.deepEqual(lerPrecos('', silencio)['amazon.nova-2-sonic-v1:0'], PRECOS_USD_POR_MILHAO['amazon.nova-2-sonic-v1:0']);
});
