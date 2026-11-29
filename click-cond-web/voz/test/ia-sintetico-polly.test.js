// Polly do visitante sintético: assinatura SigV4, SSML, cache e erro de permissão. Sem rede: o
// fetch é falso; a assinatura é conferida contra o assinador do próprio SDK (@smithy/signature-v4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { assinarSigV4, comRuido, aleatorio, criarPolly, montarTexto, nomeDaVoz } from '../deploy/sintetico/polly.js';

const CRED = { accessKeyId: 'AKIDEXEMPLO', secretAccessKey: 'segredo/EXEMPLO+chave', sessionToken: 'token-da-sessao' };

class Hash {
  constructor(segredo) { this.h = segredo ? createHmac('sha256', Buffer.from(segredo)) : createHash('sha256'); }
  update(d) { this.h.update(typeof d === 'string' ? d : Buffer.from(d)); }
  async digest() { return new Uint8Array(this.h.digest()); }
}

test('SigV4 igual ao do SDK (@smithy/signature-v4) para o POST do Polly', async (t) => {
  let SignatureV4;
  try {
    ({ SignatureV4 } = await import('@smithy/signature-v4'));
  } catch {
    t.skip('@smithy/signature-v4 ausente');
    return;
  }
  const agora = new Date('2026-11-29T12:34:56Z');
  const corpo = JSON.stringify({ Engine: 'neural', Text: 'Olá, ção' });
  const host = 'polly.us-east-1.amazonaws.com';
  const nosso = assinarSigV4({ host, caminho: '/v1/speech', corpo, regiao: 'us-east-1', servico: 'polly', credenciais: CRED, agora });
  const sdk = new SignatureV4({ credentials: CRED, region: 'us-east-1', service: 'polly', sha256: Hash, applyChecksum: false });
  const assinado = await sdk.sign({
    method: 'POST', protocol: 'https:', hostname: host, path: '/v1/speech', query: {},
    headers: { host, 'content-type': 'application/json', 'x-amz-date': '20261129T123456Z', 'x-amz-security-token': CRED.sessionToken },
    body: corpo,
  }, { signingDate: agora });
  assert.equal(nosso.authorization, assinado.headers.authorization);
  assert.equal(nosso['x-amz-date'], '20261129T123456Z');
  assert.equal(nosso['x-amz-security-token'], 'token-da-sessao');
});

test('montarTexto: texto puro, taxa vira prosody com XML escapado, SSML pronto passa', () => {
  assert.deepEqual(montarTexto(' Oi '), { Text: 'Oi', TextType: 'text' });
  assert.deepEqual(montarTexto('A & B <c>', { taxa: '90%' }), { Text: '<speak><prosody rate="90%">A &amp; B &lt;c&gt;</prosody></speak>', TextType: 'ssml' });
  assert.deepEqual(montarTexto('<speak>oi</speak>'), { Text: '<speak>oi</speak>', TextType: 'ssml' });
  assert.deepEqual(montarTexto('<say-as interpret-as="digits">106</say-as>', { ssml: true }).Text, '<speak><say-as interpret-as="digits">106</say-as></speak>');
  assert.equal(nomeDaVoz('vitória'), 'Vitoria');
  assert.equal(nomeDaVoz('THIAGO'), 'Thiago');
  assert.throws(() => nomeDaVoz('Joanna'), /voz desconhecida/);
});

test('criarPolly: POST assinado para us-east-1, neural, PCM 16 kHz; cache por texto+voz+taxa', async () => {
  const pedidos = [];
  const fetch = async (url, op) => {
    pedidos.push({ url, op, corpo: JSON.parse(op.body) });
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 0, 2, 0]).buffer };
  };
  const polly = criarPolly({ fetch, credencial: async () => CRED, relogio: () => new Date('2026-11-29T00:00:00Z') });
  const pcm = await polly.sintetizar('Bloco A.', { voz: 'Vitória', taxa: '85%' });
  assert.deepEqual([...pcm], [1, 0, 2, 0]);
  await polly.sintetizar('Bloco A.', { voz: 'Vitória', taxa: '85%' });
  assert.equal(pedidos.length, 1, 'a segunda veio do cache');
  await polly.sintetizar('Bloco A.', { voz: 'Thiago' });
  assert.equal(pedidos.length, 2);
  const [p] = pedidos;
  assert.equal(p.url, 'https://polly.us-east-1.amazonaws.com/v1/speech');
  assert.equal(p.op.method, 'POST');
  assert.match(p.op.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXEMPLO\/20261129\/us-east-1\/polly\/aws4_request/);
  assert.deepEqual(p.corpo, {
    Engine: 'neural', LanguageCode: 'pt-BR', OutputFormat: 'pcm', SampleRate: '16000', VoiceId: 'Vitoria',
    Text: '<speak><prosody rate="85%">Bloco A.</prosody></speak>', TextType: 'ssml',
  });
});

test('criarPolly: 403 do Polly vira erro com semPermissao (falta polly:SynthesizeSpeech)', async () => {
  const fetch = async () => ({
    ok: false, status: 403, headers: { get: () => 'AccessDeniedException' },
    text: async () => '{"message":"not authorized to perform: polly:SynthesizeSpeech"}',
  });
  const polly = criarPolly({ fetch, credencial: async () => CRED });
  await assert.rejects(polly.sintetizar('Oi'), (e) => e.semPermissao === true && e.status === 403 && /SynthesizeSpeech/.test(e.message));
});

test('ruído: reprodutível pela semente, limitado ao fundo de escala; nível 0 devolve o mesmo buffer', () => {
  const pcm = Buffer.alloc(64);
  pcm.writeInt16LE(32767, 0);
  const a = comRuido(pcm, 0.01, aleatorio(7));
  const b = comRuido(pcm, 0.01, aleatorio(7));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, pcm);
  assert.ok(a.readInt16LE(0) <= 32767);
  for (let i = 2; i < a.length; i += 2) assert.ok(Math.abs(a.readInt16LE(i)) <= 328);
  assert.equal(comRuido(pcm, 0, aleatorio(1)), pcm);
});
