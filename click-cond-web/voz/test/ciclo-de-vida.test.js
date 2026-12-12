// Frente INFRA (30/11): saúde com as travas, drenagem antes de reiniciar, rede de segurança global,
// batimento por minuto e conferência da saúde contra o SSM no deploy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { criarControle } from '../src/controle.js';
import { drenarEsair, instalarRedeDeSeguranca, montarSaude } from '../src/ciclo-de-vida.js';
import { criarBatimento } from '../src/batimento.js';
import { conferirSaude } from '../deploy/conferir-saude.mjs';

const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));

// ------------------------------------------------------------------ saúde

test('saúde pública mostra ari, drenando, ia.ativa/max e escuta.ativa/max (sem contagem de chamadas)', async () => {
  const saude = montarSaude({
    ari: () => true,
    servico: () => ({ drenando: () => false }),
    ia: { ativa: true, maxSessoes: 10 },
    escuta: { ativa: false, max: 5, tetoS: 300 },
  });
  const servidor = http.createServer(criarControle({ vozToken: 't', servico: {}, saude, log: silencio }));
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}/controle/saude`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {
      ok: true,
      ari: true,
      drenando: false,
      ia: { ativa: true, max: 10 },
      escuta: { ativa: false, max: 5 },
    });
  } finally {
    servidor.close();
  }
});

test('saúde antes de o serviço existir: drenando false', () => {
  const s = montarSaude({ ari: () => false, servico: () => null, ia: { ativa: false, maxSessoes: 3 }, escuta: { ativa: true, max: 2 } })();
  assert.deepEqual(s, { ari: false, drenando: false, ia: { ativa: false, max: 3 }, escuta: { ativa: true, max: 2 } });
});

// --------------------------------------------------------------- drenagem

function servicoFalso(emCurso) {
  const s = {
    n: emCurso,
    drenou: false,
    falhou: 0,
    drenar() { s.drenou = true; },
    emCurso: () => s.n,
    async encerrarTodasPorFalha() { s.falhou += 1; s.n = 0; },
  };
  return s;
}

function temporizadorFalso() {
  const ativos = [];
  return {
    ativos,
    agendar(fn, ms) { const h = { fn, ms }; ativos.push(h); return h; },
    cancelar(h) { const i = ativos.indexOf(h); if (i >= 0) ativos.splice(i, 1); },
    async passar(ms, vezes = 1) {
      for (let i = 0; i < vezes; i += 1) {
        await tick();
        const h = ativos.find((a) => a.ms === ms);
        if (!h) return;
        ativos.splice(ativos.indexOf(h), 1);
        h.fn();
      }
      await tick();
    },
  };
}

test('drenagem: sem chamadas, sai na hora sem derrubar nada', async () => {
  const s = servicoFalso(0);
  const r = await drenarEsair({ servico: s, tetoMs: 180_000, log: silencio, temporizador: temporizadorFalso() });
  assert.equal(s.drenou, true);
  assert.equal(s.falhou, 0);
  assert.deepEqual(r, { sobraram: 0 });
});

test('drenagem: espera as chamadas em curso terminarem (checa a cada 1 s)', async () => {
  const s = servicoFalso(2);
  const t = temporizadorFalso();
  const p = drenarEsair({ servico: s, tetoMs: 180_000, log: silencio, temporizador: t });
  await t.passar(1000, 3);
  s.n = 0;
  await t.passar(1000);
  assert.deepEqual(await p, { sobraram: 0 });
  assert.equal(s.falhou, 0);
});

test('drenagem: estourou o teto, o que sobrou é encerrado como falha', async () => {
  const s = servicoFalso(1);
  const t = temporizadorFalso();
  const p = drenarEsair({ servico: s, tetoMs: 3000, log: silencio, temporizador: t });
  await t.passar(1000, 3);
  assert.deepEqual(await p, { sobraram: 1 });
  assert.equal(s.falhou, 1);
});

test('drenagem (12/12, C19): a 1 min do teto, as conversas com a IA que sobraram recebem o aviso para concluir (uma vez)', async () => {
  const s = servicoFalso(1);
  const avisos = [];
  s.avisarIa = (texto) => { avisos.push(texto); return 1; };
  const t = temporizadorFalso();
  const p = drenarEsair({ servico: s, tetoMs: 5000, avisoAntesMs: 2000, log: silencio, temporizador: t });
  await t.passar(1000, 2);
  assert.deepEqual(avisos, [], 'antes da janela, nada');
  await t.passar(1000);
  assert.equal(avisos.length, 1, 'faltando 2 s');
  assert.match(avisos[0], /Conclua e encerre/);
  await t.passar(1000, 2);
  assert.deepEqual(await p, { sobraram: 1 });
  assert.equal(avisos.length, 1, 'uma vez só');
});

test('drenagem: chamadas que terminam antes da janela não recebem aviso; serviço sem avisarIa não quebra', async () => {
  const s = servicoFalso(1);
  const t = temporizadorFalso();
  const p = drenarEsair({ servico: s, tetoMs: 4000, avisoAntesMs: 3000, log: silencio, temporizador: t });
  await t.passar(1000, 2);
  s.n = 0;
  await t.passar(1000);
  assert.deepEqual(await p, { sobraram: 0 });
});

test('config (12/12, C19): drenagem padrão cobre a conversa inteira da IA (IA_FIM_S + folga) e o systemd espera mais', async () => {
  const { lerConfig } = await import('../src/config.js');
  const { IA_FIM_S } = await import('../src/chamada.js');
  const { drenarMaxS } = lerConfig({ VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' });
  assert.ok(drenarMaxS >= IA_FIM_S + 30, `${drenarMaxS} s < IA ${IA_FIM_S} s + 30`);
  const { readFileSync } = await import('node:fs');
  const unidade = readFileSync(new URL('../deploy/prestare-voz.service', import.meta.url), 'utf8');
  assert.ok(Number(/^TimeoutStopSec=(\d+)$/m.exec(unidade)[1]) >= drenarMaxS + 20);
  // O deploy espera tudo isso: o SSM tem executionTimeout de 1200 s (duas drenagens + npm ci cabem).
  assert.ok(2 * drenarMaxS + 300 <= 1200);
  const instalar = readFileSync(new URL('../deploy/instalar.sh', import.meta.url), 'utf8');
  assert.doesNotMatch(instalar, /~3 min/, 'comentários do instalar.sh com o prazo novo');
  assert.doesNotMatch(readFileSync(new URL('../README.md', import.meta.url), 'utf8'), /padrão 180 s;/);
});

// ------------------------------------------------------- rede de segurança

test('exceção não tratada: encerra as chamadas pelo caminho de falha e sai com 1 (uma vez só)', async () => {
  const processo = new EventEmitter();
  const s = servicoFalso(1);
  const saidas = [];
  const erros = [];
  instalarRedeDeSeguranca({ processo, obterServico: () => s, log: { ...silencio, error: (m) => erros.push(m) }, sair: (c) => saidas.push(c) });
  processo.emit('uncaughtException', new Error('bug'));
  processo.emit('unhandledRejection', new Error('outro'));
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(s.falhou, 1);
  assert.deepEqual(saidas, [1]);
  assert.ok(erros.some((m) => m.includes('bug')));
});

test('promessa rejeitada sem tratamento também encerra; sem serviço ainda, só sai', async () => {
  const processo = new EventEmitter();
  const saidas = [];
  instalarRedeDeSeguranca({ processo, obterServico: () => null, log: silencio, sair: (c) => saidas.push(c) });
  processo.emit('unhandledRejection', 'motivo');
  for (let i = 0; i < 5; i += 1) await tick();
  assert.deepEqual(saidas, [1]);
});

test('encerramento preso não segura a saída: teto de 3 s', async () => {
  const processo = new EventEmitter();
  const saidas = [];
  const t = temporizadorFalso();
  const s = { encerrarTodasPorFalha: () => new Promise(() => {}) };
  instalarRedeDeSeguranca({ processo, obterServico: () => s, log: silencio, sair: (c) => saidas.push(c), temporizador: t });
  processo.emit('uncaughtException', new Error('x'));
  await tick();
  assert.deepEqual(saidas, []);
  await t.passar(3000);
  assert.deepEqual(saidas, [1]);
});

// --------------------------------------------------------------- batimento

test('batimento: manda ativas, sessões de IA, escutas, ARI e contadores à API', async () => {
  const enviados = [];
  const servico = {
    ativas: () => 3,
    ativasIa: () => 1,
    ativasEscuta: () => 2,
    drenando: () => false,
    lerContadores: () => ({ iaLotada: 2, escutaErro: 1, escutaLotada: 0 }),
  };
  const b = criarBatimento({ api: { batimento: async (d) => enviados.push(d) }, servico: () => servico, ari: () => true, log: silencio });
  await b.enviar();
  assert.deepEqual(enviados, [{ ativas: 3, sessoes_ia: 1, escutas: 2, ari: true, drenando: false, ia_lotada: 2, escuta_erro: 1, escuta_lotada: 0 }]);
});

test('batimento que falhou não perde os contadores: somam no próximo', async () => {
  let falhar = true;
  const enviados = [];
  let leitura = 0;
  const servico = {
    ativas: () => 0, ativasIa: () => 0, ativasEscuta: () => 0, drenando: () => false,
    lerContadores: () => (leitura++ === 0 ? { iaLotada: 2, escutaErro: 1, escutaLotada: 1 } : { iaLotada: 1, escutaErro: 0, escutaLotada: 0 }),
  };
  const api = { async batimento(d) { if (falhar) throw new Error('fora'); enviados.push(d); } };
  const b = criarBatimento({ api, servico: () => servico, ari: () => false, log: silencio });
  await b.enviar();
  falhar = false;
  await b.enviar();
  assert.deepEqual(enviados.map((d) => [d.ia_lotada, d.escuta_erro, d.escuta_lotada]), [[3, 1, 1]]);
});

test('batimento sem serviço ainda (ARI conectando): manda zeros', async () => {
  const enviados = [];
  const b = criarBatimento({ api: { batimento: async (d) => enviados.push(d) }, servico: () => null, ari: () => false, log: silencio });
  await b.enviar();
  assert.deepEqual(enviados, [{ ativas: 0, sessoes_ia: 0, escutas: 0, ari: false, drenando: false, ia_lotada: 0, escuta_erro: 0, escuta_lotada: 0 }]);
});

// ------------------------------------------------- conferência com o SSM

test('conferirSaude: saúde igual ao SSM → sem divergência', () => {
  const saude = { ok: true, ari: true, ia: { ativa: true, max: 4 }, escuta: { ativa: false, max: 5 } };
  assert.deepEqual(conferirSaude(saude, { VOZ_IA_ATIVA: '1', VOZ_IA_MAX_SESSOES: '4' }), []);
});

test('conferirSaude: aponta cada divergência (trava ligada no SSM e desligada no serviço, máximo diferente)', () => {
  const saude = { ok: true, ari: true, ia: { ativa: false, max: 10 }, escuta: { ativa: true, max: 3 } };
  const d = conferirSaude(saude, { VOZ_IA_ATIVA: 'true', VOZ_IA_MAX_SESSOES: '4', VOZ_ESCUTA_ATIVA: '1', VOZ_ESCUTA_MAX: '5' });
  assert.deepEqual(d, ['ia.ativa: serviço false, SSM true', 'ia.max: serviço 10, SSM 4', 'escuta.max: serviço 3, SSM 5']);
});

test('conferirSaude: saúde antiga (sem ia/escuta) é divergência', () => {
  assert.deepEqual(conferirSaude({ ok: true, ari: true }, {}), ['a saúde não informa ia/escuta (serviço antigo?)']);
});

// ------------------------------------------------------- api e config

test('api.batimento: POST /interno/interfone/voz/batimento com x-voz-token', async () => {
  const { criarApi } = await import('../src/api.js');
  const pedidos = [];
  const fetch = async (url, op) => { pedidos.push([op.method, url, op.headers['x-voz-token'], JSON.parse(op.body)]); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const api = criarApi({ apiBase: 'https://api.teste/api', vozToken: 'tok', fetch });
  await api.batimento({ ativas: 1 });
  assert.deepEqual(pedidos, [['POST', 'https://api.teste/api/interno/interfone/voz/batimento', 'tok', { ativas: 1 }]]);
});

test('config: VOZ_DRENAR_MAX_S (padrão 335 s = IA_FIM_S + 30)', async () => {
  const { lerConfig } = await import('../src/config.js');
  const base = { VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' };
  assert.equal(lerConfig(base).drenarMaxS, 335);
  assert.equal(lerConfig({ ...base, VOZ_DRENAR_MAX_S: '60' }).drenarMaxS, 60);
  assert.equal(lerConfig({ ...base, VOZ_DRENAR_MAX_S: 'x' }).drenarMaxS, 335);
});

test('batimento leva os dias que faltam do certificado (alarme < 20 dias); sem certificado, null', async () => {
  const { diasDoCertificado } = await import('../src/batimento.js');
  const enviados = [];
  const servico = { ativas: () => 0, ativasIa: () => 0, ativasEscuta: () => 0, drenando: () => false, lerContadores: () => ({}) };
  const b = criarBatimento({ api: { batimento: async (d) => enviados.push(d) }, servico: () => servico, ari: () => true, certDias: () => 42, log: silencio });
  await b.enviar();
  assert.equal(enviados[0].cert_dias, 42);
  assert.equal(diasDoCertificado('/nao/existe'), null);
  const agora = Date.parse('2026-11-30T00:00:00Z');
  assert.equal(diasDoCertificado(null, { validTo: 'Dec 20 00:00:00 2026 GMT', agora }), 20);
});

test('config (12/12, C27): VOZ_IA_MAX_POR_CONDOMINIO opcional (ausente = o serviço usa metade do pool, mínimo 2)', async () => {
  const { lerConfig } = await import('../src/config.js');
  const base = { VOZ_INTERNAL_TOKEN: 'a', VOZ_TOKEN_SECRET: 'b', VOZ_ARI_SENHA: 'c' };
  assert.equal(lerConfig(base).ia.maxPorCondominio, null);
  assert.equal(lerConfig({ ...base, VOZ_IA_MAX_POR_CONDOMINIO: '3' }).ia.maxPorCondominio, 3);
  assert.equal(lerConfig({ ...base, VOZ_IA_MAX_POR_CONDOMINIO: 'x' }).ia.maxPorCondominio, null);
  const { readFileSync } = await import('node:fs');
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(index, /maxPorCondominio: cfg\.ia\.maxPorCondominio/);
});
