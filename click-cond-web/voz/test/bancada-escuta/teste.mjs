// Testes locais da bancada (sem AWS): node teste.mjs  (precisa dos bundles: npm run bundle)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  comparador, comRuido, criarOuvinteDoServico, criarTranscritorSimulado, montarLinha, pcm8kParaUlaw, rodarCenario,
  sorteador, taxas, resumo, placarDoCenario, tomDaFala, lerArgs,
} from './rodar.mjs';

const require = createRequire(import.meta.url);
const extrator = require('./extrator.cjs');
const vozProd = await import('./voz-producao.mjs');
const cenarios = JSON.parse(readFileSync(new URL('./cenarios.json', import.meta.url), 'utf8')).cenarios;
const cmp = comparador(extrator);

test('cenários: ~40, ids únicos, vozes válidas, CPFs de teste com dígito verificador certo', () => {
  assert.ok(cenarios.length >= 35 && cenarios.length <= 45);
  assert.equal(new Set(cenarios.map((c) => c.id)).size, cenarios.length);
  for (const c of cenarios) {
    assert.ok(['Camila', 'Vitoria', 'Thiago'].includes(c.voz), c.id);
    assert.ok(c.falas.length >= 1 && c.falas.every((f) => f.texto && f.pausa_ms >= 600), c.id);
    assert.ok(c.esperado.nome, c.id);
    if (c.esperado.cpf) assert.ok(extrator.cpfValido(c.esperado.cpf), `${c.id} CPF inválido`);
  }
  assert.ok(cenarios.filter((c) => !c.esperado.cpf).length >= 1, 'falta cenário sem CPF (falso positivo)');
});

test('linha do facial: PCM 8 kHz → μ-law → paraPcm16k de produção dobra a taxa e preserva o sinal', () => {
  const n = 8000; // 1 s
  const pcm8 = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm8.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / 8000)), i * 2);
  const ulaw = pcm8kParaUlaw(pcm8, vozProd.amostraParaUlaw);
  assert.equal(ulaw.length, n);
  const conv = vozProd.criarConversorUlaw();
  const partes = [];
  for (let i = 0; i < n; i += 160) partes.push(conv.paraPcm16k(ulaw.subarray(i, i + 160)));
  const pcm16 = Buffer.concat(partes);
  assert.equal(pcm16.length, n * 4); // 16 kHz, 16 bits
  // SNR contra o seno ideal a 16 kHz (atraso de meia amostra da interpolação: compara as amostras ímpares = as originais)
  let sinal = 0; let erro = 0;
  for (let i = 1; i < n; i++) {
    const ideal = 8000 * Math.sin((2 * Math.PI * 300 * i) / 8000);
    const v = pcm16.readInt16LE((2 * i + 1) * 2);
    sinal += ideal * ideal; erro += (v - ideal) ** 2;
  }
  const snr = 10 * Math.log10(sinal / erro);
  assert.ok(snr > 30, `SNR ${snr.toFixed(1)} dB`);
  // a amostra par é a média das vizinhas (interpolação linear)
  const a = pcm16.readInt16LE(3 * 2); const b = pcm16.readInt16LE(4 * 2); const c = pcm16.readInt16LE(5 * 2);
  assert.ok(Math.abs(b - ((a + c) >> 1)) <= 1);
});

test('ruído leve: reprodutível pela semente e na amplitude pedida', () => {
  const zero = Buffer.alloc(16000);
  const r1 = comRuido(zero, 0.01, sorteador(7));
  const r2 = comRuido(zero, 0.01, sorteador(7));
  assert.deepEqual(r1, r2);
  let max = 0;
  for (let i = 0; i < r1.length; i += 2) max = Math.max(max, Math.abs(r1.readInt16LE(i)));
  assert.ok(max <= 328 && max > 200);
  assert.equal(comRuido(zero, 0, sorteador(1)), zero);
});

test('linha do tempo: silêncio inicial + falas + pausas + cauda', () => {
  const falas = [{ texto: 'abc', pausa_ms: 1000 }, { texto: 'de', pausa_ms: 800 }];
  const pcm = falas.map((f) => tomDaFala(f.texto));
  const linha = montarLinha(pcm, falas, 2000);
  const ms = (linha.length / 2 / 8000) * 1000;
  assert.equal(Math.round(ms), 600 + 400 + 1000 + 400 + 800 + 2000);
});

test('trecho como a produção: últimas 3 falas, uma por linha; o serviço só ouve a fala nova', async () => {
  const trechos = [];
  const c = {
    id: 'x', voz: 'Camila', tags: ['t'], esperado: { nome: 'Vinícius Rufini', cpf: '52998224725' },
    // grupos em algarismos (como o Transcribe escreve): a bancada testa o caminho, não a lógica do sobrenome
    falas: ['Bom dia.', 'Meu nome é Vinícius.', 'Rufini.', 'Meu CPF é 529.', '982.', '247.', '25.'].map((texto) => ({ texto, pausa_ms: 1500 })),
  };
  const vozEspiao = {
    ...vozProd,
    criarEscuta: (p) => vozProd.criarEscuta({ ...p, api: { ...p.api, escutaTrecho: async (id, junto, fala) => { trechos.push(junto); return p.api.escutaTrecho(id, junto, fala); } } }),
  };
  const r = await rodarCenario(c, 0, { voz: vozEspiao, extrator, cmp, opts: { simular: true, ruido: 0.01, caudaMs: 1000, velocidade: 1 } });
  assert.equal(trechos.length, 7);
  assert.equal(trechos[0], 'Bom dia.');
  assert.equal(trechos[2], 'Bom dia.\nMeu nome é Vinícius.\nRufini.');
  assert.equal(trechos[6], '982.\n247.\n25.');
  assert.deepEqual(r.finais, c.falas.map((f) => f.texto));
  assert.equal(r.nome.obtido, 'Vinícius Rufini');
  assert.equal(r.cpf.obtido, '52998224725');
  assert.ok(r.nome.ok && r.cpf.ok && r.transcricao_exata);
  assert.equal(r.ids_em_ordem, true, 'um trecho por fala, ids 1..n na ordem');
});

test('--taxa 8000 no simulado: ulawParaPcm8k de produção (sem interpolar) e o mesmo resultado', async () => {
  assert.equal(typeof vozProd.ulawParaPcm8k, 'function', 'bundle do voz sem ulawParaPcm8k');
  const c = {
    id: 'x8', voz: 'Camila', tags: ['t'], esperado: { nome: 'Sérgio Moretti', cpf: '52998224725' },
    falas: ['Sou o Sérgio Moretti.', 'Meu CPF é 529.', '982.', '247.', '25.'].map((texto) => ({ texto, pausa_ms: 1500 })),
  };
  const pcms = [];
  const vozEspiao = { ...vozProd, criarEscuta: (p) => vozProd.criarEscuta({ ...p, transcritor: { taxa: 8000, abrir: async (cb) => { const s = await criarTranscritorSimulado(c.falas.map((f) => f.texto), { taxa: 8000 }).abrir(cb); return { ...s, enviar: (pcm) => { pcms.push(pcm.length); s.enviar(pcm); } }; } } }) };
  const r = await rodarCenario(c, 0, { voz: vozEspiao, extrator, cmp, opts: { simular: true, ruido: 0, caudaMs: 1000, velocidade: 1, taxa: 8000 } });
  assert.ok(pcms.length > 10 && pcms.slice(0, -1).every((n) => n === 320), 'quadros de 20 ms a 8 kHz');
  assert.ok(r.nome.ok && r.cpf.ok && r.transcricao_exata, JSON.stringify({ nome: r.nome, cpf: r.cpf }));
  assert.equal(r.ids_em_ordem, true);
});

test('taxa da mídia diferente da do transcritor: o cenário falha em vez de medir lixo', async () => {
  const c = { id: 'xx', voz: 'Camila', tags: ['t'], esperado: { nome: 'Ana' }, falas: [{ texto: 'Ana.', pausa_ms: 800 }] };
  await assert.rejects(
    rodarCenario(c, 0, { voz: vozProd, extrator, cmp, transcritorReal: () => ({ taxa: 16000, abrir: async () => ({ enviar() {}, async fechar() {} }) }), polly: { sintetizar: async (t, voz) => ({ pcm: tomDaFala(t), voz, engine: 'neural' }) }, opts: { simular: false, ruido: 0, caudaMs: 100, velocidade: 4, taxa: 8000 } }),
    /16000 Hz e mídia em 8000/,
  );
});

test('placar com transcrição simulada errada: nome/CPF errados viram ✗ e entram nas taxas', async () => {
  const c = { id: 'y', voz: 'Thiago', tags: ['t'], esperado: { nome: 'Lucas Schmidt', cpf: '52998224725' }, falas: [{ texto: 'Meu nome é Lucas Schmidt.', pausa_ms: 1500 }, { texto: 'Cinco dois nove nove oito dois dois quatro sete dois cinco.', pausa_ms: 1500 }] };
  // o "Transcribe" ouviu "Lucas Smith" e trocou um dígito
  const ouvido = ['Meu nome é Lucas Smith.', '529 982 247 35.'];
  const vozTroca = { ...vozProd, criarEscuta: (p) => vozProd.criarEscuta({ ...p, transcritor: criarTranscritorSimulado(ouvido) }) };
  const r = await rodarCenario(c, 1, { voz: vozTroca, extrator, cmp, opts: { simular: true, ruido: 0, caudaMs: 1000, velocidade: 1 } });
  assert.equal(r.nome.obtido, 'Lucas Smith');
  assert.equal(r.nome.ok, false);
  assert.equal(r.cpf.obtido, null);
  assert.equal(r.cpf.ok, false);
  assert.equal(r.transcricao_exata, false);
  assert.match(placarDoCenario(r), /nome: {4}✗ Lucas Smith/);
  const t = taxas([r, { id: 'z', voz: 'Camila', tags: ['t'], erro: 'x' }]);
  assert.equal(t.nome.acertos, 0);
  assert.equal(t.cpf.total, 1);
  assert.equal(t.erros, 1);
  assert.match(resumo(t, { simular: true, ruido: 0 }), /CPF: +0\/1 \(0%\)/);
});

test('serviço replicado: sem estado entram todas as linhas; depois só a última', () => {
  const s = criarOuvinteDoServico(extrator);
  s.trecho('Meu nome é Ana.', 1000);
  s.trecho('Meu nome é Ana.\nSouza.', 3000);
  s.trecho('Meu nome é Ana.\nSouza.\nMeu CPF é cinco dois nove nove oito dois dois quatro sete dois cinco.', 6000);
  assert.deepEqual(s.final(), { nome: 'Ana Souza', cpf: '52998224725', empresa: null });
});

test('comparador: caixa, acento, pontuação e formato dos números não contam', () => {
  assert.ok(cmp.transcricaoOk(['Meu CPF é 529.982.247-25.'], ['meu cpf é cinco dois nove nove oito dois dois quatro sete dois cinco']));
  assert.ok(cmp.transcricaoOk(['Quinhentos e vinte e nove'], ['529']));
  assert.ok(cmp.transcricaoOk(['tres meia'], ['3 6']));
  assert.ok(!cmp.transcricaoOk(['Lucas Smith'], ['Lucas Schmidt']));
  assert.ok(cmp.nomeOk('VINICIUS rufini', 'Vinícius Rufini'));
  assert.ok(cmp.nomeOk(null, null));
  assert.ok(!cmp.nomeOk(null, 'Ana'));
});

test('argumentos', () => {
  assert.equal(lerArgs(['--ruido']).ruido, 0.01);
  assert.equal(lerArgs(['--ruido', '0.03', '--simular']).ruido, 0.03);
  assert.deepEqual(lerArgs(['--so', '03,12']).so, ['03', '12']);
  assert.throws(() => lerArgs(['--voz', 'Ricardo']));
  assert.throws(() => lerArgs(['--xyz']));
  assert.equal(lerArgs([]).taxa, 16000);
  assert.equal(lerArgs([]).vocabulario, null);
  assert.equal(lerArgs(['--taxa', '8000']).taxa, 8000);
  assert.equal(lerArgs(['--vocabulario', 'prestare-escuta-ptbr']).vocabulario, 'prestare-escuta-ptbr');
  assert.throws(() => lerArgs(['--taxa', '44100']), /--taxa/);
  assert.throws(() => lerArgs(['--vocabulario', 'com espaço']), /--vocabulario/);
});

// só dentro do repositório (precisa de voz/src e do esbuild)
const noRepo = existsSync(new URL('../../src/escuta/transcribe.js', import.meta.url));
for (const [taxa, vocabulario] of [[16000, null], [8000, 'prestare-escuta-ptbr']]) test(`modo real com Transcribe falso (${taxa} Hz, vocabulário ${vocabulario ?? 'nenhum'}): transcribe.js de produção, ritmo da linha e blocos de 100 ms sem descarte`, { skip: !noRepo && 'fora do repositório' }, async () => {
  // transcribe.js de produção com o @aws-sdk trocado por um stub (sem rede, sem credencial)
  const { build } = await import('esbuild');
  const { mkdtempSync, writeFileSync: gravar } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const dir = mkdtempSync(join(tmpdir(), 'bancada-escuta-teste-'));
  const stub = join(dir, 'sdk-stub.mjs');
  gravar(stub, 'export class TranscribeStreamingClient { constructor(c) { this.config = c; } }\nexport class StartStreamTranscriptionCommand { constructor(input) { this.input = input; } }\n');
  await build({
    entryPoints: [new URL('../../src/escuta/transcribe.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'transcribe.mjs'), logLevel: 'silent',
    plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /^@aws-sdk\/client-transcribe-streaming$/ }, () => ({ path: stub })); } }],
  });
  const { criarTranscritor } = await import(pathToFileURL(join(dir, 'transcribe.mjs')).href);

  const textos = ['Meu nome é Ana Souza.', 'Meu CPF é 529.982.247-25.'];
  const blocos = [];
  let entrada = null;
  const cliente = {
    async send(cmd) {
      entrada = cmd.input;
      const fila = [...textos];
      async function* resultados() {
        let falando = false; let quieto = 0;
        const final = (t) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial: false, Alternatives: [{ Transcript: t }] }] } } });
        for await (const ev of cmd.input.AudioStream) {
          const b = ev.AudioEvent.AudioChunk;
          blocos.push(b.length);
          let s = 0; for (let i = 0; i + 1 < b.length; i += 2) s += b.readInt16LE(i) ** 2;
          if (Math.sqrt(s / (b.length / 2)) > 1000) { falando = true; quieto = 0; } else if (falando && (quieto += 100) >= 500) { falando = false; yield final(fila.shift()); }
        }
        if (falando && fila.length) yield final(fila.shift());
      }
      return { TranscriptResultStream: resultados() };
    },
  };
  const c = { id: 'real', voz: 'Thiago', tags: ['t'], esperado: { nome: 'Ana Souza', cpf: '52998224725' }, falas: textos.map((texto) => ({ texto, pausa_ms: 900 })) };
  const polly = { sintetizar: async (t, voz) => ({ pcm: tomDaFala(t), voz, engine: 'neural' }) };
  const inicio = performance.now();
  const r = await rodarCenario(c, 2, { voz: vozProd, extrator, cmp, polly, transcritorReal: (log) => criarTranscritor({ cliente, log, taxa, ...(vocabulario ? { vocabulario } : {}) }), opts: { simular: false, ruido: 0.01, caudaMs: 800, velocidade: 4, taxa, vocabulario } });
  const decorrido = performance.now() - inicio;
  assert.equal(entrada.LanguageCode, 'pt-BR');
  assert.equal(entrada.MediaEncoding, 'pcm');
  assert.equal(entrada.MediaSampleRateHertz, taxa);
  assert.equal(entrada.VocabularyName, vocabulario ?? undefined);
  assert.ok(blocos.length > 10 && blocos.slice(0, -1).every((n) => n === taxa / 5), 'blocos de 100 ms');
  assert.deepEqual(r.avisos, [], 'nenhum bloco descartado');
  assert.ok(decorrido >= (r.audio_s * 1000) / 4, `ritmo: ${decorrido.toFixed(0)} ms para ${r.audio_s} s a 4x`);
  assert.deepEqual(r.finais, textos);
  assert.ok(r.nome.ok && r.cpf.ok, JSON.stringify({ nome: r.nome, cpf: r.cpf }));
  assert.equal(r.engine, 'neural');
});
