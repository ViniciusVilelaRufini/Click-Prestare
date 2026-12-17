import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarApi } from '../src/api.js';

// fetch falso: grava cada pedido (sem rede) e responde o JSON roteirizado.
function fetchFalso(resposta = { ok: true }) {
  const pedidos = [];
  const f = async (url, op) => {
    pedidos.push({ url, op, corpo: op.body ? JSON.parse(op.body) : undefined });
    return { ok: true, status: 200, json: async () => resposta };
  };
  f.pedidos = pedidos;
  return f;
}

const montar = (resposta) => {
  const fetch = fetchFalso(resposta);
  const prazos = [];
  const real = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => { prazos.push(ms); return real.call(AbortSignal, ms); };
  const api = criarApi({ apiBase: 'https://api.teste/api/', vozToken: 'tok', fetch });
  return { api, fetch, prazos, restaurar: () => { AbortSignal.timeout = real; } };
};

test('rotas ia/* com x-voz-token, método, caminho e corpo do contrato', async () => {
  const { api, fetch, prazos, restaurar } = montar();
  try {
    await api.iaContexto(7);
    await api.iaUnidade(7, 'bloco A 106');
    await api.iaEsperado(7, 'Carlos');
    await api.iaEsperado(7, 'Carlos', { documento: '453.466.488-52', documento_tipo: 'cpf' });
    await api.iaEsperado(7, 'Zé', { tipo: 'entrega' });
    await api.iaPedido(7, { nome: 'Carlos', motivo: 'visita', tipo: 'visita' });
    await api.iaPedido(7, { nome: 'Carlos Souza', motivo: 'obra', tipo: 'servico', documento: 'MG 12.345.678', empresa: 'Reformas JK', consentimento_rosto: true, maior_idade: true });
    await api.iaPedido(7, { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
    await api.iaPedido(7, { nome: 'Ana', motivo: 'visita', tipo: 'visita', documento: '5346648852', documento_tipo: 'cpf', consentimento_rosto: false });
    await api.iaSituacao(7);
    await api.iaChamar(7);
    await api.iaChamar(7, { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' });
    await api.iaResponsavel(7, { motivo: 'condominio', resumo: 'técnico' });
    await api.iaResponsavel(7, { motivo: 'condominio', resumo: 'técnico', nome: 'Ana Lima', documento_tipo: 'rg' });
    await api.iaPergunta(7, 'Pode piscina à noite?');
    await api.iaAlerta(7, { motivo: 'fogo', urgente: true });
    await api.iaFim(7, { resumo: 'r', classificacao: 'normal' });
  } finally {
    restaurar();
  }
  const base = 'https://api.teste/api/interno/interfone/chamadas/7/ia';
  assert.deepEqual(fetch.pedidos.map((p) => [p.op.method, p.url, p.corpo]), [
    ['GET', `${base}/contexto`, undefined],
    ['POST', `${base}/unidade`, { texto: 'bloco A 106' }],
    ['POST', `${base}/esperado`, { nome: 'Carlos' }],
    ['POST', `${base}/esperado`, { nome: 'Carlos', documento: '453.466.488-52', documento_tipo: 'cpf' }],
    ['POST', `${base}/esperado`, { nome: 'Zé', tipo: 'entrega' }],
    ['POST', `${base}/pedido`, { nome: 'Carlos', motivo: 'visita', tipo: 'visita' }],
    ['POST', `${base}/pedido`, { nome: 'Carlos Souza', motivo: 'obra', tipo: 'servico', documento: 'MG 12.345.678', empresa: 'Reformas JK', consentimento_rosto: true, maior_idade: true }],
    ['POST', `${base}/pedido`, { nome: 'Ana', motivo: 'visita', tipo: 'visita', consentimento_rosto: false }],
    ['POST', `${base}/pedido`, { nome: 'Ana', motivo: 'visita', tipo: 'visita', documento: '5346648852', documento_tipo: 'cpf', consentimento_rosto: false }],
    ['GET', `${base}/pedido`, undefined],
    ['POST', `${base}/chamar`, {}],
    // C01 (revisão 12/12): o nome confirmado e o documento (o tipo só com ele) para a conferência de bloqueio.
    ['POST', `${base}/chamar`, { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' }],
    ['POST', `${base}/responsavel`, { motivo: 'condominio', resumo: 'técnico' }],
    ['POST', `${base}/responsavel`, { motivo: 'condominio', resumo: 'técnico', nome: 'Ana Lima' }],
    ['POST', `${base}/pergunta`, { pergunta: 'Pode piscina à noite?' }],
    ['POST', `${base}/alerta`, { motivo: 'fogo', urgente: true }],
    ['POST', `${base}/fim`, { resumo: 'r', classificacao: 'normal' }],
  ]);
  for (const p of fetch.pedidos) assert.equal(p.op.headers['x-voz-token'], 'tok');
  // prazo de 5 s em todas, 8 s na pergunta (RAG) e no aviso ao morador (ciclos 14/12, item 11)
  assert.deepEqual(prazos, [5000, 5000, 5000, 5000, 5000, 8000, 8000, 8000, 8000, 5000, 5000, 5000, 5000, 5000, 8000, 5000, 5000]);
});

// Ciclos 14/12 (item 11): o aviso cria o pedido e notifica o morador (push + card ao vivo); 5 s caía em
// "indisponivel" com o aviso já entregue. O prazo do aviso é exportado para o motor manter o teto acima.
test('iaPedido usa PRAZO_AVISO_MS (8 s)', async () => {
  const { PRAZO_AVISO_MS } = await import('../src/api.js');
  assert.equal(PRAZO_AVISO_MS, 8000);
  const { api, prazos, restaurar } = montar({ ok: true, estado: 'pendente' });
  try {
    await api.iaPedido(7, { nome: 'Carlos', motivo: 'visita', tipo: 'visita' });
  } finally {
    restaurar();
  }
  assert.deepEqual(prazos, [PRAZO_AVISO_MS]);
});

test('ia/unidade com o nome do morador (bancada 29/11): manda nome_morador e, sem texto, só ele', async () => {
  const { api, fetch, restaurar } = montar();
  try {
    await api.iaUnidade(7, undefined, 'Joaquim Pereira');
    await api.iaUnidade(7, 'bloco A', 'Joaquim Pereira');
    await api.iaUnidade(7, 'bloco A 106');
  } finally {
    restaurar();
  }
  const base = 'https://api.teste/api/interno/interfone/chamadas/7/ia';
  assert.deepEqual(fetch.pedidos.map((p) => [p.op.method, p.url, p.corpo]), [
    ['POST', `${base}/unidade`, { nome_morador: 'Joaquim Pereira' }],
    ['POST', `${base}/unidade`, { texto: 'bloco A', nome_morador: 'Joaquim Pereira' }],
    ['POST', `${base}/unidade`, { texto: 'bloco A 106' }],
  ]);
});

test('id da chamada inválido rejeita sem ir à rede (sem injeção de rota)', async () => {
  const { api, fetch, restaurar } = montar();
  try {
    await assert.rejects(api.iaContexto('7/../../contas'), /id de chamada inválido/);
    await assert.rejects(api.iaFim(0, {}), /id de chamada inválido/);
  } finally {
    restaurar();
  }
  assert.equal(fetch.pedidos.length, 0);
});

test('iaFoto: POST ia/foto sem corpo útil e com prazo maior (snapshot pelo agente + Rekognition)', async () => {
  const { api, fetch, prazos, restaurar } = montar({ ok: true });
  try {
    assert.deepEqual(await api.iaFoto(7), { ok: true });
  } finally {
    restaurar();
  }
  assert.deepEqual(fetch.pedidos.map((p) => [p.op.method, p.url, p.corpo]), [
    ['POST', 'https://api.teste/api/interno/interfone/chamadas/7/ia/foto', {}],
  ]);
  assert.deepEqual(prazos, [12000]);
});

test('rotas da escuta: inicio, trecho e fim com x-voz-token; id inválido rejeita sem rede', async () => {
  const { api, fetch, restaurar } = montar();
  try {
    await api.escutaInicio(77);
    await api.escutaTrecho(77, 'x');
    await api.escutaTrecho(77, 'y', { id: 3, ts: 1_700_000_000_123 });
    await api.escutaFim(77, 'tempo');
    await assert.rejects(api.escutaInicio('abc'), /id de chamada inválido/);
    await assert.rejects(api.escutaTrecho(0, 'x'), /id de chamada inválido/);
    await assert.rejects(api.escutaFim(-3, 'erro'), /id de chamada inválido/);
  } finally {
    restaurar();
  }
  const base = 'https://api.teste/api/interno/interfone/chamadas/77/escuta';
  assert.deepEqual(fetch.pedidos.map((p) => [p.op.method, p.url, p.corpo]), [
    ['POST', `${base}/inicio`, {}],
    ['POST', `${base}/trecho`, { texto: 'x' }],
    ['POST', `${base}/trecho`, { texto: 'y', id: 3, ts: 1_700_000_000_123 }],
    ['POST', `${base}/fim`, { motivo: 'tempo' }],
  ]);
  for (const p of fetch.pedidos) assert.equal(p.op.headers['x-voz-token'], 'tok');
});

test('iaNomes: GET ia/nomes com x-voz-token (tokens de nome do condomínio para o detector de língua)', async () => {
  const { api, fetch, restaurar } = montar({ nomes: ['dias', 'rossi'] });
  try {
    assert.deepEqual(await api.iaNomes(7), { nomes: ['dias', 'rossi'] });
    await assert.rejects(api.iaNomes('7/../x'), /id de chamada inválido/);
  } finally {
    restaurar();
  }
  assert.deepEqual(fetch.pedidos.map((p) => [p.op.method, p.url, p.corpo, p.op.headers['x-voz-token']]), [
    ['GET', 'https://api.teste/api/interno/interfone/chamadas/7/ia/nomes', undefined, 'tok'],
  ]);
});

// Contrato executor → api real (12/12): os testes do executor usam uma API falsa que recebe o objeto,
// e a lista fixa do api.js cortava em silêncio a prova do consentimento (C06) antes do HTTP. Aqui o
// executor de verdade fala com o criarApi de verdade e o fetch falso confere o corpo que sai.
test('contrato executor → api real: nenhum campo que o executor manda some do corpo HTTP', async () => {
  const { criarExecutor } = await import('../src/ia/ferramentas.js');
  const { api, fetch, restaurar } = montar({ ok: true, toque_s: 30, encontrada: true, rotulo: 'A 106', esperado: 'nao' });
  // O que o executor entregou a cada método do api.js (o objeto de corpo, quando há).
  const entregue = [];
  const espiada = Object.fromEntries(Object.entries(api).map(([k, fn]) => [k, (...args) => {
    entregue.push([k, args]);
    return fn(...args);
  }]));
  const log = { info() {}, warn() {}, error() {} };
  const executar = criarExecutor({ api: espiada, idChamada: 7, log });
  // 12/12 (desencontros j): a idade em anos ("tenho 35") vai junto; o executor a cortava da prova.
  const prova = { versao: 'voz-2026-12-12', rosto: 'IA: Autoriza o rosto? | Visitante: sim, pode', idade: 'IA: Tem 18 anos? | Visitante: tenho 35', idade_anos: 35 };
  try {
    await executar('identificar_unidade', { texto: 'bloco A', nome_morador: 'Joaquim Pereira' });
    await executar('esperados_hoje', { nome_visitante: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg', tipo: 'visita' });
    await executar('avisar_morador', {
      nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '453.466.488-52', documento_tipo: 'cpf',
      empresa: 'Reformas JK', consentimento_rosto: true, maior_idade: true, prova_consentimento: prova,
    });
    // Revisão 14/12 (crítico 1): o PIN do convite também chega à API.
    await executar('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false, pin_convite: '451 233' });
    await executar('chamar_morador', { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' });
    await executar('chamar_responsavel', { motivo: 'sem_resposta', resumo: 'morador não atendeu', nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' });
    await executar('perguntar_condominio', { pergunta: 'Pode piscina à noite?' });
    await executar('alertar_sindico', { motivo: 'fogo', urgente: true });
  } finally {
    restaurar();
  }
  const base = 'https://api.teste/api/interno/interfone/chamadas/7/ia';
  const corpo = (rota) => fetch.pedidos.find((p) => p.url === `${base}/${rota}`)?.corpo;
  assert.deepEqual(corpo('pedido'), {
    nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '453.466.488-52', documento_tipo: 'cpf',
    empresa: 'Reformas JK', consentimento_rosto: true, maior_idade: true, prova_consentimento: prova,
  });
  assert.equal(corpo('pedido').prova_consentimento.idade_anos, 35);
  const comPin = fetch.pedidos.filter((p) => p.url === `${base}/pedido`)[1]?.corpo;
  assert.equal(comPin?.pin_convite, '451233');
  assert.deepEqual(corpo('esperado'), { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg', tipo: 'visita' });
  assert.deepEqual(corpo('chamar'), { nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' });
  assert.deepEqual(corpo('responsavel'), { motivo: 'sem_resposta', resumo: 'morador não atendeu', nome: 'Ana Lima', documento: 'MG 1234567', documento_tipo: 'rg' });
  assert.deepEqual(corpo('unidade'), { texto: 'bloco A', nome_morador: 'Joaquim Pereira' });
  // Regra geral: todo campo do objeto que o executor entregou chega ao corpo, com o mesmo valor.
  assert.equal(entregue.length, fetch.pedidos.length);
  entregue.forEach(([metodo, args], i) => {
    const objeto = [...args].reverse().find((v) => v && typeof v === 'object');
    if (!objeto) return;
    for (const [campo, valor] of Object.entries(objeto)) {
      assert.deepEqual(fetch.pedidos[i].corpo?.[campo], valor, `${metodo}: o campo ${campo} sumiu no caminho até a API`);
    }
  });
});
