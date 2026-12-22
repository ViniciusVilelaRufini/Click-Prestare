// Desencontros da conversa (varredura de 12/12): a resposta natural do visitante e o que a portaria
// virtual aceita, e os tempos da conversa (silêncio, cobranças R1/R2, ferramentas repetidas).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarExecutor, FERRAMENTAS } from '../src/ia/ferramentas.js';
import { montarPrompt, FALA_PELO_NOME } from '../src/ia/prompt.js';
import { visitanteDesistiu } from '../src/ia/cobranca-aviso.js';
import {
  apiFalsa, cobrancas, comCadastro, tirarFoto, conversando, despediuPorSilencio, relatorioDoFim, silencio, sistemas, ultimoSistema, CONTEXTO,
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
    t.motor.falarIa('Certo, qual o motivo?', 1000);
    await t.tempo.avancar(1000 + 16_000);
    assert.match(ultimoSistema(t), /repita a última pergunta/, fala);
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

const PERGUNTAS_DE_DADO = {
  documento: 'Se quiser, diga o número do seu CPF ou RG.',
  rosto: 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.',
  idade: 'Você tem 18 anos ou mais?',
};

test('(a) silêncio depois de pedir o documento, o rosto ou a idade: pergunta de novo uma vez; com o cadastro feito e a pessoa ainda no portão, segue sem o dado', async () => {
  for (const [dado, pergunta] of Object.entries(PERGUNTAS_DE_DADO)) {
    const t = await conversando();
    await comCadastro(t);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.equal(despediuPorSilencio(t), false, dado);
    assert.match(ultimoSistema(t), /Repita a pergunta uma vez/, dado);
    // Integração 12/12: a pessoa está lá porque FALOU (o pedido de tempo dito à pergunta), não pelo VAD.
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3500);
    t.motor.falarUsuario('Peraí, um minuto.');
    await t.tempo.avancar(46_000);
    assert.match(ultimoSistema(t), /Estou aguardando/, dado);
    t.motor.falarIa('Estou aguardando, pode falar quando estiver pronto.', 2500);
    await t.tempo.avancar(2500 + 16_000);
    assert.match(ultimoSistema(t), /Repita a pergunta uma vez/, dado);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.equal(despediuPorSilencio(t), false, `${dado}: a pessoa está lá`);
    assert.match(ultimoSistema(t), /avisar_morador/, dado);
    // Revisão 12/12: sem o documento, o cadastro segue (motivo, esperados_hoje, rosto), não o aviso direto.
    assert.match(ultimoSistema(t), dado === 'documento' ? /sem o documento: continue o cadastro[^"]*esperados_hoje[^"]*rosto/ : /consentimento_rosto falso/, dado);
    assert.doesNotMatch(ultimoSistema(t), /com o que já tem/, dado);
    // Ciclos 14/12 (revisão final, menor 2): o motivo já foi perguntado antes do documento; não é citado de novo.
    if (dado === 'documento') assert.doesNotMatch(ultimoSistema(t), /motivo/, dado);
    // A IA avisa e a espera do pedido não despede (ver abaixo).
    assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
    t.motor.falarIa('Avisei o morador, aguarde a resposta.', 2000);
    await t.tempo.avancar(2000 + 50_000);
    assert.equal(despediuPorSilencio(t), false, `${dado}: pedido pendente`);
  }
});

test('(a) revisão: quem foi embora depois da pergunta do documento, do rosto ou da idade é despedido como antes (sem pedido ao morador)', async () => {
  for (const [dado, pergunta] of Object.entries(PERGUNTAS_DE_DADO)) {
    const t = await conversando();
    await comCadastro(t);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.match(ultimoSistema(t), /Repita a pergunta uma vez/, dado);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.ok(despediuPorSilencio(t), `${dado}: ${sistemas(t).join(' | ')}`);
    await t.tempo.avancar(9000);
    assert.deepEqual(t.terminos.map((x) => x.motivo), ['silencio'], dado);
    assert.equal(t.api.de('iaPedido').length, 0, dado);
  }
  // Quem pediu um tempo à pergunta ("peraí, vou pegar o documento") ainda conta como presente: segue sem o dado.
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa(PERGUNTAS_DE_DADO.documento, 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Peraí, vou pegar o documento.');
  await t.tempo.avancar(46_000);
  assert.match(ultimoSistema(t), /Estou aguardando/);
  t.motor.falarIa('Estou aguardando, pode falar quando estiver pronto.', 2500);
  await t.tempo.avancar(2500 + 16_000);
  assert.match(ultimoSistema(t), /Repita a pergunta uma vez/);
  t.motor.falarIa(PERGUNTAS_DE_DADO.documento, 3000);
  await t.tempo.avancar(3000 + 16_000);
  assert.equal(despediuPorSilencio(t), false);
  assert.match(ultimoSistema(t), /sem o documento: continue o cadastro/);
});

test('(a) integração: voz do VAD (moto, TV, chuva) depois da pergunta repetida, sem transcrição, não é a pessoa no portão: despede sem avisar o morador', async () => {
  for (const [dado, pergunta] of Object.entries(PERGUNTAS_DE_DADO)) {
    const t = await conversando();
    await comCadastro(t);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(3000 + 16_000);
    assert.match(ultimoSistema(t), /Repita a pergunta uma vez/, dado);
    t.motor.falarIa(pergunta, 3000);
    await t.tempo.avancar(4000);
    for (let i = 0; i < 4 * 3; i += 1) { // 3 s de ruído contínuo acima do limiar
      t.midias[0].fala = t.tempo.relogio();
      await t.tempo.avancar(250);
    }
    await t.tempo.avancar(16_000);
    assert.ok(despediuPorSilencio(t), `${dado}: ${sistemas(t).join(' | ')}`);
    assert.ok(sistemas(t).every((x) => !/avisar_morador|Siga sem/.test(x)), dado);
    await t.tempo.avancar(9000);
    assert.deepEqual(t.terminos.map((x) => x.motivo), ['silencio'], dado);
    assert.equal(t.api.de('iaPedido').length, 0, dado);
  }
});

test('(a) revisão: o pedido feito pelo silêncio, sem a pessoa falar mais nada, não segura a chamada até o teto', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa(PERGUNTAS_DE_DADO.documento, 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Peraí, vou pegar o documento.');
  await t.tempo.avancar(46_000);
  t.motor.falarIa('Estou aguardando, pode falar quando estiver pronto.', 2500);
  await t.tempo.avancar(2500 + 16_000);
  t.motor.falarIa(PERGUNTAS_DE_DADO.documento, 3000);
  await t.tempo.avancar(3000 + 16_000);
  assert.match(ultimoSistema(t), /sem o documento/);
  assert.equal((await t.motor.chamarFerramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false })).ok, true);
  t.motor.falarIa('Avisei o morador, aguarde a resposta.', 2000);
  await t.tempo.avancar(2000 + 46_000);
  assert.match(ultimoSistema(t), /continua aguardando a resposta do morador/);
  assert.equal(despediuPorSilencio(t), false);
  t.motor.falarIa('Sigo aguardando a resposta do morador.', 2000);
  await t.tempo.avancar(2000 + 46_000);
  assert.match(ultimoSistema(t), /morador já foi avisado/);
  assert.match(ultimoSistema(t), /encerre/);
  await t.tempo.avancar(9000);
  assert.deepEqual(t.terminos.map((x) => x.motivo), ['silencio']);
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
  await t.tempo.avancar(1000 + 32_000); // 22/12: 15 s, a pergunta de novo, 15 s
  assert.ok(despediuPorSilencio(t));
  t.motor.falarUsuario('Achei, é o 106 do bloco B.');
  assert.match(ultimoSistema(t), /voltou a falar/);
  await t.tempo.avancar(10_000);
  assert.deepEqual(t.terminos, []);
  // Volta com a despedida já em curso (a IA disse tchau e chamou encerrar).
  t = await conversando();
  t.motor.falarIa('Para qual unidade?', 1000);
  await t.tempo.avancar(1000 + 32_000);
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
  // O cadastro anda pela ferramenta (sem "?" na fala da IA). Ciclos 14/12: com o documento dito, o
  // esperados_hoje não é segurado à espera da pergunta do documento.
  await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Carlos Souza', tipo: 'visita', documento: '52998224725', documento_tipo: 'cpf' });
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
    const r = await tirarFoto(t);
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
    const r = await tirarFoto(t);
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
    const r = await tirarFoto(t);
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
    const r = await tirarFoto(t);
    assert.equal(r.motivo, 'idade_nao_clara', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 0, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    assert.equal(t.api.de('iaPedido')[0][2].maior_idade, false, fala);
  }
});

test('(k) revisão: o aniversário que vem, a idade de outra pessoa e o "tenho sim" não são a idade declarada; menor com "tenho" nunca tem foto', async () => {
  // Menor que diz também outro número (o aniversário que vem, a idade do pai): menor, sem foto nem prova.
  for (const fala of [
    'Pode. Tenho 17, faço 18 anos semana que vem.',
    'Pode, tenho dezessete, vou fazer dezoito anos.',
    'Pode sim, tenho 17, quase 18 anos.',
    'Pode. Tenho 16, vim com meu pai, ele tem 45 anos.',
    // integração (12/12): o aniversário que vem de quem responde é 17 anos (consentimento.js, uma regra só)
    'Pode. Faço 18 anos semana que vem.',
    'Pode, tenho quase dezoito.',
  ]) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario(fala);
    const r = await tirarFoto(t);
    assert.equal(r.motivo, 'sem_idade', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 0, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    const corpo = t.api.de('iaPedido')[0][2];
    assert.equal(corpo.maior_idade, false, fala);
    assert.equal(corpo.prova_consentimento, undefined, fala);
  }
  // Sem a idade em primeira pessoa com número (ou com outro número junto): a IA pergunta a idade.
  for (const fala of [
    'Sim, pode. Eu tenho sim.',
    'Pode, meu pai tem 45 anos.',
    'Pode, tenho 40, vim com meu filho de 15 anos.',
  ]) {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario(fala);
    const r = await tirarFoto(t);
    assert.equal(r.motivo, 'idade_nao_clara', `${fala}: ${JSON.stringify(r)}`);
    assert.equal(t.api.de('iaFoto').length, 0, fala);
  }
});

test('(k) revisão: a resposta a outra pergunta da IA (o CPF terminado em 18) não é a idade; a resposta à pergunta da idade precisa do número', async () => {
  const t = await conversando();
  t.motor.falarIa(ROSTO);
  t.motor.falarUsuario('Sim, pode.');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('Como?');
  assert.equal((await tirarFoto(t)).motivo, 'idade_nao_clara');
  t.motor.falarIa('O seu CPF é 529 982 247 18, certo?');
  t.motor.falarUsuario('Isso, sim.');
  const r = await tirarFoto(t);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(t.api.de('iaFoto').length, 0);
  await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
  const corpo = t.api.de('iaPedido')[0][2];
  assert.equal(corpo.maior_idade, false);
  assert.equal(corpo.prova_consentimento, undefined);
  // Integração (12/12): a pergunta de sim ou não da idade com outra frase é a pergunta da idade
  // (consentimento.js): o "Sim." a ela é o sim; nada barra quem respondeu.
  for (const pergunta of ['Você tem mais de 18?', 'Você tem dezoito ou mais?']) {
    const u = await conversando();
    u.motor.falarIa(ROSTO);
    u.motor.falarUsuario('Sim, pode.');
    u.motor.falarIa(pergunta);
    u.motor.falarUsuario('Sim.');
    assert.deepEqual(await tirarFoto(u), { ok: true }, pergunta);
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

// ------------------------------------------------------------ (c) uma pergunta por vez, só o que falta

const PROMPTS = () => [
  montarPrompt(CONTEXTO),
  montarPrompt({ ...CONTEXTO, tipo: 'facial_portaria', unidade: null, motivo: 'portaria' }),
];

test('(c) prompt: a pergunta do documento não é de sim ou não; o tipo sai do número; "sim" pede o número', () => {
  for (const p of PROMPTS()) {
    assert.match(p, /"Se quiser, diga o número do seu CPF ou RG\."/);
    assert.match(p, /11 dígitos é CPF/);
    assert.match(p, /só pergunte "É CPF ou RG\?" quando não der para saber/);
    assert.match(p, /disser só "sim", peça o número/);
    assert.doesNotMatch(p, /pergunte se é CPF ou RG/);
  }
});

test('(c) prompt: resposta parcial a uma pergunta dupla → pergunta só o que falta, nunca a pergunta inteira', () => {
  for (const p of PROMPTS()) {
    assert.match(p, /pergunte só o que falta \("E o número do apartamento\?"\)/);
    assert.match(p, /nunca repita a pergunta inteira/);
  }
});

// ------------------------------------------------------------ (d) tetos com saída

test('(d) prompt: o novo pedido do nome é o nome completo começando com "meu nome é", nunca só um pedaço, e todo pedido conta no teto de 2', () => {
  for (const p of PROMPTS()) {
    assert.match(p, /"Pode repetir o seu nome completo, começando com meu nome é\?"/);
    assert.match(p, /Nunca peça só o primeiro nome ou só o sobrenome/);
    assert.match(p, /Todo novo pedido do nome \(completar, repetir ou soletrar\) conta: no máximo 2 vezes; depois disso, siga com o nome como entendeu/);
    assert.match(p, /se ela disser uma palavra só de nome, peça o nome completo começando com "meu nome é"/);
    assert.doesNotMatch(p, /peça o sobrenome;|peça para repetir devagar/);
  }
});

test('(d) agente: "Qual o seu primeiro nome?" e "E o seu sobrenome?" contam no teto de 2 pedidos do nome (a conferência não pede uma 3ª vez)', async () => {
  const t = await conversando({ config: { conferirNome: 'ligado' } });
  await comCadastro(t);
  t.motor.falarIa('Qual o seu primeiro nome?');
  t.motor.falarUsuario('Lipe.');
  t.motor.falarIa('E o seu sobrenome?');
  t.motor.falarUsuario('Castro Moura.');
  const r = await t.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Lipe Castro Moura', tipo: 'visita' });
  assert.notEqual(r.motivo, 'confirmar_nome', JSON.stringify(r));
  // Controle: um pedido só ainda deixa a conferência agir.
  const u = await conversando({ config: { conferirNome: 'ligado' } });
  await comCadastro(u);
  u.motor.falarIa('Qual o seu sobrenome?');
  u.motor.falarUsuario('Castro Moura.');
  assert.equal((await u.motor.chamarFerramenta('esperados_hoje', { nome_visitante: 'Lipe Castro Moura', tipo: 'visita' })).motivo, 'confirmar_nome');
});

test('(d) prompt: CPF com dígitos faltando é pedido de novo no máximo 2 vezes; depois, sem documento', () => {
  for (const p of PROMPTS()) {
    assert.match(p, /Se o CPF tiver menos ou mais de 11 dígitos, peça de novo, começando com "meu CPF é", no máximo 2 vezes; depois, siga sem documento/);
    assert.match(p, /Se esperados_hoje ou avisar_morador devolver seguir_sem_documento/);
  }
});

test('(d) prompt: a escolha do bloco tem teto de 2 e saída (nome do morador sem unidade; responsável)', () => {
  const [comUnidade, semUnidade] = PROMPTS();
  for (const p of [comUnidade, semUnidade]) {
    assert.match(p, /no máximo 2 vezes; se ainda não disser ou disser que não sabe, não pergunte de novo/);
    assert.match(p, /ofereça chamar o responsável do condomínio/);
  }
  assert.match(semUnidade, /não sabe, não pergunte de novo: pergunte o nome do morador/);
  assert.doesNotMatch(comUnidade, /pergunte o nome do morador/);
});

test('(d) identificar_unidade no limite traz a saída (o responsável, ou QR Code/PIN)', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, limites: { identificar_unidade: 1 }, log: silencio });
  await ex('identificar_unidade', { texto: 'bloco A 106' });
  const r = await ex('identificar_unidade', { texto: 'bloco A 107' });
  assert.equal(r.erro, 'limite');
  assert.match(r.orientacao, /responsável do condomínio/);
  assert.match(r.orientacao, /QR Code/);
  // O limite da API (429) também.
  const api2 = apiFalsa({ async iaUnidade() { throw Object.assign(new Error('x'), { status: 429 }); } });
  const r2 = await criarExecutor({ api: api2, idChamada: 2, log: silencio })('identificar_unidade', { texto: 'bloco A 106' });
  assert.equal(r2.erro, 'limite');
  assert.match(r2.orientacao, /responsável do condomínio/);
});

// ------------------------------------------------------------ (f) motivo e tipo

test('(f) prompt: motorista de corrida, quem veio buscar alguém e coleta são "outro" (sem documento, rosto nem esperados_hoje); Uber Eats é entrega', () => {
  for (const p of PROMPTS()) {
    const regra = p.split('\n').find((l) => l.startsWith('- Tipo do atendimento'));
    assert.match(regra, /motorista de corrida \(Uber, 99, táxi\) esperando passageiro/);
    assert.match(regra, /quem veio buscar uma pessoa/);
    assert.match(regra, /coleta de pacote/);
    assert.match(regra, /→ outro/);
    assert.match(regra, /Uber Eats/);
    assert.match(regra, /Em outro: sem documento, rosto, idade, foto nem esperados_hoje/);
    assert.match(p, /e em outro: ver Tipo do atendimento/);
  }
  const tipo = FERRAMENTAS.find((f) => f.name === 'avisar_morador').inputSchema.properties.tipo.description;
  assert.match(tipo, /outro \(motorista de corrida/);
});

test('(f) prompt: "é pessoal"/"prefiro não dizer" ao motivo segue sem insistir nem suspeitar', () => {
  for (const p of PROMPTS()) {
    assert.match(p, /se a pessoa não quiser dizer o motivo, não pergunte de novo nem trate como suspeita/);
    assert.match(p, /"não quis informar"/);
  }
  const motivo = FERRAMENTAS.find((f) => f.name === 'avisar_morador').inputSchema.properties.motivo.description;
  assert.match(motivo, /não quis informar/);
});

// ------------------------------------------------------------ (g) quem não quer dizer o nome

test('(g) prompt e R2: quem não quer dizer o nome é avisado como "Visitante que não quis se identificar" (tipo outro, sem cadastro), nunca com nome inventado', async () => {
  for (const p of PROMPTS()) {
    assert.match(p, /Se a pessoa não quiser dizer o nome, não insista nem invente um nome/);
    assert.match(p, /nome "Visitante que não quis se identificar"/);
  }
  const t = await conversando();
  t.motor.falarIa('Qual é o seu nome completo?');
  t.motor.falarUsuario('Prefiro não dizer, ele sabe quem é.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
  assert.match(ultimoSistema(t), /Visitante que não quis se identificar/);
  const r = await t.motor.chamarFerramenta('avisar_morador', { nome: 'Visitante que não quis se identificar', motivo: 'não quis se identificar', tipo: 'outro' });
  assert.equal(r.ok, true);
  assert.equal('consentimento_rosto' in t.api.de('iaPedido')[0][2], false);
});

test('(d) o "meu nome é" da muleta nunca vai no nome do pedido, do convite nem da chamada', async () => {
  const api = apiFalsa();
  const ex = criarExecutor({ api, idChamada: 1, log: silencio });
  await ex('esperados_hoje', { nome_visitante: 'Meu nome é Felipe Castro Moura', tipo: 'visita' });
  await ex('avisar_morador', { nome: 'meu nome é Felipe Castro Moura', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  await ex('chamar_morador', { nome: 'O meu nome é Felipe Castro Moura' });
  await ex('chamar_responsavel', { motivo: 'sem_resposta', nome: 'Me chamo Felipe Castro Moura' });
  assert.equal(api.de('iaEsperado')[0][2], 'Felipe Castro Moura');
  assert.equal(api.de('iaPedido')[0][2].nome, 'Felipe Castro Moura');
  assert.equal(api.de('iaChamar')[0][2].nome, 'Felipe Castro Moura');
  assert.equal(api.de('iaResponsavel')[0][2].nome, 'Felipe Castro Moura');
  // Nome que só começa parecido fica como veio; sem nada depois, também.
  await ex('avisar_morador', { nome: 'Meunome Silva', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
  assert.equal(api.de('iaPedido')[1][2].nome, 'Meunome Silva');
});

// ------------------------------------------------------------ R2: recusa de um item não é desistência

const v = (texto) => ({ papel: 'visitante', texto });
const ia = (texto) => ({ papel: 'ia', texto });

test('R2 (fala-humana 7, motivo-tipo 8): "não precisa" ao rosto, "já vou ver no app", "esquece, é o 105" e "não precisa saber, é pessoal" não são desistência', () => {
  const naoDesistiu = [
    [v('Peraí, já vou ver no app o número.')],
    [v('Já vou te passar o CPF.')],
    [v('Esquece, é o 105, me confundi.')],
    [v('Ah, foi engano, é o bloco B.')],
    [v('Liguei errado, era pro 104.')],
    [ia(ROSTO), v('Não, não precisa.')],
    [ia(ROSTO), v('Não, deixa pra lá.')],
    [ia('Você tem 18 anos ou mais?'), v('Ah, não precisa, tenho 30.')],
    [ia('Se quiser, diga o número do seu CPF ou RG.'), v('Ah, precisa? Não precisa, né?')],
    [v('Não precisa saber, é pessoal.')],
    [v('Não precisa de motivo, ela tá me esperando.')],
  ];
  for (const falas of naoDesistiu) assert.equal(visitanteDesistiu(falas), false, falas.at(-1).texto);
  const desistiu = [
    [v('Deixa pra lá, volto depois.'), ia('Tudo bem, até logo!'), v('Valeu.')],
    [v('Tá bom, já vou.')],
    [v('Foi engano, desculpa.')],
    [v('Ih, foi engano, era no prédio do lado.')],
    [ia(ROSTO), v('Não. Quer saber, volto outro dia.')],
    [v('Não precisa, eu ligo pra ele.')],
    [v('Não precisa mais, valeu.')],
    [v('Tchau.')],
  ];
  for (const falas of desistiu) assert.equal(visitanteDesistiu(falas), true, falas.at(-1).texto);
});

test('R2: com "não precisa" ao rosto, o encerrar sem aviso ainda é barrado', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa(ROSTO);
  t.motor.falarUsuario('Não, não precisa.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'x', classificacao: 'normal' }), { ok: false, motivo: 'avise_o_morador_antes' });
});

// ------------------------------------------------------------ "não atendeu": uma oferta por vez, com o nome

test('(c) "não atendeu" com responsável: uma oferta por vez (o "pode" não escolhe entre duas) e o nome no sem_resposta', async () => {
  const p = montarPrompt({ ...CONTEXTO, responsavel_sem_resposta: true });
  const regra = p.split('\n').find((l) => l.startsWith('- Se o morador chamado não atender'));
  assert.match(regra, /"Quer que eu avise o morador pelo aplicativo\?"/);
  assert.match(regra, /se ela não quiser, pergunte "Posso chamar o responsável do condomínio\?"/);
  assert.doesNotMatch(p, /Posso avisar o morador pelo aplicativo ou chamar o responsável/);
  const api = apiFalsa({ async iaContexto() { return { ...CONTEXTO, responsavel_sem_resposta: true }; } });
  const t = await conversando({ api });
  await t.motor.chamarFerramenta('chamar_morador', { nome: 'Ana Lima' });
  t.agente.aviso('O morador não atendeu.');
  const o = ultimoSistema(t);
  assert.match(o, /"Quer que eu avise o morador pelo aplicativo\?"/);
  assert.match(o, /se ela não quiser, pergunte "Posso chamar o responsável do condomínio\?"/);
  // O executor exige o nome no sem_resposta: a orientação manda (prompt-x-codigo 13).
  assert.match(o, /chame chamar_responsavel com motivo sem_resposta e o nome completo/);
});

test('(unidade) a orientação do identificar_unidade chega inteira (cortava "do apa" em 120 caracteres)', async () => {
  const orientacao = 'Peça o nome completo do morador (nome e sobrenome) e procure de novo; se ainda não achar, peça o bloco e o número do apartamento.';
  const api = apiFalsa({ async iaUnidade() { return { encontrada: false, orientacao }; } });
  const r = await criarExecutor({ api, idChamada: 1, log: silencio })('identificar_unidade', { nome_morador: 'Mariana' });
  assert.equal(r.orientacao, orientacao);
});

// ------------------------------------------------------------ tempo-turnos 8: quem fala muito não está em silêncio

test('(a) voz contínua (VAD) segura o relógio do silêncio até a fala FINAL chegar', async () => {
  const t = await conversando();
  t.motor.falarIa('Qual o motivo da visita?', 1500);
  await t.tempo.avancar(2000);
  for (let i = 0; i < 80; i += 1) { // 20 s falando sem a transcrição FINAL
    t.midias[0].fala = t.tempo.relogio();
    await t.tempo.avancar(250);
  }
  assert.equal(despediuPorSilencio(t), false, sistemas(t).join(' | '));
  // Calou de verdade: o silêncio volta a contar a partir da última voz (22/12: com a pergunta repetida).
  await t.tempo.avancar(32_000);
  assert.ok(despediuPorSilencio(t));
});

// ------------------------------------------------------------ tempo-turnos 6: a foto espera o pedido tocar

test('(tempo) tirar_foto espera o pedido "olhe para a câmera" terminar de tocar antes do snapshot', async () => {
  let fila = null;
  const api = apiFalsa({ async iaFoto() { fila = t.midias[0].filaMs(); return { ok: true }; } });
  const t = await conversando({ api });
  t.motor.falarIa(ROSTO, 3000);
  await t.tempo.avancar(3500);
  t.motor.falarUsuario('Sim, pode.');
  t.motor.falarIa('Você tem 18 anos ou mais?', 1800);
  await t.tempo.avancar(2000);
  t.motor.falarUsuario('Tenho, sim.');
  t.motor.falarIa('Olhe de frente para a câmera, sem boné nem óculos escuros. Um instante.', 5000);
  const p = t.motor.chamarFerramenta('tirar_foto', {});
  await t.tempo.avancar(7000);
  assert.deepEqual(await p, { ok: true });
  assert.equal(fila, 0);
});

// ------------------------------------------------------------ prompt-x-codigo 4: a idade pedida de novo com a muleta

test('(k) a idade cortada ("dois anos") é pedida de novo com a muleta "eu tenho", e a pergunta nova conta', async () => {
  const t = await conversando();
  t.motor.falarIa(ROSTO);
  t.motor.falarUsuario('Sim, pode.');
  t.motor.falarIa('Você tem 18 anos ou mais?');
  t.motor.falarUsuario('dois anos');
  const r = await tirarFoto(t);
  assert.equal(r.motivo, 'idade_nao_clara');
  const frase = /"([^"]+)"/.exec(r.orientacao)[1];
  assert.match(frase, /repetir a sua idade/);
  assert.match(frase, /começando com eu tenho/);
  t.motor.falarIa(frase);
  t.motor.falarUsuario('tenho vinte e dois');
  assert.deepEqual(await tirarFoto(t), { ok: true });
});

test('(k) revisão: à pergunta aberta da idade (a muleta "eu tenho"), "Eu tenho." sem o número não é maioridade', async () => {
  const muleta = async () => {
    const t = await conversando();
    t.motor.falarIa(ROSTO);
    t.motor.falarUsuario('Sim, pode.');
    t.motor.falarIa('Você tem 18 anos ou mais?');
    t.motor.falarUsuario('dois anos');
    const r = await tirarFoto(t);
    t.motor.falarIa(/"([^"]+)"/.exec(r.orientacao)[1]);
    return t;
  };
  let t = await muleta();
  t.motor.falarUsuario('Eu tenho.');
  let r = await tirarFoto(t);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(t.api.de('iaFoto').length, 0);
  await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
  assert.equal(t.api.de('iaPedido')[0][2].maior_idade, false);
  assert.equal(t.api.de('iaPedido')[0][2].prova_consentimento, undefined);
  // O número cortado chega depois da foto: a foto não sai e o aviso leva a idade dita (menor).
  t = await muleta();
  t.motor.falarUsuario('Eu tenho');
  r = await tirarFoto(t);
  assert.equal(t.api.de('iaFoto').length, 0, JSON.stringify(r));
  t.motor.falarUsuario('quinze');
  await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
  assert.equal(t.api.de('iaPedido')[0][2].maior_idade, false);
  // Com o número (ou "sou maior de idade"), a pergunta aberta vale.
  for (const fala of ['Eu tenho vinte e dois.', 'Sou maior de idade.']) {
    t = await muleta();
    t.motor.falarUsuario(fala);
    assert.deepEqual(await tirarFoto(t), { ok: true }, fala);
    await t.motor.chamarFerramenta('avisar_morador', AVISO_COM_ROSTO);
    assert.equal(t.api.de('iaPedido')[0][2].maior_idade, true, fala);
  }
});

test('(b) revisão: a promessa que termina em pergunta de espera ("tudo bem?", "pode aguardar?") cobra; pergunta que não pede dado não cancela a cobrança', async () => {
  for (const fala of [
    'Certo, vou avisar o morador. Pode aguardar um instante?',
    'Vou avisar o morador agora, tudo bem?',
    'Certo, vou avisar o morador, só um momento, ok?',
    'Vou avisar o morador do apartamento 106, tudo bem?',
  ]) {
    const t = await conversando();
    await comCadastro(t);
    t.motor.falarIa(fala, 2500);
    await t.tempo.avancar(3000);
    t.motor.falarUsuario('Pode.');
    await t.tempo.avancar(9000);
    assert.equal(cobrancas(t), 1, fala);
  }
  // A promessa que parou arma a cobrança; a pergunta de espera depois dela não cancela.
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa('Aguarde, vou avisar o morador.', 2000);
  t.motor.falarIa('Tudo bem?', 800);
  await t.tempo.avancar(9000);
  assert.equal(cobrancas(t), 1, 'promessa e "tudo bem?"');
});

test('(a) revisão: ruído contínuo no portão (VAD sem transcrição nenhuma) não segura o silêncio até o teto de 300 s', async () => {
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa('Qual o motivo da visita?', 1500);
  for (let i = 0; i < 4 * 70; i += 1) { // 70 s de moto, chuva ou TV: o VAD vê "voz" o tempo todo
    t.midias[0].fala = t.tempo.relogio();
    await t.tempo.avancar(250);
  }
  assert.ok(despediuPorSilencio(t), sistemas(t).join(' | '));
  assert.deepEqual(t.terminos.map((x) => x.motivo), ['silencio']);
});

test('R2 revisão: "não precisa avisar", "já vou, obrigado" e o engano sem unidade certa são desistência; a correção com "é o 105" não', async () => {
  const desistiu = [
    'Não precisa avisar, eu ligo pra ela.',
    'Não precisa chamar, eu ligo pro celular dela.',
    'Ah, não precisa avisar não.',
    'Já vou, obrigado.',
    'Foi engano, apertei o 105 sem querer.',
    'Liguei errado, era o 205 do outro prédio, desculpa.',
  ];
  for (const fala of desistiu) assert.equal(visitanteDesistiu([v(fala)]), true, fala);
  const naoDesistiu = ['Esquece, é o 105, me confundi.', 'Ah, foi engano, é o bloco B.', 'Liguei errado, era pro 104.', 'Não precisa saber, é pessoal.', 'Não precisa de motivo, ela tá me esperando.', 'Peraí, já vou ver no app o número.'];
  for (const fala of naoDesistiu) assert.equal(visitanteDesistiu([v(fala)]), false, fala);
  // Com a desistência, o encerrar sem aviso não é barrado (a IA não avisa o morador contra o pedido).
  const t = await conversando();
  await comCadastro(t);
  t.motor.falarIa('Qual o motivo da visita?', 1000);
  t.motor.falarUsuario('Não precisa avisar, eu ligo pra ela.');
  t.motor.falarIa('Tudo bem, até logo.', 1000);
  assert.deepEqual(await t.motor.chamarFerramenta('encerrar', { resumo: 'Desistiu.', classificacao: 'normal' }), { ok: true });
});
