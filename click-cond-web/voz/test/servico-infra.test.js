// Frente INFRA (30/11): fila de eventos com backoff até ~120 s, 2ª tentativa do novaChamada dentro do
// toque, modo drenagem antes de reiniciar e contadores para o batimento (IA lotada, escuta com erro).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico, ESPERAS_EVENTO_MS, ESPERA_NOVA_CHAMADA_MS } from '../src/servico.js';
import { assinarTokenVoz } from '../src/token.js';

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n = 4) => { for (let i = 0; i < n; i += 1) await tick(); };

function ariFalso() {
  const ops = [];
  let ini = null;
  let fim = null;
  let pontes = 0;
  const ari = {
    ops,
    aoIniciar(fn) { ini = fn; },
    aoFim(fn) { fim = fn; },
    async ring(c) { ops.push(['ring', c]); },
    async answer(c) { ops.push(['answer', c]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async criarPonte() { pontes += 1; return `p${pontes}`; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async tocarNaPonte() {},
    async destruirPonte() {},
    async originar() {},
    async enviarDtmf() {},
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
  };
  return ari;
}

function apiFalsa(over = {}) {
  const api = {
    chamadas: [],
    proximo: 77,
    async novaChamada(conta, numero) {
      api.chamadas.push(['novaChamada', conta, numero]);
      return { ok: true, id: api.proximo++, toque_s: 30, monitores: [] };
    },
    async chamada(id) {
      api.chamadas.push(['chamada', id]);
      return { id, tipo: 'facial_unidade', estado: 'chamando', toque_s: 30, toque_portaria_s: 45, monitores: [] };
    },
    async evento(id, ev) { api.chamadas.push(['evento', id, ev]); return { proximo: 'encerrar' }; },
    async escutaFim(id, m) { api.chamadas.push(['escutaFim', id, m]); },
    ...over,
  };
  return api;
}

function temporizadorFalso() {
  let seq = 0;
  const ativos = new Map();
  return {
    ativos,
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, ms }); return seq; },
    cancelar(h) { ativos.delete(h); },
    disparar(ms) {
      for (const [h, t] of [...ativos]) if (t.ms === ms) { ativos.delete(h); t.fn(); }
    },
    tem: (ms) => [...ativos.values()].some((t) => t.ms === ms),
  };
}

function montar({ api = apiFalsa(), escuta = null } = {}) {
  const ari = ariFalso();
  const temporizador = temporizadorFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 1_800_000_000_000;
  const servico = criarServico({ ari, api, segredo: SEGREDO, relogio, temporizador, log: silencio, escuta });
  return { ari, api, temporizador, relogio, servico };
}

const token = (claims, agoraMs = 1_800_000_000_000) =>
  assinarTokenVoz({ nome: 'X', ...claims }, SEGREDO, Math.floor(agoraMs / 1000));
const eventos = (api) => api.chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]);
const erroHttp = (status) => Object.assign(new Error(`API respondeu ${status}`), { status });

// ------------------------------------------------------------ fila de eventos

test('backoff dos eventos soma ~120 s (a API reiniciando não perde o encerrada)', () => {
  const total = ESPERAS_EVENTO_MS.reduce((a, b) => a + b, 0);
  assert.ok(total >= 110_000 && total <= 130_000, `total ${total} ms`);
  for (let i = 1; i < ESPERAS_EVENTO_MS.length; i += 1) assert.ok(ESPERAS_EVENTO_MS[i] >= ESPERAS_EVENTO_MS[i - 1]);
  assert.deepEqual(ESPERAS_EVENTO_MS.slice(0, 3), [500, 1000, 2000]);
});

test('encerrada com a API fora por ~2 min: repete com o backoff inteiro e chega na última tentativa', async () => {
  let falhas = ESPERAS_EVENTO_MS.length;
  const api = apiFalsa({
    async evento(id, ev) {
      api.chamadas.push(['evento', id, ev]);
      if (ev.evento === 'encerrada' && falhas-- > 0) throw erroHttp(503);
      return {};
    },
  });
  const { ari, servico, temporizador } = montar({ api });
  ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await servico.ocioso();
  ari.fim('fac1');
  for (const ms of ESPERAS_EVENTO_MS) {
    await ticks();
    assert.ok(temporizador.tem(ms), `espera ${ms}`);
    temporizador.disparar(ms);
  }
  await servico.ocioso();
  assert.equal(eventos(api).filter((e) => e.evento === 'encerrada').length, ESPERAS_EVENTO_MS.length + 1);
});

// ------------------------------------------------------- novaChamada de novo

test('novaChamada com erro de rede: 2ª tentativa dentro do toque e a chamada segue', async () => {
  let n = 0;
  const api = apiFalsa({
    async novaChamada(conta, numero) {
      api.chamadas.push(['novaChamada', conta, numero]);
      n += 1;
      if (n === 1) throw new Error('fetch failed');
      return { ok: true, id: 77, toque_s: 30, monitores: [] };
    },
  });
  const { ari, servico, temporizador } = montar({ api });
  ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await ticks();
  assert.ok(temporizador.tem(ESPERA_NOVA_CHAMADA_MS));
  temporizador.disparar(ESPERA_NOVA_CHAMADA_MS);
  await servico.ocioso();
  assert.equal(api.chamadas.filter((c) => c[0] === 'novaChamada').length, 2);
  assert.equal(servico.ativas(), 1);
  assert.equal(ari.de('tocar').length, 0, 'nada de "indisponível"');
});

test('novaChamada com 502/503 também tenta de novo; 4xx, ok:false e prazo estourado não', async () => {
  for (const [erro, repete] of [
    [erroHttp(502), true],
    [erroHttp(503), true],
    [erroHttp(500), false], // a API pode ter criado a chamada: repetir duplicaria o toque
    [erroHttp(504), false],
    [erroHttp(400), false],
    [Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), false],
  ]) {
    let n = 0;
    const api = apiFalsa({
      async novaChamada(conta, numero) {
        api.chamadas.push(['novaChamada', conta, numero]);
        n += 1;
        if (n === 1) throw erro;
        return { ok: true, id: 77, toque_s: 30, monitores: [] };
      },
    });
    const { ari, servico, temporizador } = montar({ api });
    ari.iniciar('fac1', ['facial', 'fac-12', '106']);
    await ticks();
    if (repete) {
      temporizador.disparar(ESPERA_NOVA_CHAMADA_MS);
      await servico.ocioso();
      assert.equal(n, 2, `${erro.status ?? erro.name} repete`);
      assert.equal(servico.ativas(), 1);
    } else {
      await servico.ocioso();
      assert.equal(n, 1, `${erro.status ?? erro.name} não repete`);
      assert.deepEqual(ari.de('tocar')[0], ['tocar', 'fac1', 'sound:prestare/servico-indisponivel']);
    }
  }
});

test('novaChamada: o visitante desligou durante a espera → sem 2ª tentativa', async () => {
  let n = 0;
  const api = apiFalsa({
    async novaChamada() { n += 1; throw new Error('fetch failed'); },
  });
  const { ari, servico, temporizador } = montar({ api });
  ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await ticks();
  ari.fim('fac1');
  temporizador.disparar(ESPERA_NOVA_CHAMADA_MS);
  await servico.ocioso();
  assert.equal(n, 1);
  assert.equal(ari.ops.length, 0, 'canal morto: nem mensagem nem hangup');
});

// --------------------------------------------------------------- drenagem

test('drenando: facial novo ouve indisponível sem ir à API; a chamada em curso segue e termina', async () => {
  const { ari, api, servico } = montar();
  ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await servico.ocioso();
  assert.equal(servico.emCurso(), 1);
  servico.drenar();
  assert.equal(servico.drenando(), true);
  ari.iniciar('fac2', ['facial', 'fac-13', '107']);
  await servico.ocioso();
  assert.equal(api.chamadas.filter((c) => c[0] === 'novaChamada').length, 1, 'a 2ª nem chega à API');
  assert.deepEqual(ari.de('tocar').map((o) => o.slice(1)), [['fac2', 'sound:prestare/servico-indisponivel']]);
  // Quem atende a chamada que já existia entra normalmente.
  ari.iniciar('app1', ['entrar', token({ cid: 77, papel: 'morador', uid: 42 })]);
  await servico.ocioso();
  assert.deepEqual(eventos(api)[0], { evento: 'atendida', papel: 'morador', uid: 42 });
  ari.fim('fac1');
  await servico.ocioso();
  assert.equal(servico.emCurso(), 0);
});

test('drenando: chamada originada nova (app/console) é recusada', async () => {
  const api = apiFalsa({
    async chamada(id) {
      api.chamadas.push(['chamada', id]);
      return { id, tipo: 'portaria_unidade', estado: 'chamando', toque_s: 30, toque_portaria_s: 45, monitores: [] };
    },
  });
  const { ari, servico } = montar({ api });
  servico.drenar();
  ari.iniciar('web1', ['entrar', token({ cid: 90, papel: 'origem', uid: 3 })]);
  await servico.ocioso();
  assert.deepEqual(ari.ops, [['hangup', 'web1', 'normal']]);
  assert.equal(api.chamadas.length, 0);
});

test('emCurso conta a chamada que ainda espera a resposta da API', async () => {
  let liberar;
  const api = apiFalsa({ novaChamada: () => new Promise((r) => { liberar = () => r({ ok: true, id: 77, toque_s: 30, monitores: [] }); }) });
  const { ari, servico } = montar({ api });
  ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await tick();
  assert.equal(servico.ativas(), 0);
  assert.equal(servico.emCurso(), 1);
  liberar();
  await servico.ocioso();
  assert.equal(servico.emCurso(), 1);
});

// ------------------------------------------------------------- contadores

test('contadores do batimento: escuta lotada e escuta que não iniciou contam; ler zera', async () => {
  const api = apiFalsa({
    async chamada(id) {
      api.chamadas.push(['chamada', id]);
      return { id, tipo: 'facial_portaria', estado: 'portaria', toque_s: 0, toque_portaria_s: 45, monitores: [] };
    },
    async novaChamada(conta, numero) {
      api.chamadas.push(['novaChamada', conta, numero]);
      return { ok: true, id: api.proximo++, tipo: 'facial_portaria', estado: 'portaria', toque_s: 0, monitores: [] };
    },
  });
  let criadas = 0;
  const escuta = {
    ativa: true,
    max: 1,
    criarEscuta: () => {
      criadas += 1;
      return { iniciar: async () => ({ ok: false, motivo: 'erro' }), parar: async () => {} };
    },
  };
  const { ari, servico } = montar({ api, escuta });
  assert.deepEqual(servico.lerContadores(), { iaLotada: 0, escutaErro: 0, escutaLotada: 0 });
  ari.iniciar('fac1', ['facial', 'fac-12', '0']);
  await servico.ocioso();
  ari.iniciar('web1', ['entrar', token({ cid: 77, papel: 'portaria', uid: 3 })]);
  await servico.ocioso();
  assert.equal(criadas, 1);
  assert.deepEqual(servico.lerContadores(), { iaLotada: 0, escutaErro: 1, escutaLotada: 0 });
  assert.deepEqual(servico.lerContadores(), { iaLotada: 0, escutaErro: 0, escutaLotada: 0 }, 'ler zera');
});
