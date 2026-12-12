// Serviço + agente da portaria virtual de ponta a ponta, com ARI, motor de voz,
// mídia e API falsos (nada vai à AWS nem à API real).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarServico } from '../src/servico.js';
import { criarAgente } from '../src/ia/agente.js';
import { assinarTokenVoz } from '../src/token.js';
import { criarMotorFalso } from './apoio/motor-falso.js';

const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
const tick = () => new Promise((r) => setImmediate(r));
const assentar = async (n = 10) => { for (let i = 0; i < n; i += 1) await tick(); };

function logFalso() {
  const linhas = [];
  const reg = (nivel) => (m) => linhas.push([nivel, String(m)]);
  return { linhas, info: reg('info'), warn: reg('warn'), error: reg('error') };
}

// Relógio e temporizador falsos: `avancar(ms)` dispara, em ordem, o que vencer.
function tempoFalso(inicio = 1_800_000_000_000) {
  let agora = inicio;
  let seq = 0;
  const ativos = new Map();
  const relogio = () => agora;
  const temporizador = {
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, em: agora + Math.max(0, ms) }); return seq; },
    cancelar(h) { ativos.delete(h); },
  };
  async function avancar(ms) {
    const alvo = agora + ms;
    for (;;) {
      let prox = null;
      for (const [h, t] of ativos) {
        if (t.em <= alvo && (!prox || t.em < prox[1].em || (t.em === prox[1].em && h < prox[0]))) prox = [h, t];
      }
      if (!prox) break;
      ativos.delete(prox[0]);
      agora = Math.max(agora, prox[1].em);
      prox[1].fn();
      await assentar(4);
    }
    agora = alvo;
    await assentar();
  }
  return { relogio, temporizador, avancar, ativos };
}

// Mídia falsa: a fila "toca" no relógio falso (32 bytes por ms).
function midiaFalsa(relogio) {
  let filaAte = 0;
  const m = {
    porta: 41000,
    formato: 'ulaw',
    fechada: 0,
    aoAudio() {},
    tocar(pcm) { filaAte = Math.max(relogio(), filaAte) + pcm.length / 32; },
    limpar() { filaAte = relogio(); },
    filaMs: () => Math.max(0, filaAte - relogio()),
    ultimaFalaEm: () => null,
    async fechar() { m.fechada += 1; },
  };
  return m;
}

function ariFalso() {
  const ops = [];
  let ini = null;
  let fim = null;
  let pontes = 0;
  const ari = {
    ops,
    aoIniciar(fn) { ini = fn; },
    aoFim(fn) { fim = fn; },
    async ring(c) { ops.push(['ring', c]); },
    async answer(c) { ops.push(['answer', c]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async criarPonte() { pontes += 1; ops.push(['criarPonte', `p${pontes}`]); return `p${pontes}`; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async removerDaPonte(p, canais) { ops.push(['removerDaPonte', p, canais]); },
    async definirVideo(p, c) { ops.push(['definirVideo', p, c]); },
    async tocarNaPonte(p, media) { ops.push(['tocarNaPonte', p, media]); },
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async midiaExterna(o) { ops.push(['midiaExterna', o.canal]); },
    async originar(o) { ops.push(['originar', o]); },
    async enviarDtmf(c, d) { ops.push(['enviarDtmf', c, d]); },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
    desligados: () => ops.filter((o) => o[0] === 'hangup').map((o) => o[1]),
  };
  return ari;
}

const CONTEXTO = {
  condominio: 'Residencial Boa Vista',
  portao: 'Portão social',
  tipo: 'facial_unidade',
  unidade: 'A 106',
  motivo: 'nao_atendeu',
  instrucao_entregas: null,
};

function apiFalsa(over = {}) {
  const chamadas = [];
  const reg = (...c) => chamadas.push(c);
  const api = {
    chamadas,
    proximoId: 77,
    proximoToque: 'ia',
    proximoPortaria: 'ia',
    tipo: 'facial_unidade',
    estado: 'chamando',
    de: (nome) => chamadas.filter((c) => c[0] === nome),
    eventos: () => chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]),
    async novaChamada(conta, numero) {
      reg('novaChamada', conta, numero);
      return { ok: true, id: api.proximoId++, toque_s: 30, monitores: [] };
    },
    async chamada(id) {
      reg('chamada', id);
      return { id, tipo: api.tipo, estado: api.estado, toque_s: 30, toque_portaria_s: 45, monitores: [] };
    },
    async evento(id, ev) {
      reg('evento', id, ev);
      if (ev.evento === 'toque_esgotado') return { proximo: api.proximoToque };
      if (ev.evento === 'portaria_esgotada') return { proximo: api.proximoPortaria };
      return { ok: true };
    },
    async iaContexto(id) { reg('iaContexto', id); return { ...CONTEXTO }; },
    async iaChamar(id) { reg('iaChamar', id); return { ok: true, toque_s: 30 }; },
    async iaFim(id, r) { reg('iaFim', id, r); return { ok: true }; },
    ...over,
  };
  return api;
}

function montar({ ativa = true, maxSessoes = 10, maxPorCondominio = undefined, api = apiFalsa(), roteiro = {}, escuta = null } = {}) {
  const tempo = tempoFalso();
  const ari = ariFalso();
  const log = logFalso();
  const motores = [];
  const midias = [];
  let n = 0;
  const modos = [];
  const criarAgenteIa = ({ registrarCanal, modo }) => (modos.push(modo ?? 'normal'), criarAgente({
    ari,
    api,
    motorPara: () => { const m = criarMotorFalso(roteiro); motores.push(m); return m; },
    abrirMidia: async () => { const m = midiaFalsa(tempo.relogio); midias.push(m); return m; },
    temporizador: tempo.temporizador,
    relogio: tempo.relogio,
    log,
    config: { modelo: 'amazon.nova-2-5-sonic', voz: 'carolina', sensibilidade: 'MEDIUM', modo },
    registrarCanal,
    uuid: () => `u${++n}`,
  }));
  const servico = criarServico({
    ari,
    api,
    segredo: SEGREDO,
    relogio: tempo.relogio,
    temporizador: tempo.temporizador,
    log,
    ia: { ativa, maxSessoes, maxPorCondominio, criarAgente: criarAgenteIa },
    escuta,
  });
  // Sessões abertas: motor, mídia e agentes ativos no serviço.
  const sessoesAbertas = () =>
    motores.filter((m) => m.opcoes && !m.fim).length
    + midias.filter((m) => !m.fechada).length
    + servico.ativasIa();
  const token = (claims) => assinarTokenVoz({ nome: 'X', ...claims }, SEGREDO, Math.floor(tempo.relogio() / 1000));
  return { tempo, ari, api, log, motores, midias, servico, sessoesAbertas, token, modos };
}

/** Facial disca, o toque esgota, a API manda para a IA e o facial entra na ponte (600 ms depois do answer). */
async function ateIa(t, { canal = 'fac1' } = {}) {
  t.ari.iniciar(canal, ['facial', 'fac-12', '106']);
  await assentar();
  await t.tempo.avancar(30_000);
  await assentar();
  await t.tempo.avancar(1000);
}

const encerradas = (api) => api.eventos().filter((e) => e.evento === 'encerrada');

test('fluxo completo: toque esgota → ia → visitante conversa → encerrar → iaFim + encerrada atendida_ia, sessoesAbertas 0', async () => {
  const t = montar();
  await ateIa(t);
  assert.deepEqual(t.api.eventos()[0], { evento: 'toque_esgotado' });
  assert.equal(t.motores.length, 1, 'abriu o motor');
  assert.equal(t.sessoesAbertas(), 4, 'motor, mídias da IA e do canal mudo, sessão');
  assert.equal(t.servico.ativasIa(), 1);
  assert.ok(t.ari.de('answer').some((o) => o[1] === 'fac1'), 'atendeu o facial');
  // Nunca a ponte de 2 com o facial (bancada de 28/11): IA e canal mudo primeiro, o facial por último.
  assert.deepEqual(t.ari.de('adicionarNaPonte'), [
    ['adicionarNaPonte', 'p1', ['prestare-ia-u1', 'prestare-ia-ralo-u2']],
    ['adicionarNaPonte', 'p1', ['fac1']],
  ]);
  assert.deepEqual(t.ari.de('definirVideo'), [['definirVideo', 'p1', 'fac1']]);
  // O facial só entrou 600 ms depois do answer.
  const answer = t.ari.ops.findIndex((o) => o[0] === 'answer' && o[1] === 'fac1');
  assert.ok(answer < t.ari.ops.findIndex((o) => o[0] === 'adicionarNaPonte' && o[2][0] === 'fac1'));

  const m = t.motores[0];
  m.falarIa('Portaria virtual Prestare. Boa tarde!', 2000);
  m.falarUsuario('Sou o Carlos, vim entregar uma encomenda.');
  m.falarIa('Vou avisar o morador.', 1500);
  await t.tempo.avancar(2000);
  assert.deepEqual(await m.chamarFerramenta('encerrar', { resumo: 'Carlos, entrega.', classificacao: 'normal' }), { ok: true });
  await t.tempo.avancar(10_000);
  await t.servico.ocioso();

  const fins = t.api.de('iaFim');
  assert.equal(fins.length, 1);
  assert.equal(fins[0][2].motivo_fim, 'ia');
  assert.equal(fins[0][2].resumo, 'Carlos, entrega.');
  const enc = encerradas(t.api);
  assert.equal(enc.length, 1);
  assert.equal(enc[0].resultado, 'atendida_ia');
  assert.ok(enc[0].duracao_s >= 5);
  assert.equal(t.sessoesAbertas(), 0);
  assert.equal(t.servico.ativas(), 0);
  assert.ok(t.ari.desligados().includes('fac1'));
  assert.ok(t.ari.desligados().includes('prestare-ia-u1'));
  assert.ok(t.ari.desligados().includes('prestare-ia-ralo-u2'));
  // Saída: o facial sai da ponte antes de a IA e o canal mudo caírem; o serviço desfaz a ponte vazia.
  const tirar = t.ari.ops.findIndex((o) => o[0] === 'removerDaPonte' && o[2][0] === 'fac1');
  assert.ok(tirar >= 0 && tirar < t.ari.ops.findIndex((o) => o[0] === 'hangup' && o[1] === 'prestare-ia-u1'));
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p1']]);
  assert.equal(t.ari.de('enviarDtmf').length, 0, 'a IA não abre o portão');
  assert.equal(t.ari.de('tocar').filter((o) => /indisponivel|ninguem/.test(o[2])).length, 0);
});

test('erro do motor na abertura → som indisponível + encerrada nao_atendida', async () => {
  const t = montar({ roteiro: { falharInicio: new Error('AccessDenied') } });
  await ateIa(t);
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.equal(t.sessoesAbertas(), 0);
  assert.equal(t.servico.ativas(), 0);
  assert.ok(t.ari.desligados().includes('fac1'));
});

test('VOZ_IA_ATIVA=0 → mesma saída sem abrir motor', async () => {
  const t = montar({ ativa: false });
  await ateIa(t);
  await t.servico.ocioso();
  assert.equal(t.motores.length, 0);
  assert.equal(t.midias.length, 0);
  assert.equal(t.api.de('iaContexto').length, 0);
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.ok(t.log.linhas.some(([, l]) => l.includes('[ia] recusada: desligada')));
  assert.equal(t.servico.ativas(), 0);
});

test('VOZ_IA_ATIVA=0 → portaria esgotada não pergunta à API e encerra como hoje', async () => {
  const t = montar({ ativa: false });
  t.api.proximoToque = 'portaria';
  await ateIa(t);
  await t.tempo.avancar(45_000);
  await t.servico.ocioso();
  assert.deepEqual(t.api.eventos().map((e) => e.evento), ['toque_esgotado', 'encerrada']);
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/ninguem-atendeu']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.motores.length, 0);
});

test('portaria esgotada com IA ligada pergunta à API e vai para a IA', async () => {
  const t = montar();
  t.api.proximoToque = 'portaria';
  await ateIa(t);
  assert.equal(t.motores.length, 0);
  await t.tempo.avancar(45_000);
  assert.deepEqual(t.api.eventos().map((e) => e.evento), ['toque_esgotado', 'portaria_esgotada']);
  assert.equal(t.motores.length, 1);
  assert.equal(t.servico.ativasIa(), 1);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('portaria esgotada e API fora → encerra com a mensagem de sempre', async () => {
  const api = apiFalsa();
  const original = api.evento;
  api.evento = async (id, ev) => {
    if (ev.evento === 'portaria_esgotada') throw new Error('fora');
    return original(id, ev);
  };
  const t = montar({ api });
  api.proximoToque = 'portaria';
  await ateIa(t);
  await t.tempo.avancar(45_000);
  await t.servico.ocioso();
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/ninguem-atendeu']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
});

test('lotado → recusa', async () => {
  const t = montar({ maxSessoes: 1 });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  t.ari.iniciar('fac2', ['facial', 'fac-13', '107']);
  await assentar();
  await t.tempo.avancar(30_000); // os dois toques esgotam juntos; a 77 pega a única sessão
  await assentar();
  assert.equal(t.motores.length, 1, 'a segunda não abre motor');
  assert.ok(t.log.linhas.some(([, l]) => l.includes('[ia] recusada: lotada')));
  assert.deepEqual(t.ari.de('tocar').filter((o) => o[1] === 'fac2').at(-1), ['tocar', 'fac2', 'sound:prestare/portaria-virtual-indisponivel']);
  const enc = t.api.chamadas.filter((c) => c[0] === 'evento' && c[2].evento === 'encerrada');
  assert.deepEqual(enc.map((c) => [c[1], c[2].resultado]), [[78, 'nao_atendida']]);
  assert.equal(t.servico.ativasIa(), 1, 'a primeira continua');
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('origem desliga em ia → agente encerra com motivo origem e resultado atendida_ia', async () => {
  const t = montar();
  await ateIa(t);
  await t.tempo.avancar(4000);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'origem');
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_ia');
  assert.equal(t.sessoesAbertas(), 0);
  assert.equal(t.servico.ativas(), 0);
});

test('origem desliga enquanto a IA abre: nada fica aberto', async () => {
  const t = montar({ roteiro: { travarInicio: true } });
  await ateIa(t);
  assert.equal(t.motores.length, 1);
  t.ari.fim('fac1');
  await assentar();
  t.motores[0].liberarInicio();
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api).length, 1);
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_ia');
  assert.equal(t.sessoesAbertas(), 0);
  assert.equal(t.ari.de('criarPonte').length, t.ari.de('destruirPonte').length, 'nenhuma ponte sobra');
});

test('chamar morador → morador entra → IA sai da ponte, facial e morador seguem, resultado atendida_morador', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  // Antes de ser chamado o morador é recusado.
  t.ari.iniciar('app0', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.deepEqual(t.ari.de('hangup').find((o) => o[1] === 'app0'), ['hangup', 'app0', 'busy']);

  assert.deepEqual(await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: true, toque_s: 30 });
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.ok(t.ari.de('answer').some((o) => o[1] === 'app1'));
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'p1', ['app1']]);
  assert.deepEqual(t.api.eventos().find((e) => e.evento === 'atendida'), { evento: 'atendida', papel: 'morador', uid: 42 });
  assert.equal(m.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');

  m.falarIa('Está aqui o Carlos, entregador. Até logo!', 2000);
  await t.tempo.avancar(4000);
  // Ordem da saída com morador: o morador já entrou (4 na ponte); IA e canal mudo saem juntos; o facial
  // fica numa ponte de 2 só com o morador.
  const morador = t.ari.ops.findIndex((o) => o[0] === 'adicionarNaPonte' && o[2][0] === 'app1');
  const saida = t.ari.ops.findIndex((o) => o[0] === 'removerDaPonte');
  assert.ok(morador >= 0 && saida > morador, 'o morador entra antes de a IA sair');
  assert.deepEqual(t.ari.de('removerDaPonte'), [['removerDaPonte', 'p1', ['prestare-ia-u1', 'prestare-ia-ralo-u2']]]);
  assert.ok(t.ari.desligados().includes('prestare-ia-ralo-u2'));
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'morador');
  assert.equal(t.sessoesAbertas(), 0, 'a IA saiu');
  assert.ok(!t.ari.desligados().includes('fac1'), 'facial segue');
  assert.ok(!t.ari.desligados().includes('app1'), 'morador segue');
  // Troca de ponte: facial e morador vão para uma ponte nova de 2 (keyframe do vídeo) e a antiga é destruída.
  assert.deepEqual(t.ari.de('criarPonte'), [['criarPonte', 'p1'], ['criarPonte', 'p2']]);
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'p2', ['fac1', 'app1']]);
  assert.deepEqual(t.ari.de('definirVideo').at(-1), ['definirVideo', 'p2', 'fac1']);
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p1']]);
  const iSaida = t.ari.ops.findIndex((o) => o[0] === 'removerDaPonte');
  const iNova = t.ari.ops.findIndex((o) => o[0] === 'criarPonte' && o[1] === 'p2');
  assert.ok(iNova > iSaida, 'a ponte nova só depois de a IA e o canal mudo saírem');
  assert.ok(t.log.linhas.some(([, m]) => m.includes('[chamada 77] morador da IA movido para ponte nova')));
  assert.equal(encerradas(t.api).length, 0, 'a conversa continua');

  await t.tempo.avancar(30_000);
  assert.equal(encerradas(t.api).length, 0, 'toque do morador não esgota depois de atendida');
  t.ari.fim('app1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_morador');
  assert.ok(t.ari.desligados().includes('fac1'));
  assert.deepEqual(t.ari.de('destruirPonte'), [['destruirPonte', 'p1'], ['destruirPonte', 'p2']]);
  assert.equal(t.servico.ativas(), 0);
});

test('IA chamou o morador e ele atende: a escuta do facial só inicia depois de a IA sair da ponte, e para ao fim', async () => {
  const iniciadas = [];
  const paradas = [];
  const escuta = {
    ativa: true,
    max: 5,
    criarEscuta: () => ({
      async iniciar(o) { iniciadas.push([o, t.ari.de('removerDaPonte').length, t.ari.de('destruirPonte').length]); return { ok: true }; },
      async parar(m) { paradas.push(m); },
      ativa: () => true,
    }),
  };
  const t = montar({ escuta });
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.deepEqual(iniciadas, [], 'a IA ainda está na ponte: a escuta espera');
  m.falarIa('Está aqui o Carlos, entregador. Até logo!', 2000);
  await t.tempo.avancar(4000);
  await assentar();
  assert.equal(t.ari.de('removerDaPonte').length, 1, 'a IA saiu');
  assert.deepEqual(iniciadas, [[{ idChamada: 77, canalOrigem: 'fac1' }, 1, 1]], 'escuta iniciou depois da saída da IA e da troca de ponte (a antiga já destruída)');
  t.ari.fim('app1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.deepEqual(paradas, ['chamada']);
});

test('morador atende e a chamada acaba antes de a IA sair: a escuta nem inicia', async () => {
  const iniciadas = [];
  const escuta = {
    ativa: true,
    max: 5,
    criarEscuta: () => ({ async iniciar(o) { iniciadas.push(o); return { ok: true }; }, async parar() {}, ativa: () => true }),
  };
  const t = montar({ escuta });
  await ateIa(t);
  await t.motores[0].chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  await t.tempo.avancar(10_000);
  assert.deepEqual(iniciadas, []);
});

test('morador chamado não atende: aviso à IA e evento ia_toque_esgotado; depois disso não entra', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(34_000);
  const naoAtendeu = () => m.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.'));
  assert.equal(naoAtendeu().length, 0, 'folga de 5 s depois do toque');
  await t.tempo.avancar(1_000);
  // Bancada 29/11 (noite 2): a conversa segue com a IA, orientada a oferecer o aviso pelo app.
  assert.equal(naoAtendeu().length, 1);
  assert.match(naoAtendeu()[0], /ofereça avisar pelo aplicativo/);
  assert.ok(t.api.eventos().some((e) => e.evento === 'ia_toque_esgotado'));
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.deepEqual(t.ari.de('hangup').find((o) => o[1] === 'app1'), ['hangup', 'app1', 'busy']);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('IA encerra com o morador ainda tocando: o toque é cancelado e o morador não entra mais', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await m.chamarFerramenta('encerrar', { resumo: 'Visitante desistiu.', classificacao: 'normal' });
  await t.tempo.avancar(10_000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_ia');
  await t.tempo.avancar(30_000);
  assert.ok(!t.api.eventos().some((e) => e.evento === 'ia_toque_esgotado'), 'toque do morador cancelado');
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.ok(t.ari.desligados().includes('app1'));
  assert.equal(t.sessoesAbertas(), 0);
});

test('ARI reconecta sem os canais → agente encerrado com erro', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(t.servico.conferirCanais(new Set()), 1);
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.equal(encerradas(t.api)[0].resultado, 'falha');
  assert.equal(t.sessoesAbertas(), 0);
  assert.equal(t.servico.ativas(), 0);
});

test('ARI reconecta sem o canal da IA (facial vivo) → agente encerra com erro e o visitante ouve o indisponível', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(t.servico.conferirCanais(new Set(['fac1'])), 1);
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.sessoesAbertas(), 0);
});

test('ARI reconecta sem o canal mudo de apoio (facial e IA vivos) → agente encerra com erro', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(t.servico.conferirCanais(new Set(['fac1', 'prestare-ia-u1'])), 1);
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.sessoesAbertas(), 0);
});

test('ARI reconecta com todos os canais: a IA segue', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(t.servico.conferirCanais(new Set(['fac1', 'prestare-ia-u1', 'prestare-ia-ralo-u2'])), 0);
  assert.equal(t.servico.ativasIa(), 1);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('StasisStart do canal IA não derruba nada; StasisEnd dele encerra o agente com erro', async () => {
  const t = montar();
  await ateIa(t);
  const antes = t.ari.ops.length;
  t.ari.iniciar('prestare-ia-u1', []);
  await assentar();
  assert.equal(t.ari.ops.slice(antes).filter((o) => o[0] === 'hangup').length, 0);
  assert.equal(t.servico.ativasIa(), 1);
  t.ari.fim('prestare-ia-u1');
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.sessoesAbertas(), 0);
  assert.ok(t.ari.desligados().includes('fac1'));
});

test('saída por erro: o som de indisponível toca com o facial fora da ponte e o canal mudo derrubado', async () => {
  const t = montar();
  await ateIa(t);
  t.motores[0].falhar(new Error('ModelStreamErrorException'));
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  const ops = t.ari.ops;
  const tirar = ops.findIndex((o) => o[0] === 'removerDaPonte' && o[2][0] === 'fac1');
  const som = ops.findIndex((o) => o[0] === 'tocar' && /indisponivel/.test(o[2]));
  const ralo = ops.findIndex((o) => o[0] === 'hangup' && o[1] === 'prestare-ia-ralo-u2');
  const ia = ops.findIndex((o) => o[0] === 'hangup' && o[1] === 'prestare-ia-u1');
  assert.ok(tirar >= 0, 'o facial sai da ponte');
  assert.ok(ralo > tirar && ia > tirar, 'IA e canal mudo só caem com o facial fora da ponte');
  assert.ok(som > tirar && som > ralo && som > ia, 'o som toca no facial já fora da ponte');
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.sessoesAbertas(), 0);
});

test('dtmf em ia vai ao facial', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(await t.servico.dtmf(77, '#1'), true);
  assert.deepEqual(t.ari.de('enviarDtmf'), [['enviarDtmf', 'fac1', '#1']]);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('facial_portaria com estado ia na resposta da API nasce falando com a IA', async () => {
  const api = apiFalsa();
  api.tipo = 'facial_portaria';
  api.estado = 'ia';
  const t = montar({ api });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '0']);
  await t.tempo.avancar(100);
  assert.equal(t.motores.length, 1);
  assert.equal(t.servico.ativasIa(), 1);
  assert.equal(t.ari.de('ring').length, 1);
  await t.tempo.avancar(45_000);
  assert.ok(!t.api.eventos().some((e) => e.evento === 'portaria_esgotada'), 'toque da portaria cancelado');
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('controle: forcarIa leva a chamada para a IA; avisoIa chega ao agente', async () => {
  const t = montar();
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  assert.equal(t.servico.avisoIa(77, 'oi'), false, 'fora de ia');
  assert.equal(t.servico.forcarIa(77), true);
  await t.tempo.avancar(100);
  assert.equal(t.motores.length, 1);
  assert.equal(t.servico.avisoIa(77, 'x'), false, 'o agente ainda abre (o facial entra 600 ms depois do answer)');
  await t.tempo.avancar(900);
  assert.equal(t.servico.avisoIa(77, 'O morador autorizou e o portão foi aberto.'), true);
  assert.ok(t.motores[0].textos.includes('[sistema] O morador autorizou e o portão foi aberto.'));
  assert.equal(t.servico.avisoIa(99, 'x'), false);
  assert.equal(t.servico.forcarIa(99), false);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('forcarIa que chega antes de a API devolver o id vale quando a chamada aparece', async () => {
  const api = apiFalsa();
  let soltar;
  const original = api.novaChamada;
  api.novaChamada = async (...a) => { await new Promise((r) => { soltar = r; }); return original(...a); };
  const t = montar({ api });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  assert.equal(t.servico.forcarIa(77), true);
  soltar();
  await t.tempo.avancar(100);
  assert.equal(t.motores.length, 1);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('drenagem (12/12, C19): avisarIa manda o [sistema] a todas as conversas com a IA ativas (e a nenhuma outra)', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.iniciar('fac2', ['facial', 'fac-13', '107']); // tocando, fora da IA
  await assentar();
  assert.equal(t.servico.avisarIa('Falta um minuto. Conclua e encerre.'), 1);
  assert.ok(t.motores[0].textos.includes('[sistema] Falta um minuto. Conclua e encerre.'));
  assert.equal(t.motores.length, 1, 'a chamada que toca não abre IA por causa do aviso');
  t.ari.fim('fac1');
  t.ari.fim('fac2');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.servico.avisarIa('x'), 0);
});

test('desligamento (SIGTERM) com a IA no meio: agente encerra com erro e a chamada como falha', async () => {
  const t = montar();
  await ateIa(t);
  const fim = t.servico.encerrarTodasPorFalha({ tetoMs: 3000 });
  await t.tempo.avancar(5000);
  await fim;
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.equal(encerradas(t.api)[0].resultado, 'falha');
  assert.equal(t.sessoesAbertas(), 0);
});

test('encerrar pelo controle em ia: agente encerra com motivo controle', async () => {
  const t = montar();
  await ateIa(t);
  assert.equal(t.servico.encerrar(77), true);
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'controle');
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_ia');
  assert.equal(t.sessoesAbertas(), 0);
});

test('regressão: API sem IA (proximo portaria → encerrar) segue igual à Entrega 1', async () => {
  const t = montar();
  t.api.proximoToque = 'portaria';
  t.api.proximoPortaria = 'encerrar';
  await ateIa(t);
  await t.tempo.avancar(45_000);
  await t.servico.ocioso();
  assert.equal(t.motores.length, 0);
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/ninguem-atendeu']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
});

test('estado ia na resposta da criação (sem os dados da chamada) também nasce na IA', async () => {
  const api = apiFalsa({
    async novaChamada() { return { ok: true, id: 77, tipo: 'facial_portaria', estado: 'ia', toque_s: 0, monitores: [] }; },
    async chamada() { throw new Error('fora'); },
  });
  const t = montar({ api });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '0']);
  await t.tempo.avancar(100);
  assert.equal(t.servico.ativasIa(), 1);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('a espera do ACK conta do answer do facial: contexto lento da API não soma mais 600 ms', async () => {
  const api = apiFalsa();
  const t = montar({ api });
  api.iaContexto = (id) => new Promise((r) => {
    api.chamadas.push(['iaContexto', id]);
    t.tempo.temporizador.agendar(() => r({ ...CONTEXTO }), 800); // a API leva 0,8 s
  });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  await t.tempo.avancar(30_000); // toque esgota, answer, iniciar_ia
  await t.tempo.avancar(900); // contexto chegou aos 800 ms: o ACK (600 ms) já passou
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'p1', ['fac1']]);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('rede de segurança: canal prestare-ia-* sem dono que entra no Stasis é derrubado', async () => {
  const t = montar();
  await ateIa(t);
  t.ari.iniciar('prestare-ia-orfao', []);
  await assentar();
  assert.deepEqual(t.ari.de('hangup').filter((o) => o[1] === 'prestare-ia-orfao').length, 1);
  assert.ok(t.log.linhas.some(([n, l]) => n === 'warn' && l.includes('prestare-ia-orfao')));
  assert.equal(t.servico.ativasIa(), 1, 'a conversa em curso segue');
  assert.equal(t.ari.de('hangup').filter((o) => o[1] === 'prestare-ia-u1').length, 0);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('depois da reconexão da ARI: canais prestare-ia-* do Stasis sem dono são derrubados, os da conversa ficam', async () => {
  const t = montar();
  await ateIa(t);
  const n = await t.servico.derrubarCanaisIaOrfaos(['fac1', 'prestare-ia-u1', 'prestare-ia-ralo-u2', 'prestare-ia-velho', 'prestare-ia-ralo-velho']);
  assert.equal(n, 2);
  assert.deepEqual(t.ari.desligados().filter((c) => c.startsWith('prestare-ia-')).sort(), ['prestare-ia-ralo-velho', 'prestare-ia-velho']);
  assert.equal(t.servico.ativasIa(), 1);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('motor que não abre em 6 s: som de indisponível, nao_atendida e a vaga da IA liberada', async () => {
  const t = montar({ roteiro: { travarInicio: true }, maxSessoes: 1 });
  await ateIa(t);
  assert.equal(t.servico.ativasIa(), 1);
  await t.tempo.avancar(6000);
  await assentar();
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.equal(t.servico.ativasIa(), 0, 'vaga liberada');
  await t.servico.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
  assert.ok(t.log.linhas.some(([n, l]) => n === 'warn' && /não abriu em 6 s/.test(l)));
});

test('morador que toca em Atender no fim do toque entra (o INVITE chega dentro da folga de 5 s)', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }); // toque de 30 s
  await t.tempo.avancar(32_000); // tocou em Atender aos 29 s; o INVITE chegou aos 32 s
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.ok(!t.ari.de('hangup').some((o) => o[1] === 'app1'), 'não é recusado');
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'p1', ['app1']]);
  assert.ok(!m.textos.includes('[sistema] O morador não atendeu.'));
  assert.ok(!t.api.eventos().some((e) => e.evento === 'ia_toque_esgotado'));
  t.ari.fim('app1');
  await t.tempo.avancar(10_000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_morador');
});

// ------------------------------------------- Rodada 1: morador × agente terminando (I-1)

test('morador chamado cujo INVITE chega com o agente já terminando é recusado (o facial não fica sozinho)', async () => {
  const t = montar({ roteiro: { travarEncerrar: true } });
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  m.falhar(new Error('stream caiu')); // erro: o agente encerra (motor travado segura o liberar ~3 s)
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.deepEqual(t.ari.de('hangup').find((o) => o[1] === 'app1'), ['hangup', 'app1', 'busy']);
  assert.ok(!t.ari.de('adicionarNaPonte').some((o) => o[2][0] === 'app1'), 'o morador não entra numa ponte que o facial vai deixar');
  assert.ok(!t.api.eventos().some((e) => e.evento === 'atendida'));
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api)[0].resultado, 'nao_atendida');
  assert.deepEqual(t.ari.de('tocar').at(-1), ['tocar', 'fac1', 'sound:prestare/portaria-virtual-indisponivel']);
});

test('morador aceito no mesmo instante em que o agente termina: o facial fica na ponte com ele', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  m.falhar(new Error('stream caiu')); // no mesmo tique da entrada
  await t.tempo.avancar(5000);
  await t.servico.ocioso();
  assert.ok(!t.ari.de('removerDaPonte').some((o) => o[2].includes('fac1')), 'o facial nunca sai da ponte do morador');
  assert.ok(!t.ari.desligados().includes('fac1'));
  assert.ok(!t.ari.desligados().includes('app1'));
  t.ari.fim('app1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(encerradas(t.api)[0].resultado, 'atendida_morador');
});

test('agente termina entre aceitar o morador e o ponte_adicionar: IA e canal mudo só caem com o morador na ponte', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  let soltarAnswer;
  const answerOriginal = t.ari.answer;
  t.ari.answer = async (c) => {
    if (c === 'app1') await new Promise((r) => { soltarAnswer = r; }); // ICE/answer do morador demorando
    return answerOriginal(c);
  };
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  assert.equal(typeof soltarAnswer, 'function', 'aceito; parado no answer, antes do ponte_adicionar');
  m.falhar(new Error('stream caiu'));
  await t.tempo.avancar(1000);
  assert.ok(!t.ari.desligados().some((c) => c.startsWith('prestare-ia-')), 'espera o morador entrar');
  soltarAnswer();
  await t.tempo.avancar(1000);
  const ops = t.ari.ops;
  const morador = ops.findIndex((o) => o[0] === 'adicionarNaPonte' && o[2][0] === 'app1');
  const hangups = ops.map((o, i) => (o[0] === 'hangup' && String(o[1]).startsWith('prestare-ia-') ? i : -1)).filter((i) => i >= 0);
  assert.ok(morador >= 0);
  assert.equal(hangups.length, 2);
  assert.ok(hangups.every((i) => i > morador), 'facial nunca numa ponte de 2 com um canal só de áudio');
  assert.ok(!ops.some((o) => o[0] === 'removerDaPonte' && o[2].includes('fac1')));
  t.ari.fim('app1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('morador aceito mas o ponte_adicionar não acontece: IA e canal mudo caem no teto de 5 s', async () => {
  const t = montar();
  await ateIa(t);
  const m = t.motores[0];
  await m.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await assentar();
  t.ari.answer = async (c) => { if (c === 'app1') await new Promise(() => {}); };
  t.ari.iniciar('app1', ['entrar', t.token({ papel: 'morador', cid: 77, uid: 42 })]);
  await assentar();
  m.falhar(new Error('stream caiu'));
  await t.tempo.avancar(4000);
  assert.ok(!t.ari.desligados().some((c) => c.startsWith('prestare-ia-')));
  await t.tempo.avancar(2000);
  assert.equal(t.ari.desligados().filter((c) => c.startsWith('prestare-ia-')).length, 2);
});

// ------------------------------------------------------------------ R-emerg (30/11)

test('R-emerg: com 2 sessões, a 2ª chamada não pega a vaga reservada — porteiro online: vai para a portaria', async () => {
  const api = apiFalsa();
  const original = api.evento;
  api.evento = async (id, ev) => (ev.evento === 'ia_lotada' ? (await original(id, ev), { proximo: 'portaria' }) : original(id, ev));
  const t = montar({ api, maxSessoes: 2 });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  t.ari.iniciar('fac2', ['facial', 'fac-13', '107']);
  await assentar();
  await t.tempo.avancar(30_000);
  await assentar();
  assert.equal(t.motores.length, 1, 'só a primeira abre motor');
  assert.ok(t.api.eventos().some((e) => e.evento === 'ia_lotada'));
  assert.ok(t.log.linhas.some(([, l]) => l.includes('[ia] recusada: reservada')));
  assert.equal(encerradas(t.api).length, 0, 'a 2ª segue tocando na portaria');
  // O toque da portaria esgota: encerra sem voltar a perguntar pela IA.
  await t.tempo.avancar(45_000);
  await assentar();
  assert.equal(t.api.eventos().filter((e) => e.evento === 'portaria_esgotada').length, 0);
  const enc = t.api.chamadas.filter((c) => c[0] === 'evento' && c[2].evento === 'encerrada');
  assert.deepEqual(enc.filter((c) => c[1] === 78).map((c) => c[2].resultado), ['nao_atendida']);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

test('R-emerg: sem porteiro online, a vaga reservada atende no modo emergência', async () => {
  const t = montar({ maxSessoes: 2 });
  t.ari.iniciar('fac1', ['facial', 'fac-12', '106']);
  await assentar();
  t.ari.iniciar('fac2', ['facial', 'fac-13', '107']);
  await assentar();
  await t.tempo.avancar(30_000);
  await assentar();
  await t.tempo.avancar(1000);
  assert.deepEqual(t.modos, ['normal', 'emergencia']);
  assert.equal(t.motores.length, 2);
  assert.match(t.motores[1].opcoes.sistema, /Todos os atendimentos da portaria virtual estão ocupados agora/);
  t.ari.fim('fac1');
  t.ari.fim('fac2');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
});

// ------------------------------------------------------------------ C27 (12/12)

/** API falsa em que cada chamada vem de um condomínio (pelo id). */
function apiPorCondominio(condominioDoId) {
  const api = apiFalsa();
  const original = api.chamada;
  api.chamada = async (id) => ({ ...(await original(id)), id_condominio: condominioDoId(id) });
  return api;
}

async function discarTodos(t, contas) {
  contas.forEach((conta, i) => t.ari.iniciar(`fac${i + 1}`, ['facial', conta, `10${i + 1}`]));
  await assentar();
  await t.tempo.avancar(30_000);
  await assentar();
  await t.tempo.avancar(1000);
}

test('C27: um condomínio não passa do teto de sessões normais; os outros seguem atendidos pela IA', async () => {
  // 77, 78, 79 do condomínio 1; 80 do condomínio 2. Pool de 6, teto de 2 por condomínio.
  const api = apiPorCondominio((id) => (id <= 79 ? 1 : 2));
  const original = api.evento;
  api.evento = async (id, ev) => (ev.evento === 'ia_lotada' ? (await original(id, ev), { proximo: 'portaria' }) : original(id, ev));
  const t = montar({ api, maxSessoes: 6, maxPorCondominio: 2 });
  await discarTodos(t, ['fac-12', 'fac-13', 'fac-14', 'fac-20']);
  assert.deepEqual(t.modos, ['normal', 'normal', 'normal'], 'duas do condomínio 1 e a do condomínio 2');
  assert.ok(t.log.linhas.some(([, l]) => l.includes('[ia] recusada: condominio') && l.includes('chamada 79')));
  // A recusa segue o caminho de IA lotada daquele condomínio (porteiro online → portaria).
  assert.deepEqual(t.api.eventos().filter((e) => e.evento === 'ia_lotada').length, 1);
  assert.equal(t.servico.ativasIa(), 3);
  for (const k of ['fac1', 'fac2', 'fac3', 'fac4']) t.ari.fim(k);
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('C27: no teto do condomínio e sem porteiro, sobra uma vaga de emergência para ele; a seguinte ouve indisponível', async () => {
  const api = apiPorCondominio(() => 1);
  const t = montar({ api, maxSessoes: 10, maxPorCondominio: 2 });
  await discarTodos(t, ['fac-12', 'fac-13', 'fac-14', 'fac-15']);
  assert.deepEqual(t.modos, ['normal', 'normal', 'emergencia'], 'a 3ª no modo emergência, a 4ª não abre');
  assert.equal(t.servico.ativasIa(), 3);
  assert.deepEqual(t.ari.de('tocar').filter((o) => o[1] === 'fac4').at(-1), ['tocar', 'fac4', 'sound:prestare/portaria-virtual-indisponivel']);
  for (const k of ['fac1', 'fac2', 'fac3', 'fac4']) t.ari.fim(k);
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  assert.equal(t.sessoesAbertas(), 0);
});

test('C27: vaga liberada no condomínio volta a valer; sem id_condominio (API antiga) vale só o pool global', async () => {
  const api = apiPorCondominio(() => 1);
  const t = montar({ api, maxSessoes: 10, maxPorCondominio: 1 });
  await discarTodos(t, ['fac-12']);
  t.ari.fim('fac1');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();
  t.ari.iniciar('fac2', ['facial', 'fac-13', '107']);
  await assentar();
  await t.tempo.avancar(31_000);
  assert.deepEqual(t.modos, ['normal', 'normal']);
  t.ari.fim('fac2');
  await t.tempo.avancar(1000);
  await t.servico.ocioso();

  const t2 = montar({ maxSessoes: 10, maxPorCondominio: 1 }); // apiFalsa sem id_condominio
  await discarTodos(t2, ['fac-12', 'fac-13', 'fac-14']);
  assert.deepEqual(t2.modos, ['normal', 'normal', 'normal']);
  for (const k of ['fac1', 'fac2', 'fac3']) t2.ari.fim(k);
  await t2.tempo.avancar(1000);
  await t2.servico.ocioso();
});
