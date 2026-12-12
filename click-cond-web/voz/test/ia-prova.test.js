import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico } from '../src/servico.js';
import { criarProva, lerProva } from '../src/ia/prova.js';
import { lerConfig } from '../src/config.js';

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const tick = () => new Promise((r) => setImmediate(r));

function logFalso() {
  const linhas = [];
  const f = (nivel) => (m) => linhas.push([nivel, String(m)]);
  return { linhas, info: f('info'), warn: f('warn'), error: f('error') };
}

function ariFalso() {
  const ops = [];
  let ini = null;
  let fim = null;
  const ari = {
    ops,
    aoIniciar(fn) { ini = fn; },
    aoFim(fn) { fim = fn; },
    async ring(c) { ops.push(['ring', c]); },
    async answer(c) { ops.push(['answer', c]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async criarPonte() { ops.push(['criarPonte']); return 'p1'; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async midiaExterna(o) { ops.push(['midiaExterna', o]); },
    async definirVideo(p, c) { ops.push(['definirVideo', p, c]); },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
  };
  return ari;
}

function apiFalsa() {
  const chamadas = [];
  return {
    chamadas,
    async novaChamada(conta, numero) { chamadas.push(['novaChamada', conta, numero]); return { ok: true, id: 77, toque_s: 30, monitores: [] }; },
    async chamada(id) { chamadas.push(['chamada', id]); return { id, tipo: 'facial_unidade', estado: 'chamando' }; },
    async evento(id, ev) { chamadas.push(['evento', id, ev]); return {}; },
  };
}

function temporizadorFalso() {
  let seq = 0;
  const ativos = new Map();
  return {
    ativos,
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, ms }); return seq; },
    cancelar(h) { ativos.delete(h); },
    disparar(ms) { for (const [h, t] of [...ativos]) if (t.ms === ms) { ativos.delete(h); t.fn(); } },
  };
}

function motorFalso(modelo) {
  const m = {
    modelo,
    opcoes: null,
    textos: [],
    audios: 0,
    encerrado: 0,
    async iniciar(op) { m.opcoes = op; },
    enviarAudio() { m.audios += 1; },
    enviarTexto(t) { m.textos.push(t); },
    async encerrar() { m.encerrado += 1; },
  };
  return m;
}

function midiaFalsa() {
  const m = {
    porta: 41234,
    formato: 'ulaw',
    tocados: [],
    limpezas: 0,
    fechada: 0,
    fala: null,
    receber: null,
    aoAudio(fn) { m.receber = fn; },
    tocar(pcm) { m.tocados.push(pcm); },
    limpar() { m.limpezas += 1; },
    filaMs: () => 0,
    ultimaFalaEm: () => m.fala,
    async fechar() { m.fechada += 1; },
  };
  return m;
}

const ENV_PROVA = {
  VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c',
  VOZ_IA_PROVA_NUMEROS: '9990=amazon.nova-2-5-sonic,9991=amazon.nova-2-sonic-v1:0',
  VOZ_IA_PROVA_CONTAS: 'fac12',
};

function montar({ env = ENV_PROVA, motorFalha = null } = {}) {
  const ari = ariFalso();
  const api = apiFalsa();
  const temporizador = temporizadorFalso();
  const log = logFalso();
  const relogio = () => relogio.agora;
  relogio.agora = Date.UTC(2026, 10, 28, 13, 5, 0); // 10:05 em São Paulo
  const motores = [];
  const midias = [];
  const cfg = lerConfig(env);
  const conf = lerProva(cfg);
  let servico = null;
  const prova = conf && criarProva({
    esperarAck: async (ms) => { ari.ops.push(['esperarAck', ms]); },
    ...conf,
    ari,
    motorPara: (modelo) => {
      const m = motorFalso(modelo);
      if (motorFalha) m.iniciar = async (op) => { m.opcoes = op; throw motorFalha; };
      motores.push(m);
      return m;
    },
    abrirMidia: async () => { const m = midiaFalsa(); midias.push(m); return m; },
    registrarCanal: (canal, aoCair) => servico.registrarCanalIa(canal, aoCair),
    temporizador,
    relogio,
    log,
    voz: cfg.ia.voz,
    sensibilidade: cfg.ia.sensibilidade,
    uuid: () => 'abc',
  });
  servico = criarServico({ ari, api, segredo: SEGREDO, relogio, temporizador, log, prova });
  return { ari, api, temporizador, log, relogio, motores, midias, prova, servico };
}

async function atendida(conta = 'fac-12', numero = '9990') {
  const t = montar();
  t.ari.iniciar('fac1', ['facial', conta, numero]);
  await t.servico.ocioso();
  await tick();
  return t;
}

test('lerProva: variável vazia desliga a prova; lista vira mapa número→modelo', () => {
  assert.equal(lerProva(lerConfig({ ...ENV_PROVA, VOZ_IA_PROVA_CONTAS: '' })), null);
  assert.equal(lerProva(lerConfig({ ...ENV_PROVA, VOZ_IA_PROVA_NUMEROS: '' })), null);
  const p = lerProva(lerConfig(ENV_PROVA));
  assert.deepEqual([...p.numeros], [['9990', 'amazon.nova-2-5-sonic'], ['9991', 'amazon.nova-2-sonic-v1:0']]);
  assert.deepEqual([...p.contas], ['fac12']);
});

test('config: padrões da IA e sensibilidade inválida volta a MEDIUM', () => {
  const base = { VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' };
  const cfg = lerConfig(base);
  assert.deepEqual(
    { regiao: cfg.ia.regiao, modelo: cfg.ia.modelo, voz: cfg.ia.voz, sensibilidade: cfg.ia.sensibilidade },
    { regiao: 'us-east-1', modelo: 'amazon.nova-2-5-sonic', voz: 'carolina', sensibilidade: 'MEDIUM' },
  );
  assert.equal(lerConfig({ ...base, VOZ_IA_SENSIBILIDADE: 'high' }).ia.sensibilidade, 'HIGH');
  assert.equal(lerConfig({ ...base, VOZ_IA_SENSIBILIDADE: 'muito' }).ia.sensibilidade, 'MEDIUM');
  assert.equal(lerProva(cfg), null);
});

test('prova desligada: facial segue para a API como hoje', async () => {
  const t = montar({ env: { VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' } });
  assert.equal(t.prova, null);
  t.ari.iniciar('fac1', ['facial', 'fac-12', '9990']);
  await t.servico.ocioso();
  assert.deepEqual(t.api.chamadas[0], ['novaChamada', 'fac-12', '9990']);
  assert.equal(t.ari.de('midiaExterna').length, 0);
});

test('conta fora da lista ou número fora da lista seguem para a API', async () => {
  for (const [conta, numero] of [['fac-13', '9990'], ['fac-12', '106']]) {
    const t = montar();
    t.ari.iniciar('fac1', ['facial', conta, numero]);
    await t.servico.ocioso();
    assert.deepEqual(t.api.chamadas[0], ['novaChamada', conta, numero]);
    assert.equal(t.motores.length, 0);
  }
});

test('conta e número da lista: atende, externalMedia ulaw, ponte com os dois, motor do modelo do número, sem API', async () => {
  const t = await atendida('fac-12', '9991');
  assert.equal(t.api.chamadas.length, 0, 'nunca chama api.novaChamada');
  assert.deepEqual(t.ari.de('answer'), [['answer', 'fac1']]);
  // O facial só entra na ponte 600 ms depois do answer (o ACK dele chega nesse meio-tempo; bancada de 28/11);
  // a espera é contada do answer e corre enquanto os canais da IA nascem.
  const ordem = t.ari.ops.map((o) => o[0]).filter((n) => ['answer', 'esperarAck', 'midiaExterna', 'adicionarNaPonte'].includes(n));
  assert.deepEqual(ordem, ['answer', 'midiaExterna', 'midiaExterna', 'adicionarNaPonte', 'esperarAck', 'adicionarNaPonte']);
  assert.deepEqual(t.ari.de('esperarAck'), [['esperarAck', 600]], 'relógio parado: falta a espera inteira');
  assert.deepEqual(t.ari.de('midiaExterna'), [
    ['midiaExterna', { canal: 'prestare-ia-prova-abc', host: '127.0.0.1:41234', formato: 'ulaw' }],
    ['midiaExterna', { canal: 'prestare-ia-ralo-abc', host: t.ari.de('midiaExterna')[1][1].host, formato: 'ulaw' }],
  ]);
  // Ponte nasce com a IA e o canal mudo; o facial entra por último (nunca numa ponte direta de 2 só-áudio).
  assert.deepEqual(t.ari.de('adicionarNaPonte'), [
    ['adicionarNaPonte', 'p1', ['prestare-ia-prova-abc', 'prestare-ia-ralo-abc']],
    ['adicionarNaPonte', 'p1', ['fac1']],
  ]);
  // Facial fixado como fonte de vídeo, senão o Asterisk renegocia a mídia e o áudio não chega ao facial.
  assert.deepEqual(t.ari.de('definirVideo'), [['definirVideo', 'p1', 'fac1']]);
  assert.equal(t.motores.length, 1);
  const m = t.motores[0];
  assert.equal(m.modelo, 'amazon.nova-2-sonic-v1:0');
  assert.equal(m.opcoes.voz, 'carolina');
  assert.equal(m.opcoes.sensibilidade, 'MEDIUM');
  assert.match(m.opcoes.sistema, /Portaria virtual Prestare\. Esta conversa é atendida por um assistente virtual e pode ser registrada, com a imagem da câmera, para a segurança do condomínio\./);
  assert.match(m.opcoes.sistema, /hora_atual/);
  assert.deepEqual(m.opcoes.ferramentas.map((f) => f.nome), ['hora_atual']);
  assert.deepEqual(m.textos, ['[sistema] A chamada começou. Cumprimente o visitante.']);
  assert.equal(t.prova.ativas(), 1);
  // Áudio do portão vai ao motor; o do motor vai à mídia; interrupção limpa a fila.
  t.midias[0].receber(Buffer.alloc(640));
  assert.equal(m.audios, 1);
  m.opcoes.aoAudio(Buffer.alloc(640));
  assert.equal(t.midias[0].tocados.length, 1);
  m.opcoes.aoInterrompido();
  assert.equal(t.midias[0].limpezas, 1);
});

test('conta sem hífen na lista casa com a conta do facial com hífen (e vice-versa)', () => {
  const t = montar();
  assert.equal(t.prova.casa('fac-12', '9990'), 'amazon.nova-2-5-sonic');
  assert.equal(t.prova.casa('fac12', '9990'), 'amazon.nova-2-5-sonic');
  assert.equal(t.prova.casa('fac-120', '9990'), null);
});

test('StasisStart do canal prestare-ia-* não gera hangup', async () => {
  const t = await atendida();
  t.ari.iniciar('prestare-ia-prova-abc', []);
  await t.servico.ocioso();
  assert.equal(t.ari.de('hangup').length, 0);
});

test('hora_atual devolve HH:MM no fuso de São Paulo', async () => {
  const t = await atendida();
  const r = await t.motores[0].opcoes.aoFerramenta({ nome: 'hora_atual', id: 'x', args: {} });
  // Por extenso e marcado como já convertido: o modelo convertia "19:45" para outro fuso por conta própria.
  assert.deepEqual(r, { hora: '10:05', por_extenso: 'dez horas e cinco minutos', fuso: 'horário de Brasília (já convertido)' });
});

test('visitante desliga: motor encerrado, mídia fechada, canal IA derrubado', async () => {
  const t = await atendida();
  t.ari.fim('fac1');
  t.ari.fim('fac1'); // StasisEnd + ChannelDestroyed
  await t.servico.ocioso();
  await tick();
  await tick();
  assert.equal(t.motores[0].encerrado, 1);
  assert.equal(t.midias[0].fechada, 1);
  assert.ok(t.ari.de('hangup').some((o) => o[1] === 'prestare-ia-prova-abc'));
  assert.ok(t.ari.de('hangup').some((o) => o[1] === 'prestare-ia-ralo-abc'), 'canal mudo de apoio também cai');
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p1']]);
  // A ponte é desfeita antes de qualquer canal cair: o facial nunca fica numa ponte de 2 com um canal só de áudio.
  const destruir = t.ari.ops.findIndex((o) => o[0] === 'destruirPonte');
  const primeiroHangup = t.ari.ops.findIndex((o) => o[0] === 'hangup');
  assert.ok(destruir >= 0 && destruir < primeiroHangup, 'destruirPonte antes dos hangups');
  assert.equal(t.prova.ativas(), 0);
  assert.equal(t.temporizador.ativos.size, 0, 'teto de 180 s cancelado');
  // StasisEnd tardio do canal da IA: sem dono e sem efeito.
  t.ari.fim('prestare-ia-prova-abc');
  await t.servico.ocioso();
  assert.equal(t.motores[0].encerrado, 1);
});

test('180 s: tudo encerrado, inclusive o visitante', async () => {
  const t = await atendida();
  t.temporizador.disparar(180_000);
  await tick();
  await tick();
  assert.equal(t.motores[0].encerrado, 1);
  assert.equal(t.midias[0].fechada, 1);
  const desligados = t.ari.de('hangup').map((o) => o[1]);
  assert.ok(desligados.includes('fac1'));
  assert.ok(desligados.includes('prestare-ia-prova-abc'));
  assert.equal(t.prova.ativas(), 0);
});

test('motor caiu com erro: encerra tudo', async () => {
  const t = await atendida();
  t.motores[0].opcoes.aoFim({ motivo: 'erro', erro: new Error('stream caiu') });
  await tick();
  await tick();
  assert.equal(t.midias[0].fechada, 1);
  assert.ok(t.ari.de('hangup').some((o) => o[1] === 'fac1'));
});

test('linha [ia-prova] fim com latências, uso e custo', async () => {
  const t = await atendida('fac-12', '9990');
  const m = t.motores[0];
  const midia = t.midias[0];
  // Cumprimento inicial: sem fala do visitante, não conta como turno.
  m.opcoes.aoAudio(Buffer.alloc(640));
  // Turno 1: visitante para de falar em t0, transcrição FINAL em t0+300, áudio em t0+900.
  const t0 = t.relogio.agora + 5000;
  midia.fala = t0;
  t.relogio.agora = t0 + 300;
  m.opcoes.aoTexto({ papel: 'USER', texto: 'que horas são?', final: true });
  t.relogio.agora = t0 + 900;
  m.opcoes.aoAudio(Buffer.alloc(640));
  t.relogio.agora = t0 + 950;
  m.opcoes.aoAudio(Buffer.alloc(640)); // mesmo turno: não mede de novo
  m.opcoes.aoTexto({ papel: 'ASSISTANT', texto: 'São dez e cinco.', final: true });
  m.opcoes.aoUso({ falaEntrada: 1_000_000, falaSaida: 0, textoEntrada: 0, textoSaida: 0 });
  m.opcoes.aoUso({ falaEntrada: 0, falaSaida: 500_000, textoEntrada: 0, textoSaida: 0 });
  // Encerra 60 s depois do início.
  t.relogio.agora = Date.UTC(2026, 10, 28, 13, 6, 0);
  t.ari.fim('fac1');
  await t.servico.ocioso();
  await tick();
  await tick();
  const linha = t.log.linhas.find(([, l]) => l.startsWith('[ia-prova] fim '));
  assert.ok(linha, 'linha de fim logada');
  const dados = JSON.parse(linha[1].slice('[ia-prova] fim '.length));
  assert.equal(dados.modelo, 'amazon.nova-2-5-sonic');
  assert.equal(dados.duracao_s, 60);
  assert.equal(dados.turnos, 1);
  assert.deepEqual(dados.latencia_ms, { p50: 900, p90: 900, max: 900 });
  assert.deepEqual(dados.latencia_modelo_ms, { p50: 600 });
  assert.deepEqual(dados.uso, { falaEntrada: 1_000_000, falaSaida: 500_000, textoEntrada: 0, textoSaida: 0 });
  assert.equal(dados.custo_usd, 9); // 1M × 3 + 0,5M × 12
  assert.equal(dados.custo_usd_min, 9);
  // A transcrição só vai ao log.
  assert.ok(t.log.linhas.some(([, l]) => l.includes('que horas são?')));
});

// C07 (12/12): a prova registrava a fala crua no journald (sem prazo) — CPF e telefone ditos ficavam lá.
test('prova: a fala vai ao log mascarada (documento e telefone saem)', async () => {
  const t = await atendida('fac-12', '9990');
  const m = t.motores[0];
  m.opcoes.aoTexto({ papel: 'USER', texto: 'meu cpf é 529.982.247-25 e o telefone 17 99660 8148', final: true });
  const linha = t.log.linhas.find(([, l]) => l.startsWith('[ia-prova] visitante:'));
  assert.ok(linha, 'fala logada');
  assert.doesNotMatch(linha[1], /529|8148/);
  assert.match(linha[1], /\[removido\]/);
});

test('visitante desliga no meio da montagem: canal IA criado depois é derrubado, nada fica aberto', async () => {
  const t = montar();
  let liberar;
  t.ari.midiaExterna = async (o) => {
    t.ari.ops.push(['midiaExterna', o]);
    await new Promise((r) => { liberar = r; });
  };
  t.ari.iniciar('fac1', ['facial', 'fac-12', '9990']);
  await tick();
  await tick();
  assert.equal(typeof liberar, 'function', 'parou no externalMedia');
  t.ari.fim('fac1');
  await tick();
  liberar();
  await t.servico.ocioso();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(t.motores.length, 0, 'motor nem chegou a abrir');
  assert.equal(t.midias[0].fechada >= 1, true);
  assert.ok(t.ari.de('hangup').some((o) => o[1] === 'prestare-ia-prova-abc'));
  assert.equal(t.ari.de('criarPonte').length, 0);
  assert.equal(t.prova.ativas(), 0);
});

test('Bedrock recusa no início (iniciar rejeita): encerra tudo, sem recurso aberto', async () => {
  const t = montar({ motorFalha: new Error('AccessDeniedException') });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '9990']);
  await t.servico.ocioso();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(t.api.chamadas.length, 0);
  assert.equal(t.midias[0].fechada >= 1, true, 'mídia fechada');
  const desligados = t.ari.de('hangup').map((o) => o[1]);
  assert.ok(desligados.includes('prestare-ia-prova-abc'), 'canal IA derrubado');
  assert.ok(desligados.includes('fac1'), 'visitante desligado');
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p1']]);
  assert.equal(t.prova.ativas(), 0);
  assert.equal(t.temporizador.ativos.size, 0, 'teto cancelado');
  assert.equal(t.midias[0].receber, null, 'áudio do portão nunca ligado ao motor');
  assert.ok(t.log.linhas.some(([, l]) => l.startsWith('[ia-prova] fim ')));
  assert.ok(t.log.linhas.some(([n, l]) => n === 'warn' && l.includes('AccessDeniedException')));
});

test('queda da ARI durante a prova (sem StasisEnd, comandos falhando): o teto encerra e limpa', async () => {
  const t = await atendida();
  // ARI caiu: nenhum evento chega e todo comando rejeita.
  for (const nome of ['hangup', 'destruirPonte', 'answer', 'criarPonte']) {
    t.ari[nome] = async () => { throw new Error('ARI fora'); };
  }
  t.temporizador.disparar(180_000);
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(t.motores[0].encerrado, 1);
  assert.equal(t.midias[0].fechada, 1);
  assert.equal(t.prova.ativas(), 0);
  assert.ok(t.log.linhas.some(([, l]) => l.startsWith('[ia-prova] fim ')));
  // Se o StasisEnd chegar depois da reconexão, não há dono nem efeito.
  t.ari.fim('fac1');
  t.ari.fim('prestare-ia-prova-abc');
  await t.servico.ocioso();
  assert.equal(t.motores[0].encerrado, 1);
});

test('visitante desliga durante o externalMedia e o pedido depois falha: o canal que pode ter nascido é derrubado', async () => {
  const t = montar();
  let falhar;
  t.ari.midiaExterna = async (o) => {
    t.ari.ops.push(['midiaExterna', o]);
    await new Promise((_r, rej) => { falhar = rej; });
  };
  t.ari.iniciar('fac1', ['facial', 'fac-12', '9990']);
  await tick();
  await tick();
  t.ari.fim('fac1'); // encerrar roda com o canal da IA ainda pendente
  await tick();
  falhar(new Error('timeout da ARI')); // a resposta se perdeu: o canal pode existir
  await t.servico.ocioso();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.ok(t.ari.de('hangup').some((o) => o[1] === 'prestare-ia-prova-abc'), 'derrubado na rodada do catch');
  assert.equal(t.prova.ativas(), 0);
});

// 12/12 (revisão da integração): o C09 mudou o AVISO_GRAVACAO (com a imagem da câmera) e a prova de voz
// mantinha a cópia antiga; o aviso agora vem de um lugar só (prompt.js).
test('prova de voz: a primeira fala é o AVISO_GRAVACAO do prompt.js (com a imagem da câmera)', async () => {
  const { PROMPT_PROVA } = await import('../src/ia/prova.js');
  const { AVISO_GRAVACAO } = await import('../src/ia/prompt.js');
  assert.ok(PROMPT_PROVA.includes(`"${AVISO_GRAVACAO}"`), PROMPT_PROVA);
  assert.match(PROMPT_PROVA, /imagem da câmera/);
});
