// unidade_facial (30/11, contrato do app): o MORADOR liga pelo app para o facial do condomínio. Igual à
// portaria_facial (origem WebRTC com token `origem`; o serviço origina PJSIP/<conta do facial> com áudio
// e vídeo; ponte nova [app, facial]; vídeo do facial; sem IA), mas quem atende para a API é o morador que
// ligou — o `abrir` do portão segue a regra do morador. Escuta (01/12, "Ver portão"): snoop no canal do
// FACIAL que atendeu, nunca no app (ouviria o morador).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico } from '../src/servico.js';
import { criarChamada } from '../src/chamada.js';
import { assinarTokenVoz } from '../src/token.js';

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const silencio = { info() {}, warn() {}, error() {} };
const AGORA = 1_800_000_000_000;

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
    async criarPonte() { pontes += 1; ops.push(['criarPonte', `p${pontes}`]); return `p${pontes}`; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async definirVideo(p, c) { ops.push(['definirVideo', p, c]); },
    async tocarNaPonte(p, media) { ops.push(['tocarNaPonte', p, media]); },
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async originar(o) { ops.push(['originar', o]); },
    async enviarDtmf(c, d) { ops.push(['enviarDtmf', c, d]); },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
  };
  return ari;
}

function apiFalsa() {
  const api = {
    chamadas: [],
    async novaChamada() { throw new Error('não usado'); },
    async chamada(id) {
      api.chamadas.push(['chamada', id]);
      return { id, tipo: 'unidade_facial', estado: 'chamando', toque_s: 30, toque_portaria_s: 45, monitores: [], conta_facial: 'fac12' };
    },
    async evento(id, ev) { api.chamadas.push(['evento', id, ev]); return { ok: true }; },
    async escutaFim() {},
  };
  return api;
}

function temporizadorFalso() {
  let seq = 0;
  const ativos = new Map();
  return {
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, ms }); return seq; },
    cancelar(h) { ativos.delete(h); },
    disparar(ms) { for (const [h, t] of [...ativos]) if (t.ms === ms) { ativos.delete(h); t.fn(); } },
    tem: (ms) => [...ativos.values()].some((t) => t.ms === ms),
  };
}

function montar({ escuta = null } = {}) {
  const ari = ariFalso();
  const api = apiFalsa();
  const temporizador = temporizadorFalso();
  const relogio = () => relogio.agora;
  relogio.agora = AGORA;
  const servico = criarServico({ ari, api, segredo: SEGREDO, relogio, temporizador, log: silencio, escuta });
  return { ari, api, temporizador, relogio, servico };
}

const token = (claims) => assinarTokenVoz({ nome: 'Ana', ...claims }, SEGREDO, Math.floor(AGORA / 1000));
const eventos = (api) => api.chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]);
const desligados = (ari) => ari.de('hangup').map((h) => h[1]);

async function moradorLiga(m) {
  m.ari.iniciar('app1', ['entrar', token({ cid: 60, papel: 'origem', uid: 7 })]);
  await m.servico.ocioso();
  return m.ari.de('originar')[0]?.[1]?.canal;
}

test('morador liga para o portão: origina o facial com áudio e vídeo, callerId Morador', async () => {
  const m = montar();
  const canal = await moradorLiga(m);
  assert.deepEqual(m.ari.de('ring'), [['ring', 'app1']]);
  const o = m.ari.de('originar')[0][1];
  assert.equal(o.endpoint, 'PJSIP/fac12');
  assert.equal(o.appArgs, 'chamado,fac12,60');
  assert.equal(o.formatos, 'ulaw,alaw,h264');
  assert.equal(o.callerId, 'Morador');
  assert.match(canal, /^prestare-fac-60-/);
});

test('o facial atende: ponte [app, facial], vídeo do facial, atendida pelo MORADOR que ligou; escuta no FACIAL; fim = atendida_morador', async () => {
  const escutas = [];
  const paradas = [];
  const escuta = {
    ativa: true,
    max: 5,
    criarEscuta: () => {
      const e = { inicios: [], iniciar: async (o) => { e.inicios.push(o); return { ok: true }; }, parar: async (motivo) => { paradas.push(motivo); } };
      escutas.push(e);
      return e;
    },
  };
  const m = montar({ escuta });
  const canal = await moradorLiga(m);
  m.ari.iniciar(canal, ['chamado', 'fac12', '60']);
  await m.servico.ocioso();
  assert.deepEqual(m.ari.de('adicionarNaPonte'), [['adicionarNaPonte', 'p1', [canal, 'app1']]]);
  assert.deepEqual(eventos(m.api), [{ evento: 'atendida', papel: 'morador', uid: 7 }]);
  // Pedido do dono (01/12): a escuta ouve quem está no portão — o canal do facial que atendeu. Nunca o app
  // (a origem): o snoop no app transcreveria o morador (e o aviso de gravação tocaria para ele).
  assert.equal(escutas.length, 1);
  assert.deepEqual(escutas[0].inicios, [{ idChamada: 60, canalOrigem: canal }]);
  assert.notEqual(escutas[0].inicios[0].canalOrigem, 'app1');
  assert.equal(m.servico.ativasEscuta(), 1);
  // DTMF de abrir (fallback do agente) vai ao facial.
  assert.equal(await m.servico.dtmf(60, '#1'), true);
  assert.deepEqual(m.ari.de('enviarDtmf'), [['enviarDtmf', canal, '#1']]);
  m.relogio.agora += 15_000;
  m.ari.fim('app1');
  await m.servico.ocioso();
  assert.deepEqual(eventos(m.api).at(-1), { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 15 });
  assert.ok(desligados(m.ari).includes(canal));
  // A escuta para com a chamada e a vaga volta.
  assert.deepEqual(paradas, ['chamada']);
  assert.equal(m.servico.ativasEscuta(), 0);
});

test('outro token (morador, porteiro) não entra na ligação do morador para o portão', async () => {
  const m = montar();
  await moradorLiga(m);
  m.ari.iniciar('app2', ['entrar', token({ cid: 60, papel: 'morador', uid: 8 })]);
  m.ari.iniciar('web1', ['entrar', token({ cid: 60, papel: 'portaria', uid: 3 })]);
  await m.servico.ocioso();
  assert.deepEqual(desligados(m.ari).sort(), ['app2', 'web1']);
});

test('máquina: unidade_facial não vai para a portaria, nem para a IA; toque esgotado = não atendida', () => {
  const c = criarChamada({ id: 9, tipo: 'unidade_facial', toqueS: 30, canalOrigem: 'app', contaFacial: 'fac12', uidOrigem: 7 });
  assert.deepEqual(c.iniciar(), [
    { acao: 'tocar_origem' },
    { acao: 'agendar', nome: 'toque', s: 30 },
    { acao: 'ligar_facial', conta: 'fac12' },
  ]);
  assert.deepEqual(c.forcarPortaria(), []);
  assert.deepEqual(c.forcarIa(), []);
  assert.equal(c.expirou('toque').at(-1).resultado, 'nao_atendida');
  // Morador desistiu tocando: cancelada.
  const d = criarChamada({ id: 10, tipo: 'unidade_facial', toqueS: 30, canalOrigem: 'app', contaFacial: 'fac12', uidOrigem: 7 });
  d.iniciar();
  assert.equal(d.origemDesligou().at(-1).resultado, 'cancelada');
});
