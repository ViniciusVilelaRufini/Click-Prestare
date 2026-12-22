// Executor do visitante sintético pelo caminho do facial, de ponta a ponta com o agente REAL, a mídia
// REAL (μ-law + meio-duplex, dgram falso) e um motor falso que "ouve" por energia: a resposta à
// pergunta de nome sai na reação rápida (contada do fim audível) e perde o começo com a janela de
// produção; a opção do executor troca a janela (A/B). Cenário sem caminho: nada muda. Sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executarCenario } from '../deploy/sintetico/executor.js';
import { prepararCenario } from '../deploy/sintetico/cenario.js';
import { montarRelatorio } from '../deploy/sintetico/relatorio.js';

const RAPIDO = { silencioIaMs: 700, aposFerramentaMs: 80, esperaRespostaMs: 4000, esperaFinalMs: 2000, esperaAberturaMs: 4000 };

function tom(ms, amp, freq = 300) {
  const n = ms * 16;
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) b.writeInt16LE(Math.round(amp * Math.sin((2 * Math.PI * freq * i) / 16000)), i * 2);
  return b;
}

function rms(pcm) {
  let s = 0;
  const n = pcm.length / 2;
  for (let i = 0; i < n; i += 1) s += pcm.readInt16LE(i * 2) ** 2;
  return n ? Math.sqrt(s / n) : 0;
}

/** Polly falso do caminho: 60 ms de silêncio (o aparar tira) e 500 ms de "voz". */
const pollyTom = async () => Buffer.concat([Buffer.alloc(60 * 32), tom(500, 5000)]);

/**
 * Motor falso que ouve por ENERGIA (o μ-law não deixa o texto passar): voz e depois 100 ms de
 * silêncio = uma fala do visitante. A IA pergunta unidade → nome → motivo, falando 600 ms de tom.
 */
function motorPorEnergia({ tsilMs = 0 } = {}) {
  const m = { op: null, falas: 0, fim: false, quadrosPorFala: [] };
  const OUVIDO = ['bloco a cento e seis', 'ana lima', 'visita'];
  const PERGUNTAS = ['Qual o seu nome completo?', 'Qual o motivo da visita?', 'Obrigada.'];
  let voz = 0;
  let silencio = 0;
  const falar = (texto) => {
    if (m.fim) return;
    m.op.aoAudio(Buffer.concat([tom(600, 8000, 440), Buffer.alloc(tsilMs * 32)])); // + silêncio no fim (Tsil)
    m.op.aoTexto({ papel: 'ASSISTANT', texto, final: true });
  };
  m.motor = {
    async iniciar(op) { m.op = op; },
    enviarAudio(pcm) {
      if (m.fim) return;
      if (rms(pcm) > 300) {
        voz += 1;
        silencio = 0;
        return;
      }
      if (!voz || ++silencio < 5) return;
      m.quadrosPorFala.push(voz);
      voz = 0;
      silencio = 0;
      const i = m.falas++;
      m.op.aoTexto({ papel: 'USER', texto: OUVIDO[i] ?? 'sim', final: true });
      Promise.resolve().then(() => falar(PERGUNTAS[i] ?? 'Certo.'));
    },
    enviarTexto(t) {
      if (t.includes('A chamada começou')) Promise.resolve().then(() => falar('Portaria virtual Prestare. Para qual unidade?'));
    },
    encerrar() {
      if (!m.fim) { m.fim = true; m.op.aoFim({ motivo: 'normal' }); }
      return Promise.resolve();
    },
  };
  return m;
}

const CENARIO = {
  nome: 'caminho do facial (falso)',
  cadastro: { unidades: [{ bloco: 'A', apto: '106', moradores: [{ nome: 'M', app: true }] }] },
  // eco_resgate false: estes testes documentam o corte do meio-duplex puro (o resgate tem o seu teste abaixo)
  caminho: { tipo: 'facial', reacao_ms: [150, 250], reacao_quando: 'nome', jitter_ms: 0, eco_db: null, eco_resgate: false },
  reacoes: [
    { se: 'unidade', diga: 'Bloco A.' },
    { se: 'nome', diga: 'Ana Lima.' },
    { se: 'motivo', diga: 'Visita.' },
  ],
  expectativas: [
    { corte_inicio_ms: { fala: '^Ana', max: 0 }, opcional: true },
    { fala_ouvida: { fala: '^Ana', primeira_palavra_intacta: true }, opcional: true },
    { interrupcoes_ia: { max: 0 } },
  ],
};

async function rodar(opcoes = {}, { cenario: bruto = CENARIO, sintetizar = pollyTom, tsilMs = 0 } = {}) {
  const motor = motorPorEnergia({ tsilMs });
  const cenario = await prepararCenario(bruto);
  const r = await executarCenario(cenario, { ...RAPIDO, ...opcoes, motorPara: () => motor.motor, sintetizar });
  return { r, motor };
}

test('caminho do facial: a resposta ao nome sai 150–250 ms depois do fim audível e perde o começo na janela de 700 ms; o resto espera silencioIaMs', async () => {
  const { r, motor } = await rodar();
  assert.equal(r.erro, null);
  assert.deepEqual(r.falas.map((f) => f.texto), ['Bloco A.', 'Ana Lima.', 'Visita.']);
  const [unidade, nome, motivo] = r.falas;
  // pergunta de nome: reação rápida, sorteada em reacao_ms, medida do fim audível ao 1º quadro de voz
  assert.equal(nome.rapida, true);
  assert.ok(nome.reacao_alvo_ms >= 150 && nome.reacao_alvo_ms <= 250, `alvo ${nome.reacao_alvo_ms}`);
  assert.ok(nome.reacao_efetiva_ms >= 140 && nome.reacao_efetiva_ms <= 400, `reação ${nome.reacao_efetiva_ms}`);
  assert.ok(nome.corte_inicio_ms > 0, `corte ${nome.corte_inicio_ms}`);
  assert.ok(nome.cortado_ms >= nome.corte_inicio_ms);
  assert.equal(nome.ouvido, 'ana lima');
  // perguntas sem "nome": a espera de sempre (silencioIaMs depois do fim do que tocou)
  for (const f of [unidade, motivo]) {
    assert.equal(f.rapida, false);
    assert.equal(f.reacao_alvo_ms, null);
    assert.ok(f.reacao_efetiva_ms >= RAPIDO.silencioIaMs - 25, `reação ${f.reacao_efetiva_ms}`);
    assert.equal(f.corte_inicio_ms, 0);
  }
  // o motor ouviu menos quadros de voz no nome (o começo virou zero)
  assert.ok(motor.quadrosPorFala[1] < motor.quadrosPorFala[0], JSON.stringify(motor.quadrosPorFala));
  // medidas da chamada no resultado
  assert.equal(r.caminho.meio_duplex_ms, 700);
  assert.equal(r.interrupcoes_ia, 0);
  assert.ok(r.tsil_ms.n >= 3);
  assert.equal(r.tsil_ms.max, 0, 'o motor falso não põe silêncio no fim');
  assert.equal(r.eco.cauda_ms, 700);
  assert.ok(r.eco.cortes >= 1, 'a telemetria do meio-duplex viu o corte');
  assert.ok(r.temporizador && typeof r.temporizador.suspeito === 'boolean');
  const [corte, ouvida, interrupcoes] = r.expectativas;
  assert.equal(corte.ok, false);
  assert.equal(ouvida.ok, true, 'o motor falso não perde palavra: o "ouvido" é o que ele disse');
  assert.equal(interrupcoes.ok, true);
  assert.equal(r.passou, true, 'a de corte é opcional (diagnóstico): não reprova o cenário');
  const md = montarRelatorio([r]);
  assert.match(md, /## Caminho do facial \(por cenário\)/);
  assert.match(md, /Ana Lima\. → ouvido: "ana lima" · corte \d+ ms/);
  assert.match(md, /meio-duplex 700 ms; reação 150–250 ms quando "nome"/);
  assert.match(md, /Meio-duplex \(estatisticasEco\): caudas \d+, cortes \d+/);
});

test('caminho do facial: janela 300 pela opção do executor (--eco-ms) derruba o corte; reação de 1000 ms não corta', async () => {
  const { r: curta } = await rodar({ caminho: { meio_duplex_ms: 300 } });
  assert.equal(curta.caminho.meio_duplex_ms, 300);
  assert.equal(curta.eco.cauda_ms, 300);
  const nome = curta.falas.find((f) => f.texto === 'Ana Lima.');
  assert.equal(nome.rapida, true);
  assert.ok(nome.corte_inicio_ms <= 40, `corte ${nome.corte_inicio_ms}`);
  const { r: lenta } = await rodar({ caminho: { reacao_ms: [1000, 1000] } });
  const nomeLento = lenta.falas.find((f) => f.texto === 'Ana Lima.');
  assert.equal(nomeLento.reacao_alvo_ms, 1000);
  assert.equal(nomeLento.corte_inicio_ms, 0);
  assert.equal(lenta.expectativas[0].ok, true);
});

test('revisão 10/12: resposta da persona com Polly lento — sintetizada antes, a reação fica no alvo e a latência sai separada', async () => {
  const pedidos = [];
  const pollyLento = async (texto) => {
    pedidos.push(texto);
    await new Promise((r) => setTimeout(r, 400));
    return pollyTom();
  };
  const { r } = await rodar({}, {
    sintetizar: pollyLento,
    cenario: {
      ...CENARIO,
      reacoes: [],
      persona: { nome: 'Ana Lima', unidade: 'Bloco A.', motivo: 'Visita.' },
    },
  });
  assert.equal(r.erro, null);
  const nome = r.falas.find((f) => f.texto === 'Ana Lima.');
  assert.ok(nome, JSON.stringify(r.falas.map((f) => f.texto)));
  assert.equal(nome.reacao, 'persona:nome');
  assert.equal(nome.rapida, true);
  assert.equal(nome.sintese_espera_ms, 0, 'a resposta da persona já estava sintetizada');
  assert.ok(nome.sintese_ms >= 380, `latência do Polly registrada à parte: ${nome.sintese_ms}`);
  assert.ok(nome.reacao_efetiva_ms - nome.reacao_alvo_ms < 80, `efetiva ${nome.reacao_efetiva_ms}, alvo ${nome.reacao_alvo_ms}`);
  assert.equal(nome.reacao_atrasada, false);
  assert.ok(nome.corte_inicio_ms > 0, `corte ${nome.corte_inicio_ms}`);
  assert.equal(r.reacoes_atrasadas, 0);
  assert.ok(pedidos.filter((t) => t === 'Ana Lima.').length === 1, 'sintetizada uma vez só');
});

test('revisão 10/12: com 500 ms de silêncio no fim do áudio da IA (Tsil) a reação rápida conta do fim AUDÍVEL e o corte não cresce (22/12)', async () => {
  const { r } = await rodar({}, { tsilMs: 500 });
  assert.equal(r.erro, null);
  assert.ok(r.tsil_ms.p50 >= 480, `tsil ${JSON.stringify(r.tsil_ms)}`);
  const nome = r.falas.find((f) => f.texto === 'Ana Lima.');
  assert.equal(nome.rapida, true);
  assert.ok(nome.reacao_efetiva_ms - nome.reacao_alvo_ms < 80, `efetiva ${nome.reacao_efetiva_ms}, alvo ${nome.reacao_alvo_ms}`);
  // corte ≤ W − descida − R − subida ≈ 700 − 150 − (150..250) − 50 (o Tsil de 500 não entra)
  assert.ok(nome.corte_inicio_ms <= 360, `corte ${nome.corte_inicio_ms}`);
  // a espera normal continua contando do fim do que tocou (silêncio incluído): sem corte
  for (const f of r.falas.filter((x) => !x.rapida)) assert.equal(f.corte_inicio_ms, 0, f.texto);
});

// ---------------------------------------------------------------- sem caminho: nada muda

/** Polly e motor do teste antigo: o texto vai no próprio PCM (só sobrevive na mídia virtual). */
const pollyTexto = async (texto) => {
  const bytes = Buffer.from(texto, 'utf8');
  const pcm = Buffer.alloc(bytes.length * 2);
  bytes.forEach((b, i) => pcm.writeInt16LE((b + 1) * 64, i * 2));
  return pcm;
};

function motorTexto(cerebro) {
  const m = { op: null, ouvidas: [], fim: false };
  let bytes = [];
  const ia = {
    falar(texto) {
      if (m.fim) return;
      m.op.aoAudio(Buffer.alloc(150 * 32, 1));
      m.op.aoTexto({ papel: 'ASSISTANT', texto, final: true });
    },
    ferramenta: (nome, args = {}) => m.op.aoFerramenta({ nome, id: `t${m.ouvidas.length}`, args }),
  };
  m.motor = {
    async iniciar(op) { m.op = op; },
    enviarAudio(pcm) {
      if (m.fim) return;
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
    enviarTexto(t) { Promise.resolve().then(() => cerebro({ sistema: t }, ia)); },
    encerrar() {
      if (!m.fim) { m.fim = true; m.op.aoFim({ motivo: 'normal' }); }
      return Promise.resolve();
    },
  };
  return m;
}

const CADASTRO = { unidades: [{ bloco: 'A', apto: '106', moradores: [{ nome: 'M', app: true }] }] };
const RAPIDO_ANTIGO = { silencioIaMs: 80, aposFerramentaMs: 80, esperaRespostaMs: 3000, esperaFinalMs: 600, esperaAberturaMs: 3000 };

test('cenário sem caminho: mídia virtual de sempre, falas e resultado sem nenhum campo novo', async () => {
  const motor = motorTexto(async (ev, ia) => {
    if (ev.sistema?.includes('A chamada começou')) return ia.falar('Qual o seu nome completo?');
    if (ev.usuario) return ia.falar('Obrigada.');
    return undefined;
  });
  const cenario = await prepararCenario({ nome: 'antigo', cadastro: CADASTRO, reacoes: [{ se: 'nome', diga: 'Ana Lima.' }], expectativas: [{ sem_pedido: true }] });
  assert.equal('caminho' in cenario, false);
  const r = await executarCenario(cenario, { ...RAPIDO_ANTIGO, motorPara: () => motor.motor, sintetizar: pollyTexto });
  assert.deepEqual(motor.ouvidas, ['Ana Lima.'], 'o texto passou intacto: mídia virtual, sem μ-law');
  assert.deepEqual(Object.keys(r.falas[0]), ['t_s', 'texto', 'voz', 'taxa', 'reacao', 'sem_resposta_da_ia']);
  for (const k of ['caminho', 'tsil_ms', 'interrupcoes_ia', 'eco', 'eco_no_motor', 'temporizador']) assert.equal(k in r, false, k);
  assert.doesNotMatch(montarRelatorio([r]), /Caminho do facial|ouvido:/);
  // --caminho virtual força a mídia virtual mesmo num cenário com caminho
  const motor2 = motorTexto(async (ev, ia) => {
    if (ev.sistema?.includes('A chamada começou')) return ia.falar('Qual o seu nome completo?');
    if (ev.usuario) return ia.falar('Obrigada.');
    return undefined;
  });
  const comCaminho = await prepararCenario({ nome: 'com caminho', cadastro: CADASTRO, caminho: { tipo: 'facial' }, reacoes: [{ se: 'nome', diga: 'Ana Lima.' }] });
  const r2 = await executarCenario(comCaminho, { ...RAPIDO_ANTIGO, caminho: { tipo: 'virtual' }, motorPara: () => motor2.motor, sintetizar: pollyTexto });
  assert.deepEqual(motor2.ouvidas, ['Ana Lima.']);
  assert.equal('caminho' in r2, false);
});

test('--conferir-nome chega ao config do agente (ligado: o nome fora do dicionário volta para confirmar)', async () => {
  const rodarConferencia = async (conferirNome) => {
    const motor = motorTexto(async (ev, ia) => {
      if (ev.sistema?.includes('A chamada começou')) return ia.falar('Qual o seu nome completo?');
      if (ev.usuario) {
        await ia.ferramenta('esperados_hoje', { nome_visitante: 'Nicius Vilela' });
        return ia.falar('Obrigada.');
      }
      return undefined;
    });
    const cenario = await prepararCenario({ nome: 'conferência', cadastro: CADASTRO, reacoes: [{ se: 'nome', diga: 'Nicius Vilela.' }] });
    const r = await executarCenario(cenario, { ...RAPIDO_ANTIGO, conferirNome, motorPara: () => motor.motor, sintetizar: pollyTexto });
    return r.ferramentas.find((f) => f.nome === 'esperados_hoje')?.resultado;
  };
  assert.equal((await rodarConferencia('ligado'))?.motivo, 'confirmar_nome');
  assert.notEqual((await rodarConferencia(undefined))?.motivo, 'confirmar_nome', 'sem a opção: o padrão do agente (desligado)');
});

test('--soletracao chega ao config do agente (ligado: a palavra soletrada entra no nome; log e sem a opção: não)', async () => {
  const rodar = async (soletracao) => {
    const motor = motorTexto(async (ev, ia) => {
      if (ev.sistema?.includes('A chamada começou')) return ia.falar('Pode soletrar o seu primeiro nome, letra por letra?');
      if (ev.usuario) {
        await ia.falar('Obrigada.');
        await ia.ferramenta('identificar_unidade', { texto: 'bloco A 106' });
        await ia.ferramenta('avisar_morador', { nome: 'Caique Ferreira', motivo: 'visita', tipo: 'visita', consentimento_rosto: false });
        return undefined;
      }
      return undefined;
    });
    const cenario = await prepararCenario({ nome: 'soletração', cadastro: CADASTRO, reacoes: [{ se: 'soletr', diga: 'K, A, I, Q, U, E.' }] });
    const r = await executarCenario(cenario, { ...RAPIDO_ANTIGO, soletracao, motorPara: () => motor.motor, sintetizar: pollyTexto });
    // r.ferramentas guarda o que o MODELO mandou; o pedido é o que chegou à API (depois do agente).
    return r.pedidos.at(-1)?.nome;
  };
  assert.equal(await rodar('ligado'), 'Kaique Ferreira');
  assert.equal(await rodar('log'), 'Caique Ferreira');
  assert.equal(await rodar(undefined), 'Caique Ferreira', 'sem a opção: o padrão do agente (desligado)');
});

test('resgate (padrão da produção): a resposta ao nome que começa depois da guarda chega quase inteira ao motor', async () => {
  const { r, motor } = await rodar({}, { cenario: { ...CENARIO, caminho: { ...CENARIO.caminho, reacao_ms: [300, 350], eco_resgate: true } } });
  assert.equal(r.erro, null);
  const nome = r.falas[1];
  assert.equal(nome.rapida, true);
  assert.ok(nome.corte_inicio_ms <= 80, `corte ${nome.corte_inicio_ms}`);
  assert.ok(r.eco.resgates >= 1, JSON.stringify(r.eco));
  assert.ok(motor.quadrosPorFala[1] >= motor.quadrosPorFala[0] - 4, JSON.stringify(motor.quadrosPorFala));
});
