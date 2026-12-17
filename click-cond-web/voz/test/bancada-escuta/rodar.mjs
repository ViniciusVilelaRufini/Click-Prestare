#!/usr/bin/env node
// Bancada de voz real da escuta do porteiro (cadastro do visitante pela fala, chamada do facial).
//
// Caminho de cada cenário, o mesmo da produção a partir do fio:
//   Polly (PCM 8 kHz) → [ruído leve] → μ-law 8 kHz (a linha do facial) → quadros de 20 ms →
//   --taxa 16000: criarConversorUlaw().paraPcm16k (interpolação linear, voz/src/ia/g711.js);
//   --taxa 8000: ulawParaPcm8k (o μ-law decodificado, sem reamostrar) → criarEscuta (voz/src/escuta/escuta.js,
//   com ARI/API/mídia falsas) → criarTranscritor (voz/src/escuta/transcribe.js, Transcribe Streaming sa-east-1) →
//   trecho = últimas 3 falas finais, uma por linha → réplica do InterfoneEscutaService.ouvirFalasNovas
//   (só a fala nova entra, estado por chamada) → ouvirFala (apps/api/.../escuta-porteiro.ts, em extrator.cjs).
//
// Uso:  node rodar.mjs [--simular] [--ruido [nivel]] [--velocidade 1] [--paralelo 3] [--so 03,12]
//                      [--voz Camila] [--regiao-polly us-east-1] [--cauda-ms 2500] [--salvar-audio]
//                      [--taxa 16000|8000] [--vocabulario prestare-escuta-ptbr]
//                      [--cenarios cenarios.json] [--saida resultado.json]
// --simular: sem AWS. Tom sintético no lugar do Polly e um transcritor falso que devolve o texto exato de
// cada fala quando o silêncio depois dela chega (mede a extração com transcrição perfeita).
// Nada de credencial vai ao console; áudio só fica em memória (ou em <tmp>/bancada-escuta com --salvar-audio).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTA = '850401152034';
const REGIAO_TRANSCRIBE = 'sa-east-1';
const REGIOES_POLLY = ['sa-east-1', 'us-east-1'];
const VOZES = ['Camila', 'Vitoria', 'Thiago'];
const QUADRO_MS = 20;
const AMOSTRAS_QUADRO = 160; // 20 ms a 8 kHz
const INICIO_MS = 600; // silêncio antes da 1ª fala (o aviso de registro toca para o visitante)

const aqui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// ---------------------------------------------------------------- argumentos
export function lerArgs(argv) {
  const o = {
    simular: false, ruido: 0, velocidade: 1, paralelo: 3, so: null, voz: null, regiaoPolly: null,
    caudaMs: 2500, salvarAudio: false, taxa: 16000, vocabulario: null, cenarios: join(aqui, 'cenarios.json'), saida: join(aqui, 'resultado.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const prox = () => argv[++i];
    const temValor = () => argv[i + 1] !== undefined && !argv[i + 1].startsWith('--');
    if (a === '--simular') o.simular = true;
    else if (a === '--ruido') o.ruido = temValor() ? Number(prox()) : 0.01;
    else if (a === '--velocidade') o.velocidade = Number(prox());
    else if (a === '--paralelo') o.paralelo = Number(prox());
    else if (a === '--so') o.so = prox().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--voz') o.voz = prox();
    else if (a === '--regiao-polly') o.regiaoPolly = prox();
    else if (a === '--cauda-ms') o.caudaMs = Number(prox());
    else if (a === '--salvar-audio') o.salvarAudio = true;
    else if (a === '--taxa') o.taxa = Number(prox());
    else if (a === '--vocabulario') o.vocabulario = prox();
    else if (a === '--cenarios') o.cenarios = resolve(prox());
    else if (a === '--saida') o.saida = resolve(prox());
    else if (a === '--ajuda' || a === '-h') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 20).join('\n')); process.exit(0); }
    else throw new Error(`argumento desconhecido: ${a}`);
  }
  if (!(o.ruido >= 0 && o.ruido <= 0.2)) throw new Error('--ruido entre 0 e 0.2 (fração do fundo de escala)');
  if (!(o.velocidade > 0 && o.velocidade <= 4)) throw new Error('--velocidade entre 0 e 4 (1 = tempo real)');
  if (!(Number.isInteger(o.paralelo) && o.paralelo >= 1 && o.paralelo <= 8)) throw new Error('--paralelo entre 1 e 8');
  if (o.voz && !VOZES.includes(o.voz)) throw new Error(`--voz: ${VOZES.join(', ')}`);
  if (![8000, 16000].includes(o.taxa)) throw new Error('--taxa 8000 ou 16000 (Hz do PCM ao Transcribe)');
  if (o.vocabulario != null && !/^[0-9A-Za-z._-]{1,200}$/.test(o.vocabulario)) throw new Error('--vocabulario: nome do vocabulário do Transcribe (letras, números, . _ -)');
  return o;
}

// ---------------------------------------------------------------- módulos de produção (npm run bundle)
function carregarExtrator() {
  const p = join(aqui, 'extrator.cjs');
  if (!existsSync(p) || !existsSync(join(aqui, 'voz-producao.mjs'))) throw new Error('faltam os bundles: rode "npm run bundle" no repositório');
  return require(p);
}
const lerInfoBundle = () => { try { return JSON.parse(readFileSync(join(aqui, 'bundle-info.json'), 'utf8')); } catch { return null; } };

// ---------------------------------------------------------------- áudio
/** Gerador pseudoaleatório com semente (ruído reprodutível). */
export function sorteador(semente = 1) {
  let s = semente >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x1_0000_0000; };
}
export const silencio8k = (ms) => Buffer.alloc(Math.round((ms * 8000) / 1000) * 2);

/** Tom de 440 Hz (PCM 8 kHz LE) com duração proporcional ao texto: o "Polly" do --simular. */
export function tomDaFala(texto, amplitude = 6000) {
  const ms = Math.max(400, 55 * String(texto).length);
  const n = Math.round((ms * 8000) / 1000);
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / 8000)), i * 2);
  return b;
}

/** Soma ruído branco (amplitude `nivel` do fundo de escala) ao PCM 16 bits LE; devolve cópia. */
export function comRuido(pcm, nivel, sorteio) {
  if (!nivel) return pcm;
  const out = Buffer.from(pcm);
  const amp = nivel * 32767;
  for (let i = 0; i + 1 < out.length; i += 2) {
    const v = out.readInt16LE(i) + Math.round((sorteio() * 2 - 1) * amp);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i);
  }
  return out;
}

/** PCM 8 kHz LE → μ-law (a linha do facial). */
export function pcm8kParaUlaw(pcm, amostraParaUlaw) {
  const n = Math.floor(pcm.length / 2);
  const u = Buffer.alloc(n);
  for (let i = 0; i < n; i++) u[i] = amostraParaUlaw(pcm.readInt16LE(i * 2));
  return u;
}

/** Linha do tempo do cenário: silêncio inicial, cada fala e a pausa depois dela, cauda. Devolve PCM 8 kHz. */
export function montarLinha(falasPcm, falas, caudaMs) {
  const partes = [silencio8k(INICIO_MS)];
  falas.forEach((f, i) => { partes.push(falasPcm[i], silencio8k(f.pausa_ms ?? 1500)); });
  partes.push(silencio8k(caudaMs));
  return Buffer.concat(partes);
}

const rms = (pcm) => {
  const n = Math.floor(pcm.length / 2);
  let s = 0;
  for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2); s += v * v; }
  return n ? Math.sqrt(s / n) : 0;
};

function wav(pcm, taxa) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(taxa, 24);
  h.writeUInt32LE(taxa * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ---------------------------------------------------------------- transcritor falso (--simular)
/**
 * Mesmo contrato do criarTranscritor: abrir({ aoFinal, aoFim }) → { enviar(pcm), fechar() }. Detecta a voz
 * pela energia (quadros de 20 ms na `taxa`) e, depois de 500 ms de silêncio, entrega como final o próximo texto.
 */
export function criarTranscritorSimulado(textos, { limiar = 1000, silencioMs = 500, taxa = 16000 } = {}) {
  const quadro = (taxa / 1000) * QUADRO_MS * 2;
  return {
    taxa,
    abrir({ aoFinal, aoFim }) {
      const fila = [...textos];
      let falando = false; let quieto = 0; let resto = Buffer.alloc(0); let fechado = false;
      const entregar = () => { falando = false; quieto = 0; const t = fila.shift(); if (t) aoFinal?.(t); };
      return {
        enviar(pcm) {
          if (fechado) return;
          resto = resto.length ? Buffer.concat([resto, pcm]) : Buffer.from(pcm);
          while (resto.length >= quadro) {
            const q = resto.subarray(0, quadro); resto = resto.subarray(quadro);
            if (rms(q) >= limiar) { falando = true; quieto = 0; } else if (falando && (quieto += QUADRO_MS) >= silencioMs) entregar();
          }
        },
        async fechar() { if (fechado) return; if (falando) entregar(); fechado = true; aoFim?.({ motivo: 'normal' }); },
      };
    },
  };
}

// ---------------------------------------------------------------- extração (réplica do serviço)
/**
 * Réplica do InterfoneEscutaService.ouvirFalasNovas (apps/api/.../interfone-escuta.service.ts): o trecho é a
 * janela das últimas falas, uma por linha; sem estado guardado todas as linhas entram, depois só a última.
 */
export function criarOuvinteDoServico(extrator) {
  let estado = null;
  const sugestoes = [];
  return {
    sugestoes,
    trecho(texto, agora) {
      const linhas = String(texto).split(/\r?\n/).filter((l) => l.trim());
      const novas = estado ? linhas.slice(-1) : linhas;
      let e = estado ?? extrator.escutaPorteiroVazia();
      const r = {};
      for (const fala of novas) {
        const o = extrator.ouvirFala(e, fala, agora);
        e = o.estado;
        if (o.nome) r.nome = o.nome;
        if (o.cpf) r.cpf = o.cpf;
        const empresa = extrator.entregaNaFala(fala)?.empresa;
        if (empresa) r.empresa = empresa;
      }
      estado = e;
      if (r.nome || r.cpf || r.empresa) sugestoes.push({ ms: agora, ...r });
      return r;
    },
    /** O que o painel do porteiro mostra no fim: a última sugestão de cada campo. */
    final() {
      const ultimo = (k) => [...sugestoes].reverse().find((s) => s[k])?.[k] ?? null;
      return { nome: ultimo('nome'), cpf: ultimo('cpf'), empresa: ultimo('empresa') };
    },
  };
}

// ---------------------------------------------------------------- comparação
export function comparador(extrator) {
  const { textoSimples, trocarNumerosPorExtenso } = extrator;
  const nome = (t) => textoSimples(t ?? '');
  /** Caixa, acento, pontuação e formato dos números ("cinco dois nove" = "529" = "5 2 9") não contam. */
  const transcricao = (t) => trocarNumerosPorExtenso(textoSimples(t ?? '').replace(/\bmeia\b/g, '6'))
    .replace(/(\d)\s+(?:ponto|traco|hifen)\s+(?=\d)/g, '$1')
    .replace(/(\d)\s+(?=\d)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    nomeOk: (obtido, esperado) => (esperado ? !!obtido && nome(obtido) === nome(esperado) : !obtido),
    cpfOk: (obtido, esperado) => (obtido ?? null) === (esperado ?? null),
    transcricaoOk: (finais, falas) => transcricao(finais.join(' ')) === transcricao(falas.join(' ')),
  };
}

// ---------------------------------------------------------------- AWS
async function conferirConta() {
  const { STSClient, GetCallerIdentityCommand } = await import('@aws-sdk/client-sts');
  const sts = new STSClient({ region: REGIAO_TRANSCRIBE });
  let conta;
  try { conta = (await sts.send(new GetCallerIdentityCommand({}))).Account; } catch (e) {
    throw new Error(`não consegui conferir a conta (${e?.name ?? 'erro'}): rode no CloudShell da conta ${CONTA}`);
  } finally { sts.destroy(); }
  if (conta !== CONTA) throw new Error(`conta errada (${conta}); esta bancada só roda na ${CONTA}`);
  console.log(`conta ${CONTA} conferida`);
}

/** Região do Polly e engine por voz: a 1ª região onde as três têm neural; senão a que tem mais. */
async function escolherPolly(forcada) {
  const { PollyClient, DescribeVoicesCommand } = await import('@aws-sdk/client-polly');
  let melhor = null;
  for (const regiao of forcada ? [forcada] : REGIOES_POLLY) {
    const c = new PollyClient({ region: regiao });
    try {
      const r = await c.send(new DescribeVoicesCommand({ LanguageCode: 'pt-BR' }));
      const engines = {};
      for (const v of r.Voices ?? []) if (VOZES.includes(v.Id)) engines[v.Id] = v.SupportedEngines ?? [];
      const motor = Object.fromEntries(VOZES.map((v) => [v, engines[v]?.includes('neural') ? 'neural' : engines[v]?.includes('standard') ? 'standard' : null]));
      const neurais = Object.values(motor).filter((m) => m === 'neural').length;
      if (!melhor || neurais > melhor.neurais) melhor = { regiao, motor, neurais };
      if (neurais === VOZES.length) break;
    } catch (e) {
      console.warn(`Polly ${regiao}: DescribeVoices falhou (${e?.name ?? 'erro'})`);
    } finally { c.destroy(); }
  }
  melhor ??= { regiao: forcada ?? 'us-east-1', motor: { Camila: 'neural', Vitoria: 'neural', Thiago: 'neural' }, neurais: 0 };
  console.log(`Polly em ${melhor.regiao}: ${VOZES.map((v) => `${v} ${melhor.motor[v] ?? 'indisponível'}`).join(', ')}`);
  return melhor;
}

function criarPolly({ regiao, motor }) {
  let cliente = null;
  const cache = new Map();
  return {
    /** texto → { pcm (PCM 8 kHz LE), voz, engine }. Voz sem engine na região cai na Camila; neural recusada tenta standard. */
    async sintetizar(texto, vozPedida) {
      const { PollyClient, SynthesizeSpeechCommand } = await import('@aws-sdk/client-polly');
      cliente ??= new PollyClient({ region: regiao, maxAttempts: 6 });
      const voz = motor[vozPedida] ? vozPedida : 'Camila';
      const chave = `${voz}|${texto}`;
      if (cache.has(chave)) return cache.get(chave);
      const tentar = async (Engine) => {
        const r = await cliente.send(new SynthesizeSpeechCommand({
          Engine, LanguageCode: 'pt-BR', OutputFormat: 'pcm', SampleRate: '8000', Text: texto, TextType: 'text', VoiceId: voz,
        }));
        return Buffer.from(await r.AudioStream.transformToByteArray());
      };
      let engine = motor[voz] ?? 'neural';
      let pcm;
      try { pcm = await tentar(engine); } catch (e) {
        if (engine !== 'neural') throw e;
        engine = 'standard';
        pcm = await tentar(engine);
      }
      const out = { pcm, voz, engine };
      cache.set(chave, out);
      return out;
    },
  };
}

// ---------------------------------------------------------------- um cenário
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export async function rodarCenario(c, n, { voz: vozProd, extrator, cmp, transcritorReal, polly, opts }) {
  const { criarEscuta, criarConversorUlaw, amostraParaUlaw, ulawParaPcm8k } = vozProd;
  const taxa = opts.taxa ?? 16000;
  if (taxa === 8000 && typeof ulawParaPcm8k !== 'function') throw new Error('o bundle do voz não tem ulawParaPcm8k (rode npm run bundle com o voz novo)');
  const vozPedida = opts.voz ?? c.voz;
  const textos = c.falas.map((f) => f.texto);

  // 1. Áudio de cada fala (PCM 8 kHz).
  let vozUsada = vozPedida; let engine = 'tom';
  const falasPcm = [];
  for (const t of textos) {
    if (opts.simular) { falasPcm.push(tomDaFala(t)); continue; }
    const s = await polly.sintetizar(t, vozPedida);
    vozUsada = s.voz; engine = s.engine;
    falasPcm.push(s.pcm);
  }
  // 2. Linha do facial: ruído leve, μ-law 8 kHz.
  const linha = comRuido(montarLinha(falasPcm, c.falas, opts.caudaMs), opts.ruido, sorteador(n + 1));
  const ulaw = pcm8kParaUlaw(linha, amostraParaUlaw);

  // 3. Escuta de produção com ARI/API/mídia falsas.
  const avisos = [];
  const log = { info() {}, log() {}, warn: (m) => avisos.push(String(m)), error: (m) => avisos.push(String(m)) };
  const finais = [];
  const trechos = [];
  const idsFalas = []; // id que a escuta mandou com cada trecho (contador da escuta: 1, 2, 3...)
  const servico = criarOuvinteDoServico(extrator);
  let posMs = 0;
  const base = Date.now();
  const api = {
    escutaInicio: async () => ({ ok: true }),
    escutaTrecho: async (_id, junto, fala) => {
      trechos.push(junto);
      idsFalas.push(fala?.id ?? null);
      finais.push(junto.split('\n').at(-1));
      servico.trecho(junto, base + posMs);
    },
    escutaFim: async () => {},
  };
  const ari = {
    midiaExterna: async () => {}, espiar: async () => {}, criarPonte: async () => 'ponte-bancada',
    adicionarNaPonte: async () => {}, tocar: async () => {}, hangup: async () => {}, destruirPonte: async () => {},
  };
  let ouvinte = null;
  const midia = { porta: 0, aoAudio: (fn) => { ouvinte = fn; }, fechar: async () => {} };
  const transcritor = opts.simular ? criarTranscritorSimulado(textos, { taxa }) : transcritorReal(log);
  // A taxa do PCM que a mídia entrega tem de ser a que o transcritor declara ao Transcribe.
  if (transcritor.taxa != null && transcritor.taxa !== taxa) throw new Error(`transcritor em ${transcritor.taxa} Hz e mídia em ${taxa} Hz`);
  const escuta = criarEscuta({
    ari, api, abrirMidia: async () => midia, transcritor, registrarCanal: () => {}, tetoMs: 600_000, log, uuid: () => `bancada-${c.id}`,
  });
  const ini = await escuta.iniciar({ idChamada: n + 1, canalOrigem: 'facial-bancada' });
  if (!ini.ok) throw new Error(`escuta não abriu (${ini.motivo})`);

  // 4. Quadros de 20 ms no ritmo da linha (tempo real ÷ velocidade); o --simular vai sem espera.
  const conversor = criarConversorUlaw();
  const paraPcm = taxa === 8000 ? (u) => ulawParaPcm8k(u) : (u) => conversor.paraPcm16k(u);
  const pcmPartes = opts.salvarAudio ? [] : null;
  const t0 = performance.now();
  const quadros = Math.ceil(ulaw.length / AMOSTRAS_QUADRO);
  for (let i = 0; i < quadros; i++) {
    const pcm = paraPcm(ulaw.subarray(i * AMOSTRAS_QUADRO, (i + 1) * AMOSTRAS_QUADRO));
    pcmPartes?.push(pcm);
    ouvinte?.(pcm);
    posMs += QUADRO_MS;
    if (opts.simular) { if (i % 50 === 49) await new Promise((r) => setImmediate(r)); }
    else if (i % 5 === 4) { const falta = t0 + posMs / opts.velocidade - performance.now(); if (falta > 0) await esperar(falta); }
  }
  // 5. Fim da chamada pelo porteiro (o transcritor ainda tem até 2 s para entregar o resto).
  if (!opts.simular) await esperar(1500);
  await escuta.parar('porteiro');
  await new Promise((r) => setImmediate(r));

  if (pcmPartes) {
    const dir = join(tmpdir(), 'bancada-escuta');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${c.id}-${taxa}.wav`), wav(Buffer.concat(pcmPartes), taxa));
  }

  const obtido = servico.final();
  const esperado = c.esperado;
  return {
    id: c.id, voz: vozUsada, engine, tags: c.tags ?? [],
    falas: textos, finais, trechos: trechos.length, sugestoes: servico.sugestoes,
    ids_em_ordem: idsFalas.every((v, i) => v === i + 1),
    nome: { esperado: esperado.nome ?? null, obtido: obtido.nome, ok: cmp.nomeOk(obtido.nome, esperado.nome) },
    cpf: { esperado: esperado.cpf ?? null, obtido: obtido.cpf, ok: cmp.cpfOk(obtido.cpf, esperado.cpf) },
    empresa: obtido.empresa,
    transcricao_exata: cmp.transcricaoOk(finais, textos),
    audio_s: +(ulaw.length / 8000).toFixed(1),
    avisos,
  };
}

// ---------------------------------------------------------------- placar
const marca = (ok) => (ok ? '✓' : '✗');
const pct = (a, b) => (b ? `${a}/${b} (${Math.round((100 * a) / b)}%)` : '—');

export function placarDoCenario(r) {
  const L = [];
  L.push(`── ${r.id} · ${r.voz}${r.engine ? ` (${r.engine})` : ''} · ${r.tags.join(', ')}`);
  if (r.erro) { L.push(`   ERRO: ${r.erro}`); return L.join('\n'); }
  L.push(`   falado:  ${r.falas.join(' | ')}`);
  L.push(`   ouvido:  ${r.finais.length ? r.finais.join(' | ') : '(nada)'}`);
  L.push(`   nome:    ${marca(r.nome.ok)} ${r.nome.obtido ?? '—'}   (esperado ${r.nome.esperado ?? '—'})`);
  L.push(`   cpf:     ${marca(r.cpf.ok)} ${r.cpf.obtido ?? '—'}   (esperado ${r.cpf.esperado ?? '—'})`);
  L.push(`   transcrição exata: ${marca(r.transcricao_exata)}${r.avisos.length ? `   avisos: ${r.avisos.join('; ')}` : ''}`);
  return L.join('\n');
}

export function taxas(resultados) {
  const ok = resultados.filter((r) => !r.erro);
  const comCpf = ok.filter((r) => r.cpf.esperado);
  const semCpf = ok.filter((r) => !r.cpf.esperado);
  const t = {
    cenarios: resultados.length, erros: resultados.length - ok.length,
    nome: { acertos: ok.filter((r) => r.nome.ok).length, total: ok.length },
    cpf: { acertos: comCpf.filter((r) => r.cpf.ok).length, total: comCpf.length, falso_positivo: semCpf.filter((r) => !r.cpf.ok).length, sem_cpf: semCpf.length },
    transcricao_exata: { acertos: ok.filter((r) => r.transcricao_exata).length, total: ok.length },
    por_tag: {},
  };
  for (const r of ok) for (const tag of r.tags) {
    const x = (t.por_tag[tag] ??= { n: 0, nome: 0, cpf: 0, cpf_n: 0 });
    x.n++; if (r.nome.ok) x.nome++;
    if (r.cpf.esperado) { x.cpf_n++; if (r.cpf.ok) x.cpf++; }
  }
  return t;
}

export function resumo(t, opts) {
  const L = [''];
  L.push(`Placar: ${t.cenarios} cenário(s)${t.erros ? `, ${t.erros} com erro` : ''} · ${opts.simular ? 'SIMULADO (tom + transcrição perfeita)' : 'voz real (Polly → Transcribe)'} · ruído ${opts.ruido || 'não'} · ${opts.taxa ?? 16000} Hz · vocabulário ${opts.vocabulario ?? 'nenhum'}`);
  L.push(`  nome:              ${pct(t.nome.acertos, t.nome.total)}`);
  L.push(`  CPF:               ${pct(t.cpf.acertos, t.cpf.total)}${t.cpf.sem_cpf ? `   (sem CPF dito: ${t.cpf.sem_cpf}, falso positivo: ${t.cpf.falso_positivo})` : ''}`);
  L.push(`  transcrição exata: ${pct(t.transcricao_exata.acertos, t.transcricao_exata.total)}`);
  L.push('  por tag (nome | CPF):');
  for (const [tag, x] of Object.entries(t.por_tag).sort()) L.push(`    ${tag.padEnd(20)} ${pct(x.nome, x.n).padEnd(12)} | ${x.cpf_n ? pct(x.cpf, x.cpf_n) : '—'}`);
  return L.join('\n');
}

// ---------------------------------------------------------------- principal
async function principal() {
  const opts = lerArgs(process.argv.slice(2));
  const extrator = carregarExtrator();
  const vozProd = await import('./voz-producao.mjs');
  const cmp = comparador(extrator);
  const info = lerInfoBundle();
  const rotulo = (o) => `${o.branch}@${o.commit}${o.alterado ? ' (com alterações locais)' : ''}`;
  if (info?.voz) console.log(`extração de ${rotulo(info.extrator)}; escuta (voz) de ${rotulo(info.voz)}`);
  else if (info) console.log(`extração e escuta de ${rotulo(info)}`);

  let cenarios = JSON.parse(readFileSync(opts.cenarios, 'utf8')).cenarios;
  if (opts.so) cenarios = cenarios.filter((c) => opts.so.some((s) => c.id === s || c.id.startsWith(`${s}-`)));
  if (!cenarios.length) throw new Error('nenhum cenário (confira --so)');

  let polly = null; let transcritorReal = null; let pollyInfo = null;
  if (!opts.simular) {
    await conferirConta();
    pollyInfo = await escolherPolly(opts.regiaoPolly);
    polly = criarPolly(pollyInfo);
    const { criarTranscritor, criarClienteTranscribe } = await import('./transcribe-producao.mjs');
    const cliente = criarClienteTranscribe(REGIAO_TRANSCRIBE);
    transcritorReal = (log) => criarTranscritor({ cliente, log, taxa: opts.taxa, ...(opts.vocabulario ? { vocabulario: opts.vocabulario } : {}) });
  }
  console.log(`${cenarios.length} cenário(s), paralelo ${opts.paralelo}, velocidade ${opts.velocidade}x, ruído ${opts.ruido || 'não'}, ${opts.taxa} Hz, vocabulário ${opts.vocabulario ?? 'nenhum'}${opts.simular ? ', SIMULADO' : ''}\n`);

  const resultados = new Array(cenarios.length);
  let proximo = 0;
  async function trabalhador() {
    while (proximo < cenarios.length) {
      const i = proximo++;
      const c = cenarios[i];
      try {
        resultados[i] = await rodarCenario(c, i, { voz: vozProd, extrator, cmp, transcritorReal, polly, opts });
      } catch (e) {
        resultados[i] = { id: c.id, voz: opts.voz ?? c.voz, tags: c.tags ?? [], erro: `${e?.name ?? 'Error'}: ${e?.message ?? e}` };
      }
      const r = resultados[i];
      console.log(r.erro ? `${r.id}  ERRO ${r.erro}` : `${r.id}  nome ${marca(r.nome.ok)}  cpf ${marca(r.cpf.ok)}  transcrição ${marca(r.transcricao_exata)}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.paralelo, cenarios.length) }, trabalhador));

  console.log('');
  for (const r of resultados) console.log(placarDoCenario(r));
  const t = taxas(resultados);
  console.log(resumo(t, opts));

  const { saida, ...opcoes } = opts;
  writeFileSync(saida, JSON.stringify({
    quando: new Date().toISOString(), opcoes: { ...opcoes, cenarios: undefined }, bundle: info,
    polly: pollyInfo && { regiao: pollyInfo.regiao, motor: pollyInfo.motor }, transcribe: opts.simular ? null : { regiao: REGIAO_TRANSCRIBE, idioma: 'pt-BR', taxa: opts.taxa, vocabulario: opts.vocabulario },
    taxas: t, cenarios: resultados,
  }, null, 2) + '\n');
  console.log(`\nresultado: ${saida}${opts.salvarAudio ? `\náudio (PCM ${opts.taxa} Hz que o Transcribe ouviu): ${join(tmpdir(), 'bancada-escuta')}` : ''}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((e) => { console.error(`bancada: ${e?.message ?? e}`); process.exit(1); });
}
