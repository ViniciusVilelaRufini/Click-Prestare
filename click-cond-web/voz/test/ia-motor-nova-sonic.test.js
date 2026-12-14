import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarMotorNovaSonic, aquecerCliente } from '../src/ia/motor-nova-sonic.js';

const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));

// Fila assíncrona simples: o teste empurra eventos de saída do "modelo".
function fila() {
  const itens = [];
  let espera = null;
  let fim = false;
  return {
    empurrar(x) { itens.push(x); espera?.(); espera = null; },
    fechar() { fim = true; espera?.(); espera = null; },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (itens.length) {
          const x = itens.shift();
          if (x instanceof Error) throw x;
          yield x;
        } else if (fim) return;
        else await new Promise((r) => { espera = r; });
      }
    },
  };
}

// Cliente Bedrock falso: guarda os eventos de entrada (já decodificados) e
// devolve os eventos roteirizados pelo teste. Nada vai à AWS.
function clienteFalso({ falharEnvio = null } = {}) {
  const saida = fila();
  const c = {
    entradas: [],
    comandos: [],
    entradaTerminou: false,
    async send(cmd, opcoesEnvio) {
      c.comandos.push(cmd);
      c.sinal = opcoesEnvio?.abortSignal ?? null;
      if (falharEnvio) throw falharEnvio;
      (async () => {
        for await (const parte of cmd.input.body) {
          c.entradas.push(JSON.parse(Buffer.from(parte.chunk.bytes).toString('utf8')).event);
        }
        c.entradaTerminou = true;
        saida.fechar(); // o modelo encerra quando a entrada acaba
      })();
      return { body: saida };
    },
    emitir(evento) { saida.empurrar({ chunk: { bytes: Buffer.from(JSON.stringify({ event: evento })) } }); },
    emitirBruto(x) { saida.empurrar(x); },
    falhar(e) { saida.empurrar(e); },
    tipos: () => c.entradas.map((e) => Object.keys(e)[0]),
  };
  return c;
}

let n = 0;
const uuid = () => `id${++n}`;

const ferramentaHora = {
  nome: 'hora_atual',
  descricao: 'Hora atual no condomínio',
  esquema: { type: 'object', properties: {}, required: [] },
};

function opcoes(over = {}) {
  const ev = { audio: [], textos: [], interrompido: 0, ferramentas: [], uso: [], fim: [] };
  return {
    ev,
    op: {
      sistema: 'Você é a portaria.',
      voz: 'carolina',
      ferramentas: [ferramentaHora],
      sensibilidade: 'MEDIUM',
      aoAudio: (pcm) => ev.audio.push(pcm),
      aoTexto: (t) => ev.textos.push(t),
      aoInterrompido: () => { ev.interrompido += 1; },
      aoFerramenta: async (f) => { ev.ferramentas.push(f); return { hora: '10:30' }; },
      aoUso: (u) => ev.uso.push(u),
      aoFim: (f) => ev.fim.push(f),
      ...over,
    },
  };
}

async function iniciado(over) {
  const cliente = clienteFalso();
  const motor = criarMotorNovaSonic({ regiao: 'us-east-1', modelo: 'amazon.nova-2-5-sonic', cliente, uuid, log: silencio });
  const { ev, op } = opcoes(over);
  await motor.iniciar(op);
  await tick();
  return { cliente, motor, ev };
}

test('abre a sessão na ordem certa, com voz, 16 kHz e esquema da ferramenta em string', async () => {
  const { cliente } = await iniciado();
  assert.equal(cliente.comandos[0].input.modelId, 'amazon.nova-2-5-sonic');
  assert.deepEqual(cliente.tipos(), ['sessionStart', 'promptStart', 'contentStart', 'textInput', 'contentEnd', 'contentStart']);
  const [sessao, prompt, sis, texto, fimSis, audio] = cliente.entradas;
  assert.deepEqual(sessao.sessionStart.inferenceConfiguration, { maxTokens: 1024, topP: 0.9, temperature: 0.5 });
  assert.equal(sessao.sessionStart.turnDetectionConfiguration.endpointingSensitivity, 'MEDIUM');
  const p = prompt.promptStart;
  assert.equal(p.textOutputConfiguration.mediaType, 'text/plain');
  assert.equal(p.audioOutputConfiguration.mediaType, 'audio/lpcm');
  assert.equal(p.audioOutputConfiguration.sampleRateHertz, 16000);
  assert.equal(p.audioOutputConfiguration.sampleSizeBits, 16);
  assert.equal(p.audioOutputConfiguration.channelCount, 1);
  assert.equal(p.audioOutputConfiguration.voiceId, 'carolina');
  assert.equal(p.toolUseOutputConfiguration.mediaType, 'application/json');
  const spec = p.toolConfiguration.tools[0].toolSpec;
  assert.equal(spec.name, 'hora_atual');
  assert.equal(typeof spec.inputSchema.json, 'string');
  assert.deepEqual(JSON.parse(spec.inputSchema.json), ferramentaHora.esquema);
  assert.equal(sis.contentStart.role, 'SYSTEM');
  assert.equal(sis.contentStart.type, 'TEXT');
  assert.equal(texto.textInput.content, 'Você é a portaria.');
  assert.equal(texto.textInput.contentName, sis.contentStart.contentName);
  assert.equal(fimSis.contentEnd.contentName, sis.contentStart.contentName);
  const a = audio.contentStart;
  assert.equal(a.type, 'AUDIO');
  assert.equal(a.role, 'USER');
  assert.equal(a.interactive, true);
  assert.equal(a.audioInputConfiguration.sampleRateHertz, 16000);
  assert.equal(a.audioInputConfiguration.mediaType, 'audio/lpcm');
  for (const e of cliente.entradas.slice(1)) assert.equal(Object.values(e)[0].promptName, p.promptName);
});

test('enviarAudio manda base64 no conteúdo de áudio; enviarTexto abre bloco TEXT USER interativo', async () => {
  const { cliente, motor } = await iniciado();
  const audioNome = cliente.entradas[5].contentStart.contentName;
  motor.enviarAudio(Buffer.from([1, 2, 3, 4]));
  motor.enviarTexto('[sistema] A chamada começou.');
  await tick();
  const [ai, cs, ti, ce] = cliente.entradas.slice(6);
  assert.equal(ai.audioInput.contentName, audioNome);
  assert.deepEqual([...Buffer.from(ai.audioInput.content, 'base64')], [1, 2, 3, 4]);
  assert.equal(cs.contentStart.type, 'TEXT');
  assert.equal(cs.contentStart.role, 'USER');
  assert.equal(cs.contentStart.interactive, true);
  assert.equal(ti.textInput.content, '[sistema] A chamada começou.');
  assert.equal(ce.contentEnd.contentName, cs.contentStart.contentName);
});

test('audioOutput decodificado chega a aoAudio; textOutput FINAL e SPECULATIVE', async () => {
  const { cliente, ev } = await iniciado();
  cliente.emitir({ contentStart: { type: 'TEXT', role: 'USER', contentId: 'c1', additionalModelFields: '{"generationStage":"FINAL"}' } });
  cliente.emitir({ textOutput: { role: 'USER', content: 'qual a hora?', contentId: 'c1' } });
  cliente.emitir({ contentStart: { type: 'TEXT', role: 'ASSISTANT', contentId: 'c2', additionalModelFields: '{"generationStage":"SPECULATIVE"}' } });
  cliente.emitir({ textOutput: { role: 'ASSISTANT', content: 'São dez e meia.', contentId: 'c2' } });
  cliente.emitir({ audioOutput: { content: Buffer.from([9, 8, 7, 6]).toString('base64') } });
  await tick();
  assert.deepEqual(ev.textos, [
    { papel: 'USER', texto: 'qual a hora?', final: true },
    { papel: 'ASSISTANT', texto: 'São dez e meia.', final: false },
  ]);
  assert.equal(ev.audio.length, 1);
  assert.deepEqual([...ev.audio[0]], [9, 8, 7, 6]);
});

test('INTERRUPTED (contentEnd ou texto) chama aoInterrompido', async () => {
  const { cliente, ev } = await iniciado();
  cliente.emitir({ contentEnd: { type: 'AUDIO', stopReason: 'INTERRUPTED' } });
  cliente.emitir({ textOutput: { role: 'ASSISTANT', content: '{ "interrupted" : true }' } });
  await tick();
  assert.equal(ev.interrompido, 2);
  assert.equal(ev.textos.length, 0, 'o aviso de interrupção não vira fala');
});

test('toolUse chama aoFerramenta e o resultado volta em bloco TOOL com o toolUseId', async () => {
  const { cliente, ev } = await iniciado();
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-1', content: '{}' } });
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE' } });
  await tick();
  await tick();
  assert.deepEqual(ev.ferramentas, [{ nome: 'hora_atual', id: 'tu-1', args: {} }]);
  const i = cliente.entradas.findIndex((e) => e.contentStart?.type === 'TOOL');
  assert.ok(i > 0, 'bloco TOOL enviado');
  const cs = cliente.entradas[i].contentStart;
  assert.equal(cs.role, 'TOOL');
  assert.equal(cs.toolResultInputConfiguration.toolUseId, 'tu-1');
  const tr = cliente.entradas[i + 1].toolResult;
  assert.equal(tr.contentName, cs.contentName);
  assert.equal(typeof tr.content, 'string');
  assert.deepEqual(JSON.parse(tr.content), { hora: '10:30' });
  assert.equal(cliente.entradas[i + 2].contentEnd.contentName, cs.contentName);
});

const blocosTool = (cliente) => cliente.entradas.filter((e) => e.contentStart?.type === 'TOOL');

test('resultado pronto antes do contentEnd TOOL: espera o contentEnd para enviar', async () => {
  const { cliente, ev } = await iniciado();
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-3', content: '{}' } });
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(ev.ferramentas.length, 1, 'ferramenta já resolveu');
  assert.equal(blocosTool(cliente).length, 0, 'sem contentEnd TOOL ainda: nada enviado');
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE' } });
  await tick();
  await tick();
  assert.equal(blocosTool(cliente).length, 1);
  assert.equal(blocosTool(cliente)[0].contentStart.toolResultInputConfiguration.toolUseId, 'tu-3');
});

test('contentEnd TOOL antes do resultado: envia assim que a ferramenta resolve', async () => {
  let resolver;
  const { cliente } = await iniciado({ aoFerramenta: () => new Promise((r) => { resolver = r; }) });
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-4', content: '{}' } });
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE' } });
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(blocosTool(cliente).length, 0, 'ferramenta ainda rodando');
  resolver({ hora: '11:00' });
  await tick();
  await tick();
  assert.equal(blocosTool(cliente).length, 1);
  const tr = cliente.entradas.find((e) => e.toolResult).toolResult;
  assert.deepEqual(JSON.parse(tr.content), { hora: '11:00' });
});

test('encerrar com a abertura pendente fecha a entrada e destrói o cliente próprio', async () => {
  let liberar;
  const saida = fila();
  const cliente = {
    destruido: 0,
    entradaTerminou: false,
    async send(cmd) {
      (async () => {
        for await (const _ of cmd.input.body) { /* consome */ }
        cliente.entradaTerminou = true;
        saida.fechar();
      })();
      await new Promise((r) => { liberar = r; });
      return { body: saida };
    },
    destroy() { cliente.destruido += 1; },
  };
  const motor = criarMotorNovaSonic({ regiao: 'us-east-1', modelo: 'm', fabricaCliente: () => cliente, uuid, log: silencio });
  const { ev, op } = opcoes();
  const abrindo = motor.iniciar(op);
  await tick();
  const fechando = motor.encerrar();
  await tick();
  assert.equal(cliente.entradaTerminou, true, 'entrada fechada sem esperar a abertura');
  assert.equal(cliente.destruido, 1, 'cliente HTTP/2 destruído');
  liberar();
  await abrindo;
  await fechando;
  await tick();
  assert.deepEqual(ev.fim.map((f) => f.motivo), ['normal']);
  motor.enviarAudio(Buffer.alloc(4)); // ignorado
  motor.enviarTexto('x'); // ignorado
});

test('ferramenta que falha devolve erro ao modelo sem derrubar a sessão', async () => {
  const { cliente, ev } = await iniciado({ aoFerramenta: async () => { throw new Error('quebrou'); } });
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-2', content: 'não é json' } });
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE' } });
  await tick();
  await tick();
  const tr = cliente.entradas.find((e) => e.toolResult)?.toolResult;
  assert.ok(JSON.parse(tr.content).erro);
  assert.equal(ev.fim.length, 0);
});

test('usageEvent manda o delta a aoUso (somável)', async () => {
  const { cliente, ev } = await iniciado();
  const uso = (fe, fs, te, ts) => ({ usageEvent: { details: { delta: { input: { speechTokens: fe, textTokens: te }, output: { speechTokens: fs, textTokens: ts } } } } });
  cliente.emitir(uso(100, 50, 10, 5));
  cliente.emitir(uso(20, 30, 0, 1));
  await tick();
  const soma = ev.uso.reduce((a, u) => ({
    falaEntrada: a.falaEntrada + u.falaEntrada, falaSaida: a.falaSaida + u.falaSaida,
    textoEntrada: a.textoEntrada + u.textoEntrada, textoSaida: a.textoSaida + u.textoSaida,
  }), { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 });
  assert.deepEqual(soma, { falaEntrada: 120, falaSaida: 80, textoEntrada: 10, textoSaida: 6 });
});

test('exceção do stream chama aoFim erro uma vez só', async () => {
  const { cliente, motor, ev } = await iniciado();
  cliente.falhar(new Error('caiu'));
  await tick();
  await tick();
  assert.equal(ev.fim.length, 1);
  assert.equal(ev.fim[0].motivo, 'erro');
  assert.equal(ev.fim[0].erro.message, 'caiu');
  await motor.encerrar();
  motor.enviarAudio(Buffer.alloc(4)); // depois do fim: ignorado
  assert.equal(ev.fim.length, 1);
});

test('evento de exceção do modelo (sem chunk) vira aoFim erro', async () => {
  const { cliente, ev } = await iniciado();
  cliente.emitirBruto({ validationException: { message: 'ruim' } });
  await tick();
  await tick();
  assert.equal(ev.fim.length, 1);
  assert.equal(ev.fim[0].motivo, 'erro');
});

test('encerrar manda contentEnd do áudio → promptEnd → sessionEnd e fecha a entrada', async () => {
  const { cliente, motor, ev } = await iniciado();
  const audioNome = cliente.entradas[5].contentStart.contentName;
  await motor.encerrar();
  await tick();
  const ultimos = cliente.entradas.slice(-3);
  assert.deepEqual(ultimos.map((e) => Object.keys(e)[0]), ['contentEnd', 'promptEnd', 'sessionEnd']);
  assert.equal(ultimos[0].contentEnd.contentName, audioNome);
  assert.equal(cliente.entradaTerminou, true);
  assert.deepEqual(ev.fim.map((f) => f.motivo), ['normal']);
  await motor.encerrar(); // idempotente
  assert.equal(ev.fim.length, 1);
});

test('falha ao abrir o stream rejeita iniciar', async () => {
  const cliente = clienteFalso({ falharEnvio: new Error('AccessDeniedException') });
  const motor = criarMotorNovaSonic({ regiao: 'us-east-1', modelo: 'amazon.nova-2-5-sonic', cliente, uuid, log: silencio });
  const { op } = opcoes();
  await assert.rejects(motor.iniciar(op), /AccessDenied/);
});

test('ferramenta que não responde no teto devolve { erro: tempo_esgotado } ao modelo', async () => {
  const cliente = clienteFalso();
  const motor = criarMotorNovaSonic({
    regiao: 'us-east-1', modelo: 'm', cliente, uuid, log: silencio, tetoFerramentaMs: 30,
  });
  const { ev, op } = opcoes({ aoFerramenta: () => new Promise(() => {}) }); // nunca resolve
  await motor.iniciar(op);
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-5', content: '{}' } });
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE' } });
  await tick();
  assert.equal(blocosTool(cliente).length, 0, 'antes do teto nada sai');
  await new Promise((r) => setTimeout(r, 60));
  await tick();
  const tr = cliente.entradas.find((e) => e.toolResult)?.toolResult;
  assert.ok(tr, 'resultado enviado depois do teto');
  assert.deepEqual(JSON.parse(tr.content), { erro: 'tempo_esgotado' });
  assert.equal(ev.fim.length, 0, 'a sessão segue');
  await motor.encerrar();
});

test('teto padrão da ferramenta é 8 s', async () => {
  const atrasos = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...r) => { atrasos.push(ms); return real(fn, 0, ...r); };
  try {
    const { cliente } = await iniciado({ aoFerramenta: () => new Promise(() => {}) });
    cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-6', content: '{}' } });
    await tick();
  } finally {
    globalThis.setTimeout = real;
  }
  assert.ok(atrasos.includes(8000), `teto de 8000 ms agendado (agendados: ${atrasos.join(',')})`);
});

test('contentEnd TOOL libera o toolUse do mesmo contentId, não o mais antigo', async () => {
  const { cliente } = await iniciado({
    aoFerramenta: ({ id }) => Promise.resolve({ de: id }),
  });
  cliente.emitir({ contentStart: { type: 'TOOL', contentId: 'ct-a' } });
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-a', content: '{}', contentId: 'ct-a' } });
  cliente.emitir({ contentStart: { type: 'TOOL', contentId: 'ct-b' } });
  cliente.emitir({ toolUse: { toolName: 'hora_atual', toolUseId: 'tu-b', content: '{}', contentId: 'ct-b' } });
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE', contentId: 'ct-b' } });
  for (let i = 0; i < 4; i += 1) await tick();
  let ids = blocosTool(cliente).map((e) => e.contentStart.toolResultInputConfiguration.toolUseId);
  assert.deepEqual(ids, ['tu-b'], 'só o tu-b foi liberado');
  cliente.emitir({ contentEnd: { type: 'TOOL', stopReason: 'TOOL_USE', contentId: 'ct-a' } });
  for (let i = 0; i < 4; i += 1) await tick();
  ids = blocosTool(cliente).map((e) => e.contentStart.toolResultInputConfiguration.toolUseId);
  assert.deepEqual(ids, ['tu-b', 'tu-a']);
});

// ------------------------------------------------ cliente único (index.js) e abort do stream

test('cliente compartilhado: encerrar com a abertura pendente aborta o stream e não destrói o cliente', async () => {
  const cliente = {
    destruido: 0,
    sinal: null,
    send(cmd, op) {
      cliente.sinal = op?.abortSignal ?? null;
      (async () => { for await (const _ of cmd.input.body) { /* consome */ } })();
      return new Promise((_r, rejeitar) => {
        cliente.sinal?.addEventListener('abort', () => rejeitar(Object.assign(new Error('Request aborted'), { name: 'AbortError' })));
      });
    },
    destroy() { cliente.destruido += 1; },
  };
  const motor = criarMotorNovaSonic({ regiao: 'us-east-1', modelo: 'm', cliente, uuid, log: silencio });
  const { ev, op } = opcoes();
  const abrindo = motor.iniciar(op);
  await tick();
  assert.ok(cliente.sinal, 'o send recebe um abortSignal');
  assert.equal(cliente.sinal.aborted, false);
  await motor.encerrar();
  assert.equal(cliente.sinal.aborted, true, 'stream pendente abortado (a sessão HTTP/2 dele fecha)');
  await assert.rejects(abrindo, /aborted/);
  assert.equal(cliente.destruido, 0, 'o cliente é de todas as chamadas');
  assert.deepEqual(ev.fim.map((f) => f.motivo), ['normal']);
});

test('fim da sessão aborta o stream (não fica pendurado no cliente compartilhado) sem aviso falso de queda', async () => {
  const avisos = [];
  const cliente = clienteFalso();
  const motor = criarMotorNovaSonic({ regiao: 'us-east-1', modelo: 'm', cliente, uuid, log: { ...silencio, warn: (m) => avisos.push(m) } });
  const { ev, op } = opcoes();
  await motor.iniciar(op);
  await tick();
  assert.equal(cliente.sinal.aborted, false);
  cliente.falhar(new Error('caiu'));
  await tick();
  await tick();
  assert.equal(cliente.sinal.aborted, true);
  assert.deepEqual(ev.fim.map((f) => f.motivo), ['erro']);
  assert.equal(avisos.filter((a) => a.includes('stream caiu')).length, 1);
});

test('aquecerCliente resolve a credencial no boot e nunca lança', async () => {
  let n = 0;
  const ok = { config: { credentials: async () => { n += 1; return { accessKeyId: 'x' }; } } };
  assert.equal(await aquecerCliente(ok, silencio), true);
  assert.equal(n, 1);
  const avisos = [];
  const ruim = { config: { credentials: async () => { throw new Error('sem papel'); } } };
  assert.equal(await aquecerCliente(ruim, { ...silencio, warn: (m) => avisos.push(m) }), false);
  assert.ok(avisos.some((a) => a.includes('sem papel')));
  assert.equal(await aquecerCliente({}, silencio), false);
});

// C18 (auditoria 12/12): o teto único de 8 s cortava o tirar_foto (a API dá até 12 s) e o modelo seguia
// "sem rosto" com um consentimento válido. O teto do motor fica acima do prazo HTTP de cada ferramenta.
test('teto por ferramenta: tirar_foto e perguntar_condominio acima do prazo HTTP; o resto em 8 s', async () => {
  const { PRAZO_FOTO_MS, PRAZO_PERGUNTA_MS } = await import('../src/api.js');
  const { TETO_POR_FERRAMENTA_MS } = await import('../src/ia/motor-nova-sonic.js');
  assert.ok(TETO_POR_FERRAMENTA_MS.tirar_foto > PRAZO_FOTO_MS, 'tirar_foto: teto do motor > prazo da API');
  assert.ok(TETO_POR_FERRAMENTA_MS.perguntar_condominio > PRAZO_PERGUNTA_MS, 'perguntar_condominio: teto > prazo');
  // Ciclos 14/12 (item 11): o aviso pode consultar a situação (prazo padrão de 5 s) depois do prazo do pedido.
  const { PRAZO_AVISO_MS } = await import('../src/api.js');
  assert.equal(TETO_POR_FERRAMENTA_MS.avisar_morador, 14_000);
  assert.ok(TETO_POR_FERRAMENTA_MS.avisar_morador > PRAZO_AVISO_MS + 5000, 'avisar_morador: teto > prazo do pedido + situação');
  const atrasos = {};
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...r) => { (atrasos.ultimo ??= []).push(ms); return real(fn, 0, ...r); };
  try {
    const { cliente } = await iniciado({ aoFerramenta: () => new Promise(() => {}) });
    for (const [nome, id] of [['tirar_foto', 'tu-f'], ['perguntar_condominio', 'tu-p'], ['hora_atual', 'tu-h']]) {
      atrasos.ultimo = [];
      cliente.emitir({ toolUse: { toolName: nome, toolUseId: id, content: '{}' } });
      await tick();
      atrasos[nome] = [...atrasos.ultimo];
    }
  } finally {
    globalThis.setTimeout = real;
  }
  assert.ok(atrasos.tirar_foto.includes(TETO_POR_FERRAMENTA_MS.tirar_foto), `tirar_foto: ${atrasos.tirar_foto}`);
  assert.ok(atrasos.perguntar_condominio.includes(TETO_POR_FERRAMENTA_MS.perguntar_condominio), `perguntar: ${atrasos.perguntar_condominio}`);
  assert.ok(atrasos.hora_atual.includes(8000), `as demais seguem em 8 s: ${atrasos.hora_atual}`);
});
