// Voz do visitante sintético: Amazon Polly (SynthesizeSpeech, engine neural, PCM 16 kHz mono).
// Sem SDK do Polly (o voz só depende do Bedrock): a chamada REST é assinada aqui com SigV4 e a
// credencial vem da mesma cadeia padrão do SDK (papel da EC2, CloudShell, variáveis de ambiente).
// A região é us-east-1: a voz neural Camila não existe no Polly de sa-east-1 (ver gerar-sons.sh).
import { createHash, createHmac } from 'node:crypto';

export const REGIAO_POLLY = 'us-east-1';
export const VOZES = Object.freeze(['Camila', 'Vitoria', 'Thiago']);
const APELIDOS = { camila: 'Camila', vitoria: 'Vitoria', 'vitória': 'Vitoria', thiago: 'Thiago' };

const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const hmac = (k, v) => createHmac('sha256', k).update(v).digest();

/** "vitória" → "Vitoria" (o VoiceId do Polly não tem acento). */
export function nomeDaVoz(v) {
  const k = String(v ?? '').trim().toLowerCase();
  const nome = APELIDOS[k];
  if (!nome) throw new Error(`voz desconhecida: ${v} (use ${VOZES.join(', ')})`);
  return nome;
}

const escaparXml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Texto da fala → { Text, TextType }. `taxa` ("90%", "110%") vira <prosody rate>. SSML pronto passa direto. */
export function montarTexto(texto, { taxa = null, ssml = false } = {}) {
  const t = String(texto ?? '').trim();
  if (ssml || t.startsWith('<speak>')) return { Text: t.startsWith('<speak>') ? t : `<speak>${t}</speak>`, TextType: 'ssml' };
  if (taxa) return { Text: `<speak><prosody rate="${escaparXml(taxa)}">${escaparXml(t)}</prosody></speak>`, TextType: 'ssml' };
  return { Text: t, TextType: 'text' };
}

/**
 * Assinatura SigV4 de um POST JSON (cabeçalhos prontos para o fetch).
 * credenciais: { accessKeyId, secretAccessKey, sessionToken? }; agora: Date.
 */
export function assinarSigV4({ host, caminho, corpo, regiao, servico, credenciais, agora = new Date() }) {
  const amzData = agora.toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20261129T120000Z
  const dia = amzData.slice(0, 8);
  const cabecalhos = {
    'content-type': 'application/json',
    host,
    'x-amz-date': amzData,
  };
  if (credenciais.sessionToken) cabecalhos['x-amz-security-token'] = credenciais.sessionToken;
  const nomes = Object.keys(cabecalhos).sort();
  const canonicos = nomes.map((n) => `${n}:${String(cabecalhos[n]).trim()}\n`).join('');
  const assinados = nomes.join(';');
  const requisicao = ['POST', caminho, '', canonicos, assinados, sha256(corpo)].join('\n');
  const escopo = `${dia}/${regiao}/${servico}/aws4_request`;
  const paraAssinar = ['AWS4-HMAC-SHA256', amzData, escopo, sha256(requisicao)].join('\n');
  const chave = hmac(hmac(hmac(hmac(`AWS4${credenciais.secretAccessKey}`, dia), regiao), servico), 'aws4_request');
  const assinatura = createHmac('sha256', chave).update(paraAssinar).digest('hex');
  return {
    ...cabecalhos,
    authorization: `AWS4-HMAC-SHA256 Credential=${credenciais.accessKeyId}/${escopo}, SignedHeaders=${assinados}, Signature=${assinatura}`,
  };
}

/** Credencial pela cadeia padrão do SDK (o cliente do Bedrock já está nas dependências). */
export async function credencialPadrao(regiao = REGIAO_POLLY) {
  const { BedrockRuntimeClient } = await import('@aws-sdk/client-bedrock-runtime');
  const cliente = new BedrockRuntimeClient({ region: regiao });
  try {
    return await cliente.config.credentials();
  } finally {
    cliente.destroy();
  }
}

/**
 * Sintetizador: (texto, { voz, taxa, ssml }) → PCM 16 kHz mono LE. Guarda em memória por texto+voz+taxa.
 * `fetch` e `credencial` injetáveis (testes); erro do Polly vira Error com o código (ex.: AccessDenied).
 */
export function criarPolly({ regiao = REGIAO_POLLY, fetch: buscar = globalThis.fetch, credencial = () => credencialPadrao(regiao), relogio = () => new Date() } = {}) {
  const host = `polly.${regiao}.amazonaws.com`;
  const cache = new Map();
  let cred = null;

  async function credencialAtual() {
    const exp = cred?.expiration ? new Date(cred.expiration).getTime() : Infinity;
    if (!cred || exp - Date.now() < 60_000) cred = await credencial();
    return cred;
  }

  async function sintetizar(texto, { voz = 'Camila', taxa = null, ssml = false } = {}) {
    const VoiceId = nomeDaVoz(voz);
    const chave = JSON.stringify([VoiceId, taxa, ssml, texto]);
    if (cache.has(chave)) return cache.get(chave);
    const corpo = JSON.stringify({
      Engine: 'neural',
      LanguageCode: 'pt-BR',
      OutputFormat: 'pcm',
      SampleRate: '16000',
      VoiceId,
      ...montarTexto(texto, { taxa, ssml }),
    });
    // 12/12: com 2–3 cenários em paralelo e centenas de falas no dia, o Polly devolve 400/429
    // ThrottlingException ("Rate exceeded") e a rodada inteira abortava no primeiro. Até 6 tentativas
    // com espera crescente (1, 2, 4, 8, 16 s); outro erro sai na hora.
    let r;
    for (let tentativa = 0; ; tentativa += 1) {
      const headers = assinarSigV4({ host, caminho: '/v1/speech', corpo, regiao, servico: 'polly', credenciais: await credencialAtual(), agora: relogio() });
      r = await buscar(`https://${host}/v1/speech`, { method: 'POST', headers, body: corpo });
      const limitado = !r.ok && (r.status === 429 || /Throttl/i.test(r.headers?.get?.('x-amzn-errortype') ?? ''));
      if (!limitado || tentativa >= 5) break;
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tentativa));
    }
    if (!r.ok) {
      const detalhe = await r.text().catch(() => '');
      const tipo = r.headers?.get?.('x-amzn-errortype') ?? '';
      const e = new Error(`Polly respondeu ${r.status} ${tipo} ${detalhe.slice(0, 300)}`.trim());
      e.status = r.status;
      e.semPermissao = r.status === 403 || /AccessDenied/i.test(tipo + detalhe);
      throw e;
    }
    const pcm = Buffer.from(await r.arrayBuffer());
    cache.set(chave, pcm);
    return pcm;
  }

  return { sintetizar };
}

/** Gerador pseudoaleatório com semente (ruído reprodutível). */
export function aleatorio(semente = 1) {
  let s = semente >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

/** Soma ruído branco de amplitude `nivel` (0–1 do fundo de escala) ao PCM 16 bits LE; devolve cópia. */
export function comRuido(pcm, nivel, sorteio) {
  if (!nivel || nivel <= 0) return pcm;
  const out = Buffer.from(pcm);
  const amp = Math.min(1, nivel) * 32767;
  for (let i = 0; i + 1 < out.length; i += 2) {
    const v = out.readInt16LE(i) + Math.round((sorteio() * 2 - 1) * amp);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i);
  }
  return out;
}
