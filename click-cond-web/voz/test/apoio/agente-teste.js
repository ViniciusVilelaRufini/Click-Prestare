// Arnês do agente para os testes da conversa (desencontros de 12/12): o mesmo de ia-agente.test.js
// (relógio, mídia, ARI e API falsos), num módulo à parte para os testes novos não dependerem do
// arquivo grande. Nada vai à AWS nem à API de verdade.
import assert from 'node:assert/strict';
import { criarAgente } from '../../src/ia/agente.js';
import { criarMotorFalso } from './motor-falso.js';

export const silencio = { info() {}, warn() {}, error() {} };
const tick = () => new Promise((r) => setImmediate(r));
export const assentar = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };

/** Relógio e temporizador falsos: `avancar(ms)` dispara, em ordem, o que vencer. */
export function tempoFalso(inicio = 1_000_000) {
  let agora = inicio;
  let seq = 0;
  const ativos = new Map();
  const relogio = () => agora;
  const temporizador = {
    agendar(fn, ms) { seq += 1; ativos.set(seq, { fn, em: agora + Math.max(0, ms) }); return seq; },
    cancelar(h) { ativos.delete(h); },
  };
  async function avancar(ms) {
    const alvo = agora + ms;
    for (;;) {
      let prox = null;
      for (const [h, t] of ativos) {
        if (t.em <= alvo && (!prox || t.em < prox[1].em || (t.em === prox[1].em && h < prox[0]))) prox = [h, t];
      }
      if (!prox) break;
      ativos.delete(prox[0]);
      agora = Math.max(agora, prox[1].em);
      prox[1].fn();
      await assentar(3);
    }
    agora = alvo;
    await assentar();
  }
  return { relogio, temporizador, avancar };
}

/** Mídia falsa: a fila "toca" no relógio falso (32 bytes por ms). */
function midiaFalsa(relogio) {
  let filaAte = 0;
  const m = {
    porta: 41000,
    formato: 'ulaw',
    fala: null,
    enviados: 0,
    quadrosEnviados: () => m.enviados,
    aoAudio() {},
    tocar(pcm) { filaAte = Math.max(relogio(), filaAte) + pcm.length / 32; },
    limpar() { filaAte = relogio(); },
    filaMs: () => Math.max(0, filaAte - relogio()),
    ultimaFalaEm: () => m.fala,
    async fechar() {},
  };
  return m;
}

function ariFalso() {
  return {
    async tocar() {},
    async midiaExterna() {},
    async criarPonte() { return 'ponte-ia'; },
    async adicionarNaPonte() {},
    async removerDaPonte() {},
    async destruirPonte() {},
    async hangup() {},
  };
}

export const CONTEXTO = Object.freeze({
  condominio: 'Residencial Boa Vista',
  portao: 'Portão social',
  tipo: 'facial_unidade',
  unidade: 'A 106',
  motivo: 'nao_atendeu',
  instrucao_entregas: null,
});

export function apiFalsa(over = {}) {
  const chamadas = [];
  const reg = (nome, ...args) => chamadas.push([nome, ...args]);
  return {
    chamadas,
    de: (nome) => chamadas.filter((c) => c[0] === nome),
    async iaContexto(id) { reg('iaContexto', id); return { ...CONTEXTO }; },
    async iaUnidade(id, texto, nome) { reg('iaUnidade', id, texto, ...(nome === undefined ? [] : [nome])); return { encontrada: true, rotulo: 'A 106' }; },
    async iaEsperado(id, nome, extra) { reg('iaEsperado', id, nome, ...(extra === undefined ? [] : [extra])); return { esperado: 'nao' }; },
    async iaPedido(id, p) { reg('iaPedido', id, p); return { ok: true, estado: 'pendente' }; },
    async iaSituacao(id) { reg('iaSituacao', id); return { estado: 'pendente' }; },
    async iaChamar(id, p) { reg('iaChamar', id, p); return { ok: true, toque_s: 30 }; },
    async iaResponsavel(id, p) { reg('iaResponsavel', id, p); return { ok: true, toque_s: 30 }; },
    async iaPergunta(id, q) { reg('iaPergunta', id, q); return { resposta: 'A piscina fecha às 22 h.' }; },
    async iaAlerta(id, a) { reg('iaAlerta', id, a); return { ok: true }; },
    async iaFoto(id) { reg('iaFoto', id); return { ok: true }; },
    async iaFim(id, r) { reg('iaFim', id, r); return { ok: true }; },
    ...over,
  };
}

/** Agente conversando (o iniciar já deu ok). `ctx` troca campos do contexto da API. */
export async function conversando({ api = apiFalsa(), ctx = null, config = {}, log = silencio } = {}) {
  if (ctx) api.iaContexto = async () => ({ ...CONTEXTO, ...ctx });
  const tempo = tempoFalso();
  const motor = criarMotorFalso();
  const midias = [];
  const terminos = [];
  const agente = criarAgente({
    ari: ariFalso(),
    api,
    motorPara: () => motor,
    abrirMidia: async () => { const m = midiaFalsa(tempo.relogio); midias.push(m); return m; },
    temporizador: tempo.temporizador,
    relogio: tempo.relogio,
    log,
    config: { modelo: 'amazon.nova-2-5-sonic', voz: 'carolina', sensibilidade: 'MEDIUM', ...config },
    registrarCanal: () => {},
    uuid: () => 'u1',
  });
  agente.aoTerminar((r) => terminos.push(r));
  const r = await agente.iniciar({ idChamada: 42, canalOrigem: 'fac1', atendidoEm: tempo.relogio() - 1000 });
  assert.equal(r.ok, true);
  await assentar();
  return { tempo, api, motor, midias, agente, terminos };
}

export const sistemas = (t) => t.motor.textos.filter((x) => x.startsWith('[sistema]'));
export const ultimoSistema = (t) => sistemas(t).at(-1) ?? '';
export const COBRANCA_AVISO = 'Você ainda não chamou avisar_morador. Chame agora com os dados que já tem.';
export const cobrancas = (t, frase = COBRANCA_AVISO) => sistemas(t).filter((x) => x.includes(frase)).length;
export const DESPEDIDA_SILENCIO = 'A pessoa ficou em silêncio. Despeça-se e encerre.';
export const despediuPorSilencio = (t) => sistemas(t).some((x) => x.includes(DESPEDIDA_SILENCIO));

/** Unidade identificada e nome perguntado e respondido (o mesmo comCadastro de ia-agente.test.js). */
export async function comCadastro(t) {
  await t.motor.chamarFerramenta('identificar_unidade', { texto: 'bloco A 106' });
  t.motor.falarIa('Qual é o seu nome completo?');
  t.motor.falarUsuario('Ana Lima');
  await t.tempo.avancar(3000);
}

/** Relatório do fim (ia/fim) depois de encerrar a chamada. */
export async function relatorioDoFim(t) {
  await t.agente.encerrar('origem');
  await t.agente.ocioso();
  return t.api.de('iaFim')[0][2];
}

/**
 * tirar_foto com o relógio falso andando: desde 12/12 (tempo-turnos 6) a foto espera a fala da IA que
 * ainda está na fila tocar, e a espera anda no relógio falso.
 */
export async function tirarFoto(t, args = {}) {
  let pronto = false;
  const p = t.motor.chamarFerramenta('tirar_foto', args).finally(() => { pronto = true; });
  for (let i = 0; i < 40 && !pronto; i += 1) await t.tempo.avancar(250);
  return p;
}
