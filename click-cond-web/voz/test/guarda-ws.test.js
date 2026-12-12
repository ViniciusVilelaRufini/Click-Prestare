import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { criarGuardaWs, iniciarGuardaWs, FOLGA_RECONEXAO_S } from '../src/guarda-ws.js';
import { assinarTokenVoz } from '../src/token.js';
import { lerConfig } from '../src/config.js';

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const AGORA = 1_800_000_000;
const CLAIMS = { cid: 15, papel: 'morador', uid: 42, nome: 'Maria' };
const silencio = { info() {}, warn() {}, error() {} };

// Resposta falsa: só o status interessa ao auth_request do nginx (2xx libera; 401/403 recusa).
function chamar(handler, { url = '/ws-auth', original } = {}) {
  let status = null;
  const req = { method: 'GET', url, headers: original === undefined ? {} : { 'x-original-uri': original } };
  const res = { writeHead: (s) => { status = s; }, end: () => {} };
  handler(req, res);
  return status;
}

const guarda = (obrigatorio, agora = AGORA) => criarGuardaWs({ segredo: SEGREDO, obrigatorio, log: silencio, agora: () => agora });

test('C20 (12/12): handshake com token de voz válido passa; sem token, só na transição', () => {
  const t = assinarTokenVoz(CLAIMS, SEGREDO, AGORA);
  assert.equal(chamar(guarda(true), { original: `/ws?t=${t}` }), 204);
  assert.equal(chamar(guarda(false), { original: `/ws?t=${t}` }), 204);
  assert.equal(chamar(guarda(true), { original: '/ws' }), 401, 'obrigatório: sem token não ocupa vaga');
  assert.equal(chamar(guarda(true), { original: '/ws?t=' }), 401);
  assert.equal(chamar(guarda(true)), 401, 'sem X-Original-URI');
  assert.equal(chamar(guarda(false), { original: '/ws' }), 204, 'transição: app/console antigos ainda sem token');
});

test('C20: token presente e inválido é recusado mesmo na transição', () => {
  const t = assinarTokenVoz(CLAIMS, SEGREDO, AGORA);
  assert.equal(chamar(guarda(false), { original: '/ws?t=lixo' }), 401);
  assert.equal(chamar(guarda(false), { original: `/ws?t=${t}x` }), 401);
  const outro = assinarTokenVoz(CLAIMS, 'outro-segredo-com-32-caracteres!!!!', AGORA);
  assert.equal(chamar(guarda(false), { original: `/ws?t=${outro}` }), 401);
  assert.equal(chamar(guarda(false), { original: `/outra?t=${t}` }), 401, 'só o /ws');
});

test('C20: token vencido vale até a folga de reconexão (o socket cai e volta no meio da chamada)', () => {
  const t = assinarTokenVoz(CLAIMS, SEGREDO, AGORA);
  // exp = AGORA + 120; tolerância de relógio 60 s; folga de reconexão por cima.
  assert.equal(chamar(guarda(true, AGORA + 120 + 60 + FOLGA_RECONEXAO_S - 1), { original: `/ws?t=${t}` }), 204);
  assert.equal(chamar(guarda(true, AGORA + 120 + 60 + FOLGA_RECONEXAO_S), { original: `/ws?t=${t}` }), 401);
  assert.ok(FOLGA_RECONEXAO_S <= 900, 'folga não passa da chamada mais longa');
});

test('C20: outro caminho do guarda → 404', () => {
  assert.equal(chamar(guarda(true), { url: '/outra', original: '/ws' }), 404);
});

let parar;
let base;
before(async () => {
  const porta = await new Promise((resolve) => {
    parar = iniciarGuardaWs({
      handler: criarGuardaWs({ segredo: SEGREDO, obrigatorio: true, log: silencio }),
      porta: 0,
      log: silencio,
      aoEscutar: resolve,
    });
  });
  base = `http://127.0.0.1:${porta}`;
});
after(() => parar());

test('C20: o guarda escuta só no loopback e responde pelo HTTP de verdade', async () => {
  const t = assinarTokenVoz(CLAIMS, SEGREDO);
  const ok = await fetch(`${base}/ws-auth`, { headers: { 'x-original-uri': `/ws?t=${t}` } });
  assert.equal(ok.status, 204);
  const nao = await fetch(`${base}/ws-auth`, { headers: { 'x-original-uri': '/ws' } });
  assert.equal(nao.status, 401);
  const src = readFileSync(new URL('../src/guarda-ws.js', import.meta.url), 'utf8');
  assert.match(src, /listen\(porta, '127\.0\.0\.1'/);
});

test('C20: config — VOZ_WS_TOKEN_OBRIGATORIO (padrão: transição) e porta do guarda', () => {
  const base = { VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' };
  assert.equal(lerConfig(base).wsTokenObrigatorio, false);
  assert.equal(lerConfig({ ...base, VOZ_WS_TOKEN_OBRIGATORIO: '1' }).wsTokenObrigatorio, true);
  assert.equal(lerConfig({ ...base, VOZ_WS_TOKEN_OBRIGATORIO: 'true' }).wsTokenObrigatorio, true);
  assert.equal(lerConfig(base).wsGuardaPorta, 8090);
  // index.js sobe o guarda antes da ARI (o nginx o consulta em todo handshake).
  const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.ok(idx.indexOf('iniciarGuardaWs(') > 0 && idx.indexOf('iniciarGuardaWs(') < idx.indexOf('await conectarAri('));
  // instalar.sh lê o parâmetro opcional do SSM.
  const inst = readFileSync(new URL('../deploy/instalar.sh', import.meta.url), 'utf8');
  assert.match(inst, /VOZ_WS_TOKEN_OBRIGATORIO/);
});
