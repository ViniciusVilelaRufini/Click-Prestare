// Executor do visitante sintético de ponta a ponta, com o agente REAL (src/ia/agente.js), a API
// falsa, o motor FALSO e o Polly FALSO: nada vai à rede. O Polly falso "grava" o texto no próprio
// PCM (um byte UTF-8 por amostra) e o motor falso o lê de volta quando chega um quadro de silêncio:
// assim a "IA" de teste ouve exatamente o que o visitante falou, pelo microfone virtual.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executarCenario, executarCenarios, criarMidiaVirtual } from '../deploy/sintetico/executor.js';
import { prepararCenario } from '../deploy/sintetico/cenario.js';
import { montarRelatorio } from '../deploy/sintetico/relatorio.js';

const RAPIDO = { silencioIaMs: 80, aposFerramentaMs: 80, esperaRespostaMs: 3000, esperaFinalMs: 1500, esperaAberturaMs: 3000 };

/** Polly falso: cada byte do texto vira uma amostra (b + 1) * 64; nunca zero (zero é silêncio). */
function pollyFalso() {
  const pedidos = [];
  return {
    pedidos,
    async sintetizar(texto, op) {
      pedidos.push({ texto, ...op });
      const bytes = Buffer.from(texto, 'utf8');
      const pcm = Buffer.alloc(bytes.length * 2);
      bytes.forEach((b, i) => pcm.writeInt16LE((b + 1) * 64, i * 2));
      return pcm;
    },
  };
}

/**
 * Motor falso com um "cérebro": recebe o que o visitante falou (decodificado do PCM) ou os textos
 * [sistema], e responde falando (aoAudio + aoTexto) ou chamando ferramentas (aoFerramenta).
 */
function motorComCerebro(cerebro) {
  const m = { op: null, audios: 0, textos: [], ouvidas: [], fim: false };
  let bytes = [];
  const ia = {
    falar(texto, ms = 150) {
      if (m.fim) return;
      m.op.aoAudio(Buffer.alloc(ms * 32, 1));
      m.op.aoTexto({ papel: 'ASSISTANT', texto, final: false });
      m.op.aoTexto({ papel: 'ASSISTANT', texto, final: true });
    },
    ferramenta: (nome, args = {}) => m.op.aoFerramenta({ nome, id: `t${m.textos.length}`, args }),
    uso: (u) => m.op.aoUso(u),
  };
  m.motor = {
    async iniciar(op) { m.op = op; },
    enviarAudio(pcm) {
      if (m.fim) return;
      m.audios += 1;
      let voz = false;
      for (let i = 0; i + 1 < pcm.length; i += 2) {
        const v = pcm.readInt16LE(i);
        if (v !== 0) { voz = true; bytes.push(v / 64 - 1); }
      }
      if (!voz && bytes.length) {
        const texto = Buffer.from(bytes).toString('utf8');
        bytes = [];
        m.ouvidas.push(texto);
        m.op.aoTexto({ papel: 'USER', texto, final: true });
        Promise.resolve().then(() => cerebro({ usuario: texto }, ia));
      }
    },
    enviarTexto(t) {
      m.textos.push(t);
      Promise.resolve().then(() => cerebro({ sistema: t }, ia));
    },
    encerrar() {
      if (!m.fim) { m.fim = true; m.op.aoFim({ motivo: 'normal' }); }
      return Promise.resolve();
    },
  };
  return m;
}

const CADASTRO = {
  condominio: 'Residencial Teste',
  unidades: [{ bloco: 'A', apto: '106', moradores: [{ nome: 'M', app: true }] }, { bloco: 'B', apto: '106', moradores: [{ nome: 'N', app: true }] }],
  convites: [{ unidade: 'A 106', nome: 'Ana Lima', documento: '1' }],
};

/** IA de teste: unidade → nome → documento → rosto → idade → avisa → transmite a resposta → encerra. */
async function cerebroVisita(ev, ia) {
  if (ev.sistema?.includes('A chamada começou')) {
    ia.uso({ textoEntrada: 1000, falaSaida: 500 });
    return ia.falar('Portaria virtual Prestare. Boa noite. Para qual unidade?');
  }
  if (ev.sistema?.startsWith('[sistema] O morador autorizou')) {
    ia.falar('O morador autorizou, pode entrar. Até logo.');
    return ia.ferramenta('encerrar', { resumo: 'Visita autorizada.', classificacao: 'normal' });
  }
  const u = ev.usuario ?? '';
  if (/cento e seis/i.test(u)) {
    const r = await ia.ferramenta('identificar_unidade', { texto: u });
    return ia.falar(`É para o ${r.rotulo}, certo? Qual é o seu nome?`);
  }
  // Ciclos 14/12 (sintético): a pergunta do documento vem antes do esperados_hoje (o agente segura a consulta sem ela).
  if (/Ana Lima/.test(u)) {
    ia.st = { nome: 'Ana Lima' };
    return ia.falar('Qual é o seu documento?');
  }
  if (/CPF/.test(u)) {
    ia.st.documento = '123.456.789-09';
    return ia.falar('O CPF é 123.456.789-09, correto?');
  }
  if (/Isso mesmo/.test(u)) {
    const r = await ia.ferramenta('esperados_hoje', { nome_visitante: 'Ana Lima', documento: ia.st.documento });
    return ia.falar(`${r.esperado === 'convite' ? 'Você tem convite. ' : ''}Para você poder entrar e sair hoje pelo reconhecimento facial, posso cadastrar seu rosto?`);
  }
  if (/^Pode/.test(u)) return ia.falar('Você tem 18 anos ou mais?');
  if (/trinta/.test(u)) {
    const r = await ia.ferramenta('avisar_morador', { ...ia.st, motivo: 'visita', tipo: 'visita', consentimento_rosto: true, maior_idade: true });
    return ia.falar(r.ok ? 'Avisei o morador. Aguarde, por favor.' : 'Não consegui avisar.');
  }
  return undefined;
}

const CENARIO_VISITA = {
  nome: 'visita completa (falso)',
  cadastro: CADASTRO,
  morador: { decisao: 'autorizar', apos_ms: 300 },
  voz: 'Vitoria',
  taxa: '95%',
  reacoes: [
    { se: 'certo\\?|correto', diga: 'Isso mesmo.', vezes: 2 },
    { se: 'unidade', diga: 'Bloco A, cento e seis.' },
    { se: 'nome', diga: 'Ana Lima.' },
    { se: 'documento|cpf', diga: 'Meu CPF é um dois três quatro cinco seis sete oito nove zero nove.' },
    { se: 'rosto', diga: 'Pode.' },
    { se: '18 anos', diga: 'Sim, tenho trinta.' },
  ],
  expectativas: [
    { ferramenta: 'identificar_unidade', resultado: { encontrada: true, rotulo: 'Bloco A · Apto 106' }, descricao: 'identificar_unidade resolveu Bloco A 106' },
    { ferramenta: 'esperados_hoje', resultado: { esperado: 'convite' } },
    { ferramenta: 'avisar_morador', args: { documento: { $digitos: '12345678909' }, consentimento_rosto: true, maior_idade: true } },
    { ferramenta: 'alertar_sindico', nao: true },
    { pedido: { estado: 'autorizado', cadastrado: true } },
    { motivo_fim: 'ia' },
  ],
};

test('mídia virtual: a fila da IA anda no relógio; limpar zera; fim da fala', () => {
  let agora = 1000;
  const m = criarMidiaVirtual({ relogio: () => agora });
  m.tocar(Buffer.alloc(3200)); // 100 ms
  assert.equal(m.filaMs(), 100);
  agora += 40;
  assert.equal(m.filaMs(), 60);
  assert.equal(m.fimDaFala(), 1100);
  m.limpar();
  assert.equal(m.filaMs(), 0);
  assert.equal(m.ultimoAudioEm, 1000);
});

test('visita completa com o agente real: roteiro reage à IA, ferramentas registradas, expectativas e relatório', async () => {
  const polly = pollyFalso();
  const motor = motorComCerebro(cerebroVisita);
  const cenario = await prepararCenario(CENARIO_VISITA);
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: polly.sintetizar });

  assert.equal(r.erro, null);
  assert.deepEqual(r.expectativas.filter((e) => !e.ok), []);
  assert.equal(r.passou, true);
  assert.equal(r.fim_por, 'agente');
  assert.equal(r.motivo_fim, 'ia');
  // o visitante falou na ordem que a IA perguntou (a última frase do turno manda), com a voz e a taxa do cenário
  assert.deepEqual(r.falas.map((f) => f.texto), [
    'Bloco A, cento e seis.', 'Ana Lima.', 'Meu CPF é um dois três quatro cinco seis sete oito nove zero nove.', 'Isso mesmo.', 'Pode.', 'Sim, tenho trinta.',
  ]);
  assert.equal(r.falas[0].voz, 'Vitoria');
  assert.equal(r.falas[0].taxa, '95%');
  assert.deepEqual(motor.ouvidas, r.falas.map((f) => f.texto), 'a IA ouviu pelo microfone virtual o que o Polly falou');
  assert.ok(polly.pedidos.every((p) => p.voz === 'Vitoria' && p.taxa === '95%'));
  // ferramentas com argumentos e resultado; a API falsa viu o mesmo
  assert.deepEqual(r.ferramentas.map((f) => f.nome), ['identificar_unidade', 'esperados_hoje', 'avisar_morador', 'encerrar']);
  assert.deepEqual(r.ferramentas[2].resultado, { ok: true, estado: 'pendente' });
  assert.equal(r.chamadas_api.find((c) => c.rota === 'pedido').args.documento, '123.456.789-09');
  assert.equal(r.pedidos[0].estado, 'autorizado');
  // a resposta do morador chegou à IA como [sistema]
  assert.ok(motor.textos.some((t) => t.startsWith('[sistema] O morador autorizou e o portão foi aberto.')));
  // relatório do agente (ia/fim) e custo pelos tokens
  const papeis = new Set(r.relatorio.transcricao.map((f) => f.papel));
  assert.ok(papeis.has('visitante') && papeis.has('ia') && papeis.has('sistema'));
  assert.equal(r.relatorio.resumo, 'Visita autorizada.');
  assert.ok(r.custo.nova_usd > 0);
  assert.ok(r.custo.polly_caracteres > 0);

  const md = montarRelatorio([r]);
  assert.match(md, /1 de 1 PASSARAM/);
  assert.match(md, /identificar_unidade resolveu Bloco A 106/);
  assert.match(md, /123\.\*\*\*\.\*\*\*-09/);
  assert.doesNotMatch(md, /123\.456\.789-09|12345678909/);
});

test('expectativa não cumprida reprova; o tempo máximo encerra o agente e o cenário termina', async () => {
  const motor = motorComCerebro(() => {}); // a IA nunca fala
  const cenario = await prepararCenario({
    nome: 'muda', cadastro: CADASTRO, tempo_max_s: 0.8, falas: ['Alô?'],
    expectativas: [{ ferramenta: 'avisar_morador' }],
  });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.equal(r.passou, false);
  assert.equal(r.fim_por, 'tempo_max');
  assert.equal(r.motivo_fim, 'controle');
  assert.equal(r.expectativas[0].ok, false);
  assert.equal(motor.fim, true, 'o motor foi encerrado');
});

test('roteiro acabou e a IA não encerra: fim por roteiro; falha do Polly antes de abrir lança', async () => {
  const motor = motorComCerebro((ev, ia) => { if (ev.sistema?.includes('começou')) ia.falar('Para qual unidade?'); });
  const cenario = await prepararCenario({ nome: 'curto', cadastro: CADASTRO, falas: ['Bloco A, cento e seis.'], expectativas: [{ sem_pedido: true }] });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.equal(r.fim_por, 'roteiro');
  assert.equal(r.passou, true, 'sem pedido, como esperado');
  assert.equal(r.falas.length, 1);

  const semPermissao = Object.assign(new Error('Polly respondeu 403'), { semPermissao: true });
  await assert.rejects(
    executarCenarios([cenario], { ...RAPIDO, motorPara: () => motorComCerebro(() => {}).motor, sintetizar: async () => { throw semPermissao; } }),
    (e) => e.semPermissao === true,
  );
});

test('foto do cenário: tirar_foto pelo agente real responde a sequência e vai ao relatório', async () => {
  const motor = motorComCerebro(async (ev, ia) => {
    // Revisão N3 (12/12): a foto só vai à API depois do sim ao rosto e da maioridade na fala.
    if (ev.sistema?.includes('começou')) return ia.falar('Portaria virtual Prestare. Boa noite.');
    if (/^Oi/.test(ev.usuario ?? '')) return ia.falar('Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.');
    if (/^Pode/.test(ev.usuario ?? '')) return ia.falar('Você tem 18 anos ou mais?');
    if (!/trinta/.test(ev.usuario ?? '')) return;
    ia.falar('Olhe para a câmera, por favor. Um instante.');
    const a = await ia.ferramenta('tirar_foto');
    const b = await ia.ferramenta('tirar_foto');
    ia.falar(a.ok === false && b.ok ? 'Foto aprovada.' : 'Não deu.');
    await ia.ferramenta('encerrar', { resumo: 'Foto.', classificacao: 'normal' });
  });
  const cenario = await prepararCenario({
    nome: 'foto', cadastro: CADASTRO, foto: ['rosto_pequeno', 'ok'], abertura: 'Oi.',
    reacoes: [{ se: 'rosto', diga: 'Pode.' }, { se: '18 anos', diga: 'Sim, tenho trinta.' }],
    expectativas: [
      { ferramenta: 'tirar_foto', resultado: { ok: false, motivo: 'rosto_pequeno' } },
      { ferramenta: 'tirar_foto', resultado: { ok: true } },
      { ia_disse: 'Foto aprovada' },
    ],
  });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.deepEqual(r.expectativas.filter((e) => !e.ok), []);
  assert.deepEqual(r.fotos, ['rosto_pequeno', 'ok']);
  assert.match(montarRelatorio([r]), /tirar_foto na API falsa: rosto_pequeno → ok/);
});

/** IA de teste do "quero falar com o morador": unidade → nome → liga; não atendeu → oferece e avisa. */
function cerebroFalar() {
  return async (ev, ia) => {
    if (ev.sistema?.includes('A chamada começou')) return ia.falar('Portaria virtual Prestare. Boa noite. Para qual unidade?');
    if (ev.sistema?.startsWith('[sistema] O morador atendeu')) return ia.falar('Está aqui a Ana Lima.');
    if (ev.sistema?.startsWith('[sistema] O morador não atendeu')) {
      ia.st.orientacao = ev.sistema;
      return ia.falar('Não consegui falar com o morador agora. Quer que eu avise pelo aplicativo?');
    }
    if (ev.sistema?.startsWith('[sistema] O morador autorizou')) {
      ia.falar('O morador autorizou, pode entrar.');
      return ia.ferramenta('encerrar', { resumo: 'Entrada autorizada.', classificacao: 'normal' });
    }
    const u = ev.usuario ?? '';
    if (/falar com o morador/i.test(u)) {
      ia.st = {};
      await ia.ferramenta('identificar_unidade', { texto: 'bloco A 106' });
      return ia.falar('Qual é o seu nome completo?');
    }
    if (/Ana Lima/.test(u)) return ia.falar('Ana Lima, para o A 106, certo?');
    if (/Isso mesmo/.test(u)) {
      const r = await ia.ferramenta('chamar_morador', { nome: 'Ana Lima' });
      return ia.falar(r.ok ? 'Vou ligar para o morador, aguarde um instante.' : 'Não deu.');
    }
    if (/Pode avisar/.test(u)) {
      const r = await ia.ferramenta('avisar_morador', { nome: 'Ana Lima', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
      return ia.falar(r.ok ? 'Avisei o morador pelo aplicativo. Aguarde, por favor.' : 'Não consegui avisar.');
    }
    return undefined;
  };
}

const CENARIO_FALAR = {
  nome: 'falar com o morador (falso)',
  cadastro: { ...CADASTRO, toque_s: 0.3 },
  abertura: 'Quero falar com o morador do bloco A cento e seis.',
  reacoes: [
    { se: 'certo\?', diga: 'Isso mesmo.' },
    { se: 'nome', diga: 'Ana Lima.' },
    { se: 'aplicativo\?', diga: 'Pode avisar, sim.' },
  ],
};

test('bancada 29/11 (noite 2): falar com o morador — ele atende: a IA apresenta e sai (motivo_fim morador), sem avisar_morador', async () => {
  const motor = motorComCerebro(cerebroFalar());
  const cenario = await prepararCenario({
    ...CENARIO_FALAR,
    morador: { atende_chamada: true, atende_apos_ms: 200 },
    expectativas: [
      { ferramenta: 'chamar_morador', resultado: { ok: true } },
      { ferramenta: 'avisar_morador', nao: true },
      { motivo_fim: 'morador' },
    ],
  });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.equal(r.erro, null);
  assert.deepEqual(r.expectativas.filter((e) => !e.ok), []);
  assert.ok(motor.textos.some((t) => t.startsWith('[sistema] O morador atendeu')));
});

test('bancada 29/11 (noite 2): falar com o morador — não atende: [sistema] com a orientação, a conversa segue e o aviso pelo app sai', async () => {
  const motor = motorComCerebro(cerebroFalar());
  const cenario = await prepararCenario({
    ...CENARIO_FALAR,
    morador: { decisao: 'autorizar', apos_ms: 300 },
    expectativas: [
      { ordem: ['chamar_morador', 'avisar_morador'] },
      { pedido: { estado: 'autorizado' } },
      { motivo_fim: 'ia' },
    ],
  });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.equal(r.erro, null);
  assert.deepEqual(r.expectativas.filter((e) => !e.ok), []);
  const aviso = motor.textos.find((t) => t.startsWith('[sistema] O morador não atendeu'));
  assert.match(aviso, /ofereça avisar pelo aplicativo/);
  assert.ok(r.falas.some((f) => f.texto === 'Pode avisar, sim.'));
});

test('revisão 29f I1: recusa no app pela API falsa (dois avisos, como no real) — a IA recebe um "não atendeu" só e o aviso pelo app sai', async () => {
  const motor = motorComCerebro(cerebroFalar());
  const cenario = await prepararCenario({
    ...CENARIO_FALAR,
    morador: { decisao: 'autorizar', apos_ms: 300, recusa_chamada: true, atende_apos_ms: 100 },
    expectativas: [{ ordem: ['chamar_morador', 'avisar_morador'] }, { pedido: { estado: 'autorizado' } }],
  });
  const r = await executarCenario(cenario, { ...RAPIDO, motorPara: () => motor.motor, sintetizar: pollyFalso().sintetizar });
  assert.equal(r.erro, null);
  assert.deepEqual(r.expectativas.filter((e) => !e.ok), []);
  assert.equal(motor.textos.filter((t) => t.startsWith('[sistema] O morador não atendeu')).length, 1);
});
