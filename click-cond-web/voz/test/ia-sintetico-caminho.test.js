// Caminho do facial do visitante sintético (deploy/sintetico/caminho-facial.js): a mídia REAL de
// produção (abrirMidiaExterna: μ-law + meio-duplex) com dgram e relógio falsos e um facial simulado.
// Mede quanto do começo da fala do visitante vira zero no meio-duplex (análise 10/12: "nícius" por
// Vinícius) — sem rede, sem Bedrock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PADROES_CAMINHO, abrirMidiaPeloFacial, aparar, casaQuando, criarFacialSimulado, lerFaixaReacao,
  normalizarCaminho, resolverCaminho, resumoMs, percentil, pareceEco,
} from '../deploy/sintetico/caminho-facial.js';
import { lerConfig } from '../src/config.js';

const SILENCIOSO = { info() {}, warn() {}, error() {} };

/** Tom PCM 16 kHz LE. */
function tom(ms, amp = 8000, freq = 440) {
  const n = ms * 16;
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) b.writeInt16LE(Math.round(amp * Math.sin((2 * Math.PI * freq * i) / 16000)), i * 2);
  return b;
}

function rms(pcm) {
  let s = 0;
  const n = pcm.length / 2;
  for (let i = 0; i < n; i += 1) s += pcm.readInt16LE(i * 2) ** 2;
  return Math.sqrt(s / n);
}

/**
 * A IA fala 1,5 s (+ tsil de silêncio); o visitante começa R ms depois do FIM AUDÍVEL no facial (com a
 * fila da mídia vazia) e fala 800 ms. `iaDeNovo` = a IA volta a falar N ms depois de o visitante começar.
 */
// resgate: o resgate da fala na cauda (12/12). Os testes do mecanismo do meio-duplex rodam sem ele (padrão false aqui).
async function simular({ W, R, tsil = 0, dDesce = 150, dSobe = 50, ecoDb = null, ecoCaudaMs = 120, iaDeNovo = null, falaMs = 800, freq = 300, resgate = false }) {
  let agora = 1_000_000;
  const relogio = () => agora;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const facial = criarFacialSimulado({ relogio, sorteio: () => 0.5, atrasoDescidaMs: dDesce, jitterMs: 0, atrasoSubidaMs: dSobe, ecoDb, ecoCaudaMs });
  const midia = await abrirMidiaPeloFacial({ facial, silencioAposFalaMs: W, resgateEco: resgate, relogio, agendar, log: SILENCIOSO });
  const motor = [];
  midia.aoAudio((pcm) => motor.push({ pcm, etiqueta: facial.etiquetaAtual() }));
  midia.tocar(Buffer.concat([tom(1500), Buffer.alloc(tsil * 32)]));
  const voz = tom(falaMs, 6000, freq);
  let inicio = null;
  let pos = 0;
  let fimAudivelNoInicio = null;
  for (let t = 0; t < 6000; t += 20) {
    agora += 20;
    for (const fn of pendentes.splice(0)) fn();
    const fa = facial.fimAudivel();
    if (inicio == null && fa != null && agora >= fa + R && midia.filaMs() <= 0) {
      inicio = agora;
      fimAudivelNoInicio = fa;
    }
    if (iaDeNovo != null && inicio != null && agora === inicio + iaDeNovo) midia.tocar(tom(200));
    const q = Buffer.alloc(640);
    let ehVoz = false;
    if (inicio != null && pos < voz.length) {
      voz.copy(q, 0, pos, pos + 640);
      pos += 640;
      ehVoz = true;
    }
    facial.enviarQuadroDoMic(q, { fala: inicio != null ? 1 : null, voz: ehVoz });
  }
  await midia.fechar();
  return {
    ...(midia.corteDaFala(1) ?? { corte_inicio_ms: null, cortado_ms: null }),
    reacao: facial.primeiraVoz(1) - fimAudivelNoInicio,
    tsil: facial.tsil(),
    fimAudivel: facial.fimAudivel(),
    fimTocado: facial.fimTocado(),
    eco: midia.estatisticasEco(),
    ecoNoMotor: midia.ecoNoMotor(),
    interrupcoes: midia.interrupcoes(),
    motor,
  };
}

test('caminho do facial: janela 700 e reação 150–250 ms cortam o começo da fala; reação de 1000 ms não', async () => {
  const r150 = await simular({ W: 700, R: 150 });
  // modelo: corte ≈ W + Tsil − descida − R − subida = 700 − 150 − 150 − 50 = 350 (± 1–2 quadros)
  assert.ok(r150.corte_inicio_ms >= 300 && r150.corte_inicio_ms <= 360, `corte ${r150.corte_inicio_ms}`);
  assert.equal(r150.reacao, 150, 'a reação conta do fim audível até o 1º quadro de voz');
  const r250 = await simular({ W: 700, R: 250 });
  assert.ok(r250.corte_inicio_ms > 0 && r250.corte_inicio_ms < r150.corte_inicio_ms, `corte ${r250.corte_inicio_ms}`);
  // a telemetria do meio-duplex da mídia real vê o mesmo corte
  assert.equal(r150.eco.cortes, 1);
  assert.equal(r150.eco.cortado_ms, r150.corte_inicio_ms);
  assert.equal(r150.eco.cauda_ms, 700);
  const r1000 = await simular({ W: 700, R: 1000 });
  assert.equal(r1000.corte_inicio_ms, 0);
  assert.equal(r1000.cortado_ms, 0);
  assert.equal(r1000.eco.cortes, 0);
});

test('caminho do facial: com janela 300 o corte cai (A/B do --eco-ms); o Tsil não soma mais (22/12)', async () => {
  const w700 = await simular({ W: 700, R: 150 });
  const w300 = await simular({ W: 300, R: 150 });
  assert.ok(w300.corte_inicio_ms < w700.corte_inicio_ms, `${w300.corte_inicio_ms} < ${w700.corte_inicio_ms}`);
  assert.equal(w300.corte_inicio_ms, 0);
  const comTsil = await simular({ W: 300, R: 150, tsil: 200 });
  assert.equal(comTsil.corte_inicio_ms, 0, 'silêncio no fim do áudio da IA não alonga a janela');
});

test('fim audível ignora o silêncio do fim do áudio da IA; Tsil medido por rajada', async () => {
  const r = await simular({ W: 700, R: 1000, tsil: 200 });
  assert.deepEqual(r.tsil, [200]);
  assert.equal(r.fimTocado - r.fimAudivel, 200);
  assert.deepEqual(resumoMs([200, 0, 400]), { n: 3, p50: 200, max: 400 });
  assert.deepEqual(resumoMs([]), { n: 0, p50: null, max: null });
  assert.equal(percentil([1, 2, 3, 4, 100], 95), 100);
});

test('eco do facial: sem janela chega ao motor; com a janela de produção não chega (por que o meio-duplex existe)', async () => {
  const sem = await simular({ W: 0, R: 3000, ecoDb: -12 });
  assert.ok(sem.ecoNoMotor.passou_ms >= 1000, `eco que passou ${sem.ecoNoMotor.passou_ms}`);
  const com = await simular({ W: 700, R: 3000, ecoDb: -12 });
  assert.equal(com.ecoNoMotor.passou_ms, 0);
  assert.ok(com.ecoNoMotor.zerado_ms > 1000);
  // janela menor que descida + subida + cauda: um pedaço do eco escapa
  const curta = await simular({ W: 250, R: 3000, ecoDb: -12, ecoCaudaMs: 120 });
  assert.ok(curta.ecoNoMotor.passou_ms > 0 && curta.ecoNoMotor.passou_ms < sem.ecoNoMotor.passou_ms);
});

test('μ-law no caminho funciona como passa-baixa: 1 kHz passa, 6 kHz chega muito atenuado', async () => {
  const energiaDe = async (freq) => {
    const r = await simular({ W: 0, R: 300, freq, falaMs: 400 });
    const vozes = r.motor.filter((m) => m.etiqueta?.voz).slice(2, -2);
    return vozes.reduce((s, m) => s + rms(m.pcm), 0) / vozes.length;
  };
  const mil = await energiaDe(1000);
  const seis = await energiaDe(6000);
  assert.ok(mil > 3000, `1 kHz: ${mil}`);
  assert.ok(seis < mil * 0.25, `6 kHz: ${seis} (1 kHz: ${mil})`);
});

test('paridade: a janela padrão do simulador é a da produção (VOZ_IA_ECO_MS padrão em src/config.js)', () => {
  const cfg = lerConfig({ VOZ_INTERNAL_TOKEN: 'x', VOZ_TOKEN_SECRET: 'x', VOZ_ARI_SENHA: 'x' });
  assert.equal(PADROES_CAMINHO.meio_duplex_ms, cfg.ia.ecoMs);
  assert.equal(normalizarCaminho({ tipo: 'facial' }).meio_duplex_ms, cfg.ia.ecoMs);
  // 12/12: o resgate da fala na cauda e a guarda também são os da produção
  assert.equal(PADROES_CAMINHO.eco_resgate, cfg.ia.ecoResgate);
  assert.equal(PADROES_CAMINHO.eco_guarda_ms, cfg.ia.ecoGuardaMs);
  assert.equal(normalizarCaminho({ tipo: 'facial', eco_resgate: false }).eco_resgate, 'desligado');
  assert.equal(normalizarCaminho({ tipo: 'facial', eco_resgate: 'ligado' }).eco_resgate, 'ligado');
  assert.throws(() => normalizarCaminho({ tipo: 'facial', eco_resgate: 'sim' }), /eco_resgate/);
});

test('a etiqueta acompanha cada quadro: corte_inicio_ms conta só a voz apagada no começo', async () => {
  // a IA volta a falar 800 ms depois de o visitante começar (fala de 2,5 s): o meio também é zerado
  const r = await simular({ W: 700, R: 150, iaDeNovo: 800, falaMs: 2500 });
  assert.ok(r.corte_inicio_ms > 0);
  assert.ok(r.cortado_ms > r.corte_inicio_ms, `${r.cortado_ms} > ${r.corte_inicio_ms}`);
  // quadros sem fala (antes de o visitante começar) não entram na conta
  assert.ok(r.motor.some((m) => m.etiqueta && m.etiqueta.fala == null));
  const vozes = r.motor.filter((m) => m.etiqueta?.voz);
  assert.equal(vozes.length, 125, '2,5 s de voz = 125 quadros, todos etiquetados');
  assert.ok(vozes.slice(-5).every((m) => m.pcm.some((b) => b !== 0)), 'o fim da fala passa');
  assert.equal(vozes.filter((m) => m.pcm.every((b) => b === 0)).length * 20, r.cortado_ms);
});

test('limpar da mídia conta como interrupção da IA (barge-in)', async () => {
  const facial = criarFacialSimulado({ relogio: () => 0, ecoDb: null });
  const midia = await abrirMidiaPeloFacial({ facial, silencioAposFalaMs: 700, relogio: () => 0, agendar: () => {}, log: SILENCIOSO });
  midia.limpar();
  midia.limpar();
  assert.equal(midia.interrupcoes(), 2);
  await midia.fechar();
});

test('normalizarCaminho / resolverCaminho / casaQuando / lerFaixaReacao / aparar', () => {
  assert.deepEqual(normalizarCaminho({ tipo: 'facial' }), { ...PADROES_CAMINHO, reacao_ms: [150, 400] });
  assert.equal(normalizarCaminho({ tipo: 'facial', eco_db: null }).eco_db, null);
  assert.throws(() => normalizarCaminho({ tipo: 'virtual' }), /caminho\.tipo/);
  assert.throws(() => normalizarCaminho({ tipo: 'facial', reacao_ms: [400, 150] }), /reacao_ms/);
  assert.throws(() => normalizarCaminho({ tipo: 'facial', reacao_quando: 'as vezes' }), /reacao_quando/);
  assert.throws(() => normalizarCaminho({ tipo: 'facial', meio_duplex_ms: -1 }), /meio_duplex_ms/);
  assert.throws(() => normalizarCaminho({ tipo: 'facial', eco_db: 6 }), /eco_db/);
  // linha de comando sobrepõe; sem tipo só vale para quem já tem caminho
  assert.equal(resolverCaminho(undefined, { meio_duplex_ms: 300 }), null);
  assert.equal(resolverCaminho({ tipo: 'facial' }, { meio_duplex_ms: 300 }).meio_duplex_ms, 300);
  assert.equal(resolverCaminho(undefined, { tipo: 'facial' }).meio_duplex_ms, 700);
  assert.equal(resolverCaminho({ tipo: 'facial', meio_duplex_ms: 250 }, { tipo: 'virtual' }), null);
  assert.equal(resolverCaminho({ tipo: 'facial', meio_duplex_ms: 250 }, { meio_duplex_ms: undefined }).meio_duplex_ms, 250);
  // reação rápida só na última frase
  assert.equal(casaQuando('Bloco A, certo? Qual o seu nome completo?', 'nome'), true);
  assert.equal(casaQuando('Qual o seu nome? Para qual unidade?', 'nome'), false);
  assert.equal(casaQuando('E o sobrenome?', 'nome'), true);
  assert.equal(casaQuando('Pode soletrar, por favor?', 'nome'), true);
  assert.equal(casaQuando('Para qual unidade?', 'pergunta'), true);
  assert.equal(casaQuando('Aguarde.', 'pergunta'), false);
  assert.equal(casaQuando('Aguarde.', 'sempre'), true);
  assert.equal(casaQuando('Qual o seu nome?', 'nunca'), false);
  assert.deepEqual(lerFaixaReacao('150-400'), [150, 400]);
  assert.deepEqual(lerFaixaReacao('1000'), [1000, 1000]);
  assert.deepEqual(lerFaixaReacao([200, 300]), [200, 300]);
  assert.equal(lerFaixaReacao('400-150'), null);
  assert.equal(lerFaixaReacao('abc'), null);
  // aparar: tira o silêncio do começo, deixa 10 ms de margem
  const pcm = Buffer.concat([Buffer.alloc(100 * 32), tom(50)]);
  assert.equal(aparar(pcm).length, (10 + 50) * 32);
  assert.equal(aparar(Buffer.alloc(640)).length, 640, 'só silêncio fica como está');
});

test('revisão 10/12: energiaNaFilaMs ignora o silêncio do fim da fila (Tsil) e zera quando o último quadro com energia sai', async () => {
  let agora = 1_000_000;
  const relogio = () => agora;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const facial = criarFacialSimulado({ relogio, jitterMs: 0, ecoDb: null });
  const midia = await abrirMidiaPeloFacial({ facial, silencioAposFalaMs: 700, relogio, agendar, log: SILENCIOSO });
  midia.tocar(Buffer.concat([tom(200), Buffer.alloc(500 * 32)])); // 200 ms de voz + 500 ms de silêncio
  assert.equal(midia.energiaNaFilaMs(), 200);
  assert.equal(midia.filaMs(), 700);
  for (let i = 0; i < 10; i += 1) { agora += 20; for (const fn of pendentes.splice(0)) fn(); }
  assert.equal(midia.energiaNaFilaMs(), 0, 'a voz já saiu');
  assert.equal(midia.filaMs(), 500, 'o silêncio ainda está na fila');
  assert.equal(facial.fimAudivel(), agora + 150 + 20, 'fim audível = fim do último quadro com energia + descida');
  midia.tocar(tom(100));
  assert.equal(midia.energiaNaFilaMs(), 600, 'voz nova atrás do silêncio');
  midia.limpar();
  assert.equal(midia.energiaNaFilaMs(), 0);
  await midia.fechar();
});

test('revisão 10/12: eco no motor observável (ms e RMS máximo); janela 250 com eco pessimista deixa passar, 700 não', async () => {
  const curta = await simular({ W: 250, R: 3000, ecoDb: -12, ecoCaudaMs: 300, dDesce: 200 });
  assert.ok(curta.ecoNoMotor.passou_ms >= 200, `passou ${curta.ecoNoMotor.passou_ms}`);
  assert.ok(curta.ecoNoMotor.max_rms >= 100);
  const producao = await simular({ W: 700, R: 3000, ecoDb: -12, ecoCaudaMs: 300, dDesce: 200 });
  assert.equal(producao.ecoNoMotor.passou_ms, 0);
  assert.equal(producao.ecoNoMotor.max_rms, 0);
  // a ponta fraca da cauda (abaixo de ~-50 dBFS) não conta como eco
  const fraco = await simular({ W: 0, R: 3000, ecoDb: -60 });
  assert.equal(fraco.ecoNoMotor.passou_ms, 0);
});

test('pareceEco: a transcrição do visitante repete a fala da IA', () => {
  assert.equal(pareceEco('agora', 'Agora são vinte horas.', ''), false, 'uma palavra só não basta');
  assert.equal(pareceEco('agora são', 'Agora são vinte horas.', ''), true, 'o sintoma de 28/11');
  assert.equal(pareceEco('para qual unidade', 'Boa noite. Para qual unidade?', ''), true);
  assert.equal(pareceEco('bloco cento seis', 'É para o bloco A cento e seis, certo?', 'Bloco A, cento e seis.'), false, 'o visitante disse isso');
  assert.equal(pareceEco('vanessa vilaça bertolini', 'Qual o seu nome completo?', 'Vanessa Vilaça Bertolini.'), false);
});

// 12/12 (rumo à nota 9): com o resgate da fala na cauda (padrão da produção), a resposta que começa depois da
// guarda (400 ms do último quadro da IA) chega inteira. Revisão: a que começa antes da guarda não é resgatada —
// sem medir o atraso real do eco, energia contínua desde antes da guarda pode ser o eco emendado.
test('resgate: reação de 300 ms (começo a ~500 ms) chega inteira; 150 ms (começo a ~350 ms) também, sem eco; o eco não vaza', async () => {
  const sem300 = await simular({ W: 700, R: 300 });
  const r300 = await simular({ W: 700, R: 300, resgate: true });
  assert.ok(sem300.corte_inicio_ms >= 160, `sem resgate ${sem300.corte_inicio_ms}`);
  assert.equal(r300.corte_inicio_ms, 0);
  assert.equal(r300.eco.resgates, 1);
  const r150 = await simular({ W: 700, R: 150, resgate: true });
  const sem150 = await simular({ W: 700, R: 150 });
  assert.ok(sem150.corte_inicio_ms >= 300);
  assert.equal(r150.corte_inicio_ms, 0, '22/12: sem eco na cauda, a guarda cai para 200 ms');
  assert.equal(r150.eco.resgates, 1);
  // eco pessimista (-20 dB, cauda 120 ms): sem o visitante falar, nada do eco chega ao motor pelo resgate;
  // com o visitante respondendo a 300 ms, também não
  for (const R of [5000, 300]) {
    const comEco = await simular({ W: 700, R, ecoDb: -20, resgate: true });
    assert.equal(comEco.ecoNoMotor.resgatado_ms, 0, JSON.stringify(comEco.ecoNoMotor));
    assert.ok(comEco.eco.eco_fim_max_ms < 400, `eco até ${comEco.eco.eco_fim_max_ms} ms`);
  }
});
