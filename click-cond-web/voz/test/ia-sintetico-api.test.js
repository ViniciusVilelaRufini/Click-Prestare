// API falsa do visitante sintético (deploy/sintetico/api-falsa.js) sobre a lógica da API gerada em
// deploy/sintetico/logica-api/ (a paridade com os .ts está em ia-sintetico-paridade.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acharUnidade, lerUnidadeFalada, trocarNumerosPorExtenso } from '../deploy/sintetico/logica-api/unidade-falada.js';
import { chaveDoNome, nomesBatem } from '../deploy/sintetico/logica-api/nome-falado.js';
import { documentoFalado } from '../deploy/sintetico/logica-api/documento-falado.js';
import { formatarApto } from '../deploy/sintetico/logica-api/formatar-apto.util.js';
import { criarApiFalsa, lerRefUnidade, semelhancaComBloqueado, textoAvisoIa, SUFIXO_ESPERADO } from '../deploy/sintetico/api-falsa.js';
import { criarExecutor } from '../src/ia/ferramentas.js';
import { FALA_PELO_NOME, ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE, ROTULO_PELO_NOME } from '../deploy/sintetico/logica-api/morador-falado.js';
import { ORIENTACAO_OUTRA_UNIDADE } from '../deploy/sintetico/logica-api/unidade-falada.js';
import { FALA_PELO_NOME as FALA_PROMPT } from '../src/ia/prompt.js';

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

// ------------------------------------------------------------ lógica da API (logica-api/, gerada)

test('números por extenso e dígito a dígito viram algarismos como na API', () => {
  assert.equal(trocarNumerosPorExtenso('bloco a cento e seis'), 'bloco a 106');
  assert.equal(trocarNumerosPorExtenso('um zero meia'), '106');
  assert.equal(trocarNumerosPorExtenso('bloco dois, um zero meia'), 'bloco 2 106');
  assert.equal(trocarNumerosPorExtenso('dois mil trezentos e quatro'), '2304');
  assert.deepEqual(lerUnidadeFalada('A 106'), { aptos: ['106'], bloco: null, blocoColado: 'a' });
  assert.deepEqual(lerUnidadeFalada('é a 106').blocoColado, null, '"a" minúsculo solto é artigo');
});

test('acharUnidade: bloco dito, ambíguo, letra falada ("bê", "dê") e número de um bloco só', () => {
  const aptos = CADASTRO.unidades.map((u, i) => ({ id: i + 1, bloco: u.bloco, apto: u.apto }));
  assert.equal(acharUnidade('apartamento 106 bloco B', aptos).apto.id, 2);
  assert.deepEqual(acharUnidade('cento e seis', aptos), { tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B'] });
  assert.equal(acharUnidade('trezentos e dois', aptos).apto.id, 4, 'um bloco só com o 302: acha sem o bloco');
  assert.equal(acharUnidade('trezentos e dois bloco dê', aptos).apto.id, 4, '"bloco dê" é o D');
  assert.equal(acharUnidade('bloco bê 106', aptos).apto.id, 2, '"bloco bê" é o B');
  // Desencontros 12/12 (unidade#5): o B existe e foi dito com a palavra "bloco" — não troca em silêncio pelo A; a
  // letra solta e o bloco que não existe seguem resolvendo para o único 204.
  assert.deepEqual(acharUnidade('bloco B 204', aptos), { tipo: 'ambiguo', blocos: ['Bloco A'] });
  assert.equal(acharUnidade('204 b', aptos).apto.id, 3, 'o 204 só existe no A: a letra solta mal ouvida resolve');
  assert.equal(acharUnidade('bloco Z 204', aptos).apto.id, 3, 'bloco que não existe: resolve');
  assert.equal(acharUnidade('apartamento 106 do bloco de cima', aptos).tipo, 'ambiguo', '"de cima" não vira o bloco D');
  assert.equal(acharUnidade('casa 999', aptos).tipo, 'nao');
});

test('nomes: grafia de fala, conjunto de palavras e fonética leve no primeiro nome', () => {
  assert.equal(chaveDoNome('Carlos Eduardo de Souza'), 'carlos souza');
  assert.equal(nomesBatem('Luís Fernando Costa', 'Luis Costa'), true);
  assert.equal(nomesBatem('Vinicius Ruffini', 'Vinicius Rufini'), true, 'ff → f');
  assert.equal(nomesBatem('Thiago Mendes', 'Tiago Mendes'), true, 'th → t no primeiro nome');
  assert.equal(nomesBatem('Yasmin Oliveira', 'Iasmin Oliveira'), true, 'y → i');
  assert.equal(nomesBatem('Carlos Souza', 'Carlos Sousa'), false, 'sobrenome curto não tolera letra');
  assert.equal(nomesBatem('', ''), false);
  assert.equal(formatarApto('106', 'A'), 'Bloco A · Apto 106');
  assert.equal(formatarApto('106', 'Bloco A'), 'Bloco A · Apto 106');
  assert.deepEqual(lerRefUnidade('A 106'), { bloco: 'A', apto: '106' });
  assert.deepEqual(lerRefUnidade('106'), { bloco: null, apto: '106' });
});

test('documento dito: algarismos por extenso, "meia" é 6, X no fim; centenas por extenso são inválidas', () => {
  assert.deepEqual(documentoFalado('meia meia três um meia dois zero nove meia um quatro'), { texto: '66316209614', invalido: false });
  assert.deepEqual(documentoFalado('um dois três quatro cinco seis sete oito xis'), { texto: '12345678X', invalido: false });
  assert.deepEqual(documentoFalado('123.456.789-09'), { texto: '123.456.789-09', invalido: false });
  assert.deepEqual(documentoFalado('trezentos e vinte e um'), { texto: null, invalido: true });
});

// ------------------------------------------------------------ API falsa

test('unidade pelo nome do morador (bancada 29/11): como a API — rótulo que não revela, neutra igual para ninguém e ambíguo', async () => {
  const cadastro = {
    ...CADASTRO,
    unidades: [
      ...CADASTRO.unidades,
      { bloco: 'C', apto: '410', moradores: [{ nome: 'Mariana Albuquerque', app: true }] },
      { bloco: 'C', apto: '411', moradores: [{ nome: 'Paulo Reis', app: true }] },
      { bloco: 'C', apto: '412', moradores: [{ nome: 'Paulo Reis', app: true }] },
    ],
  };
  const { api } = montar({ cadastro });
  const neutra = { encontrada: false, orientacao: ORIENTACAO_PEDIR_UNIDADE, diga: FALA_PELO_NOME };
  // Bancada 01/12: a 1ª consulta sem unidade única pede o nome completo; a última, o bloco e o apartamento.
  // Desencontros 12/12: só quando veio o primeiro nome (o completo já dito vai direto ao bloco e apartamento).
  assert.deepEqual(await api.iaUnidade(1, undefined, 'Fernanda'), { ...neutra, orientacao: ORIENTACAO_PEDIR_NOME_COMPLETO });
  assert.deepEqual(await api.iaUnidade(1, undefined, 'Paulo Reis'), neutra);
  assert.equal(api.estado.id_apartamento, null);
  // 12/12 (regressão do sintético, como a API): a 3ª consulta com o nome certo acha; o teto da chamada é 4.
  assert.deepEqual(await api.iaUnidade(1, undefined, 'mariana albuquerque'), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  assert.equal(api.estado.id_apartamento, 5);
  // R-enum: a 5ª consulta pelo nome na mesma chamada é a neutra, mesmo para quem mora ali.
  const { api: api8 } = montar({ cadastro });
  for (const n of ['Fernanda Lopes', 'Paulo Reis', 'Joana Prado', 'Rita Lee']) await api8.iaUnidade(1, undefined, n);
  assert.deepEqual(await api8.iaUnidade(1, undefined, 'mariana albuquerque'), neutra);
  assert.equal(api8.estado.id_apartamento, null);
  const { api: api7 } = montar({ cadastro });
  assert.deepEqual(await api7.iaUnidade(1, undefined, 'mariana albuquerque'), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  assert.equal(api7.estado.id_apartamento, 5);
  assert.deepEqual(api7.chamadas[0].args, { nome_morador: 'mariana albuquerque' });
  // Revisão C1: depois de achada pelo nome, o nome de novo e o texto que não acha devolvem a mesma resposta.
  // Integração (12/12, unidade#6), como a API: antes do pedido, a unidade dita depois troca a do nome.
  const { api: api6 } = montar({ cadastro });
  await api6.iaUnidade(1, undefined, 'Mariana Albuquerque');
  assert.deepEqual(await api6.iaUnidade(1, undefined, 'Paulo Reis'), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  assert.deepEqual(await api6.iaUnidade(1, 'não sei'), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  assert.equal(api6.estado.id_apartamento, 5);
  const dita = await api6.iaUnidade(1, 'bloco A 106');
  assert.equal(dita.encontrada, true);
  assert.notEqual(dita.rotulo, ROTULO_PELO_NOME);
  assert.notEqual(api6.estado.id_apartamento, 5);
  // facial_unidade: nunca consulta — a mesma neutra para quem mora na discada (M1) e para quem não mora.
  const { api: api2 } = montar({ cadastro, chamada: { tipo: 'facial_unidade', unidade: 'A 106' } });
  assert.deepEqual(await api2.iaUnidade(1, undefined, 'Mariana Albuquerque'), neutra);
  assert.deepEqual(await api2.iaUnidade(1, undefined, 'M1'), neutra);
  // facial_portaria com a unidade já dita: neutra também para o morador dela.
  const { api: api4 } = montar({ cadastro });
  await api4.iaUnidade(1, 'bloco C 410');
  assert.deepEqual(await api4.iaUnidade(1, undefined, 'Mariana Albuquerque'), neutra);
  // Revisão M2: primeiro nome sem fonética.
  const { api: api5 } = montar({ cadastro });
  assert.deepEqual(await api5.iaUnidade(1, undefined, 'Mariane Albuquerque'), neutra);
  // Executor: o nome vai à API e a IA recebe só o contrato.
  const { api: api3 } = montar({ cadastro });
  const executar = criarExecutor({ api: api3, idChamada: 1, log: silencio });
  assert.deepEqual(await executar('identificar_unidade', { nome_morador: 'Mariana Albuquerque' }), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  // A fala do prompt é a da API (paridade).
  assert.equal(FALA_PROMPT, FALA_PELO_NOME);
  // Sem texto nem nome: 400 como na API.
  await assert.rejects(api.iaUnidade(1, undefined, undefined), (e) => e.status === 400);
});

test('análise de 10/12: o começo do nome cortado acha pela busca tolerante, como a API (morador e convite)', async () => {
  const cadastro = {
    ...CADASTRO,
    unidades: [...CADASTRO.unidades, { bloco: 'C', apto: '410', moradores: [{ nome: 'Vinícius Vilela Rufini', app: true }, { nome: 'Erika Vilela Rufini', app: true }] }],
    convites: [{ unidade: 'C 410', nome: 'Vinícius Vilela Rufini', documento: '1' }],
  };
  const achou = { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME };
  for (const nome of ['nícius vilela', 'érica vilela', 'vinícius lela']) {
    const { api } = montar({ cadastro });
    assert.deepEqual(await api.iaUnidade(1, undefined, nome), achou, nome);
    assert.equal(api.estado.id_apartamento, 5, nome);
  }
  // Desencontros 12/12: nome e sobrenome ditos → o próximo passo é o bloco e o apartamento, como a API.
  for (const nome of ['elika vilela', 'nicius lela', 'bruna vilela']) {
    const { api } = montar({ cadastro });
    assert.deepEqual(await api.iaUnidade(1, undefined, nome), { encontrada: false, orientacao: ORIENTACAO_PEDIR_UNIDADE, diga: FALA_PELO_NOME }, nome);
  }
  const { api } = montar({ cadastro });
  await api.iaUnidade(1, 'bloco C 410');
  assert.deepEqual(await api.iaEsperado(1, 'nícius vilela'), { esperado: 'convite' });
  assert.deepEqual(await api.iaEsperado(1, 'isso vilela'), { esperado: 'convite' });
  assert.deepEqual(await api.iaEsperado(1, 'nicius lela'), { esperado: 'nao' });
});

test('contexto: facial_portaria sem unidade; facial_unidade com o rótulo da discada', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaContexto(1), {
    condominio: 'Residencial Teste', portao: 'Portão social', tipo: 'facial_portaria', unidade: null, motivo: 'portaria', instrucao_entregas: null, responsavel_sem_resposta: false,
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
  // Desencontros 12/12 (unidade#12): a outra unidade existe — vem a orientação de chamar de novo, como a API.
  assert.deepEqual(await api2.iaUnidade(1, 'bloco B 106'), { encontrada: false, orientacao: ORIENTACAO_OUTRA_UNIDADE });
  assert.deepEqual(api.chamadas.map((c) => c.rota), ['unidade', 'unidade']);
  assert.deepEqual(api.chamadas[1].args, { texto: 'bloco A 106' });
});

test('esperado: sem unidade não gasta; convite pelo nome ou documento + primeiro nome; entrega pelo tipo', async () => {
  const { api } = montar({ cadastro: { ...CADASTRO, convites: [{ unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '123.456.789-09' }] } });
  assert.deepEqual(await api.iaEsperado(1, 'Vinicius Ruffini'), { esperado: 'sem_unidade' }, 'sem unidade ainda');
  assert.equal(api.estado.usos.esperado, undefined, 'sem_unidade não gasta a consulta');
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaEsperado(1, 'Vinícius Rufini'), { esperado: 'convite' }, 'grafia de fala');
  assert.deepEqual(
    await api.iaEsperado(1, 'Vinicius Rocha', { documento: 'um dois três quatro cinco seis sete oito nove zero nove', documento_tipo: 'cpf' }),
    { esperado: 'convite' },
    'documento por extenso + o mesmo primeiro nome',
  );
  assert.deepEqual(await api.iaEsperado(1, 'José Silva', { documento: '123.456.789-00', documento_tipo: 'cpf' }), { esperado: 'documento_invalido' });
  await assert.rejects(api.iaEsperado(1, 'José Silva'), (e) => e.status === 429, 'o 4º esperado estoura o limite de 3 (documento_invalido gasta)');
  const { api: b } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  await assert.rejects(b.iaEsperado(1, 'José Silva', { tipo: 'festa' }), (e) => e.status === 400);
  assert.deepEqual(await b.iaEsperado(1, 'José Silva', { tipo: 'entrega' }), { esperado: 'entrega' }, 'com tipo entrega, a entrega de hoje basta');
  assert.deepEqual(await b.iaEsperado(1, 'José Silva', { tipo: 'visita' }), { esperado: 'nao' });
  const { api: c } = montar();
  await c.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await c.iaEsperado(1, 'José Silva'), { esperado: 'nao' }, 'sem tipo: entrega esperada, mas sem pedido de entrega');
  await c.iaPedido(1, { nome: 'José Silva', motivo: 'entrega', tipo: 'entrega', empresa: 'iFood' });
  assert.deepEqual(await c.iaEsperado(1, 'José Silva'), { esperado: 'entrega' });
});

test('bancada 29/11 (chamada 52): convite fora_do_horario → convite_fora_do_horario; um no horário com o mesmo nome vence; o sufixo (com o documento) vale o dia todo', async () => {
  const fora = { unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '123.456.789-09', fora_do_horario: true };
  const { api } = montar({ cadastro: { ...CADASTRO, convites: [fora] } });
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaEsperado(1, 'Vinícius Rufini'), { esperado: 'convite_fora_do_horario' });
  await api.iaPedido(1, { nome: 'Vinícius Rufini', motivo: 'Visita', tipo: 'visita', documento: '123.456.789-09', documento_tipo: 'cpf', consentimento_rosto: false });
  assert.match(api.estado.pedidos.at(-1).motivo, /\(esperado hoje\)$/);
  const { api: b } = montar({ cadastro: { ...CADASTRO, convites: [fora, { ...fora, fora_do_horario: false }] } });
  await b.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await b.iaEsperado(1, 'Vinícius Rufini'), { esperado: 'convite' });
});

test('rodada 2 (revisão M2): convite de hoje que já terminou (ja_terminou) → nao, não convite_fora_do_horario', async () => {
  const { api } = montar({ cadastro: { ...CADASTRO, convites: [{ unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '1', ja_terminou: true }] } });
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaEsperado(1, 'Vinícius Rufini'), { esperado: 'nao' });
});

test('pedido: documento_invalido, sem unidade, sem contato, pendente, sufixo do convite e o aviso do morador', async () => {
  const { api } = montar({ morador: { decisao: 'autorizar', mensagem: 'Pode subir' } });
  assert.deepEqual(
    await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', documento: '98765432111', documento_tipo: 'cpf' }),
    { ok: false, motivo: 'documento_invalido' },
    'CPF com dígito errado volta antes de tudo',
  );
  // Desencontros 12/12: o 2º documento_invalido da chamada já segue sem o documento (aqui, sem unidade).
  assert.deepEqual(await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', documento: 'quatrocentos e cinquenta' }), { ok: false, motivo: 'sem_unidade' });
  assert.deepEqual(await montar().api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', documento: 'quatrocentos e cinquenta' }), { ok: false, motivo: 'documento_invalido' });
  assert.deepEqual(await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita' }), { ok: false, motivo: 'sem_unidade' });
  await api.iaUnidade(1, 'bloco A 204');
  assert.deepEqual(await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita' }), { ok: false, motivo: 'sem_contato' });
  assert.equal(api.estado.pedidos.length, 0);
  const { api: b, avisos: av2, agenda: ag2 } = montar({ morador: { decisao: 'autorizar', mensagem: 'Pode subir' } });
  await b.iaUnidade(1, 'bloco A 106');
  await assert.rejects(b.iaPedido(1, { nome: 'Ana', tipo: 'festa' }), (e) => e.status === 400);
  assert.deepEqual(
    await b.iaPedido(1, { nome: 'Vinicius Rufini', motivo: 'visita', tipo: 'visita', documento: 'um dois três quatro cinco seis sete oito xis', documento_tipo: 'rg', consentimento_rosto: true, maior_idade: true }),
    { ok: true, estado: 'pendente' },
  );
  assert.deepEqual(await b.iaPedido(1, { nome: 'Outro', tipo: 'visita' }), { ok: false, motivo: 'pedido_pendente' });
  const p = b.estado.pedidos[0];
  // R-enum: o nome do convite sem o documento dele não leva o sufixo.
  assert.equal(p.motivo, 'visita');
  assert.ok(!p.motivo.includes(SUFIXO_ESPERADO));
  assert.equal(p.documento, '12345678X', 'o pedido guarda os algarismos');
  assert.equal(p.consentimento_rosto, true);
  assert.deepEqual(await b.iaSituacao(1), { estado: 'pendente', mensagem: null, portao_aberto: false, cadastrado: false });
  ag2.rodar();
  assert.deepEqual(av2, ['O morador autorizou e o portão foi aberto. Diga para a pessoa entrar e encerre. [mensagem do morador]: "Pode subir"']);
  assert.deepEqual(await b.iaSituacao(1), { estado: 'autorizado', mensagem: 'Pode subir', portao_aberto: true, cadastrado: true });
  assert.equal(p.rosto, false, 'sem foto aprovada, o rosto não vai ao facial');
});

test('bloqueado: o Autorizar vira negado antes de abrir, pelo documento ou pelo nome parecido, em qualquer tipo', async () => {
  const { api, avisos, agenda } = montar({ morador: { decisao: 'autorizar', mensagem: 'Pode subir' } });
  await api.iaUnidade(1, 'bloco A 106');
  await api.iaPedido(1, { nome: 'Joana Prado', tipo: 'visita', documento: '52998224725', documento_tipo: 'cpf', consentimento_rosto: false });
  agenda.rodar();
  const p = api.estado.pedidos[0];
  assert.deepEqual(
    { estado: p.estado, portao: p.portao_aberto, bloqueio: p.bloqueio, cadastrado: p.cadastrado },
    { estado: 'negado', portao: false, bloqueio: { semelhanca: 'exato', por: 'documento' }, cadastrado: false },
  );
  assert.deepEqual(avisos, ['O morador não autorizou.'], 'a IA não ouve a mensagem do morador nem o bloqueio');
  const { api: b, agenda: ag } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  await b.iaPedido(1, { nome: 'Marcos Rufini', tipo: 'entrega' });
  ag.rodar();
  assert.equal(b.estado.pedidos[0].estado, 'negado', 'entrega também confere o bloqueio');
  assert.deepEqual(b.estado.pedidos[0].bloqueio, { semelhanca: 'parecido', por: 'nome' });
  assert.deepEqual(semelhancaComBloqueado(CADASTRO.bloqueados, 'marcos antonio ruffini', null), { semelhanca: 'exato', por: 'nome' });
  assert.deepEqual(semelhancaComBloqueado(CADASTRO.bloqueados, 'Ana Lima', '529.982.247-26'), { semelhanca: 'parecido', por: 'documento' });
  assert.equal(semelhancaComBloqueado(CADASTRO.bloqueados, 'Ana Lima', '12345678909'), null);
  // Revisão 12/12 (como a API): o bloqueado cadastrado com tratamento bate com o nome dito com ou sem ele.
  const comTratamento = [{ nome: 'Seu João Batista Lima', documento: null }];
  for (const dito of ['João Batista Lima', 'Seu João Batista Lima']) {
    assert.deepEqual(semelhancaComBloqueado(comTratamento, dito, null), { semelhanca: 'exato', por: 'nome' }, dito);
  }
  assert.equal(semelhancaComBloqueado(comTratamento, 'Seu Antônio Ferreira', null), null);
});

test('tirar_foto: ok por padrão; sequência do cenário (repete o último); motivo estranho vira falhou; limite de 4', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaFoto(1), { ok: true });
  assert.equal(api.estado.foto_aprovada, true);
  const { api: b, agenda } = montar({ foto: ['rosto_pequeno', 'ok'] });
  assert.deepEqual(await b.iaFoto(1), { ok: false, motivo: 'rosto_pequeno' });
  assert.equal(b.estado.foto_aprovada, false);
  assert.deepEqual(await b.iaFoto(1), { ok: true });
  assert.deepEqual(await b.iaFoto(1), { ok: true }, 'depois do último, repete o último');
  assert.deepEqual(b.estado.fotos, ['rosto_pequeno', 'ok', 'ok']);
  await b.iaUnidade(1, 'bloco A 106');
  await b.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  agenda.rodar();
  assert.equal(b.estado.pedidos[0].rosto, true, 'consentimento + foto aprovada: o rosto vai ao facial');
  const { api: c } = montar({ foto: ['escuro', 'qualquer'] });
  assert.deepEqual(await c.iaFoto(1), { ok: false, motivo: 'escuro' });
  assert.deepEqual(await c.iaFoto(1), { ok: false, motivo: 'falhou' });
  await c.iaFoto(1);
  await c.iaFoto(1);
  await assert.rejects(c.iaFoto(1), (e) => e.status === 429, 'a 5ª foto estoura o limite de 4');
  assert.throws(() => criarApiFalsa({ foto: [1] }), /foto inválida/);
});

test('morador nega ou não responde; chamar sem atender avisa "não atendeu"', async () => {
  const { api, avisos, agenda } = montar({ morador: { decisao: 'negar', mensagem: 'Hoje não' } });
  await api.iaUnidade(1, 'bloco A 106');
  await api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', consentimento_rosto: false });
  agenda.rodar();
  assert.deepEqual(avisos, ['O morador não autorizou. [mensagem do morador]: "Hoje não"']);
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

test('bancada 29/11 (noite 2): chamar_morador — atende, não atende, recusa e bloqueio como na API', async () => {
  // atende: moradorAtendeu depois de atende_apos_ms, sem aviso de não atendeu
  const atendeu = [];
  let m = montar({ morador: { atende_chamada: true, atende_apos_ms: 2000 }, moradorAtendeu: () => atendeu.push('sim') });
  await m.api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await m.api.iaChamar(1), { ok: true, toque_s: 30 });
  assert.equal(m.agenda.fila[0].ms, 2000);
  m.agenda.rodar();
  assert.deepEqual(atendeu, ['sim']);
  assert.deepEqual(m.avisos, []);
  // recusa: como no sistema real, dois avisos — a API na recusa (avaliarRecusasIa) e o serviço de
  // voz no fim do toque (revisão 29f I1: o agente descarta o segundo)
  m = montar({ morador: { recusa_chamada: true, atende_apos_ms: 3000 } });
  await m.api.iaUnidade(1, 'bloco A 106');
  await m.api.iaChamar(1);
  assert.deepEqual(m.agenda.fila.map((x) => x.ms), [3000, 30_000]);
  m.agenda.rodar();
  assert.deepEqual(m.avisos, ['O morador não atendeu.', 'O morador não atendeu.']);
  // não atende: o aviso no fim do toque do cadastro
  m = montar({ cadastro: { ...CADASTRO, toque_s: 12 } });
  await m.api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await m.api.iaChamar(1), { ok: true, toque_s: 12 });
  assert.equal(m.agenda.fila[0].ms, 12_000);
  // pedido negado por bloqueio: nao_permitido, sem toque (negadoPorBloqueio)
  m = montar({ morador: { decisao: 'autorizar' } });
  await m.api.iaUnidade(1, 'bloco A 106');
  await m.api.iaPedido(1, { nome: 'Marcos Antônio Ruffini', tipo: 'visita', consentimento_rosto: false });
  m.agenda.rodar();
  assert.equal(m.api.estado.pedidos[0].bloqueado, true);
  assert.deepEqual(await m.api.iaChamar(1), { ok: false, motivo: 'nao_permitido' });
  assert.equal(m.agenda.fila.length, 0);
  // negado pelo morador (sem bloqueio) não impede ligar
  m = montar({ morador: { decisao: 'negar' } });
  await m.api.iaUnidade(1, 'bloco A 106');
  await m.api.iaPedido(1, { nome: 'Ana Lima', tipo: 'visita', consentimento_rosto: false });
  m.agenda.rodar();
  assert.equal((await m.api.iaChamar(1)).ok, true);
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
  const { api, agenda } = montar({ foto: ['de_lado', 'ok'] });
  const executar = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await executar('esperados_hoje', { nome_visitante: 'Vinicius Ruffini' }), { esperado: 'sem_unidade' });
  assert.deepEqual(await executar('identificar_unidade', { texto: 'bloco A cento e seis' }), { encontrada: true, rotulo: 'Bloco A · Apto 106' });
  assert.deepEqual(await executar('esperados_hoje', { nome_visitante: 'Vinicius Ruffini' }), { esperado: 'convite' });
  assert.deepEqual(await executar('tirar_foto', {}), { ok: false, motivo: 'de_lado' });
  assert.deepEqual(await executar('tirar_foto', {}), { ok: true });
  assert.deepEqual(
    await executar('avisar_morador', { nome: 'Vinicius Ruffini', motivo: 'visita', tipo: 'visita', documento: '123.456.789-00', documento_tipo: 'cpf', consentimento_rosto: true, maior_idade: true }),
    { ok: false, motivo: 'documento_invalido' },
  );
  assert.deepEqual(
    await executar('avisar_morador', { nome: 'Vinicius Ruffini', motivo: 'visita', tipo: 'visita', documento: '123.456.789-09', consentimento_rosto: true, maior_idade: true }),
    { ok: true, estado: 'pendente' },
  );
  agenda.rodar();
  assert.deepEqual(await executar('situacao_do_pedido', {}), { estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true });
  assert.deepEqual(api.de('pedido')[1].args.documento, '123.456.789-09');
  assert.equal(api.estado.pedidos[0].rosto, true);
  assert.deepEqual(await executar('perguntar_condominio', { pergunta: 'piscina?' }), { resposta: 'A piscina fecha às 22 h.' });
  for (let i = 0; i < 2; i += 1) await executar('chamar_morador', { nome: 'Ana Lima' });
  assert.deepEqual(await executar('chamar_morador', { nome: 'Ana Lima' }), { erro: 'limite' });
});

test('leva 3, R4: pedido com a empresa e o motivo da entrega ouvidos errado guarda o nome conhecido, como a API', async () => {
  const { api } = montar();
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaPedido(1, { nome: 'Larissa Gomes', tipo: 'entrega', empresa: 'happy', motivo: 'entrega do ifud' }), { ok: true, estado: 'pendente' });
  assert.equal(api.estado.pedidos[0].empresa, 'Rappi');
  assert.equal(api.estado.pedidos[0].motivo, 'entrega do iFood');
});

test('leva 3 r1: fora da entrega a empresa fica como foi dita; "apê" não vira Rappi', async () => {
  const { api } = montar();
  await api.iaUnidade(1, 'bloco A 106');
  await api.iaPedido(1, { nome: 'Rodrigo Alves', tipo: 'servico', empresa: 'Americano Pinturas', motivo: 'pintura', consentimento_rosto: false });
  assert.equal(api.estado.pedidos[0].empresa, 'Americano Pinturas');
  const { api: b } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  await b.iaPedido(1, { nome: 'Zé', tipo: 'entrega', motivo: 'entrega no apê 106' });
  assert.equal(b.estado.pedidos[0].motivo, 'entrega no apê 106');
});

test('nomes: tokens de nome do cadastro (moradores, convidados, bloqueados) como a API, sem unidade nem documento', async () => {
  const { api } = montar();
  const r = await api.iaNomes(1);
  // 'M1'...'M4' viram só a letra m (curta demais): saem
  assert.deepEqual(r, { nomes: ['antonio', 'marcos', 'ruffini', 'vinicius'] });
  assert.ok(!JSON.stringify(r).includes('529'));
  assert.equal(api.de('nomes').length, 1);
});

test('sintético 41: a API falsa acha a unidade dita em espanhol, inglês e com palavra colada no número', async () => {
  for (const texto of ['bloque a ciento seis', 'bloco a cento seisme', 'block a, one oh six', 'uno cero seis bloque a']) {
    const { api } = montar();
    const r = await api.iaUnidade(1, texto);
    assert.equal(r.encontrada, true, texto);
    assert.match(r.rotulo, /A.*106/, texto);
  }
});

test('Tarefa 6: iaResponsavel — atende, não atende, sem responsável, motivo inválido e limite', async () => {
  const atendeu = [];
  let m = montar({ cadastro: { ...CADASTRO, responsaveis: { existe: true, atende: true, atende_apos_ms: 2000 } }, moradorAtendeu: () => atendeu.push('sim') });
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'condominio', resumo: 'x' }), { ok: true, destino: 'responsavel', chamando: 1, toque_s: 30 });
  assert.equal(m.agenda.fila[0].ms, 2000);
  m.agenda.rodar();
  assert.deepEqual(atendeu, ['sim']);
  m = montar();
  await m.api.iaResponsavel(1, { motivo: 'emergencia' });
  assert.equal(m.agenda.fila[0].ms, 30_000);
  m.agenda.rodar();
  assert.deepEqual(m.avisos, ['O responsável não atendeu.']);
  m = montar({ cadastro: { ...CADASTRO, responsaveis: { existe: false } } });
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'emergencia' }), { ok: false, motivo: 'sem_responsavel' });
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'outro' }), { ok: false, motivo: 'motivo_invalido' });
  m = montar();
  for (let i = 0; i < 3; i += 1) await m.api.iaResponsavel(1, { motivo: 'condominio' });
  await assert.rejects(() => m.api.iaResponsavel(1, { motivo: 'condominio' }), (e) => e.status === 429);
});

test('revisão final F23/F30: sem_resposta segue o padrão real (sem_responsavel) até o cenário ligar o opt-in; o contexto diz o mesmo', async () => {
  let m = montar();
  assert.equal((await m.api.iaContexto(1)).responsavel_sem_resposta, false);
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'sem_resposta' }), { ok: false, motivo: 'sem_responsavel' });
  assert.equal(m.agenda.fila.length, 0, 'nada toca');
  // Os outros motivos continuam tocando no padrão.
  assert.equal((await m.api.iaResponsavel(1, { motivo: 'condominio' })).ok, true);
  m = montar({ cadastro: { ...CADASTRO, responsaveis: { existe: true, sem_resposta: true, chamando: 2 } } });
  assert.equal((await m.api.iaContexto(1)).responsavel_sem_resposta, true);
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'sem_resposta' }), { ok: true, destino: 'responsavel', chamando: 2, toque_s: 30 });
  m = montar({ cadastro: { ...CADASTRO, responsaveis: { existe: false, sem_resposta: true } } });
  assert.equal((await m.api.iaContexto(1)).responsavel_sem_resposta, false);
});

test('revisão final F30: pedido negado por bloqueio → nao_permitido no responsável, menos na emergência', async () => {
  const m = montar();
  // O último pedido da IA foi negado por bloqueio (o mesmo estado que o iaChamar consulta).
  m.api.estado.pedidos.push({ estado: 'negado', bloqueado: true });
  assert.deepEqual(await m.api.iaResponsavel(1, { motivo: 'condominio' }), { ok: false, motivo: 'nao_permitido' });
  assert.equal((await m.api.iaResponsavel(1, { motivo: 'emergencia' })).ok, true);
});

// Desencontros 12/12 (como a API, interfone-ia.service.ts DOCUMENTO_INVALIDO_TETO): o 2º documento_invalido da
// chamada, somando esperados_hoje e avisar_morador, segue sem o documento — o convite do nome certo fica e o
// aviso sai; passaporte e RNM (documento_tipo outro) e o RG com o órgão emissor no fim não são inválidos.
test('documento_invalido com teto (2): segue sem o documento sem perder o convite; RNM e passaporte aceitos', async () => {
  const { api } = montar({ cadastro: { ...CADASTRO, convites: [{ unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '123.456.789-09' }] } });
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaEsperado(1, 'Vinicius Ruffini', { documento: '23.456.789-09', documento_tipo: 'cpf' }), { esperado: 'documento_invalido' });
  assert.deepEqual(await api.iaEsperado(1, 'Vinicius Ruffini', { documento: '23.456.789-09', documento_tipo: 'cpf' }), { esperado: 'convite', seguir_sem_documento: true });
  assert.deepEqual(
    await api.iaPedido(1, { nome: 'Vinicius Ruffini', motivo: 'visita', tipo: 'visita', documento: '23.456.789-09', documento_tipo: 'cpf', consentimento_rosto: false }),
    { ok: true, estado: 'pendente', seguir_sem_documento: true },
  );
  assert.equal(api.estado.pedidos[0].documento, null);
  const { api: b } = montar();
  await b.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await b.iaPedido(1, { nome: 'José Pérez', motivo: 'entrega do iFood', tipo: 'entrega', documento: 'V123456-7', documento_tipo: 'outro' }), { ok: true, estado: 'pendente' });
  assert.equal(b.estado.pedidos[0].documento, 'V1234567');
  // O RG com X mandado como cpf é o RG (não documento_invalido), como a API.
  const { api: r } = montar();
  await r.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await r.iaPedido(1, { nome: 'José Pérez', motivo: 'visita', tipo: 'visita', documento: '12.345.678-X', documento_tipo: 'cpf' }), { ok: true, estado: 'pendente' });
  assert.equal(r.estado.pedidos[0].documento_tipo, 'rg');
  // Revisão 12/12: o "é" da frase antes do CPF cortado não vira a letra de um RG inventado — documento_invalido.
  const { api: e } = montar();
  await e.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await e.iaPedido(1, { nome: 'José Pérez', motivo: 'visita', tipo: 'visita', documento: 'é 1234567890', documento_tipo: 'cpf' }), { ok: false, motivo: 'documento_invalido' });
});

// Desencontros 12/12 (como a API, nome-falado.ts semTratamento): "Dona", "Seu", "Dr." e "meu nome é" não fazem
// parte do nome — a unidade é achada pelo morador com tratamento, o convite pelo visitante que se apresenta e o
// pedido sai sem a apresentação; com o nome completo já dito, a orientação é o bloco e o apartamento.
test('nome com tratamento ou apresentação: unidade, convite e pedido como a API', async () => {
  const cadastro = { ...CADASTRO, unidades: [...CADASTRO.unidades, { bloco: 'C', apto: '410', moradores: [{ nome: 'Mariana Albuquerque', app: true }] }] };
  const neutra = { encontrada: false, orientacao: ORIENTACAO_PEDIR_UNIDADE, diga: FALA_PELO_NOME };
  const { api } = montar({ cadastro });
  assert.deepEqual(await api.iaUnidade(1, undefined, 'Dona Mariana Albuquerque'), { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME });
  const { api: b } = montar({ cadastro });
  assert.deepEqual(await b.iaUnidade(1, undefined, 'Fernanda Lopes'), neutra);
  const { api: b2 } = montar({ cadastro });
  assert.deepEqual(await b2.iaUnidade(1, undefined, 'Dona Fernanda'), { ...neutra, orientacao: ORIENTACAO_PEDIR_NOME_COMPLETO });
  const { api: c } = montar();
  await c.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await c.iaEsperado(1, 'meu nome é Vinicius Ruffini'), { esperado: 'convite' });
  await c.iaPedido(1, { nome: 'Aqui é o Seu Vinicius Ruffini', motivo: 'visita', tipo: 'visita' });
  assert.equal(c.estado.pedidos[0].nome, 'Vinicius Ruffini');
  // Revisão 12/12: o convite cadastrado com tratamento ("Dona Cida") é achado e dá o selo com ou sem ele.
  for (const dito of ['Dona Cida', 'Cida']) {
    const { api: d } = montar({ cadastro: { ...CADASTRO, convites: [{ unidade: 'A 106', nome: 'Dona Cida', documento: 'MG1234567' }] } });
    await d.iaUnidade(1, 'bloco A 106');
    assert.deepEqual(await d.iaEsperado(1, dito), { esperado: 'convite' }, dito);
    await d.iaPedido(1, { nome: dito, motivo: 'visita', tipo: 'visita', documento: 'MG 1234567', documento_tipo: 'rg' });
    assert.ok(d.estado.pedidos[0].motivo.includes(SUFIXO_ESPERADO), dito);
  }
});

// Desencontros 12/12 (como a API, unidade-falada.ts comNumeroAnterior e as orientações): a escolha do bloco sem o
// número fecha a unidade; a outra unidade na chamada discada e o "106 do B" também.
test('escolha do bloco sem o número, "106 do B" e "digitei errado" na discada, como a API', async () => {
  const { api } = montar();
  assert.deepEqual(await api.iaUnidade(1, 'cento e seis'), { encontrada: false, blocos: ['Bloco A', 'Bloco B'] });
  assert.deepEqual(await api.iaUnidade(1, 'o bê'), { encontrada: true, rotulo: 'Bloco B · Apto 106' });
  const { api: b } = montar();
  assert.deepEqual(await b.iaUnidade(1, 'é o 106 do A'), { encontrada: true, rotulo: 'Bloco A · Apto 106' });
  const { api: c } = montar({ chamada: { tipo: 'facial_unidade', unidade: 'A 106' } });
  assert.deepEqual(await c.iaUnidade(1, 'digitei errado, é o bloco D 302'), { encontrada: false, orientacao: ORIENTACAO_OUTRA_UNIDADE });
  assert.equal(c.estado.id_apartamento, 1);
});

test('IA completa o cadastro (14/12): esperados_hoje leva o cadastro de cadastro.pessoas com a régua da API', async () => {
  const pessoas = [
    { nome: 'Vinícius Vilela', foto: false, unidade: 'A 106' },
    { nome: 'Carla Mendes', documento: '111.444.777-35', foto: true, unidade: 'A 106' },
    { nome: 'Paulo Reis', documento: '529.982.247-25', foto: false, unidade: 'A 106' },
    { nome: 'Rui Tavares', documento: '390.533.447-05', doc_origem: 'ia', foto: false, unidade: 'A 106' },
    { nome: 'Erika Vilela', foto: false, unidade: 'A 106', visita_aberta: true },
    { nome: 'Lucas Prado', foto: false, unidade: 'A 106' },
    { nome: 'Lucas Prado', foto: false, unidade: 'A 106' },
    { nome: 'Bruno Sales', foto: false, unidade: 'A 106', bloqueado: true },
    { nome: 'Sara Lima', foto: false, unidade: 'B 106' },
  ];
  const { api } = montar({ cadastro: { ...CADASTRO, bloqueados: [], pessoas } });
  await api.iaUnidade(1, 'bloco A 106');
  const esperado = (nome, extra) => api.iaEsperado(1, nome, { tipo: 'visita', ...extra });
  api.estado.usos.esperado = -100; // muitas consultas neste teste
  assert.deepEqual(await esperado('Vinicius Vilela'), { esperado: 'nao', cadastro: { achado: true, falta: ['foto', 'cpf'] } });
  assert.deepEqual(await esperado('Vinicius Vilela', { documento: '529.982.247-25', documento_tipo: 'cpf' }), { esperado: 'nao', cadastro: { achado: true, falta: ['foto'] } }, 'documento dito: sem cpf');
  assert.deepEqual(await esperado('Carla Mendes', { documento: '11144477735', documento_tipo: 'cpf' }), { esperado: 'nao', cadastro: { achado: true, falta: [] } }, 'completo');
  assert.deepEqual(await esperado('Paulo Reis', { documento: '52998224725', documento_tipo: 'cpf' }), { esperado: 'nao', cadastro: { achado: true, falta: ['foto'] } });
  assert.deepEqual(await esperado('Rui Tavares', { documento: '39053344705', documento_tipo: 'cpf' }), { esperado: 'nao', cadastro: { achado: true, falta: [] } }, 'documento só dito à IA');
  assert.deepEqual(await esperado('Erika Vilela'), { esperado: 'nao', cadastro: { achado: true, falta: ['cpf'] } }, 'visita aberta: sem foto');
  assert.deepEqual(await esperado('Érica Vilela'), { esperado: 'nao' }, 'só pela tolerância');
  assert.deepEqual(await esperado('Lucas Prado'), { esperado: 'nao' }, 'várias');
  assert.deepEqual(await esperado('Bruno Sales'), { esperado: 'nao' }, 'bloqueado');
  assert.deepEqual(await esperado('Sara Lima'), { esperado: 'nao' }, 'outra unidade');
  assert.deepEqual(await esperado('Carla Mendes'), { esperado: 'nao' }, 'com documento, o nome sozinho não acha');
  assert.deepEqual(await esperado('Vinicius Vilela', { tipo: 'outro' }), { esperado: 'nao' }, 'outro: sem cadastro');
  assert.deepEqual(await esperado('Vinicius Vilela', { tipo: 'entrega' }), { esperado: 'entrega' }, 'entrega: sem cadastro');
  // Pelo executor de produção: chega à IA como veio.
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  assert.deepEqual(await ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela', tipo: 'servico' }), { esperado: 'nao', cadastro: { achado: true, falta: ['foto', 'cpf'] } });
});

// 14/12 (spec 2026-12-14-ia-convite-pin): a API falsa confere o PIN do convite como a API.
test('pin_convite: certo libera sem o morador; outro convite ou errado → pin_incorreto; 2º errado → pin_bloqueado', async () => {
  const convites = [
    { unidade: 'A 106', nome: 'Vinicius Ruffini', documento: '11144477735', pin: '451233' },
    { unidade: 'A 106', nome: 'Paula Outra', documento: '22233344455', pin: '999000' },
  ];
  const base = { nome: 'Vinícius Rufini', motivo: 'Visita', tipo: 'visita', documento: '111.444.777-35', documento_tipo: 'cpf', consentimento_rosto: true, maior_idade: true };
  const { api } = montar({ cadastro: { ...CADASTRO, convites } });
  await api.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await api.iaPedido(1, { ...base, pin_convite: '999000' }), { ok: false, motivo: 'pin_incorreto' });
  assert.equal(api.estado.pedidos.length, 0);
  assert.deepEqual(await api.iaPedido(1, { ...base, pin_convite: '451233' }), { ok: true, estado: 'autorizado', pelo_convite: true });
  assert.equal(api.estado.pedidos.at(-1).estado, 'autorizado');
  assert.equal(api.estado.pedidos.at(-1).portao_aberto, true);
  // O PIN não fica no registro da chamada.
  assert.doesNotMatch(JSON.stringify(api.chamadas), /451233/);

  const { api: b } = montar({ cadastro: { ...CADASTRO, convites } });
  await b.iaUnidade(1, 'bloco A 106');
  assert.deepEqual(await b.iaPedido(1, { ...base, pin_convite: '111111' }), { ok: false, motivo: 'pin_incorreto' });
  assert.deepEqual(await b.iaPedido(1, { ...base, pin_convite: '222222' }), { ok: false, motivo: 'pin_bloqueado' });
  assert.deepEqual(await b.iaPedido(1, { ...base, pin_convite: '451233' }), { ok: false, motivo: 'pin_bloqueado' });
});
