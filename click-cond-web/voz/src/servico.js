// Serviço de chamadas: recebe os canais que o dialplan entrega ao Stasis
// `prestare`, conversa com a API e executa as ações da máquina de estados
// (chamada.js) no Asterisk pela ARI (adaptador em ari.js).
//
// Argumentos do Stasis (extensions.conf):
//   facial,<conta>,<numero>   facial registrado discou um ramal
//   entrar,<token>            app/console entrou por WebRTC (sip:entrar@...)
//   monitor,<conta>,<id>      monitor IP originado por nós atendeu
//   chamado,<conta>,<id>      facial chamado por nós (portaria_facial: o console liga para o facial) atendeu
//
// Portaria virtual (estado `ia` da chamada): um agente por chamada
// (src/ia/agente.js), criado pela fábrica `ia.criarAgente`. Desligada sem
// `ia.ativa` (VOZ_IA_ATIVA) e limitada a `ia.maxSessoes` (VOZ_IA_MAX_SESSOES)
// conversas ao mesmo tempo; recusada, a chamada fecha como não atendida com
// o som de indisponível. Nada abre portão a partir da IA: o DTMF de abrir só
// chega pelo controle (Autorizar do morador no pedido do portão).
//
// Escuta (src/escuta/escuta.js): quando o porteiro atende um facial, liga do console para um facial
// (portaria_facial, 01/12: snoop no canal do facial), o morador liga do app para o facial (unidade_facial,
// "Ver portão", 01/12: idem) ou o morador atende no app um facial_unidade, uma escuta isolada
// (snoop + externalMedia numa ponte própria) transcreve a voz do visitante para o painel/app. Desligada
// sem `escuta.ativa` (VOZ_ESCUTA_ATIVA), limitada a `escuta.max` (VOZ_ESCUTA_MAX); termina com a
// chamada ou pelo controle (escuta-parar). Falhar nunca derruba a chamada.
import { randomUUID } from 'node:crypto';
import { criarChamada, AVISO_TOQUE_RESPONSAVEL_IA } from './chamada.js';
import { verificarTokenVoz } from './token.js';
import { vigiarAudioRecebido } from './vigia-webrtc.js';

const CONTA_FACIAL = /^fac-?\d{1,10}$/;
const CONTA_MONITOR = /^mon-?\d{1,10}$/;
const NUMERO = /^\d{1,10}$/;
const TIPOS_FACIAL = new Set(['facial_unidade', 'facial_portaria']);
/** Chamadas que o serviço origina ao facial (console ou app do morador liga para o portão). */
const TIPOS_CHAMA_FACIAL = new Set(['portaria_facial', 'unidade_facial']);
const TIPOS_DE_ORIGEM = new Set(['portaria_unidade', 'unidade_portaria', 'portaria_facial', 'unidade_facial']);
/** portaria_facial: o facial é chamado com áudio e vídeo (sem isto o originate pode sair só com áudio). */
const FORMATOS_FACIAL = 'ulaw,alaw,h264';
const TOQUES = ['toque', 'toque_portaria', 'toque_morador_ia', 'ia_fim'];
const MAX_AVISO_IA = 300;
const PREFIXO_IA = 'prestare-ia-'; // canais externalMedia da IA e de apoio (prova e agente)
/** Aviso de LGPD ao visitante quando um morador passa a acompanhar pela câmera (14/12). */
const SOM_OBSERVADOR = 'o-morador-esta-acompanhando';
// Enquanto a gravação toca na ponte, a IA não ouve (agente.naoOuvir). O aviso tem fim conhecido (volta a
// ouvir nele; isto é o teto); o "vou passar para o morador" dura ~2 s e depois dele a IA só apresenta.
const SURDEZ_AVISO_MS = 6000;
const SURDEZ_ASSUMIU_MS = 2500;

const MENSAGEM_POR_MOTIVO = {
  nao_encontrado: 'apto-nao-encontrado',
  indisponivel: 'servico-indisponivel',
  limite: 'aguarde-para-chamar',
  // C25 (12/12): a API diz que a portaria virtual atenderia, mas a cota do dia (ou o teto do portão na hora) acabou.
  ia_cota: 'portaria-virtual-indisponivel',
};

const som = (nome) => `sound:prestare/${nome}`;

/**
 * atendida/encerrada: novas tentativas se a API falhar (5xx, rede). Somam ~120 s: cobre o EB
 * trocando de instância ou reiniciando sem perder o fim da chamada (R-deploy, 30/11).
 */
export const ESPERAS_EVENTO_MS = [500, 1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000];

/** novaChamada falhou antes de chegar à API: 2ª tentativa depois disto, ainda dentro do toque. */
export const ESPERA_NOVA_CHAMADA_MS = 1500;

/**
 * Só repete o novaChamada quando o pedido certamente não criou a chamada na API: erro de rede sem
 * resposta (conexão recusada/derrubada) ou 502/503 do balanceador. Prazo estourado, 500 e 504 podem
 * ter criado a chamada (repetir tocaria o morador duas vezes); 4xx e ok:false são resposta.
 */
function novaChamadaRepetivel(e) {
  if (e?.status) return e.status === 502 || e.status === 503;
  return e?.name !== 'TimeoutError' && e?.name !== 'AbortError';
}

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

export function criarServico({
  ari,
  api,
  segredo,
  relogio = Date.now,
  temporizador = TEMPORIZADOR_REAL,
  log = console,
  toquePadraoS = 30,
  toquePortariaPadraoS = 45,
  prova = null, // portaria virtual em prova (src/ia/prova.js); null = desligada
  ia = null, // { ativa, maxSessoes, criarAgente({ registrarCanal }) }; null = desligada
  escuta = null, // { ativa, max, criarEscuta({ registrarCanal }) }; null = desligada
}) {
  if (!segredo) throw new Error('VOZ_TOKEN_SECRET ausente');
  const confIa = {
    ativa: Boolean(ia?.ativa) && typeof ia?.criarAgente === 'function',
    maxSessoes: Number.isInteger(ia?.maxSessoes) && ia.maxSessoes > 0 ? ia.maxSessoes : 10,
    criarAgente: ia?.criarAgente ?? null,
  };
  // 12/12 (C27): teto de sessões normais por condomínio (padrão: metade do pool, no mínimo 2), para um
  // prédio (pico ou trote em vários faciais) não lotar a portaria virtual dos outros. Nunca passa do pool.
  confIa.maxPorCondominio = Math.min(
    confIa.maxSessoes,
    Number.isInteger(ia?.maxPorCondominio) && ia.maxPorCondominio > 0
      ? ia.maxPorCondominio
      : Math.max(2, Math.floor(confIa.maxSessoes / 2)),
  );
  const confEscuta = {
    ativa: Boolean(escuta?.ativa) && typeof escuta?.criarEscuta === 'function',
    max: Number.isInteger(escuta?.max) && escuta.max > 0 ? escuta.max : 5,
    criarEscuta: escuta?.criarEscuta ?? null,
  };

  const chamadas = new Map(); // id -> registro da chamada
  const porCanal = new Map(); // canal -> { id, papel: 'origem'|'participante'|'monitor' }
  const aguardando = new Set(); // canais esperando resposta da API
  const mortos = new Set(); // canais que caíram enquanto esperavam
  const portariaPendente = new Set(); // /portaria chegou antes de sabermos o id
  const iaPendente = new Set(); // /ia chegou antes de sabermos o id
  const esperandoChamada = new Map(); // canal -> { cid, claims, handle }: entrou antes da origem
  const encerradas = new Set(); // últimos ids encerrados (no máximo 500)
  let seqChamadas = 0;
  let criandoFacial = 0;
  const emAndamento = new Set();
  const canaisIa = new Map(); // canal -> aoCair: canais cujo dono é a prova/agente de IA
  const sessoesIa = new Map(); // agente da portaria virtual com sessão aberta → id do condomínio (ativasIa; C27)
  const escutasAtivas = new Set(); // escutas do porteiro ocupando vaga (teto VOZ_ESCUTA_MAX)
  // Drenagem (antes de reiniciar): recusa chamadas novas; as em curso terminam sozinhas.
  let drenando = false;
  // Contadores do batimento (zerados a cada leitura): IA lotada, escuta que não iniciou, escuta lotada.
  const contadores = { iaLotada: 0, escutaErro: 0, escutaLotada: 0 };

  const esperar = (ms) => new Promise((r) => temporizador.agendar(r, ms));

  function rastrear(p) {
    const q = Promise.resolve(p)
      .catch((e) => log.error(`[servico] ${e?.stack ?? e}`))
      .finally(() => emAndamento.delete(q));
    emAndamento.add(q);
    return q;
  }

  const desligar = (canal, motivo = 'normal') =>
    Promise.resolve(ari.hangup(canal, motivo)).catch(() => {});

  async function mensagemEDesligar(canal, nome) {
    try {
      await ari.answer(canal);
      await ari.tocar(canal, som(nome));
    } catch (e) {
      log.warn(`[servico] mensagem ${nome} não tocou: ${e.message}`);
    }
    await desligar(canal);
  }

  /** Canal cujo dono é a IA (prova/agente): no StasisEnd chama `aoCair` uma vez. `aoCair` nulo desfaz. */
  function registrarCanalIa(canal, aoCair) {
    if (typeof aoCair === 'function') canaisIa.set(canal, aoCair);
    else canaisIa.delete(canal);
  }

  // ---------------------------------------------------------------- registro

  function registrar(maquina) {
    const c = {
      id: maquina.id,
      maquina,
      origem: maquina.canalOrigem,
      monitores: new Map(), // canal -> conta (tocando)
      ponte: null,
      destino: null, // portaria_facial: canal do facial chamado por nós enquanto toca
      atendidoEm: null, // quando o facial (origem) foi atendido
      agente: null, // portaria virtual desta chamada (estado ia)
      escuta: null, // escuta do porteiro desta chamada (só facial atendido pelo porteiro)
      timers: new Map(),
      atendidos: new Set(),
      webrtc: new Set(), // canais que entraram pelo WebRTC (console/app): vigiados na conversa (vigia-webrtc.js)
      fila: Promise.resolve(),
      eventos: Promise.resolve(), // eventos à API em ordem, com novas tentativas
      seq: ++seqChamadas, // ordem de criação (conferirCanais ignora as mais novas que a consulta)
    };
    chamadas.set(c.id, c);
    porCanal.set(c.origem, { id: c.id, papel: 'origem' });
    log.info(`[chamada ${c.id}] ${maquina.tipo} criada (${maquina.estado})`);
    return c;
  }

  function limpar(c) {
    for (const h of c.timers.values()) temporizador.cancelar(h);
    c.timers.clear();
    for (const [canal, ref] of porCanal) if (ref.id === c.id) porCanal.delete(canal);
    if (chamadas.get(c.id) === c) chamadas.delete(c.id);
    lembrarEncerrada(c.id);
    derrubarEsperando(c.id);
    log.info(`[chamada ${c.id}] encerrada`);
  }

  // Ids encerrados há pouco: quem chega para eles é desligado na hora, sem esperar.
  function lembrarEncerrada(id) {
    encerradas.delete(id);
    encerradas.add(id);
    if (encerradas.size > 500) encerradas.delete(encerradas.values().next().value);
  }

  function processar(c, acoes) {
    if (!acoes?.length) return;
    c.fila = c.fila.then(() => executar(c, acoes));
    rastrear(c.fila);
  }

  async function executar(c, acoes) {
    for (const a of acoes) {
      try {
        await executarAcao(c, a);
      } catch (e) {
        log.warn(`[chamada ${c.id}] ação ${a.acao} falhou: ${e.message}`);
        if (a.acao === 'ponte' || a.acao === 'ponte_adicionar') {
          // Sem ponte não houve conversa: nada de "atendida" para a API.
          processar(c, c.maquina.falhou());
          break;
        }
      }
    }
    if (c.maquina.estado === 'encerrada' && chamadas.get(c.id) === c) limpar(c);
  }

  // ------------------------------------------------------- portaria virtual

  /**
   * Cria o agente da chamada e abre a conversa; desligada = não atendida. R-emerg (30/11): com 2+
   * sessões, a última vaga fica reservada à emergência — lotada (ou só a reservada livre), a API decide
   * (ia_lotada): porteiro online → portaria; senão a vaga reservada atende no modo emergência.
   */
  function iniciarIa(c, modo = 'normal') {
    if (c.agente) return;
    // C27 (12/12): sessões do condomínio desta chamada. Sem o condomínio (API antiga), só o pool global.
    const doCondominio = c.condominio == null ? 0 : [...sessoesIa.values()].filter((k) => k === c.condominio).length;
    let recusa = null;
    if (!confIa.ativa) recusa = 'desligada';
    else if (sessoesIa.size >= confIa.maxSessoes) recusa = 'lotada';
    else if (modo !== 'emergencia' && confIa.maxSessoes >= 2 && sessoesIa.size >= confIa.maxSessoes - 1) recusa = 'reservada';
    // No teto do condomínio, o mesmo caminho da IA lotada (porteiro online → portaria; senão emergência);
    // a emergência tem uma vaga a mais por condomínio, e não mais que isso.
    else if (c.condominio != null && doCondominio >= confIa.maxPorCondominio + (modo === 'emergencia' ? 1 : 0)) recusa = 'condominio';
    if (recusa === 'lotada' || recusa === 'reservada' || recusa === 'condominio') {
      contadores.iaLotada += 1; // métrica de IA lotada (a reservada também conta: só sobrou a vaga da emergência)
      const doCond = recusa === 'condominio' ? `; condomínio ${c.condominio} com ${doCondominio}/${confIa.maxPorCondominio}` : '';
      log.warn(`[ia] recusada: ${recusa} (chamada ${c.id}; ${sessoesIa.size}/${confIa.maxSessoes} sessões${doCond})`);
      const acoes = modo === 'emergencia' ? [] : c.maquina.iaLotada();
      processar(c, acoes.length ? acoes : c.maquina.iaTerminou({ resultado: 'nao_atendida' }));
      return;
    }
    if (recusa) {
      log.warn(`[ia] recusada: ${recusa} (chamada ${c.id}; ${sessoesIa.size}/${confIa.maxSessoes} sessões)`);
      processar(c, c.maquina.iaTerminou({ resultado: 'nao_atendida' }));
      return;
    }
    let agente;
    try {
      agente = confIa.criarAgente({ registrarCanal: registrarCanalIa, modo });
    } catch (e) {
      log.warn(`[ia] agente não foi criado (chamada ${c.id}): ${e.message}`);
      processar(c, c.maquina.iaTerminou({ resultado: 'nao_atendida' }));
      return;
    }
    c.agente = agente;
    sessoesIa.set(agente, c.condominio ?? null);
    let liberado = false;
    const liberar = () => {
      if (liberado) return;
      liberado = true;
      sessoesIa.delete(agente);
      rastrear(agente.ocioso()); // o ia/fim segue em segundo plano; ocioso() espera por ele
    };
    agente.aoTerminar((r) => {
      liberar();
      processar(c, c.maquina.iaTerminou(r));
    });
    agente.aoChamarMorador((toqueS, quem) => processar(c, c.maquina.chamarMoradorIa(toqueS, quem === 'responsavel' ? AVISO_TOQUE_RESPONSAVEL_IA : undefined)));

    // Não segura a fila da chamada: o visitante pode desligar enquanto a IA abre.
    rastrear((async () => {
      let r = null;
      try {
        r = await agente.iniciar({ idChamada: c.id, canalOrigem: c.origem, atendidoEm: c.atendidoEm });
      } catch (e) {
        log.warn(`[chamada ${c.id}] portaria virtual não iniciou: ${e.message}`);
        await agente.encerrar('erro');
      }
      if (!r?.ok) {
        // O agente já liberou tudo (e mandou o ia/fim com erro); aoTerminar não dispara.
        liberar();
        processar(c, c.maquina.iaTerminou({ resultado: 'nao_atendida' }));
        return;
      }
      if (chamadas.get(c.id) !== c || c.maquina.estado !== 'ia') {
        // A chamada fechou enquanto a IA abria: nada pode sobrar.
        await agente.encerrar('origem');
        liberar();
        if (r.ponte && r.ponte !== c.ponte) await Promise.resolve(ari.destruirPonte(r.ponte)).catch(() => {});
        return;
      }
      c.ponte = r.ponte; // ponte criada pelo agente: o serviço a destrói no fim
    })());
  }

  // ------------------------------------------------------- escuta do porteiro

  /** Cria a escuta e a inicia depois que o `atendida` chegou à API; não segura a fila da chamada. */
  function iniciarEscuta(c) {
    if (!confEscuta.ativa || c.escuta) return;
    if (escutasAtivas.size >= confEscuta.max) {
      log.warn(`[escuta] recusada: lotada (chamada ${c.id}; ${escutasAtivas.size}/${confEscuta.max})`);
      contadores.escutaLotada += 1;
      // Como no caminho normal: o `atendida` (c.eventos) chega à API antes do fim da escuta.
      rastrear(c.eventos
        .then(() => api.escutaFim(c.id, 'lotada'))
        .catch((e) => log.warn(`[chamada ${c.id}] escuta lotada não chegou à API: ${e.message}`)));
      return;
    }
    let e;
    try {
      e = confEscuta.criarEscuta({ registrarCanal: registrarCanalIa });
    } catch (err) {
      log.warn(`[escuta] não foi criada (chamada ${c.id}): ${err.message}`);
      contadores.escutaErro += 1;
      return;
    }
    c.escuta = e;
    escutasAtivas.add(e);
    // O `atendida` (c.eventos, com novas tentativas) chega à API antes do início da escuta.
    rastrear(c.eventos.then(async () => {
      if (c.escuta !== e) return; // parada (fim da chamada, porteiro) antes de começar: a vaga já voltou
      let r = null;
      try {
        // O snoop ouve quem está no facial (canalFacial): a origem nos tipos do facial; na portaria_facial e na
        // unidade_facial (01/12: o console ou o app ligou para o facial), o canal do facial que atendeu — nunca a
        // origem (ouviria o porteiro ou o morador, e o aviso de gravação tocaria para ele).
        const canalOuvido = c.maquina.canalFacial;
        if (!canalOuvido) throw new Error('sem o canal do facial');
        r = await e.iniciar({ idChamada: c.id, canalOrigem: canalOuvido });
      } catch (err) {
        log.warn(`[chamada ${c.id}] escuta não iniciou: ${err.message}`);
      }
      if (!r?.ok) {
        if (r?.motivo !== 'recusada') contadores.escutaErro += 1; // recusada = a API não quis (não é erro)
        if (c.escuta === e) c.escuta = null;
        escutasAtivas.delete(e);
      }
    }));
  }

  /** Para a escuta da chamada (se houver); a vaga volta quando o parar termina. */
  function pararEscutaDe(c, motivo) {
    const e = c.escuta;
    if (!e) return false;
    c.escuta = null;
    let parada;
    try {
      parada = e.parar(motivo); // chamado agora, no mesmo tique (antes de os canais da chamada caírem)
    } catch (err) {
      parada = Promise.reject(err);
    }
    rastrear(Promise.resolve(parada)
      .catch((err) => log.warn(`[chamada ${c.id}] escuta não parou: ${err.message}`))
      .finally(() => escutasAtivas.delete(e)));
    return true;
  }

  // ------------------------------------------------------------------ ações

  async function atender(c, canal) {
    if (c.atendidos.has(canal)) return;
    c.atendidos.add(canal);
    await ari.answer(canal);
    // A portaria virtual só junta o facial à ponte ESPERA_ACK_MS depois disto (ia/ponte-ia.js).
    if (canal === c.origem) c.atendidoEm = relogio();
  }

  function cancelarTimer(c, nome) {
    const h = c.timers.get(nome);
    if (h !== undefined) {
      temporizador.cancelar(h);
      c.timers.delete(nome);
    }
  }

  function desligarMonitores(c) {
    for (const canal of c.monitores.keys()) {
      porCanal.delete(canal);
      desligar(canal);
    }
    c.monitores.clear();
  }

  /** O facial que ainda toca (portaria_facial) é derrubado junto com a chamada. */
  function desligarDestino(c) {
    const canal = c.destino;
    if (!canal) return;
    c.destino = null;
    porCanal.delete(canal);
    desligar(canal);
  }

  /**
   * Conversa começou: vigia o áudio que chega de quem entrou pelo WebRTC (a origem do console/app e quem
   * atendeu pelo console/app). 20 s sem áudio = o aparelho sumiu sem desligar; o canal é derrubado e o
   * fim normal dele encerra a chamada e solta o facial (14/12). Faciais e monitores (SIP) não entram.
   */
  function vigiarWebrtc(c) {
    for (const canal of new Set([c.origem, c.maquina.canalAtendido])) {
      if (!canal || !c.webrtc.has(canal)) continue;
      const nome = `vigia-webrtc:${canal}`;
      rastrear(vigiarAudioRecebido({
        ari,
        canal,
        log,
        tag: `[chamada ${c.id}]`,
        ativo: () => chamadas.get(c.id) === c && c.maquina.estado === 'atendida',
        agendar: (fn, ms) => {
          cancelarTimer(c, nome);
          c.timers.set(nome, temporizador.agendar(() => {
            c.timers.delete(nome);
            rastrear(fn());
          }, ms));
        },
        aoCair: () => rastrear(desligar(canal)),
      }));
    }
  }

  async function fixarVideo(c) {
    // Vídeo só vem do facial (a origem; na portaria_facial, o facial que atendeu); se o Asterisk cair
    // no softmix, fixa a fonte.
    const fonte = c.maquina.canalFacial;
    if (fonte && ari.definirVideo) {
      await Promise.resolve()
        .then(() => ari.definirVideo(c.ponte, fonte))
        .catch((e) => log.info(`[chamada ${c.id}] fonte de vídeo não definida: ${e.message}`));
    }
  }

  /**
   * Chamada que passou pela IA: a ponte nasceu em softmix (IA + canal mudo + facial) e o morador entrou no
   * meio; sem keyframe o vídeo dele congelava. Depois que a IA e o canal mudo saíram, facial e morador
   * vão para uma ponte nova de 2 (como na chamada direta). Falha: segue na ponte antiga.
   */
  async function moverParaPonteNova(c) {
    const antiga = c.ponte;
    const canais = [c.origem, c.maquina.canalAtendido].filter(Boolean);
    if (!antiga || canais.length < 2 || c.maquina.estado !== 'atendida') return;
    let nova = null;
    try {
      nova = await ari.criarPonte();
      await ari.adicionarNaPonte(nova, canais);
    } catch (e) {
      log.warn(`[chamada ${c.id}] troca de ponte falhou (segue na antiga): ${e.message}`);
      if (nova) await Promise.resolve(ari.destruirPonte(nova)).catch(() => {});
      return;
    }
    c.ponte = nova;
    await fixarVideo(c);
    await Promise.resolve(ari.destruirPonte(antiga)).catch(() => {});
    log.info(`[chamada ${c.id}] morador da IA movido para ponte nova`);
  }

  /** Tira o observador (cai, mudo falhou, não pôde entrar): avisa a máquina/API e desliga o canal. */
  function tirarObservador(c, canal) {
    porCanal.delete(canal);
    c.observadoresNaPonte?.delete(canal);
    processar(c, c.maquina.observadorSaiu(canal));
    rastrear(desligar(canal));
  }

  /** O aviso de LGPD na ponte (uma vez por chamada); true só se tocou inteiro. */
  function tocarAvisoObservador(c) {
    if (!c.ponte || !ari.tocarNaPonteAteFim) return Promise.resolve(false);
    c.agente?.naoOuvir?.(SURDEZ_AVISO_MS); // a gravação na ponte não é fala do visitante
    return Promise.resolve()
      .then(() => ari.tocarNaPonteAteFim(c.ponte, som(SOM_OBSERVADOR)))
      .finally(() => c.agente?.voltarAOuvir?.())
      .then((estado) => estado === 'done', (e) => {
        log.warn(`[chamada ${c.id}] aviso do observador não tocou: ${e.message}`);
        return false;
      });
  }

  /**
   * Observador: espera o aviso (o dele, ou o de quem chegou antes) e só então entra na ponte. Aviso que
   * não tocou: ninguém entra (LGPD) e o próximo observador toca de novo.
   */
  async function entrarObservador(c, a) {
    if (a.aviso) c.avisoObservador = tocarAvisoObservador(c);
    const ok = await (c.avisoObservador ?? Promise.resolve(false));
    if (!ok) {
      if (a.aviso) {
        c.maquina.avisoObservadorFalhou();
        c.avisoObservador = null;
      }
      if (c.maquina.observadores.get(a.uid) === a.canal) tirarObservador(c, a.canal);
      return;
    }
    // Saiu ou foi trocado enquanto o aviso tocava: não entra.
    if (c.maquina.observadores.get(a.uid) !== a.canal) return;
    // A IA acabou ou está saindo: não entra numa ponte que vai perder o facial.
    if (c.maquina.estado !== 'ia' || !c.ponte || !c.agente?.ativo()) {
      tirarObservador(c, a.canal);
      return;
    }
    try {
      await ari.adicionarNaPonte(c.ponte, [a.canal]);
    } catch (e) {
      log.warn(`[chamada ${c.id}] observador ${a.canal} não entrou na ponte: ${e.message}`);
      tirarObservador(c, a.canal);
      return;
    }
    (c.observadoresNaPonte ??= new Set()).add(a.canal);
    // A IA só fica sabendo quando é verdade: o aviso tocou e o morador está na ponte.
    c.agente?.observadorPresente?.();
    await fixarVideo(c);
  }

  async function executarAcao(c, a) {
    switch (a.acao) {
      case 'tocar_origem':
        await ari.ring(c.origem);
        return;
      case 'atender_origem':
        await atender(c, c.origem);
        return;
      case 'atender_canal':
        await atender(c, a.canal);
        return;
      case 'ponte':
        // Chamada que nós fazemos ao facial: ponte de mistura com vídeo de fonte única (ver ari.criarPonte).
        if (!c.ponte) c.ponte = await ari.criarPonte();
        await ari.adicionarNaPonte(c.ponte, a.canais);
        await fixarVideo(c);
        return;
      case 'ponte_adicionar':
        // Morador chamado pela IA entra na ponte em que o facial já está, ANTES de a IA e o canal mudo
        // saírem (ia_morador_atendeu vem depois): o facial termina numa ponte de 2 só com o morador.
        if (!c.ponte) throw new Error('a ponte da portaria virtual não existe');
        await ari.adicionarNaPonte(c.ponte, a.canais);
        c.agente?.moradorNaPonte?.(); // a IA e o canal mudo esperam isto para sair
        await fixarVideo(c);
        return;
      case 'cancelar_toques':
        for (const nome of TOQUES) cancelarTimer(c, nome);
        return;
      case 'desligar_monitores':
        desligarMonitores(c);
        return;
      case 'agendar':
        cancelarTimer(c, a.nome);
        c.timers.set(a.nome, temporizador.agendar(() => {
          c.timers.delete(a.nome);
          processar(c, c.maquina.expirou(a.nome));
        }, a.s * 1000));
        return;
      case 'evento':
        enviarEvento(c, a);
        if (a.evento === 'atendida') vigiarWebrtc(c);
        return;
      case 'ligar_monitor': {
        if (!CONTA_MONITOR.test(a.conta)) return;
        const canal = `prestare-mon-${c.id}-${randomUUID().slice(0, 8)}`;
        c.monitores.set(canal, a.conta);
        porCanal.set(canal, { id: c.id, papel: 'monitor' });
        try {
          await ari.originar({ endpoint: `PJSIP/${a.conta}`, appArgs: `monitor,${a.conta},${c.id}`, timeoutS: c.maquina.toqueS, canal });
        } catch (e) {
          c.monitores.delete(canal);
          porCanal.delete(canal);
          log.warn(`[chamada ${c.id}] monitor ${a.conta} não tocou: ${e.message}`);
        }
        return;
      }
      case 'ligar_facial': {
        // portaria_facial: o console liga para o facial. O canal entra no Stasis (chamado,...) quando
        // o facial atende; caiu antes disso = não atendida (aoFim); nem saiu = falha.
        if (!CONTA_FACIAL.test(a.conta ?? '')) {
          processar(c, c.maquina.facialNaoAtendeu({ falha: true }));
          return;
        }
        const canal = `prestare-fac-${c.id}-${randomUUID().slice(0, 8)}`;
        c.destino = canal;
        porCanal.set(canal, { id: c.id, papel: 'destino' });
        try {
          await ari.originar({
            endpoint: `PJSIP/${a.conta}`,
            appArgs: `chamado,${a.conta},${c.id}`,
            timeoutS: c.maquina.toqueS,
            canal,
            // unidade_facial: quem liga é o morador pelo app (o facial mostra "Morador").
            callerId: c.maquina.tipo === 'unidade_facial' ? 'Morador' : 'Portaria',
            formatos: FORMATOS_FACIAL,
          });
        } catch (e) {
          if (c.destino === canal) c.destino = null;
          porCanal.delete(canal);
          log.warn(`[chamada ${c.id}] facial ${a.conta} não tocou: ${e.message}`);
          processar(c, c.maquina.facialNaoAtendeu({ falha: true }));
        }
        return;
      }
      case 'recusar_canal':
        porCanal.delete(a.canal);
        await desligar(a.canal, 'busy');
        return;
      case 'tocar_mensagem':
        try {
          await atender(c, c.origem);
          await ari.tocar(c.origem, som(a.som));
        } catch (e) {
          log.warn(`[chamada ${c.id}] mensagem ${a.som} não tocou: ${e.message}`);
        }
        return;
      case 'tocar_mensagem_ponte':
        if (c.ponte) rastrear(ari.tocarNaPonte(c.ponte, som(a.som)));
        return;
      case 'iniciar_ia':
        iniciarIa(c, a.modo);
        return;
      case 'iniciar_escuta':
        // Morador chamado pela IA: a escuta espera a IA sair da ponte e a troca para a ponte nova
        // (apresentação, até ~8 s), para o aviso de gravação não tocar por cima dela. Se a chamada
        // acabar antes, nada inicia.
        if (c.agente?.ativo()) c.escutaAposIa = true;
        else iniciarEscuta(c);
        return;
      case 'escuta_apos_ia':
        if (c.escutaAposIa && c.maquina.estado === 'atendida') iniciarEscuta(c);
        c.escutaAposIa = false;
        return;
      case 'mover_ponte':
        await moverParaPonteNova(c);
        return;
      // Observador da portaria virtual (14/12): mudo, entra na ponte só depois do aviso gravado.
      case 'mutar_canal':
        // Sem o mudo do servidor o observador não entra (revisão 14/12): sai antes do observador_entrar.
        try {
          await ari.mutar(a.canal, true);
        } catch (e) {
          log.warn(`[chamada ${c.id}] mudo de ${a.canal} falhou: ${e.message}; observador sai`);
          tirarObservador(c, a.canal);
        }
        return;
      case 'desmutar_canal':
        await Promise.resolve(ari.mutar?.(a.canal, false)).catch((e) => log.warn(`[chamada ${c.id}] desmutar ${a.canal} falhou: ${e.message}`));
        return;
      case 'observador_entrar':
        // Já saiu (caiu, mudo falhou): não toca o aviso por ele; se era o dele, o próximo toca.
        if (c.maquina.observadores.get(a.uid) !== a.canal) {
          if (a.aviso) c.maquina.avisoObservadorFalhou();
          return;
        }
        porCanal.set(a.canal, { id: c.id, papel: 'observador' });
        rastrear(entrarObservador(c, a));
        return;
      case 'desligar_observadores':
        for (const canal of a.canais) {
          porCanal.delete(canal);
          c.observadoresNaPonte?.delete(canal);
        }
        await Promise.all(a.canais.map((canal) => desligar(canal)));
        return;
      case 'tocar_ponte':
        if (c.ponte) {
          c.agente?.naoOuvir?.(SURDEZ_ASSUMIU_MS);
          rastrear(Promise.resolve(ari.tocarNaPonte(c.ponte, som(a.som))).catch(() => {}));
        }
        return;
      case 'ia_aviso':
        c.agente?.aviso(a.texto);
        return;
      case 'ia_morador_atendeu':
        // A IA apresenta a pessoa e sai da ponte sozinha (até 8 s); a fila não espera.
        if (c.agente) {
          rastrear(c.agente.moradorAtendeu(a.uid));
          // Depois que a IA e o canal mudo saem, facial e morador vão para uma ponte nova (a de 2 do
          // caminho direto); só então a escuta começa.
          c.agente.aoTerminar((r) => {
            if (r?.motivo !== 'morador' || chamadas.get(c.id) !== c) return;
            processar(c, [{ acao: 'mover_ponte' }, { acao: 'escuta_apos_ia' }]);
          });
        }
        return;
      case 'ia_encerrar':
        if (c.agente) rastrear(c.agente.encerrar(a.motivo));
        return;
      case 'desligar_tudo': {
        for (const h of c.timers.values()) temporizador.cancelar(h);
        c.timers.clear();
        desligarMonitores(c);
        desligarDestino(c);
        // A escuta para antes de os canais caírem (o snoop do facial sai primeiro).
        pararEscutaDe(c, 'chamada');
        // Rede de segurança: o agente nunca sobrevive à chamada (encerrar é idempotente).
        if (c.agente) rastrear(c.agente.encerrar(c.maquina.papelAtendido ? 'morador' : 'erro'));
        const canais = [c.origem, c.maquina.canalAtendido].filter(Boolean);
        await Promise.all(canais.map((canal) => desligar(canal)));
        if (c.ponte) {
          await Promise.resolve(ari.destruirPonte(c.ponte)).catch(() => {});
          c.ponte = null;
        }
        return;
      }
      default:
        log.warn(`[chamada ${c.id}] ação desconhecida ${a.acao}`);
    }
  }

  // toque_esgotado e portaria_esgotada: a resposta da API decide o próximo
  // passo; API fora = encerra (não deixa o visitante preso no toque).
  const PERGUNTAS = {
    toque_esgotado: { validos: ['portaria', 'ia'], aplicar: (c, p) => c.maquina.resposta(p) },
    portaria_esgotada: { validos: ['ia'], aplicar: (c, p) => c.maquina.respostaPortaria(p) },
    // R-emerg: IA lotada → porteiro online (portaria); senão a vaga reservada no modo emergência.
    ia_lotada: {
      validos: ['portaria'],
      aplicar: (c, p) => c.maquina.respostaIaLotada(
        p === 'portaria' ? 'portaria' : confIa.ativa && sessoesIa.size < confIa.maxSessoes ? 'emergencia' : 'encerrar',
      ),
    },
  };

  function enviarEvento(c, a) {
    const { acao: _acao, ...ev } = a;
    const pergunta = PERGUNTAS[ev.evento];
    if (pergunta) {
      // Trava do voz desligada: a portaria esgotada fecha como na Entrega 1, sem perguntar.
      if (ev.evento === 'portaria_esgotada' && !confIa.ativa) {
        processar(c, pergunta.aplicar(c, 'encerrar'));
        return;
      }
      rastrear(
        Promise.resolve()
          .then(() => api.evento(c.id, ev))
          .then((r) => (pergunta.validos.includes(r?.proximo) ? r.proximo : 'encerrar'), (e) => {
            log.warn(`[chamada ${c.id}] ${ev.evento} sem resposta da API: ${e.message}`);
            return 'encerrar';
          })
          .then((proximo) => processar(c, pergunta.aplicar(c, proximo))),
      );
      return;
    }
    c.eventos = c.eventos.then(() => enviarComTentativas(c.id, ev));
    rastrear(c.eventos);
  }

  // atendida/encerrada: novas tentativas com backoff (ESPERAS_EVENTO_MS, ~120 s) se a API falhar.
  async function enviarComTentativas(id, ev) {
    const esperas = ESPERAS_EVENTO_MS;
    for (let i = 0; ; i += 1) {
      try {
        await api.evento(id, ev);
        return;
      } catch (e) {
        // 4xx é resposta da API (recusou o evento): repetir não muda nada.
        if (e?.status >= 400 && e.status < 500) {
          log.warn(`[chamada ${id}] API recusou o evento ${ev.evento} (${e.status}); sem nova tentativa`);
          return;
        }
        if (i >= esperas.length) {
          log.error(`[chamada ${id}] evento ${ev.evento} não chegou à API depois de ${i + 1} tentativas: ${e.message}`);
          return;
        }
        log.warn(`[chamada ${id}] evento ${ev.evento} falhou (${e.message}); nova tentativa em ${esperas[i]} ms`);
        await esperar(esperas[i]);
      }
    }
  }

  // Quem atende pode chegar antes da origem (INVITE do console/app ainda
  // juntando candidatos ICE) ou antes de a API responder ao facial: espera
  // até 10 s pela chamada daquele id.
  function esperarChamada(canal, claims) {
    if (esperandoChamada.size >= 200) return desligar(canal);
    const handle = temporizador.agendar(() => {
      if (esperandoChamada.delete(canal)) {
        log.warn(`[chamada ${claims.cid}] ${claims.papel} esperou 10 s e a chamada não apareceu`);
        rastrear(desligar(canal));
      }
    }, 10_000);
    esperandoChamada.set(canal, { cid: claims.cid, claims, handle });
    return undefined;
  }

  function liberarEsperando(c) {
    for (const [canal, e] of [...esperandoChamada]) {
      if (e.cid !== c.id) continue;
      temporizador.cancelar(e.handle);
      esperandoChamada.delete(canal);
      juntar(c, canal, e.claims);
    }
  }

  function derrubarEsperando(cid) {
    for (const [canal, e] of [...esperandoChamada]) {
      if (e.cid !== cid) continue;
      temporizador.cancelar(e.handle);
      esperandoChamada.delete(canal);
      rastrear(desligar(canal));
    }
  }

  // Morador chamado pela IA: só entra com o agente ativo. Terminando (dreno, liberação), o agente vai
  // tirar o facial da ponte; o morador ficaria sem ele. Aceito, o agente é avisado no mesmo tique (o
  // facial passa a ficar na ponte com o morador aconteça o que acontecer).
  function entradaNaIa(c, canal, entrar) {
    if (c.maquina.estado !== 'ia') return entrar();
    if (!c.agente?.ativo()) {
      log.info(`[chamada ${c.id}] ${canal} chegou com a portaria virtual terminando: recusado`);
      return [{ acao: 'recusar_canal', canal }];
    }
    const acoes = entrar();
    if (c.maquina.canalAtendido === canal) c.agente.moradorEntrando?.();
    return acoes;
  }

  function juntar(c, canal, claims) {
    c.webrtc.add(canal);
    const acoes = entradaNaIa(c, canal, () => c.maquina.entrou({ papel: claims.papel, uid: claims.uid, canal, modo: claims.modo }));
    if (c.maquina.canalAtendido === canal) porCanal.set(canal, { id: c.id, papel: 'participante' });
    // Observador aceito: registrado já (revisão 14/12) — se o app cair antes de as ações rodarem, o aoFim o tira.
    if (claims.modo === 'observar' && c.maquina.observadores.get(claims.uid) === canal) porCanal.set(canal, { id: c.id, papel: 'observador' });
    processar(c, acoes);
  }

  // ------------------------------------------------------- entrada de canais

  async function facial(canal, conta, numero) {
    if (!CONTA_FACIAL.test(conta ?? '')) return desligar(canal);
    if (!NUMERO.test(numero ?? '')) return mensagemEDesligar(canal, 'apto-nao-encontrado');

    // Prova da portaria virtual: o facial de teste discou um número da lista.
    const modeloProva = prova?.casa(conta, numero);
    if (modeloProva) return prova.atender(canal, modeloProva);

    // Drenando para reiniciar: nada de chamada nova (a API nem é consultada).
    if (drenando) return mensagemEDesligar(canal, 'servico-indisponivel');

    aguardando.add(canal);
    criandoFacial += 1;
    let r = null;
    try {
      try {
        r = await api.novaChamada(conta, numero);
      } catch (e) {
        if (!novaChamadaRepetivel(e)) throw e;
        log.warn(`[servico] novaChamada ${conta}/${numero} falhou (${e.message}); nova tentativa em ${ESPERA_NOVA_CHAMADA_MS} ms`);
        await esperar(ESPERA_NOVA_CHAMADA_MS);
        if (mortos.has(canal)) throw new Error('o visitante desligou antes da 2ª tentativa', { cause: e });
        r = await api.novaChamada(conta, numero);
      }
    } catch (e) {
      log.warn(`[servico] novaChamada ${conta}/${numero} falhou: ${e.message}`);
    } finally {
      criandoFacial -= 1;
    }

    if (!r || r.ok !== true || !Number.isInteger(r.id) || chamadas.has(r.id)) {
      aguardando.delete(canal);
      const morreu = mortos.delete(canal);
      if (morreu) return undefined;
      const nome = (r && r.ok === false && MENSAGEM_POR_MOTIVO[r.motivo]) || 'servico-indisponivel';
      return mensagemEDesligar(canal, nome);
    }

    let dados = null;
    try {
      dados = await api.chamada(r.id);
    } catch (e) {
      log.warn(`[chamada ${r.id}] sem dados da API, usando tempos padrão: ${e.message}`);
    }

    // API nova informa o tipo; API antiga não → facial_unidade.
    const tipoApi = dados?.tipo ?? r.tipo;
    const tipoFacial = TIPOS_FACIAL.has(tipoApi) ? tipoApi : 'facial_unidade';
    // Estado `ia` pode vir já na resposta da criação (facial_portaria sem porteiro) ou nos dados.
    const nasceNaIa = dados?.estado === 'ia' || r.estado === 'ia';

    const c = registrar(criarChamada({
      id: r.id,
      tipo: tipoFacial,
      toqueS: Number(r.toque_s) || toquePadraoS,
      toquePortariaS: Number(dados?.toque_portaria_s) || toquePortariaPadraoS,
      canalOrigem: canal,
      monitores: Array.isArray(r.monitores) ? r.monitores : [],
      relogio,
    }));
    // C27 (12/12): o teto de sessões de IA por condomínio conta por isto (API antiga não manda: só o global).
    c.condominio = Number.isInteger(dados?.id_condominio) ? dados.id_condominio : null;
    aguardando.delete(canal);
    processar(c, c.maquina.iniciar());
    // Unidade sem app: a API manda para a portaria antes de nos dar o id.
    if (portariaPendente.delete(r.id) || dados?.estado === 'portaria') {
      processar(c, c.maquina.forcarPortaria());
    }
    // Portaria virtual (facial_portaria sem porteiro, ou unidade sem app): nasce falando com a IA.
    if (iaPendente.delete(r.id) || nasceNaIa) {
      processar(c, c.maquina.forcarIa());
    }
    if (mortos.delete(canal)) {
      porCanal.delete(canal);
      processar(c, c.maquina.origemDesligou());
    }
    liberarEsperando(c);
    return undefined;
  }

  async function entrar(canal, token) {
    const claims = verificarTokenVoz(token, segredo, Math.floor(relogio() / 1000));
    if (!claims) return desligar(canal);

    if (claims.papel === 'origem') {
      if (chamadas.has(claims.cid) || drenando) return desligar(canal);
      aguardando.add(canal);
      let dados = null;
      try {
        dados = await api.chamada(claims.cid);
      } catch (e) {
        log.warn(`[chamada ${claims.cid}] origem sem dados da API: ${e.message}`);
      }
      aguardando.delete(canal);
      const morreu = mortos.delete(canal);
      if (!dados || !TIPOS_DE_ORIGEM.has(dados.tipo) || dados.estado === 'encerrada' || chamadas.has(claims.cid)) {
        if (!chamadas.has(claims.cid)) derrubarEsperando(claims.cid);
        return morreu ? undefined : desligar(canal);
      }
      const c = registrar(criarChamada({
        id: claims.cid,
        tipo: dados.tipo,
        toqueS: Number(dados.toque_s) || toquePadraoS,
        toquePortariaS: Number(dados.toque_portaria_s) || toquePortariaPadraoS,
        canalOrigem: canal,
        monitores: Array.isArray(dados.monitores) ? dados.monitores : [],
        // portaria_facial: conta SIP do facial a chamar (inválida = a chamada falha sem originar nada).
        contaFacial: CONTA_FACIAL.test(dados.conta_facial ?? '') ? dados.conta_facial : null,
        uidOrigem: claims.uid,
        relogio,
      }));
      c.webrtc.add(canal);
      processar(c, c.maquina.iniciar());
      if (morreu) {
        porCanal.delete(canal);
        processar(c, c.maquina.origemDesligou());
      }
      liberarEsperando(c);
      return undefined;
    }

    const c = chamadas.get(claims.cid);
    if (!c) return encerradas.has(claims.cid) ? desligar(canal) : esperarChamada(canal, claims);
    juntar(c, canal, claims);
    return undefined;
  }

  function monitor(canal, conta, idTexto) {
    const c = chamadas.get(Number(idTexto));
    if (!c || !c.monitores.has(canal)) return desligar(canal);
    c.monitores.delete(canal);
    porCanal.delete(canal);
    const acoes = entradaNaIa(c, canal, () => c.maquina.monitorAtendeu(conta, canal));
    if (c.maquina.canalAtendido === canal) {
      porCanal.set(canal, { id: c.id, papel: 'participante' });
      c.atendidos.add(canal);
    }
    processar(c, acoes);
    return undefined;
  }

  /** portaria_facial: o facial que chamamos atendeu (o canal originado entra no Stasis já atendido). */
  function facialChamado(canal, idTexto) {
    const c = chamadas.get(Number(idTexto));
    if (!c || !canal || c.destino !== canal) return desligar(canal);
    c.destino = null;
    const acoes = c.maquina.facialAtendeu(canal);
    if (c.maquina.canalAtendido === canal) {
      porCanal.set(canal, { id: c.id, papel: 'participante' });
      c.atendidos.add(canal);
    } else {
      porCanal.delete(canal);
    }
    processar(c, acoes);
    return undefined;
  }

  function aoIniciar({ canal, args }) {
    // Canal externalMedia da IA: quem o criou (prova/agente) cuida dele. Sem dono (nasceu depois de a
    // conversa acabar, ou de uma execução anterior), ninguém derrubaria: derruba aqui.
    if (String(canal).startsWith(PREFIXO_IA)) {
      if (canaisIa.has(canal)) return undefined;
      log.warn(`[ia] canal ${canal} sem dono entrou no Stasis: derrubando`);
      return desligar(canal);
    }
    const [tipo, a, b] = args ?? [];
    if (tipo === 'facial') return facial(canal, a, b);
    if (tipo === 'entrar') return entrar(canal, a);
    if (tipo === 'monitor') return monitor(canal, a, b);
    if (tipo === 'chamado') return facialChamado(canal, b);
    return desligar(canal);
  }

  function aoFim({ canal }) {
    // Canal da IA caiu: vira erro do agente (nunca "origem desligou").
    const donoIa = canaisIa.get(canal);
    if (donoIa) {
      canaisIa.delete(canal);
      try {
        donoIa();
      } catch (e) {
        log.warn(`[servico] aviso de fim do canal ${canal} falhou: ${e.message}`);
      }
      return;
    }
    const espera = esperandoChamada.get(canal);
    if (espera) {
      temporizador.cancelar(espera.handle);
      esperandoChamada.delete(canal);
      return;
    }
    if (aguardando.has(canal)) {
      mortos.add(canal);
      return;
    }
    const ref = porCanal.get(canal);
    if (!ref) return;
    porCanal.delete(canal);
    const c = chamadas.get(ref.id);
    if (!c) return;
    if (ref.papel === 'origem') processar(c, c.maquina.origemDesligou());
    else if (ref.papel === 'observador') {
      c.observadoresNaPonte?.delete(canal);
      processar(c, c.maquina.observadorSaiu(canal));
    }
    else if (ref.papel === 'participante') processar(c, c.maquina.participanteDesligou(canal));
    else if (ref.papel === 'monitor') c.monitores.delete(canal);
    else if (ref.papel === 'destino') {
      // O facial chamado caiu antes de atender (recusou, ocupado, sem resposta).
      if (c.destino === canal) c.destino = null;
      processar(c, c.maquina.facialNaoAtendeu());
    }
  }

  ari.aoIniciar((ev) => rastrear(aoIniciar(ev)));
  ari.aoFim((ev) => rastrear(aoFim(ev)));

  /** Comando que chegou antes de a API devolver o id: vale quando a chamada aparecer (60 s). */
  function guardarPendente(conjunto, id, rotulo) {
    conjunto.add(id);
    temporizador.agendar(() => {
      if (conjunto.delete(id)) log.warn(`[chamada ${id}] pedido de ${rotulo} descartado: o id não apareceu em 60 s`);
    }, 60_000);
  }

  // ------------------------------------------------- comandos do controle

  return {
    /**
     * Controle `assumir` (API, 14/12): o observador `uid` toma a conversa da IA. Só quem já está na ponte
     * (o aviso tocou) e com o agente ativo; false = não assumiu (a API devolve 409).
     */
    assumir(id, uid) {
      const c = chamadas.get(id);
      if (!c || !c.agente?.ativo()) return false;
      const canal = c.maquina.observadores.get(uid);
      if (canal === undefined || !c.observadoresNaPonte?.has(canal)) return false;
      const acoes = c.maquina.assumir(uid);
      if (!acoes.length) return false;
      c.observadoresNaPonte.delete(canal);
      porCanal.set(canal, { id: c.id, papel: 'participante' });
      c.atendidos?.add(canal);
      c.agente.moradorEntrando?.();
      processar(c, acoes);
      return true;
    },

    forcarPortaria(id) {
      const c = chamadas.get(id);
      if (c) {
        processar(c, c.maquina.forcarPortaria());
        return true;
      }
      if (criandoFacial > 0) {
        // Só vale para a chamada com este id, quando a resposta da API chegar.
        guardarPendente(portariaPendente, id, 'portaria');
        return true;
      }
      return false;
    },

    /** API → voz: a portaria virtual atende agora (sem app, todos recusaram). */
    forcarIa(id) {
      const c = chamadas.get(id);
      if (c) {
        processar(c, c.maquina.forcarIa());
        return true;
      }
      if (criandoFacial > 0) {
        guardarPendente(iaPendente, id, 'portaria virtual');
        return true;
      }
      return false;
    },

    /** API → voz: aviso à IA (resposta do pedido, morador recusou...). */
    avisoIa(id, texto) {
      const c = chamadas.get(id);
      const t = String(texto ?? '').trim().slice(0, MAX_AVISO_IA);
      if (!c || !t || c.maquina.estado !== 'ia' || !c.agente?.ativo()) return false;
      c.agente.aviso(t);
      return true;
    },

    async dtmf(id, digitos) {
      const c = chamadas.get(id);
      // DTMF de abrir só vai ao facial de uma chamada atendida ou com a IA
      // (abertura pelo Autorizar do morador no pedido do portão). Na portaria_facial o facial é o
      // canal que atendeu (canalFacial só existe depois de atender).
      const estado = c?.maquina.estado;
      const canalFacial = c?.maquina.canalFacial;
      if (!c || !canalFacial || (estado !== 'atendida' && estado !== 'ia')) return false;
      try {
        await ari.enviarDtmf(canalFacial, digitos);
        return true;
      } catch (e) {
        log.warn(`[chamada ${id}] dtmf falhou: ${e.message}`);
        return false;
      }
    },

    encerrar(id) {
      const c = chamadas.get(id);
      if (!c) return false;
      processar(c, c.maquina.encerrar());
      return true;
    },

    ativas: () => chamadas.size,

    /** Chamadas registradas + as que ainda esperam a API (a drenagem espera este número chegar a 0). */
    emCurso: () => chamadas.size + aguardando.size,

    /** Modo drenagem (antes de reiniciar): recusa chamadas novas; as em curso seguem até o fim. */
    drenar() {
      if (!drenando) log.info(`[voz] drenando: chamadas novas recusadas (${chamadas.size} em curso)`);
      drenando = true;
    },
    drenando: () => drenando,

    /**
     * Drenagem (12/12, C19): manda o mesmo [sistema] a todas as conversas com a IA abertas (a
     * drenagem avisa as que ainda falam perto do teto). Devolve quantas receberam.
     */
    avisarIa(texto) {
      let n = 0;
      for (const c of chamadas.values()) {
        if (c.maquina.estado === 'ia' && c.agente?.ativo()) {
          c.agente.aviso(texto);
          n += 1;
        }
      }
      return n;
    },

    /** Contadores desde a última leitura (batimento por minuto): IA lotada, escuta com erro/lotada. */
    lerContadores() {
      const lidos = { ...contadores };
      for (const k of Object.keys(contadores)) contadores[k] = 0;
      return lidos;
    },

    /** Conversas da portaria virtual abertas agora (teto VOZ_IA_MAX_SESSOES). */
    ativasIa: () => sessoesIa.size,

    /** Controle (escuta-parar): o porteiro desliga a escuta; a chamada segue. */
    pararEscuta(id) {
      const c = chamadas.get(id);
      return c ? pararEscutaDe(c, 'porteiro') : false;
    },

    /** Escutas do porteiro ocupando vaga agora (teto VOZ_ESCUTA_MAX). */
    ativasEscuta: () => escutasAtivas.size,

    registrarCanalIa,

    /**
     * Desligamento (SIGTERM): cada chamada ativa vira "encerrada falha" na API,
     * com teto total para não segurar a saída do processo. Em `ia`, o agente
     * encerra com erro antes (ia/fim).
     */
    async encerrarTodasPorFalha({ tetoMs = 3000 } = {}) {
      for (const [canal, e] of [...esperandoChamada]) {
        temporizador.cancelar(e.handle);
        esperandoChamada.delete(canal);
        desligar(canal);
      }
      for (const c of [...chamadas.values()]) processar(c, c.maquina.falhou());
      let h;
      const teto = new Promise((r) => { h = temporizador.agendar(r, tetoMs); });
      await Promise.race([this.ocioso(), teto]);
      temporizador.cancelar(h);
    },

    /** Marco de criação: pegue antes de pedir a lista de canais ao Asterisk. */
    marco: () => seqChamadas,

    /**
     * Depois de a ARI reconectar: encerra como falha as chamadas cujos canais
     * (origem, ou o participante numa conversa) não existem mais no Asterisk.
     * Se só o canal da IA (ou o canal mudo de apoio) sumiu, o agente encerra
     * com erro (o visitante ouve o som de indisponível).
     */
    conferirCanais(existentes, marco = Infinity) {
      let n = 0;
      for (const c of [...chamadas.values()]) {
        if (c.seq > marco) continue; // criada depois de a lista de canais ser pedida
        const participante = c.maquina.estado === 'atendida' ? c.maquina.canalAtendido : null;
        if (!existentes.has(c.origem) || (participante && !existentes.has(participante))) {
          log.warn(`[chamada ${c.id}] canais sumiram durante a queda da ARI: encerrando como falha`);
          processar(c, c.maquina.falhou());
          n += 1;
        } else if (c.agente?.ativo() && [c.agente.canalIa, c.agente.canalRalo].some((k) => k && !existentes.has(k))) {
          log.warn(`[chamada ${c.id}] canal da portaria virtual sumiu durante a queda da ARI: encerrando o agente`);
          rastrear(c.agente.encerrar('erro'));
          n += 1;
        }
      }
      return n;
    },

    /**
     * Depois de a ARI reconectar: canais da IA (prestare-ia-*) que estão no Stasis sem dono (o hangup
     * falhou durante a queda, ou nasceram depois do fim) são derrubados. Devolve quantos.
     */
    async derrubarCanaisIaOrfaos(canaisNoStasis) {
      const orfaos = [...canaisNoStasis].filter((k) => String(k).startsWith(PREFIXO_IA) && !canaisIa.has(k));
      for (const canal of orfaos) log.warn(`[ia] canal ${canal} sem dono depois da reconexão: derrubando`);
      await Promise.all(orfaos.map((canal) => desligar(canal)));
      return orfaos.length;
    },

    /** Espera todo o trabalho assíncrono em curso (testes e desligamento). */
    async ocioso() {
      while (emAndamento.size) await Promise.all([...emAndamento]);
    },
  };
}
