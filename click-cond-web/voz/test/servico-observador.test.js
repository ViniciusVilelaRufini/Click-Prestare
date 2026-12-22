// Observador da portaria virtual no serviço (14/12): aviso gravado antes da mídia, mudo, assumir pelo
// controle, saída antes de qualquer troca de ponte. Spec: 2026-12-14-assumir-pedido-ia-ao-vivo-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montar, ateIa, assentar, encerradas } from './apoio/harness-ia.js';

const AVISO = 'sound:prestare/o-morador-esta-acompanhando';
const idx = (t, pred) => t.ari.ops.findIndex(pred);

async function observar(t, canal, uid = 42) {
  t.ari.iniciar(canal, ['entrar', t.token({ papel: 'morador', cid: 77, uid, modo: 'observar' })]);
  await assentar(20);
}

test('observador: atende, muta, toca o aviso na ponte e SÓ DEPOIS entra; IA segue; evento observando', async () => {
  const t = montar();
  await ateIa(t);
  await observar(t, 'app1');
  assert.ok(t.ari.de('answer').some((o) => o[1] === 'app1'));
  assert.ok(t.ari.de('mutar').some((o) => o[1] === 'app1'));
  const aviso = idx(t, (o) => o[0] === 'tocarNaPonteAteFim' && o[2] === AVISO);
  const entrou = idx(t, (o) => o[0] === 'adicionarNaPonte' && o[2].includes('app1'));
  assert.ok(aviso >= 0, 'o aviso tocou');
  assert.ok(entrou > aviso, 'entrou depois do aviso');
  assert.ok(idx(t, (o) => o[0] === 'mutar' && o[1] === 'app1') < entrou, 'mudo antes de entrar');
  assert.deepEqual(t.api.eventos().find((e) => e.evento === 'observando'), { evento: 'observando', uid: 42 });
  assert.equal(t.servico.ativasIa(), 1, 'a IA continua');
  assert.equal(encerradas(t.api).length, 0);
});

test('segundo observador não repete o aviso; terceiro é recusado', async () => {
  const t = montar();
  await ateIa(t);
  await observar(t, 'app1', 42);
  await observar(t, 'app2', 43);
  await observar(t, 'app3', 44);
  assert.equal(t.ari.de('tocarNaPonteAteFim').length, 1);
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app2')));
  assert.deepEqual(t.ari.de('hangup').find((o) => o[1] === 'app3'), ['hangup', 'app3', 'busy']);
});

test('o aviso não tocou: o observador não entra, cai, e o próximo toca o aviso de novo', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.resultadoTocarPonte = 'failed';
  await observar(t, 'app1');
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  assert.ok(t.ari.desligados().includes('app1'));
  assert.ok(t.api.eventos().some((e) => e.evento === 'observador_saiu' && e.uid === 42));
  t.ari.resultadoTocarPonte = 'done';
  await observar(t, 'app2', 43);
  assert.equal(t.ari.de('tocarNaPonteAteFim').length, 2, 'o aviso toca de novo');
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app2')));
});

test('segundo observador chega enquanto o aviso toca: espera o fim antes de entrar', async () => {
  const t = montar();
  await ateIa(t);
  let soltar;
  t.ari.segurarTocarPonte = new Promise((r) => { soltar = r; });
  await observar(t, 'app1', 42);
  await observar(t, 'app2', 43);
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1') || o[2].includes('app2')), 'ninguém entra durante o aviso');
  soltar();
  await assentar(20);
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app2')));
});

test('observador desliga durante o aviso: não é posto na ponte depois', async () => {
  const t = montar();
  await ateIa(t);
  let soltar;
  t.ari.segurarTocarPonte = new Promise((r) => { soltar = r; });
  await observar(t, 'app1');
  t.ari.fim('app1');
  await assentar(10);
  soltar();
  await assentar(20);
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  assert.ok(t.api.eventos().some((e) => e.evento === 'observador_saiu'));
});

test('assumir pelo controle: o outro observador cai, toca o aviso, desmuta, a IA se despede e sai', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await observar(t, 'app1', 42);
  await observar(t, 'app2', 43);
  assert.equal(await t.servico.assumir(77, 42), true);
  await assentar(20);
  assert.ok(t.ari.desligados().includes('app2'), 'o outro observador saiu');
  assert.ok(t.ari.de('tocarNaPonte').some((o) => o[2] === 'sound:prestare/vou-passar-para-o-morador'));
  assert.ok(t.ari.de('desmutar').some((o) => o[1] === 'app1'));
  assert.deepEqual(t.api.eventos().find((e) => e.evento === 'atendida'), { evento: 'atendida', papel: 'morador', uid: 42 });
  assert.equal(m.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  m.falarIa('Está aqui o Carlos. Até logo!', 2000);
  await t.tempo.avancar(4000);
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'morador');
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'p2', ['fac1', 'app1']], 'facial e morador na ponte nova');
  assert.ok(!t.ari.desligados().includes('app1'));
  assert.equal(await t.servico.assumir(77, 43), false, 'segundo assumir não vale');
});

test('assumir de quem não observa, ou de chamada inexistente, devolve false', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(await t.servico.assumir(77, 42), false);
  assert.equal(await t.servico.assumir(999, 42), false);
});

test('fim da chamada com observador: ele cai antes do facial', async () => {
  const t = montar();
  await ateIa(t);
  await observar(t, 'app1');
  t.ari.fim('fac1');
  await t.tempo.avancar(10_000);
  await t.servico.ocioso();
  const obs = idx(t, (o) => o[0] === 'hangup' && o[1] === 'app1');
  assert.ok(obs >= 0, 'observador desligado');
  assert.ok(encerradas(t.api).length === 1);
});

test('IA chama o morador e ele atende: o observador sai antes de a ponte mudar', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await observar(t, 'app2', 43);
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar(20);
  const saiu = idx(t, (o) => o[0] === 'hangup' && o[1] === 'app2');
  const entrou = idx(t, (o) => o[0] === 'adicionarNaPonte' && o[2].includes('app1'));
  assert.ok(saiu >= 0 && saiu < entrou);
});

// Revisão final (14/12): saídas do observador que não podem deixá-lo preso nem entrar sem mudo/aviso.
const SISTEMA_OBS = '[sistema] O morador está acompanhando pela câmera e pode assumir a conversa. A pessoa já foi avisada: não comente isso; continue de onde estava.';

test('observador desliga logo depois do INVITE (antes das ações): sai, avisa a API e não entra', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42, modo: 'observar' })]);
  t.ari.fim('app1');
  await assentar(30);
  assert.ok(t.api.eventos().some((e) => e.evento === 'observador_saiu' && e.uid === 42));
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  // A vaga e o registro foram liberados: dois observadores novos entram.
  await observar(t, 'app2', 43);
  await observar(t, 'app3', 44);
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app3')));
});

test('mudo do servidor falhou: o observador sai sem entrar e o próximo toca o aviso', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.falharMutar = true;
  await observar(t, 'app1', 42);
  assert.ok(t.ari.desligados().includes('app1'));
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  assert.ok(t.api.eventos().some((e) => e.evento === 'observador_saiu' && e.uid === 42));
  t.ari.falharMutar = false;
  await observar(t, 'app2', 43);
  assert.ok(t.ari.de('tocarNaPonteAteFim').length >= 1);
  assert.ok(t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app2')));
});

test('adicionarNaPonte do observador falhou: ele sai e avisa a API', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.falharAdicionar.add('app1');
  await observar(t, 'app1', 42);
  assert.ok(t.ari.desligados().includes('app1'));
  assert.ok(t.api.eventos().some((e) => e.evento === 'observador_saiu' && e.uid === 42));
});

test('a IA só sabe do observador depois que ele entrou; aviso que falhou não avisa a IA', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  t.ari.resultadoTocarPonte = 'failed';
  await observar(t, 'app1', 42);
  assert.ok(!m.textos.includes(SISTEMA_OBS), 'aviso falhou: a IA não é avisada');
  t.ari.resultadoTocarPonte = 'done';
  await observar(t, 'app2', 43);
  assert.ok(m.textos.includes(SISTEMA_OBS));
  const entrou = t.ari.ops.findIndex((o) => o[0] === 'adicionarNaPonte' && o[2].includes('app2'));
  assert.ok(entrou >= 0);
});

test('o agente parou durante o aviso: o observador não entra e sai', async () => {
  const t = montar();
  await ateIa(t);
  let soltar;
  t.ari.segurarTocarPonte = new Promise((r) => { soltar = r; });
  await observar(t, 'app1', 42);
  const m = t.motores[0];
  await m.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' });
  await t.tempo.avancar(10_000);
  await assentar(20);
  // O aviso só termina depois de a IA ter encerrado a conversa.
  soltar();
  await assentar(20);
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2].includes('app1')));
  assert.ok(t.ari.desligados().includes('app1'));
});

test('22/12: a IA fica surda durante o aviso gravado do observador e volta a ouvir no fim (também se falhar)', async () => {
  for (const resultado of ['done', 'failed']) {
    const t = montar();
    await ateIa(t);
    const ordem = [];
    const agente = t.agentes?.at(-1) ?? t.agente;
    assert.ok(agente, 'o harness expõe o agente');
    const { naoOuvir, voltarAOuvir } = agente;
    agente.naoOuvir = (ms) => { ordem.push('surda'); naoOuvir(ms); };
    agente.voltarAOuvir = (f) => { ordem.push('ouve'); voltarAOuvir(f); };
    const tocar = t.ari.tocarNaPonteAteFim;
    t.ari.tocarNaPonteAteFim = async (...a) => { ordem.push('toca'); return tocar(...a); };
    t.ari.resultadoTocarPonte = resultado;
    await observar(t, 'app1');
    assert.deepEqual(ordem, ['surda', 'toca', 'ouve']);
  }
});
