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
    async send(cmd, opts) {
      f.input = cmd.input; f.sinal = opts?.abortSignal;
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
const evSemFlag = { TranscriptEvent: { Transcript: { Results: [{ Alternatives: [{ Transcript: 'x' }] }] } } };
const evFinal = (t) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: t }] }] } } });
const evParcial = (t) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial: true, Alternatives: [{ Transcript: t }] }] } } });
function montar(extra = {}, fabrica = clienteFalso) {
  const f = fabrica();
  const logs = [];
  const tr = criarTranscritor({ cliente: f.cliente, log: { warn: (m) => logs.push(m) }, comando: (input) => ({ input }), ...extra });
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

test('stream termina sozinho com a escuta aberta: aoFim com erro (fim pelo servidor)', async () => {
  const { f, fins } = montar(); await tick();
  f.terminar(); await tick(); await tick();
  assert.equal(fins.length, 1);
  assert.equal(fins[0].motivo, 'erro');
  assert.equal(fins[0].erro.message, 'fim pelo servidor');
});

test('resultado sem IsPartial explícito false não é final', async () => {
  const { f, finais } = montar(); await tick();
  f.empurrar(evSemFlag); await tick();
  assert.deepEqual(finais, []);
});

test('aoFinal que lança não derruba a leitura', async () => {
  const f = clienteFalso();
  const logs = []; const finais = [];
  const tr = criarTranscritor({ cliente: f.cliente, log: { warn: (m) => logs.push(m) }, comando: (input) => ({ input }) });
  tr.abrir({ aoFinal: (t) => { finais.push(t); if (t === 'um') throw new Error('x'); }, aoFim: () => {} });
  await tick();
  f.empurrar(evFinal('um')); f.empurrar(evFinal('dois')); await tick();
  assert.deepEqual(finais, ['um', 'dois']);
});

/** O teto do fechar usa timer unref (em produção o serviço segura o processo); no teste isolado, segura aqui. */
async function vivo(fn) { const h = setInterval(() => {}, 1000); try { return await fn(); } finally { clearInterval(h); } }

test('fechar com stream que não termina: após o teto aborta o send e resolve', async () => {
  const f = clienteFalso();
  f.cliente.send = async (cmd, opts) => {
    f.sinal = opts?.abortSignal;
    (async () => { for await (const _ of cmd.input.AudioStream); })();
    return { TranscriptResultStream: (async function* () { await new Promise(() => {}); })() };
  };
  const fins = [];
  const tr = criarTranscritor({ cliente: f.cliente, log: { warn() {} }, comando: (input) => ({ input }), esperaFecharMs: 20 });
  const s = tr.abrir({ aoFinal() {}, aoFim: (x) => fins.push(x) });
  await tick();
  await vivo(() => s.fechar());
  assert.equal(f.sinal.aborted, true);
  assert.deepEqual(fins, [{ motivo: 'normal' }]);
});

test('conta blocos descartados e loga só o número, uma vez', async () => {
  const { sessao, logs } = montar();
  for (let i = 0; i < FILA_MAX_BLOCOS + 5; i++) sessao.enviar(Buffer.alloc(BLOCO_BYTES));
  await vivo(() => sessao.fechar());
  const l = logs.filter((m) => m.includes('descartado'));
  assert.equal(l.length, 1);
  assert.match(l[0], /5 bloco/);
});

test('taxa 8000: abre com MediaSampleRateHertz 8000 e blocos de 1600 B (100 ms a 8 kHz)', async () => {
  const { f, sessao } = montar({ taxa: 8000 });
  for (let i = 0; i < 10; i++) sessao.enviar(Buffer.alloc(320)); // 20 ms a 8 kHz cada
  await tick(); await tick();
  assert.equal(f.input.MediaSampleRateHertz, 8000);
  assert.equal(f.blocos.length, 2);
  assert.ok(f.blocos.every((b) => b.length === 1600));
});

test('taxa fora de 8000/16000 é recusada na criação', () => {
  assert.throws(() => criarTranscritor({ cliente: {}, taxa: 44100 }), /taxa/);
});

test('vocabulário: VocabularyName só quando definido', async () => {
  const com = montar({ vocabulario: 'prestare-escuta-ptbr' }); await tick();
  assert.equal(com.f.input.VocabularyName, 'prestare-escuta-ptbr');
  const sem = montar(); await tick();
  assert.equal('VocabularyName' in sem.f.input, false);
});
