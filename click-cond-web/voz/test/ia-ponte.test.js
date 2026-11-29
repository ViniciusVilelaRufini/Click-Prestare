// Montagem e saída da ponte facial ↔ IA (src/ia/ponte-ia.js), com ARI e mídia falsas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarPonteIa, ESPERA_ACK_MS } from '../src/ia/ponte-ia.js';

const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));

function ariFalso() {
  const ops = [];
  const ari = {
    ops,
    async midiaExterna(o) { ops.push(['midiaExterna', o.canal, o.formato]); },
    async criarPonte() { ops.push(['criarPonte']); return 'p1'; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async removerDaPonte(p, canais) { ops.push(['removerDaPonte', p, canais]); },
    async definirVideo(p, c) { ops.push(['definirVideo', p, c]); },
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async hangup(c) { ops.push(['hangup', c]); },
    nomes: () => ops.map((o) => o[0]),
    de: (nome) => ops.filter((o) => o[0] === nome),
    indice: (pred) => ops.findIndex(pred),
  };
  return ari;
}

// Temporizador que só dispara quando o teste manda (prazos ficam pendentes).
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

function montar(over = {}) {
  const ari = ariFalso();
  const midias = [];
  const esperas = [];
  const relogio = () => relogio.agora;
  relogio.agora = 10_000;
  const estado = { parar: false };
  const temporizador = temporizadorFalso();
  const pi = criarPonteIa({
    ari,
    abrirMidia: async () => {
      const m = { porta: 41000 + midias.length, formato: 'ulaw', fechada: 0, async fechar() { m.fechada += 1; } };
      midias.push(m);
      ari.ops.push(['abrirMidia']);
      return m;
    },
    canalOrigem: 'fac1',
    canalIa: 'prestare-ia-u1',
    canalRalo: 'prestare-ia-ralo-u2',
    relogio,
    esperarAck: async (ms) => { esperas.push(ms); ari.ops.push(['esperarAck', ms]); },
    temporizador,
    parar: () => estado.parar,
    log: silencio,
    ...over,
  });
  return { ari, midias, esperas, relogio, estado, temporizador, pi };
}

const ehHangup = (canal) => (o) => o[0] === 'hangup' && o[1] === canal;

test('montagem: IA e canal mudo entram primeiro, o facial por último, depois do ACK, e fixa o vídeo', async () => {
  const t = montar();
  assert.equal(await t.pi.abrirCanais(), true);
  assert.equal(await t.pi.juntar({ atendidoEm: t.relogio.agora }), true);
  assert.deepEqual(t.ari.ops, [
    ['abrirMidia'],
    ['midiaExterna', 'prestare-ia-u1', 'ulaw'],
    ['abrirMidia'],
    ['midiaExterna', 'prestare-ia-ralo-u2', 'ulaw'],
    ['criarPonte'],
    ['adicionarNaPonte', 'p1', ['prestare-ia-u1', 'prestare-ia-ralo-u2']],
    ['esperarAck', ESPERA_ACK_MS],
    // Chamada separada: com os três numa chamada só a ponte passaria por um instante de 2.
    ['adicionarNaPonte', 'p1', ['fac1']],
    ['definirVideo', 'p1', 'fac1'],
  ]);
  assert.equal(t.pi.ponte, 'p1');
  assert.equal(t.pi.midia, t.midias[0], 'a mídia da IA é a primeira; a do canal mudo nunca toca nada');
  assert.equal(t.temporizador.ativos.size, 0, 'prazos cancelados');
});

test('ACK contado a partir do answer: só espera o que falta', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: t.relogio.agora - 450 });
  assert.deepEqual(t.esperas, [150]);
  const u = montar();
  await u.pi.abrirCanais();
  await u.pi.juntar({ atendidoEm: u.relogio.agora - 2000 });
  assert.deepEqual(u.esperas, [], 'o answer já foi há mais de 600 ms');
});

test('ESPERA_ACK_MS é 600 e pode ser trocado', async () => {
  assert.equal(ESPERA_ACK_MS, 600);
  const t = montar({ esperaAckMs: 1000 });
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: t.relogio.agora });
  assert.deepEqual(t.esperas, [1000]);
});

test('parar durante a espera do ACK: o facial não entra', async () => {
  const t = montar({ esperarAck: async () => { t.estado.parar = true; } });
  await t.pi.abrirCanais();
  assert.equal(await t.pi.juntar({ atendidoEm: t.relogio.agora }), false);
  assert.equal(t.ari.de('adicionarNaPonte').length, 1, 'só IA e canal mudo');
});

test('saída sem morador: o facial sai da ponte ANTES de IA e canal mudo caírem', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  await t.pi.liberar();
  const tirar = t.ari.indice((o) => o[0] === 'removerDaPonte');
  assert.deepEqual(t.ari.ops[tirar], ['removerDaPonte', 'p1', ['fac1']]);
  assert.ok(t.ari.indice(ehHangup('prestare-ia-u1')) > tirar);
  assert.ok(t.ari.indice(ehHangup('prestare-ia-ralo-u2')) > tirar);
  assert.equal(t.ari.de('destruirPonte').length, 0, 'a ponte é do dono da chamada');
  assert.equal(t.ari.de('hangup').filter((o) => o[1] === 'fac1').length, 0, 'o facial nunca é derrubado aqui');
  assert.deepEqual(t.midias.map((m) => m.fechada), [1, 1]);
  await t.pi.liberar(); // idempotente
  assert.equal(t.ari.de('hangup').length, 2);
  assert.equal(t.ari.de('removerDaPonte').length, 1);
});

test('saída com a ponte nossa (conversa não começou): destrói a ponte antes de derrubar IA e canal mudo', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  await t.pi.liberar({ destruirPonte: true });
  const destruir = t.ari.indice((o) => o[0] === 'destruirPonte');
  assert.ok(destruir >= 0);
  assert.ok(t.ari.indice(ehHangup('prestare-ia-u1')) > destruir);
  assert.ok(t.ari.indice(ehHangup('prestare-ia-ralo-u2')) > destruir);
  assert.equal(t.ari.de('removerDaPonte').length, 0);
});

test('visitante desligou: não tenta tirar o facial da ponte', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  await t.pi.liberar({ facialCaiu: true });
  assert.equal(t.ari.de('removerDaPonte').length, 0);
  assert.equal(t.ari.de('hangup').length, 2);
});

test('saída com morador: IA e canal mudo saem juntos; o facial fica numa ponte de 2 só com o morador', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  t.ari.ops.push(['adicionarNaPonte', 'p1', ['app1']]); // serviço: o morador entra antes de a IA sair
  await t.pi.sairParaMorador();
  assert.deepEqual(t.ari.de('removerDaPonte'), [['removerDaPonte', 'p1', ['prestare-ia-u1', 'prestare-ia-ralo-u2']]]);
  await t.pi.liberar({ destruirPonte: false });
  assert.equal(t.ari.de('removerDaPonte').length, 1, 'o facial não sai');
  assert.equal(t.ari.de('destruirPonte').length, 0);
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]).sort(), ['prestare-ia-ralo-u2', 'prestare-ia-u1']);
});

test('com o morador na ponte, liberar (erro ou tempo no meio da apresentação) nunca tira o facial', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  t.pi.moradorEntrou();
  t.pi.moradorNaPonte();
  await t.pi.liberar();
  assert.equal(t.ari.de('removerDaPonte').length, 0);
  assert.equal(t.ari.de('destruirPonte').length, 0);
  assert.equal(t.ari.de('hangup').length, 2, 'IA e canal mudo caem: o facial fica com o morador');
});

test('canal que caiu (StasisEnd) não é derrubado de novo', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  t.pi.marcarCaiu('ralo');
  await t.pi.liberar();
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]), ['prestare-ia-u1']);
});

test('fim durante o externalMedia: o canal que nasce depois é derrubado na rodada seguinte (sem órfão)', async () => {
  const t = montar();
  let soltar;
  t.ari.midiaExterna = async (o) => {
    t.ari.ops.push(['midiaExterna', o.canal]);
    if (o.canal === 'prestare-ia-u1') await new Promise((r) => { soltar = r; });
  };
  const abrindo = t.pi.abrirCanais();
  await tick();
  t.estado.parar = true;
  await t.pi.liberar({ destruirPonte: true });
  assert.equal(t.ari.de('hangup').length, 0, 'o canal ainda não existe: não marca como derrubado');
  assert.equal(t.pi.resolvido('ia'), false);
  soltar();
  assert.equal(await abrindo, false);
  await t.pi.liberar({ destruirPonte: true });
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]), ['prestare-ia-u1']);
  assert.equal(t.pi.resolvido('ia'), true);
  assert.equal(t.ari.de('midiaExterna').length, 1, 'o canal mudo nem foi pedido');
  assert.deepEqual(t.midias.map((m) => m.fechada), [1]);
});

test('externalMedia que falha ou estoura o prazo: o canal pode ter nascido, o liberar tenta derrubar', async () => {
  const t = montar();
  t.ari.midiaExterna = async (o) => {
    t.ari.ops.push(['midiaExterna', o.canal]);
    if (o.canal === 'prestare-ia-ralo-u2') return new Promise(() => {}); // Asterisk não responde
    return undefined;
  };
  const abrindo = t.pi.abrirCanais();
  await tick();
  await tick();
  t.temporizador.disparar(5000);
  await assert.rejects(abrindo, /sem resposta em 5000 ms/);
  await t.pi.liberar({ destruirPonte: true });
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]).sort(), ['prestare-ia-ralo-u2', 'prestare-ia-u1']);
  assert.equal(t.pi.resolvido('ralo'), true);
});

test('ponte que não responde no prazo rejeita a montagem', async () => {
  const t = montar();
  t.ari.adicionarNaPonte = () => new Promise(() => {});
  await t.pi.abrirCanais();
  const juntando = t.pi.juntar({ atendidoEm: 0 });
  await tick();
  t.temporizador.disparar(5000);
  await assert.rejects(juntando, /sem resposta/);
});

// ---------------------------------------------------------------- Rodada 1

test('tirar o facial da ponte falhou: a ponte é destruída antes de a IA e o canal mudo caírem', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  t.ari.removerDaPonte = async (p, c) => { t.ari.ops.push(['removerDaPonte', p, c]); throw new Error('404'); };
  await t.pi.liberar();
  const destruir = t.ari.indice((o) => o[0] === 'destruirPonte');
  assert.ok(destruir > t.ari.indice((o) => o[0] === 'removerDaPonte'));
  assert.ok(t.ari.indice((o) => o[0] === 'hangup') > destruir);
});

test('fixar o vídeo que não responde não segura a montagem (prazo, sem derrubar)', async () => {
  const t = montar();
  t.ari.definirVideo = () => new Promise(() => {});
  await t.pi.abrirCanais();
  const juntando = t.pi.juntar({ atendidoEm: 0 });
  await tick();
  await tick();
  t.temporizador.disparar(5000);
  assert.equal(await juntando, true);
});

test('ponte que chega depois do prazo estourado é destruída quando chegar', async () => {
  const t = montar();
  let soltar;
  t.ari.criarPonte = () => new Promise((r) => { soltar = r; });
  await t.pi.abrirCanais();
  const juntando = t.pi.juntar({ atendidoEm: 0 });
  await tick();
  t.temporizador.disparar(5000);
  await assert.rejects(juntando, /criar a ponte/);
  soltar('p-atrasada');
  await tick();
  await tick();
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p-atrasada']]);
});

test('morador aceito e ainda fora da ponte: IA e canal mudo esperam o sinal (ou o teto) para cair', async () => {
  const t = montar();
  await t.pi.abrirCanais();
  await t.pi.juntar({ atendidoEm: 0 });
  t.pi.moradorEntrou();
  const saindo = t.pi.liberar();
  await tick();
  await tick();
  assert.equal(t.ari.de('hangup').length, 0, 'esperando o morador entrar');
  t.pi.moradorNaPonte();
  await saindo;
  assert.equal(t.ari.de('hangup').length, 2);
  const u = montar();
  await u.pi.abrirCanais();
  await u.pi.juntar({ atendidoEm: 0 });
  u.pi.moradorEntrou();
  const saindoU = u.pi.liberar();
  await tick();
  u.temporizador.disparar(5000);
  await saindoU;
  assert.equal(u.ari.de('hangup').length, 2, 'no teto caem mesmo assim');
  assert.equal(u.ari.de('removerDaPonte').length, 0);
});
