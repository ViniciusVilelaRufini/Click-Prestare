import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarEscuta, PREFIXO_SNOOP, PREFIXO_ESCUTA, JANELA_MAX_CARACTERES, SOM_AVISO_REGISTRO } from '../src/escuta/escuta.js';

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

function montar({ gancho = {}, apiOk = true, apiErro = null, falhar = null, tetoMs = 300_000, relogio } = {}) {
  const ops = [];
  const logs = [];
  const ari = {
    midiaExterna: async (a) => { ops.push(['midiaExterna', a]); await gancho.midiaExterna?.(); if (falhar === 'midiaExterna') throw new Error('x'); },
    espiar: async (a) => { ops.push(['espiar', a]); if (falhar === 'espiar') throw new Error('x'); },
    criarPonte: async () => { ops.push(['criarPonte']); await gancho.criarPonte?.(); return 'pe1'; },
    adicionarNaPonte: async (p, c) => { ops.push(['adicionarNaPonte', p, c]); },
    destruirPonte: async (p) => { ops.push(['destruirPonte', p]); },
    hangup: async (c, m) => { ops.push(['hangup', c, m]); await gancho.hangup?.(c); },
    tocar: async (c, m) => { ops.push(['tocar', c, m]); if (falhar === 'tocar') throw new Error('sem o som'); },
  };
  const api = {
    escutaInicio: async (id) => { ops.push(['escutaInicio', id]); if (apiErro) throw apiErro; return { ok: apiOk }; },
    escutaTrecho: async (id, t, extra) => { ops.push(['escutaTrecho', id, t, extra]); await gancho.escutaTrecho?.(t, extra); ops.push(['trecho ok']); },
    escutaFim: async (id, m) => { ops.push(['escutaFim', id, m]); },
  };
  const midia = {
    porta: 4242,
    audio: null,
    aoAudio(fn) { midia.audio = fn; },
    fechar: async () => { ops.push(['midia.fechar']); },
  };
  const abrirMidia = async () => { ops.push(['abrirMidia']); return midia; };
  const sessao = { pcm: [], enviar: (b) => sessao.pcm.push(b), fechar: async () => { ops.push(['transcritor.fechar']); } };
  const cb = {};
  const transcritor = { abrir: async (c) => { Object.assign(cb, c); ops.push(['transcritor.abrir']); gancho.abrir?.(c); return sessao; } };
  const registrados = {};
  const registrarCanal = (canal, aoCair) => { registrados[canal] = aoCair; ops.push(['registrarCanal', canal, aoCair === null ? null : typeof aoCair]); };
  const temporizador = temporizadorFalso();
  const log = {};
  for (const n of ['info', 'warn', 'error', 'debug', 'log']) log[n] = (...a) => logs.push(a);
  const escuta = criarEscuta({ ari, api, abrirMidia, transcritor, registrarCanal, tetoMs, temporizador, log, uuid: () => 'u1', ...(relogio ? { relogio } : {}) });
  return { escuta, ops, logs, midia, sessao, cb, temporizador, registrados };
}
const nomes = (ops) => ops.map((o) => o[0]);
const espera = () => new Promise((r) => setImmediate(r));

test('montagem: pergunta à API antes de criar canal; snoop e escuta numa ponte própria; facial nunca entra em ponte', async () => {
  const { escuta, ops } = montar();
  assert.deepEqual(await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: true });
  assert.equal(PREFIXO_SNOOP + 'u1', 'prestare-ia-snoop-u1');
  assert.equal(PREFIXO_ESCUTA + 'u1', 'prestare-ia-escuta-u1');
  assert.deepEqual(ops[0], ['escutaInicio', 77]);
  const i = (nome, f = () => true) => ops.findIndex((o) => o[0] === nome && f(o));
  const regEscuta = i('registrarCanal', (o) => o[1] === 'prestare-ia-escuta-u1');
  const regSnoop = i('registrarCanal', (o) => o[1] === 'prestare-ia-snoop-u1');
  assert.ok(regEscuta > 0 && regSnoop > 0);
  assert.ok(regEscuta < i('midiaExterna') && regSnoop < i('espiar'));
  assert.deepEqual(ops[i('midiaExterna')][1], { canal: 'prestare-ia-escuta-u1', host: '127.0.0.1:4242', formato: 'ulaw' });
  assert.deepEqual(ops[i('espiar')][1], { canal: 'fac1', espiao: 'prestare-ia-snoop-u1' });
  assert.ok(i('midiaExterna') < i('espiar') && i('espiar') < i('criarPonte') && i('criarPonte') < i('adicionarNaPonte'));
  const add = ops.filter((o) => o[0] === 'adicionarNaPonte');
  assert.deepEqual(add.map((o) => o[2]), [['prestare-ia-snoop-u1', 'prestare-ia-escuta-u1']]);
  assert.equal(add[0][1], 'pe1');
  assert.ok(add.every((o) => !o[2].includes('fac1')));
  assert.equal(escuta.ativa(), true);
});

test('R-lgpd: com a escuta montada, o aviso "Esta chamada e a sua imagem podem ser registradas." toca só no canal do visitante', async () => {
  const { escuta, ops } = montar();
  assert.deepEqual(await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: true });
  await espera();
  const tocados = ops.filter((o) => o[0] === 'tocar');
  assert.deepEqual(tocados, [['tocar', 'fac1', 'sound:prestare/aviso-registro']]);
  assert.equal(SOM_AVISO_REGISTRO, 'sound:prestare/aviso-registro');
  // Depois da ponte da escuta (o snoop só ouve o visitante: o aviso não vira trecho).
  assert.ok(ops.findIndex((o) => o[0] === 'tocar') > ops.findIndex((o) => o[0] === 'adicionarNaPonte'));
});

test('R-lgpd: o aviso não toca quando a API recusa a escuta, e a falha dele não derruba a escuta', async () => {
  const recusada = montar({ apiOk: false });
  await recusada.escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  await espera();
  assert.equal(recusada.ops.some((o) => o[0] === 'tocar'), false);
  const semSom = montar({ falhar: 'tocar' });
  assert.deepEqual(await semSom.escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: true });
  await espera();
  assert.equal(semSom.escuta.ativa(), true);
});

for (const [rotulo, opcoes] of [['ok false', { apiOk: false }], ['404', { apiErro: Object.assign(new Error('nf'), { status: 404 }) }]]) {
  test(`API recusa (${rotulo}): nenhum canal, nenhuma mídia, recusada`, async () => {
    const { escuta, ops } = montar(opcoes);
    assert.deepEqual(await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: false, motivo: 'recusada' });
    assert.deepEqual(nomes(ops), ['escutaInicio']);
    assert.equal(escuta.ativa(), false);
  });
}

test('áudio da mídia vai ao transcritor; trecho final sai com a janela dos 3 últimos', async () => {
  const { escuta, ops, midia, sessao, cb } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  const pcm = Buffer.from([1, 2, 3, 4]);
  midia.audio(pcm);
  assert.deepEqual(sessao.pcm, [pcm]);
  const trechos = () => ops.filter((o) => o[0] === 'escutaTrecho').map((o) => o[2]);
  cb.aoFinal('meu cpf é cinco dois nove nove oito dois');
  cb.aoFinal('dois quatro sete dois cinco');
  await espera();
  // Auditoria 30/11: uma fala por linha (a API não junta o CPF de falas diferentes).
  assert.equal(trechos().at(-1), 'meu cpf é cinco dois nove nove oito dois' + String.fromCharCode(10) + 'dois quatro sete dois cinco');
  cb.aoFinal('três');
  cb.aoFinal('quatro');
  await espera();
  assert.equal(trechos().at(-1), ['dois quatro sete dois cinco', 'três', 'quatro'].join(String.fromCharCode(10)));
  // uma fala sozinha maior que a janela: fica o fim dela (a API recusa trecho acima do teto)
  cb.aoFinal('x'.repeat(JANELA_MAX_CARACTERES + 50));
  await espera();
  const t = trechos().at(-1);
  assert.equal(t.length, JANELA_MAX_CARACTERES);
  assert.ok(t.endsWith('x'));
});

test('janela de 600 caracteres cortada em fala inteira: nunca começa no meio de uma fala', async () => {
  const { escuta, ops, cb } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  const a = `a${'1'.repeat(248)}`; const b = `b${'2'.repeat(248)}`; const c = `c${'3'.repeat(248)}`;
  cb.aoFinal(a); cb.aoFinal(b); cb.aoFinal(c);
  await espera(); await espera(); await espera();
  const ultimo = ops.filter((o) => o[0] === 'escutaTrecho').at(-1)[2];
  assert.equal(ultimo, [b, c].join(String.fromCharCode(10)));
  assert.ok(ultimo.length <= JANELA_MAX_CARACTERES);
});

test('trechos em série, um por fala, em ordem, com id da fala (contador da escuta) e ts em ms', async () => {
  const liberar = [];
  const emCurso = { n: 0, max: 0 };
  const gancho = {
    escutaTrecho: () => new Promise((r) => { emCurso.n++; emCurso.max = Math.max(emCurso.max, emCurso.n); liberar.push(() => { emCurso.n--; r(); }); }),
  };
  let agora = 1_700_000_000_000;
  const { escuta, ops, cb } = montar({ gancho, relogio: () => agora });
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  cb.aoFinal('um'); agora += 1500; cb.aoFinal('dois'); agora += 1500; cb.aoFinal('três');
  await espera();
  const trechos = () => ops.filter((o) => o[0] === 'escutaTrecho');
  assert.equal(trechos().length, 1, 'o segundo só sai quando o primeiro termina');
  while (liberar.length || trechos().length < 3) { liberar.shift()?.(); await espera(); await espera(); }
  assert.equal(emCurso.max, 1);
  assert.deepEqual(trechos().map((o) => o[3]), [
    { id: 1, ts: 1_700_000_000_000 }, { id: 2, ts: 1_700_000_001_500 }, { id: 3, ts: 1_700_000_003_000 },
  ]);
  assert.deepEqual(trechos().map((o) => o[2].split(String.fromCharCode(10)).at(-1)), ['um', 'dois', 'três']);
});

test('trecho que falha não trava a fila; o fim só é avisado depois dos trechos em curso', async () => {
  let n = 0;
  const gancho = { escutaTrecho: async () => { n++; if (n === 1) throw new Error('503'); await new Promise((r) => setTimeout(r, 30)); } };
  const { escuta, ops, cb, logs } = montar({ gancho });
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  cb.aoFinal('um'); cb.aoFinal('dois');
  await escuta.parar('porteiro');
  const ordem = ops.filter((o) => o[0] === 'escutaTrecho' || o[0] === 'escutaFim' || o[0] === 'trecho ok').map((o) => o[0]);
  assert.deepEqual(ordem, ['escutaTrecho', 'escutaTrecho', 'trecho ok', 'escutaFim']);
  assert.ok(logs.some((l) => String(l[0]).includes('trecho não chegou')));
});

test('teto de tempo: aos tetoMs para com motivo "tempo" e avisa a API uma vez', async () => {
  const { escuta, ops, temporizador } = montar({ tetoMs: 300_000 });
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  temporizador.disparar(300_000);
  await espera();
  await espera();
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'tempo']]);
  assert.equal(escuta.ativa(), false);
});

test('transcritor cai (aoFim com erro): derruba snoop e escuta, destrói a ponte da escuta, fecha a mídia, escutaFim(77, "erro")', async () => {
  const { escuta, ops, cb } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  cb.aoFim({ motivo: 'erro', erro: new Error('cota') });
  await escuta.parar('porteiro'); // devolve a mesma parada já em curso
  assert.ok(ops.some((o) => o[0] === 'destruirPonte' && o[1] === 'pe1'));
  assert.deepEqual(ops.filter((o) => o[0] === 'hangup').map((o) => o[1]).sort(), ['prestare-ia-escuta-u1', 'prestare-ia-snoop-u1']);
  assert.ok(ops.some((o) => o[0] === 'midia.fechar'));
  assert.ok(ops.some((o) => o[0] === 'registrarCanal' && o[2] === null));
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'erro']]);
  assert.ok(ops.findIndex((o) => o[0] === 'destruirPonte') < ops.findIndex((o) => o[0] === 'hangup'));
});

test('parar é idempotente: segunda chamada não repete hangup nem escutaFim; ativa() === false', async () => {
  const { escuta, ops } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  await escuta.parar('porteiro');
  const antes = ops.length;
  await escuta.parar('chamada');
  assert.equal(ops.length, antes);
  assert.equal(ops.filter((o) => o[0] === 'hangup').length, 2);
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'porteiro']]);
  assert.equal(escuta.ativa(), false);
});

test('falha no meio da montagem (espiar rejeita): o que já existe é derrubado e iniciar devolve erro', async () => {
  const { escuta, ops } = montar({ falhar: 'espiar' });
  assert.deepEqual(await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: false, motivo: 'erro' });
  assert.ok(ops.some((o) => o[0] === 'hangup' && o[1] === 'prestare-ia-escuta-u1'));
  assert.ok(ops.some((o) => o[0] === 'hangup' && o[1] === 'prestare-ia-snoop-u1'));
  assert.ok(ops.some((o) => o[0] === 'midia.fechar'));
  assert.ok(ops.some((o) => o[0] === 'transcritor.fechar'));
  assert.equal(ops.filter((o) => o[0] === 'adicionarNaPonte').length, 0);
  assert.equal(escuta.ativa(), false);
});

test('nenhum texto transcrito vai ao log', async () => {
  const { escuta, logs, cb } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  cb.aoFinal('meu cpf é 52998224725');
  await espera();
  await escuta.parar('porteiro');
  const tudo = JSON.stringify(logs);
  assert.ok(!tudo.includes('52998224725'));
  assert.ok(!/cpf/i.test(tudo));
});

test('aoFim sem erro é fim normal: "chamada" (ou "tempo" quando o motivo é tempo); só com erro vira "erro"', async () => {
  for (const [fim, esperado] of [[{ motivo: 'fim' }, 'chamada'], [{}, 'chamada'], [{ motivo: 'tempo' }, 'tempo'], [{ motivo: 'erro', erro: new Error('x') }, 'erro']]) {
    const { escuta, ops, cb } = montar();
    await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
    cb.aoFim(fim);
    await escuta.parar('porteiro');
    assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, esperado]]);
  }
});

test('canal da escuta ou do snoop cai (aoCair do registrarCanal): para com "erro"', async () => {
  const { escuta, ops, registrados } = montar();
  await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  registrados['prestare-ia-snoop-u1']();
  await escuta.parar('porteiro');
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'erro']]);
});

test('transcritor cai logo ao abrir: nada fica criado e só um escutaFim', async () => {
  const { escuta, ops } = montar({ gancho: { abrir: (c) => c.aoFim({ motivo: 'erro', erro: new Error('cota') }) } });
  assert.deepEqual(await escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' }), { ok: false, motivo: 'erro' });
  assert.equal(ops.some((o) => o[0] === 'midiaExterna' || o[0] === 'espiar' || o[0] === 'criarPonte'), false);
  assert.ok(ops.some((o) => o[0] === 'transcritor.fechar'));
  assert.ok(ops.some((o) => o[0] === 'midia.fechar'));
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'erro']]);
});

test('parar no meio da montagem: o que nasce depois é derrubado (canais, ponte), sem escutaFim duplo', async () => {
  let soltar;
  const trava = new Promise((r) => { soltar = r; });
  let chegou;
  const naPonte = new Promise((r) => { chegou = r; });
  const { escuta, ops, registrados } = montar({ gancho: { criarPonte: () => { chegou(); return trava; } } });
  const p = escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  await naPonte;
  const parada = escuta.parar('chamada');
  await espera();
  soltar();
  assert.deepEqual(await p, { ok: false, motivo: 'erro' });
  await parada;
  assert.deepEqual(ops.filter((o) => o[0] === 'hangup').map((o) => o[1]).sort(), ['prestare-ia-escuta-u1', 'prestare-ia-snoop-u1']);
  assert.deepEqual(ops.filter((o) => o[0] === 'destruirPonte'), [['destruirPonte', 'pe1']]);
  assert.equal(ops.filter((o) => o[0] === 'adicionarNaPonte').length, 0);
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'chamada']]);
  assert.equal(escuta.ativa(), false);
  assert.ok(registrados);
});

test('parar com o externalMedia ainda nascendo: hangup que falhou (404) é repetido quando o canal nasce', async () => {
  let soltar;
  const trava = new Promise((r) => { soltar = r; });
  let chegou;
  const naMidia = new Promise((r) => { chegou = r; });
  let existe = false;
  const { escuta, ops } = montar({
    gancho: {
      midiaExterna: async () => { chegou(); await trava; existe = true; },
      hangup: (c) => {
        if (c === 'prestare-ia-escuta-u1' && !existe) throw Object.assign(new Error('Channel not found'), { status: 404 });
      },
    },
  });
  const p = escuta.iniciar({ idChamada: 77, canalOrigem: 'fac1' });
  await naMidia;
  const parada = escuta.parar('chamada');
  await parada;
  soltar();
  assert.deepEqual(await p, { ok: false, motivo: 'erro' });
  const hangups = ops.filter((o) => o[0] === 'hangup').map((o) => o[1]);
  assert.deepEqual(hangups, ['prestare-ia-escuta-u1', 'prestare-ia-escuta-u1'], 'segunda tentativa depois de o canal nascer');
  assert.equal(ops.filter((o) => o[0] === 'espiar').length, 0);
  assert.deepEqual(ops.filter((o) => o[0] === 'escutaFim'), [['escutaFim', 77, 'chamada']]);
});
