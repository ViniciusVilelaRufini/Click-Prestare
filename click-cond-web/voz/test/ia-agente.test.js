import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarAgente, TETO_CORTE_MS, TETO_CORTE_EMERGENCIA_MS } from '../src/ia/agente.js';
import { IA_FIM_S } from '../src/chamada.js';
import { FERRAMENTAS, criarExecutor } from '../src/ia/ferramentas.js';
import { AVISO_GRAVACAO } from '../src/ia/prompt.js';
import { VERSAO_PERGUNTAS_CONSENTIMENTO } from '../src/ia/consentimento.js';
import { criarMotorFalso } from './apoio/motor-falso.js';
import { tirarFoto } from './apoio/agente-teste.js';

// Integração (12/12): da 2ª argumentos_invalidos da mesma ferramenta vem a orientação da saída; aqui só o erro e o campo.
const semSaida = ({ orientacao: _saida, ...r }) => r;

const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));
const assentar = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };

// Relógio e temporizador falsos: `avancar(ms)` dispara, em ordem, o que vencer.
function tempoFalso(inicio = 1_000_000) {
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
      await assentar(3);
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
    limpezas: 0,
    receber: null,
    fala: null,
    enviados: 0, // quadros que "saíram" ao Asterisk (vigia de mídia)
    quadrosEnviados: () => m.enviados,
    aoAudio(fn) { m.receber = fn; },
    tocar(pcm) { filaAte = Math.max(relogio(), filaAte) + pcm.length / 32; },
    limpar() { m.limpezas += 1; filaAte = relogio(); },
    filaMs: () => Math.max(0, filaAte - relogio()),
    ultimaFalaEm: () => m.fala,
    async fechar() { m.fechada += 1; },
  };
  return m;
}

function ariFalso() {
  const ops = [];
  return {
    ops,
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async midiaExterna(o) { ops.push(['midiaExterna', o]); },
    async criarPonte() { ops.push(['criarPonte']); return 'ponte-ia'; },
    async adicionarNaPonte(p, canais) { ops.push(['adicionarNaPonte', p, canais]); },
    async removerDaPonte(p, canais) { ops.push(['removerDaPonte', p, canais]); },
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    de: (nome) => ops.filter((o) => o[0] === nome),
    indice: (nome) => ops.findIndex((o) => o[0] === nome),
  };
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
  const reg = (nome, ...args) => chamadas.push([nome, ...args]);
  const api = {
    chamadas,
    de: (nome) => chamadas.filter((c) => c[0] === nome),
    async iaContexto(id) { reg('iaContexto', id); return { ...CONTEXTO }; },
    async iaUnidade(id, texto, nome) { reg('iaUnidade', id, texto, ...(nome === undefined ? [] : [nome])); return { encontrada: true, rotulo: 'A 106', id_apartamento: 9 }; },
    async iaEsperado(id, nome) { reg('iaEsperado', id, nome); return { esperado: 'convite', nome: 'Carlos Souza', hora: '10:00' }; },
    async iaPedido(id, p) { reg('iaPedido', id, p); return { ok: true, estado: 'pendente', id_pedido: 5, alcance: 3 }; },
    async iaSituacao(id) { reg('iaSituacao', id); return { estado: 'negado', mensagem: 'Hoje não', portao_aberto: false, respondido_por_nome: 'Joaquim Pereira' }; },
    async iaChamar(id, p) { reg('iaChamar', id, ...(p === undefined ? [] : [p])); return { ok: true, toque_s: 30 }; },
    async iaResponsavel(id, p) { reg('iaResponsavel', id, p); return { ok: true, destino: 'responsavel', chamando: true, toque_s: 30 }; },
    async iaPergunta(id, q) { reg('iaPergunta', id, q); return { resposta: 'A piscina fecha às 22 h.', trechos: ['x'] }; },
    async iaAlerta(id, a) { reg('iaAlerta', id, a); return { ok: true }; },
    async iaFoto(id) { reg('iaFoto', id); return { ok: true, url: 'https://b/interfone/rosto/1.jpg' }; },
    async iaFim(id, r) { reg('iaFim', id, r); return { ok: true }; },
    ...over,
  };
  return api;
}

// `atendido`: há quantos ms o serviço atendeu o facial quando o agente começa (padrão: o ACK já passou).
async function montar({ roteiro = {}, api = apiFalsa(), registrar = null, inicio, atendido = 1000, config = {}, log = silencio } = {}) {
  const tempo = tempoFalso(inicio);
  const ari = ariFalso();
  const motor = criarMotorFalso(roteiro);
  const midias = [];
  const canaisRegistrados = new Map();
  const terminos = [];
  const chamadasMorador = [];
  const quemChamou = [];
  const agente = criarAgente({
    ari,
    api,
    motorPara: (modelo) => { motor.modelo = modelo; return motor; },
    abrirMidia: async () => { const m = midiaFalsa(tempo.relogio); midias.push(m); return m; },
    temporizador: tempo.temporizador,
    relogio: tempo.relogio,
    log,
    config: { modelo: 'amazon.nova-2-5-sonic', voz: 'carolina', sensibilidade: 'MEDIUM', ...config },
    registrarCanal: registrar ?? ((canal, aoCair) => {
      if (aoCair) canaisRegistrados.set(canal, aoCair);
      else canaisRegistrados.delete(canal);
    }),
    uuid: () => 'u1',
  });
  agente.aoTerminar((r) => terminos.push(r));
  agente.aoChamarMorador((t, quem) => { chamadasMorador.push(t); quemChamou.push(quem); });
  const t = { tempo, ari, api, motor, midias, agente, canaisRegistrados, terminos, chamadasMorador, quemChamou };
  t.iniciar = () => agente.iniciar({ idChamada: 42, canalOrigem: 'fac1', atendidoEm: tempo.relogio() - atendido });
  return t;
}

async function conversando(op) {
  const t = await montar(op);
  const r = await t.iniciar();
  assert.equal(r.ok, true);
  await assentar();
  return t;
}

// ------------------------------------------------------------------ iniciar

test('iniciar toca a espera no facial antes de juntar a IA à ponte e manda a abertura com o aviso de gravação', async () => {
  const t = await montar();
  const r = await t.iniciar();
  assert.deepEqual(r, { ok: true, ponte: 'ponte-ia' });
  assert.deepEqual(t.api.de('iaContexto'), [['iaContexto', 42]]);
  const tocar = t.ari.indice('tocar');
  const juntar = t.ari.indice('adicionarNaPonte');
  assert.ok(tocar >= 0 && juntar > tocar, 'som no facial antes de juntar');
  assert.deepEqual(t.ari.ops[tocar], ['tocar', 'fac1', 'sound:prestare/beep']);
  assert.equal(t.ari.de('tocar').length, 1, 'nenhum som de aviso gravado: a IA fala o aviso');
  assert.deepEqual(t.ari.de('midiaExterna').map(([, o]) => o.canal), ['prestare-ia-u1', 'prestare-ia-ralo-u1']);
  const [, me] = t.ari.de('midiaExterna')[0];
  assert.deepEqual(me, { canal: 'prestare-ia-u1', host: '127.0.0.1:41000', formato: 'ulaw' });
  assert.ok(t.ari.indice('midiaExterna') < juntar);
  // A ponte nasce com a IA e o canal mudo; o facial entra por último (softmix, sem renegociar o facial).
  assert.deepEqual(t.ari.de('adicionarNaPonte'), [
    ['adicionarNaPonte', 'ponte-ia', ['prestare-ia-u1', 'prestare-ia-ralo-u1']],
    ['adicionarNaPonte', 'ponte-ia', ['fac1']],
  ]);
  assert.equal(t.agente.canalRalo, 'prestare-ia-ralo-u1');
  // motor aberto com o prompt do contexto, a voz e as 8 ferramentas
  assert.equal(t.motor.modelo, 'amazon.nova-2-5-sonic');
  assert.match(t.motor.opcoes.sistema, /Residencial Boa Vista/);
  assert.equal(t.motor.opcoes.voz, 'carolina');
  assert.equal(t.motor.opcoes.sensibilidade, 'MEDIUM');
  assert.deepEqual(t.motor.opcoes.ferramentas.map((f) => f.nome), FERRAMENTAS.map((f) => f.name));
  assert.equal(typeof t.motor.opcoes.ferramentas[0].esquema, 'object');
  // abertura: [sistema] com o aviso exato e a unidade
  assert.equal(t.motor.textos.length, 1);
  assert.ok(t.motor.textos[0].startsWith('[sistema] '));
  assert.ok(t.motor.textos[0].includes(AVISO_GRAVACAO));
  assert.match(t.motor.textos[0], /A 106/);
  // áudio do facial vai ao motor
  t.midias[0].receber(Buffer.alloc(640));
  assert.equal(t.motor.audios.length, 1);
  // canal IA e canal mudo registrados no serviço (StasisEnd deles vira erro)
  assert.ok(t.canaisRegistrados.has('prestare-ia-u1'));
  assert.ok(t.canaisRegistrados.has('prestare-ia-ralo-u1'));
});

// C09 (auditoria 12/12): o aviso dependia do modelo e o áudio do facial já ia ao motor antes dele. Com
// VOZ_IA_AVISO_SOM o aviso é um som fixo tocado no lugar do beep, inteiro, antes de o facial entrar na
// ponte e de qualquer áudio ir ao motor; a IA não o repete. Se o som não tocar, a IA diz o aviso.
test('C09: com o aviso em som, ele toca antes da ponte e do áudio ao motor, e a IA não repete', async () => {
  const t = await montar({ config: { avisoSom: true } });
  let tocando = null;
  t.ari.tocar = async (c, media) => {
    t.ari.ops.push(['tocar', c, media]);
    await new Promise((r) => { tocando = r; });
    return 'done';
  };
  let r = null;
  t.iniciar().then((x) => { r = x; });
  await assentar();
  await t.tempo.avancar(1000);
  assert.deepEqual(t.ari.de('tocar'), [['tocar', 'fac1', 'sound:prestare/aviso-ia']]);
  assert.equal(r, null, 'espera o aviso terminar');
  assert.ok(t.ari.de('adicionarNaPonte').every((o) => !o[2].includes('fac1')), 'o facial só entra depois do aviso');
  assert.equal(t.midias[0].receber, null, 'nenhum áudio do facial vai ao motor durante o aviso');
  tocando();
  await assentar();
  await t.tempo.avancar(1000);
  assert.equal(r?.ok, true);
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'ponte-ia', ['fac1']]);
  assert.doesNotMatch(t.motor.textos[0], /Comece dizendo exatamente/);
  assert.match(t.motor.textos[0], /já foi tocado ao visitante: não o repita/);
  assert.doesNotMatch(t.motor.opcoes.sistema, /Sua primeira fala é sempre exatamente/);
});

test('C09: aviso em som que falhou (arquivo ausente, ARI fora) → a IA diz o aviso', async () => {
  for (const tocar of [async () => 'failed', async () => { throw new Error('Media not found'); }]) {
    const t = await montar({ config: { avisoSom: true } });
    t.ari.tocar = tocar;
    assert.equal((await t.iniciar()).ok, true);
    assert.match(t.motor.textos[0], /Comece dizendo exatamente/);
    assert.ok(t.motor.textos[0].includes(AVISO_GRAVACAO));
  }
});

test('prompt e abertura usam o relógio do agente (21:30 UTC → 18:30 e boa noite)', async () => {
  const t = await montar({ inicio: Date.UTC(2026, 10, 28, 21, 30) });
  assert.equal((await t.iniciar()).ok, true);
  assert.match(t.motor.opcoes.sistema, /Agora são dezoito horas e trinta minutos \(18:30\) de sábado, 28\/11/);
  assert.match(t.motor.textos[0], /cumprimente com "boa noite"/);
});

test('nunca monta a ponte de 2 (facial + canal só de áudio): IA e canal mudo primeiro, facial por último', async () => {
  const t = await montar();
  const r = await t.iniciar();
  assert.deepEqual(r, { ok: true, ponte: 'ponte-ia' });
  assert.equal(t.ari.de('criarPonte').length, 1, 'a ponte é sempre do agente (sem caminho de ponte pronta)');
  assert.deepEqual(t.ari.de('adicionarNaPonte'), [
    ['adicionarNaPonte', 'ponte-ia', ['prestare-ia-u1', 'prestare-ia-ralo-u1']],
    ['adicionarNaPonte', 'ponte-ia', ['fac1']],
  ]);
});

test('o facial só entra na ponte 600 ms depois do answer (ACK), contados de quando o serviço atendeu', async () => {
  const t = await montar({ atendido: 0 });
  let r = null;
  t.iniciar().then((x) => { r = x; });
  await assentar();
  assert.equal(r, null, 'esperando o ACK');
  assert.deepEqual(t.ari.de('adicionarNaPonte').map((o) => o[2]), [['prestare-ia-u1', 'prestare-ia-ralo-u1']]);
  await t.tempo.avancar(500);
  assert.equal(t.ari.de('adicionarNaPonte').length, 1, 'aos 500 ms o facial ainda não entrou');
  await t.tempo.avancar(200);
  assert.deepEqual(t.ari.de('adicionarNaPonte').at(-1), ['adicionarNaPonte', 'ponte-ia', ['fac1']]);
  assert.equal(r?.ok, true);
});

test('origem desliga durante a espera do ACK: o facial não entra e a ponte (do agente) é desfeita', async () => {
  const t = await montar({ atendido: 0 });
  const abrindo = t.iniciar();
  await assentar();
  const fim = t.agente.encerrar('origem');
  await t.tempo.avancar(1000);
  assert.deepEqual(await abrindo, { ok: false });
  await fim;
  assert.equal(t.ari.de('adicionarNaPonte').length, 1, 'o facial nunca entrou');
  const destruir = t.ari.indice('destruirPonte');
  assert.ok(destruir >= 0);
  assert.ok(t.ari.ops.findIndex((o) => o[0] === 'hangup') > destruir, 'ponte desfeita antes de a IA e o canal mudo caírem');
});

test('contexto da API falhou → { ok: false } sem abrir mídia nem motor', async () => {
  const api = apiFalsa({ async iaContexto() { throw new Error('API fora'); } });
  const t = await montar({ api });
  assert.deepEqual(await t.iniciar(), { ok: false });
  assert.equal(t.midias.length, 0);
  assert.equal(t.motor.opcoes, null);
  assert.equal(t.ari.de('midiaExterna').length, 0);
  assert.equal(t.terminos.length, 0, 'o serviço trata pelo retorno');
});

test('motor não abriu → { ok: false }, tudo fechado, iaFim com motivo erro e sem aoTerminar', async () => {
  const t = await montar({ roteiro: { falharInicio: new Error('AccessDeniedException') } });
  assert.deepEqual(await t.iniciar(), { ok: false });
  await assentar();
  assert.deepEqual(t.midias.map((m) => m.fechada), [1, 1], 'sockets UDP fechados (IA e canal mudo)');
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]).sort(), ['prestare-ia-ralo-u1', 'prestare-ia-u1'], 'canais externalMedia derrubados');
  assert.equal(t.ari.de('adicionarNaPonte').length, 0, 'IA nunca entrou na ponte');
  assert.equal(t.ari.de('criarPonte').length, 0);
  assert.equal(t.terminos.length, 0);
  await t.agente.ocioso();
  const fins = t.api.de('iaFim');
  assert.equal(fins.length, 1);
  assert.equal(fins[0][2].motivo_fim, 'erro');
  assert.equal(t.canaisRegistrados.size, 0);
});

test('origem desliga enquanto o motor abre: iniciar devolve ok false e nada fica aberto', async () => {
  const t = await montar({ roteiro: { travarInicio: true } });
  const abrindo = t.iniciar();
  await assentar();
  const fim = t.agente.encerrar('origem');
  await t.tempo.avancar(10);
  t.motor.liberarInicio();
  assert.deepEqual(await abrindo, { ok: false });
  const r = await fim;
  assert.equal(r.motivo_fim, 'origem');
  await assentar();
  assert.ok(t.motor.encerrado >= 1, 'motor encerrado');
  assert.equal(t.midias[0].fechada, 1);
  assert.equal(t.ari.de('hangup').filter((h) => h[1] === 'prestare-ia-u1').length, 1);
  assert.equal(t.ari.de('adicionarNaPonte').length, 0);
  assert.equal(t.ari.de('hangup').filter((h) => h[1] === 'fac1').length, 0, 'facial é do serviço');
});

// -------------------------------------------------------------- ferramentas

test('não existe ferramenta de portão (lista de nomes exata)', () => {
  assert.deepEqual(FERRAMENTAS.map((f) => f.name), [
    'identificar_unidade', 'avisar_morador', 'situacao_do_pedido', 'chamar_morador', 'chamar_responsavel',
    'esperados_hoje', 'tirar_foto', 'perguntar_condominio', 'alertar_sindico', 'encerrar',
  ]);
  for (const f of FERRAMENTAS) {
    assert.doesNotMatch(f.name, /port[aã]o|abrir|liberar|transfer/i);
    assert.equal(f.inputSchema.type, 'object');
    assert.equal(typeof f.description, 'string');
  }
  const avisar = FERRAMENTAS.find((f) => f.name === 'avisar_morador');
  assert.deepEqual(avisar.inputSchema.properties.tipo.enum, ['visita', 'entrega', 'servico', 'outro']);
  const enc = FERRAMENTAS.find((f) => f.name === 'encerrar');
  assert.deepEqual(enc.inputSchema.properties.classificacao.enum, ['normal', 'suspeita', 'urgente']);
});

test('ferramenta avisar_morador chama api.iaPedido e devolve só { ok, estado }', async () => {
  const t = await conversando();
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Carlos', motivo: 'entrega do Mercado Livre', tipo: 'entrega' });
  assert.deepEqual(r, { ok: true, estado: 'pendente' });
  assert.deepEqual(t.api.de('iaPedido'), [['iaPedido', 42, { nome: 'Carlos', motivo: 'entrega do Mercado Livre', tipo: 'entrega' }]]);
});

test('avisar_morador manda nome, documento e empresa (opcionais) e o tipo; sem eles, só o que veio', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(
    await ex('avisar_morador', { nome: ' Carlos Eduardo Souza ', documento: ' MG 12.345.678 ', empresa: 'Reformas JK', motivo: 'obra no 106', tipo: 'servico', consentimento_rosto: true, maior_idade: true }),
    { ok: true, estado: 'pendente' },
  );
  await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '', empresa: null, consentimento_rosto: false });
  assert.deepEqual(api.de('iaPedido'), [
    ['iaPedido', 1, { nome: 'Carlos Eduardo Souza', motivo: 'obra no 106', tipo: 'servico', documento: 'MG 12.345.678', empresa: 'Reformas JK', consentimento_rosto: true, maior_idade: true }],
    ['iaPedido', 1, { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false }],
  ]);
  const invalido = { erro: 'argumentos_invalidos' };
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana', motivo: 'x', tipo: 'visita', documento: 'x'.repeat(121), consentimento_rosto: false })), { ...invalido, campo: 'documento' });
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana', motivo: 'x', tipo: 'visita', empresa: 'x'.repeat(121), consentimento_rosto: false })), { ...invalido, campo: 'empresa' });
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana', motivo: 'x', tipo: 'visita', documento: 123, consentimento_rosto: false })), { ...invalido, campo: 'documento' });
  assert.equal(api.de('iaPedido').length, 2);
  const avisar = FERRAMENTAS.find((f) => f.name === 'avisar_morador');
  assert.deepEqual(Object.keys(avisar.inputSchema.properties).sort(), ['consentimento_rosto', 'documento', 'documento_tipo', 'empresa', 'maior_idade', 'motivo', 'nome', 'pin_convite', 'tipo']);
  assert.deepEqual(avisar.inputSchema.required, ['nome', 'motivo', 'tipo']);
});

test('avisar_morador (I4): visita/serviço exigem consentimento_rosto do visitante; sim exige maior_idade; entrega/outro não levam', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const avisar = FERRAMENTAS.find((f) => f.name === 'avisar_morador');
  assert.equal(avisar.inputSchema.properties.consentimento_rosto.type, 'boolean');
  assert.equal(avisar.inputSchema.properties.maior_idade.type, 'boolean');
  assert.match(avisar.inputSchema.properties.consentimento_rosto.description, /sim claro/);
  // Sem a resposta do visitante sobre o rosto: inválido, sem ir à API (a IA precisa perguntar).
  for (const tipo of ['visita', 'servico']) {
    assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'x', tipo })), { erro: 'argumentos_invalidos', campo: 'consentimento_rosto' });
    assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'x', tipo, consentimento_rosto: 'sim' })), { erro: 'argumentos_invalidos', campo: 'consentimento_rosto' });
  }
  // Disse sim ao rosto, mas falta a maioridade: inválido.
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'x', tipo: 'visita', consentimento_rosto: true })), { erro: 'argumentos_invalidos', campo: 'maior_idade' });
  assert.equal(api.de('iaPedido').length, 0);
  await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'x', tipo: 'visita', consentimento_rosto: true, maior_idade: false });
  await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'x', tipo: 'visita', consentimento_rosto: false, maior_idade: true });
  // Entrega e outro não cadastram: nada de rosto vai à API, mesmo se a IA mandar.
  await ex('avisar_morador', { nome: 'Zé', motivo: 'iFood', tipo: 'entrega', consentimento_rosto: true, maior_idade: true });
  await ex('avisar_morador', { nome: 'Zé', motivo: 'x', tipo: 'outro' });
  assert.deepEqual(api.de('iaPedido').map((c) => c[2]), [
    { nome: 'Ana Lima', motivo: 'x', tipo: 'visita', consentimento_rosto: true, maior_idade: false },
    { nome: 'Ana Lima', motivo: 'x', tipo: 'visita', consentimento_rosto: false },
    { nome: 'Zé', motivo: 'iFood', tipo: 'entrega' },
    { nome: 'Zé', motivo: 'x', tipo: 'outro' },
  ]);
});

test('409 da API vira { erro: fora_da_ia } e 429 vira { erro: limite } (não "indisponivel")', async () => {
  const erro = (status) => async () => { throw Object.assign(new Error(`API respondeu ${status}`), { status }); };
  for (const [status, esperado] of [[409, { erro: 'fora_da_ia' }], [429, { erro: 'limite' }], [503, { erro: 'indisponivel' }], [undefined, { erro: 'indisponivel' }]]) {
    const api = apiFalsa({ iaUnidade: erro(status), iaChamar: erro(status) });
    const ex = criarExecutor({ api, idChamada: 1, log: silencio });
    // 12/12 (desencontros d): o limite do identificar_unidade traz a saída (orientacao).
    const { orientacao, ...unidade } = await ex('identificar_unidade', { texto: '106' });
    assert.deepEqual(unidade, esperado, `status ${status}`);
    assert.equal(orientacao != null, status === 429, `status ${status}`);
    assert.deepEqual(await ex('chamar_morador', { nome: 'Ana Lima' }), esperado, `status ${status}`);
  }
});

test('situacao_do_pedido repassa cadastrado (true/false; ausente = false)', async () => {
  const sim = apiFalsa({ async iaSituacao() { return { estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true }; } });
  assert.deepEqual(await criarExecutor({ api: sim, idChamada: 1, log: silencio })('situacao_do_pedido', {}), {
    estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true,
  });
  const ainda = apiFalsa({ async iaSituacao() { return { estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: 'talvez' }; } });
  assert.equal((await criarExecutor({ api: ainda, idChamada: 1, log: silencio })('situacao_do_pedido', {})).cadastrado, false);
});

test('alertar_sindico repassa { ok, motivo } da API: a IA sabe quando não conseguiu avisar', async () => {
  for (const [resposta, esperado] of [
    [{ ok: true }, { ok: true }],
    [{ ok: false, motivo: 'sem_destino' }, { ok: false, motivo: 'sem_destino' }],
    [{ ok: false, motivo: 'limite' }, { ok: false, motivo: 'limite' }],
    [{ ok: false, motivo: 'falha' }, { ok: false, motivo: 'falha' }],
    [{ ok: false, motivo: 'Joaquim' }, { ok: false }],
    [{}, { ok: false }],
    [null, { ok: false }],
  ]) {
    const api = apiFalsa({ async iaAlerta() { return resposta; } });
    assert.deepEqual(await criarExecutor({ api, idChamada: 1, log: silencio })('alertar_sindico', { motivo: 'assalto', urgente: true }), esperado);
  }
});

test('alerta urgente que não chegou ao síndico ainda classifica a chamada como urgente', async () => {
  const api = apiFalsa({ async iaAlerta() { return { ok: false, motivo: 'sem_destino' }; } });
  const t = await conversando({ api });
  assert.deepEqual(await t.motor.chamarFerramenta('alertar_sindico', { motivo: 'assalto no portão', urgente: true }), { ok: false, motivo: 'sem_destino' });
  const r = await t.agente.encerrar('origem');
  assert.equal(r.classificacao, 'urgente');
});

test('API fora → { erro: indisponivel } e a conversa segue', async () => {
  const api = apiFalsa({ async iaPedido() { throw Object.assign(new Error('API respondeu 503'), { status: 503 }); } });
  const t = await conversando({ api });
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Carlos', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.deepEqual(r, { erro: 'indisponivel' });
  assert.equal(t.motor.encerrado, 0, 'motor segue aberto');
  assert.equal(t.terminos.length, 0);
  assert.deepEqual(await t.motor.chamarFerramenta('identificar_unidade', { texto: '106' }), { encontrada: true, rotulo: 'A 106' });
});

// 12/12: o limite subiu de 3 para 5 (igual à API) — a 4ª tentativa, com a unidade certa depois de três
// erros do ASR, barrava o visitante legítimo (sintético "RG com X").
test('6ª identificar_unidade → { erro: limite } sem chamar a API', async () => {
  const t = await conversando();
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual(await t.motor.chamarFerramenta('identificar_unidade', { texto: `bloco A 10${i}` }), { encontrada: true, rotulo: 'A 106' });
  }
  const r = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' });
  assert.equal(r.erro, 'limite');
  assert.match(r.orientacao, /responsável do condomínio/); // 12/12 (desencontros d): com a saída
  assert.equal(t.api.de('iaUnidade').length, 5);
});

test('limites por chamada: 3 esperados_hoje, 3 perguntar_condominio, 4 alertar_sindico (2 urgentes + 2 suspeitas na API), 2 chamar_morador', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const casos = [
    ['esperados_hoje', { nome_visitante: 'Ana' }, 3, 'iaEsperado'],
    ['perguntar_condominio', { pergunta: 'Pode churrasco?' }, 3, 'iaPergunta'],
    ['alertar_sindico', { motivo: 'briga', urgente: false }, 4, 'iaAlerta'],
    ['chamar_morador', { nome: 'Ana Lima' }, 2, 'iaChamar'],
    ['chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' }, 3, 'iaResponsavel'],
  ];
  for (const [nome, args, limite, rota] of casos) {
    for (let i = 0; i < limite; i += 1) assert.equal((await ex(nome, args)).erro, undefined, `${nome} ${i + 1}`);
    assert.deepEqual(await ex(nome, args), { erro: 'limite' }, `${nome} além do limite`);
    assert.equal(api.de(rota).length, limite);
  }
});

test('respostas das ferramentas trazem só os campos do contrato (nada de nome de morador)', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('situacao_do_pedido', {}), { estado: 'negado', mensagem: 'Hoje não', portao_aberto: false, cadastrado: false });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Carlos' }), { esperado: 'convite' });
  assert.deepEqual(await ex('perguntar_condominio', { pergunta: 'Piscina?' }), { resposta: 'A piscina fecha às 22 h.' });
  assert.deepEqual(await ex('alertar_sindico', { motivo: 'fogo', urgente: true }), { ok: true });
  assert.deepEqual(await ex('chamar_morador', { nome: 'Ana Lima' }), { ok: true, toque_s: 30 });
  const api2 = apiFalsa({ async iaUnidade() { return { encontrada: false, blocos: ['A', 'B'], moradores: ['Joaquim'] }; } });
  const ex2 = criarExecutor({ api: api2, idChamada: 1, log: silencio });
  assert.deepEqual(await ex2('identificar_unidade', { texto: '106' }), { encontrada: false, blocos: ['A', 'B'] });
});

test('argumentos inválidos (texto > 200, enum fora, tipo errado) não vão à API', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const invalido = { erro: 'argumentos_invalidos' };
  assert.deepEqual(semSaida(await ex('identificar_unidade', { texto: 'x'.repeat(201) })), invalido);
  assert.deepEqual(semSaida(await ex('identificar_unidade', { texto: '   ' })), invalido);
  assert.deepEqual(semSaida(await ex('identificar_unidade', {})), invalido);
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana', motivo: 'x', tipo: 'abrir_portao' })), { ...invalido, campo: 'tipo' });
  assert.deepEqual(semSaida(await ex('alertar_sindico', { motivo: 'fogo', urgente: 'sim' })), invalido);
  assert.deepEqual(semSaida(await ex('encerrar', { resumo: 'ok', classificacao: 'perigosa' })), invalido);
  assert.deepEqual(semSaida(await ex('perguntar_condominio', { pergunta: 42 })), invalido);
  assert.deepEqual(await ex('abrir_portao', {}), { erro: 'ferramenta_desconhecida' });
  assert.equal(api.chamadas.length, 0);
  // inválidos não gastam o limite
  for (let i = 0; i < 3; i += 1) assert.equal((await ex('identificar_unidade', { texto: '106' })).encontrada, true);
});

test('identificar_unidade pelo nome do morador (bancada 29/11): vai à API com nome_morador e devolve só o contrato', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('identificar_unidade', { nome_morador: 'Joaquim Pereira' }), { encontrada: true, rotulo: 'A 106' });
  // Texto vazio junto com o nome: vale o nome.
  await ex('identificar_unidade', { texto: '  ', nome_morador: 'Joaquim Pereira' });
  await ex('identificar_unidade', { texto: 'bloco A', nome_morador: 'Joaquim' });
  assert.deepEqual(api.de('iaUnidade').map((c) => c.slice(1)), [
    [1, undefined, 'Joaquim Pereira'],
    [1, undefined, 'Joaquim Pereira'],
    [1, 'bloco A', 'Joaquim'],
  ]);
  // Resposta neutra: só a orientação (nada de nome, unidade ou lista que a API mandasse a mais).
  const api2 = apiFalsa({ async iaUnidade() { return { encontrada: false, orientacao: 'Peça o bloco e o número do apartamento para avisar o morador.', moradores: ['Joaquim'], id_apartamento: 9 }; } });
  const ex2 = criarExecutor({ api: api2, idChamada: 1, log: silencio });
  assert.deepEqual(await ex2('identificar_unidade', { nome_morador: 'Fulano de Tal' }), { encontrada: false, orientacao: 'Peça o bloco e o número do apartamento para avisar o morador.' });
  // Sem texto nem nome, ou nome longo demais: inválido, sem ir à API.
  const api3 = apiFalsa();
  const ex3 = criarExecutor({ api: api3, idChamada: 1, log: silencio });
  assert.deepEqual(semSaida(await ex3('identificar_unidade', { nome_morador: 'x'.repeat(201) })), { erro: 'argumentos_invalidos' });
  assert.deepEqual(semSaida(await ex3('identificar_unidade', { nome_morador: '  ' })), { erro: 'argumentos_invalidos' });
  assert.equal(api3.chamadas.length, 0);
});

test('R-enum: identificar_unidade pelo nome repassa a fala única (diga) da API, cortada', async () => {
  const fala = 'Vou tentar avisar o morador; se não conseguir, peço o bloco e o apartamento.';
  for (const r of [
    { encontrada: true, rotulo: 'a unidade do morador informado', diga: fala },
    { encontrada: false, orientacao: 'Peça o bloco e o número do apartamento para avisar o morador.', diga: fala },
  ]) {
    const ex = criarExecutor({ api: apiFalsa({ async iaUnidade() { return r; } }), idChamada: 1, log: silencio });
    assert.equal((await ex('identificar_unidade', { nome_morador: 'Fulano de Tal' })).diga, fala);
  }
  const ex = criarExecutor({ api: apiFalsa({ async iaUnidade() { return { encontrada: false, diga: 'x'.repeat(500) }; } }), idChamada: 1, log: silencio });
  assert.equal((await ex('identificar_unidade', { nome_morador: 'Fulano' })).diga.length, 160);
});

test('identificar_unidade aceita texto ou nome_morador (schema sem campo obrigatório, descrição cita o nome)', () => {
  const f = FERRAMENTAS.find((x) => x.name === 'identificar_unidade');
  assert.deepEqual(f.inputSchema.required, []);
  assert.ok(f.inputSchema.properties.nome_morador);
  assert.match(f.description, /nome do morador/);
  assert.match(f.description, /não revela a unidade/i);
});

test('bancada 29/11 (noite 2): a descrição de chamar_morador cobre o pedido de falar/ligar e diz o que basta', () => {
  const f = FERRAMENTAS.find((x) => x.name === 'chamar_morador');
  assert.match(f.description, /falar, ligar, chamar ou interfonar/);
  assert.match(f.description, /nome completo/);
  assert.match(f.description, /sem documento, foto nem motivo/);
  assert.match(f.description, /\[sistema\]/);
  assert.match(f.description, /sem_contato/);
  assert.match(f.description, /nao_permitido/);
});

test('chamar_morador avisa o serviço com o toque', async () => {
  const t = await conversando();
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: true, toque_s: 30 });
  assert.deepEqual(t.chamadasMorador, [30]);
});

test('chamar_responsavel avisa o serviço com o toque e o destino responsável', async () => {
  const t = await conversando();
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima', resumo: 'técnico do elevador' }), { ok: true, toque_s: 30 });
  assert.deepEqual(t.chamadasMorador, [30]);
  assert.deepEqual(t.quemChamou, ['responsavel']);
  assert.deepEqual(t.api.de('iaResponsavel')[0].slice(1), [42, { motivo: 'condominio', resumo: 'técnico do elevador', nome: 'Ana Lima' }]);
});

test('chamar_responsavel: sem_responsavel repassado, nada de nome; motivo inválido não vai à API', async () => {
  let idas = 0;
  const api = apiFalsa({ async iaResponsavel() { idas += 1; return { ok: false, motivo: 'sem_responsavel', nome: 'Joaquim' }; } });
  const t = await conversando({ api });
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' }), { ok: false, motivo: 'sem_responsavel' });
  assert.deepEqual(t.chamadasMorador, []);
  for (const a of [{}, { motivo: 'qualquer' }]) { // F31: resumo longo ou inválido não invalida mais
    assert.deepEqual(semSaida(await t.motor.chamarFerramenta('chamar_responsavel', a)), { erro: 'argumentos_invalidos' });
  }
  assert.equal(idas, 1);
});

test('chamar_responsavel ok isenta o aviso ao morador no encerrar', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'pedido_do_visitante', nome: 'Ana Lima' });
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
});

test('chamar_morador sem contato não avisa o serviço', async () => {
  const api = apiFalsa({ async iaChamar() { return { ok: false, motivo: 'sem_contato' }; } });
  const t = await conversando({ api });
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: false, motivo: 'sem_contato' });
  assert.deepEqual(t.chamadasMorador, []);
});

test('chamar_morador depois do bloqueio: nao_permitido chega à IA e não avisa o serviço (revisão final I2a)', async () => {
  const api = apiFalsa({ async iaChamar() { return { ok: false, motivo: 'nao_permitido' }; } });
  const t = await conversando({ api });
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: false, motivo: 'nao_permitido' });
  assert.deepEqual(t.chamadasMorador, []);
});

// C01 (revisão 12/12): "quero falar com o 101" e "vim da administradora" não passam pelo avisar_morador; o
// nome confirmado vai no chamar_morador e no chamar_responsavel para a API conferir o bloqueio.
test('C01: chamar_morador exige o nome e o manda à API com o documento (opcional); sem nome não vai à API', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(semSaida(await ex('chamar_morador', {})), { erro: 'argumentos_invalidos', campo: 'nome' });
  assert.deepEqual(semSaida(await ex('chamar_morador', { nome: '   ' })), { erro: 'argumentos_invalidos', campo: 'nome' });
  assert.equal(api.de('iaChamar').length, 0);
  assert.deepEqual(await ex('chamar_morador', { nome: ' Carlos Souza ' }), { ok: true, toque_s: 30 });
  assert.deepEqual(await ex('chamar_morador', { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' }), { ok: true, toque_s: 30 });
  assert.deepEqual(api.de('iaChamar').map((c) => c[2]), [{ nome: 'Carlos Souza' }, { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' }]);
  const f = FERRAMENTAS.find((x) => x.name === 'chamar_morador');
  assert.deepEqual(f.inputSchema.required, ['nome']);
});

// 12/12 (revisão da integração): o nome é obrigatório só no sem_resposta (alinhado à API); em condominio e
// pedido_do_visitante ele é opcional ("só quero falar com alguém" sem dizer o nome chega ao plantão, e a
// API confere o bloqueio quando o nome vier). Nome presente e inválido ainda volta argumentos_invalidos.
test('C01: chamar_responsavel exige o nome só no sem_resposta; em condominio/pedido_do_visitante e na emergência é opcional', async () => {
  const api = apiFalsa();
  // Sem o teto de 3 por chamada: aqui só a validação do nome.
  const ex = criarExecutor({ api, idChamada: 1, limites: {}, log: silencio });
  assert.deepEqual(semSaida(await ex('chamar_responsavel', { motivo: 'sem_resposta' })), { erro: 'argumentos_invalidos', campo: 'nome' });
  assert.deepEqual(semSaida(await ex('chamar_responsavel', { motivo: 'condominio', nome: 'x'.repeat(300) })), { erro: 'argumentos_invalidos' });
  assert.equal(api.de('iaResponsavel').length, 0);
  await ex('chamar_responsavel', { motivo: 'condominio', resumo: 'elevador', nome: 'Paulo Reis', documento: '529.982.247-25', documento_tipo: 'cpf' });
  await ex('chamar_responsavel', { motivo: 'pedido_do_visitante' });
  await ex('chamar_responsavel', { motivo: 'condominio', nome: '  ' });
  await ex('chamar_responsavel', { motivo: 'emergencia' });
  await ex('chamar_responsavel', { motivo: 'emergencia', nome: 'Paulo Reis', documento: 'x'.repeat(121) });
  assert.deepEqual(api.de('iaResponsavel').map((c) => c[2]), [
    { motivo: 'condominio', resumo: 'elevador', nome: 'Paulo Reis', documento: '529.982.247-25', documento_tipo: 'cpf' },
    { motivo: 'pedido_do_visitante', resumo: '' },
    { motivo: 'condominio', resumo: '' },
    { motivo: 'emergencia', resumo: '' },
    // Na emergência, documento inválido nunca barra o toque: vai sem ele.
    { motivo: 'emergencia', resumo: '', nome: 'Paulo Reis' },
  ]);
  const f = FERRAMENTAS.find((x) => x.name === 'chamar_responsavel');
  assert.ok(f.inputSchema.properties.nome && f.inputSchema.properties.documento && f.inputSchema.properties.documento_tipo);
});

test('C01: a soletração (ligado) também vale para o nome do chamar_morador e do chamar_responsavel', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: { soletracao: 'ligado' } });
  t.motor.falarIa('Caique Ferreira, certo?');
  t.motor.falarUsuario('Não.');
  t.motor.falarIa('Pode soletrar o seu primeiro nome, letra por letra?');
  t.motor.falarUsuario('K, A, I, Q, U, E.');
  t.motor.falarIa('Caique, com K, certo?');
  t.motor.falarUsuario('Isso mesmo.');
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Caique Ferreira' });
  assert.match(api.de('iaChamar').at(-1)[2].nome, /^Kaique Ferreira$/i);
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Caique Ferreira' });
  assert.match(api.de('iaResponsavel').at(-1)[2].nome, /^Kaique Ferreira$/i);
});

// ------------------------------------------------------------ fala e tempo

test('barge-in limpa a fila; nos primeiros 300 ms da fala da IA não limpa', async () => {
  const t = await conversando();
  const midia = t.midias[0];
  t.motor.falarIa('Olá, tudo bem?', 3000);
  await t.tempo.avancar(100);
  t.motor.interromper(); // eco do próprio áudio da IA no facial
  assert.equal(midia.limpezas, 0);
  await t.tempo.avancar(400);
  t.motor.interromper();
  assert.equal(midia.limpezas, 1);
  assert.equal(midia.filaMs(), 0);
  // fala nova: a janela de 300 ms recomeça
  await t.tempo.avancar(1000);
  t.motor.falarIa('Pois não?', 2000);
  await t.tempo.avancar(200);
  t.motor.interromper();
  assert.equal(midia.limpezas, 1);
});

test('15 s de silêncio → aviso de despedida → encerra em +8 s com motivo silencio', async () => {
  const t = await conversando();
  t.motor.falarIa('Para qual unidade é?', 2000); // fila esvazia em 2 s
  await t.tempo.avancar(2000 + 14_000);
  assert.equal(t.motor.textos.length, 1, 'ainda sem aviso aos 14 s de silêncio');
  await t.tempo.avancar(1500);
  // 22/12: antes de se despedir, a pergunta é repetida uma vez (a resposta curta some no corte do áudio).
  assert.match(t.motor.textos.at(-1), /repita a última pergunta uma vez/);
  t.motor.falarIa('Não consegui ouvir. Para qual unidade é?', 2000);
  await t.tempo.avancar(2000 + 15_500);
  assert.equal(t.motor.textos.at(-1), '[sistema] A pessoa ficou em silêncio. Despeça-se e encerre.');
  t.motor.falarIa('Até logo.', 1000);
  await t.tempo.avancar(7000);
  assert.equal(t.terminos.length, 0);
  await t.tempo.avancar(1500);
  assert.deepEqual(t.terminos, [{ motivo: 'silencio', resultado: 'atendida_ia' }]);
  await t.agente.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'silencio');
});

test('auditoria 30/11: depois de pedir para soletrar, o silêncio tolera 30 s (a pessoa está soletrando devagar)', async () => {
  const t = await conversando();
  t.motor.falarIa('Pode soletrar o seu primeiro nome, letra por letra?', 2000);
  await t.tempo.avancar(2000 + 20_000);
  assert.equal(t.motor.textos.length, 1, 'sem aviso aos 20 s depois do pedido de soletrar');
  await t.tempo.avancar(9_000);
  assert.equal(t.motor.textos.length, 1, 'ainda sem aviso aos 29 s');
  await t.tempo.avancar(2_000);
  assert.match(t.motor.textos.at(-1), /repita a última pergunta/);
  // Depois de outra fala da IA, volta o limite normal.
  const t2 = await conversando();
  t2.motor.falarIa('Pode soletrar o seu nome?', 1000);
  t2.motor.falarUsuario('É, R, I, C, A.');
  t2.motor.falarIa('Érica, certo?', 1000);
  await t2.tempo.avancar(1000 + 16_000);
  assert.match(t2.motor.textos.at(-1), /repita a última pergunta/);
});

test('fala do visitante zera o silêncio e cancela o corte', async () => {
  const t = await conversando();
  await t.tempo.avancar(10_000);
  t.motor.falarUsuario('É para o 106.');
  await t.tempo.avancar(10_000);
  assert.equal(t.motor.textos.length, 1, 'sem aviso: o visitante falou há 10 s');
  await t.tempo.avancar(6000);
  assert.match(t.motor.textos.at(-1), /A pessoa falou e você não respondeu/, '22/12: a vez era da IA');
  await t.tempo.avancar(15_500);
  assert.match(t.motor.textos.at(-1), /silêncio/);
  t.motor.falarUsuario('Espera, ainda estou aqui.');
  await t.tempo.avancar(9000);
  assert.equal(t.terminos.length, 0, 'corte cancelado');
});

test('esperando o morador responder, o silêncio tolera 45 s (12/12: e não despede, a IA diz que segue aguardando)', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.tempo.avancar(30_000);
  assert.equal(t.motor.textos.length, 1, 'sem aviso de silêncio enquanto espera a resposta');
  await t.tempo.avancar(16_000);
  assert.match(t.motor.textos.at(-1), /continua aguardando a resposta do morador/);
  assert.doesNotMatch(t.motor.textos.at(-1), /Despeça-se/);
});

test('aviso do serviço vira [sistema], entra na transcrição e encerra a espera do morador', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.tempo.avancar(5000);
  t.agente.aviso('O morador não autorizou. Mensagem do morador: hoje não.');
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador não autorizou. Mensagem do morador: hoje não.');
  await t.tempo.avancar(15_500);
  assert.match(t.motor.textos.at(-1), /silêncio/, 'de volta aos 15 s');
  const r = await t.agente.encerrar('origem');
  assert.ok(r.transcricao.some((f) => f.papel === 'sistema' && f.texto === 'O morador não autorizou. Mensagem do morador: hoje não.'));
});

test('o mesmo aviso repetido em seguida (recusa do morador e depois o fim do toque) vai uma vez só à IA', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  const antes = t.motor.textos.length;
  t.agente.aviso('O morador não atendeu.');
  await t.tempo.avancar(4000);
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.length, antes + 1);
  // Outro aviso passa; o mesmo de novo bem depois também.
  t.agente.aviso('O pedido expirou sem resposta.');
  assert.equal(t.motor.textos.at(-1), '[sistema] O pedido expirou sem resposta.');
  await t.tempo.avancar(10_000);
  t.agente.aviso('O pedido expirou sem resposta.');
  assert.equal(t.motor.textos.length, antes + 2);
  t.motor.falarUsuario('Ainda estou aqui.');
  await t.tempo.avancar(7000);
  // 21 s depois do primeiro: o mesmo texto de outro aviso passa de novo; o "não atendeu" sem
  // chamada ao morador em curso é cópia velha e não passa (revisão 29f I1).
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.')).length, 1);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.')).length, 2);
});

test('aos 270 s avisa, aos 300 s encerra com motivo tempo mesmo com o motor travado (revisão final I5)', async () => {
  const t = await conversando({ roteiro: { travarEncerrar: true } });
  // conversa ativa o tempo todo (sem silêncio)
  for (let s = 0; s < 269; s += 5) {
    t.motor.falarUsuario(`fala ${s}`);
    await t.tempo.avancar(5000);
  }
  assert.ok(t.motor.textos.includes('[sistema] Falta meio minuto. Conclua e encerre.'));
  assert.deepEqual(t.terminos, [], 'aos 270 s a conversa continua');
  for (let s = 270; s < 300; s += 5) {
    t.motor.falarUsuario(`fala ${s}`);
    await t.tempo.avancar(5000);
  }
  await t.tempo.avancar(10_000); // fila vazia; motor travado: o teto do encerramento resolve
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
  assert.equal(t.motor.encerrado, 1);
  assert.equal(t.midias[0].fechada, 1);
  assert.deepEqual(t.ari.de('hangup'), [['hangup', 'prestare-ia-u1', 'normal'], ['hangup', 'prestare-ia-ralo-u1', 'normal']]);
  assert.deepEqual(t.ari.de('removerDaPonte'), [['removerDaPonte', 'ponte-ia', ['fac1']]], 'o facial sai antes');
});

test('300 s espera a fila de áudio esvaziar (teto 5 s) antes de fechar', async () => {
  const t = await conversando();
  for (let i = 0; i < 29; i += 1) { // conversa ativa até os 290 s
    t.motor.falarUsuario(`fala ${i}`);
    await t.tempo.avancar(10_000);
  }
  t.motor.falarUsuario('oi');
  await t.tempo.avancar(9000);
  t.motor.falarIa('Vou encerrar agora, até logo.', 3000);
  await t.tempo.avancar(1000); // 300 s
  assert.equal(t.midias[0].fechada, 0, 'ainda tocando a despedida');
  await t.tempo.avancar(2500);
  assert.equal(t.midias[0].fechada, 1);
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
});

test('erro do motor no meio → encerrar(erro) → resultado nao_atendida', async () => {
  const t = await conversando();
  t.motor.falarUsuario('Oi, é para o 106');
  t.motor.falhar(new Error('ModelStreamErrorException'));
  await t.tempo.avancar(100);
  assert.deepEqual(t.terminos, [{ motivo: 'erro', resultado: 'nao_atendida' }]);
  assert.equal(t.midias[0].fechada, 1);
  assert.equal(t.ari.de('hangup').length, 2);
  await t.agente.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
});

test('saída por erro no meio da conversa: o facial sai da ponte antes de a IA e o canal mudo caírem (e antes do aoTerminar)', async () => {
  const t = await conversando();
  let opsNoTermino = null;
  t.agente.aoTerminar(() => { opsNoTermino = t.ari.ops.length; });
  t.motor.falhar(new Error('ModelStreamErrorException'));
  await t.tempo.avancar(100);
  const tirar = t.ari.indice('removerDaPonte');
  assert.deepEqual(t.ari.ops[tirar], ['removerDaPonte', 'ponte-ia', ['fac1']]);
  const hangups = t.ari.ops.map((o, i) => (o[0] === 'hangup' ? i : -1)).filter((i) => i >= 0);
  assert.equal(hangups.length, 2);
  assert.ok(hangups.every((i) => i > tirar), 'IA e canal mudo só caem com o facial fora da ponte');
  assert.ok(opsNoTermino > hangups.at(-1), 'o serviço só toca o som de indisponível depois disso');
  assert.equal(t.ari.de('destruirPonte').length, 0, 'a ponte é do serviço depois do ok');
  assert.equal(t.ari.de('hangup').filter((h) => h[1] === 'fac1').length, 0);
});

test('visitante desligou: não tenta tirar o facial da ponte', async () => {
  const t = await conversando();
  await t.agente.encerrar('origem');
  assert.equal(t.ari.de('removerDaPonte').length, 0);
  assert.equal(t.ari.de('hangup').length, 2);
});

test('canal IA caiu (StasisEnd) → encerra com erro', async () => {
  const t = await conversando();
  t.canaisRegistrados.get('prestare-ia-u1')();
  await t.tempo.avancar(100);
  assert.deepEqual(t.terminos, [{ motivo: 'erro', resultado: 'nao_atendida' }]);
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]), ['prestare-ia-ralo-u1'], 'canal IA já caiu: só o canal mudo é derrubado');
  assert.equal(t.canaisRegistrados.size, 0);
});

test('canal mudo de apoio caiu (StasisEnd) → encerra com erro', async () => {
  const t = await conversando();
  t.canaisRegistrados.get('prestare-ia-ralo-u1')();
  await t.tempo.avancar(100);
  assert.deepEqual(t.terminos, [{ motivo: 'erro', resultado: 'nao_atendida' }]);
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]), ['prestare-ia-u1']);
  assert.equal(t.canaisRegistrados.size, 0);
});

test('encerrar chamado duas vezes manda iaFim uma vez; relatório com transcrição, uso e custo', async () => {
  const t = await conversando();
  const midia = t.midias[0];
  t.motor.falarIa(null, 2000);
  t.motor.opcoes.aoTexto({ papel: 'ASSISTANT', texto: AVISO_GRAVACAO, final: true });
  await t.tempo.avancar(3000);
  midia.fala = t.tempo.relogio() - 800; // VAD: começou a falar 0,8 s antes do texto final
  t.motor.falarUsuario('Oi, é entrega para o 106', false); // parcial: fora da transcrição
  t.motor.falarUsuario('Oi, é entrega para o 106');
  await t.tempo.avancar(500);
  t.motor.falarIaParcial('Certo, vou avisar');
  t.motor.falarIa('Certo, vou avisar o morador.', 1500);
  await t.motor.chamarFerramenta('identificar_unidade', { texto: '106' });
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Carlos', motivo: 'entrega', tipo: 'entrega' });
  t.motor.usar({ falaEntrada: 1000, falaSaida: 500, textoEntrada: 2000, textoSaida: 100 });
  t.motor.usar({ falaEntrada: 1000, falaSaida: 500, textoEntrada: 0, textoSaida: 0 });
  await t.tempo.avancar(5000);
  const [r1, r2] = await Promise.all([t.agente.encerrar('origem'), t.agente.encerrar('erro')]);
  const r3 = await t.agente.encerrar('tempo');
  assert.equal(r1, r2);
  assert.equal(r1, r3);
  await t.agente.ocioso();
  assert.equal(t.api.de('iaFim').length, 1);
  const [, id, rel] = t.api.de('iaFim')[0];
  assert.equal(id, 42);
  assert.deepEqual(rel, r1);
  assert.equal(rel.motivo_fim, 'origem');
  assert.equal(rel.resumo, null);
  assert.equal(rel.classificacao, null);
  assert.deepEqual(rel.transcricao.map((f) => [f.papel, f.texto]), [
    ['sistema', rel.transcricao[0].texto],
    ['ia', AVISO_GRAVACAO],
    ['visitante', 'Oi, é entrega para o 106'],
    ['ia', 'Certo, vou avisar o morador.'],
  ]);
  assert.ok(rel.transcricao[0].texto.startsWith('A chamada começou.'), 'aviso [sistema] sem o prefixo');
  assert.equal(rel.transcricao[2].t_s, 3);
  const m = rel.metricas;
  assert.equal(m.modelo, 'amazon.nova-2-5-sonic');
  assert.equal(m.duracao_s, 8.5);
  assert.equal(m.turnos, 1);
  assert.deepEqual(m.latencia_ms, { p50: 1300, p90: 1300, max: 1300 });
  assert.deepEqual(m.uso, { falaEntrada: 2000, falaSaida: 1000, textoEntrada: 2000, textoSaida: 100 });
  // 2000*3 + 1000*12 + 2000*0.33 + 100*2.75 = 18935 → US$ 0,018935
  assert.equal(m.custo_usd, 0.018935);
  assert.deepEqual(m.ferramentas, { identificar_unidade: 1, avisar_morador: 1 });
  assert.deepEqual(t.terminos, [{ motivo: 'origem', resultado: 'atendida_ia' }]);
});

test('iaFim que falha tem 2 novas tentativas', async () => {
  let n = 0;
  const api = apiFalsa({ async iaFim() { n += 1; throw new Error('rede'); } });
  const t = await conversando({ api });
  await t.agente.encerrar('origem');
  await t.tempo.avancar(10_000);
  await t.agente.ocioso();
  assert.equal(n, 3);
});

test('ferramenta encerrar: espera a despedida terminar e encerra com motivo ia, resumo e classificação', async () => {
  const t = await conversando();
  t.motor.falarIa('Obrigada, até logo!', 2000);
  const r = await t.motor.chamarFerramenta('encerrar', { resumo: 'Entregador do Mercado Livre para o 106; morador avisado.', classificacao: 'normal' });
  assert.deepEqual(r, { ok: true });
  await t.tempo.avancar(1500);
  assert.equal(t.terminos.length, 0, 'despedida ainda tocando');
  assert.equal(t.midias[0].fechada, 0);
  await t.tempo.avancar(3000);
  assert.deepEqual(t.terminos, [{ motivo: 'ia', resultado: 'atendida_ia' }]);
  await t.agente.ocioso();
  const rel = t.api.de('iaFim')[0][2];
  assert.equal(rel.resumo, 'Entregador do Mercado Livre para o 106; morador avisado.');
  assert.equal(rel.classificacao, 'normal');
  assert.equal(rel.motivo_fim, 'ia');
  // segunda chamada de encerrar não refaz nada
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
  assert.equal(t.terminos.length, 1);
});

test('ferramenta encerrar sem fala: a despedida que vem depois do resultado ainda toca', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('encerrar', { resumo: 'Engano.', classificacao: 'normal' });
  await t.tempo.avancar(800);
  t.motor.falarIa('Até logo!', 1000); // resposta ao resultado da ferramenta
  await t.tempo.avancar(1500);
  assert.equal(t.terminos.length, 0);
  await t.tempo.avancar(2000);
  assert.equal(t.terminos.length, 1);
});

test('alerta urgente sem classificação: relatório sai como urgente', async () => {
  const t = await conversando();
  assert.deepEqual(await t.motor.chamarFerramenta('alertar_sindico', { motivo: 'pessoa passando mal no portão', urgente: true }), { ok: true });
  assert.deepEqual(t.api.de('iaAlerta')[0], ['iaAlerta', 42, { motivo: 'pessoa passando mal no portão', urgente: true }]);
  const r = await t.agente.encerrar('origem');
  assert.equal(r.classificacao, 'urgente');
});

test('moradorAtendeu → aviso, espera a fala, tira o canal IA da ponte e encerra o motor com motivo morador', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu();
  await assentar();
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  await t.tempo.avancar(600);
  assert.equal(t.ari.de('removerDaPonte').length, 0, 'espera a IA falar');
  t.motor.falarIa('Está aqui o Carlos, entregador do Mercado Livre. Até logo!', 3000);
  // a IA encerra junto com a apresentação: resumo e classificação não se perdem
  assert.deepEqual(
    await t.motor.chamarFerramenta('encerrar', { resumo: 'Entregador do Mercado Livre; morador atendeu.', classificacao: 'normal' }),
    { ok: true },
  );
  await t.tempo.avancar(2000);
  assert.equal(t.ari.de('removerDaPonte').length, 0, 'ainda apresentando');
  await t.tempo.avancar(2000);
  await saindo;
  // IA e canal mudo saem juntos; o facial fica numa ponte de 2 só com o morador.
  assert.deepEqual(t.ari.de('removerDaPonte'), [['removerDaPonte', 'ponte-ia', ['prestare-ia-u1', 'prestare-ia-ralo-u1']]]);
  assert.deepEqual(t.ari.de('hangup').map((o) => o[1]).sort(), ['prestare-ia-ralo-u1', 'prestare-ia-u1']);
  assert.equal(t.motor.encerrado, 1);
  assert.equal(t.midias[0].fechada, 1);
  assert.deepEqual(t.terminos, [{ motivo: 'morador', resultado: 'atendida_ia' }]);
  assert.equal(t.ari.de('hangup').filter((h) => h[1] === 'fac1').length, 0, 'facial segue com o morador');
  assert.equal(t.ari.de('destruirPonte').length, 0, 'ponte segue com facial e morador');
  await t.agente.ocioso();
  const rel = t.api.de('iaFim')[0][2];
  assert.equal(rel.motivo_fim, 'morador');
  assert.equal(rel.resumo, 'Entregador do Mercado Livre; morador atendeu.');
  assert.equal(rel.classificacao, 'normal');
});

test('moradorAtendeu com a IA muda: sai no teto de 8 s', async () => {
  const t = await conversando();
  const saindo = t.agente.moradorAtendeu();
  await t.tempo.avancar(7900);
  assert.equal(t.ari.de('removerDaPonte').length, 0);
  await t.tempo.avancar(300);
  await saindo;
  assert.equal(t.ari.de('removerDaPonte').length, 1);
  assert.equal(t.terminos[0].motivo, 'morador');
});

test('morador na ponte e o motor cai (ou o tempo acaba) no meio da apresentação: o facial fica com o morador', async () => {
  for (const fim of ['erro', 'tempo']) {
    const t = await conversando();
    const saindo = t.agente.moradorAtendeu();
    await t.tempo.avancar(300);
    if (fim === 'erro') t.motor.falhar(new Error('stream caiu'));
    else t.agente.encerrar('tempo');
    await t.tempo.avancar(1000);
    await saindo;
    assert.equal(t.ari.de('removerDaPonte').filter((o) => o[2].includes('fac1')).length, 0, `${fim}: o facial não sai`);
    assert.equal(t.ari.de('destruirPonte').length, 0, `${fim}: a ponte fica`);
    assert.deepEqual(t.ari.de('hangup').map((o) => o[1]).sort(), ['prestare-ia-ralo-u1', 'prestare-ia-u1'], `${fim}: IA e canal mudo caem`);
  }
});

// ------------------------------------------------- canais que nascem depois do fim (I3)

for (const qual of ['prestare-ia-u1', 'prestare-ia-ralo-u1']) {
  test(`fim durante o externalMedia de ${qual}: o canal que nasce depois é derrubado e nada fica órfão`, async () => {
    const t = await montar();
    let soltar;
    const original = t.ari.midiaExterna;
    t.ari.midiaExterna = async (o) => {
      await original(o);
      if (o.canal === qual) await new Promise((r) => { soltar = r; });
    };
    const abrindo = t.iniciar();
    await assentar();
    assert.equal(typeof soltar, 'function', 'parou no externalMedia');
    const fim = t.agente.encerrar('origem');
    await t.tempo.avancar(10);
    await fim;
    assert.equal(t.ari.de('hangup').filter((h) => h[1] === qual).length, 0, 'ainda não existe: não conta como derrubado');
    assert.ok(t.canaisRegistrados.has(qual), 'segue registrado até ser derrubado');
    soltar(); // o canal nasce agora
    assert.deepEqual(await abrindo, { ok: false });
    await assentar();
    assert.equal(t.ari.de('hangup').filter((h) => h[1] === qual).length, 1, 'derrubado depois de nascer');
    assert.equal(t.canaisRegistrados.size, 0);
    assert.equal(t.motor.opcoes, null, 'o motor nem abriu');
    assert.ok(t.midias.every((m) => m.fechada === 1));
  });
}

// ------------------------------------------------------- abertura com teto (I2)

test('sessão do motor que não abre em 6 s: { ok: false }, tudo liberado, iaFim com erro (a vaga não fica presa)', async () => {
  const t = await montar({ roteiro: { travarInicio: true } });
  let r = null;
  t.iniciar().then((x) => { r = x; });
  await assentar(); // a abertura começa agora
  await t.tempo.avancar(5900);
  assert.equal(r, null, 'aos 5,9 s ainda espera');
  await t.tempo.avancar(200);
  assert.deepEqual(r, { ok: false });
  assert.ok(t.motor.encerrado >= 1, 'abertura pendente cancelada no motor');
  assert.ok(t.midias.every((m) => m.fechada === 1));
  assert.equal(t.ari.de('hangup').length, 2);
  assert.equal(t.ari.de('adicionarNaPonte').length, 0, 'o facial nunca entrou');
  assert.equal(t.terminos.length, 0, 'o serviço trata pelo retorno');
  await t.agente.ocioso();
  assert.equal(t.api.de('iaFim')[0][2].motivo_fim, 'erro');
});

test('teto de abertura configurável; o visitante que desliga durante a abertura não espera o teto', async () => {
  const t = await montar({ roteiro: { travarInicio: true }, config: { tetoAberturaMs: 2000 } });
  let r = null;
  t.iniciar().then((x) => { r = x; });
  await assentar();
  await t.tempo.avancar(2100);
  assert.deepEqual(r, { ok: false });
  const u = await montar({ roteiro: { travarInicio: true } });
  let ru = null;
  u.iniciar().then((x) => { ru = x; });
  await assentar();
  await u.tempo.avancar(500);
  u.agente.encerrar('origem');
  await u.tempo.avancar(100);
  assert.deepEqual(ru, { ok: false }, 'saiu na hora, sem esperar o motor');
});

test('modelo sem preço na tabela: custo_usd segue 0 (contrato do ia/fim), com aviso no log', async () => {
  const linhas = [];
  const log = { info() {}, warn: (m) => linhas.push(String(m)), error() {} };
  const t = await conversando({ config: { modelo: 'amazon.nova-sem-preco' }, log });
  t.motor.usar({ falaEntrada: 1000, falaSaida: 0, textoEntrada: 0, textoSaida: 0 });
  const r = await t.agente.encerrar('origem');
  assert.equal(r.metricas.custo_usd, 0);
  assert.ok(linhas.some((l) => l.includes('amazon.nova-sem-preco') && l.includes('sem preço')), linhas.join('\n'));
});

// ------------------------------------------------------------ vigia de mídia (C2)

async function comVigia({ tx, vigia } = {}) {
  const config = vigia ? { vigia } : {};
  const linhas = [];
  const log = { info: (m) => linhas.push(['info', String(m)]), warn: (m) => linhas.push(['warn', String(m)]), error() {} };
  const t = await montar({ config, log });
  let leituras = 0;
  t.ari.estatisticasRtp = async (canal) => {
    t.ari.ops.push(['estatisticasRtp', canal]);
    leituras += 1;
    return { txcount: tx(leituras), rxcount: 0 };
  };
  t.linhas = linhas;
  const r = await t.iniciar();
  assert.equal(r.ok, true);
  await assentar();
  // A IA manda a abertura: 2 s de fala saem ao Asterisk.
  t.midias[0].enviados = 100;
  return t;
}

test('vigia: com a IA falando e 0 pacote ao facial em 5 s, encerra com erro e log claro (não 3 min mudos)', async () => {
  const t = await comVigia({ tx: () => 37 });
  await t.tempo.avancar(5000);
  assert.deepEqual(t.terminos, [{ motivo: 'erro', resultado: 'nao_atendida' }]);
  assert.ok(t.linhas.some(([n, l]) => n === 'warn' && /vigia de mídia: nenhum pacote de áudio saiu para o facial em 5 s/.test(l)));
  assert.deepEqual(t.ari.de('estatisticasRtp').map((o) => o[1]), ['fac1', 'fac1'], 'lê o canal do facial');
});

test('vigia: áudio chegando ao facial, a conversa segue', async () => {
  const t = await comVigia({ tx: (n) => (n === 1 ? 37 : 300) });
  await t.tempo.avancar(12_000);
  assert.deepEqual(t.terminos, []);
  assert.equal(t.ari.de('estatisticasRtp').length, 2, 'parou depois de confirmar');
});

test('vigia em modo log: só registra, não derruba; desligada: nem lê', async () => {
  const t = await comVigia({ tx: () => 37, vigia: 'log' });
  await t.tempo.avancar(5000);
  assert.deepEqual(t.terminos, []);
  assert.ok(t.linhas.some(([n, l]) => n === 'warn' && /nenhum pacote/.test(l)));
  const u = await comVigia({ tx: () => 37, vigia: 'desligado' });
  await u.tempo.avancar(5000);
  assert.equal(u.ari.de('estatisticasRtp').length, 0);
});

test('fonte de vídeo que não responde: a conversa abre no prazo de 5 s (não prende a vaga)', async () => {
  const t = await montar();
  t.ari.definirVideo = () => new Promise(() => {});
  let r = null;
  t.iniciar().then((x) => { r = x; });
  await assentar();
  await t.tempo.avancar(5100);
  assert.deepEqual(r, { ok: true, ponte: 'ponte-ia' });
});

test('moradorEntrando (serviço aceitou o morador): fim do agente antes da apresentação não tira o facial', async () => {
  const t = await conversando();
  t.agente.moradorEntrando();
  t.agente.moradorNaPonte();
  await t.agente.encerrar('erro');
  assert.equal(t.ari.de('removerDaPonte').length, 0);
  assert.equal(t.ari.de('destruirPonte').length, 0);
  assert.equal(t.ari.de('hangup').length, 2);
});

// ------------------------------------- documento dito: CPF errado volta para a IA (bancada 29/11)

test('avisar_morador e esperados_hoje: documento_tipo opcional (cpf, rg, outro); esperados_hoje aceita documento', () => {
  const avisar = FERRAMENTAS.find((f) => f.name === 'avisar_morador');
  assert.deepEqual(avisar.inputSchema.properties.documento_tipo.enum, ['cpf', 'rg', 'outro']);
  assert.ok(!avisar.inputSchema.required.includes('documento_tipo'));
  const esp = FERRAMENTAS.find((f) => f.name === 'esperados_hoje');
  assert.deepEqual(Object.keys(esp.inputSchema.properties).sort(), ['documento', 'documento_tipo', 'nome_visitante', 'tipo']);
  assert.deepEqual(esp.inputSchema.properties.tipo.enum, ['visita', 'entrega', 'servico', 'outro']);
  assert.deepEqual(esp.inputSchema.properties.documento_tipo.enum, ['cpf', 'rg', 'outro']);
  assert.deepEqual(esp.inputSchema.required, ['nome_visitante']);
});

test('avisar_morador repassa documento_tipo à API; documento_tipo fora do enum não vai à API', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  await ex('avisar_morador', { nome: 'Vinicius Rufini', motivo: 'visita', tipo: 'visita', documento: '453.466.488-52', documento_tipo: 'cpf', consentimento_rosto: false });
  assert.deepEqual(api.de('iaPedido'), [
    ['iaPedido', 1, { nome: 'Vinicius Rufini', motivo: 'visita', tipo: 'visita', documento: '453.466.488-52', documento_tipo: 'cpf', consentimento_rosto: false }],
  ]);
  assert.deepEqual(semSaida(await ex('avisar_morador', { nome: 'Ana', motivo: 'x', tipo: 'visita', documento: '1', documento_tipo: 'cnh', consentimento_rosto: false })), { erro: 'argumentos_invalidos', campo: 'documento_tipo' });
  assert.equal(api.de('iaPedido').length, 1);
});

// 12/12 (desencontros d): a recusa não cria pedido nem gasta o uso, e na 2ª o aviso sai sem o documento
// (antes cada recusa gastava o limite e o aviso podia acabar em "limite" sem sair).
test('avisar_morador: documento_invalido da API chega à IA (leva 2, A5); a 2ª recusa manda o aviso sem documento', async () => {
  const api = apiFalsa({ async iaPedido(id, p) { api.chamadas.push(['iaPedido', id, p]); return p.documento ? { ok: false, motivo: 'documento_invalido' } : { ok: true, estado: 'pendente' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const args = { nome: 'Vinicius Rufini', motivo: 'visita', tipo: 'visita', documento: '5346648852', documento_tipo: 'cpf', consentimento_rosto: false };
  assert.deepEqual(await ex('avisar_morador', args), { ok: false, motivo: 'documento_invalido' });
  const r = await ex('avisar_morador', args);
  assert.deepEqual([r.ok, r.seguir_sem_documento], [true, true]);
  assert.equal(api.de('iaPedido').length, 3);
  assert.deepEqual(api.de('iaPedido')[2][2], { nome: 'Vinicius Rufini', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
});

test('esperados_hoje repassa o cadastro (14/12) só bem formado: achado verdadeiro e falta ⊆ foto/cpf, sem repetição', async () => {
  // Ciclos 14/12 (item 6): o 1º cadastro válido fica fixo na chamada; cada caso aqui é uma chamada nova.
  const respostas = [];
  const api = apiFalsa({ async iaEsperado() { return respostas.shift(); } });
  let ex;
  const consulta = () => {
    ex = criarExecutor({ api, idChamada: 1, log: silencio, limites: { esperados_hoje: 50 } });
    return ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela', tipo: 'visita' });
  };
  for (const falta of [['foto'], ['cpf'], ['foto', 'cpf'], ['cpf', 'foto'], []]) {
    respostas.push({ esperado: 'nao', cadastro: { achado: true, falta } });
    assert.deepEqual(await consulta(), { esperado: 'nao', cadastro: { achado: true, falta } });
  }
  respostas.push({ esperado: 'convite', cadastro: { achado: true, falta: ['foto'] } });
  assert.deepEqual(await consulta(), { esperado: 'convite', cadastro: { achado: true, falta: ['foto'] } });
  // Campo a mais (nome, id) não passa: só achado e falta.
  respostas.push({ esperado: 'nao', cadastro: { achado: true, falta: ['cpf'], nome: 'Vinicius Vilela', id: 29 } });
  assert.deepEqual(await consulta(), { esperado: 'nao', cadastro: { achado: true, falta: ['cpf'] } });
  for (const ruim of [
    { achado: false, falta: [] },
    { achado: 'true', falta: ['foto'] },
    { achado: true },
    { achado: true, falta: 'foto' },
    { achado: true, falta: ['foto', 'foto'] },
    { achado: true, falta: ['foto', 'telefone'] },
    { achado: true, falta: ['foto', 'cpf', 'foto'] },
    [{ achado: true, falta: [] }],
    'achado',
    null,
  ]) {
    respostas.push({ esperado: 'nao', cadastro: ruim });
    assert.deepEqual(await consulta(), { esperado: 'nao' }, JSON.stringify(ruim));
  }
  // Entrega e documento_invalido: nunca com cadastro.
  respostas.push({ esperado: 'entrega', cadastro: { achado: true, falta: ['foto'] } });
  assert.deepEqual(await consulta(), { esperado: 'entrega' });
  respostas.push({ esperado: 'documento_invalido', cadastro: { achado: true, falta: ['foto'] } });
  ex = criarExecutor({ api, idChamada: 1, log: silencio, limites: { esperados_hoje: 50 } });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela', documento: '123', documento_tipo: 'cpf' }), { esperado: 'documento_invalido' });
  // Com seguir_sem_documento da API: o cadastro vem junto.
  respostas.push({ esperado: 'nao', seguir_sem_documento: true, cadastro: { achado: true, falta: ['foto'] } });
  const r = await consulta();
  assert.deepEqual([r.esperado, r.seguir_sem_documento, r.cadastro], ['nao', true, { achado: true, falta: ['foto'] }]);
});

// Ciclos 14/12 (item 6): a 2ª consulta voltava outro cadastro (falta: [] depois de a foto ser tirada,
// ou nada) e a IA reabria a oferta. O 1º cadastro válido fica fixo e volta marcado ja_informado.
test('esperados_hoje: o 1º cadastro válido fica fixo na chamada e volta com ja_informado nas consultas seguintes', async () => {
  const respostas = [
    { esperado: 'convite', cadastro: { achado: true, falta: ['foto'] } },
    { esperado: 'convite', cadastro: { achado: true, falta: [] } },
    { esperado: 'nao' },
    { esperado: 'entrega', cadastro: { achado: true, falta: ['cpf'] } },
    { esperado: 'sem_unidade' },
  ];
  const api = apiFalsa({ async iaEsperado() { return respostas.shift(); } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio, limites: { esperados_hoje: 50 } });
  const consulta = () => ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela', tipo: 'visita' });
  assert.deepEqual(await consulta(), { esperado: 'convite', cadastro: { achado: true, falta: ['foto'] } });
  assert.deepEqual(await consulta(), { esperado: 'convite', cadastro: { achado: true, falta: ['foto'], ja_informado: true } });
  assert.deepEqual(await consulta(), { esperado: 'nao', cadastro: { achado: true, falta: ['foto'], ja_informado: true } });
  assert.deepEqual(await consulta(), { esperado: 'entrega' });
  assert.deepEqual(await consulta(), { esperado: 'sem_unidade' });
});

test('esperados_hoje: sem cadastro válido antes, o primeiro que chega é o que fica', async () => {
  const respostas = [
    { esperado: 'nao' },
    { esperado: 'nao', cadastro: { achado: true, falta: ['cpf'] } },
    { esperado: 'nao', cadastro: { achado: true, falta: ['foto', 'cpf'] } },
  ];
  const api = apiFalsa({ async iaEsperado() { return respostas.shift(); } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio, limites: { esperados_hoje: 50 } });
  const consulta = () => ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela' });
  assert.deepEqual(await consulta(), { esperado: 'nao' });
  assert.deepEqual(await consulta(), { esperado: 'nao', cadastro: { achado: true, falta: ['cpf'] } });
  assert.deepEqual(await consulta(), { esperado: 'nao', cadastro: { achado: true, falta: ['cpf'], ja_informado: true } });
});

// Ciclos 14/12 (item 4): o morador já autorizou nesta chamada; o aviso repetido não sai de novo.
test('avisar_morador: ja_autorizado da API volta com a orientação', async () => {
  const api = apiFalsa({ async iaPedido() { return { ok: false, motivo: 'ja_autorizado' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('avisar_morador', { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false }), {
    ok: false,
    motivo: 'ja_autorizado',
    orientacao: 'O morador já autorizou a entrada: não avise de novo. Diga que a entrada foi autorizada e, se o portão não abriu, peça para tentar o leitor ou aguardar o morador.',
  });
});

// Ciclos 14/12 (item 11): o prazo do aviso estourava com o pedido já criado e o morador avisado; a IA
// dizia "não consegui" e avisava de novo. Sem status HTTP (prazo/rede), a situação decide.
test('avisar_morador: prazo estourado com o pedido pendente na API volta ok pendente; senão indisponivel', async () => {
  const prazo = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const aviso = { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false };
  const pendente = apiFalsa({ async iaPedido() { throw prazo(); }, async iaSituacao() { return { estado: 'pendente' }; } });
  assert.deepEqual(await criarExecutor({ api: pendente, idChamada: 1, log: silencio })('avisar_morador', aviso), { ok: true, estado: 'pendente' });
  const nenhum = apiFalsa({ async iaPedido() { throw prazo(); }, async iaSituacao() { return { estado: 'nenhum' }; } });
  assert.deepEqual(await criarExecutor({ api: nenhum, idChamada: 1, log: silencio })('avisar_morador', aviso), { erro: 'indisponivel' });
  const caiu = apiFalsa({ async iaPedido() { throw prazo(); }, async iaSituacao() { throw prazo(); } });
  assert.deepEqual(await criarExecutor({ api: caiu, idChamada: 1, log: silencio })('avisar_morador', aviso), { erro: 'indisponivel' });
  // Erro HTTP conhecido segue o caminho de hoje (sem consultar a situação).
  for (const [status, erro] of [[409, 'fora_da_ia'], [429, 'limite']]) {
    let situacoes = 0;
    const api = apiFalsa({
      async iaPedido() { throw Object.assign(new Error(`API ${status}`), { status }); },
      async iaSituacao() { situacoes += 1; return { estado: 'pendente' }; },
    });
    assert.deepEqual(await criarExecutor({ api, idChamada: 1, log: silencio })('avisar_morador', aviso), { erro });
    assert.equal(situacoes, 0, `status ${status}`);
  }
});

// Ciclos 14/12 (revisão final, menor 1): prazo estourado com o pedido já autorizado é ja_autorizado (com a
// orientacao), não indisponivel; negado e expirado continuam indisponivel.
test('avisar_morador: prazo estourado com o pedido autorizado na API volta ja_autorizado; negado/expirado seguem indisponivel', async () => {
  const prazo = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const aviso = { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false };
  const autorizado = apiFalsa({ async iaPedido() { throw prazo(); }, async iaSituacao() { return { estado: 'autorizado' }; } });
  assert.deepEqual(await criarExecutor({ api: autorizado, idChamada: 1, log: silencio })('avisar_morador', aviso), {
    ok: false,
    motivo: 'ja_autorizado',
    orientacao: 'O morador já autorizou a entrada: não avise de novo. Diga que a entrada foi autorizada e, se o portão não abriu, peça para tentar o leitor ou aguardar o morador.',
  });
  for (const estado of ['negado', 'expirado']) {
    const api = apiFalsa({ async iaPedido() { throw prazo(); }, async iaSituacao() { return { estado }; } });
    assert.deepEqual(await criarExecutor({ api, idChamada: 1, log: silencio })('avisar_morador', aviso), { erro: 'indisponivel' }, estado);
  }
});

// Ciclos 14/12 (item 11): o prazo da foto virava "indisponivel" e a IA tentava de novo sem limite próprio.
test('tirar_foto: erro sem status vira falhou (conta no limite); pedido_em_andamento passa igual; 409 segue', async () => {
  const prazo = () => Object.assign(new Error('timeout'), { name: 'TimeoutError' });
  const caiu = apiFalsa({ async iaFoto() { throw prazo(); } });
  const ex = criarExecutor({ api: caiu, idChamada: 1, log: silencio, limites: { tirar_foto: 2 } });
  assert.deepEqual(await ex('tirar_foto', {}), { ok: false, motivo: 'falhou' });
  assert.deepEqual(await ex('tirar_foto', {}), { ok: false, motivo: 'falhou' });
  assert.deepEqual(await ex('tirar_foto', {}), { erro: 'limite' });
  const andamento = apiFalsa({ async iaFoto() { return { ok: false, motivo: 'pedido_em_andamento' }; } });
  assert.deepEqual(await criarExecutor({ api: andamento, idChamada: 1, log: silencio })('tirar_foto', {}), { ok: false, motivo: 'pedido_em_andamento' });
  const fora = apiFalsa({ async iaFoto() { throw Object.assign(new Error('API 409'), { status: 409 }); } });
  assert.deepEqual(await criarExecutor({ api: fora, idChamada: 1, log: silencio })('tirar_foto', {}), { erro: 'fora_da_ia' });
});

test('esperados_hoje repassa nome, documento e documento_tipo; documento_invalido chega à IA e gasta o limite (leva 2, A5)', async () => {
  const respostas = [];
  const api = apiFalsa({
    async iaEsperado(id, nome, doc) { api.chamadas.push(['iaEsperado', id, nome, doc]); return respostas.shift() ?? { esperado: 'convite' }; },
  });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Vinicius Rufini' }), { esperado: 'convite' });
  respostas.push({ esperado: 'documento_invalido' }, { esperado: 'documento_invalido' });
  const dito = { nome_visitante: 'Vinicius Rufini', documento: ' 534 664 885 2 ', documento_tipo: 'cpf' };
  assert.deepEqual(await ex('esperados_hoje', dito), { esperado: 'documento_invalido' });
  // 2ª resposta documento_invalido na chamada (API sem o teto): o executor confere de novo só pelo nome e o
  // convite do nome certo fica (integração 12/12: um teto só, o da API, com o mesmo resultado).
  assert.deepEqual(await ex('esperados_hoje', dito), {
    esperado: 'convite',
    seguir_sem_documento: true,
    instrucao: 'O documento ficou de fora (não conferiu duas vezes): não peça de novo. Siga o esperado que veio, conferido pelo nome.',
  });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Vinicius Rufini' }), { erro: 'limite' });
  assert.deepEqual(api.de('iaEsperado'), [
    ['iaEsperado', 1, 'Vinicius Rufini', undefined],
    ['iaEsperado', 1, 'Vinicius Rufini', { documento: '534 664 885 2', documento_tipo: 'cpf' }],
    ['iaEsperado', 1, 'Vinicius Rufini', { documento: '534 664 885 2', documento_tipo: 'cpf' }],
    ['iaEsperado', 1, 'Vinicius Rufini', undefined],
  ]);
  const invalido = { erro: 'argumentos_invalidos' };
  assert.deepEqual(semSaida(await ex('esperados_hoje', { nome_visitante: 'Ana', documento: 'x'.repeat(121) })), { ...invalido, campo: 'documento' });
  assert.deepEqual(semSaida(await ex('esperados_hoje', { nome_visitante: 'Ana', documento: '1', documento_tipo: 'cnh' })), { ...invalido, campo: 'documento_tipo' });
  assert.deepEqual(semSaida(await ex('esperados_hoje', { nome_visitante: 'Ana', documento: 12 })), { ...invalido, campo: 'documento' });
});

test('esperados_hoje repassa convite_fora_do_horario à IA (bancada 29/11, chamada 52); a descrição explica', async () => {
  const api = apiFalsa({ async iaEsperado() { return { esperado: 'convite_fora_do_horario' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Vinicius Rufini' }), { esperado: 'convite_fora_do_horario' });
  const f = FERRAMENTAS.find((x) => x.name === 'esperados_hoje');
  assert.match(f.description, /convite_fora_do_horario: o convite é de hoje, mas ainda não está no horário/);
});

// N2 (12/12, chamada 218): depois do pedido enviado o visitante disse "sim, é que eu falo meu nome, mas
// não sou eu."; o morador autorizou e a chamada ficou "normal". A contradição marca suspeita (o encerrar
// não volta a normal) e, com o pedido pendente, alerta o síndico na hora (cota de suspeita).
const FALA_218 = 'Sim, é que eu falo meu nome, mas não sou eu.';
const visita218 = { nome: 'Vinícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false };

test('N2: "não sou eu" com o pedido pendente → alerta de suspeita ao síndico na hora e o fim sai suspeita', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  t.motor.falarUsuario(FALA_218);
  await assentar();
  const alertas = api.de('iaAlerta');
  assert.equal(alertas.length, 1);
  assert.equal(alertas[0][2].urgente, false, 'cota de suspeita, nunca a da emergência');
  assert.match(alertas[0][2].motivo, /nome/);
  assert.doesNotMatch(alertas[0][2].motivo, /Vin[ií]cius|Vilela/, 'o alerta não leva o nome');
  // Repetir a frase não alerta de novo.
  t.motor.falarIa('Você gostaria de corrigir o seu nome?');
  t.motor.falarUsuario('Não sou eu, já disse.');
  await assentar();
  assert.equal(api.de('iaAlerta').length, 1);
  // A IA encerra como "normal": o relatório sai suspeita, com a nota no resumo.
  t.motor.falarIa('Até logo!', 500);
  await t.motor.chamarFerramenta('encerrar', { resumo: 'Visita para o 106; morador autorizou.', classificacao: 'normal' });
  await t.tempo.avancar(4000);
  await t.agente.ocioso();
  const rel = api.de('iaFim')[0][2];
  assert.equal(rel.classificacao, 'suspeita');
  assert.match(rel.resumo, /não é o dele/);
  assert.ok(rel.resumo.length <= 200);
});

test('N2: a contradição antes do pedido marca suspeita e alerta quando o pedido sai', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarUsuario('Esse nome não é o meu.');
  await assentar();
  assert.equal(api.de('iaAlerta').length, 0, 'sem pedido pendente, ainda não alerta');
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  await assentar();
  assert.equal(api.de('iaAlerta').length, 1);
  const r = await t.agente.encerrar('origem');
  assert.equal(r.classificacao, 'suspeita');
});

test('N2: com a contradição, a emergência continua urgente', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarUsuario(FALA_218);
  assert.equal((await t.motor.chamarFerramenta('alertar_sindico', { motivo: 'assalto no portão', urgente: true })).ok, true);
  const r = await t.agente.encerrar('origem');
  assert.equal(r.classificacao, 'urgente');
});

// Revisão N2 (12/12): a confirmação do nome ("…, certo?") é o fluxo mais comum da visita e o
// reconhecimento erra o nome com frequência: a correção do visitante não é contradição.
test('N2: a correção do nome na confirmação ("…, certo?") não marca suspeita nem alerta', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa('Nisio Vilela, para o A 106, certo?');
  t.motor.falarUsuario('Não, Nisio não é o meu nome.');
  t.motor.falarIa('Desculpe. Pode repetir o seu nome completo?');
  t.motor.falarUsuario('Vinícius Vilela.');
  t.motor.falarIa('Vinícius Vilela, para o A 106, certo?');
  t.motor.falarUsuario('Não, não é meu nome, é Vinícius.');
  await assentar();
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  await assentar();
  assert.equal(api.de('iaAlerta').length, 0);
  const r = await t.agente.encerrar('origem');
  assert.notEqual(r.classificacao, 'suspeita');
});

test('N2: depois do pedido, a negação vale mesmo que a última fala da IA termine em "certo?"', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  t.motor.falarIa('O morador foi avisado e responde pelo aplicativo, certo?');
  t.motor.falarUsuario(FALA_218);
  await assentar();
  assert.equal(api.de('iaAlerta').length, 1);
});

test('N2: na entrega, o entregador dizer que o nome não é o dele não marca suspeita', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  const entrega = { nome: 'Carlos', motivo: 'entrega', tipo: 'entrega', consentimento_rosto: false };
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', entrega)).ok, true);
  t.motor.falarUsuario('Esse nome não é o meu.');
  await assentar();
  assert.equal(api.de('iaAlerta').length, 0);
  const r = await t.agente.encerrar('origem');
  assert.notEqual(r.classificacao, 'suspeita');
});

test('N2: na entrega, o "não é o meu nome" dito antes do pedido não alerta quando o pedido sai', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarUsuario('Esse nome não é o meu.');
  await assentar();
  const entrega = { nome: 'Carlos', motivo: 'entrega', tipo: 'entrega', consentimento_rosto: false };
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', entrega)).ok, true);
  await assentar();
  assert.equal(api.de('iaAlerta').length, 0);
  assert.notEqual((await t.agente.encerrar('origem')).classificacao, 'suspeita');
});

// Desencontros (12/12): o motorista/acompanhante que explica quem vai entrar, a correção do nome depois
// de uma confirmação que não termina em "certo?" e a fala picada pelo reconhecimento ("Não sou eu." +
// "É a minha mãe que vai entrar…") viravam alerta ao síndico e chamada suspeita.
test('N2 (desencontros): acompanhante, correção depois de "é isso mesmo?"/"O seu nome é X?" e fala picada não alertam', async () => {
  const roteiros = [
    [['ia', 'Qual o motivo da visita?'], ['v', 'Precisa? Não sou eu que vou entrar, só vim deixar minha sogra.']],
    [['ia', 'Qual é o seu nome completo?'], ['v', 'Não sou eu não, eu sou só o motorista dela.']],
    [['ia', 'Nísio Vilela, é isso mesmo?'], ['v', 'Não, esse não é o meu nome, é Vinícius.']],
    [['ia', 'Nísio Vilela. Confirma?'], ['v', 'Não, Nísio não é o meu nome.']],
    [['ia', 'O seu nome é Nísio Vilela?'], ['v', 'Não é meu nome não, moça. Vinícius.']],
    [['ia', 'Qual é o seu nome completo?'], ['v', 'Não sou eu.'], ['v', 'É a Maria.']],
    [['ia', 'Qual é o seu nome completo?'], ['v', 'Não sou eu.'], ['espera', 3000], ['v', 'É a minha mãe que vai entrar, Maria Souza.']],
  ];
  for (const roteiro of roteiros) {
    const api = apiFalsa();
    const t = await conversando({ api });
    for (const [quem, x] of roteiro) {
      if (quem === 'ia') t.motor.falarIa(x);
      else if (quem === 'v') t.motor.falarUsuario(x);
      else await t.tempo.avancar(x);
    }
    await assentar();
    assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
    await assentar();
    const desc = roteiro.map(([, x]) => x).join(' / ');
    assert.equal(api.de('iaAlerta').length, 0, desc);
    assert.notEqual((await t.agente.encerrar('origem')).classificacao, 'suspeita', desc);
  }
});

test('N2 (desencontros): a contradição picada ("Não sou eu." + "É o nome do meu primo.") continua suspeita', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa('Qual é o seu nome completo?');
  t.motor.falarUsuario('Não sou eu.');
  t.motor.falarUsuario('É o nome do meu primo.');
  await assentar();
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  await assentar();
  assert.equal(api.de('iaAlerta').length, 1);
  assert.equal((await t.agente.encerrar('origem')).classificacao, 'suspeita');
});

// Revisão dos desencontros (12/12): com o bloco inteiro do visitante desde a última fala da IA, "Tá bom,
// obrigado." antes do "Não sou eu." tirava o alerta da família 218.
test('N2 (revisão): depois do "Aguarde", o "Não sou eu." numa fala separada ainda alerta', async () => {
  for (const falas of [['Tá bom, obrigado.', 'Não sou eu.'], ['Ok.', 'Eu falei Vinícius, mas não sou eu.']]) {
    const api = apiFalsa();
    const t = await conversando({ api });
    assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
    t.motor.falarIa('Aguarde, o morador foi avisado.');
    for (const f of falas) {
      t.motor.falarUsuario(f);
      await t.tempo.avancar(5000);
    }
    await assentar();
    assert.equal(api.de('iaAlerta').length, 1, falas.join(' / '));
  }
});

test('N2: sem contradição a classificação da IA vale como sempre', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', visita218)).ok, true);
  t.motor.falarUsuario('Sim, isso mesmo.');
  await assentar();
  assert.equal(api.de('iaAlerta').length, 0);
  t.motor.falarIa('Até logo!', 500);
  await t.motor.chamarFerramenta('encerrar', { resumo: 'Visita.', classificacao: 'normal' });
  await t.tempo.avancar(4000);
  await t.agente.ocioso();
  assert.equal(api.de('iaFim')[0][2].classificacao, 'normal');
  assert.equal(api.de('iaFim')[0][2].resumo, 'Visita.');
});

// N3 (12/12, chamada 136): "tenho six seven" à pergunta da idade e a IA seguiu para a foto. Antes da
// foto o agente confere a resposta: ambígua → pergunta de novo uma vez; ainda ambígua → sem rosto.
const PERGUNTA_ROSTO_IA = 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.';
const PERGUNTA_IDADE_IA = 'Você tem 18 anos ou mais?';

test('N3: idade ambígua antes da foto → pede de novo uma vez; ainda ambígua → sem rosto (sem foto na API)', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho six seven.');
  const r1 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r1.ok, false);
  assert.equal(r1.motivo, 'idade_nao_clara');
  // 12/12 (dono): a repetição pede a idade ("Qual a sua idade?"), não "sim ou não".
  assert.match(r1.orientacao, /Qual a sua idade\?/);
  assert.match(r1.orientacao, /Nunca peça sim ou não/);
  t.motor.falarIa('Desculpe, não entendi. Qual a sua idade?');
  t.motor.falarUsuario('Six seven.');
  const r2 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r2.ok, false);
  assert.equal(r2.motivo, 'sem_idade');
  assert.match(r2.orientacao, /consentimento_rosto falso/);
  assert.match(r2.orientacao, /sem o reconhecimento facial/);
  assert.equal(api.de('iaFoto').length, 0, 'nenhuma foto sem a maioridade clara');
});

// Desencontros (12/12, prompt-x-codigo#4): "vinte e dois anos" chega "dois anos" (o meio-duplex come o
// começo) e a nova pergunta pedia o número seco de novo — o segundo "dois" virava sem_idade para quem
// tem 22. A nova pergunta põe "eu tenho" na frente (absorve o corte) e, cortada de novo, a idade vai
// por sim ou não (teto: 3 perguntas).
test('desencontros: idade cortada ("dois anos") → repete com "eu tenho"; cortada de novo → sim ou não; depois a foto', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('dois anos');
  const r1 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r1.motivo, 'idade_nao_clara');
  assert.match(r1.orientacao, /começando com eu tenho/);
  const repete = r1.orientacao.match(/"([^"]*eu tenho[^"]*)"/)[1];
  t.motor.falarIa(repete);
  t.motor.falarUsuario('dois');
  const r2 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r2.motivo, 'idade_nao_clara', 'o segundo corte não tira o rosto de quem disse a idade');
  assert.match(r2.orientacao, /Você tem 18 anos ou mais\?/);
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho.');
  // a foto espera a fala da IA na fila tocar (ESPERA_FALA_ANTES_DA_FOTO_MS)
  const foto = t.motor.chamarFerramenta('tirar_foto', {});
  await t.tempo.avancar(7000);
  assert.deepEqual(await foto, { ok: true });
  // teto: ainda ambígua na 3ª → sem rosto
  const api2 = apiFalsa();
  const t2 = await conversando({ api: api2 });
  t2.motor.falarIa(PERGUNTA_ROSTO_IA);
  t2.motor.falarUsuario('Sim.');
  t2.motor.falarIa(PERGUNTA_IDADE_IA);
  t2.motor.falarUsuario('dois anos');
  await t2.motor.chamarFerramenta('tirar_foto', {});
  t2.motor.falarIa(repete);
  t2.motor.falarUsuario('dois');
  await t2.motor.chamarFerramenta('tirar_foto', {});
  t2.motor.falarIa(PERGUNTA_IDADE_IA);
  t2.motor.falarUsuario('Dois.');
  assert.equal((await t2.motor.chamarFerramenta('tirar_foto', {})).motivo, 'sem_idade');
  assert.equal(api2.de('iaFoto').length, 0);
});

test('N3: idade clara na segunda pergunta → a foto sai', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho six seven.');
  assert.equal((await tirarFoto(t)).motivo, 'idade_nao_clara');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho vinte e cinco anos.');
  assert.deepEqual(await tirarFoto(t), { ok: true });
  assert.equal(api.de('iaFoto').length, 1);
});

test('N3: menor de idade antes da foto → sem rosto na hora', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Pode.');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho dezesseis.');
  assert.equal((await t.motor.chamarFerramenta('tirar_foto', {})).motivo, 'sem_idade');
  assert.equal(api.de('iaFoto').length, 0);
});

// Revisão N3 (12/12): sem a pergunta da idade (ou do rosto) na fala, a foto não ia à API sem nenhuma
// conferência (snapshot + Rekognition antes de saber se é adulto e se autorizou).
test('revisão N3: tirar_foto sem a pergunta da idade não chama iaFoto; na 2ª vez sem a pergunta → sem_idade', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  const r1 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r1.motivo, 'idade_nao_clara');
  assert.match(r1.orientacao, /Você tem 18 anos ou mais\?/);
  const r2 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r2.motivo, 'sem_idade');
  assert.equal(api.de('iaFoto').length, 0);
});

// Ciclos 14/12 (sintético, rodadas 1 e 2): o Nova Sonic chamava esperados_hoje logo depois do motivo, antes da
// pergunta do documento, e o cadastro de quem já veio (achado pelo CPF) nunca aparecia. Trava no agente.
test('ciclos 14/12: esperados_hoje de visita sem a pergunta do documento é segurado uma vez (sem API nem uso); depois passa', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  const consulta = { nome_visitante: 'Ana Lima', tipo: 'visita' };
  const r1 = await t.motor.chamarFerramenta('esperados_hoje', consulta);
  assert.equal(r1.esperado, 'aguarde_documento');
  assert.match(r1.orientacao, /"Se quiser, diga o número do seu CPF ou RG\." Depois chame esperados_hoje de novo/);
  assert.equal(api.de('iaEsperado').length, 0, 'segurado: não vai à API');
  // Depois da trava, sempre passa (mesmo sem a pergunta na fala) e o limite de 3 continua inteiro.
  for (let i = 0; i < 3; i += 1) assert.equal((await t.motor.chamarFerramenta('esperados_hoje', consulta)).esperado, 'convite');
  assert.equal(api.de('iaEsperado').length, 3);
  assert.deepEqual(await t.motor.chamarFerramenta('esperados_hoje', consulta), { erro: 'limite' });
});

test('ciclos 14/12: esperados_hoje passa direto com documento, em entrega/outro, e quando a IA já perguntou o CPF/RG (ou sem tipo, segura)', async () => {
  const casos = [
    ['com documento', { nome_visitante: 'Ana Lima', tipo: 'visita', documento: '52998224725', documento_tipo: 'cpf' }, null],
    ['entrega', { nome_visitante: 'Carlos', tipo: 'entrega' }, null],
    ['outro', { nome_visitante: 'Carlos', tipo: 'outro' }, null],
    ['pergunta do CPF/RG feita (a pessoa não quis)', { nome_visitante: 'Ana Lima', tipo: 'servico' }, 'Se quiser, diga o número do seu CPF ou RG.'],
    ['pergunta do documento com outra frase', { nome_visitante: 'Ana Lima', tipo: 'visita' }, 'Qual é o seu documento?'],
  ];
  for (const [caso, args, pergunta] of casos) {
    const api = apiFalsa();
    const t = await conversando({ api });
    if (pergunta) {
      t.motor.falarIa(pergunta);
      t.motor.falarUsuario('Prefiro não dizer.');
    }
    const r = await t.motor.chamarFerramenta('esperados_hoje', args);
    assert.notEqual(r.esperado, 'aguarde_documento', caso);
    assert.equal(api.de('iaEsperado').length, 1, caso);
  }
  // Sem tipo (o padrão é visita) e serviço sem a pergunta: segura.
  for (const args of [{ nome_visitante: 'Ana Lima' }, { nome_visitante: 'Ana Lima', tipo: 'servico' }]) {
    const t = await conversando({ api: apiFalsa() });
    assert.equal((await t.motor.chamarFerramenta('esperados_hoje', args)).esperado, 'aguarde_documento', JSON.stringify(args));
  }
});

test('revisão N3: pergunta da idade com outra frase ("A senhora tem mais de 18 anos?") conta', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  t.motor.falarIa('A senhora tem mais de 18 anos?');
  t.motor.falarUsuario('Sim, senhora.');
  assert.deepEqual(await tirarFoto(t), { ok: true });
});

test('revisão N3: tirar_foto sem a pergunta do rosto não chama iaFoto (pergunta de novo; depois sem rosto)', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho.');
  const r1 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r1.motivo, 'consentimento_nao_claro');
  assert.match(r1.orientacao, /você autoriza cadastrar o seu rosto/i);
  const r2 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r2.motivo, 'sem_consentimento');
  assert.match(r2.orientacao, /consentimento_rosto falso/);
  assert.equal(api.de('iaFoto').length, 0);
});

test('revisão N3: não ao rosto → sem_consentimento na hora, sem foto', async () => {
  const api = apiFalsa();
  const t = await conversando({ api });
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Não, prefiro sem.');
  assert.equal((await t.motor.chamarFerramenta('tirar_foto', {})).motivo, 'sem_consentimento');
  assert.equal(api.de('iaFoto').length, 0);
});

// -------------------------------------------------------------- tirar_foto (bancada 29/11)

test('tirar_foto: sem argumentos, descrição pede para olhar de frente, perto, sem boné/óculos escuros', () => {
  const f = FERRAMENTAS.find((x) => x.name === 'tirar_foto');
  assert.deepEqual(f.inputSchema, { type: 'object', properties: {}, required: [] });
  assert.equal(
    f.description,
    'Tira a foto do rosto de quem está no portão para o cadastro. Antes, peça para a pessoa olhar de frente para a câmera, perto, sem boné/óculos escuros. Responde ok ou o que corrigir.',
  );
});

test('tirar_foto chama api.iaFoto e devolve só { ok } (nunca imagem nem dados do rosto)', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 9, log: silencio });
  assert.deepEqual(await ex('tirar_foto', { qualquer: 'coisa' }), { ok: true });
  assert.deepEqual(api.de('iaFoto'), [['iaFoto', 9]]);
});

test('tirar_foto repassa só os motivos conhecidos; o resto vira falhou', async () => {
  const motivos = ['sem_rosto', 'mais_de_um', 'rosto_pequeno', 'fora_do_centro', 'de_lado', 'escuro', 'borrado', 'sem_camera', 'falhou'];
  for (const motivo of motivos) {
    const api = apiFalsa({ async iaFoto() { return { ok: false, motivo, caixa: { x: 1 } }; } });
    const ex = criarExecutor({ api, idChamada: 1, log: silencio });
    assert.deepEqual(await ex('tirar_foto', {}), { ok: false, motivo }, motivo);
  }
  const api = apiFalsa({ async iaFoto() { return { ok: false, motivo: 'AccessDeniedException' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('tirar_foto', {}), { ok: false, motivo: 'falhou' });
});

test('tirar_foto: 4 por chamada; a 5ª volta limite sem ir à API', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  for (let i = 0; i < 4; i += 1) assert.deepEqual(await ex('tirar_foto', {}), { ok: true });
  assert.deepEqual(await ex('tirar_foto', {}), { erro: 'limite' });
  assert.equal(api.de('iaFoto').length, 4);
});

// ------------------------------------------- leva 2, D: consentimento conferido na fala (auditoria C1)

test('avisar_morador com consentimento_rosto true: o agente confere a resposta do visitante na transcrição', async () => {
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: (m) => linhas.push(m), error() {} };
  const t = await conversando({ log });
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('pode sem foto');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('sim');
  const args = { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true };
  assert.deepEqual(await t.motor.chamarFerramenta('avisar_morador', args), { ok: true, estado: 'pendente' });
  assert.equal(t.api.de('iaPedido')[0][2].consentimento_rosto, false);
  assert.equal('maior_idade' in t.api.de('iaPedido')[0][2], false);
  assert.ok(linhas.some((l) => /consentimento_rosto rebaixado/.test(l)), linhas.join('\n'));
});

test('sim claro no rosto e na idade: mantém, e a fala que justificou vai no log (mascarada)', async () => {
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: (m) => linhas.push(m), error() {} };
  const t = await conversando({ log });
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('sim, pode');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('tenho 25, meu CPF é 453.466.488-52');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  assert.deepEqual([t.api.de('iaPedido')[0][2].consentimento_rosto, t.api.de('iaPedido')[0][2].maior_idade], [true, true]);
  const prova = linhas.find((l) => /consentimento_rosto mantido/.test(l));
  assert.ok(prova && prova.includes('"sim, pode"') && prova.includes('tenho 25'), linhas.join('\n'));
  assert.ok(!linhas.some((l) => l.includes('453')), 'CPF fora do log');
});

// C06 (12/12): a fala só ia ao journald; a transcrição some em 30 dias e a declaração ficava sem prova.
test('sim claro: o pedido leva a prova (as duas falas mascaradas e a versão das perguntas)', async () => {
  const t = await conversando();
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('sim, pode');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('tenho 25, meu CPF é 453.466.488-52');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  const prova = t.api.de('iaPedido')[0][2].prova_consentimento;
  assert.equal(prova.versao, VERSAO_PERGUNTAS_CONSENTIMENTO);
  assert.equal(prova.rosto, 'sim, pode');
  assert.match(prova.idade, /^tenho 25/);
  assert.doesNotMatch(JSON.stringify(prova), /453/);
});

// Desencontros (12/12, sim-nao#5): o agente anotava a idade dita em anos na prova, mas o executor
// remontava a prova só com versão, rosto e idade — idade_anos nunca chegava à API.
test('desencontros: a idade dita em anos chega à API na prova (idade_anos); só o sim, sem número, não leva', async () => {
  for (const [idade, anos] of [['Tenho vinte e dois anos.', 22], ['Tenho 35.', 35], ['Tenho sim.', undefined]]) {
    const t = await conversando();
    t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
    t.motor.falarUsuario('Pode.');
    t.motor.falarIa('Você tem 18 anos ou mais?');
    t.motor.falarUsuario(idade);
    await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
    const prova = t.api.de('iaPedido')[0][2].prova_consentimento;
    assert.equal(prova.idade_anos, anos, idade);
  }
});

// 12/12 (revisão da integração): a prova usava o mascararTexto (só 9+ dígitos) e a transcrição, a
// regra da janela do documento; o pedaço do CPF dito junto do sim ficava cru na prova, que não tem prazo.
test('prova do consentimento com a máscara da transcrição: pedaço de CPF junto do sim não fica na prova', async () => {
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: (m) => linhas.push(m), error() {} };
  const t = await conversando({ log });
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('sim, pode, o final do CPF é 488 52');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('tenho 25');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  const corpo = t.api.de('iaPedido')[0][2];
  assert.deepEqual([corpo.consentimento_rosto, corpo.maior_idade], [true, true]);
  assert.match(corpo.prova_consentimento.rosto, /^sim, pode/);
  assert.doesNotMatch(corpo.prova_consentimento.rosto, /488|52/);
  assert.match(corpo.prova_consentimento.idade, /^tenho 25/);
  assert.ok(!linhas.some((l) => /488/.test(l)), linhas.join('\n'));
});

test('sem sim claro, ou prova inventada pelo modelo: nada de prova no pedido', async () => {
  const t = await conversando();
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('não');
  const falsa = { versao: 'x', rosto: 'sim', idade: 'sim' };
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true, prova_consentimento: falsa });
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, prova_consentimento: falsa });
  for (const [, , corpo] of t.api.de('iaPedido')) assert.equal('prova_consentimento' in corpo, false);
});

test('idade dita menor que 18 → maior_idade falso (rosto não vai)', async () => {
  const t = await conversando();
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('sim');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('tenho dezessete');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  assert.deepEqual([t.api.de('iaPedido')[0][2].consentimento_rosto, t.api.de('iaPedido')[0][2].maior_idade], [true, false]);
});

// ------------------------------------------- leva 2, E: esperados_hoje com tipo e sem_unidade (auditoria E1)

test('esperados_hoje: tipo vai à API; sem_unidade chega à IA e não gasta a consulta; tipo fora do enum é inválido', async () => {
  const respostas = [{ esperado: 'sem_unidade' }, { esperado: 'sem_unidade' }, { esperado: 'sem_unidade' }, { esperado: 'entrega' }];
  const api = apiFalsa({
    async iaEsperado(id, nome, extra) { api.chamadas.push(['iaEsperado', id, nome, extra]); return respostas.shift() ?? { esperado: 'nao' }; },
  });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  for (let i = 0; i < 3; i += 1) assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Zé', tipo: 'entrega' }), { esperado: 'sem_unidade' });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Zé', tipo: 'entrega' }), { esperado: 'entrega' });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Zé' }), { esperado: 'nao' });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Zé', documento: '529.982.247-25', documento_tipo: 'cpf', tipo: 'visita' }), { esperado: 'nao' });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Zé' }), { erro: 'limite' });
  assert.deepEqual(semSaida(await ex('esperados_hoje', { nome_visitante: 'Zé', tipo: 'pizza' })), { erro: 'argumentos_invalidos', campo: 'tipo' });
  assert.deepEqual(api.de('iaEsperado').slice(3), [
    ['iaEsperado', 1, 'Zé', { tipo: 'entrega' }],
    ['iaEsperado', 1, 'Zé', undefined],
    ['iaEsperado', 1, 'Zé', { documento: '529.982.247-25', documento_tipo: 'cpf', tipo: 'visita' }],
  ]);
});

test('leva 2, F2: o relatório do fim leva a transcrição sem CPF nem telefone ditos', async () => {
  const t = await conversando();
  t.motor.falarUsuario('meu CPF é quatro cinco três quatro meia meia quatro oito oito cinco dois');
  t.motor.falarIa('Confirmando 453.466.488-52?');
  t.motor.falarUsuario('isso');
  // 11/12: o "meu CPF é" do visitante abre a janela do documento; a unidade dita depois que a IA
  // passa a outro assunto fica.
  t.motor.falarIa('Obrigada. Para qual unidade?');
  t.motor.falarUsuario('bloco A 106');
  await t.agente.encerrar('origem');
  await t.agente.ocioso();
  const textos = t.api.de('iaFim')[0][2].transcricao.map((f) => f.texto);
  assert.ok(textos.includes('meu CPF é [removido]'), textos.join(' | '));
  assert.ok(textos.includes('Confirmando [removido]?'));
  assert.ok(textos.includes('bloco A 106'), textos.join(' | '));
});

test('revisão final M2: o CPF ditado em pedaços (uma fala por pausa) sai da transcrição do fim', async () => {
  const t = await conversando();
  t.motor.falarIa('Qual é o seu CPF?');
  t.motor.falarUsuario('quatro cinco três');
  t.motor.falarUsuario('quatro meia meia');
  t.motor.falarUsuario('quatro oito oito');
  t.motor.falarUsuario('cinco dois');
  await t.agente.encerrar('origem');
  await t.agente.ocioso();
  const textos = t.api.de('iaFim')[0][2].transcricao.map((f) => f.texto).join(' | ');
  assert.doesNotMatch(textos, /quatro|meia|oito oito/, textos);
});

// ------------------------------------------- leva 3 (visitante sintético com o Nova Sonic real)

const NUDGE_AVISO = 'Você ainda não chamou avisar_morador. Chame agora com os dados que já tem.';
const NUDGE_ENCERRAR = 'Antes de encerrar, avise o morador com avisar_morador (sem rosto se não houve consentimento).';
const PERGUNTA_ROSTO_T = 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.';
const comLog = () => {
  const linhas = [];
  return { linhas, log: { info: (m) => linhas.push(m), warn: (m) => linhas.push(m), error() {} } };
};
const sistemas = (t) => t.motor.textos.filter((x) => x.startsWith('[sistema]'));
const cobrancas = (t, frase) => sistemas(t).filter((x) => x.includes(frase)).length;

test('leva 3, R1: a IA diz que está avisando o morador sem ter chamado avisar_morador → [sistema] manda chamar agora (log)', async () => {
  const { linhas, log } = comLog();
  const t = await conversando({ log });
  t.motor.falarIa('Um instante. Estou avisando o morador e aguardando a resposta.');
  await t.tempo.avancar(500);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0, 'espera um pouco: a ferramenta pode vir logo depois da fala');
  await t.tempo.avancar(4000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 1);
  assert.ok(linhas.some((l) => /disse que avisou o morador sem avisar_morador/.test(l)), linhas.join('\n'));
});

test('leva 3, R1: no máximo 2 cobranças por sessão', async () => {
  const t = await conversando();
  for (let i = 0; i < 4; i += 1) {
    t.motor.falarIa('Já avisei o morador.');
    t.motor.falarUsuario('ok');
    await t.tempo.avancar(4000);
  }
  assert.equal(cobrancas(t, NUDGE_AVISO), 2);
});

test('leva 3, R1: avisar_morador chamado logo depois da fala (ou já ok antes) não gera cobrança', async () => {
  const t = await conversando();
  t.motor.falarIa('Estou avisando o morador.');
  await t.tempo.avancar(1000);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.tempo.avancar(5000);
  t.motor.falarIa('Avisei o morador, aguardando a resposta.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
});

test('R-enum/R-emerg: a fala única do nome do morador e "Enviei um alerta ao síndico" não acionam a cobrança do aviso', async () => {
  const { afirmaAvisoAoMorador: afirma, prometeAvisoAoMorador: promete } = await import('../src/ia/cobranca-aviso.js');
  for (const fala of ['Vou tentar avisar o morador; se não conseguir, peço o bloco e o apartamento.', 'Enviei um alerta ao síndico.']) {
    assert.equal(afirma(fala), false, fala);
    assert.equal(promete(fala), false, fala);
  }
});

test('leva 3, R1: "avisei o síndico" e "vou avisar o morador" não são afirmação de aviso ao morador; chamar_morador ok também conta', async () => {
  const t = await conversando();
  t.motor.falarIa('Avisei o síndico. Ligue 190.');
  t.motor.falarIa('Vou avisar o morador, um instante.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.motor.falarIa('Estou chamando o morador, aguardando a resposta.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
});

test('leva 3, R1: "vou avisar o morador" sem avisar_morador em 8 s → cobrança (sintético real: prometeu e encerrou)', async () => {
  const t = await conversando();
  t.motor.falarIa('Aguarde um instante, vou avisar o morador.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0, 'a promessa ganha mais tempo que a afirmação');
  await t.tempo.avancar(4000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 1);
});

test('leva 3, R1: "vou avisar o morador" seguido de avisar_morador não gera cobrança', async () => {
  const t = await conversando();
  t.motor.falarIa('Vou avisar o morador, um instante.');
  await t.tempo.avancar(2000);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
});

/** Unidade identificada e nome perguntado e respondido: a sessão já tem o que o aviso precisa. */
async function comCadastro(t) {
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco A 106' });
  t.motor.falarIa('Qual é o seu nome completo?');
  t.motor.falarUsuario('Ana Lima');
  await t.tempo.avancar(3000);
}

test('leva 3, R2: encerrar sem avisar_morador com unidade e nome ditos → não encerra, [sistema] manda avisar (uma vez)', async () => {
  const { linhas, log } = comLog();
  const t = await conversando({ log });
  await comCadastro(t);
  t.motor.falarIa(PERGUNTA_ROSTO_T);
  t.motor.falarUsuario('uhum');
  t.motor.falarIa('Boa noite.');
  const r = await t.motor.chamarFerramenta('encerrar', { resumo: 'Visita.', classificacao: 'normal' });
  assert.deepEqual(r, { ok: false, motivo: 'avise_o_morador_antes' });
  assert.equal(cobrancas(t, NUDGE_ENCERRAR), 1);
  assert.ok(linhas.some((l) => /encerrar sem avisar_morador/.test(l)), linhas.join('\n'));
  await t.tempo.avancar(5000);
  assert.equal(t.terminos.length, 0, 'a conversa segue');
  // Segunda vez: encerra (a cobrança é uma só).
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Visita.', classificacao: 'normal' }), { ok: true });
  await t.tempo.avancar(5000);
  assert.equal(t.terminos.length, 1);
});

test('leva 3, R2: encerra direto quando não faltava aviso (sem nome, sem unidade, ou já avisado)', async () => {
  // sem nome dito
  let t = await conversando();
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco A 106' });
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
  // sem unidade (portaria geral, identificar_unidade não achou)
  t = await conversando({
    api: apiFalsa({ async iaContexto() { return { ...CONTEXTO, tipo: 'facial_geral', unidade: null }; }, async iaUnidade() { return { encontrada: false }; } }),
  });
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco Z 900' });
  t.motor.falarIa('Qual é o seu nome?');
  t.motor.falarUsuario('Ana Lima');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
  // já avisado (mesmo que o aviso não tenha dado certo)
  t = await conversando({ api: apiFalsa({ async iaPedido() { return { ok: false, motivo: 'sem_contato' }; } }) });
  await comCadastro(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
});

test('leva 3, R2: emergência, pergunta ao condomínio, bloqueio, desistência e silêncio encerram sem aviso', async () => {
  const casos = {
    emergencia: (t) => t.motor.chamarFerramenta('alertar_sindico', { motivo: 'pessoa passando mal', urgente: true }),
    pergunta: (t) => t.motor.chamarFerramenta('perguntar_condominio', { pergunta: 'Que horas fecha a piscina?' }),
    desistiu: async (t) => { t.motor.falarUsuario('deixa pra lá, eu volto depois'); },
    tchau: async (t) => { t.motor.falarUsuario('tá bom, tchau'); },
    silencio: async (t) => { await t.tempo.avancar(16_000); },
  };
  for (const [nome, antes] of Object.entries(casos)) {
    const t = await conversando();
    await comCadastro(t);
    await antes(t);
    assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true }, nome);
    assert.equal(cobrancas(t, NUDGE_ENCERRAR), 0, nome);
  }
  // bloqueio: chamar_morador → nao_permitido
  const t = await conversando({ api: apiFalsa({ async iaChamar() { return { ok: false, motivo: 'nao_permitido' }; } }) });
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
});

test('bancada 29/11 (noite 2): o morador chamado não atendeu → a IA é orientada a oferecer o aviso e o encerrar sem avisar volta a ser barrado', async () => {
  const t = await conversando();
  await comCadastro(t);
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: true, toque_s: 30 });
  t.agente.aviso('O morador não atendeu.');
  const ultimo = t.motor.textos.at(-1);
  assert.match(ultimo, /^\[sistema\] O morador não atendeu\./);
  assert.match(ultimo, /ofereça avisar/i);
  assert.match(ultimo, /avisar_morador/);
  assert.match(ultimo, /pergunte o motivo/);
  assert.match(ultimo, /esperados_hoje/);
  await t.tempo.avancar(10_000);
  assert.equal(t.terminos.length, 0, 'a conversa segue com a IA');
  t.motor.falarUsuario('Ah, que pena.');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

test('revisão 29f I1: recusa no app (API) e, 32 s depois, o fim do toque (voz): a IA recebe um "não atendeu" só e a espera do aviso não é mexida', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(3000);
  t.agente.aviso('O morador não atendeu.'); // recusa
  t.motor.falarUsuario('Pode avisar.');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.tempo.avancar(27_000);
  t.motor.falarUsuario('Ainda estou aqui.');
  await t.tempo.avancar(5000);
  t.agente.aviso('O morador não atendeu.'); // fim do toque + folga, 32 s depois da recusa
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.')).length, 1);
  // Ainda esperando a resposta do avisar_morador: sem o aviso de silêncio dos 15 s.
  await t.tempo.avancar(16_000);
  assert.ok(!sistemas(t).some((x) => /silêncio/.test(x)), sistemas(t).join(' | '));
});

test('revisão 29f I2: depois da oferta do "não atendeu", a promessa "vou avisar o morador" não cobra (o cadastro do aviso está em curso); afirmar que avisou ainda cobra', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  t.motor.falarUsuario('Pode avisar, sim.');
  t.motor.falarIa('Certo, vou avisar o morador. Qual o motivo da visita?');
  await t.tempo.avancar(20_000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
  t.motor.falarIa('Pronto, já avisei o morador.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 1);
});

test('revisão 29f I2: "não" à oferta do aviso depois do "não atendeu" é desistência — encerrar passa', async () => {
  for (const fala of ['Não, obrigado.', 'Não precisa.', 'Eu ligo pra ele depois.', 'Deixa.', 'Tudo bem, não.']) {
    const t = await conversando();
    await comCadastro(t);
    await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
    t.agente.aviso('O morador não atendeu.');
    t.motor.falarIa('Não consegui falar com o morador agora. Quer que eu avise pelo aplicativo?');
    t.motor.falarUsuario(fala);
    assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true }, fala);
  }
});

test('revisão 29f I2: "não, obrigado" antes da oferta (ex.: ao rosto) não dispensa o aviso', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa(PERGUNTA_ROSTO_T);
  t.motor.falarUsuario('Não, obrigado.');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

test('bancada 29/11 (noite 2): "não atendeu" sem chamar_morador é descartado; depois de um avisar_morador já feito vai sem orientação', async () => {
  let t = await conversando();
  const antes = t.motor.textos.length;
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.length, antes);
  t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador não atendeu.');
});

test('bancada 29/11 (chamada 52): convite reconhecido (no horário ou fora) não dispensa o aviso — encerrar sem avisar_morador é barrado', async () => {
  for (const esperado of ['convite', 'convite_fora_do_horario']) {
    const t = await conversando({ api: apiFalsa({ async iaEsperado() { return { esperado }; } }) });
    t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
    await comCadastro(t);
    assert.deepEqual(await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Ana Lima' }), { esperado }, esperado);
    assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' }, esperado);
  }
});

test('leva 3, R2: unidade do contexto (o facial chamou a unidade) e a pergunta do rosto contam como cadastro feito', async () => {
  const t = await conversando(); // CONTEXTO: facial_unidade, A 106
  t.motor.falarIa(PERGUNTA_ROSTO_T);
  t.motor.falarUsuario('hã?');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

test('leva 3, R3: fala curta do visitante logo depois da anterior continua a mesma fala na transcrição (log)', async () => {
  const { linhas, log } = comLog();
  const t = await conversando({ log });
  t.motor.falarIa('Para qual unidade?');
  t.motor.falarUsuario('cento e seis do bloco');
  await t.tempo.avancar(1200);
  t.motor.falarUsuario('a');
  t.motor.falarIa('Qual é o seu nome?');
  t.motor.falarUsuario('Ana Lima');
  await t.tempo.avancar(3000); // passou da janela: fala nova
  t.motor.falarUsuario('Souza');
  t.motor.falarUsuario('é isso mesmo, pode confirmar comigo agora');
  await t.agente.encerrar('origem');
  await t.agente.ocioso();
  const vis = t.api.de('iaFim')[0][2].transcricao.filter((f) => f.papel === 'visitante').map((f) => f.texto);
  assert.deepEqual(vis, ['cento e seis do bloco a', 'Ana Lima', 'Souza', 'é isso mesmo, pode confirmar comigo agora']);
  assert.ok(linhas.some((l) => /continua a fala anterior/.test(l)), linhas.join('\n'));
});

// ------------------------------------------- leva 3, rodada 1 da revisão

test('leva 3 r1: emergência (alertar_sindico ok) e pergunta ao condomínio não geram cobrança de aviso ao morador', async () => {
  let t = await conversando();
  await t.motor.chamarFerramenta('alertar_sindico', { motivo: 'pessoa passando mal', urgente: true });
  t.motor.falarIa('Avisei o síndico, aguardando a resposta. Ligue 193.');
  t.motor.falarIa('Estou aguardando a resposta do morador também.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0, 'emergência');
  t = await conversando();
  await t.motor.chamarFerramenta('perguntar_condominio', { pergunta: 'Que horas fecha a piscina?' });
  t.motor.falarIa('A piscina fecha às 22 h. Aguardando a resposta do morador.');
  await t.tempo.avancar(5000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0, 'pergunta');
});

test('leva 3 r1: visitante calado há mais de 10 s → encerrar passa; acabou de falar → encerrar barrado', async () => {
  let t = await conversando();
  await comCadastro(t); // última fala do visitante: "Ana Lima", 3 s atrás
  t.motor.falarIa('Ainda está aí?', 1000);
  await t.tempo.avancar(9000); // 12 s desde a última fala do visitante (a fala da IA evita o aviso de silêncio)
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true }, 'foi embora calado');
  assert.equal(cobrancas(t, NUDGE_ENCERRAR), 0);
  t = await conversando();
  await comCadastro(t);
  t.motor.falarUsuario('é para visitar minha tia');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

// ------------------------------------------------------------------ R-emerg (30/11): vaga reservada

test('R-emerg: modo emergência — prompt e abertura só de emergência, só alertar_sindico e encerrar, corte em 180 s', async () => {
  const t = await conversando({ config: { modo: 'emergencia' } });
  assert.deepEqual(t.motor.opcoes.ferramentas.map((f) => f.nome), ['chamar_responsavel', 'alertar_sindico', 'encerrar']);
  assert.match(t.motor.opcoes.sistema, /Todos os atendimentos da portaria virtual estão ocupados agora/);
  assert.match(t.motor.textos[0], /Se for uma emergência, diga agora/);
  // Ferramenta fora da lista não roda.
  assert.deepEqual(await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false }), { erro: 'ferramenta_desconhecida' });
  assert.equal(t.api.de('iaPedido').length, 0);
  // A emergência funciona.
  assert.deepEqual(await t.motor.chamarFerramenta('alertar_sindico', { motivo: 'assalto', urgente: true }), { ok: true });
  // O visitante segue falando (sem o corte por silêncio): o teto da vaga reservada é 180 s.
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' }), { ok: true, toque_s: 30 });
  for (let i = 0; i < 16; i += 1) {
    t.motor.falarUsuario('Socorro, um assalto!');
    await t.tempo.avancar(11_000);
  }
  t.motor.falarUsuario('Socorro!');
  await t.tempo.avancar(1_000);
  assert.equal(t.terminos.length, 0);
  await t.tempo.avancar(4_000);
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
});

test('R-emerg: modo emergência não cobra o aviso ao morador ao encerrar', async () => {
  const t = await conversando({ config: { modo: 'emergencia' } });
  t.motor.falarUsuario('Não é emergência, obrigado.');
  t.motor.falarIa('Use o aplicativo do morador ou o PIN do convite. Até logo.', 500);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Sem emergência.', classificacao: 'normal' }), { ok: true });
});

test('esperados_hoje: contador de documento_invalido é por chamada (executor), só a partir da 2ª', async () => {
  const api = apiFalsa({ async iaEsperado() { return { esperado: 'documento_invalido' }; } });
  const a = criarExecutor({ api, idChamada: 1, log: silencio });
  const b = criarExecutor({ api, idChamada: 2, log: silencio });
  const dito = { nome_visitante: 'Ana Souza', documento: '11122233344', documento_tipo: 'cpf' };
  assert.equal((await a('esperados_hoje', dito)).seguir_sem_documento, undefined);
  assert.equal((await b('esperados_hoje', dito)).seguir_sem_documento, undefined);
  assert.equal((await a('esperados_hoje', dito)).seguir_sem_documento, true);
  assert.equal((await b('esperados_hoje', dito)).seguir_sem_documento, true);
});

test('avisar_morador: motivo "visitante estrangeiro" força consentimento_rosto=false (sem acento/caixa)', async () => {
  const api = apiFalsa({ async iaPedido(id, p) { api.chamadas.push(['iaPedido', id, p]); return { ok: true, estado: 'pendente' }; } });
  for (const motivo of ['visitante estrangeiro', 'Visitante Estrangeiro', 'VISITANTE ESTRANGEIRO.', 'visitante estrangeiro ']) {
    const ex = criarExecutor({ api, idChamada: 1, log: silencio });
    await ex('avisar_morador', { nome: 'John Smith', motivo, tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  }
  const ex2 = criarExecutor({ api, idChamada: 2, log: silencio });
  await ex2('avisar_morador', { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  const pedidos = api.de('iaPedido').map((c) => c[2]);
  for (const p of pedidos.slice(0, 4)) { assert.equal(p.consentimento_rosto, false); assert.equal('maior_idade' in p, false); }
  assert.equal(pedidos[4].consentimento_rosto, true);
});

// ------------------------------------------------------------------ auditoria M2: foto congelada depois do aviso
test('auditoria M2: depois de avisar_morador com ok, tirar_foto não chama a API e devolve pedido_em_andamento', async () => {
  const t = await conversando();
  t.motor.falarIa(PERGUNTA_ROSTO_IA);
  t.motor.falarUsuario('Sim.');
  t.motor.falarIa(PERGUNTA_IDADE_IA);
  t.motor.falarUsuario('Tenho.');
  await tirarFoto(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  const r = await tirarFoto(t);
  assert.deepEqual(r, { ok: false, motivo: 'pedido_em_andamento' });
  assert.equal(t.api.de('iaFoto').length, 1);
});

// ------------------------------------------------------------------ visitante estrangeiro (trava no código)
const INSTRUCAO_ESTRANGEIRO = 'Visitante estrangeiro';
const falarEstrangeiro = (t) => {
  t.motor.falarUsuario('and good evening i am here to visit');
  t.motor.falarUsuario('my friend in block a apartment one oh six');
};

test('estrangeiro: ao detectar, injeta UMA instrução de sistema imperativa', async () => {
  const t = await conversando();
  falarEstrangeiro(t);
  t.motor.falarUsuario('my name is john miller');
  await t.tempo.avancar(100);
  const n = sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length;
  assert.equal(n, 1);
  const txt = sistemas(t).find((x) => x.includes(INSTRUCAO_ESTRANGEIRO));
  assert.match(txt, /avisar_morador/);
  assert.match(txt, /sem pedir consentimento/i);
});

test('estrangeiro: português não dispara instrução', async () => {
  const t = await conversando();
  t.motor.falarUsuario('boa noite vim visitar meu amigo');
  t.motor.falarUsuario('bloco a cento e seis');
  await t.tempo.avancar(100);
  assert.equal(sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length, 0);
});

test('estrangeiro: tirar_foto e esperados_hoje devolvem erro instrutivo e não chamam a API', async () => {
  const t = await conversando();
  falarEstrangeiro(t);
  const r = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.equal(r.erro, 'visitante_estrangeiro');
  assert.match(r.orientacao, /avisar_morador/);
  const r2 = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'John' });
  assert.equal(r2.erro, 'visitante_estrangeiro');
});

test('estrangeiro: avisar_morador sai com motivo visitante estrangeiro e consentimento_rosto falso mesmo se o modelo mandar outro', async () => {
  const t = await conversando();
  falarEstrangeiro(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'John Miller', motivo: 'visita ao amigo', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  assert.deepEqual(t.api.de('iaPedido'), [['iaPedido', 42, { nome: 'John Miller', motivo: 'visitante estrangeiro', tipo: 'visita', consentimento_rosto: false }]]);
});

test('estrangeiro: encerrar com a unidade identificada e sem aviso avisa o morador antes (sem rosto) e encerra', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco A 106' });
  falarEstrangeiro(t);
  t.motor.falarUsuario('my name is john miller');
  await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' });
  assert.deepEqual(t.api.de('iaPedido'), [['iaPedido', 42, { nome: 'john miller', motivo: 'visitante estrangeiro', tipo: 'visita', consentimento_rosto: false }]]);
});

test('estrangeiro: fim por silêncio com a marca e sem aviso também avisa; sem unidade só encerra', async () => {
  const a = await conversando();
  await a.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco A 106' });
  falarEstrangeiro(a);
  await a.agente.encerrar('silencio');
  assert.equal(a.api.de('iaPedido').length, 1);
  assert.equal(a.api.de('iaPedido')[0][2].motivo, 'visitante estrangeiro');
  const b = await conversando({ api: apiFalsa({ async iaContexto() { return { ...CONTEXTO, tipo: 'facial_visitante', unidade: null }; } }) });
  falarEstrangeiro(b);
  await b.agente.encerrar('silencio');
  assert.equal(b.api.de('iaPedido').length, 0);
});

test('estrangeiro: com avisar_morador já feito, o fim não avisa de novo', async () => {
  const t = await conversando();
  falarEstrangeiro(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'John', motivo: 'visitante estrangeiro', tipo: 'visita', consentimento_rosto: false });
  await t.agente.encerrar('silencio');
  assert.equal(t.api.de('iaPedido').length, 1);
});

// ------------------------------------------------------------------ 01/12: língua na dúvida e nomes do condomínio
const DUVIDA_LINGUA = 'Talvez o visitante não fale português';

test('língua: uma fala estrangeira só → a IA pergunta (uma vez) se fala português; não trava o cadastro', async () => {
  const t = await conversando();
  t.motor.falarUsuario('Hi, good evening, I am here to visit my friend');
  await t.tempo.avancar(100);
  const duvidas = sistemas(t).filter((x) => x.includes(DUVIDA_LINGUA));
  assert.equal(duvidas.length, 1);
  assert.match(duvidas[0], /Você fala português\?/);
  assert.match(duvidas[0], /Do you speak Portuguese\?/);
  assert.equal(sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length, 0);
  // ainda não é estrangeiro: tirar_foto não é bloqueada
  const r = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.notEqual(r.erro, 'visitante_estrangeiro');
  // a 2ª fala estrangeira confirma; a dúvida não se repete
  t.motor.falarUsuario('No, sorry, I do not speak Portuguese');
  await t.tempo.avancar(100);
  assert.equal(sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length, 1);
  assert.equal(sistemas(t).filter((x) => x.includes(DUVIDA_LINGUA)).length, 1);
});

test('língua: espanhol na dúvida pergunta também em espanhol', async () => {
  const t = await conversando();
  t.motor.falarUsuario('Buenas noches, vengo a visitar a mi amiga');
  await t.tempo.avancar(100);
  assert.match(sistemas(t).find((x) => x.includes(DUVIDA_LINGUA)) ?? '', /¿Habla portugués\?/);
});

// Desencontros (12/12): à pergunta da língua, "Não." (o "no" do espanhol transcrito), "No.", "Só um
// pouco" e "Mais ou menos" eram voto de português ou neutros, e o próximo "Sim" (o "sí") apagava a
// dúvida: a foto e o consentimento saíam de quem disse que não fala português.
const PERGUNTA_LINGUA = 'Você fala português? / ¿Habla portugués?';
const RESPOSTA_ROSTO = 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.';

test('língua (desencontros): "Não"/"No"/"um pouco" à pergunta da língua liga a trava do estrangeiro (sem foto)', async () => {
  for (const resposta of ['Não.', 'No.', 'No, no.', 'Sim, um pouquinho.', 'Mais ou menos.', 'Não, não falo.']) {
    const t = await conversando();
    t.motor.falarUsuario('Hola, buenas tardes.');
    await t.tempo.avancar(3000);
    t.motor.falarIa(PERGUNTA_LINGUA);
    t.motor.falarUsuario(resposta);
    await t.tempo.avancar(3000);
    t.motor.falarIa('Qual o seu nome completo?');
    t.motor.falarUsuario('Lucía Fernández.');
    await t.tempo.avancar(3000);
    t.motor.falarIa(RESPOSTA_ROSTO);
    t.motor.falarUsuario('Sim.');
    await t.tempo.avancar(3000);
    t.motor.falarIa('Você tem 18 anos ou mais?');
    t.motor.falarUsuario('Sim.');
    await t.tempo.avancar(100);
    assert.equal(sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length, 1, resposta);
    assert.match(sistemas(t).find((x) => x.includes(INSTRUCAO_ESTRANGEIRO)), /espanhol/, resposta);
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.equal(r.erro, 'visitante_estrangeiro', resposta);
    assert.equal(t.api.de('iaFoto').length, 0, resposta);
  }
});

test('língua (desencontros): o "Sim"/"Falo" à pergunta da língua e o "Não" a outra pergunta não ligam a trava', async () => {
  for (const [primeira, pergunta, resposta] of [
    ['Buenas tardes, tchê.', PERGUNTA_LINGUA, 'Sim.'],
    ['Hello, good afternoon.', PERGUNTA_LINGUA, 'Falo.'],
    ['Hello, good afternoon.', PERGUNTA_LINGUA, 'Não entendi.'],
    ['Hello, good afternoon.', 'Você tem convite?', 'Não.'],
  ]) {
    const t = await conversando();
    t.motor.falarUsuario(primeira);
    await t.tempo.avancar(3000);
    t.motor.falarIa(pergunta);
    t.motor.falarUsuario(resposta);
    await t.tempo.avancar(100);
    assert.equal(sistemas(t).filter((x) => x.includes(INSTRUCAO_ESTRANGEIRO)).length, 0, `${primeira} / ${resposta}`);
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.notEqual(r.erro, 'visitante_estrangeiro', `${primeira} / ${resposta}`);
  }
});

test('língua: brasileiro com sobrenome estrangeiro e entregador com "ok/delivery" não disparam nada', async () => {
  for (const falas of [
    ['Pedro Dias', 'Pedro Dias', 'isso'],
    ['Rafael Del Nero', 'cento e seis'],
    ['Hiro Yamamoto', 'Hiro Yamamoto'],
    ['Ana Schmidt', 'Ana Schmidt'],
    ['ok, delivery do iFood', 'ok', 'Lucas Rossi', 'bye'],
  ]) {
    const t = await conversando();
    for (const f of falas) {
      t.motor.falarUsuario(f);
      await t.tempo.avancar(3000); // falas separadas (sem a junção R3)
    }
    assert.equal(sistemas(t).filter((x) => x.includes(DUVIDA_LINGUA) || x.includes(INSTRUCAO_ESTRANGEIRO)).length, 0, falas.join(' / '));
  }
});

test('língua: os nomes do condomínio (ia/nomes) entram no detector e nunca vão à IA', async () => {
  const sem = await conversando();
  // falas curtas seguidas viram uma só (R3): 3 s entre elas
  sem.motor.falarUsuario('Whitworth Thornberry');
  await sem.tempo.avancar(3000);
  sem.motor.falarUsuario('Whitworth Thornberry');
  await sem.tempo.avancar(100);
  assert.equal(sistemas(sem).filter((x) => x.includes(DUVIDA_LINGUA)).length, 1);

  const api = apiFalsa({ async iaNomes(id) { api.chamadas.push(['iaNomes', id]); return { nomes: ['whitworth', 'thornberry', 7] }; } });
  const t = await conversando({ api });
  assert.deepEqual(api.de('iaNomes'), [['iaNomes', 42]]);
  t.motor.falarUsuario('Whitworth Thornberry');
  await t.tempo.avancar(3000);
  t.motor.falarUsuario('Whitworth Thornberry');
  await t.tempo.avancar(100);
  assert.equal(sistemas(t).filter((x) => x.includes(DUVIDA_LINGUA)).length, 0);
  // nem no prompt nem em texto ao motor
  const tudo = [t.motor.opcoes.sistema, ...t.motor.textos].join('\n').toLowerCase();
  assert.ok(!tudo.includes('thornberry'));
});

test('língua: ia/nomes com erro não atrapalha a conversa; emergência não pede os nomes', async () => {
  const avisos = [];
  const log = { info() {}, warn: (m) => avisos.push(m), error() {} };
  const api = apiFalsa({ async iaNomes() { throw new Error('API GET ia/nomes respondeu 404'); } });
  const t = await conversando({ api, log });
  t.motor.falarUsuario('boa noite vim visitar meu amigo');
  await t.tempo.avancar(100);
  assert.ok(avisos.some((m) => /nomes do condomínio/.test(m)));
  assert.equal(t.agente.estado?.().erro ?? null, null);

  const api2 = apiFalsa({ async iaNomes(id) { api2.chamadas.push(['iaNomes', id]); return { nomes: [] }; } });
  await conversando({ api: api2, config: { modo: 'emergencia' } });
  assert.equal(api2.de('iaNomes').length, 0);
});

// ------------------------------------------------------------------ sintético 41 (01/12): estrangeiro sem a unidade
const falarEspanhol = async (t) => {
  t.motor.falarUsuario('olá buenas noches');
  await t.tempo.avancar(3000);
  t.motor.falarUsuario('vengo a visitar a minha amiga del bloque a cento seisme llamo lucia fernandez');
  await t.tempo.avancar(100);
};
const naoAchou = (over = {}) => apiFalsa({
  async iaContexto() { return { ...CONTEXTO, tipo: 'facial_portaria', unidade: null }; },
  async iaUnidade(id, texto, nome) {
    this.chamadas.push(['iaUnidade', id, texto, ...(nome === undefined ? [] : [nome])]);
    return { encontrada: false, orientacao: 'Peça o nome completo do morador.', diga: 'Qual o nome completo do morador?' };
  },
  ...over,
});

test('41: detectado estrangeiro, a instrução manda falar na língua da pessoa e diz que o nome dela não é o do morador', async () => {
  const t = await conversando({ api: naoAchou() });
  await falarEspanhol(t);
  const txt = sistemas(t).find((x) => x.includes(INSTRUCAO_ESTRANGEIRO)) ?? '';
  assert.match(txt, /espanhol/);
  assert.match(txt, /nome_morador/);
  assert.match(txt, /dígito a dígito/);
});

test('41: identificar_unidade com o nome da própria visitante como nome_morador não vai à API e pede a unidade na língua dela', async () => {
  const t = await conversando({ api: naoAchou() });
  await falarEspanhol(t);
  const r = await t.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'lucia fernandez' });
  assert.equal(t.api.de('iaUnidade').length, 0);
  assert.equal(r.encontrada, false);
  assert.equal(r.diga, undefined);
  assert.match(r.orientacao, /bloque/i);
  assert.match(r.orientacao, /número por número/);
  // com o texto junto, vai só o texto
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloque a ciento seis', nome_morador: 'Lucía Fernández' });
  assert.deepEqual(t.api.de('iaUnidade'), [['iaUnidade', 42, 'bloque a ciento seis']]);
});

test('41: estrangeiro e unidade não achada: sem o "diga" em português; na 2ª falha, orientação de despedida na língua dela', async () => {
  const t = await conversando({ api: naoAchou() });
  await falarEspanhol(t);
  const r1 = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloque zeta' });
  assert.equal(r1.diga, undefined);
  assert.doesNotMatch(r1.orientacao, /nome completo do morador/);
  assert.match(r1.orientacao, /número por número/);
  const r2 = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloque zeta otra vez' });
  assert.match(r2.orientacao, /No pude identificar/);
  assert.match(r2.orientacao, /encerrar/);
});

// N4 (12/12, transcrições reais): "Vou tentar avisar o morador; se não conseguir, peço o bloco e o
// apartamento." saiu duas vezes seguidas — cada consulta pelo nome (o primeiro nome, depois o nome
// completo) devolvia a mesma fala para dizer. Ela vai só na primeira; achando ou não, a 2ª vem sem ela
// (as duas respostas continuam iguais na forma: nada revela se achou).
test('N4: a fala única (diga) vai só na primeira consulta pelo nome da chamada, achando ou não', async () => {
  const fala = 'Vou tentar avisar o morador; se não conseguir, peço o bloco e o apartamento.';
  for (const segunda of [
    { encontrada: true, rotulo: 'a unidade do morador informado', diga: fala },
    { encontrada: false, orientacao: 'Peça o bloco e o número do apartamento para avisar o morador.', diga: fala },
  ]) {
    const respostas = [{ encontrada: false, orientacao: 'Peça o nome completo do morador.', diga: fala }, segunda];
    const ex = criarExecutor({ api: apiFalsa({ async iaUnidade() { return respostas.shift(); } }), idChamada: 1, log: silencio });
    assert.equal((await ex('identificar_unidade', { nome_morador: 'Fulano' })).diga, fala);
    const r2 = await ex('identificar_unidade', { nome_morador: 'Fulano de Tal' });
    assert.equal(r2.diga, undefined, 'a mesma fala não volta');
    assert.equal(r2.encontrada, segunda.encontrada);
  }
});

test('41: inglês recebe a orientação em inglês; português (sem a marca) segue a resposta da API como veio', async () => {
  const t = await conversando({ api: naoAchou() });
  t.motor.falarUsuario('and good evening i am here to visit');
  t.motor.falarUsuario('my friend, my name is john miller');
  await t.tempo.avancar(100);
  const r = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'block zed' });
  assert.match(r.orientacao, /digit by digit/);

  const pt = await conversando({ api: naoAchou() });
  pt.motor.falarUsuario('boa noite vim visitar meu amigo');
  await pt.tempo.avancar(100);
  const r3 = await pt.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'Joaquim Pereira' });
  assert.equal(r3.diga, 'Qual o nome completo do morador?');
  assert.equal(pt.api.de('iaUnidade').length, 1);
});

test('41: blocos possíveis não contam como falha; erro de limite vai direto à despedida', async () => {
  const api = naoAchou({ async iaUnidade() { return { encontrada: false, blocos: ['Bloco A', 'Bloco B'] }; } });
  const t = await conversando({ api });
  await falarEspanhol(t);
  for (let i = 0; i < 3; i++) {
    const r = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'ciento seis' });
    assert.deepEqual(r.blocos, ['Bloco A', 'Bloco B']);
    assert.doesNotMatch(r.orientacao, /No pude/);
  }
  const t2 = await conversando({ api: naoAchou({ async iaUnidade() { throw Object.assign(new Error('API 429'), { status: 429 }); } }) });
  await falarEspanhol(t2);
  const r2 = await t2.motor.chamarFerramenta('identificar_unidade', { texto: 'ciento seis' });
  assert.match(r2.orientacao, /No pude identificar/);
});

// Sintético 18 (12/12, estrangeiro em inglês): a IA ficou em loop "Which block and apartment number?"
// depois do "Chame avisar_morador AGORA". Três instruções do código brigavam: (1) a instrução da marca
// mandava avisar AGORA mesmo sem unidade (o aviso voltava sem_unidade e a IA perguntava de novo, sem
// nada que a mandasse ao identificar_unidade com o que o visitante já disse); (2) com blocos possíveis,
// a orientação pedia bloco E número de novo em vez da escolha do bloco (e blocos não contam falha).
const falarIngles = async (t) => {
  t.motor.falarUsuario('and good evening i am here to visit');
  t.motor.falarUsuario('my friend, my name is john miller');
  await t.tempo.avancar(100);
};

test('sintético 18: estrangeiro sem unidade — a instrução manda identificar_unidade primeiro, sem "avisar_morador AGORA"', async () => {
  const t = await conversando({ api: naoAchou() });
  await falarIngles(t);
  const txt = sistemas(t).find((x) => x.includes(INSTRUCAO_ESTRANGEIRO)) ?? '';
  assert.doesNotMatch(txt, /avisar_morador AGORA/);
  assert.match(txt, /chame identificar_unidade AGORA com o texto que ele disse/);
  assert.match(txt, /Which block and apartment number\?/);
  assert.match(txt, /Só depois de identificar_unidade responder encontrada verdadeiro, chame avisar_morador/);
  assert.match(txt, /sem pedir consentimento/i);
});

test('sintético 18: estrangeiro com a unidade já conhecida — avisar_morador AGORA', async () => {
  const t = await conversando(); // facial_unidade: a unidade é a discada
  await falarIngles(t);
  const txt = sistemas(t).find((x) => x.includes(INSTRUCAO_ESTRANGEIRO)) ?? '';
  assert.match(txt, /Chame avisar_morador AGORA/);
  assert.doesNotMatch(txt, /identificar_unidade AGORA/);
});

test('sintético 18: avisar_morador do estrangeiro volta sem_unidade com a orientação de identificar a unidade pelo que ele disse', async () => {
  const api = naoAchou({ async iaPedido(id, p) { this.chamadas.push(['iaPedido', id, p]); return { ok: false, motivo: 'sem_unidade' }; } });
  const t = await conversando({ api });
  await falarIngles(t);
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'John Miller', motivo: 'visita', tipo: 'visita' });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'sem_unidade');
  assert.match(r.orientacao, /chame identificar_unidade com o texto/);
  assert.match(r.orientacao, /não pergunte de novo/);
  assert.match(r.orientacao, /Which block and apartment number\?/);
});

test('sintético 18: blocos possíveis com estrangeiro — pergunta só qual bloco, com as opções, na língua dele', async () => {
  const api = naoAchou({ async iaUnidade() { return { encontrada: false, blocos: ['Bloco A', 'Bloco B'] }; } });
  const t = await conversando({ api });
  await falarIngles(t);
  const r = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'one oh six' });
  assert.deepEqual(r.blocos, ['Bloco A', 'Bloco B']);
  assert.match(r.orientacao, /"Which block: A or B\?"/);
  assert.doesNotMatch(r.orientacao, /Which block and apartment number/);
  const e = await conversando({ api });
  await falarEspanhol(e);
  const r2 = await e.motor.chamarFerramenta('identificar_unidade', { texto: 'ciento seis' });
  assert.match(r2.orientacao, /"¿Qué bloque: A o B\?"/);
});

// ------------------------------------------------------------------ nome suspeito (análise 10/12)

const LIGADO = { conferirNome: 'ligado' };

test('conferência do nome: começo cortado volta uma vez para a IA pedir de novo; na 2ª vez segue', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: LIGADO });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
  const r1 = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Nícius Vilela', tipo: 'visita' });
  assert.equal(r1.ok, false);
  assert.equal(r1.motivo, 'confirmar_nome');
  assert.match(r1.orientacao, /meu nome é/);
  assert.equal(api.de('iaEsperado').length, 0, 'não consulta a API com o nome suspeito');
  const r2 = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Nícius Vilela', tipo: 'visita' });
  assert.equal(r2.esperado, 'convite', 'na 2ª vez segue com o nome como veio');
});

test('conferência do nome: sobrenome raro pede para soletrar só ele', async () => {
  const t = await conversando({ config: LIGADO });
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Vinícius Vilela Ruffini', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.motivo, 'confirmar_nome');
  assert.match(r.orientacao, /soletrar a palavra "Ruffini"/);
});

test('conferência do nome: sobrenome estrangeiro ouvido à brasileira → a IA confirma a grafia provável soletrando (pedido do dono, 10/12)', async () => {
  const api = apiFalsa();
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: () => {}, error: () => {} };
  const t = await conversando({ api, config: LIGADO, log });
  const r1 = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Rafael Hadade', tipo: 'visita' });
  assert.equal(r1.motivo, 'confirmar_nome');
  assert.match(r1.orientacao, /"O seu sobrenome se escreve H, A, D, D, A, D\?"/);
  assert.equal(api.de('iaEsperado').length, 0);
  const disparo = linhas.find((l) => l.includes('conferência do nome disparou'));
  assert.match(disparo, /estrangeira:arabe\/sobrenome/);
  assert.doesNotMatch(disparo, /hadade|haddad/i, 'o log não leva a palavra nem a grafia');
  // Uma vez por chamada: a IA chama de novo com a grafia confirmada e segue.
  const r2 = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Rafael Haddad', tipo: 'visita' });
  assert.notEqual(r2.motivo, 'confirmar_nome');
  // Bem escrito desde o começo: passa calado.
  const t2 = await conversando({ config: LIGADO });
  const r3 = await t2.motor.chamarFerramenta('avisar_morador', { nome: 'Rafael Haddad Nassif', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.notEqual(r3.motivo, 'confirmar_nome');
});

test('conferência do nome: nome comum passa e não gasta a conferência', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: LIGADO });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
  assert.equal((await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Érica Vilela', tipo: 'visita' })).esperado, 'convite');
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Mica Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.motivo, 'confirmar_nome', 'o nome trocado depois ainda é conferido');
});

test('conferência do nome: entrega e "outro" ficam de fora', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: LIGADO });
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Gostado Rolimão', motivo: 'iFood', tipo: 'entrega', empresa: 'iFood' })).ok, true);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Gostado Rolimão', motivo: 'documentos', tipo: 'outro' })).ok, true);
});

test('conferência do nome: modo log só registra e o padrão do agente é desligado', async () => {
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: () => {}, error: () => {} };
  const t = await conversando({ config: { conferirNome: 'log' }, log });
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Nícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.ok, true);
  const disparo = linhas.find((l) => l.includes('conferência do nome dispararia'));
  assert.ok(disparo, 'registra que dispararia');
  assert.doesNotMatch(disparo, /n[ií]cius/i, 'o log não leva a palavra');
  const t2 = await conversando({});
  assert.equal((await t2.motor.chamarFerramenta('avisar_morador', { nome: 'Nícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
});

test('conferência do nome não apaga a R1: "já avisei" + confirmar_nome + IA que não chama de novo → cobrança depois da resposta (revisão 10/12)', async () => {
  const t = await conversando({ config: LIGADO });
  t.motor.falarIa('Pronto, já avisei o morador.');
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Nícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.motivo, 'confirmar_nome');
  await t.tempo.avancar(4000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0, 'não cobra no meio do repetir');
  t.motor.falarUsuario('Meu nome é Vinícius Vilela.');
  t.motor.falarIa('Obrigado, aguarde um instante.');
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 1, 'a R1 volta depois da resposta do visitante');
});

test('conferência do nome: com a IA chamando de novo depois da resposta, nenhuma cobrança', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: LIGADO });
  t.motor.falarIa('Vou avisar o morador.');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Nícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  t.motor.falarUsuario('Meu nome é Vinícius Vilela.');
  await t.tempo.avancar(1000);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Vinícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
  await t.tempo.avancar(10000);
  assert.equal(cobrancas(t, NUDGE_AVISO), 0);
  assert.equal(api.de('iaPedido').length, 1);
});

test('conferência do nome: pedido de CPF "devagar" não conta no teto de pedidos do nome; modo log registra uma vez só', async () => {
  const { linhas, log } = comLog();
  const t = await conversando({ config: { conferirNome: 'log' }, log });
  t.motor.falarIa('Pode repetir o CPF devagar?');
  t.motor.falarIa('Repita o documento devagar, por favor.');
  await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Nícius Vilela', tipo: 'visita' });
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Nícius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(linhas.filter((l) => l.includes('conferência do nome dispararia')).length, 1);
});

// N1 (12/12, 46 chamadas reais): no modo 'log' a conferência dispararia 5 vezes — 1 acerto (chamada 220:
// "isso, vilela ruffini" virou o nome "Vilela Ruffini", sem o primeiro nome) e 4 falsos positivos pelo
// sobrenome raro (Ruffini/Rufini). O modo 'primeiro' dispara só pela suspeita na posição 0.
const PRIMEIRO = { conferirNome: 'primeiro' };

test('conferência do nome (primeiro): chamada 220 — "Vilela Ruffini" sem o primeiro nome volta para repetir o nome completo', async () => {
  const api = apiFalsa();
  const { linhas, log } = comLog();
  const t = await conversando({ api, config: PRIMEIRO, log });
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Vilela Ruffini', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'confirmar_nome');
  assert.match(r.orientacao, /nome completo começando com meu nome é/);
  assert.doesNotMatch(r.orientacao, /Vilela|Ruffini/i, 'não diz a palavra que entendeu');
  assert.equal(api.de('iaPedido').length, 0, 'não manda o pedido com o nome sem o primeiro nome');
  assert.match(linhas.find((l) => l.includes('conferência do nome disparou')), /desconhecida\/primeiro/);
  // Uma vez por chamada: com o nome completo, segue.
  const r2 = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Vinícius Vilela Ruffini', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r2.ok, true);
});

test('conferência do nome (primeiro): sobrenome raro (Ruffini/Rufini) só vai ao log e o pedido segue', async () => {
  for (const nome of ['Vinícius Vilela Ruffini', 'Vinicius Rufini']) {
    const api = apiFalsa();
    const { linhas, log } = comLog();
    const t = await conversando({ api, config: PRIMEIRO, log });
    const r = await t.motor.chamarFerramenta('avisar_morador', { nome, motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
    assert.equal(r.ok, true, nome);
    assert.equal(api.de('iaPedido').length, 1);
    const disparo = linhas.find((l) => l.includes('conferência do nome dispararia'));
    assert.match(disparo, /\/sobrenome/);
    assert.doesNotMatch(disparo, /ruf+ini/i, 'o log não leva a palavra');
    assert.ok(!linhas.some((l) => l.includes('conferência do nome disparou')));
  }
});

test('conferência do nome (primeiro): começo cortado ("Nícius Vilela") também dispara', async () => {
  const t = await conversando({ config: PRIMEIRO });
  const r = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Nícius Vilela', tipo: 'visita' });
  assert.equal(r.motivo, 'confirmar_nome');
  assert.match(r.orientacao, /meu nome é/);
});

// ------------------------------------------------------------------ soletração lida pelo agente (N7, 10/12)

const SOL_LIGADO = { soletracao: 'ligado' };
const visita = (nome) => ({ nome, motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
const nomeDoPedido = (api) => api.de('iaPedido').at(-1)?.[2]?.nome;

test('soletração (ligado): pedido de soletrar + "K, A, I, Q, U, E." → avisar_morador sai com Kaique, não Caique', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Caique Ferreira, certo?');
  t.motor.falarUsuario('Não.');
  t.motor.falarIa('Pode soletrar o seu primeiro nome, letra por letra?');
  t.motor.falarUsuario('K, A, I, Q, U, E.');
  t.motor.falarIa('Caique, com K, certo?');
  t.motor.falarUsuario('Isso mesmo.');
  await t.motor.chamarFerramenta('avisar_morador', visita('Caique Ferreira'));
  assert.match(nomeDoPedido(api), /^Kaique Ferreira$/i);
});

test('soletração: a janela junta os turnos picados até a próxima fala da IA ("J... O... S... É." mantém José)', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Pode soletrar o seu nome, letra por letra?');
  for (const l of ['J...', 'O...', 'S...', 'É.']) {
    t.motor.falarUsuario(l);
    await t.tempo.avancar(3000); // passa da continuação de 2,5 s: falas separadas
  }
  t.motor.falarIa('José, certo?');
  t.motor.falarUsuario('Isso.');
  await t.motor.chamarFerramenta('avisar_morador', visita('José Pereira'));
  assert.equal(nomeDoPedido(api), 'José Pereira');
  // Picado e com a palavra no meio (formato real): Abdalla e Sarkis.
  const api2 = apiFalsa();
  const t2 = await conversando({ api: api2, config: SOL_LIGADO });
  t2.motor.falarIa('Pode soletrar o sobrenome, letra por letra?');
  t2.motor.falarUsuario('a b d a dois l');
  await t2.tempo.avancar(3000);
  t2.motor.falarUsuario('a sarkis s a r k i s');
  t2.motor.falarIa('Jorge Abdalla Sarkis, certo?');
  t2.motor.falarUsuario('Isso mesmo.');
  await t2.motor.chamarFerramenta('avisar_morador', visita('Jorge Abdala Sarquis'));
  assert.equal(nomeDoPedido(api2), 'Jorge Abdalla Sarkis');
});

test('soletração: "não" na confirmação seguinte descarta o que foi lido', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Pode soletrar o seu nome?');
  t.motor.falarUsuario('K, A, I, Q, U, E.');
  t.motor.falarIa('Kaique, com K, certo?');
  t.motor.falarUsuario('Não, está errado.');
  await t.motor.chamarFerramenta('avisar_morador', visita('Caique Ferreira'));
  assert.equal(nomeDoPedido(api), 'Caique Ferreira');
});

// Desencontros (12/12, sim-nao#13): "Não, tá certo", "Não, é isso mesmo" (o "não" de reforço) e a tag
// "…, não é?" confirmam a soletração — eram lidos como correção e a grafia certa era descartada.
test('soletração (desencontros): "não, tá certo" e "…, não é?" confirmam; "não, é com um T só" corrige', async () => {
  const roteiro = async (resposta) => {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu sobrenome, letra por letra?');
    t.motor.falarUsuario('M, A, dois T, O, S.');
    t.motor.falarIa('Mattos, com dois T, certo?');
    t.motor.falarUsuario(resposta);
    await t.motor.chamarFerramenta('avisar_morador', visita('Carlos Matos'));
    return nomeDoPedido(api);
  };
  for (const r of ['Não, tá certo.', 'Não, não, tá certo.', 'Não, é isso mesmo.', 'Não, perfeito.', 'Tá certo, não é?', 'Certinho, não é?', 'Mattos com dois T, não é?']) {
    assert.equal(await roteiro(r), 'Carlos Mattos', r);
  }
  for (const r of ['Não, é com um T só.', 'Não.', 'Não é.', 'Ah, não é isso.', 'Não, tá errado.']) {
    assert.equal(await roteiro(r), 'Carlos Matos', r);
  }
});

// Revisão dos desencontros (12/12): o "não" de reforço só confirma com a pausa (pontuação) logo depois
// dele — "Não é isso", "Não tá certo" e "Não, isso tá errado" viravam confirmação e a grafia errada ia
// ao morador.
test('soletração (revisão): "não é isso", "não tá certo" e "não, isso tá errado" negam a confirmação', async () => {
  const roteiro = async (resposta) => {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu sobrenome, letra por letra?');
    t.motor.falarUsuario('S, O, U, Z, A.');
    t.motor.falarIa('Souza, com Z, certo?');
    t.motor.falarUsuario(resposta);
    await t.motor.chamarFerramenta('avisar_morador', visita('Carlos Sousa'));
    return nomeDoPedido(api);
  };
  for (const r of ['Não é isso.', 'Não, não é isso.', 'Não tá certo.', 'Não exatamente.', 'Não, isso tá errado.', 'Não é isso, é com dois L.', 'Não é isso que eu falei.']) {
    assert.equal(await roteiro(r), 'Carlos Sousa', r);
  }
  for (const r of ['Não, tá certo.', 'Não, é isso mesmo.', 'Não, isso.', 'Não, exato.']) {
    assert.equal(await roteiro(r), 'Carlos Souza', r);
  }
});

// Revisão dos desencontros (12/12): "É." (a confirmação mais comum) era lido como pergunta de volta e a
// espera continuava — o "Não." à pergunta seguinte descartava a soletração certa. A espera também não
// sobrevive a outra pergunta da IA (sem resposta ou depois de "Hã?").
test('soletração (revisão): "É." confirma e a espera da confirmação não passa para outra pergunta', async () => {
  const roteiro = async (primeira, depois) => {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu sobrenome, letra por letra?');
    t.motor.falarUsuario('S, O, U, Z, A.');
    t.motor.falarIa('Souza, com Z, certo?');
    if (primeira) t.motor.falarUsuario(primeira);
    await t.tempo.avancar(3000);
    for (const [ia, visitante] of depois) {
      t.motor.falarIa(ia);
      t.motor.falarUsuario(visitante);
      await t.tempo.avancar(3000);
    }
    await t.motor.chamarFerramenta('avisar_morador', visita('Carlos Sousa'));
    return nomeDoPedido(api);
  };
  const convite = [['Você tem convite?', 'Não.']];
  assert.equal(await roteiro('É.', convite), 'Carlos Souza', 'É.');
  assert.equal(await roteiro('É, moça.', convite), 'Carlos Souza', 'É, moça.');
  assert.equal(await roteiro('Hã?', convite), 'Carlos Souza', 'Hã? e outra pergunta');
  assert.equal(await roteiro(null, convite), 'Carlos Souza', 'sem resposta e outra pergunta');
  // a confirmação repetida (com o nome, mesmo sem "certo?") continua esperando a resposta
  assert.equal(await roteiro('Hã?', [['Souza, com Z?', 'Não, com S.']]), 'Carlos Sousa', 'repetida pelo nome');
  assert.equal(await roteiro('É?', [['Eu disse Souza, com Z. Está certo?', 'Não.']]), 'Carlos Sousa', 'repetida com certo?');
});

// Desencontros (12/12, fala-humana#9): a pergunta de volta ("O quê?", "Não entendi") à confirmação da
// soletração consumia a espera da resposta — a correção seguinte era ignorada, e o "Não entendi" (que
// tem "não") descartava a soletração certa.
test('soletração (desencontros): a pergunta de volta à confirmação não é a resposta', async () => {
  for (const deVolta of ['O quê?', 'Hã?', 'Pode repetir?', 'Como?']) {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu sobrenome, letra por letra?');
    t.motor.falarUsuario('S, O, U, Z, A.');
    t.motor.falarIa('Souza, com Z, certo?');
    t.motor.falarUsuario(deVolta);
    await t.tempo.avancar(3000);
    t.motor.falarIa('Souza, com Z no meio, certo?');
    t.motor.falarUsuario('Não, com S no meio.');
    await t.motor.chamarFerramenta('avisar_morador', visita('Carlos Sousa'));
    assert.equal(nomeDoPedido(api), 'Carlos Sousa', deVolta);
  }
  for (const deVolta of ['Não entendi.', 'Não ouvi.']) {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu primeiro nome, letra por letra?');
    t.motor.falarUsuario('K, A, I, Q, U, E.');
    t.motor.falarIa('Kaique, com K, certo?');
    t.motor.falarUsuario(deVolta);
    await t.tempo.avancar(3000);
    t.motor.falarIa('Kaique, com K no começo, certo?');
    t.motor.falarUsuario('Isso.');
    await t.motor.chamarFerramenta('avisar_morador', visita('Caique Ferreira'));
    assert.equal(nomeDoPedido(api), 'Kaique Ferreira', deVolta);
  }
});

test('soletração do nome do MORADOR nunca troca o nome do visitante', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
  t.motor.falarIa('Pode soletrar o nome do morador?');
  t.motor.falarUsuario('M, A, R, I, A, N, E.');
  t.motor.falarIa('Mariane, certo?');
  t.motor.falarUsuario('Isso.');
  await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Mariana Souza', tipo: 'visita' });
  await t.motor.chamarFerramenta('avisar_morador', visita('Mariana Souza'));
  assert.equal(api.de('iaEsperado')[0][2], 'Mariana Souza');
  assert.equal(nomeDoPedido(api), 'Mariana Souza');
});

test('soletração: sem palavra próxima não mexe; entrega e nome_morador ficam de fora', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Pode soletrar, letra por letra?');
  t.motor.falarUsuario('X, Y, Z, W, Q.');
  t.motor.falarIa('Certo, obrigado.');
  await t.motor.chamarFerramenta('avisar_morador', visita('Carlos Souza'));
  assert.equal(nomeDoPedido(api), 'Carlos Souza');
  // Entrega: ninguém é cadastrado, o nome segue como veio.
  const api2 = apiFalsa();
  const t2 = await conversando({ api: api2, config: SOL_LIGADO });
  t2.motor.falarIa('Pode soletrar o seu nome?');
  t2.motor.falarUsuario('K, A, I, Q, U, E.');
  t2.motor.falarIa('Obrigado.');
  await t2.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'Caique Lima' });
  assert.deepEqual(api2.de('iaUnidade')[0].slice(2), [undefined, 'Caique Lima']);
  await t2.motor.chamarFerramenta('avisar_morador', { nome: 'Caique', motivo: 'iFood', tipo: 'entrega', empresa: 'iFood' });
  assert.equal(nomeDoPedido(api2), 'Caique');
});

test('soletração (log, o padrão de produção): registra o que trocaria sem o nome e não altera os argumentos', async () => {
  const api = apiFalsa();
  const { linhas, log } = comLog();
  const t = await conversando({ api, config: { soletracao: 'log' }, log });
  t.motor.falarIa('Pode soletrar o seu primeiro nome, letra por letra?');
  t.motor.falarUsuario('cá, a, i, quê, u, é');
  t.motor.falarIa('Kaique, certo?');
  t.motor.falarUsuario('Isso mesmo.');
  await t.motor.chamarFerramenta('avisar_morador', visita('Caique Ferreira'));
  assert.equal(nomeDoPedido(api), 'Caique Ferreira', 'log não altera args');
  const janela = linhas.find((l) => l.includes('janela de soletração'));
  assert.match(janela, /ca x x N x x/);
  const trocaria = linhas.find((l) => l.includes('soletração trocaria'));
  assert.match(trocaria, /posição 0, distância 1, 6 letra\(s\)/);
  // As linhas da soletração não levam o nome (o log da ferramenta já mascara: primeiro nome + inicial).
  for (const l of linhas.filter((x) => /soletra/.test(x))) assert.doesNotMatch(l, /kaique|caique|ferreira/i, `o log não leva o nome: ${l}`);
  assert.ok(linhas.some((l) => l.includes('Caique F.')), 'log da ferramenta mascarado como sempre');
  // Desligado (padrão do agente): nem janela.
  const { linhas: l2, log: log2 } = comLog();
  const t2 = await conversando({ log: log2 });
  t2.motor.falarIa('Pode soletrar o seu nome?');
  t2.motor.falarUsuario('K, A, I, Q, U, E.');
  t2.motor.falarIa('Kaique, certo?');
  assert.ok(!l2.some((l) => /soletração/.test(l)));
});

test('soletração + conferência do nome (ligadas): troca só a palavra que a conferência mandou soletrar, e ela não volta a pedir', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: { ...SOL_LIGADO, conferirNome: 'ligado' } });
  const r1 = await t.motor.chamarFerramenta('avisar_morador', visita('Vinícius Vilela Rufinni'));
  assert.equal(r1.motivo, 'confirmar_nome');
  assert.match(r1.orientacao, /soletrar a palavra "Rufinni"/);
  t.motor.falarIa('Pode soletrar o sobrenome Rufinni, letra por letra?');
  t.motor.falarUsuario('R, U, dois F, I, N, I.');
  t.motor.falarIa('Ruffini, com dois F, certo?');
  t.motor.falarUsuario('Isso.');
  const r2 = await t.motor.chamarFerramenta('avisar_morador', visita('Vinícius Vilela Rufinni'));
  assert.equal(r2.ok, true);
  assert.equal(nomeDoPedido(api), 'Vinícius Vilela Ruffini');
});

test('soletração: PEDE_SOLETRAR mais largo ("letra a letra") também abre a janela e alonga o silêncio', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
  t.motor.falarIa('Pode dizer o seu nome letra a letra?', 1000);
  await t.tempo.avancar(1000 + 20_000);
  assert.equal(t.motor.textos.length, 1, 'sem aviso de silêncio aos 20 s');
  t.motor.falarUsuario('K, A, I, Q, U, E.');
  t.motor.falarIa('Kaique, certo?');
  await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Caique Ramos', tipo: 'visita' });
  assert.equal(api.de('iaEsperado')[0][2], 'Kaique Ramos');
});

// Revisão cética N5+N7 (10/12)
test('soletração (revisão): a IA chama a ferramenta logo depois das letras, sem falar (a orientação manda "sem confirmar outra vez") — a janela fecha na ferramenta', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: { ...SOL_LIGADO, conferirNome: 'ligado' } });
  const r1 = await t.motor.chamarFerramenta('avisar_morador', visita('Vinícius Vilela Rufinni'));
  assert.equal(r1.motivo, 'confirmar_nome');
  t.motor.falarIa('Pode soletrar o sobrenome Rufinni, letra por letra?');
  t.motor.falarUsuario('R, U, dois F, I, N, I.');
  await t.motor.chamarFerramenta('avisar_morador', visita('Vinícius Vilela Rufinni'));
  assert.equal(nomeDoPedido(api), 'Vinícius Vilela Ruffini');
});

test('soletração (revisão): uma palavra por pedido — o primeiro nome e o sobrenome soletrados em pedidos separados valem os dois; o "não" do segundo derruba só ele', async () => {
  const conversa = async (respostaFinal) => {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o primeiro nome, letra por letra?');
    t.motor.falarUsuario('k a i q u e');
    t.motor.falarIa('Kaique, com K, certo?');
    t.motor.falarUsuario('Isso.');
    t.motor.falarIa('E pode soletrar o sobrenome, letra por letra?');
    t.motor.falarUsuario('m a dois t o s');
    t.motor.falarIa('Mattos, com dois T, certo?');
    t.motor.falarUsuario(respostaFinal);
    await t.motor.chamarFerramenta('avisar_morador', visita('Caique Matos'));
    return nomeDoPedido(api);
  };
  assert.equal(await conversa('Isso.'), 'Kaique Mattos');
  assert.equal(await conversa('Não, é com um t só.'), 'Kaique Matos');
  // A correção que já vem soletrada entra no lugar.
  assert.equal(await conversa('Não, m a t o s'), 'Kaique Matos');
});

test('soletração (revisão): soletrar a empresa (ou placa, e-mail) não abre a janela do nome do visitante', async () => {
  const api = apiFalsa();
  const t = await conversando({ api, config: SOL_LIGADO });
  t.motor.falarIa('Pode soletrar o nome da empresa?');
  t.motor.falarUsuario('c l a r o');
  t.motor.falarIa('Claro, certo?');
  t.motor.falarUsuario('Isso.');
  await t.motor.chamarFerramenta('avisar_morador', { ...visita('Clara Souza'), tipo: 'servico', empresa: 'Claro' });
  assert.equal(nomeDoPedido(api), 'Clara Souza');
  // Com o nome da pessoa na mesma fala, abre.
  const api2 = apiFalsa();
  const t2 = await conversando({ api: api2, config: SOL_LIGADO });
  t2.motor.falarIa('Pode soletrar o seu sobrenome? A empresa já anotei.');
  t2.motor.falarUsuario('r u dois f i n i');
  t2.motor.falarIa('Ruffini, com dois F, certo?');
  await t2.motor.chamarFerramenta('avisar_morador', visita('Vinícius Rufini'));
  assert.equal(nomeDoPedido(api2), 'Vinícius Ruffini');
});

test('soletração (revisão): "Ah, não é isso" nega (o \b depois de "é" não casava); "Isso, não é?" confirma', async () => {
  const conversa = async (resposta) => {
    const api = apiFalsa();
    const t = await conversando({ api, config: SOL_LIGADO });
    t.motor.falarIa('Pode soletrar o seu nome?');
    t.motor.falarUsuario('K, A, I, Q, U, E.');
    t.motor.falarIa('Kaique, com K, certo?');
    t.motor.falarUsuario(resposta);
    await t.motor.chamarFerramenta('avisar_morador', visita('Caique Ferreira'));
    return nomeDoPedido(api);
  };
  assert.equal(await conversa('Ah, não é isso.'), 'Caique Ferreira');
  assert.equal(await conversa('Isso, não é?'), 'Kaique Ferreira');
});

// ------------------------------------------------------------------ revisão final (11/12): F21, F22, F25, F26

/** Mantém o visitante falando (sem o corte por silêncio) por `ms`, em passos de 10 s. */
async function falando(t, ms) {
  for (let feito = 0; feito < ms; feito += 10_000) {
    t.motor.falarUsuario('Alô? Ainda estou aqui.');
    await t.tempo.avancar(Math.min(10_000, ms - feito));
  }
}
const AVISO_TEMPO_T = '[sistema] Falta meio minuto. Conclua e encerre.';
const comToque = (toque) => apiFalsa({ async iaResponsavel(id, p) { return { ok: true, destino: 'responsavel', chamando: 1, toque_s: toque }; } });

test('F21: emergência com o responsável tocando — sem "falta meio minuto" nem corte até o aviso; depois, meio minuto para concluir', async () => {
  const t = await conversando({ config: { modo: 'emergencia' }, api: comToque(45) });
  await falando(t, 140_000);
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' }), { ok: true, toque_s: 45 });
  await falando(t, 50_000); // 190 s: passou do aviso (150 s) e do corte (180 s) com o toque em curso
  assert.equal(t.motor.textos.includes(AVISO_TEMPO_T), false, 'sem "conclua e encerre" com o responsável tocando');
  assert.deepEqual(t.terminos, [], 'sem corte com o responsável tocando');
  t.agente.aviso('O responsável não atendeu.');
  await t.tempo.avancar(1);
  assert.equal(t.motor.textos.at(-1), AVISO_TEMPO_T, 'depois do aviso do toque, o meio minuto');
  await falando(t, 28_000);
  assert.deepEqual(t.terminos, []);
  await falando(t, 8_000);
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
});

test('F21: sem o aviso do toque, o corte volta no fim da janela do toque (toque + folga) com meio minuto', async () => {
  const t = await conversando({ config: { modo: 'emergencia' }, api: comToque(45) });
  await falando(t, 140_000);
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' });
  // Janela: 140 + 45 + 15 = 200 s; corte aos 230 s.
  await falando(t, 59_000);
  assert.equal(t.motor.textos.includes(AVISO_TEMPO_T), false);
  await falando(t, 2_000);
  assert.ok(t.motor.textos.includes(AVISO_TEMPO_T));
  await falando(t, 28_000);
  assert.deepEqual(t.terminos, []);
  await falando(t, 5_000);
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
});

test('F21: o adiamento nunca passa do teto, abaixo do IA_FIM_S da máquina (emergência e normal)', async () => {
  assert.ok(TETO_CORTE_EMERGENCIA_MS + 15_000 <= IA_FIM_S * 1000, 'folga para a volta do ia_lotada');
  assert.ok(TETO_CORTE_MS < IA_FIM_S * 1000);
  const t = await conversando({ config: { modo: 'emergencia' }, api: comToque(200) });
  await falando(t, 170_000);
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' });
  await falando(t, 114_000); // 284 s
  assert.deepEqual(t.terminos, []);
  await falando(t, 3_000);
  assert.deepEqual(t.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
  // Modo normal: com o morador tocando aos 270 s, sem o aviso de meio minuto; o corte segue nos 300 s.
  const n = await conversando({ api: apiFalsa({ async iaChamar() { return { ok: true, toque_s: 60 }; } }) });
  await falando(n, 260_000);
  await n.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await falando(n, 39_000);
  assert.equal(n.motor.textos.includes(AVISO_TEMPO_T), false);
  assert.deepEqual(n.terminos, []);
  await falando(n, 3_000);
  assert.deepEqual(n.terminos, [{ motivo: 'tempo', resultado: 'atendida_ia' }]);
});

test('F22/F23: "não atendeu" oferece o responsável (sem cadastro) só com responsavel_sem_resposta no contexto', async () => {
  const semFlag = await conversando();
  await semFlag.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  semFlag.agente.aviso('O morador não atendeu.');
  assert.match(semFlag.motor.textos.at(-1), /ofereça avisar pelo aplicativo\./);
  assert.doesNotMatch(semFlag.motor.textos.at(-1), /respons[aá]vel/);
  for (const valor of [undefined, 'sim', 1]) {
    const api = apiFalsa({ async iaContexto() { return { ...CONTEXTO, responsavel_sem_resposta: valor }; } });
    const t = await conversando({ api });
    await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
    t.agente.aviso('O morador não atendeu.');
    assert.doesNotMatch(t.motor.textos.at(-1), /respons[aá]vel/, String(valor));
  }
  const api = apiFalsa({ async iaContexto() { return { ...CONTEXTO, responsavel_sem_resposta: true }; } });
  const t = await conversando({ api });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  const o = t.motor.textos.at(-1);
  // 12/12 (desencontros): uma oferta por vez e o nome no sem_resposta.
  assert.match(o, /ofereça avisar pelo aplicativo \("Quer que eu avise o morador pelo aplicativo\?"\); se ela não quiser, pergunte "Posso chamar o responsável do condomínio\?"/);
  assert.match(o, /Se a pessoa aceitar o aviso, pergunte o motivo e faça o cadastro completo do aviso[^.]*\) e depois chame avisar_morador\./);
  assert.match(o, /Se ela aceitar o responsável, chame chamar_responsavel com motivo sem_resposta e o nome completo que ela já disse[^.]*, sem o resto do cadastro/);
});

test('F25: "O responsável não atendeu." sem chamada ao responsável em curso é cópia velha (recusa no app + fim do toque)', async () => {
  const t = await conversando();
  t.agente.aviso('O responsável não atendeu.');
  assert.equal(t.motor.textos.filter((x) => x === '[sistema] O responsável não atendeu.').length, 0, 'sem chamar_responsavel: descartado');
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'pedido_do_visitante', nome: 'Ana Lima' });
  t.agente.aviso('O responsável não atendeu.'); // todos recusaram no app
  assert.equal(t.motor.textos.filter((x) => x === '[sistema] O responsável não atendeu.').length, 1);
  await falando(t, 25_000); // depois do AVISO_REPETIDO_MS: o fim do toque repete
  t.agente.aviso('O responsável não atendeu.');
  assert.equal(t.motor.textos.filter((x) => x === '[sistema] O responsável não atendeu.').length, 1, 'a cópia do fim do toque não chega à IA');
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'pedido_do_visitante', nome: 'Ana Lima' });
  await falando(t, 25_000);
  t.agente.aviso('O responsável não atendeu.'); // a nova rodada vale
  assert.equal(t.motor.textos.filter((x) => x === '[sistema] O responsável não atendeu.').length, 2);
});

test('F26: responsável (sem_resposta) que não atende devolve a cobrança do aviso ao morador; a emergência continua isenta', async () => {
  const api = apiFalsa({ async iaContexto() { return { ...CONTEXTO, responsavel_sem_resposta: true }; } });
  const t = await conversando({ api });
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  t.motor.falarUsuario('Pode chamar o responsável, sim.');
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'sem_resposta', nome: 'Ana Lima' });
  await t.tempo.avancar(25_000);
  t.agente.aviso('O responsável não atendeu.');
  t.motor.falarUsuario('Que pena.');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });

  const e = await conversando();
  await comCadastro(e);
  await e.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' });
  e.agente.aviso('O responsável não atendeu.');
  e.motor.falarUsuario('Ninguém atendeu, vou ligar para o SAMU.');
  assert.deepEqual(await e.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'urgente' }), { ok: true });
});

// ------------------------------------------------------------------ leva 2 (11/12): F24, F26 resíduo, F31

const ATENDEU_RESPONSAVEL = '[sistema] O responsável do condomínio atendeu. Apresente a pessoa numa frase e despeça-se.';

test('F24: quem atendeu foi o responsável → [sistema] neutro, nunca "O morador atendeu"', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu();
  await assentar();
  assert.equal(t.motor.textos.at(-1), ATENDEU_RESPONSAVEL);
  assert.equal(t.motor.textos.some((x) => /morador atendeu/.test(x)), false);
  await t.tempo.avancar(8300);
  await saindo;
  assert.equal(t.terminos[0].motivo, 'morador');
});

test('F24: responsável chamado e não atendeu, depois o morador atende → "O morador atendeu."', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'pedido_do_visitante', nome: 'Ana Lima' });
  t.agente.aviso('O responsável não atendeu.');
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu();
  await assentar();
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  await t.tempo.avancar(8300);
  await saindo;
});

test('F26 resíduo: chamar_morador ok depois do responsável desliga a marca do responsável (a R2 volta a cobrar)', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  t.motor.falarUsuario('Que pena.');
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

test('F26 inverso: chamar_responsavel ok depois do morador desliga a marca do morador (o "não atendeu" velho é descartado)', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  const antes = t.motor.textos.length;
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.length, antes);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: true });
});

test('F31: resumo longo ou inválido nunca barra o chamar_responsavel (corta em 200 ou vai vazio)', async () => {
  const t = await conversando();
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia', resumo: `  ${'x'.repeat(230)}` }), { ok: true, toque_s: 30 });
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia', resumo: 5 }), { ok: true, toque_s: 30 });
  const idas = t.api.de('iaResponsavel').map((c) => c[2]);
  assert.deepEqual(idas, [{ motivo: 'emergencia', resumo: 'x'.repeat(200) }, { motivo: 'emergencia', resumo: '' }]);
});

// ------------------------------------------------------------------ M2 (11/12): quem atendeu de fato

test('M2: responsável chamado, mas quem atende é o morador que ainda tocava → "O morador atendeu."', async () => {
  const t = await conversando({ api: apiFalsa({ async iaResponsavel() { return { ok: true, destino: 'responsavel', chamando: 1, toque_s: 30, ids: [900] }; } }) });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu(42); // uid 42 não é responsável
  await assentar();
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  await t.tempo.avancar(8300);
  await saindo;
});

test('M2: quem atende é um dos responsáveis chamados → frase do responsável', async () => {
  const t = await conversando({ api: apiFalsa({ async iaResponsavel() { return { ok: true, destino: 'responsavel', chamando: 1, toque_s: 30, ids: [900, 901] }; } }) });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu(901);
  await assentar();
  assert.equal(t.motor.textos.at(-1), ATENDEU_RESPONSAVEL);
  await t.tempo.avancar(8300);
  await saindo;
});

test('M2: chamar_responsavel (ids [42]) → chamar_morador → quem tem o mesmo uid atende como morador', async () => {
  const t = await conversando({ api: apiFalsa({ async iaResponsavel() { return { ok: true, destino: 'responsavel', chamando: 1, toque_s: 30, ids: [42] }; } }) });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'condominio', nome: 'Ana Lima' });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  const saindo = t.agente.moradorAtendeu(42);
  await assentar();
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  await t.tempo.avancar(8300);
  await saindo;
});

// ------------------------------------------------------------------ dbg-ia (11/12): defeitos determinísticos

test('dbg-ia D1: emergência — o responsável recusa, a IA chama de novo e ele recusa outra vez em menos de 20 s: a IA fica sabendo das duas', async () => {
  const t = await conversando({ config: { modo: 'emergencia' }, api: comToque(30) });
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' });
  await t.tempo.avancar(4000);
  t.agente.aviso('O responsável não atendeu.'); // recusa no app (API)
  await t.motor.chamarFerramenta('chamar_responsavel', { motivo: 'emergencia' }); // rodada 2, na hora
  await t.tempo.avancar(5000);
  t.agente.aviso('O responsável não atendeu.'); // a rodada 2 também recusou (9 s depois do 1º aviso)
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O responsável não atendeu.')).length, 2,
    'o aviso da rodada nova não pode ser descartado como repetido');
});

test('dbg-ia D1: o morador não atende, o visitante pede para tentar de novo e o morador recusa logo: o 2º "não atendeu" chega à IA', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(3000);
  t.agente.aviso('O morador não atendeu.');
  t.motor.falarUsuario('Tenta de novo, por favor.');
  await t.tempo.avancar(4000);
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(4000);
  t.agente.aviso('O morador não atendeu.'); // 8 s depois do 1º
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.')).length, 2);
  // A cópia do fim do toque (serviço) segue descartada.
  await t.tempo.avancar(25_000);
  t.agente.aviso('O morador não atendeu.');
  assert.equal(t.motor.textos.filter((x) => x.startsWith('[sistema] O morador não atendeu.')).length, 2);
});

test('dbg-ia D2: depois do corte (tempo/silêncio), ferramenta que o modelo ainda chama durante a despedida não vai à API', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa('Até logo.', 3000); // a fila está tocando: o fim espera esvaziar
  const fim = t.agente.encerrar('silencio');
  await assentar();
  const antes = t.api.chamadas.length;
  const r1 = await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  const r2 = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  const r3 = await t.motor.chamarFerramenta('tirar_foto', {});
  assert.deepEqual(t.api.chamadas.slice(antes).map((c) => c[0]), [], 'nenhuma chamada à API depois do fim');
  assert.deepEqual(t.chamadasMorador, [], 'o serviço não abre a janela de toque de uma chamada que acabou');
  for (const r of [r1, r2, r3]) assert.equal(r.erro, 'fora_da_ia');
  await t.tempo.avancar(6000);
  await fim;
});

test('dbg-ia D3: a IA já se despedia (encerrar) quando o morador chamado atende: quem vale é o morador (motivo morador, apresentação)', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.motor.falarUsuario('Deixa, não precisa mais.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Visitante desistiu.', classificacao: 'normal' }), { ok: true });
  await t.tempo.avancar(1500); // a despedida terminou; o encerrar espera 2 s de quieto
  // O morador toca em Atender agora: o serviço o aceita (ativo) e o junta à ponte.
  assert.equal(t.agente.ativo(), true);
  t.agente.moradorEntrando();
  t.agente.moradorNaPonte();
  const saindo = t.agente.moradorAtendeu();
  await assentar();
  assert.equal(t.motor.textos.at(-1), '[sistema] O morador atendeu. Apresente a pessoa numa frase e despeça-se.');
  await t.tempo.avancar(1700); // o modelo leva ~1,5 s para começar a apresentação
  t.motor.falarIa('O visitante está aqui no portão. Até logo!', 3000);
  await t.tempo.avancar(5000);
  await saindo;
  assert.deepEqual(t.terminos, [{ motivo: 'morador', resultado: 'atendida_ia' }],
    'com motivo ia o serviço não move facial e morador para a ponte de 2 nem começa a escuta');
});

test('dbg-ia D4: pedido pelo app pendente + ligação que não atende: o "não atendeu" não devolve o silêncio de 15 s (o pedido ainda espera o morador)', async () => {
  const t = await conversando();
  await comCadastro(t);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
  t.motor.falarIa('Avisei o morador pelo aplicativo. Aguarde a resposta.');
  t.motor.falarUsuario('Pode ligar para ele também?');
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(30_000);
  t.agente.aviso('O morador não atendeu.');
  t.motor.falarIa('Ele não atendeu a ligação, mas o aviso pelo aplicativo continua. Aguarde, por favor.', 2000);
  await t.tempo.avancar(20_000);
  assert.ok(!sistemas(t).some((x) => /silêncio/.test(x)), `o pedido segue pendente: ${sistemas(t).join(' | ')}`);
  // A resposta do pedido chega: daí em diante o silêncio normal volta.
  t.agente.aviso('O morador não autorizou.');
  await t.tempo.avancar(16_000);
  assert.ok(sistemas(t).some((x) => /silêncio/.test(x)));
});

test('dbg-ia D4: recado do morador sem decisão ([mensagem do morador] com o pedido pendente) não devolve o silêncio de 15 s', async () => {
  const t = await conversando();
  await comCadastro(t);
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  t.agente.aviso('[mensagem do morador]: "já estou descendo"');
  t.motor.falarIa('O morador mandou dizer que já está descendo.', 2000);
  await t.tempo.avancar(20_000);
  assert.ok(!sistemas(t).some((x) => /silêncio/.test(x)), sistemas(t).join(' | '));
});

test('dbg-ia D6: toque de 60 s (máximo do condomínio): o silêncio de 45 s não manda a IA se despedir nem corta com o morador ainda tocando', async () => {
  const t = await conversando({ api: apiFalsa({ async iaChamar() { return { ok: true, toque_s: 60 }; } }) });
  await comCadastro(t);
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), { ok: true, toque_s: 60 });
  t.motor.falarIa('Vou ligar para o morador, aguarde um instante.', 2000);
  await t.tempo.avancar(58_000); // ninguém fala: o visitante espera o morador atender
  assert.ok(!sistemas(t).some((x) => /silêncio/.test(x)), sistemas(t).join(' | '));
  assert.deepEqual(t.terminos, []);
  // O morador atende aos 58 s (dentro dos 60 + 5 da janela do serviço).
  assert.equal(t.agente.ativo(), true);
  const saindo = t.agente.moradorAtendeu();
  await t.tempo.avancar(1000);
  t.motor.falarIa('O Carlos está aqui no portão. Até logo!', 2000);
  await t.tempo.avancar(4000);
  await saindo;
  assert.deepEqual(t.terminos, [{ motivo: 'morador', resultado: 'atendida_ia' }]);
});

test('dbg-ia D6: depois da janela do toque sem aviso nenhum, o silêncio volta a valer', async () => {
  const t = await conversando({ api: apiFalsa({ async iaChamar() { return { ok: true, toque_s: 60 }; } }) });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  await t.tempo.avancar(76_000); // 60 + 15 de folga do agente
  assert.ok(sistemas(t).some((x) => /silêncio/.test(x)));
});

// Sintético 12/12 (A/B dos nomes, cenário 57): a IA confirmou "bloco A cento e seis" e chamou avisar_morador sem
// identificar_unidade. O sem_unidade volta com a orientação de identificar a unidade já dita (o agente não
// identifica sozinho: a revisão mostrou a unidade errada fixada por correção dita depois / duas unidades na fala).
const PORTARIA = { ...CONTEXTO, tipo: 'facial_portaria', unidade: null, motivo: 'portaria' };
const AVISO_VISITA = { nome: 'Vanessa Vilaça Bertolini', motivo: 'visitar uma amiga', tipo: 'visita', consentimento_rosto: false };

test('sintético 57: sem_unidade do aviso/consulta volta com a orientação de identificar a unidade já dita; nada é identificado sozinho', async () => {
  const api = apiFalsa({
    async iaContexto() { return { ...PORTARIA }; },
    async iaPedido() { return { ok: false, motivo: 'sem_unidade' }; },
    async iaEsperado() { return { esperado: 'sem_unidade' }; },
  });
  const t = await conversando({ api });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.'); // ciclos 14/12: a pergunta do documento já feita (esperados_hoje não é segurado)
  t.motor.falarUsuario('vim visitar o bloco a apartamento cento e seis');
  t.motor.falarIa('Vanessa Vilaça Bertolini, para o bloco A cento e seis, certo?');
  t.motor.falarUsuario('isso mesmo');
  const r = await t.motor.chamarFerramenta('avisar_morador', AVISO_VISITA);
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'sem_unidade');
  assert.match(r.orientacao, /chame identificar_unidade agora com só o bloco e o número que ela confirmou/);
  assert.match(r.orientacao, /Não diga que avisou ou que está aguardando/);
  const e = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Vanessa Vilaça Bertolini', tipo: 'visita' });
  assert.equal(e.esperado, 'sem_unidade');
  assert.match(e.orientacao, /identificar_unidade/);
  assert.equal(api.de('iaUnidade').length, 0, 'o agente não identifica a unidade sozinho');
});

// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): o morador acompanha pela câmera do app.
test('observador presente: um [sistema] só, avisando que o morador acompanha e pode assumir', async () => {
  const t = await conversando();
  const antes = t.motor.textos.length;
  t.agente.observadorPresente();
  t.agente.observadorPresente();
  const novos = t.motor.textos.slice(antes);
  assert.deepEqual(novos, ['[sistema] O morador está acompanhando pela câmera e pode assumir a conversa. A pessoa já foi avisada: não comente isso; continue de onde estava.']);
});

test('chamar_morador com o morador assistindo: morador_acompanhando com orientação, sem avisar o serviço', async () => {
  const api = apiFalsa({ async iaChamar() { return { ok: false, motivo: 'morador_acompanhando' }; } });
  const t = await conversando({ api });
  assert.deepEqual(await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' }), {
    ok: false,
    motivo: 'morador_acompanhando',
    orientacao: 'O morador já está acompanhando pela câmera e pode falar com a pessoa a qualquer momento. Diga isso e continue o atendimento normalmente; não ligue de novo.',
  });
  assert.deepEqual(t.chamadasMorador, []);
});

// 14/12 (spec 2026-12-14-ia-convite-pin): o PIN do convite no avisar_morador.
test('avisar_morador com pin_convite: só os dígitos vão à API; PIN certo volta autorizado com a orientação', async () => {
  const enviados = [];
  const api = apiFalsa({ async iaPedido(_id, p) { enviados.push(p); return { ok: true, estado: 'autorizado', pelo_convite: true }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('avisar_morador', { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: '4 5 1-2 3 3' });
  assert.equal(enviados[0].pin_convite, '451233');
  assert.equal(r.ok, true);
  assert.equal(r.estado, 'autorizado');
  assert.equal(r.pelo_convite, true);
  assert.match(r.orientacao, /portão foi liberado/);
  assert.doesNotMatch(JSON.stringify(r), /451233/);
});

test('avisar_morador: pin_incorreto e pin_bloqueado voltam com a orientação e não gastam o uso do aviso', async () => {
  const respostas = [{ ok: false, motivo: 'pin_incorreto' }, { ok: false, motivo: 'pin_bloqueado' }, { ok: false, motivo: 'pin_incorreto' }, { ok: false, motivo: 'pin_incorreto' }, { ok: true, estado: 'pendente' }];
  const api = apiFalsa({ async iaPedido() { return respostas.shift(); } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const aviso = (pin) => ex('avisar_morador', { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, ...(pin ? { pin_convite: pin } : {}) });
  const r1 = await aviso('111111');
  assert.equal(r1.motivo, 'pin_incorreto');
  assert.match(r1.orientacao, /de novo/);
  const r2 = await aviso('222222');
  assert.equal(r2.motivo, 'pin_bloqueado');
  assert.match(r2.orientacao, /sem pin_convite/);
  await aviso('333333');
  await aviso('444444');
  // Quatro respostas de PIN e o aviso de verdade ainda sai (o limite do avisar_morador é 4).
  assert.deepEqual(await aviso(null), { ok: true, estado: 'pendente' });
});

test('avisar_morador: nao_permitido da API (pessoa bloqueada com PIN) passa adiante', async () => {
  const api = apiFalsa({ async iaPedido() { return { ok: false, motivo: 'nao_permitido' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('avisar_morador', { nome: 'Vinicius Vilela', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: '451233' }), { ok: false, motivo: 'nao_permitido' });
});

// Revisão final 14/12 (I5): PIN certo do convite — nenhum "aguardando o morador" depois do portão liberado.
test('avisar_morador pelo PIN do convite: o silêncio não vira "continua aguardando a resposta do morador"', async () => {
  const api = apiFalsa({ async iaPedido() { return { ok: true, estado: 'autorizado', pelo_convite: true }; } });
  const t = await conversando({ api });
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: '451233' });
  await t.tempo.avancar(46_000);
  assert.ok(!t.motor.textos.some((x) => /continua aguardando a resposta do morador/.test(x)), JSON.stringify(t.motor.textos));
});

// Revisão final 14/12 (I4): PIN certo e o portão não abriu — a IA orienta o leitor, nunca "liberado".
test('avisar_morador pelo PIN do convite com o portão sem abrir: orientação do leitor', async () => {
  const api = apiFalsa({ async iaPedido() { return { ok: true, estado: 'autorizado', pelo_convite: true, portao_aberto: false }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: '451233' });
  assert.equal(r.portao_aberto, false);
  assert.match(r.orientacao, /leitor/);
  assert.match(r.orientacao, /não diga que o portão foi liberado/);
});

// Revisão final 14/12 (minor 9): o executor manda o PIN no máximo 2 vezes; depois, o aviso sai sem ele.
test('avisar_morador: depois de 2 PINs, o executor tira o pin_convite', async () => {
  const enviados = [];
  const api = apiFalsa({ async iaPedido(_id, p) { enviados.push(p); return { ok: false, motivo: 'pin_incorreto' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  for (let i = 0; i < 3; i++) await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: `11111${i}` });
  assert.deepEqual(enviados.map((p) => 'pin_convite' in p), [true, true, false]);
});

// ------------------------------------------------------------------ gravação na ponte (22/12)

test('22/12: enquanto a gravação toca na ponte o motor recebe silêncio, no mesmo ritmo; depois volta a ouvir', async () => {
  const t = await conversando();
  const voz = Buffer.alloc(640, 7);
  const zerado = (b) => b.length === 640 && b.every((x) => x === 0);
  t.midias[0].receber(voz);
  assert.ok(!zerado(t.motor.audios.at(-1)), 'antes: ouve o visitante');
  t.agente.naoOuvir(6000);
  t.midias[0].receber(voz);
  assert.ok(zerado(t.motor.audios.at(-1)), 'gravação tocando: silêncio');
  const n = t.motor.audios.length;
  t.agente.voltarAOuvir(200);
  t.midias[0].receber(voz);
  assert.equal(t.motor.audios.length, n + 1, 'o ritmo do áudio não para');
  assert.ok(zerado(t.motor.audios.at(-1)), 'folga curta depois do fim');
  await t.tempo.avancar(250);
  t.midias[0].receber(voz);
  assert.ok(!zerado(t.motor.audios.at(-1)), 'volta a ouvir');
});

test('22/12: sem voltarAOuvir (gravação travada) a surdez acaba sozinha no teto', async () => {
  const t = await conversando();
  t.agente.naoOuvir(2500);
  await t.tempo.avancar(2600);
  t.midias[0].receber(Buffer.alloc(640, 7));
  assert.ok(t.motor.audios.at(-1).some((x) => x !== 0));
});

// ------------------------------------------------------------------ a IA parou (22/12, laboratório h11)

test('22/12: depois do "não" ao rosto a IA disse só "tudo bem": em 7 s é mandada seguir e avisar o morador', async () => {
  const t = await conversando();
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' });
  t.motor.falarIa('Qual o seu nome completo?', 1000);
  t.motor.falarUsuario('Cláudio Reis.');
  t.motor.falarIa('Responda sim ou não: você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio?', 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Não.');
  t.motor.falarIa('Tudo bem, sem o reconhecimento facial; se o morador autorizar, a entrada é só pelo PIN.', 4000);
  await t.tempo.avancar(4000 + 6000);
  assert.ok(!t.motor.textos.some((x) => /Você parou/.test(x)), 'nada antes dos 7 s');
  await t.tempo.avancar(1500);
  assert.match(t.motor.textos.at(-1), /Você parou.*chame avisar_morador/);
  // Avisado o morador, não é mais mandada continuar.
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Cláudio Reis', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  t.motor.falarIa('Estou aguardando a resposta do morador.', 2000);
  const n = t.motor.textos.length;
  await t.tempo.avancar(20_000);
  assert.equal(t.motor.textos.length, n);
});

test('22/12: pergunta no ar, "olhe para a câmera" e desistência não contam como IA parada', async () => {
  for (const [visitante, ia] of [
    ['Cláudio Reis.', 'Cláudio Reis, para o bloco A cento e seis, certo?'],
    ['Sim.', 'Olhe de frente para a câmera, perto. Um instante.'],
    ['Deixa pra lá, tchau.', 'Tudo bem, até logo.'],
  ]) {
    const t = await conversando();
    await t.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' });
    t.motor.falarIa('Qual o seu nome completo?', 1000);
    t.motor.falarUsuario(visitante);
    t.motor.falarIa(ia, 2000);
    await t.tempo.avancar(2000 + 9000);
    assert.ok(!t.motor.textos.some((x) => /Você parou/.test(x)), ia);
  }
});

test('22/12: disse que tem convite e o nome ouvido não achou: a IA conta e pede o nome de novo, uma vez', async () => {
  const consulta = { nome_visitante: 'José Vilela', tipo: 'visita', documento: '52998224725', documento_tipo: 'cpf' };
  const api = apiFalsa({ async iaEsperado() { return { esperado: 'nao' }; } });
  const t = await conversando({ api });
  t.motor.falarIa('Qual o motivo da sua visita?');
  t.motor.falarUsuario('Tenho um convite para hoje.');
  const r = await t.motor.chamarFerramenta('esperados_hoje', consulta);
  assert.equal(r.esperado, 'nao');
  assert.match(r.orientacao, /Não encontrei convite com esse nome/);
  assert.equal((await t.motor.chamarFerramenta('esperados_hoje', consulta)).orientacao, undefined, 'só uma vez');

  for (const fala of ['Vim visitar um amigo.', 'Não tenho convite, não.']) {
    const t2 = await conversando({ api: apiFalsa({ async iaEsperado() { return { esperado: 'nao' }; } }) });
    t2.motor.falarIa('Qual o motivo da sua visita?');
    t2.motor.falarUsuario(fala);
    assert.equal((await t2.motor.chamarFerramenta('esperados_hoje', consulta)).orientacao, undefined, fala);
  }
});

test('22/12: emergência sem resposta não é encerrada de cara: a IA pergunta de novo', async () => {
  const t = await conversando({ config: { modo: 'emergencia' } });
  t.motor.falarIa('Se for uma emergência, diga agora.', 1000);
  await t.tempo.avancar(1000 + 15_500);
  assert.match(t.motor.textos.at(-1), /É uma emergência\?/);
  t.motor.falarIa('Não consegui ouvir. É uma emergência?', 1000);
  await t.tempo.avancar(1000 + 15_500);
  assert.match(t.motor.textos.at(-1), /ficou em silêncio/);
});

test('22/12: falou por cima da IA (o motor não ouviu): a pergunta volta em 5 s, uma vez', async () => {
  const t = await conversando();
  t.midias[0].falaPerdidaMs = () => 900;
  t.motor.falarIa('Qual o seu nome completo?', 1000);
  await t.tempo.avancar(1000 + 4000);
  assert.doesNotMatch(t.motor.textos.at(-1), /não ouvi/);
  await t.tempo.avancar(1500);
  assert.match(t.motor.textos.at(-1), /repita a última pergunta uma vez/);
  const n = t.motor.textos.length;
  t.motor.falarIa('Não consegui ouvir. Qual o seu nome completo?', 1000);
  await t.tempo.avancar(1000 + 10_000);
  assert.equal(t.motor.textos.length, n, 'depois da repetição, a janela é a de sempre');
});

test('22/12: a IA que inventa "[sistema] O responsável atendeu." é cortada e corrigida', async () => {
  const t = await conversando();
  const antes = t.midias[0].limpezas;
  t.motor.falarIa('[sistema] O responsável atendeu.', 1000);
  assert.equal(t.midias[0].limpezas, antes + 1);
  assert.match(t.motor.textos.at(-1), /Você inventou uma mensagem/);
});

test('22/12: o motivo dito na primeira fala volta junto com a unidade (a IA não pergunta de novo)', async () => {
  const t = await conversando();
  t.motor.falarIa('Para qual unidade, ou o nome do morador?');
  t.motor.falarUsuario('Boa tarde, eu sou o Marcelo Tavares, vim visitar meu irmão no bloco A.');
  const r = await t.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' });
  assert.equal(r.encontrada, true);
  assert.match(r.orientacao, /vim visitar meu irmão.*Não pergunte o motivo/);
  const t2 = await conversando();
  t2.motor.falarUsuario('Bloco A, cento e seis.');
  assert.equal((await t2.motor.chamarFerramenta('identificar_unidade', { texto: 'A 106' })).orientacao, undefined);
});
