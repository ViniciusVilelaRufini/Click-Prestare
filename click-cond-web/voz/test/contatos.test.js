// C23 (12/12): vigia dos contatos SIP dos faciais/monitores — percebe o registro vindo de outro IP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarVigiaContatos, ipDoContato } from '../src/contatos.js';

const silencio = { info() {}, warn() {}, error() {} };

test('ipDoContato: tira o host do URI do contato (com rewrite_contact), sem porta nem parâmetros', () => {
  assert.equal(ipDoContato('sip:fac12@200.1.2.3:5062'), '200.1.2.3');
  assert.equal(ipDoContato('sip:fac12@200.1.2.3:5062;transport=udp;x-ast-orig-host=192.168.0.10:5060'), '200.1.2.3');
  assert.equal(ipDoContato('<sip:fac12@45.6.7.8>'), '45.6.7.8');
  assert.equal(ipDoContato('sip:fac12@[2804:14c::1]:5062'), '2804:14c::1');
  assert.equal(ipDoContato('sip:fac12@nome.dominio:5060'), null, 'só IP');
  assert.equal(ipDoContato(''), null);
  assert.equal(ipDoContato(undefined), null);
});

test('primeiro contato visto só aprende o IP; outro IP depois vira troca (uma por mudança)', () => {
  const avisos = [];
  const v = criarVigiaContatos({ log: { ...silencio, warn: (m) => avisos.push(m) } });
  v.contato({ conta: 'fac12', uri: 'sip:fac12@200.1.2.3:5062', estado: 'Created' });
  v.contato({ conta: 'fac12', uri: 'sip:fac12@200.1.2.3:5062', estado: 'Reachable' });
  assert.deepEqual(v.tirarTrocas(), []);
  // Sequestro com remove_existing: o contato antigo sai (Removed) e o novo entra de outro IP.
  v.contato({ conta: 'fac12', uri: 'sip:fac12@200.1.2.3:5062', estado: 'Removed' });
  v.contato({ conta: 'fac12', uri: 'sip:fac12@45.6.7.8:40000', estado: 'Created' });
  v.contato({ conta: 'fac12', uri: 'sip:fac12@45.6.7.8:40000', estado: 'Reachable' });
  assert.deepEqual(v.tirarTrocas(), [{ conta: 'fac12', de: '200.1.2.3', para: '45.6.7.8' }]);
  assert.deepEqual(v.tirarTrocas(), [], 'tirar esvazia');
  assert.ok(avisos.some((m) => m.includes('fac12') && m.includes('45.6.7.8')));
  // Volta ao IP de antes: também é troca.
  v.contato({ conta: 'fac12', uri: 'sip:fac12@200.1.2.3:5062', estado: 'Created' });
  assert.deepEqual(v.tirarTrocas(), [{ conta: 'fac12', de: '45.6.7.8', para: '200.1.2.3' }]);
});

test('só contas fac/mon; troca de porta no mesmo IP não conta; contas separadas', () => {
  const v = criarVigiaContatos({ log: silencio });
  v.contato({ conta: 'anonymous', uri: 'sip:x@1.1.1.1', estado: 'Created' });
  v.contato({ conta: 'anonymous', uri: 'sip:x@2.2.2.2', estado: 'Created' });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@1.1.1.1:5060', estado: 'Created' });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@1.1.1.1:6000', estado: 'Created' });
  v.contato({ conta: 'mon2', uri: 'sip:mon2@3.3.3.3', estado: 'Created' });
  v.contato({ conta: 'mon2', uri: 'sip:mon2@4.4.4.4', estado: 'Created' });
  v.contato({ conta: 'fac1', uri: 'lixo', estado: 'Created' });
  assert.deepEqual(v.tirarTrocas(), [{ conta: 'mon2', de: '3.3.3.3', para: '4.4.4.4' }]);
});

test('fila de trocas tem teto (API fora por muito tempo não enche a memória)', () => {
  const v = criarVigiaContatos({ log: silencio, maxTrocas: 3 });
  for (let i = 1; i <= 10; i += 1) v.contato({ conta: 'fac1', uri: `sip:fac1@10.0.0.${i}`, estado: 'Created' });
  const t = v.tirarTrocas();
  assert.equal(t.length, 3);
  assert.deepEqual(t.at(-1), { conta: 'fac1', de: '10.0.0.9', para: '10.0.0.10' }, 'fica com as mais recentes');
});

test('devolver: trocas que não chegaram à API voltam para a próxima vez', () => {
  const v = criarVigiaContatos({ log: silencio });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@1.1.1.1', estado: 'Created' });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@2.2.2.2', estado: 'Created' });
  const t = v.tirarTrocas();
  v.devolver(t);
  assert.deepEqual(v.tirarTrocas(), t);
});

test('informe dos registros: manda as contas e as trocas; API fora devolve as trocas para a próxima vez', async () => {
  const { criarInformeRegistros } = await import('../src/contatos.js');
  const v = criarVigiaContatos({ log: silencio });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@1.1.1.1', estado: 'Created' });
  v.contato({ conta: 'fac1', uri: 'sip:fac1@2.2.2.2', estado: 'Created' });
  const enviados = [];
  let falhar = true;
  const api = { registros: async (contas, trocas) => { if (falhar) throw new Error('503'); enviados.push([contas, trocas]); } };
  const ari = { endpointsPjsip: async () => [{ conta: 'fac1', estado: 'online' }, { conta: 'anonymous', estado: 'online' }, { conta: 'mon2', estado: 'offline' }] };
  const informar = criarInformeRegistros({ ari, api, vigia: v, conectada: () => true, log: silencio });
  await informar();
  assert.deepEqual(enviados, []);
  falhar = false;
  await informar();
  assert.deepEqual(enviados, [[
    [{ conta: 'fac1', registrado: true }, { conta: 'mon2', registrado: false }],
    [{ conta: 'fac1', de: '1.1.1.1', para: '2.2.2.2' }],
  ]]);
  await informar();
  assert.deepEqual(enviados[1][1], [], 'trocas já entregues não voltam');
  // ARI fora: nada é pedido.
  const nada = criarInformeRegistros({ ari: { endpointsPjsip: async () => { throw new Error('x'); } }, api, vigia: v, conectada: () => false, log: silencio });
  await nada();
  assert.equal(enviados.length, 2);
});
