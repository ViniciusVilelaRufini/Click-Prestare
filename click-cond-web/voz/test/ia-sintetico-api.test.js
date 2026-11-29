// API falsa do visitante sintético (deploy/sintetico/api-falsa.js) e a cópia das funções de unidade
// e nome da API (deploy/sintetico/unidade-falada.js). Os exemplos repetem os specs da API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acharUnidade, chaveDoNome, formatarApto, lerUnidadeFalada, nomesBatem, trocarNumerosPorExtenso } from '../deploy/sintetico/unidade-falada.js';
import { criarApiFalsa, lerRefUnidade, textoAvisoIa, SUFIXO_ESPERADO } from '../deploy/sintetico/api-falsa.js';
import { criarExecutor } from '../src/ia/ferramentas.js';

const silencio = { info() {}, warn() {}, error() {} };

const CADASTRO = {
  condominio: 'Residencial Teste',
  portao: 'Portão social',
  unidades: [
    { bloco: 'A', apto: '106', moradores: [{ nome: 'M1', app: true }] },
    { bloco: 'B', apto: '106', moradores: [{ nome: 'M2', app: true }] },
    { bloco: 'A', apto: '204', moradores: [{ nome: 'M3', app: false }] },
    { bloco: 'D', apto: '302', moradores: [{ nome: 'M4', app: true }] },
  ],
  convites: [{ unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '111' }],
  bloqueados: [{ nome: 'Marcos Antônio Ruffini', documento: '529.982.247-25' }],
  entregas: [{ unidade: 'A 106', estabelecimento: 'iFood' }],
  regras: [{ palavras: ['piscina'], resposta: 'A piscina fecha às 22 h.' }],
};

/** Agendador manual: o teste dispara o que foi agendado. */
function agendaManual() {
  const fila = [];
  return { fila, agendar: (fn, ms) => fila.push({ fn, ms }), rodar() { for (const t of fila.splice(0)) t.fn(); } };
}

function montar(over = {}) {
  const avisos = [];
  const agenda = agendaManual();
  const api = criarApiFalsa({ cadastro: CADASTRO, avisar: (t) => avisos.push(t), agendar: agenda.agendar, ...over });
  return { api, avisos, agenda };
}

// ------------------------------------------------------------ unidade-falada (cópia da API)

test('números por extenso e dígito a dígito viram algarismos como na API', () => {
  assert.equal(trocarNumerosPorExtenso('bloco a cento e seis'), 'bloco a 106');
  assert.equal(trocarNumerosPorExtenso('um zero meia'), '106');
  assert.equal(trocarNumerosPorExtenso('bloco dois, um zero meia'), 'bloco 2 106');
  assert.equal(trocarNumerosPorExtenso('dois mil trezentos e quatro'), '2304');
  assert.deepEqual(lerUnidadeFalada('A 106'), { aptos: ['106'], bloco: null, blocoColado: 'a' });
  assert.deepEqual(lerUnidadeFalada('é a 106').blocoColado, null, '"a" minúsculo solto é artigo');
});

test('acharUnidade: bloco dito, ambíguo, número só num bloco e "bloco bê" (não reconhecido)', () => {
  const aptos = CADASTRO.unidades.map((u, i) => ({ id: i + 1, bloco: u.bloco, apto: u.apto }));
  assert.equal(acharUnidade('apartamento 106 bloco B', aptos).apto.id, 2);
  assert.deepEqual(acharUnidade('cento e seis', aptos), { tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B'] });
  assert.equal(acharUnidade('trezentos e dois', aptos).apto.id, 4, 'um bloco só com o 302: acha sem o bloco');
  // Como na API: "dê" vira o bloco "de", que não existe; com o bloco dito errado, devolve os blocos do número.
  assert.deepEqual(acharUnidade('trezentos e dois bloco dê', aptos), { tipo: 'ambiguo', blocos: ['Bloco D'] });
  assert.equal(acharUnidade('bloco bê 106', aptos).tipo, 'ambiguo', '"bê" não é "b" para a API');
  assert.equal(acharUnidade('casa 999', aptos).tipo, 'nao');
});

test('nomesBatem: primeiro e último nome, sem acento; letra dobrada não bate', () => {
  assert.equal(chaveDoNome('Carlos Eduardo de Souza'), 'carlos souza');
  assert.equal(nomesBatem('Luís Fernando Costa', 'Luis Costa'), true);
  assert.equal(nomesBatem('Vinicius Ruffini', 'Vinicius Rufini'), false);
  assert.equal(nomesBatem('', ''), false);
  assert.equal(formatarApto('106', 'A'), 'Bloco A · Apto 106');
  assert.equal(formatarApto('106', 'Bloco A'), 'Bloco A · Apto 106');
  assert.deepEqual(lerRefUnidade('A 106'), { bloco: 'A', apto: '106' });
  assert.deepEqual(lerRefUnidade('106'), { bloco: null, apto: '106' });
});

// ------------------------------------------------------------ API falsa

test('contexto: facial_portaria sem unidade; facial_unidade com o rótulo da discada', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaContexto(1), {
    condominio: 'Residencial Teste', portao: 'Portão social', tipo: 'facial_portaria', unidade: null, motivo: 'portaria', instrucao_entregas: null,
  });
  const { api: api2 } = montar({ chamada: { tipo: 'facial_unidade', unidade: 'A 106' } });
  const ctx = await api2.iaContexto(1);
  assert.equal(ctx.unidade, 'Bloco A · Apto 106');
  assert.equal(ctx.motivo, 'nao_atendeu');
  assert.throws(() => criarApiFalsa({ cadastro: CADASTRO, chamada: { tipo: 'facial_unidade', unidade: 'Z 1' } }), /não está no cadastro/);
});

test('unidade: portaria grava a unidade achada; ambíguo devolve blocos; facial_unidade recusa outra', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaUnidade(1, 'cento e seis'), { encontrada: false, blocos: ['Bloco A', 'Bloco B'] });
  assert.deepEqual(await api.iaUnidade(1, 'bloco A 106'), { encontrada: true, rotulo: 'Bloco A · Apto 106' });
  assert.equal(api.estado.id_apartamento, 1);
  const { api: api2 } = montar({ chamada: { tipo: 'facial_unidade', unidade: 'A 106' } });
  assert.deepEqual(await api2.iaUnidade(1, 'bloco B 106'), { encontrada: false });
  assert.deepEqual(api.chamadas.map((c) => c.rota), ['unidade', 'unidade']);
  assert.deepEqual(api.chamadas[1].args, { texto: 'bloco A 106' });
});

test('esperado: convite pelo nome; entrega só depois de um pedido de entrega; sem unidade, nao', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaEsperado(1, 'Vinicius Ruffini'), { esperado: 'nao' }, 'sem unidade ainda');
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaEsperado(1, 'Vinícius Ruffini'), { esperado: 'convite' });
  assert.deepEqual(await api.iaEsperado(1, 'Vinicius Rufini'), { esperado: 'nao' });
  await assert.rejects(api.iaEsperado(1, 'José Silva'), (e) => e.status === 429, 'o 4º esperado estoura o limite de 3');
  const { api: b } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await b.iaEsperado(1, 'José Silva'), { esperado: 'nao' }, 'entrega esperada, mas sem pedido de entrega');
  await b.iaPedido(1, { nome: 'José Silva', motivo: 'entrega', tipo: 'entrega', empresa: 'iFood' });
  assert.deepEqual(await b.iaEsperado(1, 'José Silva'), { esperado: 'entrega' });
});

test('pedido: sem unidade, sem contato, pendente, sufixo do convite e o aviso do morador', async () => {
  const { api, avisos, agenda } = montar({ morador: { decisao: 'autorizar', mensagem: 'Pode subir' } });
  assert.deepEqual(await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita' }), { ok: false, motivo: 'sem_unidade' });
  await api.iaUnidade(1, 'bloco A 204');
  assert.deepEqual(await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita' }), { ok: false, motivo: 'sem_contato' });
  const { api: b, avisos: av2, agenda: ag2 } = montar({ morador: { decisao: 'autorizar', mensagem: 'Pode subir' } });
  await b.iaUnidade(1, 'bloco A 106');
  await assert.rejects(b.iaPedido(1, { nome: 'Ana', tipo: 'festa' }), (e) => e.status === 400);
  assert.deepEqual(await b.iaPedido(1, { nome: 'Vinicius Ruffini', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true }), { ok: true, estado: 'pendente' });
  assert.deepEqual(await b.iaPedido(1, { nome: 'Outro', tipo: 'visita' }), { ok: false, motivo: 'pedido_pendente' });
  assert.equal(b.estado.pedidos[0].motivo, `visita ${SUFIXO_ESPERADO}`);
  assert.equal(b.estado.pedidos[0].consentimento_rosto, true);
  assert.deepEqual(await b.iaSituacao(1), { estado: 'pendente', mensagem: null, portao_aberto: false, cadastrado: false });
  ag2.rodar();
  assert.deepEqual(av2, ['O morador autorizou e o portão foi aberto. Mensagem do morador: Pode subir. Diga para a pessoa entrar e encerre.']);
  assert.deepEqual(await b.iaSituacao(1), { estado: 'autorizado', mensagem: 'Pode subir', portao_aberto: true, cadastrado: true });
  assert.equal(avisos.length + agenda.fila.length, 0);
});

test('bloqueado: pelo documento mesmo com outra grafia do nome (autoriza, não cadastra)', async () => {
  const { api, agenda } = montar();
  await api.iaUnidade(1, 'bloco A 106');
  await api.iaPedido(1, { nome: 'Marcos Rufini', tipo: 'visita', documento: '52998224725', consentimento_rosto: false });
  agenda.rodar();
  assert.equal(api.estado.pedidos[0].estado, 'autorizado');
  assert.equal(api.estado.pedidos[0].bloqueado, true);
  assert.equal(api.estado.pedidos[0].cadastrado, false);
  const { api: b, agenda: ag } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  await b.iaPedido(1, { nome: 'marcos antonio ruffini', tipo: 'servico', consentimento_rosto: false });
  ag.rodar();
  assert.equal(b.estado.pedidos[0].bloqueado, true, 'pelo nome, sem acento e sem caixa (collation do MySQL)');
  const { api: c, agenda: ag3 } = montar();
  await c.iaUnidade(1, 'bloco A 106');
  await c.iaPedido(1, { nome: 'Marcos Rufini', tipo: 'entrega', documento: '52998224725' });
  ag3.rodar();
  assert.equal(c.estado.pedidos[0].bloqueado, false, 'entrega não cadastra: nem confere bloqueio');
});

test('morador nega ou não responde; chamar sem atender avisa "não atendeu"', async () => {
  const { api, avisos, agenda } = montar({ morador: { decisao: 'negar', mensagem: 'Hoje não' } });
  await api.iaUnidade(1, 'bloco A 106');
  await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', consentimento_rosto: false });
  agenda.rodar();
  assert.deepEqual(avisos, ['O morador não autorizou. Mensagem do morador: Hoje não']);
  assert.deepEqual(await api.iaChamar(1), { ok: true, toque_s: 30 });
  agenda.rodar();
  assert.equal(avisos[1], 'O morador não atendeu.');
  const { api: b, avisos: av, agenda: ag } = montar({ morador: { decisao: 'nenhuma' } });
  await b.iaUnidade(1, 'bloco A 106');
  await b.iaPedido(1, { nome: 'Ana Lima', tipo: 'entrega' });
  assert.equal(ag.fila.length, 0);
  assert.equal(av.length, 0);
  assert.equal(textoAvisoIa({ estado: 'expirado' }), 'O pedido expirou sem resposta.');
});

test('pergunta pelas regras do cadastro, alerta e fim; limites como na API', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaPergunta(1, 'Que horas fecha a PISCINA?'), { resposta: 'A piscina fecha às 22 h.' });
  assert.deepEqual(await api.iaPergunta(1, 'Pode fazer churrasco?'), { resposta: 'Não encontrei essa informação nos documentos do condomínio.' });
  assert.deepEqual(await api.iaAlerta(1, { motivo: 'Pessoa passando mal', urgente: true }), { ok: true });
  await assert.rejects(api.iaAlerta(1, { motivo: 'x', urgente: 'sim' }), (e) => e.status === 400);
  const { api: b } = montar({ cadastro: { ...CADASTRO, alerta: { ok: false, motivo: 'sem_destino' } } });
  assert.deepEqual(await b.iaAlerta(1, { motivo: 'x', urgente: false }), { ok: false, motivo: 'sem_destino' });
  assert.deepEqual(await api.iaFim(1, { motivo_fim: 'ia', resumo: 'r' }), { ok: true });
  assert.equal(api.estado.fim.resumo, 'r');
});

test('pelo executor de ferramentas de produção: argumentos e respostas do contrato', async () => {
  const { api, agenda } = montar();
  const executar = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await executar('identificar_unidade', { texto: 'bloco A cento e seis' }), { encontrada: true, rotulo: 'Bloco A · Apto 106' });
  assert.deepEqual(await executar('esperados_hoje', { nome_visitante: 'Vinicius Ruffini' }), { esperado: 'convite' });
  assert.deepEqual(
    await executar('avisar_morador', { nome: 'Vinicius Ruffini', motivo: 'visita', tipo: 'visita', documento: '123.456.789-09', consentimento_rosto: true, maior_idade: true }),
    { ok: true, estado: 'pendente' },
  );
  agenda.rodar();
  assert.deepEqual(await executar('situacao_do_pedido', {}), { estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true });
  assert.deepEqual(api.de('pedido')[0].args.documento, '123.456.789-09');
  assert.deepEqual(await executar('perguntar_condominio', { pergunta: 'piscina?' }), { resposta: 'A piscina fecha às 22 h.' });
  for (let i = 0; i < 2; i += 1) await executar('chamar_morador', {});
  assert.deepEqual(await executar('chamar_morador', {}), { erro: 'limite' });
});
