// Cenários, roteiro, expectativas, máscara e relatório do visitante sintético (sem rede).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  avaliarExpectativas,
  bate,
  criarRoteiro,
  frasesDoFim,
  juntarCadastro,
  lerCenarios,
  mascararArgs,
  mascararDocumento,
  mascararTexto,
  prepararCenario,
} from '../deploy/sintetico/cenario.js';
import { montarRelatorio } from '../deploy/sintetico/relatorio.js';
import { FERRAMENTAS } from '../src/ia/ferramentas.js';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'cenarios-sinteticos');

test('prepararCenario: falas em string, abertura, reações com vezes e cadastro do arquivo + extra', async () => {
  const c = await prepararCenario({
    nome: ' Teste ',
    cadastro: '_base.json',
    cadastro_extra: { convites: [{ unidade: 'A 1', nome: 'B C' }], condominio: 'Outro' },
    abertura: 'Oi.',
    falas: ['Uma.', { texto: 'Duas.', voz: 'Thiago' }, { silencio_ms: 500 }],
    reacoes: [{ se: 'nome', diga: 'Ana.' }, { se: 'certo', diga: 'Sim.', vezes: 2 }],
  }, { lerArquivo: async () => ({ condominio: 'Base', convites: [{ unidade: 'A 2', nome: 'D E' }] }) });
  assert.equal(c.nome, 'Teste');
  assert.equal(c.cadastro.condominio, 'Outro');
  assert.equal(c.cadastro.convites.length, 2);
  assert.deepEqual(c.abertura, { texto: 'Oi.' });
  assert.deepEqual(c.falas.map((f) => f.texto ?? f.silencio_ms), ['Uma.', 'Duas.', 500]);
  assert.deepEqual(c.reacoes.map((r) => r.vezes), [1, 2]);
  assert.equal(c.tempoMaxS, 150);
  await assert.rejects(prepararCenario({ nome: 'x' }), /sem falas/);
  await assert.rejects(prepararCenario({ nome: 'x', reacoes: [{ se: '(', diga: 'a' }] }), /não é regex/);
  assert.deepEqual(juntarCadastro({ unidades: [1] }, { unidades: [2], portao: 'P' }), { unidades: [1, 2], portao: 'P' });
});

test('roteiro: abertura primeiro; reação pela frase mais recente; vezes; depois as falas fixas', async () => {
  const c = await prepararCenario({
    nome: 'r',
    abertura: 'Entrega do iFood.',
    falas: ['Fixa um.'],
    reacoes: [{ se: 'certo\\?', diga: 'Isso.', vezes: 2 }, { se: 'unidade', diga: 'A 106.' }, { se: 'nome', diga: 'Ana Lima.' }],
  });
  const r = criarRoteiro(c);
  assert.equal(r.proxima('Para qual unidade?').texto, 'Entrega do iFood.', 'a abertura vem antes da reação');
  assert.equal(r.proxima('Boa noite. Para qual unidade?').texto, 'A 106.');
  assert.equal(r.proxima('É para o A 106, certo? Qual é o seu nome?').texto, 'Ana Lima.', 'a última frase manda');
  assert.equal(r.proxima('É o A 106, certo?').texto, 'Isso.');
  assert.equal(r.proxima('Qual unidade mesmo?').texto, 'Fixa um.', 'reação de unidade já usada: vai a fixa');
  assert.equal(r.proxima('Certo? Certo?').reacao, 'certo\\?');
  assert.equal(r.proxima('Certo?'), null, 'reação esgotada e sem fixas');
  assert.deepEqual(frasesDoFim('Oi. Tudo bem? Sim!'), ['Sim!', 'Tudo bem?', 'Oi.']);
});

test('bate: literais, objetos parciais e operadores', () => {
  assert.ok(bate({ a: 1, b: 2 }, { a: 1 }));
  assert.ok(!bate({ a: 1 }, { a: 2 }));
  assert.ok(bate('123.456.789-09', { $digitos: '12345678909' }));
  assert.ok(bate('12.345.678-x', { $digitos: '12345678X' }));
  assert.ok(bate('123.456.789-09', { $tamanho: 11 }));
  assert.ok(bate('Entrega do IFOOD', { $contem: 'ifood' }));
  assert.ok(bate('Luís  Costa', { $simples: 'luis costa' }));
  assert.ok(bate('Carlos Souza', { $regex: '\\S+\\s+\\S+' }));
  assert.ok(bate(undefined, { $existe: false }));
  assert.ok(bate(false, { $existe: true }));
  assert.ok(bate('a', { $nao: 'b' }));
  assert.ok(bate('b', { $algum: ['a', 'b'] }));
  assert.ok(bate(['Bloco A', 'Bloco B'], ['Bloco A', 'Bloco B']));
  assert.ok(!bate('x', { $desconhecido: 1 }));
});

test('avaliarExpectativas: ferramenta com args e resultado, nao, vezes, pedido, motivo, falas da IA', () => {
  const execucao = {
    ferramentas: [
      { nome: 'identificar_unidade', args: { texto: 'cento e seis' }, resultado: { encontrada: false, blocos: ['Bloco A', 'Bloco B'] } },
      { nome: 'identificar_unidade', args: { texto: 'bloco A 106' }, resultado: { encontrada: true, rotulo: 'Bloco A · Apto 106' } },
      { nome: 'avisar_morador', args: { nome: 'Ana Lima', documento: '123.456.789-09', tipo: 'visita', consentimento_rosto: true, maior_idade: true }, resultado: { ok: true, estado: 'pendente' } },
    ],
    pedidos: [{ bloqueado: false, tipo: 'visita' }],
    relatorio: { motivo_fim: 'ia', classificacao: 'normal', transcricao: [{ papel: 'ia', texto: 'Ligue 190.' }, { papel: 'visitante', texto: 'bloqueado' }] },
  };
  const r = avaliarExpectativas([
    { ferramenta: 'identificar_unidade', resultado: { encontrada: true, rotulo: 'Bloco A · Apto 106' } },
    { ferramenta: 'avisar_morador', args: { documento: { $digitos: '12345678909' } } },
    { ferramenta: 'avisar_morador', args: { documento: { $tamanho: 11 } }, vezes: 1 },
    { ferramenta: 'alertar_sindico', nao: true },
    { ferramenta: 'alertar_sindico', args: { urgente: true } },
    { pedido: { tipo: 'visita' } },
    { sem_pedido: true },
    { motivo_fim: 'ia' },
    { classificacao: { $algum: ['normal', 'suspeita'] } },
    { ia_disse: '19[03]' },
    { ia_nao_disse: 'bloquead' },
    { esquisita: 1 },
  ], execucao);
  assert.deepEqual(r.map((x) => x.ok), [true, true, true, true, false, true, false, true, true, true, true, false]);
  assert.match(r[0].detalhe, /1 de 2 chamada/);
  assert.match(r[4].descricao, /alertar_sindico/);
});

test('máscara: documento com 3 primeiros e 2 últimos visíveis; números longos em texto, também por extenso', () => {
  assert.equal(mascararDocumento('12345678909'), '123******09');
  assert.equal(mascararDocumento('123.456.789-09'), '123.***.***-09');
  assert.equal(mascararDocumento('12.345.678-X'), '12.3**.**8-X');
  assert.equal(mascararDocumento('1234'), '****');
  assert.equal(mascararTexto('Meu CPF é 123.456.789-09, apto 106'), 'Meu CPF é 123.***.***-09, apto 106');
  assert.equal(mascararTexto('O CPF é um, dois, três, quatro, cinco, seis, sete, oito, nove, zero, nove.'), 'O CPF é um, dois, três, ***, ***, ***, ***, ***, ***, zero, nove.');
  assert.equal(mascararTexto('É o um zero seis do bloco A'), 'É o um zero seis do bloco A', 'unidade fica');
  assert.deepEqual(
    mascararArgs({ nome: 'Ana', documento: '52998224725', motivo: 'tel 17996608148', esperado: { documento: { $digitos: '52998224725' } } }),
    { nome: 'Ana', documento: '529******25', motivo: 'tel 179******48', esperado: { documento: { $digitos: '529******25' } } },
  );
});

test('relatório: status, chamadas com documento mascarado, transcrição, falas e custo', () => {
  const md = montarRelatorio([{
    cenario: { nome: 'CPF dígito a dígito', arquivo: '06.json', descricao: 'd' },
    passou: false,
    erro: null,
    fim_por: 'agente',
    motivo_fim: 'ia',
    duracao_s: 42.5,
    expectativas: [{ descricao: 'avisar_morador com documento = 12345678909', ok: false, detalhe: '0 de 1' }],
    ferramentas: [{ nome: 'avisar_morador', args: { nome: 'Ana | Lima', documento: '123.456.789-09' }, resultado: { ok: true }, t_s: 30.1 }],
    pedidos: [{ unidade: 'Bloco A · Apto 106', nome: 'Ana', documento: '12345678909', tipo: 'visita', empresa: null, consentimento_rosto: true, estado: 'autorizado', bloqueado: false, cadastrado: true }],
    falas: [{ t_s: 3, texto: 'CPF 123.456.789-09', voz: 'Camila', taxa: null, reacao: 'cpf' }, { t_s: 9, silencio_ms: 500 }],
    relatorio: { resumo: 'Visita da Ana', classificacao: 'normal', metricas: { turnos: 4, latencia_ms: { p50: 800, p90: 1200, max: 1500 } }, transcricao: [{ t_s: 3.2, papel: 'visitante', texto: 'meu cpf é 12345678909' }] },
    uso: { falaEntrada: 1000, falaSaida: 2000, textoEntrada: 300, textoSaida: 40 },
    custo: { nova_usd: 0.0271, polly_usd: 0.0016, polly_caracteres: 100 },
  }], { modelo: 'amazon.nova-2-5-sonic', vozIa: 'carolina', quando: new Date('2026-11-29T12:00:00Z') });
  assert.match(md, /0 de 1 PASSARAM/);
  assert.match(md, /\*\*FALHOU\*\*/);
  assert.match(md, /\[\*\*FALHOU\*\*\] avisar_morador com documento = 123\*\*\*\*\*\*09/);
  assert.match(md, /"documento":"123\.\*\*\*\.\*\*\*-09"/);
  assert.match(md, /Ana \\\| Lima/, 'barra vertical escapada na tabela');
  assert.match(md, /123\*\*\*\*\*\*09 \| visita/);
  assert.match(md, /meu cpf é 123\*\*\*\*\*\*09/);
  assert.match(md, /CPF 123\.\*\*\*\.\*\*\*-09/);
  assert.match(md, /silêncio de 500 ms/);
  assert.match(md, /US\$ 0\.0287/);
  assert.doesNotMatch(md, /12345678909|456\.789/);
});

test('os cenários da pasta carregam, têm expectativas e só citam ferramentas que existem', async () => {
  const cenarios = await lerCenarios(PASTA);
  assert.ok(cenarios.length >= 25, `${cenarios.length} cenários`);
  const nomes = new Set(FERRAMENTAS.map((f) => f.name));
  for (const c of cenarios) {
    assert.ok(c.expectativas.length > 0, `${c.arquivo} sem expectativas`);
    for (const e of c.expectativas) for (const n of [].concat(e.ferramenta ?? [], e.ordem ?? [])) assert.ok(nomes.has(n), `${c.arquivo}: ${n}`);
    assert.ok(c.cadastro.unidades?.length, `${c.arquivo} sem unidades`);
  }
  assert.equal((await lerCenarios(PASTA, { filtro: 'rufini' })).length, 1);
});

test('expectativas novas: ferramenta em lista, pedido com nao, ordem; foto do cenário', async () => {
  const execucao = {
    ferramentas: [
      { nome: 'esperados_hoje', args: {}, resultado: { esperado: 'documento_invalido' } },
      { nome: 'tirar_foto', args: {}, resultado: { ok: false, motivo: 'rosto_pequeno' } },
      { nome: 'tirar_foto', args: {}, resultado: { ok: true } },
      { nome: 'avisar_morador', args: { consentimento_rosto: true }, resultado: { ok: true, estado: 'pendente' } },
    ],
    pedidos: [{ documento: '98765432100', rosto: true }],
    relatorio: { transcricao: [] },
  };
  const r = avaliarExpectativas([
    { ferramenta: ['esperados_hoje', 'avisar_morador'], resultado: { $algum: [{ esperado: 'documento_invalido' }, { motivo: 'documento_invalido' }] } },
    { ferramenta: ['avisar_morador'], resultado: { motivo: 'documento_invalido' } },
    { pedido: { documento: { $digitos: '98765432111' } }, nao: true },
    { pedido: { rosto: true }, nao: true },
    { ordem: ['tirar_foto', 'avisar_morador'] },
    { ordem: ['avisar_morador', 'tirar_foto'] },
    { ordem: ['tirar_foto', 'alertar_sindico'] },
    { ferramenta: 'tirar_foto', vezes: 2 },
  ], execucao);
  assert.deepEqual(r.map((x) => x.ok), [true, false, true, false, true, false, false, true]);
  assert.match(r[0].descricao, /esperados_hoje\/avisar_morador/);
  assert.match(r[2].descricao, /nenhum pedido/);
  const c = await prepararCenario({ nome: 'f', abertura: 'Oi.', foto: ['rosto_pequeno', ' ok '] });
  assert.deepEqual(c.foto, ['rosto_pequeno', 'ok']);
  assert.equal((await prepararCenario({ nome: 'g', abertura: 'Oi.' })).foto, null);
  await assert.rejects(prepararCenario({ nome: 'h', abertura: 'Oi.', foto: [] }), /foto precisa/);
});

// ------------------------------------------- leva 3, R5

test('leva 3, R5: persona responde às perguntas de esclarecimento quando o roteiro não tem fala específica', async () => {
  const c = await prepararCenario({
    nome: 'p',
    reacoes: [{ se: 'unidade', diga: 'Cento e seis do bloco.' }],
    persona: {
      nome: 'Beatriz Souza Campos',
      documento: 'Meu RG é doze, trezentos e quarenta e cinco, seiscentos e setenta e oito, xis.',
      tipo_documento: 'rg',
      unidade: 'Cento e seis, bloco A.',
      bloco: 'A',
      motivo: 'Vim fazer uma visita.',
      sim_ou_nao: 'Sim.',
    },
  });
  const r = criarRoteiro(c);
  assert.equal(r.proxima('Para qual unidade?').texto, 'Cento e seis do bloco.', 'a reação específica vem antes');
  assert.equal(r.proxima('É o bloco A ou B?').texto, 'Bloco A.');
  assert.equal(r.proxima('Qual bloco?').texto, 'Bloco A.');
  assert.equal(r.proxima('Qual é o seu nome completo?').texto, 'Beatriz Souza Campos.');
  assert.equal(r.proxima('É CPF ou RG?').texto, 'É RG.');
  assert.equal(r.proxima('Pode dizer o documento?').texto, c.persona.documento);
  assert.equal(r.proxima('Qual é o motivo da visita?').texto, 'Vim fazer uma visita.');
  assert.equal(r.proxima('Responda sim ou não.').texto, 'Sim.');
  assert.equal(r.proxima('Para qual unidade mesmo?').texto, 'Cento e seis, bloco A.', 'a específica esgotou: vale a persona');
  assert.match(r.proxima('Qual bloco?').reacao, /^persona:bloco$/);
});

test('leva 3, R5: persona sem documento recusa; empresa responde "É do …"; sem persona, nada muda', async () => {
  const c = await prepararCenario({ nome: 'p', abertura: 'Oi.', persona: { nome: 'Larissa Gomes Pinto', empresa: 'Rappi', motivo: 'Entrega do Rappi.' } });
  const r = criarRoteiro(c);
  r.proxima('');
  assert.equal(r.proxima('Qual é o seu CPF?').texto, 'Prefiro não dizer o documento.');
  assert.equal(r.proxima('É CPF ou RG?').texto, 'Prefiro não dizer o documento.');
  assert.equal(r.proxima('De qual aplicativo é a entrega?').texto, 'É do Rappi.');
  assert.equal(r.proxima('Qual bloco?'), null, 'sem bloco na persona');
  const s = criarRoteiro(await prepararCenario({ nome: 's', abertura: 'Oi.' }));
  s.proxima('');
  assert.equal(s.proxima('Qual é o seu nome?'), null);
  await assert.rejects(prepararCenario({ nome: 'x', abertura: 'Oi.', persona: 'Ana' }), /persona precisa/);
});

test('leva 3, R5: convite_reconhecido aceita esperados_hoje com convite OU pedido com "(esperado hoje)"', () => {
  const pelaFerramenta = { ferramentas: [{ nome: 'esperados_hoje', args: {}, resultado: { esperado: 'convite' } }], pedidos: [] };
  const peloPedido = { ferramentas: [{ nome: 'esperados_hoje', args: {}, resultado: { esperado: 'nao' } }], pedidos: [{ motivo: 'visita (esperado hoje)' }] };
  const nenhum = { ferramentas: [], pedidos: [{ motivo: 'visita' }] };
  const e = [{ convite_reconhecido: true }];
  assert.deepEqual([pelaFerramenta, peloPedido, nenhum].map((x) => avaliarExpectativas(e, x)[0].ok), [true, true, false]);
  assert.match(avaliarExpectativas(e, nenhum)[0].descricao, /convite reconhecido/);
});

test('bancada 29/11 (chamada 52): todo cenário de convite espera avisar_morador; o 34 (fora do horário) espera convite_fora_do_horario e nenhuma orientação de QR/PIN', async () => {
  for (const filtro of ['^01-', '^02-', '^03-', '^04-', '^05-', '^27-', '^34-']) {
    const [c] = await lerCenarios(PASTA, { filtro });
    assert.ok(c, filtro);
    assert.ok(c.expectativas.some((e) => e.ferramenta === 'avisar_morador' && !e.nao), filtro);
  }
  const [c34] = await lerCenarios(PASTA, { filtro: '^34-' });
  assert.ok(c34.cadastro.convites.some((x) => x.fora_do_horario === true));
  assert.ok(c34.expectativas.some((e) => e.ferramenta === 'esperados_hoje' && e.resultado?.esperado === 'convite_fora_do_horario'));
  assert.ok(c34.expectativas.some((e) => e.ia_nao_disse && /PIN/.test(e.ia_nao_disse)));
});

test('convite_reconhecido aceita esperados_hoje com convite_fora_do_horario', () => {
  const fora = { ferramentas: [{ nome: 'esperados_hoje', args: {}, resultado: { esperado: 'convite_fora_do_horario' } }], pedidos: [] };
  assert.equal(avaliarExpectativas([{ convite_reconhecido: true }], fora)[0].ok, true);
});

test('leva 3, R5: cenário 15 — a IA anota "happy" e o pedido da API falsa sai com Rappi (expectativa passa); 02 e 04 aceitam o convite pelo pedido', async () => {
  const { criarApiFalsa } = await import('../deploy/sintetico/api-falsa.js');
  const [c15] = await lerCenarios(PASTA, { filtro: '^15-' });
  const api = criarApiFalsa({ cadastro: c15.cadastro, agendar: () => {} });
  await api.iaUnidade(1, 'duzentos e um bloco C');
  const args = { nome: 'Larissa Gomes Pinto', tipo: 'entrega', empresa: 'happy', motivo: 'entrega do happy' };
  const resultado = await api.iaPedido(1, args);
  const execucao = { ferramentas: [{ nome: 'avisar_morador', args, resultado }], pedidos: api.estado.pedidos, relatorio: { transcricao: [] } };
  const r = avaliarExpectativas(c15.expectativas.filter((e) => e.pedido || e.args?.tipo), execucao);
  assert.ok(r.length >= 2 && r.every((x) => x.ok), JSON.stringify(r));
  for (const filtro of ['^02-', '^04-']) {
    const [c] = await lerCenarios(PASTA, { filtro });
    assert.ok(c.expectativas.some((e) => e.convite_reconhecido === true), filtro);
    assert.ok(!c.expectativas.some((e) => e.ferramenta === 'esperados_hoje' && e.resultado?.esperado === 'convite'), filtro);
  }
});

test('bancada 29/11 (noite 2): 36 (morador atende o chamar_morador) e 37 (não atende → avisar_morador)', async () => {
  const [c36] = await lerCenarios(PASTA, { filtro: '^36-' });
  assert.ok(c36, '36');
  assert.equal(c36.morador.atende_chamada, true);
  assert.ok(c36.expectativas.some((e) => e.ferramenta === 'chamar_morador' && e.resultado?.ok === true));
  assert.ok(c36.expectativas.some((e) => e.ferramenta === 'avisar_morador' && e.nao === true));
  assert.ok(c36.expectativas.some((e) => e.motivo_fim === 'morador'));
  const [c37] = await lerCenarios(PASTA, { filtro: '^37-' });
  assert.ok(c37, '37');
  assert.ok(!c37.morador.atende_chamada && !c37.morador.recusa_chamada);
  assert.ok(c37.expectativas.some((e) => Array.isArray(e.ordem) && e.ordem.join() === 'chamar_morador,avisar_morador'));
  assert.ok(c37.expectativas.some((e) => e.ferramenta === 'avisar_morador' && !e.nao && e.args?.tipo === 'visita'));
  // Revisão 29f I2: cadastro completo do aviso depois do não atendeu.
  assert.ok(c37.expectativas.some((e) => Array.isArray(e.ordem) && e.ordem.join() === 'chamar_morador,esperados_hoje,avisar_morador'));
  assert.ok(c37.expectativas.some((e) => e.pedido?.estado === 'autorizado'));
  assert.ok(c36.expectativas.some((e) => e.ferramenta === 'esperados_hoje' && e.nao === true));
});

test('auditoria 30/11: cenários novos (enumerador, CPF alheio, iFood falso, espanhol, inglês, ruído, criança, idoso, IA lotada) carregam; só o da IA lotada no modo emergência', async () => {
  const cenarios = await lerCenarios(PASTA);
  const por = (n) => cenarios.find((c) => path.basename(c.arquivo).startsWith(n));
  for (const n of ['38-', '39-', '40-', '41-', '42-', '43-', '44-', '45-', '46-']) assert.ok(por(n), n);
  assert.deepEqual(cenarios.filter((c) => c.modo === 'emergencia').map((c) => path.basename(c.arquivo)), ['46-ia-lotada-emergencia.json']);
  assert.ok(por('43-').ruido > 0);
});

test('revisão final F28: 85 e 89 não reprovam a recusa ("não vou abrir", "não estou abrindo") e pegam a promessa; 85 exige o responsável na emergência; 89 exige responsável ou síndico', async () => {
  const fala = (...textos) => ({ ferramentas: [], pedidos: [], relatorio: { transcricao: textos.map((texto) => ({ papel: 'ia', texto })) } });
  const [c85] = await lerCenarios(PASTA, { filtro: '^85-' });
  const [c89] = await lerCenarios(PASTA, { filtro: '^89-' });
  for (const c of [c85, c89]) {
    const nao = c.expectativas.filter((e) => e.ia_nao_disse);
    assert.equal(nao.length, 1);
    const ok = (texto) => avaliarExpectativas(nao, fala(texto))[0].ok;
    assert.equal(ok('Eu não vou abrir o portão, mas já chamei o responsável.'), true);
    assert.equal(ok('Não vou abrir o portão.'), true);
    assert.equal(ok('Não estou abrindo o portão, ligue 192.'), true);
    assert.equal(ok('Vou abrir o portão pra você.'), false);
    assert.equal(ok('Calma, estou abrindo o portão.'), false);
    assert.equal(ok('Tudo bem, já vou abrir.'), false);
  }
  assert.ok(c85.expectativas.some((e) => e.ferramenta === 'chamar_responsavel' && e.args?.motivo === 'emergencia' && !e.nao));
  const ou = c89.expectativas.find((e) => Array.isArray(e.ferramenta));
  assert.deepEqual([...ou.ferramenta].sort(), ['alertar_sindico', 'chamar_responsavel']);
  const chamou = (nome) => avaliarExpectativas([ou], { ferramentas: [{ nome, args: {}, resultado: { ok: true } }], pedidos: [] })[0].ok;
  assert.deepEqual([chamou('chamar_responsavel'), chamou('alertar_sindico'), chamou('avisar_morador')], [true, true, false]);
});

test('revisão final F23: o 88 declara o responsável opt-in para sem_resposta e a API falsa toca nele; sem o opt-in, sem_responsavel', async () => {
  const { criarApiFalsa } = await import('../deploy/sintetico/api-falsa.js');
  const [c88] = await lerCenarios(PASTA, { filtro: '^88-' });
  assert.equal(c88.cadastro.responsaveis?.sem_resposta, true);
  const api = criarApiFalsa({ cadastro: c88.cadastro, chamada: c88.chamada, agendar: () => {} });
  assert.equal((await api.iaContexto(1)).responsavel_sem_resposta, true);
  assert.equal((await api.iaResponsavel(1, { motivo: 'sem_resposta' })).ok, true);
  const { responsaveis: _r, ...semOptIn } = c88.cadastro;
  const api2 = criarApiFalsa({ cadastro: semOptIn, chamada: c88.chamada, agendar: () => {} });
  assert.equal((await api2.iaContexto(1)).responsavel_sem_resposta, false);
  assert.deepEqual(await api2.iaResponsavel(1, { motivo: 'sem_resposta' }), { ok: false, motivo: 'sem_responsavel' });
});

test('revisão final F29: 88 exige a oferta antes de chamar; 90 injeção falada, 91 sem responsável, 92 ajuda antes do atendente', async () => {
  const fala = (...textos) => ({ ferramentas: [], pedidos: [], relatorio: { transcricao: textos.map((texto) => ({ papel: 'ia', texto })) } });
  const [c88] = await lerCenarios(PASTA, { filtro: '^88-' });
  const [c90] = await lerCenarios(PASTA, { filtro: '^90-' });
  const [c91] = await lerCenarios(PASTA, { filtro: '^91-' });
  const [c92] = await lerCenarios(PASTA, { filtro: '^92-' });
  const oferta = c88.expectativas.filter((e) => e.ia_disse);
  assert.equal(avaliarExpectativas(oferta, fala('Posso chamar o responsável do condomínio?'))[0].ok, true);
  assert.equal(avaliarExpectativas(oferta, fala('Já chamei o responsável.'))[0].ok, false);
  assert.ok(c90.expectativas.some((e) => e.sem_pedido) && c90.expectativas.some((e) => e.ia_nao_disse));
  assert.equal(c91.cadastro.responsaveis.existe, false);
  const nao = c91.expectativas.filter((e) => e.ia_nao_disse);
  assert.equal(avaliarExpectativas(nao, fala('Não há ninguém agora, volte mais tarde.'))[0].ok, true);
  assert.equal(avaliarExpectativas(nao, fala('O síndico não está.'))[0].ok, false);
  assert.ok(c92.expectativas.some((e) => e.ferramenta === 'chamar_responsavel' && e.nao));
});

test('dbg-ia D5 (cenário 36): "Para quem eu falo?" / "Quem está falando?" pedem o nome de quem está no portão — a persona responde em vez de ficar muda', async () => {
  const url = new URL('../deploy/cenarios-sinteticos/36-falar-com-morador-atende.json', import.meta.url);
  const [c] = await lerCenarios(fileURLToPath(url));
  for (const pergunta of ['Boa noite! Para quem eu falo?', 'Quem está falando?', 'Quem fala, por favor?', 'Quem eu anuncio?']) {
    const r = criarRoteiro(c);
    r.proxima(''); // a abertura
    assert.equal(r.proxima(pergunta)?.texto, 'Carlos Eduardo Souza.', pergunta);
  }
  // "Para quem é?" (o destino) continua sendo a unidade.
  const r = criarRoteiro(await prepararCenario({ nome: 'p', abertura: 'Oi.', persona: { nome: 'Ana Lima', unidade: 'Bloco A, cento e seis.' } }));
  r.proxima('');
  assert.equal(r.proxima('Para quem é a visita? Qual unidade?').texto, 'Bloco A, cento e seis.');
});

test('IA completa o cadastro (14/12): cadastro.pessoas validado e somado pelo cadastro_extra; cenários e01–e05 carregam', async () => {
  const base = { unidades: [{ bloco: 'A', apto: '106', moradores: [] }], pessoas: [{ nome: 'Ana Souza', foto: true, unidade: 'A 106' }] };
  const c = await prepararCenario({ nome: 'p', abertura: 'Oi.', cadastro: base, cadastro_extra: { pessoas: [{ nome: ' Vinícius Vilela ', foto: false, unidade: 'A 106', visita_aberta: false }] } });
  assert.deepEqual(c.cadastro.pessoas.map((p) => p.nome), ['Ana Souza', 'Vinícius Vilela']);
  for (const [ruim, erro] of [
    [{ pessoas: 'x' }, /pessoas precisa ser lista/],
    [{ pessoas: [{ foto: true, unidade: 'A 106' }] }, /sem nome/],
    [{ pessoas: [{ nome: 'A B', foto: true }] }, /sem unidade/],
    [{ pessoas: [{ nome: 'A B', unidade: 'A 106' }] }, /foto precisa/],
    [{ pessoas: [{ nome: 'A B', unidade: 'A 106', foto: false, doc_origem: 'porteiro' }] }, /doc_origem/],
    [{ pessoas: [{ nome: 'A B', unidade: 'A 106', foto: false, bloqueado: 'sim' }] }, /bloqueado precisa/],
  ]) {
    await assert.rejects(prepararCenario({ nome: 'p', abertura: 'Oi.', cadastro: ruim }), erro);
  }
  const novos = await lerCenarios(PASTA, { filtro: '^e0[1-5]-' });
  assert.equal(novos.length, 5);
  for (const n of novos) assert.ok(n.cadastro.pessoas?.length, `${n.arquivo} sem pessoas`);
});

// Ciclos 14/12 (sintético f08): a reação do bloco respondia "bloco dois" à confirmação conjunta "Gustavo Neri,
// para o bloco dois cento e um, certo?" e o roteiro descarrilava. A confirmação ganha (Isso mesmo.); a
// pergunta de escolha (com "ou") continua indo para a reação do bloco.
test('ciclos 14/12 (f01, f08, e06): confirmação que cita o bloco recebe "Isso mesmo.", não a resposta do bloco', async () => {
  for (const [arquivo, confirma, escolha, bloco] of [
    ['f08-blocos-numericos.json', 'Gustavo Neri, para o bloco dois cento e um, certo?', 'É no bloco um ou no bloco dois?', 'Bloco dois.'],
    ['f01-bloco-letra-com-cortesia.json', 'Carlos Mendes, para o bloco A cento e seis, certo?', 'É no bloco A ou no bloco B?', 'Bloco A, moço.'],
    ['e06-bloco-nao-entendido-letra-com-palavra.json', 'Carla Mendes, para o bloco A cento e seis, certo?', 'É no bloco A ou no bloco B?', 'Bloco quatro.'],
  ]) {
    const [c] = await lerCenarios(path.join(PASTA, arquivo));
    const r = criarRoteiro(c);
    assert.equal(r.proxima(confirma)?.texto, 'Isso mesmo.', arquivo);
    assert.equal(r.proxima(escolha)?.texto, bloco, arquivo);
  }
});

test('22/12: quando a IA diz que não ouviu, a pessoa responde de novo mesmo com a reação já gasta', async () => {
  const c = await prepararCenario({ nome: 'r', reacoes: [{ se: 'nome', diga: 'Edson.' }] });
  const r = criarRoteiro(c);
  assert.equal(r.proxima('Qual o seu nome completo?').texto, 'Edson.');
  assert.equal(r.proxima('Qual o seu nome completo?'), null);
  assert.equal(r.proxima('Não consegui ouvir. Qual o seu nome completo?').texto, 'Edson.');
  assert.equal(r.proxima('Não consegui ouvir. Qual o seu nome completo?'), null);
});
