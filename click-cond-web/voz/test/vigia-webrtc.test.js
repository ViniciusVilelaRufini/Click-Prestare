import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vigiarAudioRecebido, JANELA_VIGIA_WEBRTC_MS, JANELAS_SEM_AUDIO } from '../src/vigia-webrtc.js';

const silencio = { info() {}, warn() {}, error() {} };
const tique = () => new Promise((r) => setImmediate(r));

/** Timer manual: guarda a próxima conferência; `rodar()` dispara e espera a leitura. */
function montar(leituras, { ativo = () => true } = {}) {
  let proxima = null;
  let caiu = 0;
  const lidas = [];
  const ari = {
    async estatisticasRtp(canal) {
      lidas.push(canal);
      const v = leituras.shift();
      if (v instanceof Error) throw v;
      return v === undefined ? null : v;
    },
  };
  const agendar = (fn, ms) => { assert.equal(ms, JANELA_VIGIA_WEBRTC_MS); proxima = fn; };
  const rodar = async () => {
    const fn = proxima;
    proxima = null;
    assert.ok(fn, 'havia conferência agendada');
    await fn();
    await tique();
  };
  return {
    ari, agendar, rodar, lidas,
    get caiu() { return caiu; },
    get agendada() { return proxima !== null; },
    iniciar: () => vigiarAudioRecebido({ ari, canal: 'web1', agendar, ativo, aoCair: () => { caiu += 1; }, log: silencio }),
  };
}

const rx = (n) => ({ txcount: 0, rxcount: n });

test('áudio chegando: nunca derruba e segue conferindo', async () => {
  const m = montar([rx(0), rx(250), rx(500), rx(750), rx(1000), rx(1250)]);
  m.iniciar();
  await tique();
  for (let i = 0; i < 5; i += 1) await m.rodar();
  assert.equal(m.caiu, 0);
  assert.ok(m.agendada);
});

test(`${JANELAS_SEM_AUDIO} janelas seguidas sem pacote novo (navegador travou, internet caiu): derruba o canal uma vez`, async () => {
  const parado = Array.from({ length: JANELAS_SEM_AUDIO }, () => rx(900));
  const m = montar([rx(100), rx(900), ...parado]);
  m.iniciar();
  await tique();
  await m.rodar(); // 100 → 900: chegou áudio
  for (let i = 0; i < JANELAS_SEM_AUDIO - 1; i += 1) {
    await m.rodar();
    assert.equal(m.caiu, 0, `ainda não na janela ${i + 1}`);
  }
  await m.rodar();
  assert.equal(m.caiu, 1);
  assert.equal(m.agendada, false, 'depois de derrubar, para de conferir');
});

test('pausa curta (rede oscilou) e volta: zera a contagem', async () => {
  const quase = Array.from({ length: JANELAS_SEM_AUDIO - 1 }, () => rx(500));
  const m = montar([rx(500), ...quase, rx(600), ...quase, rx(700)]);
  m.iniciar();
  await tique();
  for (let i = 0; i < quase.length * 2 + 2; i += 1) await m.rodar();
  assert.equal(m.caiu, 0);
});

test('contador recomeçou (instância RTP refeita): vira a nova base, não derruba', async () => {
  const m = montar([rx(5000), rx(10), rx(10), rx(10), rx(300)]);
  m.iniciar();
  await tique();
  for (let i = 0; i < 4; i += 1) await m.rodar();
  assert.equal(m.caiu, 0);
});

test('sem estatística (ARI sem a rota, canal sumiu): o vigia se desliga sem derrubar nada', async () => {
  const m = montar([null]);
  m.iniciar();
  await tique();
  assert.equal(m.caiu, 0);
  assert.equal(m.agendada, false);

  const m2 = montar([rx(1), new Error('404')]);
  m2.iniciar();
  await tique();
  await m2.rodar();
  assert.equal(m2.caiu, 0);
  assert.equal(m2.agendada, false);
});

test('ARI sem estatisticasRtp: não faz nada', async () => {
  let agendou = false;
  vigiarAudioRecebido({ ari: {}, canal: 'x', agendar: () => { agendou = true; }, ativo: () => true, aoCair: () => assert.fail(), log: silencio });
  await tique();
  assert.equal(agendou, false);
});

test('chamada acabou (ativo falso): para sem derrubar', async () => {
  let vivo = true;
  const m = montar([rx(1), rx(1), rx(1), rx(1), rx(1), rx(1)], { ativo: () => vivo });
  m.iniciar();
  await tique();
  await m.rodar();
  vivo = false;
  await m.rodar();
  assert.equal(m.caiu, 0);
  assert.equal(m.agendada, false);
});
