'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarCameras } = require('../src/core/cameras');

const mudo = { log() {}, error() {} };
const cam = (id = 1, extra = {}) => ({ id, nome: `C${id}`, fabricante: 'dahua', ip: '10.0.0.1', porta: 80, canal: 1, api_user: 'a', api_password: 'b', ...extra });
const respirar = () => new Promise((r) => setTimeout(r, 12));

/** Relógio de mentira, tick real de 2 ms, câmera controlada pelo teste. */
function montar(resposta = { aviso: null, quer_foto: false }) {
  const m = { t: 1_000_000, leituras: [], fotos: [], conexoes: [] };
  m.c = criarCameras({
    driver: {
      escutarUmaVez: (camera, h) => new Promise((ok, falha) => {
        h.controle.fechar = () => falha(new Error('encerrado'));
        m.conexoes.push({ camera, ...h, cair: (e = new Error('caiu')) => falha(e) });
      }),
      foto: async () => Buffer.from('jpeg'),
    },
    enviarLeitura: async (id, l) => { m.leituras.push({ id, ...l }); if (m.erro) throw new Error('nuvem fora'); return resposta; },
    enviarFoto: async (aviso, jpeg) => m.fotos.push([aviso, String(jpeg)]),
    log: mudo, agora: () => m.t, tickMs: 2, esperasMs: [5],
  });
  m.passar = async (ms) => { m.t += ms; await respirar(); };
  m.ultima = () => m.leituras.at(-1);
  return m;
}
async function conectada(resposta) {
  const m = montar(resposta);
  m.c.atualizar([cam()]);
  m.conexoes[0].aoVivo();
  await respirar();
  return m;
}

test('presença contínua: sobrevive ao pisca, conta o tempo e avisa a saída', async (t) => {
  const m = await conectada();
  t.after(() => m.c.parar());
  const pessoa = (ativo) => m.conexoes[0].aoEvento({ tipo: 'pessoa', ativo });
  pessoa(true);
  await m.passar(0);
  assert.deepEqual(m.ultima(), { id: 1, pessoa: true, ha_ms: 0 });
  await m.passar(60_000);
  pessoa(false);
  await m.passar(5_000);
  pessoa(true); // voltou antes da tolerância: é a mesma presença
  await m.passar(60_000);
  assert.deepEqual(m.ultima(), { id: 1, pessoa: true, ha_ms: 125_000 });
  pessoa(false);
  await m.passar(10_000);
  assert.deepEqual(m.ultima(), { id: 1, pessoa: false, ha_ms: 0 });
});

test('evento sem fim (Hikvision) vence sozinho', async (t) => {
  const m = await conectada();
  t.after(() => m.c.parar());
  m.conexoes[0].aoEvento({ tipo: 'pessoa', ativo: null });
  await m.passar(1_000);
  assert.equal(m.ultima().pessoa, true);
  await m.passar(15_000);
  assert.equal(m.ultima().pessoa, false);
});

test('câmera fora: não avisa queda curta, conta o tempo, reconecta e diz que voltou', async (t) => {
  const m = await conectada();
  t.after(() => m.c.parar());
  const antes = m.leituras.length;
  m.conexoes[0].cair();
  await respirar();
  await m.passar(5_000);
  assert.equal(m.leituras.length, antes);
  assert.ok(m.conexoes.length >= 2, 'reconectou');
  await m.passar(6_000);
  assert.equal(m.ultima().sem_imagem_ms, 11_000);
  await m.passar(60_000);
  assert.equal(m.ultima().sem_imagem_ms, 71_000);
  m.conexoes.at(-1).aoVivo();
  await m.passar(1_000);
  assert.deepEqual(m.ultima(), { id: 1, pessoa: false, ha_ms: 0 });
});

test('câmera que nunca respondeu também é notícia', async (t) => {
  const m = montar();
  t.after(() => m.c.parar());
  m.c.atualizar([cam()]);
  await m.passar(11_000);
  assert.equal(m.ultima().sem_imagem_ms, 11_000);
});

test('passagem: junta 12 s e só conta quando passou mais de um', async (t) => {
  const m = await conectada();
  t.after(() => m.c.parar());
  const cruzou = () => m.conexoes[0].aoEvento({ tipo: 'cruzou' });
  cruzou();
  await m.passar(12_000);
  assert.ok(m.leituras.every((l) => !l.cruzou));
  cruzou();
  await m.passar(3_000);
  cruzou();
  await m.passar(9_000);
  assert.equal(m.ultima().cruzou, 2);
});

test('aviso aberto pede foto; nuvem fora não derruba a vigia', async (t) => {
  const m = await conectada({ aviso: 9, quer_foto: true });
  t.after(() => m.c.parar());
  m.erro = true;
  m.conexoes[0].aoEvento({ tipo: 'pessoa', ativo: true });
  await m.passar(0);
  const antes = m.fotos.length;
  m.erro = false;
  await m.passar(15_000);
  assert.deepEqual(m.fotos.slice(antes), [[9, 'jpeg']]);
});

test('lista: falta de resposta mantém, igual não reconecta, mudança reconecta, saída solta', async () => {
  const m = montar();
  m.c.atualizar([cam(1), cam(2), { id: 'x' }, null]);
  assert.equal(m.conexoes.length, 2);
  m.c.atualizar(undefined);
  m.c.atualizar([cam(1), cam(2)]);
  assert.equal(m.conexoes.length, 2);
  m.c.atualizar([cam(1, { api_password: 'nova' })]);
  assert.equal(m.conexoes.length, 3);
  assert.equal(m.c.achar(2), null);
  assert.equal(m.c.achar(1).api_password, 'nova');
  m.c.parar();
  await respirar();
  assert.equal(m.conexoes.length, 3, 'parada não reconecta');
});

test('acesso recusado: espera muito mais para tentar de novo (a câmera bloqueia a conta)', async (t) => {
  const m = montar();
  t.after(() => m.c.parar());
  m.c.atualizar([cam()]);
  m.conexoes[0].cair(Object.assign(new Error('eventos: HTTP 401'), { acessoRecusado: true }));
  await respirar();
  assert.equal(m.conexoes.length, 1);
  m.c.atualizar([cam(1, { api_password: 'certa' })]); // corrigiu a senha: tenta na hora
  assert.equal(m.conexoes.length, 2);
});
