// portaria_facial (30/11): o console da portaria liga PARA o facial do portão. A origem é o console
// (WebRTC, token `origem`); o serviço origina PJSIP/<conta do facial>; quando o facial atende, ponte
// nova [console, facial] com o vídeo vindo do facial. Sem IA; com escuta no canal do facial (01/12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico } from '../src/servico.js';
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
    falharOriginar: false,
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
    async originar(o) {
      ops.push(['originar', o]);
      if (ari.falharOriginar) throw new Error('endpoint sem contato');
    },
    async enviarDtmf(c, d) { ops.push(['enviarDtmf', c, d]); },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
  };
  return ari;
}

function apiFalsa(dados = {}) {
  const api = {
    chamadas: [],
    async novaChamada() { throw new Error('não usado'); },
    async chamada(id) {
      api.chamadas.push(['chamada', id]);
      return { id, tipo: 'portaria_facial', estado: 'chamando', toque_s: 30, toque_portaria_s: 45, monitores: [], conta_facial: 'fac12', ...dados };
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
  relogio.agora = AGORA;
  const servico = criarServico({ ari, api, segredo: SEGREDO, relogio, temporizador, log: silencio, escuta });
  return { ari, api, temporizador, relogio, servico };
}

const token = (claims) => assinarTokenVoz({ nome: 'Carlos', ...claims }, SEGREDO, Math.floor(AGORA / 1000));
const eventos = (api) => api.chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]);
const desligados = (ari) => ari.de('hangup').map((h) => h[1]);

/** Console entra como origem da chamada 50 e o serviço chama o facial; devolve o canal originado. */
async function consoleLiga(m) {
  m.ari.iniciar('web1', ['entrar', token({ cid: 50, papel: 'origem', uid: 3 })]);
  await m.servico.ocioso();
  return m.ari.de('originar')[0]?.[1]?.canal;
}

test('console liga: toca de volta no console e origina o facial com a conta da API, áudio e vídeo', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  assert.deepEqual(m.ari.de('ring'), [['ring', 'web1']]);
  const o = m.ari.de('originar')[0][1];
  assert.equal(o.endpoint, 'PJSIP/fac12');
  assert.equal(o.appArgs, 'chamado,fac12,50');
  assert.equal(o.timeoutS, 30);
  assert.equal(o.callerId, 'Portaria');
  assert.equal(o.formatos, 'ulaw,alaw,h264');
  assert.match(canal, /^prestare-fac-50-/);
  assert.ok(m.temporizador.tem(30_000), 'toque agendado');
  assert.equal(m.ari.de('answer').length, 0, 'o console só é atendido quando o facial atende');
});

test('o facial atende: ponte nova [console, facial], vídeo do facial, atendida pelo porteiro; escuta no canal do FACIAL (01/12)', async () => {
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
  const canal = await consoleLiga(m);
  m.ari.iniciar(canal, ['chamado', 'fac12', '50']);
  await m.servico.ocioso();
  assert.deepEqual(m.ari.de('answer'), [['answer', 'web1']], 'só o console é atendido (o canal originado já veio atendido)');
  assert.deepEqual(m.ari.de('adicionarNaPonte'), [['adicionarNaPonte', 'p1', [canal, 'web1']]]);
  assert.deepEqual(m.ari.de('definirVideo'), [['definirVideo', 'p1', canal]]);
  assert.deepEqual(eventos(m.api), [{ evento: 'atendida', papel: 'portaria', uid: 3 }]);
  // Pedido do dono (01/12): a escuta (nome/CPF para o cadastro) ouve quem está no FACIAL — o canal atendido,
  // não a origem (o console): o snoop no console ouviria o porteiro.
  assert.equal(escutas.length, 1, 'uma escuta na ligação para o facial');
  assert.deepEqual(escutas[0].inicios, [{ idChamada: 50, canalOrigem: canal }]);
  assert.equal(m.servico.ativasEscuta(), 1);
  assert.equal(m.temporizador.tem(30_000), false, 'toque cancelado');

  // DTMF de abrir vai ao canal do facial (não ao console).
  assert.equal(await m.servico.dtmf(50, '#1'), true);
  assert.deepEqual(m.ari.de('enviarDtmf'), [['enviarDtmf', canal, '#1']]);

  // O facial desliga: encerra a chamada como atendida pela portaria e derruba o console.
  m.relogio.agora += 20_000;
  m.ari.fim(canal);
  await m.servico.ocioso();
  assert.deepEqual(eventos(m.api).at(-1), { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 20 });
  assert.ok(desligados(m.ari).includes('web1'));
  assert.deepEqual(m.ari.de('destruirPonte'), [['destruirPonte', 'p1']]);
  assert.equal(m.servico.ativas(), 0);
  // A escuta para com a chamada (antes de os canais caírem) e a vaga volta.
  assert.deepEqual(paradas, ['chamada']);
  assert.equal(m.servico.ativasEscuta(), 0);
});

test('o console desliga em conversa: derruba o facial e encerra atendida_portaria', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  m.ari.iniciar(canal, ['chamado', 'fac12', '50']);
  await m.servico.ocioso();
  m.ari.fim('web1');
  await m.servico.ocioso();
  assert.ok(desligados(m.ari).includes(canal));
  assert.equal(eventos(m.api).at(-1).resultado, 'atendida_portaria');
});

test('o console desiste enquanto o facial toca: o facial para de tocar e a chamada fica cancelada', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  m.ari.fim('web1');
  await m.servico.ocioso();
  assert.ok(desligados(m.ari).includes(canal), 'canal do facial derrubado');
  assert.deepEqual(eventos(m.api), [{ evento: 'encerrada', resultado: 'cancelada', duracao_s: 0 }]);
  // O canal derrubado chega como fim depois: nada muda.
  m.ari.fim(canal);
  await m.servico.ocioso();
  assert.equal(eventos(m.api).length, 1);
});

test('encerrar pelo controle (botão Encerrar do console) enquanto toca também derruba o facial', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  assert.equal(m.servico.encerrar(50), true);
  await m.servico.ocioso();
  assert.ok(desligados(m.ari).includes(canal));
  assert.equal(eventos(m.api).at(-1).resultado, 'cancelada');
});

test('o facial recusa ou cai tocando: não atendida, console derrubado, sem mensagem', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  m.ari.fim(canal);
  await m.servico.ocioso();
  assert.deepEqual(eventos(m.api), [{ evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 }]);
  assert.ok(desligados(m.ari).includes('web1'));
  assert.equal(m.ari.de('tocar').length, 0);
});

test('toque esgotado sem o facial atender: não atendida e o facial para de tocar', async () => {
  const m = montar();
  const canal = await consoleLiga(m);
  m.temporizador.disparar(30_000);
  await m.servico.ocioso();
  assert.equal(eventos(m.api).at(-1).resultado, 'nao_atendida');
  assert.ok(desligados(m.ari).includes(canal));
  assert.ok(desligados(m.ari).includes('web1'));
});

test('originar falhou (facial fora da central): falha e o console é derrubado', async () => {
  const m = montar();
  m.ari.falharOriginar = true;
  await consoleLiga(m);
  await m.servico.ocioso();
  assert.deepEqual(eventos(m.api), [{ evento: 'encerrada', resultado: 'falha', duracao_s: 0 }]);
  assert.ok(desligados(m.ari).includes('web1'));
});

test('API sem conta válida do facial: falha sem originar nada', async () => {
  for (const conta of [undefined, 'mon-3', 'fac;12']) {
    const m = montar({ api: apiFalsa({ conta_facial: conta }) });
    await consoleLiga(m);
    assert.equal(m.ari.de('originar').length, 0);
    assert.equal(eventos(m.api).at(-1).resultado, 'falha');
  }
});

test('canal "chamado" estranho (outra chamada, canal não originado) é derrubado sem mexer na chamada', async () => {
  const m = montar();
  await consoleLiga(m);
  m.ari.iniciar('intruso', ['chamado', 'fac12', '50']);
  m.ari.iniciar('x2', ['chamado', 'fac12', '999']);
  await m.servico.ocioso();
  assert.deepEqual(desligados(m.ari).sort(), ['intruso', 'x2']);
  assert.equal(eventos(m.api).length, 0);
});

test('token de morador ou de porteiro na ligação para o facial é recusado', async () => {
  const m = montar();
  await consoleLiga(m);
  m.ari.iniciar('app1', ['entrar', token({ cid: 50, papel: 'morador', uid: 7 })]);
  m.ari.iniciar('web2', ['entrar', token({ cid: 50, papel: 'portaria', uid: 4 })]);
  await m.servico.ocioso();
  assert.deepEqual(desligados(m.ari).sort(), ['app1', 'web2']);
  assert.equal(m.ari.de('adicionarNaPonte').length, 0);
});

test('DTMF antes de o facial atender é recusado', async () => {
  const m = montar();
  await consoleLiga(m);
  assert.equal(await m.servico.dtmf(50, '#1'), false);
  assert.equal(m.ari.de('enviarDtmf').length, 0);
});
