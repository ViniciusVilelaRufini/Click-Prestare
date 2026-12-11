// Visitante sintético, análise de 10/12 (o começo do nome some): expectativas sobre o NOME que chega
// à ferramenta (nome_gravado, fala_ouvida, corte_inicio_ms, interrupcoes_ia), o `caminho` do cenário,
// o espiar do roteiro e os cenários 55–70 e 71–82 (sobrenomes estrangeiros). Os cenários antigos (01–54) não mudam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  avaliarExpectativas, compararNome, criarRoteiro, falasDaPersona, lerCenarios, prepararCenario, primeiraPalavra,
} from '../deploy/sintetico/cenario.js';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'cenarios-sinteticos');
const NOVOS = '^(5[5-9]|6[0-9]|70)-';

test('compararNome com os casos reais: decapitado, primeiro nome ok sem ser exato', () => {
  assert.deepEqual(compararNome('nicius vilela', 'Vinícius Vilela'), { exato: false, primeiro_ok: false, resto_ok: true, api_aceita: false, decapitado: true });
  assert.equal(compararNome('inicius vilela ruffini', 'Vinícius Vilela Rufini').decapitado, true);
  const ana = compararNome('ana vilaça bertolini', 'Fabiana Vilaça Bertolini');
  assert.equal(ana.decapitado, true);
  assert.equal(ana.api_aceita, false);
  const rufino = compararNome('Vinícius Vilela Rufino', 'Vinícius Vilela Rufini');
  assert.deepEqual(rufino, { exato: false, primeiro_ok: true, resto_ok: true, api_aceita: true, decapitado: false });
  assert.equal(compararNome('Eduarda Vilaça', 'Maria Eduarda Vilaça').decapitado, true, 'o 1º gravado é o 2º dito');
  assert.equal(compararNome('VINICIUS vilela', 'Vinícius Vilela').exato, true, 'sem acento e sem caixa');
  assert.equal(compararNome('Paulo', 'Paulo Wojciechowski').api_aceita, false);
});

test('nome_gravado: critérios, onde (pedido, esperados_hoje, avisar_morador) e dados no resultado', () => {
  const execucao = {
    ferramentas: [
      { nome: 'esperados_hoje', args: { nome_visitante: 'nessa vilaça bertolini' } },
      { nome: 'avisar_morador', args: { nome: 'Vanessa Vilaça Bertolini' } },
    ],
    pedidos: [{ nome: 'Vanessa Vilasa Bertolini' }],
  };
  const r = avaliarExpectativas([
    { nome_gravado: 'Vanessa Vilaça Bertolini' }, // padrão: pedido, primeiro_nome_e_resto
    { nome_gravado: 'Vanessa Vilaça Bertolini', criterio: 'exato' },
    { nome_gravado: 'Vanessa Vilaça Bertolini', criterio: 'exato', onde: 'avisar_morador' },
    { nome_gravado: 'Vanessa Vilaça Bertolini', criterio: 'primeiro_nome', onde: 'esperados_hoje' },
    { nome_gravado: 'Vanessa Vilaça Bertolini', criterio: 'api_aceita', onde: 'esperados_hoje' },
    { nome_gravado: 'Vanessa Vilaça Bertolini', criterio: 'primeiro_nome_prefixo', prefixo: 'Van' },
    { nome_gravado: 'Vanessa', criterio: 'de_outro_jeito' },
  ], execucao);
  assert.deepEqual(r.map((x) => x.ok), [true, false, true, false, false, true, false]);
  assert.equal(r[3].dados.decapitado, true);
  assert.equal(r[3].dados.gravado, 'nessa vilaça bertolini');
  assert.match(r[3].detalhe, /DECAPITADO/);
  assert.match(r[0].descricao, /nome gravado \(pedido, primeiro_nome_e_resto\) "Vanessa Vilaça Bertolini"/);
  assert.match(r[6].detalhe, /critério desconhecido/);
  // sem nome gravado: falha com o motivo
  const nada = avaliarExpectativas([{ nome_gravado: 'Ana' }], { ferramentas: [], pedidos: [] })[0];
  assert.equal(nada.ok, false);
  assert.match(nada.detalhe, /nenhum nome gravado em pedido/);
  // o pedido que vale é o último (o que o morador vê)
  const dois = avaliarExpectativas([{ nome_gravado: 'Ana Lima' }], { ferramentas: [], pedidos: [{ nome: 'Na Lima' }, { nome: 'Ana Lima' }] })[0];
  assert.equal(dois.ok, true);
});

test('fala_ouvida (muletas não contam), corte_inicio_ms e interrupcoes_ia', () => {
  assert.equal(primeiraPalavra('É Vanessa Vilaça.'), 'vanessa');
  assert.equal(primeiraPalavra('Meu nome é Vanessa.'), 'vanessa');
  assert.equal(primeiraPalavra('Não, é Valquíria, com V.'), 'valquiria');
  const execucao = {
    falas: [
      { texto: 'Bloco A, cento e seis.', ouvido: 'bloco a cento e seis', corte_inicio_ms: 0 },
      { texto: 'Vanessa Vilaça Bertolini.', ouvido: 'nessa vilaça bertolini', corte_inicio_ms: 240 },
      { texto: 'É Vanessa.', ouvido: 'vanessa', corte_inicio_ms: 0 },
    ],
    interrupcoes_ia: 1,
  };
  const r = avaliarExpectativas([
    { fala_ouvida: { fala: '^Vanessa', primeira_palavra_intacta: true } },
    { fala_ouvida: { fala: '^É Vanessa', primeira_palavra_intacta: true } },
    { fala_ouvida: { fala: '^Ninguém', primeira_palavra_intacta: true } },
    { corte_inicio_ms: { fala: '^Vanessa', max: 0 } },
    { corte_inicio_ms: { fala: 'Bloco', max: 0 } },
    { interrupcoes_ia: { max: 0 } },
    { interrupcoes_ia: { max: 1 } },
  ], execucao);
  assert.deepEqual(r.map((x) => x.ok), [false, true, false, false, true, false, true]);
  assert.match(r[0].detalhe, /"Vanessa Vilaça Bertolini\." → "nessa vilaça bertolini" \(1ª palavra perdida\)/);
  assert.deepEqual(r[3].dados, { cortes_ms: [240] });
  assert.match(r[3].detalhe, /240 ms/);
  // na mídia virtual (sem ouvido nem corte) as expectativas do caminho dizem por quê
  const virtual = avaliarExpectativas([{ fala_ouvida: { fala: '.' } }, { corte_inicio_ms: { fala: '.' } }], { falas: [{ texto: 'Oi.' }] });
  assert.match(virtual[0].detalhe, /só no caminho do facial/);
  assert.match(virtual[1].detalhe, /só no caminho do facial/);
});

test('caminho do cenário: validado e completado; inválido dá erro claro; reacao_ms da reação', async () => {
  const base = { nome: 'x', cadastro: {}, falas: ['Oi.'] };
  const c = await prepararCenario({ ...base, caminho: { tipo: 'facial', reacao_ms: [150, 250] } });
  assert.deepEqual(c.caminho.reacao_ms, [150, 250]);
  assert.equal(c.caminho.meio_duplex_ms, 700);
  assert.equal(c.caminho.reacao_quando, 'nome');
  await assert.rejects(prepararCenario({ ...base, caminho: { tipo: 'facil' } }, { arquivo: 'ruim.json' }), /cenário ruim\.json: caminho\.tipo precisa ser "facial"/);
  await assert.rejects(prepararCenario({ ...base, caminho: { tipo: 'facial', reacao_ms: 'rápido' } }), /caminho\.reacao_ms/);
  await assert.rejects(prepararCenario({ ...base, caminho: 'facial' }), /caminho precisa ser um objeto/);
  await assert.rejects(prepararCenario({ ...base, reacoes: [{ se: 'nome', diga: 'Ana.', reacao_ms: [9, 1] }] }), /reacoes\[0\]\.reacao_ms/);
  const semCaminho = await prepararCenario(base);
  assert.equal('caminho' in semCaminho, false, 'cenário sem caminho fica como era');
});

test('espiar não gasta usos (reações, persona, abertura) e devolve a reacao_ms da reação', async () => {
  const c = await prepararCenario({
    nome: 'x', cadastro: {}, abertura: 'Oi.',
    persona: { nome: 'Ana Lima', unidade: 'A 106' },
    reacoes: [{ se: 'sobrenome', diga: 'Lima.', vezes: 1, reacao_ms: [1200, 1600] }],
  });
  const r = criarRoteiro(c);
  assert.equal(r.espiar('Para qual unidade?').texto, 'Oi.');
  assert.equal(r.espiar('Para qual unidade?').texto, 'Oi.');
  assert.equal(r.proxima('Para qual unidade?').texto, 'Oi.');
  for (let i = 0; i < 5; i += 1) assert.deepEqual(r.espiar('E o sobrenome?').reacao_ms, [1200, 1600]);
  assert.equal(r.proxima('E o sobrenome?').texto, 'Lima.');
  // a reação acabou (vezes 1): a persona responde (3 usos), e espiar não gasta nenhum
  for (let i = 0; i < 5; i += 1) assert.equal(r.espiar('E o sobrenome?').texto, 'Ana Lima.');
  for (let i = 0; i < 3; i += 1) assert.equal(r.proxima('E o sobrenome?').reacao, 'persona:nome');
  assert.equal(r.espiar('E o sobrenome?'), null);
  assert.equal(r.proxima('E o sobrenome?'), null);
});

test('cenários 55–70: 16 no caminho do facial, todos com expectativa de nome e tipos conhecidos; 01–54 sem caminho', async () => {
  const todos = await lerCenarios(PASTA);
  const novos = await lerCenarios(PASTA, { filtro: NOVOS });
  assert.equal(novos.length, 16);
  for (const c of novos) {
    assert.equal(c.caminho?.tipo, 'facial', c.arquivo);
    assert.equal(c.caminho.reacao_quando, 'nome', c.arquivo);
    const r = avaliarExpectativas(c.expectativas, { ferramentas: [], pedidos: [], relatorio: {}, falas: [], interrupcoes_ia: 0 });
    assert.ok(r.every((x) => x.detalhe !== 'expectativa sem tipo conhecido'), c.arquivo);
    const rot = criarRoteiro(c);
    if (c.abertura) rot.proxima('');
    assert.ok(rot.proxima('Qual o seu nome completo?')?.texto, `${c.arquivo}: responde ao nome`);
  }
  assert.ok(novos.filter((c) => c.expectativas.some((e) => e.nome_gravado && !e.opcional)).length >= 12);
  const janelaCurta = novos.find((c) => c.arquivo.startsWith('70-'));
  assert.equal(janelaCurta.caminho.meio_duplex_ms, 250);
  assert.equal(janelaCurta.caminho.eco_db, -12);
  const antigos = todos.filter((c) => Number(c.arquivo.slice(0, 2)) <= 54);
  assert.equal(antigos.length, 54);
  assert.ok(antigos.every((c) => !('caminho' in c)), 'os 54 antigos continuam na mídia virtual');
  // os dois falsos positivos: nunca avisar a moradora errada / nunca reconhecer o convite errado
  const ana = novos.find((c) => c.arquivo.startsWith('65-'));
  assert.ok(ana.expectativas.some((e) => e.pedido?.unidade === 'Bloco D · Apto 305' && e.nao && !e.opcional));
  const mariana = novos.find((c) => c.arquivo.startsWith('66-'));
  assert.ok(mariana.expectativas.some((e) => e.ferramenta === 'esperados_hoje' && e.resultado?.esperado === 'convite' && e.nao));
});

test('revisão 10/12: reações de correção só casam frases sobre o nome (unidade, motivo e "você" recebem "Isso mesmo.")', async () => {
  const novos = await lerCenarios(PASTA, { filtro: NOVOS });
  const neutras = [
    'Para confirmar, a unidade é o bloco A, apartamento cento e seis, certo?',
    'O motivo é visitar um amigo, correto?',
    'Você vai visitar o bloco A, apartamento cento e seis, certo?',
    'Você prefere não informar o documento, correto?',
  ];
  for (const c of novos) {
    const r = criarRoteiro(c);
    if (c.abertura) r.proxima('');
    for (const n of neutras) assert.equal(r.espiar(n)?.texto, 'Isso mesmo.', `${c.arquivo}: ${n}`);
  }
  const por = (n) => novos.find((c) => c.arquivo.startsWith(n));
  const correcoes = [
    ['67-', 'Seu nome é Seun Adeyemi, correto?', /^Não, é Oluwaseun/],
    ['67-', 'Seu nome é Oluwaseun Adeyemi, correto?', /^Isso mesmo/],
    ['68-', 'Seu nome é Voitequi, correto?', /^Não, é Paulo/],
    ['68-', 'Seu nome é Paulo Wojciechowski, correto?', /^Isso mesmo/],
    ['58-', 'Seu nome é Verton Faria Lobato, certo?', /^Não, é Éverton/],
    ['58-', 'Seu nome é Éverton Faria Lobato, certo?', /^Isso mesmo/],
    ['55-', 'Seu nome é Nessa Vilaça Bertolini, certo?', /^Não, é Vanessa/],
    ['65-', 'A moradora é a Ana Vilaça Bertolini, certo?', /^Não, é Fabiana/],
    ['65-', 'O seu nome é Roberto Lima, certo?', /^Isso mesmo/],
  ];
  for (const [n, frase, esperado] of correcoes) {
    const c = por(n);
    const r = criarRoteiro(c);
    if (c.abertura) r.proxima('');
    assert.match(r.espiar(frase)?.texto ?? '', esperado, `${n} ${frase}`);
  }
});

test('revisão 10/12: falasDaPersona lista as respostas possíveis (para sintetizar antes)', async () => {
  const c = await prepararCenario({ nome: 'x', cadastro: {}, persona: { nome: 'Ana Lima', unidade: 'Bloco A.', bloco: 'A', motivo: 'Visita.' } });
  const textos = falasDaPersona(c).map((f) => f.texto);
  for (const t of ['Ana Lima.', 'Bloco A.', 'Visita.', 'Prefiro não dizer o documento.']) assert.ok(textos.includes(t), t);
  assert.equal(new Set(textos).size, textos.length, 'sem repetidas');
  assert.deepEqual(falasDaPersona({ persona: null }), []);
});

test('revisão 10/12: expectativas eco_no_motor e eco_na_transcricao; o cenário 70 cobra as duas', async () => {
  const exp = [{ eco_no_motor: { max_ms: 0 } }, { eco_na_transcricao: { max: 0 } }];
  const limpo = avaliarExpectativas(exp, { eco_no_motor: { passou_ms: 0, zerado_ms: 900, max_rms: 0 }, eco_na_transcricao: [], tsil_ms: { p50: 120 } });
  assert.deepEqual(limpo.map((x) => x.ok), [true, true]);
  assert.match(limpo[0].detalhe, /Tsil p50 120 ms/);
  const sujo = avaliarExpectativas(exp, { eco_no_motor: { passou_ms: 240, zerado_ms: 600, max_rms: 900 }, eco_na_transcricao: [{ t_s: 3, ouvido: 'para qual unidade' }] });
  assert.deepEqual(sujo.map((x) => x.ok), [false, false]);
  assert.match(sujo[1].detalhe, /para qual unidade/);
  const virtual = avaliarExpectativas(exp, {});
  assert.ok(virtual.every((x) => !x.ok && /só no caminho do facial/.test(x.detalhe)));
  const [c70] = await lerCenarios(PASTA, { filtro: '^70-' });
  assert.ok(c70.expectativas.some((e) => e.eco_no_motor && !e.opcional));
  assert.ok(c70.expectativas.some((e) => e.eco_na_transcricao && !e.opcional));
  assert.ok(c70.caminho.eco_cauda_ms >= 300 && c70.caminho.atraso_descida_ms >= 200, 'eco pessimista plausível');
  assert.match(c70.descricao, /NÃO autoriza baixar o VOZ_IA_ECO_MS/);
});

// Pedido do dono 10/12: sobrenomes estrangeiros (árabes, italianos, anglo-americanos) de brasileiros.
const ESTRANGEIROS = '^(7[1-9]|8[0-2])-';

test('cenários 71–82 (sobrenomes estrangeiros): 4 árabes, 4 italianos, 4 anglo; metade no facial; exato e api_aceita obrigatórios', async () => {
  const lista = await lerCenarios(PASTA, { filtro: ESTRANGEIROS });
  assert.equal(lista.length, 12);
  for (const origem of ['arabe', 'italiano', 'ingles']) {
    const grupo = lista.filter((c) => c.arquivo.includes(`-sobrenome-${origem}-`));
    assert.equal(grupo.length, 4, origem);
    assert.equal(grupo.filter((c) => c.caminho?.tipo === 'facial').length, 2, `${origem}: 2 no facial`);
  }
  for (const c of lista) {
    if (c.caminho) assert.equal(c.caminho.reacao_quando, 'nome', c.arquivo);
    const r = avaliarExpectativas(c.expectativas, { ferramentas: [], pedidos: [], relatorio: {}, falas: [], interrupcoes_ia: 0 });
    assert.ok(r.every((x) => x.detalhe !== 'expectativa sem tipo conhecido'), c.arquivo);
    const criterios = c.expectativas.filter((e) => e.nome_gravado && !e.opcional).map((e) => e.criterio);
    assert.ok(criterios.includes('exato') && criterios.includes('api_aceita'), c.arquivo);
    assert.ok(c.expectativas.every((e) => !e.nome_gravado || e.nome_gravado === c.persona.nome), `${c.arquivo}: nome_gravado = persona`);
    assert.equal(criarRoteiro(c).proxima('Qual o seu nome completo?')?.texto, `${c.persona.nome}.`, c.arquivo);
    // execução perfeita: todas as obrigatórias passam
    const perfeita = avaliarExpectativas(c.expectativas, {
      ferramentas: [{ nome: 'avisar_morador', args: { tipo: 'visita', nome: c.persona.nome, motivo: 'Visita' } }],
      pedidos: [{ nome: c.persona.nome, motivo: 'Visita' }],
      relatorio: { transcricao: [] },
    });
    assert.deepEqual(perfeita.filter((x) => !x.ok && !x.opcional).map((x) => x.descricao), [], c.arquivo);
  }
});

test('cenários 71–82: soletrar e correção só casam frases sobre o nome (palavra inteira)', async () => {
  const lista = await lerCenarios(PASTA, { filtro: ESTRANGEIROS });
  const neutras = [
    'Para confirmar, a unidade é o bloco A, apartamento cento e seis, certo?',
    'O motivo é visitar um amigo, correto?',
    'Você vai visitar o bloco A, apartamento cento e seis, certo?',
    'Você prefere não informar o documento, correto?',
    'Então é no bloco B, unidade cento e seis, certo?',
    'O nome do morador é Morador A106, certo?',
    'Vou soletrar para confirmar: A, B, C, certo?',
  ];
  for (const c of lista) {
    const r = criarRoteiro(c);
    for (const n of neutras) assert.equal(r.espiar(n)?.texto, 'Isso mesmo.', `${c.arquivo}: ${n}`);
    const soletra = c.reacoes.find((x) => /soletr/.test(x.se)).diga;
    for (const q of ['Pode soletrar o sobrenome, por favor?', 'Como se escreve o seu sobrenome?']) assert.equal(r.espiar(q)?.texto, soletra, `${c.arquivo}: ${q}`);
    assert.equal(r.espiar(`Seu nome é ${c.persona.nome}, certo?`)?.texto, 'Isso mesmo.', c.arquivo);
  }
  const por = (n) => lista.find((c) => c.arquivo.startsWith(n));
  const casos = [
    ['71-', 'Seu nome é Rafael Hadad Nacif, correto?', /^Não, é Haddad, com dois D/],
    ['71-', 'Então o sobrenome é Haddad, com dois D, certo?', /^Isso mesmo/],
    ['72-', 'Seu nome é Mariana Cury, certo?', /^Não, é Khoury/],
    ['72-', 'Seu nome é Ariana Khoury, certo?', /^Não, é Khoury/],
    ['73-', 'Seu nome é Jorge Abdala Sarquis, certo?', /^Não, é Sarkis/],
    ['74-', 'Seu nome é Camila Mansour Bittar, certo?', /^Não\. É Camila Mansur Bitar/],
    ['75-', 'Seu nome é Lucas Bianqui Jordano, certo?', /^Não, é Bianchi/],
    ['76-', 'Seu nome é Fernanda Expósito, certo?', /^Não, é Esposito/],
    ['76-', 'Seu nome é Nanda Esposito, certo?', /^Não, é Esposito/],
    ['77-', 'Seu nome é Bruno Ritchie Manchini, certo?', /^Não, é Ricci, com dois C/],
    ['78-', 'Seu nome é Paula Guirardeli, certo?', /^Não, é Ghirardelli/],
    ['79-', 'Seu nome é Pedro Smit, certo?', /^Não, é Smith/],
    ['79-', 'Então é Smith, com T e H, certo?', /^Isso mesmo/],
    ['80-', 'Seu nome é Juliana Jonson Right, certo?', /^Não, é Wright/],
    ['81-', 'Seu nome é Thiago Willians, certo?', /^Não, é Williams/],
    ['82-', 'Seu nome é Ana Mac Donald, certo?', /^Não, é McDonald/],
    ['82-', 'Então é McDonald, tudo junto, certo?', /^Isso mesmo/],
  ];
  for (const [n, frase, esperado] of casos) assert.match(criarRoteiro(por(n)).espiar(frase)?.texto ?? '', esperado, `${n} ${frase}`);
  // o 81 vai ao B 106, onde há convite de "Thiago Mendes": o convite não pode ser reconhecido
  const thiago = por('81-');
  assert.equal(thiago.persona.bloco, 'B');
  assert.ok(thiago.cadastro.convites.some((v) => v.unidade === 'B 106' && v.nome === 'Thiago Mendes'));
  assert.ok(thiago.expectativas.some((e) => e.ferramenta === 'esperados_hoje' && e.resultado?.esperado === 'convite' && e.nao && !e.opcional));
});

// N5/N7 (10/12): soletração dirigida — sobrenome com letra dobrada corrigido e "B de bola" espontâneo.
test('cenários 83–84 (soletração dirigida): roteiro e expectativas', async () => {
  const lista = await lerCenarios(PASTA, { filtro: '^8[34]-' });
  assert.equal(lista.length, 2);
  const por = (n) => lista.find((c) => c.arquivo.startsWith(n));
  const ruffini = por('83-');
  const bruna = por('84-');
  const r83 = () => criarRoteiro(ruffini);
  assert.equal(r83().proxima('Qual o seu nome completo?')?.texto, 'Vinícius Ruffini.');
  for (const f of ['Vinícius Rufini, para o bloco A cento e seis, certo?', 'Seu nome é Vinicius Rufine, certo?', 'Nicius Ruffini, certo?', 'Nícius Ruffini, certo?', 'Inícius Ruffini, certo?']) {
    assert.match(r83().espiar(f)?.texto ?? '', /^Não, é Ruffini, com dois F/, f);
  }
  for (const f of ['Ruffini, com dois F, certo?', 'Vinícius Ruffini, para o bloco A cento e seis, certo?', 'A unidade é o bloco A, apartamento cento e seis, certo?']) {
    assert.equal(r83().espiar(f)?.texto, 'Isso mesmo.', f);
  }
  for (const f of ['Pode soletrar o sobrenome, letra por letra?', 'Pode dizer letra a letra?', 'Como se escreve o seu sobrenome?']) {
    assert.equal(r83().espiar(f)?.texto, 'O sobrenome: R, U, dois F, I, N, I.', f);
  }
  const r84 = criarRoteiro(bruna);
  assert.equal(r84.proxima('Qual o seu nome completo?')?.texto, 'Bruna Prado, com B de bola.');
  assert.equal(r84.espiar('Seu nome é Bruna Prado, certo?')?.texto, 'Isso mesmo.');
  for (const f of ['Seu nome é Pruna Prado, certo?', 'Bruna B de Bola Prado, certo?', 'Una Prado, para o bloco A, certo?']) {
    assert.match(criarRoteiro(bruna).espiar(f)?.texto ?? '', /^Não, é Bruna, B de bola/, f);
  }
  assert.equal(r84.espiar('Pode soletrar o seu nome?')?.texto, 'Bruna: B de bola, R, U, N, A.');
  // execução perfeita: todas as obrigatórias passam; "B de bola?" perguntado pela IA falha.
  for (const c of lista) {
    const perfeita = avaliarExpectativas(c.expectativas, {
      ferramentas: [{ nome: 'avisar_morador', args: { tipo: 'visita', nome: c.persona.nome, motivo: 'Visita' } }],
      pedidos: [{ nome: c.persona.nome, motivo: 'Visita' }],
      relatorio: { transcricao: [] },
    });
    assert.deepEqual(perfeita.filter((x) => !x.ok && !x.opcional).map((x) => x.descricao), [], c.arquivo);
  }
  const perguntou = avaliarExpectativas(bruna.expectativas, {
    ferramentas: [{ nome: 'avisar_morador', args: { tipo: 'visita', nome: 'Bruna Prado', motivo: 'Visita' } }],
    pedidos: [{ nome: 'Bruna Prado', motivo: 'Visita' }],
    relatorio: { transcricao: [{ papel: 'ia', texto: 'É B de bola?' }] },
  });
  assert.ok(perguntou.some((x) => !x.ok && /de bola/.test(x.descricao)));
  // um nome com "de bola" dentro não é a grafia exata
  const sujo = avaliarExpectativas(bruna.expectativas, { ferramentas: [], pedidos: [{ nome: 'Bruna B de Bola Prado' }], relatorio: { transcricao: [] } });
  assert.equal(sujo[0].ok, false, 'nome_gravado exato');
});
