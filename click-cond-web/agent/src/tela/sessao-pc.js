'use strict';

/**
 * agent/src/tela/sessao-pc.js — uma sessão de tela inteira no ajudante (forma B, D4/D7).
 *
 * 1. Abre o `prestare-tela.exe --captura` e manda a faixa ("Conectando o suporte da Prestare…").
 * 2. Espera `faixa_visivel` (10 s). Sem ela, encerra SEM conectar: nunca há acesso silencioso.
 * 3. Só então conecta na API (socket.io, `auth.tela_pc` = token curto). No `connect`, a faixa mostra quem
 *    está vendo e começa o laço de quadros.
 * 4. Quadros sob demanda: um em voo (pedido ao nativo → ack da API), 500 ms parado e 200 ms com comando nos
 *    últimos 3 s; `igual` não vai à rede; ack falho libera o voo e o próximo é completo.
 * 5. Comandos: `destacar` sempre; o resto só com `controle === true` do último `tela:estado` (a API confere
 *    também). Cursor vai volatile; tela bloqueada vai como `tela:pc-estado`.
 * 6. Fim: Encerrar na faixa ou nativo morto → `tela:encerrar-pc` (ack 3 s); `tela:estado` encerrada;
 *    25 s sem socket; `connect_error` com o socket inativo (a API recusou o handshake); ou `encerrar()`.
 *    Sempre: `{sair:true}` ao nativo, kill em 2 s e disconnect. No Encerrar da faixa, entrada e quadros param
 *    na hora (antes do ack da API).
 * 7. `{t:'local', mouse, teclado}` do nativo = comando descartado porque o porteiro está usando o mouse ou o
 *    teclado (a entrada local tem prioridade): vai à operadora como `tela:pc-estado {local:true}` (volatile, no
 *    máximo um por segundo) e vira aviso no log, no máximo um a cada 10 s.
 *
 * O token nunca vai para o log.
 */

const PRAZO_FAIXA_MS = 10000;
const RITMO_MS = 500;
const RITMO_ATIVO_MS = 200;
const JANELA_ATIVO_MS = 3000;
const PRAZO_ACK_QUADRO_MS = 5000;
const PRAZO_ACK_ENCERRAR_MS = 3000;
const SEM_CONEXAO_MS = 25000;
const PRAZO_SAIR_MS = 2000;
const PRAZO_RESPOSTA_NATIVO_MS = 10000;
const AVISO_LOCAL_A_CADA_MS = 10000;
const LOCAL_OPERADORA_A_CADA_MS = 1000;

function fracao(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function criarSessaoPc({
  sid,
  token,
  url,
  operadora = '',
  controle = false,
  abrirNativo,
  io,
  log = console,
  agora = Date.now,
  relogio = { setTimeout, clearTimeout },
  aoEstado = () => {},
}) {
  let estado = 'faixa';
  let nativo = null;
  let socket = null;
  let nativoSaiu = false;
  let encerrando = null;
  let aguardandoNativo = false;
  let enviandoRede = false;
  let pedirCompleto = true;
  let ultimoComando = Number.NEGATIVE_INFINITY;
  let avisoLocalEm = Number.NEGATIVE_INFINITY;
  let localOperadoraEm = Number.NEGATIVE_INFINITY;
  // Encerrar pedido (faixa ou nativo morto): nada de entrada nem de quadro enquanto o ack da API não volta.
  let parando = false;
  let bloqueada = false;
  let controleAtual = controle === true;
  let operadoraAtual = typeof operadora === 'string' ? operadora : '';
  let aoSairNativo = null;
  const timers = { faixa: null, quadro: null, resposta: null, semConexao: null };
  let resolverFim;
  const fim = new Promise((r) => (resolverFim = r));

  const L = (nivel, m) => {
    try {
      (log[nivel] || log.log)(`sessão ${sid}: ${m}`);
    } catch {
      /* log nunca derruba */
    }
  };

  function armar(nome, fn, ms) {
    desarmar(nome);
    const h = relogio.setTimeout(() => {
      timers[nome] = null;
      fn();
    }, ms);
    if (h && typeof h.unref === 'function') h.unref();
    timers[nome] = h;
  }

  function desarmar(nome) {
    if (timers[nome]) relogio.clearTimeout(timers[nome]);
    timers[nome] = null;
  }

  function conectado() {
    return Boolean(socket && socket.connected);
  }

  function faixa(conectando) {
    if (nativo && !nativoSaiu) nativo.enviar({ faixa: { operadora: operadoraAtual, controle: controleAtual, conectando } });
  }

  // ------------------------------------------------------------ quadros

  function ritmo() {
    return agora() - ultimoComando < JANELA_ATIVO_MS ? RITMO_ATIVO_MS : RITMO_MS;
  }

  function agendarQuadro(ms) {
    if (timers.quadro || estado !== 'ativa' || parando) return;
    armar('quadro', pedirQuadro, ms);
  }

  function pedirQuadro() {
    if (estado !== 'ativa' || parando || !conectado() || aguardandoNativo || enviandoRede) return;
    aguardandoNativo = true;
    nativo.enviar({ quadro: { completo: pedirCompleto } });
    pedirCompleto = false;
    // O nativo sempre responde (quadro, igual ou erro); se não responder, não trava o laço.
    armar(
      'resposta',
      () => {
        aguardandoNativo = false;
        pedirCompleto = true;
        agendarQuadro(ritmo());
      },
      PRAZO_RESPOSTA_NATIVO_MS,
    );
  }

  function respostaDoNativo() {
    aguardandoNativo = false;
    desarmar('resposta');
  }

  function quadroDoNativo(c, jpeg) {
    respostaDoNativo();
    if (estado !== 'ativa' || parando || !conectado()) {
      pedirCompleto = true;
      return;
    }
    const meta = { sid, seq: c.seq, x: c.x, y: c.y, w: c.w, h: c.h, larg: c.larg, alt: c.alt, completo: c.completo === true };
    enviandoRede = true;
    let envio;
    try {
      envio = Promise.resolve(socket.timeout(PRAZO_ACK_QUADRO_MS).emitWithAck('tela:quadro', meta, jpeg));
    } catch (e) {
      envio = Promise.reject(e);
    }
    envio
      .then((r) => {
        if (!r || r.ok !== true) pedirCompleto = true;
      })
      .catch(() => {
        pedirCompleto = true;
      })
      .finally(() => {
        enviandoRede = false;
        agendarQuadro(ritmo());
      });
  }

  // ------------------------------------------------------------ nativo

  function aoRegistro({ cabecalho: c, jpeg } = {}) {
    if (!c || estado === 'encerrada') return;
    switch (c.t) {
      case 'faixa_visivel':
        if (estado === 'faixa') {
          desarmar('faixa');
          conectar();
        }
        return;
      case 'quadro':
        quadroDoNativo(c, jpeg);
        return;
      case 'igual':
        respostaDoNativo();
        agendarQuadro(ritmo());
        return;
      case 'erro':
        respostaDoNativo();
        pedirCompleto = true;
        L('warn', `ajudante nativo: ${String(c.msg || '').slice(0, 200)}`);
        agendarQuadro(ritmo());
        return;
      case 'cursor':
        if (estado === 'ativa' && conectado() && fracao(c.x) && fracao(c.y)) {
          const cur = { sid, x: c.x, y: c.y };
          if (typeof c.processo === 'string' && c.processo) cur.processo = c.processo;
          if (typeof c.titulo === 'string' && c.titulo) cur.titulo = c.titulo;
          socket.volatile.emit('tela:cursor', cur);
        }
        return;
      case 'bloqueada':
        bloqueada = c.valor === true;
        try {
          aoEstado({ bloqueada });
        } catch {
          /* aviso ao agente é extra */
        }
        if (conectado()) socket.emit('tela:pc-estado', { sid, bloqueada });
        return;
      case 'encerrar':
        void avisarEncerrarPc('encerrada no computador');
        return;
      case 'local': {
        const agoraMs = agora();
        // A operadora vê "o porteiro está usando…" por uns 2 s: um aviso por segundo basta.
        if (estado === 'ativa' && conectado() && agoraMs - localOperadoraEm >= LOCAL_OPERADORA_A_CADA_MS) {
          localOperadoraEm = agoraMs;
          socket.volatile.emit('tela:pc-estado', { sid, local: true, mouse: c.mouse === true, teclado: c.teclado === true });
        }
        if (agoraMs - avisoLocalEm < AVISO_LOCAL_A_CADA_MS) return;
        avisoLocalEm = agoraMs;
        const oque = c.teclado === true ? (c.mouse === true ? 'o mouse e o teclado' : 'o teclado') : 'o mouse';
        L('log', `comando descartado: o porteiro está usando ${oque} (a entrada local tem prioridade)`);
        return;
      }
      default:
    }
  }

  function aoSaiu() {
    nativoSaiu = true;
    if (aoSairNativo) aoSairNativo();
    if (!encerrando) void avisarEncerrarPc('faixa fechada');
  }

  // ------------------------------------------------------------ socket

  function conectar() {
    estado = 'conectando';
    try {
      socket = io(url, { path: '/api/socket.io', transports: ['websocket'], auth: { tela_pc: token }, reconnectionDelay: 1000 });
    } catch (e) {
      L('error', `não conectou na Prestare: ${(e && e.message) || e}`);
      void encerrar('não conectou na Prestare');
      return;
    }
    armar('semConexao', () => encerrar('sem conexão com a Prestare'), SEM_CONEXAO_MS);
    socket.on('connect', () => {
      if (estado === 'encerrada') return;
      desarmar('semConexao');
      estado = 'ativa';
      faixa(false);
      pedirCompleto = true;
      if (bloqueada) socket.emit('tela:pc-estado', { sid, bloqueada });
      L('log', 'conectada');
      agendarQuadro(0);
    });
    socket.on('disconnect', (motivo) => {
      if (estado === 'encerrada') return;
      estado = 'conectando';
      desarmar('quadro');
      faixa(true);
      if (motivo === 'io server disconnect') {
        // A API derrubou (token não vale mais ou sessão encerrada): o socket.io não volta sozinho.
        void encerrar('a Prestare desconectou');
        return;
      }
      L('warn', `conexão caiu (${motivo}); tentando de novo`);
      armar('semConexao', () => encerrar('sem conexão com a Prestare'), SEM_CONEXAO_MS);
    });
    socket.on('connect_error', (e) => {
      L('warn', `falha ao conectar: ${(e && e.message) || e}`);
      // Inativo = o socket.io não vai tentar de novo (a API recusou o token no handshake): encerra já.
      if (socket && socket.active === false && estado !== 'encerrada') void encerrar('a Prestare recusou a conexão');
    });
    socket.on('tela:estado', (e) => {
      if (!e || typeof e !== 'object' || (e.sid !== undefined && e.sid !== sid) || estado === 'encerrada') return;
      if (e.status === 'encerrada') {
        void encerrar(typeof e.motivo === 'string' && e.motivo ? e.motivo : 'encerrada pela Prestare');
        return;
      }
      if (typeof e.controle === 'boolean') controleAtual = e.controle === true;
      if (typeof e.operadora === 'string') operadoraAtual = e.operadora;
      faixa(!conectado());
    });
    socket.on('tela:comando-pc', (c) => {
      if (!c || typeof c !== 'object' || c.sid !== sid || estado !== 'ativa' || parando) return;
      if (c.tipo === 'destacar') {
        if (!fracao(c.x) || !fracao(c.y)) return;
        ultimoComando = agora();
        nativo.enviar({ destacar: { x: c.x, y: c.y } });
        return;
      }
      // Ver ≠ controlar: conferido aqui também (a API já confere). Recusado não acelera os quadros.
      if (controleAtual !== true) return;
      ultimoComando = agora();
      nativo.enviar({ entrada: c });
    });
    socket.on('tela:quadro-pedido', (p) => {
      if (parando || (p && p.sid !== undefined && p.sid !== sid)) return;
      pedirCompleto = true;
    });
  }

  let avisando = null;
  function avisarEncerrarPc(motivo) {
    if (encerrando) return encerrando;
    parando = true;
    // A faixa sai sozinha 2 s depois do Encerrar, antes do ack de 3 s: um aviso só.
    if (!avisando) avisando = avisarUmaVez(motivo);
    return avisando;
  }

  async function avisarUmaVez(motivo) {
    desarmar('quadro');
    if (conectado()) {
      try {
        await socket.timeout(PRAZO_ACK_ENCERRAR_MS).emitWithAck('tela:encerrar-pc', { sid });
      } catch {
        /* sem resposta: a API encerra pela graça */
      }
    }
    return encerrar(motivo);
  }

  // ------------------------------------------------------------ interface

  function esperarNativo(ms) {
    if (!nativo || nativoSaiu) return Promise.resolve(true);
    return new Promise((resolve) => {
      let feito = false;
      const acabar = (v) => {
        if (feito) return;
        feito = true;
        aoSairNativo = null;
        resolve(v);
      };
      aoSairNativo = () => acabar(true);
      const h = relogio.setTimeout(() => acabar(false), ms);
      if (h && typeof h.unref === 'function') h.unref();
    });
  }

  function encerrar(motivo = 'encerrada') {
    if (encerrando) return encerrando;
    encerrando = (async () => {
      estado = 'encerrada';
      for (const nome of Object.keys(timers)) desarmar(nome);
      if (nativo && !nativoSaiu) {
        nativo.enviar({ sair: true });
        if (!(await esperarNativo(PRAZO_SAIR_MS))) {
          try {
            nativo.matar();
          } catch {
            /* já saiu */
          }
        }
      }
      if (socket) {
        try {
          socket.disconnect();
        } catch {
          /* já desconectado */
        }
      }
      L('log', `encerrada: ${motivo}`);
      resolverFim(motivo);
    })();
    return encerrando;
  }

  /** Abre a faixa e conduz a sessão. Resolve com o motivo quando ela termina. */
  function iniciar() {
    try {
      nativo = abrirNativo();
      nativo.on('registro', aoRegistro);
      nativo.on('saiu', aoSaiu);
    } catch (e) {
      L('error', `ajudante nativo não abriu: ${(e && e.message) || e}`);
      nativo = null;
      void encerrar('ajudante nativo não abriu');
      return fim;
    }
    faixa(true);
    armar('faixa', () => encerrar('a faixa não apareceu'), PRAZO_FAIXA_MS);
    return fim;
  }

  return { iniciar, encerrar, estado: () => estado };
}

module.exports = { criarSessaoPc, SEM_CONEXAO_MS, PRAZO_FAIXA_MS };
