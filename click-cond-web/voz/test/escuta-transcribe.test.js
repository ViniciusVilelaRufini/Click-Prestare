import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarTranscritor, BLOCO_BYTES, FILA_MAX_BLOCOS } from '../src/escuta/transcribe.js';

/** Cliente falso: guarda o input, consome o AudioStream em segundo plano e entrega resultados controlados. */
function clienteFalso() {
  const f = { input: null, blocos: [], resultados: [], acordar: null, fim: false, erro: null, audioFim: false };
  f.empurrar = (ev) => { f.resultados.push(ev); f.acordar?.(); };
  f.terminar = () => { f.fim = true; f.acordar?.(); };
  f.falhar = (e) => { f.erro = e; f.acordar?.(); };
  f.cliente = {
    async send(cmd) {
      f.input = cmd.input;
      (async () => {
        for await (const ev of cmd.input.AudioStream) f.blocos.push(ev.AudioEvent.AudioChunk);
        f.audioFim = true;
        f.terminar();
      })();
      async function* resultados() {
        while (true) {
          if (f.erro) throw f.erro;
          if (f.resultados.length) { yield f.resultados.shift(); continue; }
          if (f.fim) return;
          await new Promise((r) => { f.acordar = r; });
        }
      }
      return { TranscriptResultStream: resultados() };
    },
  };
  return f;
}
const tick = () => new Promise((r) => setImmediate(r));
const evFinal = (t) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: t }] }] } } });
const evParcial = (t) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial: true, Alternatives: [{ Transcript: t }] }] } } });
function montar() {
  const f = clienteFalso();
  const logs = [];
  const tr = criarTranscritor({ cliente: f.cliente, log: { warn: (m) => logs.push(m) }, comando: (input) => ({ input }) });
  const finais = []; const fins = [];
  const sessao = tr.abrir({ aoFinal: (t) => finais.push(t), aoFim: (x) => fins.push(x) });
  return { f, sessao, finais, fins, logs };
}

test('abre com pt-BR, pcm 16 kHz', async () => {
  const { f } = montar(); await tick();
  assert.equal(f.input.LanguageCode, 'pt-BR');
  assert.equal(f.input.MediaEncoding, 'pcm');
  assert.equal(f.input.MediaSampleRateHertz, 16000);
});

test('junta quadros de 640 B em blocos de 3200 B (100 ms) no AudioStream', async () => {
  const { f, sessao } = montar();
  for (let i = 0; i < 10; i++) sessao.enviar(Buffer.alloc(640));
  await tick(); await tick();
  assert.equal(f.blocos.length, 2);
  assert.ok(f.blocos.every((b) => b.length === BLOCO_BYTES));
});

test('só resultado final chama aoFinal (parcial é ignorado)', async () => {
  const { f, finais } = montar(); await tick();
  f.empurrar(evParcial('meu no')); await tick();
  assert.deepEqual(finais, []);
  f.empurrar(evFinal('meu nome é Érica')); await tick();
  assert.deepEqual(finais, ['meu nome é Érica']);
});

test('fila cheia descarta o bloco mais antigo (nunca cresce além de FILA_MAX_BLOCOS)', async () => {
  const { f, sessao } = montar();
  // síncrono: o consumidor não roda entre os enviar
  for (let i = 0; i < FILA_MAX_BLOCOS + 20; i++) sessao.enviar(Buffer.alloc(BLOCO_BYTES, i));
  await tick(); await tick();
  assert.ok(f.blocos.length <= FILA_MAX_BLOCOS, `recebeu ${f.blocos.length}`);
  assert.ok(f.blocos.length >= FILA_MAX_BLOCOS - 1);
  assert.equal(f.blocos.at(-1)[0], FILA_MAX_BLOCOS + 19); // o mais novo sobrevive
  assert.ok(f.blocos[0][0] >= 19); // os mais antigos foram descartados
});

test('stream rejeita: aoFim({ motivo: "erro", erro }) uma vez; enviar depois disso não lança', async () => {
  const { f, sessao, fins, logs } = montar(); await tick();
  const e = new Error('texto sensivel'); e.name = 'BadRequestException';
  f.falhar(e); await tick(); await tick();
  assert.equal(fins.length, 1);
  assert.equal(fins[0].motivo, 'erro');
  assert.equal(fins[0].erro, e);
  assert.doesNotThrow(() => sessao.enviar(Buffer.alloc(640)));
  await sessao.fechar();
  assert.equal(fins.length, 1);
  assert.ok(logs.every((l) => !l.includes('texto sensivel')));
});

test('fechar termina o AudioStream e resolve; aoFim({ motivo: "normal" })', async () => {
  const { f, sessao, fins } = montar(); await tick();
  await sessao.fechar();
  assert.equal(f.audioFim, true);
  assert.deepEqual(fins, [{ motivo: 'normal' }]);
});
