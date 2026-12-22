// Harness do serviço + agente da portaria virtual (extraído de ia-servico.test.js para os testes do
// observador, 14/12). ARI, motor, mídia e API falsos.
import { criarServico } from '../../src/servico.js';
import { criarAgente } from '../../src/ia/agente.js';
import { assinarTokenVoz } from '../../src/token.js';
import { criarMotorFalso } from './motor-falso.js';

export const SEGREDO = 'segredo-de-teste-com-32-caracteres!!';
export const tick = () => new Promise((r) => setImmediate(r));
export const assentar = async (n = 10) => { for (let i = 0; i < n; i += 1) await tick(); };

export function logFalso() {
  const linhas = [];
  const reg = (nivel) => (m) => linhas.push([nivel, String(m)]);
  return { linhas, info: reg('info'), warn: reg('warn'), error: reg('error') };
}

// Relógio e temporizador falsos: `avancar(ms)` dispara, em ordem, o que vencer.
export function tempoFalso(inicio = 1_800_000_000_000) {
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
      await assentar(4);
    }
    agora = alvo;
    await assentar();
  }
  return { relogio, temporizador, avancar, ativos };
}

// Mídia falsa: a fila "toca" no relógio falso (32 bytes por ms).
export function midiaFalsa(relogio) {
  let filaAte = 0;
  const m = {
    porta: 41000,
    formato: 'ulaw',
    fechada: 0,
    aoAudio() {},
    tocar(pcm) { filaAte = Math.max(relogio(), filaAte) + pcm.length / 32; },
    limpar() { filaAte = relogio(); },
    filaMs: () => Math.max(0, filaAte - relogio()),
    ultimaFalaEm: () => null,
    async fechar() { m.fechada += 1; },
  };
  return m;
}

export function ariFalso() {
  const ops = [];
  let ini = null;
  let fim = null;
  let pontes = 0;
  const ari = {
    ops,
    aoIniciar(fn) { ini = fn; },
    aoFim(fn) { fim = fn; },
    async ring(c) { ops.push(['ring', c]); },
    async answer(c) { ops.push(['answer', c]); },
    async hangup(c, m) { ops.push(['hangup', c, m]); },
    async tocar(c, media) { ops.push(['tocar', c, media]); },
    async criarPonte() { pontes += 1; ops.push(['criarPonte', `p${pontes}`]); return `p${pontes}`; },
    async adicionarNaPonte(p, canais) {
      ops.push(['adicionarNaPonte', p, canais]);
      if (canais.some((c) => ari.falharAdicionar?.has(c))) throw new Error('canal sumiu');
    },
    async removerDaPonte(p, canais) { ops.push(['removerDaPonte', p, canais]); },
    async definirVideo(p, c) { ops.push(['definirVideo', p, c]); },
    async tocarNaPonte(p, media) { ops.push(['tocarNaPonte', p, media]); },
    // Observador (14/12): toque na ponte que espera o fim; `resultadoTocarPonte` decide ('done' | 'failed').
    resultadoTocarPonte: 'done',
    segurarTocarPonte: null,
    async tocarNaPonteAteFim(p, media) {
      ops.push(['tocarNaPonteAteFim', p, media]);
      if (ari.segurarTocarPonte) await ari.segurarTocarPonte;
      return ari.resultadoTocarPonte;
    },
    falharMutar: false,
    async mutar(c, ligado) {
      ops.push([ligado ? 'mutar' : 'desmutar', c]);
      if (ari.falharMutar) throw new Error('ARI fora');
    },
    // Canais cujo adicionarNaPonte falha (observador da portaria virtual, 14/12).
    falharAdicionar: new Set(),
    async destruirPonte(p) { ops.push(['destruirPonte', p]); },
    async midiaExterna(o) { ops.push(['midiaExterna', o.canal]); },
    async originar(o) { ops.push(['originar', o]); },
    async enviarDtmf(c, d) { ops.push(['enviarDtmf', c, d]); },
    iniciar: (canal, args) => ini({ canal, args }),
    fim: (canal) => fim({ canal }),
    de: (nome) => ops.filter((o) => o[0] === nome),
    desligados: () => ops.filter((o) => o[0] === 'hangup').map((o) => o[1]),
  };
  return ari;
}

const CONTEXTO = {
  condominio: 'Residencial Boa Vista',
  portao: 'Portão social',
  tipo: 'facial_unidade',
  unidade: 'A 106',
  motivo: 'nao_atendeu',
  instrucao_entregas: null,
};

export function apiFalsa(over = {}) {
  const chamadas = [];
  const reg = (...c) => chamadas.push(c);
  const api = {
    chamadas,
    proximoId: 77,
    proximoToque: 'ia',
    proximoPortaria: 'ia',
    tipo: 'facial_unidade',
    estado: 'chamando',
    de: (nome) => chamadas.filter((c) => c[0] === nome),
    eventos: () => chamadas.filter((c) => c[0] === 'evento').map((c) => c[2]),
    async novaChamada(conta, numero) {
      reg('novaChamada', conta, numero);
      return { ok: true, id: api.proximoId++, toque_s: 30, monitores: [] };
    },
    async chamada(id) {
      reg('chamada', id);
      return { id, tipo: api.tipo, estado: api.estado, toque_s: 30, toque_portaria_s: 45, monitores: [] };
    },
    async evento(id, ev) {
      reg('evento', id, ev);
      if (ev.evento === 'toque_esgotado') return { proximo: api.proximoToque };
      if (ev.evento === 'portaria_esgotada') return { proximo: api.proximoPortaria };
      return { ok: true };
    },
    async iaContexto(id) { reg('iaContexto', id); return { ...CONTEXTO }; },
    async iaChamar(id) { reg('iaChamar', id); return { ok: true, toque_s: 30 }; },
    async iaFim(id, r) { reg('iaFim', id, r); return { ok: true }; },
    ...over,
  };
  return api;
}

export function montar({ ativa = true, maxSessoes = 10, maxPorCondominio = undefined, api = apiFalsa(), roteiro = {}, escuta = null } = {}) {
  const tempo = tempoFalso();
  const ari = ariFalso();
  const log = logFalso();
  const motores = [];
  const midias = [];
  let n = 0;
  const modos = [];
  const agentes = [];
  const guardar = (a) => { agentes.push(a); return a; };
  const criarAgenteIa = ({ registrarCanal, modo }) => (modos.push(modo ?? 'normal'), guardar(criarAgente({
    ari,
    api,
    motorPara: () => { const m = criarMotorFalso(roteiro); motores.push(m); return m; },
    abrirMidia: async () => { const m = midiaFalsa(tempo.relogio); midias.push(m); return m; },
    temporizador: tempo.temporizador,
    relogio: tempo.relogio,
    log,
    config: { modelo: 'amazon.nova-2-5-sonic', voz: 'carolina', sensibilidade: 'MEDIUM', modo },
    registrarCanal,
    uuid: () => `u${++n}`,
  })));
  const servico = criarServico({
    ari,
    api,
    segredo: SEGREDO,
    relogio: tempo.relogio,
    temporizador: tempo.temporizador,
    log,
    ia: { ativa, maxSessoes, maxPorCondominio, criarAgente: criarAgenteIa },
    escuta,
  });
  // Sessões abertas: motor, mídia e agentes ativos no serviço.
  const sessoesAbertas = () =>
    motores.filter((m) => m.opcoes && !m.fim).length
    + midias.filter((m) => !m.fechada).length
    + servico.ativasIa();
  const token = (claims) => assinarTokenVoz({ nome: 'X', ...claims }, SEGREDO, Math.floor(tempo.relogio() / 1000));
  return { tempo, ari, api, log, motores, midias, servico, sessoesAbertas, token, modos, agentes };
}

/** Facial disca, o toque esgota, a API manda para a IA e o facial entra na ponte (600 ms depois do answer). */
export async function ateIa(t, { canal = 'fac1' } = {}) {
  t.ari.iniciar(canal, ['facial', 'fac-12', '106']);
  await assentar();
  await t.tempo.avancar(30_000);
  await assentar();
  await t.tempo.avancar(1000);
}

export const encerradas = (api) => api.eventos().filter((e) => e.evento === 'encerrada');
