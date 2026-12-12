// Desencontros da conversa (varredura de 12/12): a resposta natural do visitante e o que a portaria
// virtual aceita, e os tempos da conversa (silêncio, cobranças R1/R2, ferramentas repetidas).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarExecutor } from '../src/ia/ferramentas.js';
import { montarPrompt, FALA_PELO_NOME } from '../src/ia/prompt.js';
import {
  apiFalsa, cobrancas, comCadastro, conversando, despediuPorSilencio, relatorioDoFim, silencio, sistemas, ultimoSistema, CONTEXTO,
} from './apoio/agente-teste.js';

// ------------------------------------------------------------ (e) a mesma ferramenta duas vezes no turno

test('12/12 (sintético): a mesma ferramenta com os mesmos argumentos, ainda em curso, vai uma vez à API e as duas recebem o mesmo resultado', async () => {
  const t = await conversando();
  const [a, b] = await Promise.all([
    t.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'Vinícius', texto: 'bloco B' }),
    // A ordem dos argumentos não muda a chamada.
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B', nome_morador: 'Vinícius' }),
  ]);
  assert.deepEqual(a, b);
  assert.equal(t.api.de('iaUnidade').length, 1);
  // Com outros argumentos, são duas chamadas.
  await Promise.all([
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 12' }),
    t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 13' }),
  ]);
  assert.equal(t.api.de('iaUnidade').length, 3);
  // Depois da resposta, a mesma chamada de novo é outra rodada (ex.: tirar_foto depois de "de_lado").
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco B 12' });
  assert.equal(t.api.de('iaUnidade').length, 4);
  const fim = await relatorioDoFim(t);
  assert.equal(fim.metricas.ferramentas.identificar_unidade, 4, 'a repetida em curso não conta como uso');
});

test('12/12: o avisar_morador repetido no mesmo turno cria um pedido só (sem o pedido_pendente da cópia)', async () => {
  const t = await conversando();
  const args = { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false };
  const [a, b] = await Promise.all([
    t.motor.chamarFerramenta('avisar_morador', args),
    t.motor.chamarFerramenta('avisar_morador', { ...args }),
  ]);
  assert.deepEqual(a, { ok: true, estado: 'pendente' });
  assert.deepEqual(b, a);
  assert.equal(t.api.de('iaPedido').length, 1);
});

// ------------------------------------------------------------ (i) avisar_morador com o pedido já no ar

test('12/12: pedido_pendente no avisar_morador diz que o morador já foi avisado e que segue aguardando (nunca "não consegui")', async () => {
  const api = apiFalsa({ async iaPedido() { return { ok: false, motivo: 'pedido_pendente' }; } });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const r = await ex('avisar_morador', { nome: 'Karla Souza', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'pedido_pendente');
  assert.match(r.orientacao, /já foi avisado/);
  assert.match(r.orientacao, /aguardando/);
  assert.doesNotMatch(r.orientacao, /QR Code|PIN/);
  // O prompt tira o pedido_pendente do "não deu certo" (que manda dizer "não foi possível falar com o morador").
  const regra = montarPrompt(CONTEXTO).split('\n').find((l) => l.startsWith('- Se avisar_morador não der certo'));
  assert.match(regra, /pedido_pendente/);
  assert.match(montarPrompt(CONTEXTO), /pedido_pendente[^\n]*já foi avisado/);
});

// ------------------------------------------------------------ (a) silêncio

const PEDE_TEMPO_EXEMPLOS = [
  'Peraí, deixa eu pegar o RG aqui na carteira.',
  'Espera aí que o documento tá no carro.',
  'Um minutinho, moça, vou ver no aplicativo.',
  'Só um momento.',
  'Pera, deixa eu olhar o número no pedido.',
  'Tô procurando aqui, só um segundo.',
  'Vou pegar o documento.',
  'Vou ver no app.',
  'Hum... deixa eu lembrar...',
  'Um instantinho, tô olhando aqui no zap.',
  'Aguarde, por favor.',
  'Estou procurando o documento.',
  'Calma aí, deixa eu achar.',
  'Segura aí, moça, vou conferir aqui.',
];

test('(a) quem pede um tempo ("peraí", "um minuto", "vou ver no app") ganha a janela maior: nada aos 20 s', async () => {
  for (const fala of PEDE_TEMPO_EXEMPLOS) {
    const t = await conversando();
    t.motor.falarIa('Para qual unidade?', 1000);
    await t.tempo.avancar(1500);
    t.motor.falarUsuario(fala);
    t.motor.falarIa('Claro, fico aguardando.', 1200);
    await t.tempo.avancar(1200 + 20_000);
    assert.equal(sistemas(t).length, 1, `${fala}: só a abertura aos 20 s (${sistemas(t).join(' | ')})`);
  }
  // Controle: resposta comum segue com o silêncio de 15 s.
  for (const fala of ['Ana Lima.', 'Vim ver minha mãe, ela me espera.']) {
    const t = await conversando();
    t.motor.falarUsuario(fala);
    t.motor.falarIa('Certo.', 1000);
    await t.tempo.avancar(1000 + 16_000);
    assert.ok(despediuPorSilencio(t), fala);
  }
});

test('(a) quem pediu um tempo e não voltou ouve um aviso gentil antes da despedida', async () => {
  const t = await conversando();
  t.motor.falarIa('Para qual unidade?', 1000);
  await t.tempo.avancar(1500);
  t.motor.falarUsuario('Peraí, deixa eu ver no WhatsApp o número do apartamento.');
  t.motor.falarIa('Claro, fico aguardando.', 1200);
  await t.tempo.avancar(1200 + 44_000);
  assert.equal(sistemas(t).length, 1, 'nada antes dos 45 s');
  await t.tempo.avancar(1500);
  assert.match(ultimoSistema(t), /Estou aguardando, pode falar quando estiver pronto\./);
  assert.equal(despediuPorSilencio(t), false);
  t.motor.falarIa('Estou aguardando, pode falar quando estiver pronto.', 2500);
  await t.tempo.avancar(2500 + 16_000);
  assert.ok(despediuPorSilencio(t), 'depois do aviso gentil, o silêncio despede');
});

test('(a) silêncio depois de pedir o documento, o rosto ou a idade: pergunta de novo uma vez; com o cadastro feito, segue sem o dado e avisa o morador', async () => {
  const perguntas = {
    documento: 'Se quiser, diga o número do seu CPF ou RG.',
    rosto: 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.',
    idade: 'Você tem 18 anos ou mais?',
  };
  for (const [dado, pergunta] of Object.entries(perguntas)) {
    const t = await conversando();
    await comCadastro(t);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.equal(despediuPorSilencio(t), false, dado);
    assert.match(ultimoSistema(t), /Repita a pergunta uma vez/, dado);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.equal(despediuPorSilencio(t), false, `${dado}: nunca encerra por falta dessa resposta`);
    assert.match(ultimoSistema(t), /avisar_morador/, dado);
    assert.match(ultimoSistema(t), dado === 'documento' ? /sem o documento/ : /consentimento_rosto falso/, dado);
    // A IA avisa e a espera do pedido não despede (ver abaixo).
    assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
    t.motor.falarIa('Avisei o morador, aguarde a resposta.', 2000);
    await t.tempo.avancar(2000 + 50_000);
    assert.equal(despediuPorSilencio(t), false, `${dado}: pedido pendente`);
  }
});

test('(a) silêncio depois da pergunta do documento sem o cadastro feito: pergunta de novo uma vez e depois despede', async () => {
  const t = await conversando({ ctx: { tipo: 'facial_portaria', unidade: null } });
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.', 3000);
  await t.tempo.avancar(3000 + 16_000);
  assert.match(ultimoSistema(t), /Repita a pergunta uma vez/);
  t.motor.falarIa('Se quiser, diga o número do seu CPF ou RG.', 3000);
  await t.tempo.avancar(3000 + 16_000);
  assert.ok(despediuPorSilencio(t));
});

test('(a) com o pedido pendente, o silêncio nunca despede: a IA diz que segue aguardando e a autorização que chega depois vai ao visitante', async () => {
  const t = await conversando();
  await comCadastro(t);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
  t.motor.falarIa('Avisei o morador, aguarde a resposta.', 2000);
  await t.tempo.avancar(35_000);
  // C17 da API: "ela pode esperar mais um pouco".
  t.agente.aviso('O morador ainda não respondeu pelo aplicativo. Diga isso e que ele ainda pode responder; ela pode esperar mais um pouco. Se ela não quiser esperar, despeça-se.');
  t.motor.falarIa('Ele ainda pode responder. Você pode esperar?', 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Posso, eu espero sim.');
  t.motor.falarIa('Certo, aguarde.', 1000);
  for (let i = 0; i < 4; i += 1) {
    await t.tempo.avancar(47_000);
    assert.match(ultimoSistema(t), /continua aguardando a resposta do morador/, `rodada ${i + 1}`);
    t.motor.falarIa('Sigo aguardando a resposta do morador.', 2000);
  }
  assert.equal(sistemas(t).filter((x) => /continua aguardando a resposta do morador/.test(x)).length, 4);
  assert.equal(despediuPorSilencio(t), false);
  assert.deepEqual(t.terminos, []);
  t.agente.aviso('O morador autorizou e o portão foi aberto.');
  assert.equal(ultimoSistema(t), '[sistema] O morador autorizou e o portão foi aberto.');
  // Respondido o pedido, o silêncio normal volta.
  t.motor.falarIa('O morador autorizou, pode entrar.', 2000);
  await t.tempo.avancar(4000 + 16_000);
  assert.ok(despediuPorSilencio(t));
});

test('(a) quem volta a falar depois da ordem de despedida é atendido: o modelo é avisado e a despedida em curso não encerra', async () => {
  // Volta antes de a IA chamar encerrar.
  let t = await conversando();
  t.motor.falarIa('Para qual unidade?', 1000);
  await t.tempo.avancar(1000 + 16_000);
  assert.ok(despediuPorSilencio(t));
  t.motor.falarUsuario('Achei, é o 106 do bloco B.');
  assert.match(ultimoSistema(t), /voltou a falar/);
  await t.tempo.avancar(10_000);
  assert.deepEqual(t.terminos, []);
  // Volta com a despedida já em curso (a IA disse tchau e chamou encerrar).
  t = await conversando();
  t.motor.falarIa('Para qual unidade?', 1000);
  await t.tempo.avancar(1000 + 16_000);
  t.motor.falarIa('Como você não respondeu, vou encerrar. Até logo.', 2000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Sem resposta.', classificacao: 'normal' }), { ok: true });
  await t.tempo.avancar(1000);
  t.motor.falarUsuario('Não, espera, eu tô aqui! É o 106.');
  assert.match(ultimoSistema(t), /voltou a falar/);
  await t.tempo.avancar(12_000);
  assert.deepEqual(t.terminos, [], 'a despedida foi desfeita');
  // A conversa segue; a despedida seguinte encerra normalmente.
  t.motor.falarIa('Certo, para o 106. Qual o seu nome completo?', 2000);
  t.motor.falarUsuario('Ana Lima, mas já vou embora, tchau.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Desistiu.', classificacao: 'normal' }), { ok: true });
  await t.tempo.avancar(5000);
  assert.deepEqual(t.terminos, [{ motivo: 'ia', resultado: 'atendida_ia' }]);
});

// ------------------------------------------------------------ (j) a idade em anos chega à API

test('(j) a idade em anos dita ("tenho 25") vai na prova do pedido; fora de 18–120 ou não inteira, não vai', async () => {
  const t = await conversando();
  t.motor.falarIa('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
  t.motor.falarUsuario('sim, pode');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('tenho 25');
  await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
  assert.equal(t.api.de('iaPedido')[0][2].prova_consentimento.idade_anos, 25);
  // O executor só deixa passar o inteiro da faixa da API.
  const base = { versao: 'v1', rosto: 'sim', idade: 'tenho' };
  for (const [anos, esperado] of [[35, 35], [18, 18], [120, 120], [17, undefined], [121, undefined], [35.5, undefined], ['35', undefined], [null, undefined]]) {
    const api = apiFalsa();
    const ex = criarExecutor({ api, idChamada: 1, log: silencio });
    await ex('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true, prova_consentimento: { ...base, idade_anos: anos } });
    assert.equal(api.de('iaPedido')[0][2].prova_consentimento.idade_anos, esperado, String(anos));
  }
});

// ------------------------------------------------------------ (b) a promessa do aviso no começo do cadastro

test('(b) "vou avisar o morador" seguido de pergunta (o cadastro começando) não arma a cobrança R1 de 8 s', async () => {
  const roteiros = {
    'abertura numa fala': async (t) => {
      t.motor.falarIa('Boa tarde. A unidade A 106 não atendeu, mas vou avisar o morador pelo aplicativo. Qual é o seu nome completo?', 4000);
    },
    'abertura em dois pedaços': async (t) => {
      t.motor.falarIa('Boa tarde. A unidade A 106 não atendeu, mas vou avisar o morador pelo aplicativo.', 3000);
      t.motor.falarIa('Qual é o seu nome completo?', 1000);
    },
    'promessa + pergunta do rosto': async (t) => {
      t.motor.falarIa(`Certo, vou avisar o morador. ${'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.'}`, 5000);
    },
    'pedido de dado sem "?"': async (t) => {
      t.motor.falarIa('Entendi. Vou avisar o morador, só preciso do seu nome completo.', 3000);
    },
  };
  for (const [nome, abrir] of Object.entries(roteiros)) {
    const t = await conversando();
    await abrir(t);
    await t.tempo.avancar(5000);
    t.motor.falarUsuario('André.');
    t.motor.falarIa('E o seu sobrenome?', 1000);
    await t.tempo.avancar(2500);
    t.motor.falarUsuario('Cardoso.');
    t.motor.falarIa('André Cardoso, certo?', 1500);
    await t.tempo.avancar(6000);
    assert.equal(cobrancas(t), 0, nome);
  }
});

test('(b) caminho pelo nome do morador: a frase da API e o "vou avisar" seguido do cadastro não cobram; a ferramenta do cadastro também tira a cobrança', async () => {
  const api = apiFalsa({
    async iaUnidade() { return { encontrada: true, rotulo: 'pelo nome', diga: FALA_PELO_NOME }; },
  });
  const t = await conversando({ api, ctx: { tipo: 'facial_portaria', unidade: null } });
  t.motor.falarUsuario('É para a Mariana Albuquerque.');
  await t.motor.chamarFerramenta('identificar_unidade', { nome_morador: 'Mariana Albuquerque' });
  t.motor.falarIa(FALA_PELO_NOME, 3000);
  t.motor.falarIa('Certo, vou avisar o morador.', 1500);
  await t.tempo.avancar(4000);
  // O cadastro anda pela ferramenta (sem "?" na fala da IA).
  await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Carlos Souza', tipo: 'visita' });
  await t.tempo.avancar(10_000);
  assert.equal(cobrancas(t), 0);
});

test('(b) a cobrança da promessa continua para quem prometeu e parou, e a da afirmação continua', async () => {
  let t = await conversando();
  t.motor.falarIa('Aguarde um instante, vou avisar o morador.', 2000);
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t), 1, 'promessa e silêncio');
  t = await conversando();
  t.motor.falarIa('Certo, vou avisar o morador. Aguarde um instante.', 2000);
  t.motor.falarUsuario('Tá bom, obrigado.');
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t), 1, 'promessa e "tá bom"');
  t = await conversando();
  t.motor.falarIa('Pronto, avisei o morador. Quer deixar algum recado?', 2000);
  await t.tempo.avancar(4000);
  assert.equal(cobrancas(t), 1, 'afirmação falsa com pergunta');
  // Coleta com a promessa no começo e a promessa final sem pergunta: exatamente uma.
  t = await conversando();
  t.motor.falarIa('A unidade A 106 não atendeu, mas vou avisar o morador pelo aplicativo.', 3000);
  t.motor.falarIa('Qual é o seu nome completo?', 1000);
  await t.tempo.avancar(5000);
  t.motor.falarUsuario('André Cardoso.');
  t.motor.falarIa('André Cardoso, certo?', 1500);
  await t.tempo.avancar(4500);
  t.motor.falarUsuario('Isso.');
  assert.equal(cobrancas(t), 0, 'nada durante a coleta');
  t.motor.falarIa('Obrigada. Vou avisar o morador, aguarde.', 2000);
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t), 1, 'só a promessa final cobra');
});

// ------------------------------------------------------------ (h) "Você fala português?" sozinha

test('(h) a dúvida de língua manda perguntar "Você fala português?" numa pergunta sozinha e esperar a resposta (sem emendar o atendimento)', async () => {
  const t = await conversando();
  t.motor.falarUsuario('Hi, good evening, I am here to visit my friend');
  await t.tempo.avancar(100);
  const duvida = sistemas(t).find((x) => x.includes('Você fala português?'));
  assert.ok(duvida, sistemas(t).join(' | '));
  assert.match(duvida, /pergunta sozinha/);
  assert.match(duvida, /espere a resposta/);
  assert.doesNotMatch(duvida, /continue o atendimento normal/);
});

// ------------------------------------------------------------ (k) quem já disse a idade não é perguntado de novo

const ROSTO = 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.';
const AVISO_COM_ROSTO = { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true };

test('(k) a idade dita junto do sim ao rosto ("Pode, tenho 35 anos") vale: a foto segue sem perguntar a idade e o pedido leva a maioridade', async () => {
  for (const [fala, anos] of [['Pode, tenho 35 anos.', 35], ['Autorizo, tenho quarenta.', 40], ['Claro, já tenho 60 anos, pode tirar.', 60], ['Sim, sou maior de idade.', undefined]]) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario(fala);
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.notEqual(r.motivo, 'idade_nao_clara', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 1, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    const corpo = t.api.de('iaPedido')[0][2];
    assert.deepEqual([corpo.consentimento_rosto, corpo.maior_idade], [true, true], fala);
    assert.equal(corpo.prova_consentimento.idade_anos, anos, fala);
    assert.ok(corpo.prova_consentimento.idade.length > 0, fala);
  }
});

test('(k) a idade respondida a uma pergunta com outra frase ("Você tem mais de 18?" → "Tenho trinta.") vale', async () => {
  for (const pergunta of ['Você tem mais de 18?', 'Você tem dezoito ou mais?', 'E você é maior de idade?']) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario('Sim, pode.');
    t.motor.falarIa(pergunta);
    t.motor.falarUsuario('Tenho trinta.');
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.notEqual(r.motivo, 'idade_nao_clara', `${pergunta}: ${JSON.stringify(r)}`);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    assert.equal(t.api.de('iaPedido')[0][2].maior_idade, true, pergunta);
  }
});

test('(k) menor dita junto do sim ao rosto nunca tem foto; número que não é idade não conta como idade', async () => {
  for (const fala of ['Pode, tenho 16.', 'Sim, pode. Tenho 15 anos.', 'Sim, tenho dezessete anos.']) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario(fala);
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.equal(r.ok, false, fala);
    assert.equal(r.motivo, 'sem_idade', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 0, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    assert.equal(t.api.de('iaPedido')[0][2].maior_idade, false, fala);
  }
  // Sem idade dita: a pergunta da idade continua (o CPF e os minutos não são idade).
  for (const fala of ['Sim, pode, o final do CPF é 488 52.', 'Pode, tenho 20 minutos só.', 'Pode, moro aqui há 20 anos.', 'Sim, pode.']) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario(fala);
    const r = await t.motor.chamarFerramenta('tirar_foto', {});
    assert.equal(r.motivo, 'idade_nao_clara', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 0, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    assert.equal(t.api.de('iaPedido')[0][2].maior_idade, false, fala);
  }
});

// ------------------------------------------------------------ (d) tetos com saída: documento

test('(d) avisar_morador com documento_invalido tem teto: na 2ª vez o aviso sai sem o documento (e a 1ª não gasta o uso)', async () => {
  const pedidos = [];
  const api = apiFalsa({
    async iaPedido(_id, p) {
      pedidos.push(p);
      return p.documento ? { ok: false, motivo: 'documento_invalido' } : { ok: true, estado: 'pendente' };
    },
  });
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  const args = { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '4534664885', documento_tipo: 'cpf', consentimento_rosto: false };
  assert.deepEqual(await ex('avisar_morador', args), { ok: false, motivo: 'documento_invalido' });
  const r = await ex('avisar_morador', { ...args, documento: '45346648852' });
  assert.equal(r.ok, true);
  assert.equal(r.seguir_sem_documento, true);
  assert.match(r.instrucao, /sem documento/);
  assert.equal(pedidos.length, 3);
  assert.equal('documento' in pedidos[2], false);
  assert.equal('documento_tipo' in pedidos[2], false);
  // O documento_invalido do esperados_hoje conta no mesmo teto.
  const api2 = apiFalsa({
    async iaEsperado() { return { esperado: 'documento_invalido' }; },
    async iaPedido(_id, p) { pedidos.push(p); return p.documento ? { ok: false, motivo: 'documento_invalido' } : { ok: true, estado: 'pendente' }; },
  });
  const ex2 = criarExecutor({ api: api2, idChamada: 2, log: silencio });
  await ex2('esperados_hoje', { nome_visitante: 'Ana Lima', documento: '4534664885', documento_tipo: 'cpf', tipo: 'visita' });
  const r2 = await ex2('avisar_morador', args);
  assert.equal(r2.ok, true);
  assert.equal(r2.seguir_sem_documento, true);
  // Documento inválido sem fim nunca chega ao "limite" com o aviso por fazer.
  const api3 = apiFalsa({ async iaPedido(_id, p) { return p.documento ? { ok: false, motivo: 'documento_invalido' } : { ok: true, estado: 'pendente' }; } });
  const ex3 = criarExecutor({ api: api3, idChamada: 3, limites: { avisar_morador: 2 }, log: silencio });
  await ex3('avisar_morador', args);
  assert.equal((await ex3('avisar_morador', args)).ok, true, 'a 1ª recusa não gastou o uso');
});

test('(d) o documento_invalido no avisar_morador não desliga as redes do aviso (nenhum pedido foi criado)', async () => {
  const api = apiFalsa({ async iaPedido(id, p) { return { ok: false, motivo: 'documento_invalido' }; } });
  const t = await conversando({ api });
  await comCadastro(t);
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', documento: '4534664885', documento_tipo: 'cpf', consentimento_rosto: false });
  assert.equal(r.motivo, 'documento_invalido');
  t.motor.falarUsuario('Ah, deixa eu ver o número de novo.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});
