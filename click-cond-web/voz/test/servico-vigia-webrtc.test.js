import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico } from '../src/servico.js';
import { assinarTokenVoz } from '../src/token.js';
import { JANELA_VIGIA_WEBRTC_MS, JANELAS_SEM_AUDIO } from '../src/vigia-webrtc.js';

// 14/12 (dono): console que some sem desligar (navegador travou, PC desligou, internet caiu) deixava o
// facial preso na ligação. Na conversa, o serviço vigia o áudio que chega de quem entrou pelo WebRTC.

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const silencio = { info() {}, warn() {}, error() {} };
const AGORA = 1_800_000_000_000;

function ariFalso(rxDe) {
  const ops = [];
  let ini = null;
  let fim = null;
  let pontes = 0;
  const lidos = [];
  return {
    ops,
    lidos,
    aoIniciar(fn) { ini = fn; },
    aoFim(fn) { fim = fn; },
    async ring(c) { ops.push(['ring', c]); },
    async answer(c) { ops.push(['answer', c]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async criarPonte() { pontes += 1; return `p${pontes}`; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async tocarNaPonte() {},
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async originar(o) { ops.push(['originar', o]); },
    async enviarDtmf() {},
    async estatisticasRtp(canal) {
      lidos.push(canal);
      const rx = rxDe(canal);
      return rx === null ? null : { txcount: 0, rxcount: rx };
    },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de(nome) { return ops.filter((o) => o[0] === nome); },
  };
}

function apiFalsa(tipo = 'facial_portaria') {
  const chamadas = [];
  return {
    chamadas,
    async novaChamada() { return { ok: true, id: 77, toque_s: 30, monitores: [], tipo }; },
    async chamada(id) { return { id, tipo, estado: tipo === 'facial_portaria' ? 'portaria' : 'chamando', toque_s: 30, toque_portaria_s: 45, monitores: [], conta_facial: 'fac-12' }; },
    async evento(id, ev) { chamadas.push(['evento', id, ev]); return {}; },
  };
}

function temporizadorFalso() {
  let seq = 0;
  const ativos = new Map();
  return {
    ativos,
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, ms }); return seq; },
    cancelar(h) { ativos.delete(h); },
    disparar(ms) { for (const [h, t] of [...ativos]) if (t.ms === ms) { ativos.delete(h); t.fn(); } },
  };
}

function montar({ rxDe, tipo }) {
  const ari = ariFalso(rxDe);
  const api = apiFalsa(tipo);
  const temporizador = temporizadorFalso();
  const relogio = () => AGORA;
  const servico = criarServico({ ari, api, segredo: SEGREDO, relogio, temporizador, log: silencio });
  return { ari, api, temporizador, servico };
}

const token = (claims) => assinarTokenVoz({ nome: 'X', ...claims }, SEGREDO, Math.floor(AGORA / 1000));
const eventos = (api) => api.chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]);

async function janelas(m, n) {
  for (let i = 0; i < n; i += 1) {
    m.temporizador.disparar(JANELA_VIGIA_WEBRTC_MS);
    await m.servico.ocioso();
  }
}

test('porteiro atende o facial e o console para de mandar áudio: o canal do console cai e o facial é liberado', async () => {
  const m = montar({ tipo: 'facial_portaria', rxDe: (c) => (c === 'web1' ? 400 : 0) });
  m.ari.iniciar('fac1', ['facial', 'fac-12', '00']);
  await m.servico.ocioso();
  m.ari.iniciar('web1', ['entrar', token({ cid: 77, papel: 'portaria', uid: 3 })]);
  await m.servico.ocioso();
  assert.deepEqual(eventos(m.api).at(-1), { evento: 'atendida', papel: 'portaria', uid: 3 });

  await janelas(m, JANELAS_SEM_AUDIO - 1);
  assert.equal(m.ari.de('hangup').length, 0, 'ainda não');
  await janelas(m, 1);
  assert.deepEqual(m.ari.de('hangup').map((h) => h[1]), ['web1']);
  assert.ok(!m.ari.lidos.includes('fac1'), 'o facial (SIP) não é vigiado');

  // O Asterisk avisa o fim do canal derrubado: a chamada encerra e o facial é desligado.
  m.ari.fim('web1');
  await m.servico.ocioso();
  assert.ok(m.ari.de('hangup').some((h) => h[1] === 'fac1'));
  assert.equal(eventos(m.api).at(-1).evento, 'encerrada');
  assert.equal(m.servico.ativas(), 0);
  assert.equal(m.temporizador.ativos.size, 0, 'nenhuma conferência sobra depois do fim');
});

test('console mandando áudio (ou no mudo, que manda silêncio): a conversa segue', async () => {
  let rx = 0;
  const m = montar({ tipo: 'facial_portaria', rxDe: () => (rx += 250) });
  m.ari.iniciar('fac1', ['facial', 'fac-12', '00']);
  await m.servico.ocioso();
  m.ari.iniciar('web1', ['entrar', token({ cid: 77, papel: 'portaria', uid: 3 })]);
  await m.servico.ocioso();
  await janelas(m, JANELAS_SEM_AUDIO * 3);
  assert.equal(m.ari.de('hangup').length, 0);
  assert.equal(m.servico.ativas(), 1);
});

test('console liga para o facial (portaria_facial): vigia o console (origem), não o facial chamado', async () => {
  const m = montar({ tipo: 'portaria_facial', rxDe: (c) => (c === 'web1' ? 7 : 0) });
  m.ari.iniciar('web1', ['entrar', token({ cid: 90, papel: 'origem', uid: 3 })]);
  await m.servico.ocioso();
  const canalFacial = m.ari.de('originar')[0][1].canal;
  m.ari.iniciar(canalFacial, ['chamado', 'fac-12', '90']);
  await m.servico.ocioso();
  assert.equal(eventos(m.api).at(-1)?.evento, 'atendida');
  await janelas(m, JANELAS_SEM_AUDIO);
  assert.deepEqual(m.ari.de('hangup').map((h) => h[1]), ['web1']);
  assert.ok(!m.ari.lidos.includes(canalFacial));
});

test('sem estatística RTP na ARI: nada é derrubado', async () => {
  const m = montar({ tipo: 'facial_portaria', rxDe: () => null });
  m.ari.iniciar('fac1', ['facial', 'fac-12', '00']);
  await m.servico.ocioso();
  m.ari.iniciar('web1', ['entrar', token({ cid: 77, papel: 'portaria', uid: 3 })]);
  await m.servico.ocioso();
  await janelas(m, JANELAS_SEM_AUDIO * 2);
  assert.equal(m.ari.de('hangup').length, 0);
});
