import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ulawParaAmostra, amostraParaUlaw, criarConversorUlaw } from '../src/ia/g711.js';
import { abrirMidiaExterna } from '../src/ia/midia-externa.js';
import { montarRtp, lerRtp } from '../src/ia/rtp.js';

test('μ-law: silêncio é 0xFF e ida e volta fica perto do original (erro de quantização do G.711)', () => {
  assert.equal(amostraParaUlaw(0), 0xff);
  assert.equal(ulawParaAmostra(0xff), 0);
  for (const v of [1, -1, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]) {
    const volta = ulawParaAmostra(amostraParaUlaw(v));
    assert.ok(Math.abs(volta - v) <= Math.max(4, Math.abs(v) * 0.07), `${v} → ${volta}`);
    if (Math.abs(v) >= 100) assert.equal(Math.sign(volta), Math.sign(v));
  }
  assert.ok(ulawParaAmostra(amostraParaUlaw(40000)) <= 32767, 'satura sem estourar');
});

test('conversor: 160 B μ-law (20 ms a 8 kHz) viram 640 B PCM 16 kHz e voltam a 160 B', () => {
  const c = criarConversorUlaw();
  const ulaw = Buffer.alloc(160, amostraParaUlaw(1000));
  const pcm = c.paraPcm16k(ulaw);
  assert.equal(pcm.length, 640);
  assert.ok(Math.abs(pcm.readInt16LE(638) - 1000) < 80);
  const volta = c.paraUlaw(pcm);
  assert.equal(volta.length, 160);
  assert.ok(Math.abs(ulawParaAmostra(volta[100]) - 1000) < 80);
});

function dgramFalso() {
  const sockets = [];
  return {
    sockets,
    createSocket() {
      const ouvintes = {};
      const s = {
        enviados: [],
        on(ev, fn) { ouvintes[ev] = fn; return s; },
        bind(_p, _h, cb) { cb?.(); },
        address: () => ({ address: '127.0.0.1', port: 40001 }),
        send(buf, porta, host) { s.enviados.push({ buf: Buffer.from(buf), porta, host }); },
        close(cb) { cb?.(); },
        receber(buf, rinfo = { address: '127.0.0.1', port: 18002 }) { ouvintes.message(buf, rinfo); },
      };
      sockets.push(s);
      return s;
    },
  };
}

test('midia em ulaw: entrega PCM 16 kHz ao motor e manda PCMU (payload 0, 160 B, ts +160) ao Asterisk', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 1_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = () => { relogio.agora += 20; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw' });
  assert.equal(midia.formato, 'ulaw');
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  socket.receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga: Buffer.alloc(160, 0xff) }));
  assert.equal(recebidos[0].length, 640, '20 ms a 16 kHz para o motor');

  midia.tocar(Buffer.alloc(1280)); // 40 ms de PCM 16 kHz
  passo();
  passo();
  assert.equal(socket.enviados.length, 2);
  const [a, b] = socket.enviados.map((e) => lerRtp(e.buf));
  assert.equal(a.pt, 0);
  assert.equal(a.carga.length, 160);
  assert.equal(b.ts - a.ts, 160);
  assert.equal(socket.enviados[0].porta, 18002);
  await midia.fechar();
});

test('meio-duplex: enquanto a IA fala e 700 ms depois, o motor recebe silêncio no lugar do microfone', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 2_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700 });
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  let seq = 1;
  const chega = () => socket.receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga: voz }));

  chega();
  assert.ok(recebidos.at(-1).some((b) => b !== 0), 'antes da IA falar, passa o áudio do facial');
  midia.tocar(Buffer.alloc(640, 1));
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'com a IA na fila, só silêncio');
  passo(); // envia o quadro
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'logo depois de falar, ainda silêncio (eco)');
  passo(690);
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'aos 690 ms ainda silêncio');
  passo(20);
  chega();
  assert.ok(recebidos.at(-1).some((b) => b !== 0), 'passados 700 ms, o microfone volta');
  assert.equal(recebidos.at(-1).length, 640);
  await midia.fechar();
});

test('telemetria do meio-duplex: fala que atravessa o fim da cauda conta como corte; eco curto não (análise 10/12)', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 3_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700 });
  const socket = dgram.sockets[0];
  midia.aoAudio(() => {});
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  const quieto = Buffer.alloc(160, amostraParaUlaw(0));
  let seq = 1;
  const chega = (carga) => socket.receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga }));

  chega(quieto); // o endereço do facial vem do 1º pacote
  // 1ª fala da IA; eco de 100 ms logo depois e silêncio até o microfone voltar: nenhum corte.
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { chega(t < 100 ? voz : quieto); passo(20); }
  chega(quieto);
  assert.deepEqual({ ...midia.estatisticasEco(), energia_cauda_ms: undefined }, { caudas: 1, cortes: 0, cortado_ms: 0, max_corte_ms: 0, energia_cauda_ms: undefined, cauda_ms: 700, esperas: 0, resgates: 0, resgatado_ms: 0, resgate_inicio_min_ms: null, eco_fim_max_ms: 100, eco_alem_guarda: 0, caudas_invalidas: 0, guarda_ms: 400, resgate: 'medir' });

  // 2ª fala da IA; o visitante começa a responder 300 ms depois do envio e segue falando.
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { chega(t < 300 ? quieto : voz); passo(20); }
  chega(voz); // o microfone volta no meio da fala
  const e = midia.estatisticasEco();
  assert.equal(e.caudas, 2);
  assert.equal(e.cortes, 1);
  assert.ok(e.cortado_ms >= 380 && e.cortado_ms <= 420, `cortado_ms ${e.cortado_ms}`);
  assert.equal(e.max_corte_ms, e.cortado_ms);
  await midia.fechar();
});

// Resgate da fala na cauda (12/12, rumo à nota 9): 22 de 75 caudas reais cortaram o começo da resposta
// (média 245 ms, máx. 600). A cauda segue zerada em tempo real (contra o eco), mas o áudio dela fica
// guardado: quando o microfone volta, a fala que começou depois da guarda (400 ms, onde o eco já acabou)
// vai ao motor antes do quadro ao vivo. Eco curto, fala curta demais e a IA voltando a falar não resgatam.
async function cenarioCauda({ guardaMs, resgate = true, amplitude = 8000 } = {}) {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 4_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({
    dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700,
    ...(guardaMs != null ? { guardaEcoMs: guardaMs } : {}), resgateEco: resgate,
  });
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const voz = Buffer.alloc(160, amostraParaUlaw(amplitude));
  const quieto = Buffer.alloc(160, amostraParaUlaw(0));
  let seq = 1;
  const chega = (carga) => socket.receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga }));
  chega(quieto);
  // voz de verdade (8000 de amplitude); o resíduo da interpolação 8→16 kHz no quadro seguinte não conta
  const comVoz = (b) => { let n = 0; for (let i = 0; i + 1 < b.length; i += 2) if (Math.abs(b.readInt16LE(i)) > 2000) n += 1; return n > 100; };
  /** A IA fala um quadro; durante a cauda de 700 ms chega `sinal(t)`; depois um quadro ao vivo. */
  const rodada = (sinal, depois) => {
    midia.tocar(Buffer.alloc(640, 1));
    passo();
    const antes = recebidos.length;
    for (let t = 0; t < 700; t += 20) { chega(sinal(t) ? voz : quieto); passo(20); }
    assert.ok(recebidos.slice(antes).every((b) => !comVoz(b)), 'a cauda segue zerada em tempo real');
    const meio = recebidos.length;
    chega(depois ? voz : quieto);
    return recebidos.slice(meio);
  };
  return { midia, rodada, comVoz };
}

test('resgate: resposta que começa a 450 ms e atravessa o fim da cauda chega inteira ao motor (antes do quadro ao vivo)', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  const depois = rodada((t) => t >= 450, true);
  const comFala = depois.filter(comVoz);
  // 450..680 = 12 quadros resgatados + o quadro ao vivo
  assert.equal(comFala.length, 13, `quadros com fala: ${comFala.length}`);
  assert.ok(comVoz(depois.at(-1)), 'o quadro ao vivo vem por último');
  const e = midia.estatisticasEco();
  assert.equal(e.resgates, 1);
  assert.equal(e.resgatado_ms, 260, '12 quadros de fala + 1 de silêncio antes (o começo da palavra)');
  assert.equal(e.resgate_inicio_min_ms, 460);
  assert.equal(e.cortes, 1, 'a telemetria do corte segue igual');
  await midia.fechar();
});

test('resgate: "sim" curto (200 ms) dito inteiro dentro da cauda, depois da guarda, é resgatado', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  const depois = rodada((t) => t >= 420 && t < 620, false);
  assert.equal(depois.filter(comVoz).length, 10);
  assert.equal(midia.estatisticasEco().resgates, 1);
  await midia.fechar();
});

test('resgate: o eco (até 320 ms) não vai ao motor; fala que emenda no eco só a partir da guarda', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  // só eco: nada
  assert.equal(rodada((t) => t >= 180 && t < 320, false).filter(comVoz).length, 0);
  // revisão: energia contínua desde antes da guarda é o eco emendado — não é resgatada (só o ao vivo passa),
  // nem quando atravessa a guarda e o fim da cauda (o "...ou mais?" que voltava como "Mais.")
  assert.equal(rodada((t) => t >= 180, true).filter(comVoz).length, 1);
  assert.equal(rodada((t) => t < 600, false).filter(comVoz).length, 0, 'eco longo até 600 ms');
  const e = midia.estatisticasEco();
  assert.equal(e.resgates, 0);
  assert.ok(e.eco_fim_max_ms >= 600, 'a energia que começou antes da guarda é medida até o fim (calibra a guarda)');
  await midia.fechar();
});

test('resgate: estalo curto (100 ms) depois da guarda não é fala; a IA voltando a falar descarta a cauda', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  assert.equal(rodada((t) => t >= 500 && t < 600, false).filter(comVoz).length, 0, 'estalo de 100 ms');
  assert.equal(midia.estatisticasEco().resgates, 0);
  await midia.fechar();
});

test('resgate desligado (VOZ_IA_ECO_RESGATE=desligado): comportamento antigo, só o quadro ao vivo', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda({ resgate: false });
  assert.equal(rodada((t) => t >= 450, true).filter(comVoz).length, 1);
  assert.equal(midia.estatisticasEco().resgates, 0);
  await midia.fechar();
});

test('resgate: a guarda é ajustável (VOZ_IA_ECO_GUARDA_MS)', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda({ guardaMs: 200 });
  // 260..680 = 22 quadros resgatados + o ao vivo
  assert.equal(rodada((t) => t >= 250, true).filter(comVoz).length, 22 + 1);
  assert.equal(midia.estatisticasEco().guarda_ms, 200);
  await midia.fechar();
});

/** Mídia com o relógio e os pacotes na mão (carimbo do RTP explícito), para rajadas e interrupções. */
async function midiaNaMao({ modo = 'ligado' } = {}) {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 5_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700, resgateEco: modo });
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm, info) => recebidos.push({ pcm, info }));
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  const quieto = Buffer.alloc(160, amostraParaUlaw(0));
  let seq = 1;
  let ts = 0;
  /** Um quadro gravado agora (ts avança 160); `chegar: false` só grava (fica para a rajada); `duplicar` manda 2 vezes. */
  const presos = [];
  const quadro = (comVoz, { chegar = true, duplicar = false, saltoTs = 0, ssrc = 9 } = {}) => {
    ts += saltoTs;
    const pacote = montarRtp({ pt: 0, seq: seq++, ts: (ts += 160), ssrc, carga: comVoz ? voz : quieto });
    if (!chegar) { presos.push(pacote); return; }
    socket.receber(pacote);
    if (duplicar) socket.receber(pacote);
  };
  const soltar = () => { for (const pk of presos.splice(0)) socket.receber(pk); };
  quadro(false);
  const resgatados = () => recebidos.filter((r) => r.info?.resgate).length;
  return { midia, passo, quadro, soltar, resgatados, recebidos, socket };
}

test('revisão: rajada atrasada do 4G — o eco gravado antes da guarda chega depois dela e não é resgatado (tempo pelo RTP)', async () => {
  const { midia, passo, quadro, soltar, resgatados } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 200; t += 20) { quadro(true); passo(20); } // eco 0..180, chega na hora
  for (let t = 200; t < 400; t += 20) { quadro(true, { chegar: false }); passo(20); } // eco 200..380 preso na rede
  soltar(); // tudo chega a ~400 ms
  for (let t = 400; t < 700; t += 20) { quadro(false); passo(20); }
  quadro(false);
  assert.equal(resgatados(), 0);
  assert.equal(midia.estatisticasEco().resgates, 0);
  await midia.fechar();
});

test('revisão: depois de uma interrupção (limpar), a cauda não resgata — o áudio cortado no meio não tem fim de frase', async () => {
  const { midia, passo, quadro, resgatados } = await midiaNaMao();
  midia.tocar(Buffer.alloc(6400, 1)); // 200 ms
  passo();
  midia.limpar();
  for (let t = 0; t < 700; t += 20) { quadro(t >= 450); passo(20); }
  quadro(true);
  assert.equal(resgatados(), 0);
  for (let t = 0; t < 500; t += 20) { quadro(false); passo(20); } // a pessoa terminou
  // a próxima fala da IA volta ao normal
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(t >= 450); passo(20); }
  quadro(true);
  assert.ok(resgatados() > 0);
  await midia.fechar();
});

test('revisão: a IA volta a falar no meio da cauda — a fala da cauda anterior é descartada', async () => {
  const { midia, passo, quadro, resgatados } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 600; t += 20) { quadro(t >= 450); passo(20); }
  midia.tocar(Buffer.alloc(640, 1)); // a IA fala de novo (a fila tem áudio no próximo pacote)
  quadro(true);
  passo();
  for (let t = 0; t < 300; t += 20) { quadro(false); passo(20); }
  for (let t = 300; t < 700; t += 20) { quadro(false); passo(20); }
  quadro(false);
  assert.equal(resgatados(), 0);
  await midia.fechar();
});

/** Eco de "...anos ou mais?": energia 0–180 ms ("anos"), pausa 200–220, energia 240–400 ("mais"). */
const ecoComPausa = (t) => (t < 200) || (t >= 240 && t < 400);

test('revisão 2: rajada do 4G logo no COMEÇO da cauda — o eco "mais" não passa da guarda (âncora no quadro menos atrasado)', async () => {
  const { midia, passo, quadro, soltar, resgatados } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 300; t += 20) { quadro(ecoComPausa(t), { chegar: false }); passo(20); } // 0..280 presos
  soltar(); // chegam juntos a ~300 ms
  for (let t = 300; t < 700; t += 20) { quadro(ecoComPausa(t)); passo(20); }
  quadro(false);
  assert.equal(resgatados(), 0);
  assert.equal(midia.estatisticasEco().resgates, 0);
  await midia.fechar();
});

test('revisão 2: pacote duplicado não dobra a pausa nem a duração (estalo de 80 ms depois de 1 quadro quieto)', async () => {
  const { midia, passo, quadro, resgatados } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) {
    const energia = t < 420 || (t >= 440 && t < 520);
    quadro(energia, { duplicar: t >= 400 && t < 540 });
    passo(20);
  }
  quadro(false);
  assert.equal(resgatados(), 0);
  await midia.fechar();
});

test('revisão 2: salto do carimbo RTP ou outro SSRC no meio da cauda invalidam o resgate', async () => {
  for (const salto of [{ saltoTs: 80000 }, { ssrc: 77 }]) {
    const { midia, passo, quadro, resgatados } = await midiaNaMao();
    midia.tocar(Buffer.alloc(640, 1));
    passo();
    for (let t = 0; t < 700; t += 20) { quadro(ecoComPausa(t), t === 200 ? salto : t > 200 && salto.ssrc ? salto : {}); passo(20); }
    quadro(false);
    assert.equal(resgatados(), 0, JSON.stringify(salto));
    assert.equal(midia.estatisticasEco().caudas_invalidas, 1);
    await midia.fechar();
  }
});

test('revisão 2: o eco medido junta as pausas entre palavras (até 400 ms, não 200) e conta a guarda curta', async () => {
  const { midia, passo, quadro } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(ecoComPausa(t)); passo(20); }
  quadro(false);
  let e = midia.estatisticasEco();
  assert.equal(e.eco_fim_max_ms, 400);
  assert.equal(e.eco_alem_guarda, 0);
  // eco que vai até 520 ms: passou da guarda de 400
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(t < 520); passo(20); }
  quadro(false);
  e = midia.estatisticasEco();
  assert.equal(e.eco_fim_max_ms, 520);
  assert.equal(e.eco_alem_guarda, 1);
  await midia.fechar();
});

test('modo medir (padrão da produção): conta o que resgataria, mas não envia nada ao motor', async () => {
  const { midia, passo, quadro, resgatados } = await midiaNaMao({ modo: 'medir' });
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(t >= 450); passo(20); }
  quadro(true);
  assert.equal(resgatados(), 0);
  const e = midia.estatisticasEco();
  assert.equal(e.resgates, 1);
  assert.equal(e.resgate, 'medir');
  assert.equal(e.resgate_inicio_min_ms, 460);
  await midia.fechar();
  const padrao = await abrirMidiaExterna({ dgram: dgramFalso(), formato: 'ulaw', silencioAposFalaMs: 700, agendar: () => {} });
  assert.equal(padrao.estatisticasEco().resgate, 'medir');
  await padrao.fechar();
});

test('sintético 12/12: o eco só é medido nas caudas em que o visitante esperou (fala rápida não infla o eco)', async () => {
  const { midia, passo, quadro } = await midiaNaMao();
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(t < 150 || t >= 350); passo(20); } // eco curto + fala a 350 ms que segue
  quadro(true);
  assert.equal(midia.estatisticasEco().eco_fim_max_ms, 0, 'cauda com fala no fim não mede eco');
  assert.equal(midia.estatisticasEco().eco_alem_guarda, 0);
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { quadro(t < 160); passo(20); } // só o eco, o visitante esperou
  quadro(false);
  assert.equal(midia.estatisticasEco().eco_fim_max_ms, 160);
  await midia.fechar();
});

test('ulawParaPcm8k: 160 B μ-law viram 320 B PCM 8 kHz LE, amostra a amostra, sem reamostrar', async () => {
  const { ulawParaPcm8k } = await import('../src/ia/g711.js');
  const ulaw = Buffer.from([0xff, amostraParaUlaw(1000), amostraParaUlaw(-1000), amostraParaUlaw(30000)]);
  const pcm = ulawParaPcm8k(ulaw);
  assert.equal(pcm.length, 8);
  for (let i = 0; i < ulaw.length; i++) assert.equal(pcm.readInt16LE(i * 2), ulawParaAmostra(ulaw[i]));
  // as amostras ímpares do paraPcm16k são exatamente essas (as pares são interpoladas)
  const p16 = criarConversorUlaw().paraPcm16k(ulaw);
  for (let i = 0; i < ulaw.length; i++) assert.equal(p16.readInt16LE(i * 4 + 2), pcm.readInt16LE(i * 2));
});

test('midia com taxaAoAudio 8000 (escuta): entrega PCM 8 kHz decodificado, sem interpolar', async () => {
  const dgram = dgramFalso();
  const midia = await abrirMidiaExterna({ dgram, agendar: () => {}, formato: 'ulaw', taxaAoAudio: 8000 });
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const carga = Buffer.alloc(160, amostraParaUlaw(1000));
  dgram.sockets[0].receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga }));
  assert.equal(recebidos[0].length, 320, '20 ms a 8 kHz');
  assert.equal(recebidos[0].readInt16LE(0), ulawParaAmostra(carga[0]));
  assert.equal(midia.taxaAoAudio, 8000);
  await midia.fechar();
});

test('midia: taxaAoAudio 8000 só em ulaw e sem meio-duplex; outra taxa é recusada', async () => {
  await assert.rejects(abrirMidiaExterna({ dgram: dgramFalso(), formato: 'slin16', taxaAoAudio: 8000 }), /taxaAoAudio/);
  await assert.rejects(abrirMidiaExterna({ dgram: dgramFalso(), formato: 'ulaw', taxaAoAudio: 8000, silencioAposFalaMs: 700 }), /taxaAoAudio/);
  await assert.rejects(abrirMidiaExterna({ dgram: dgramFalso(), formato: 'ulaw', taxaAoAudio: 11025 }), /taxaAoAudio/);
});

test('22/12: sem eco na cauda, "Edson." dito 260 ms depois da pergunta (com pausa no meio) é resgatado inteiro', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  const edson = (t) => (t >= 260 && t < 340) || (t >= 400 && t < 500);
  assert.equal(rodada(edson, false).filter(comVoz).length, 4 + 5);
  assert.equal(midia.estatisticasEco().resgates, 1);
  await midia.fechar();
});

test('22/12: terminal com eco (a cauda começa com energia) mantém a guarda de 400 ms', async () => {
  const { midia, rodada, comVoz } = await cenarioCauda();
  const eco = (t) => t < 180;
  rodada(eco, false);
  rodada(eco, false);
  // Nem na cauda que por acaso começou quieta (pausa da frase): o eco atrasado "mais" não vira resposta.
  assert.equal(rodada((t) => t >= 240 && t < 380, false).filter(comVoz).length, 0);
  // Depois da guarda, a resposta segue sendo resgatada.
  assert.equal(rodada((t) => t < 180 || t >= 450, true).filter(comVoz).length, 13);
  await midia.fechar();
});

test('22/12: fala baixa sem eco é resgatada; com ruído baixo constante na cauda, vale a regra de sempre', async () => {
  const { midia, rodada } = await cenarioCauda({ amplitude: 300 });
  assert.ok(rodada((t) => t >= 260 && t < 460, false).length > 10, 'a palavra e o que veio depois dela, mais o quadro ao vivo');
  assert.equal(midia.estatisticasEco().resgates, 1);
  rodada(() => true, true);
  assert.equal(midia.estatisticasEco().resgates, 1, 'som baixo desde o começo da cauda não é resposta');
  await midia.fechar();
});

test('22/12: o silêncio que a Nova manda no fim da frase não estica a surdez', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 5_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700, resgateEco: 'ligado' });
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  const quieto = Buffer.alloc(160, amostraParaUlaw(0));
  let seq = 1;
  const chega = (carga) => dgram.sockets[0].receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga }));
  chega(quieto);
  midia.tocar(Buffer.concat([Buffer.alloc(640, 1), Buffer.alloc(640 * 45)])); // 20 ms de voz + 900 ms de silêncio
  passo();
  const comVoz = (b) => { let n = 0; for (let i = 0; i + 1 < b.length; i += 2) if (Math.abs(b.readInt16LE(i)) > 2000) n += 1; return n > 100; };
  // A pessoa responde 300 ms depois do fim AUDÍVEL e fala 800 ms: os 40 quadros chegam ao motor.
  for (let t = 0; t < 1300; t += 20) { chega(t >= 300 && t < 1100 ? voz : quieto); passo(20); }
  assert.equal(recebidos.filter(comVoz).length, 40);
  assert.ok(midia.filaMs() === 0);
  await midia.fechar();
});

test('22/12 (f04): quem ainda fala quando a IA vai começar é ouvido até o fim; a IA fala depois', async () => {
  const { midia, passo, quadro, recebidos } = await midiaNaMao();
  const ouvidos = () => recebidos.filter((r) => r.pcm.some((b) => b !== 0)).length;
  for (let i = 0; i < 5; i += 1) { quadro(true); passo(); }
  midia.tocar(Buffer.alloc(6400, 1)); // a resposta da IA chega no meio da fala
  for (let i = 0; i < 50; i += 1) { quadro(true); passo(); }
  assert.equal(ouvidos(), 55, 'nenhum quadro da pessoa foi zerado');
  assert.equal(midia.quadrosEnviados(), 0);
  for (let i = 0; i < 45; i += 1) { quadro(false); passo(); }
  assert.equal(midia.quadrosEnviados(), 10, 'depois do silêncio a fala da IA toca inteira');
  assert.equal(midia.estatisticasEco().esperas, 1);
  await midia.fechar();
});

test('22/12 (f04): a pessoa começa junto com a IA — a IA para, ouve o começo e recomeça a frase inteira', async () => {
  const { midia, passo, quadro, recebidos } = await midiaNaMao();
  for (let i = 0; i < 40; i += 1) { quadro(false); passo(); }
  midia.tocar(Buffer.alloc(32000, 1)); // 1 s
  for (let i = 0; i < 3; i += 1) { passo(); quadro(false); }
  for (let i = 0; i < 20; i += 1) { quadro(true); passo(); }
  const antes = midia.quadrosEnviados();
  assert.ok(antes <= 5, `parou logo (${antes})`);
  assert.ok(recebidos.filter((r) => r.pcm.some((b) => b !== 0)).length >= 20, 'o começo também chegou ao motor');
  for (let i = 0; i < 80; i += 1) { quadro(false); passo(); }
  assert.equal(midia.quadrosEnviados() - antes, 50, 'a frase tocou inteira');
  await midia.fechar();
});

test('22/12: energia 200 ms depois do início (eco) não segura a IA; barulho constante segura uma vez só, até 5 s', async () => {
  const a = await midiaNaMao();
  a.midia.tocar(Buffer.alloc(32000, 1));
  for (let i = 0; i < 50; i += 1) { a.passo(); a.quadro(i >= 11); }
  assert.equal(a.midia.estatisticasEco().esperas, 0);
  assert.equal(a.midia.quadrosEnviados(), 50);
  await a.midia.fechar();

  const b = await midiaNaMao();
  for (let i = 0; i < 5; i += 1) { b.quadro(true); b.passo(); }
  b.midia.tocar(Buffer.alloc(6400, 1));
  for (let i = 0; i < 300; i += 1) { b.quadro(true); b.passo(); }
  assert.equal(b.midia.quadrosEnviados(), 10);
  b.midia.tocar(Buffer.alloc(6400, 1));
  for (let i = 0; i < 12; i += 1) { b.quadro(true); b.passo(); }
  assert.equal(b.midia.quadrosEnviados(), 20, 'na segunda fala não espera mais');
  assert.equal(b.midia.estatisticasEco().esperas, 1);
  await b.midia.fechar();
});

test('22/12: resgate em medir não segura a fala da IA (a mesma chave desliga os dois)', async () => {
  const { midia, passo, quadro } = await midiaNaMao({ modo: 'medir' });
  for (let i = 0; i < 5; i += 1) { quadro(true); passo(); }
  midia.tocar(Buffer.alloc(6400, 1));
  for (let i = 0; i < 12; i += 1) { quadro(true); passo(); }
  assert.equal(midia.quadrosEnviados(), 10);
  await midia.fechar();
});
