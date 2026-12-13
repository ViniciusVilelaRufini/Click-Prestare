// Integração dos desencontros (12/12): as interações entre as frentes (executor × API, silêncio × contagem
// do consentimento, fim da chamada × espera do morador) e os casos que faltavam da auditoria de cobertura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarExecutor, FERRAMENTAS } from '../src/ia/ferramentas.js';
import { montarPrompt, PERGUNTA_ROSTO } from '../src/ia/prompt.js';
import { rostoNaFala, idadeNaFala } from '../src/ia/consentimento.js';
import { ORIENTACAO_OUTRA_UNIDADE, ORIENTACAO_OUTRO_PORTAO } from '../deploy/sintetico/logica-api/unidade-falada.js';
import { ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE } from '../deploy/sintetico/logica-api/morador-falado.js';
import { apiFalsa, comCadastro, conversando, tirarFoto, despediuPorSilencio, sistemas, ultimoSistema, silencio, CONTEXTO } from './apoio/agente-teste.js';

const CPF_POR_EXTENSO = 'Quinhentos e vinte e nove, novecentos e oitenta e dois, duzentos e quarenta e sete, vinte e cinco';

// ------------------------------------------------------------ documento: um teto só, o executor não barra o extenso

test('integração: o CPF por extenso (mais de 50 caracteres) chega à API, que normaliza; acima de 120 é inválido com o campo', async () => {
  assert.ok(CPF_POR_EXTENSO.length > 50 && CPF_POR_EXTENSO.length <= 120);
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: CPF_POR_EXTENSO, documento_tipo: 'cpf', consentimento_rosto: false });
  assert.equal(r.ok, true);
  assert.equal(api.de('iaPedido')[0][2].documento, CPF_POR_EXTENSO);
  await ex('esperados_hoje', { nome_visitante: 'Ana Lima', documento: CPF_POR_EXTENSO, documento_tipo: 'cpf' });
  assert.equal(api.de('iaEsperado')[0][3].documento, CPF_POR_EXTENSO);
  const longo = await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: 'x'.repeat(121), consentimento_rosto: false });
  assert.deepEqual([longo.erro, longo.campo], ['argumentos_invalidos', 'documento']);
  const avisar = FERRAMENTAS.find((f) => f.name === 'avisar_morador');
  assert.equal(avisar.inputSchema.properties.documento.maxLength, 120);
});

test('integração: o seguir_sem_documento da API chega à IA (esperados_hoje e avisar_morador), com o convite conferido pelo nome', async () => {
  const api = apiFalsa({
    async iaEsperado(id, nome, extra) { api.chamadas.push(['iaEsperado', id, nome, extra]); return { esperado: 'convite', seguir_sem_documento: true }; },
    async iaPedido(id, p) { api.chamadas.push(['iaPedido', id, p]); return { ok: true, estado: 'pendente', seguir_sem_documento: true }; },
  });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const e = await ex('esperados_hoje', { nome_visitante: 'Ana Lima', documento: '123', documento_tipo: 'cpf' });
  assert.equal(e.esperado, 'convite', 'o convite fica');
  assert.equal(e.seguir_sem_documento, true);
  assert.match(e.instrucao, /não peça de novo/);
  assert.equal(api.de('iaEsperado').length, 1, 'a API já seguiu sem o documento: o executor não repete');
  const a = await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '123', documento_tipo: 'cpf', consentimento_rosto: false });
  assert.deepEqual([a.ok, a.seguir_sem_documento], [true, true]);
  assert.equal(api.de('iaPedido').length, 1);
});

test('integração: o prompt manda seguir o resultado do seguir_sem_documento (não "visita comum") e passaporte com letras', () => {
  const p = montarPrompt(CONTEXTO);
  assert.match(p, /seguir_sem_documento \(2ª vez\), o documento ficou de fora/);
  assert.doesNotMatch(p, /chame avisar_morador como visita comum e não mencione convite/);
  assert.doesNotMatch(p, /Passe o documento só com algarismos/);
  assert.match(p, /passaporte, RNM e outro documento estrangeiro vão com as letras/);
});

// ------------------------------------------------------------ argumentos_invalidos: campo, teto e saída

test('integração: argumentos_invalidos vem com o campo; da 2ª vez da mesma ferramenta, com a saída; o enum com acento vale', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const base = { nome: 'Ana Lima', motivo: 'visita', consentimento_rosto: false };
  const r1 = await ex('avisar_morador', { ...base, tipo: 'abrir' });
  assert.deepEqual(r1, { erro: 'argumentos_invalidos', campo: 'tipo' });
  const r2 = await ex('avisar_morador', { ...base, tipo: 'abrir' });
  assert.equal(r2.campo, 'tipo');
  assert.match(r2.orientacao, /só com nome, motivo e tipo/);
  // A saída é possível: o aviso mínimo vai à API.
  assert.equal((await ex('avisar_morador', { ...base, tipo: 'visita' })).ok, true);
  // "serviço", "Visita", "CPF": a forma com acento ou maiúscula vale como o enum do contrato.
  await ex('avisar_morador', { ...base, tipo: 'Serviço', documento: '52998224725', documento_tipo: 'CPF' });
  assert.deepEqual([api.de('iaPedido')[1][2].tipo, api.de('iaPedido')[1][2].documento_tipo], ['servico', 'cpf']);
  assert.equal((await ex('encerrar', { resumo: 'ok', classificacao: 'Normal' })).ok, true);
  // Outra ferramenta sem saída própria: não chamar de novo.
  await ex('perguntar_condominio', { pergunta: 1 });
  assert.match((await ex('perguntar_condominio', { pergunta: 1 })).orientacao, /Não chame esta ferramenta de novo/);
  assert.match(montarPrompt(CONTEXTO), /Se responder argumentos_invalidos, corrija o campo e chame de novo; se vier orientacao, siga a orientacao/);
});

// ------------------------------------------------------------ orientação do identificar_unidade cortada na palavra

test('integração: a orientação do identificar_unidade cabe em 240 e, se passar, é cortada no fim de uma palavra', async () => {
  // As orientações da API (geradas da fonte .ts) cabem inteiras.
  for (const o of [ORIENTACAO_OUTRA_UNIDADE, ORIENTACAO_OUTRO_PORTAO, ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE]) assert.ok(o.length <= 240, o);
  const longa = `${'Peça o bloco e o número do apartamento '.repeat(8)}fim`;
  const api = apiFalsa({ async iaUnidade() { return { encontrada: false, orientacao: longa }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('identificar_unidade', { texto: '999' });
  assert.ok(r.orientacao.length <= 240, String(r.orientacao.length));
  assert.match(r.orientacao, /apartamento…$|bloco…$|número…$|Peça…$|o…$|e…$|do…$/);
  assert.ok(longa.startsWith(r.orientacao.slice(0, -1)), 'o corte é um prefixo do texto, sem palavra pela metade');
  assert.ok(longa[r.orientacao.length - 1] === ' ', 'o corte cai num espaço');
});

// ------------------------------------------------------------ ja_autorizado (sim-nao#11)

test('integração: chamar_responsavel com ja_autorizado da API volta com a orientação de dizer que a entrada foi autorizada', async () => {
  const api = apiFalsa({ async iaResponsavel() { return { ok: false, motivo: 'ja_autorizado' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('chamar_responsavel', { motivo: 'sem_resposta', nome: 'Ana Lima' });
  assert.deepEqual([r.ok, r.motivo], [false, 'ja_autorizado']);
  assert.match(r.orientacao, /já autorizou/);
  assert.match(montarPrompt({ ...CONTEXTO, responsavel_sem_resposta: true }), /Se vier ja_autorizado, o morador já autorizou/);
});

// ------------------------------------------------------------ rosto: a instrução antes do "?" (sim-nao#7)

test('integração: a pergunta do rosto termina no "?" (a instrução vem antes) e continua reconhecida', () => {
  assert.match(PERGUNTA_ROSTO, /^Responda sim ou não: .*\?$/);
  const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'Pode.' }];
  assert.deepEqual([rostoNaFala(t).perguntas, rostoNaFala(t).avaliacao], [1, 'sim']);
  // A frase antiga (transcrições guardadas) também.
  const velha = [{ papel: 'ia', texto: 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.' }, { papel: 'visitante', texto: 'Sim.' }];
  assert.equal(rostoNaFala(velha).avaliacao, 'sim');
});

// ------------------------------------------------------------ silêncio × contagem do consentimento

test('integração: a pergunta repetida pelo silêncio (sem fala do visitante) não gasta a chance da resposta ambígua', () => {
  const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'Tá.' }];
  assert.deepEqual([rostoNaFala(t).perguntas, rostoNaFala(t).avaliacao], [1, 'ambigua']);
  const i = [{ papel: 'ia', texto: 'Você tem 18 anos ou mais?' }, { papel: 'ia', texto: 'Você tem 18 anos ou mais?' }, { papel: 'visitante', texto: 'Hã, tá.' }];
  assert.equal(idadeNaFala(i).perguntas, 1);
  // Com resposta entre as duas, conta como sempre.
  const duas = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'Tá.' }, { papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'Tá.' }];
  assert.equal(rostoNaFala(duas).perguntas, 2);
});

test('integração: no agente, a re-pergunta do silêncio ao rosto e a dúvida depois ainda ganham a repetição antes de seguir sem rosto', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa(PERGUNTA_ROSTO, 3000);
  await t.tempo.avancar(3500 + 16_000); // calado: o silêncio manda repetir a pergunta
  assert.match(ultimoSistema(t), /Repita a pergunta uma vez/);
  t.motor.falarIa(PERGUNTA_ROSTO, 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Tá.');
  const r = await tirarFoto(t);
  assert.equal(r.motivo, 'consentimento_nao_claro', JSON.stringify(r));
  assert.equal(t.api.de('iaFoto').length, 0);
});

// ------------------------------------------------------------ fim da chamada × espera do morador

test('integração: com o pedido pendente perto do fim, o silêncio não promete esperar; antes disso, segue aguardando sem despedir', async () => {
  const t = await conversando();
  await comCadastro(t);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
  t.motor.falarIa('Avisei o morador, aguarde a resposta.', 2000);
  let rodadas = 0;
  while (!/perto do fim/.test(ultimoSistema(t)) && rodadas < 8) {
    await t.tempo.avancar(47_000);
    rodadas += 1;
    if (/continua aguardando a resposta do morador/.test(ultimoSistema(t))) t.motor.falarIa('Sigo aguardando a resposta do morador.', 2000);
  }
  assert.ok(rodadas >= 2, 'enquanto a chamada pode continuar, a IA segue aguardando');
  assert.match(ultimoSistema(t), /ainda pode autorizar pelo aplicativo; não diga que vai continuar aguardando/);
  assert.equal(despediuPorSilencio(t), false);
  // O aviso de meio minuto, com o pedido pendente, não desmente o aviso ao morador.
  assert.ok(sistemas(t).some((x) => /Falta meio minuto\. O morador ainda não respondeu: diga que ele ainda pode autorizar pelo aplicativo/.test(x)));
  const lista = sistemas(t);
  const meioMinuto = lista.findIndex((x) => /Falta meio minuto/.test(x));
  assert.ok(lista.slice(meioMinuto).every((x) => !/continua aguardando/.test(x)), 'depois do aviso do fim, nunca "continuo aguardando"');
});

// ------------------------------------------------------------ prompt: os casos de gravidade média que faltavam

test('integração: prompt — morador sem acesso não vira visita; policial sem urgência não é emergência; unidade dita depois do nome; escolha do bloco', () => {
  const p = montarPrompt({ ...CONTEXTO, tipo: 'facial_portaria', unidade: null });
  assert.match(p, /Quem diz que mora no condomínio e não consegue entrar não é visita: sem cadastro nem rosto; oriente abrir pelo aplicativo/);
  assert.match(p, /chamar_responsavel com motivo condominio e resumo "morador sem acesso"/);
  assert.match(p, /Policial que vem visitar ou entregar algo, sem urgência, é atendimento comum/);
  assert.match(p, /a não ser que a pessoa diga depois o bloco e o apartamento \(aí chame com o texto\)/);
  assert.match(p, /"É no bloco A ou no bloco B\?"; "no A" é a resposta/);
  // Baixa gravidade, triviais: a espera do morador sem inventar presença; o nome de quem está no portão.
  assert.match(p, /"O morador foi avisado pelo aplicativo; assim que ele responder, eu te falo\."/);
  assert.match(p, /o nome é sempre o de quem está no portão, mesmo que o convite esteja no nome de outra pessoa/);
});
