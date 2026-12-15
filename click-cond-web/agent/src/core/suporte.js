'use strict';

/**
 * agent/src/core/suporte.js — pedidos de suporte remoto vindos da nuvem
 * (`suporte: [{ id, acao, args, ttl_ms }]` na resposta do poll; a API só os
 * entrega a agente que declara a capacidade `suporte`).
 *
 * Regra de ouro: NADA aqui bloqueia ou atrasa o laço do poll nem o despachante
 * de comandos (abertura de porta). `receber` é síncrono, nunca lança e só
 * enfileira; a execução roda numa cadeia própria, um pedido por vez, em ordem,
 * fora do laço.
 *
 * `agente.reiniciar`: devolve `{ ok: true, dados: { reiniciando: true } }`
 * ANTES de marcar o reinício; a saída (exit 0) só acontece com o despachante
 * ocioso, ou ao fim de um teto de 5 min mesmo ocupado. O supervisor do serviço
 * (tarefa SYSTEM / run-agent-service.cmd) sobe o agente de novo. Não mexe em
 * atualizacao.json (dispararia a lógica de rollback de versão).
 */

const TETO_REINICIO_MS = 5 * 60 * 1000;
const MAX_IDS_RECENTES = 200;

function criarSuporte({
  executores = {},
  postarResultado,
  log = console,
  agora = Date.now,
  tetoReinicioMs = TETO_REINICIO_MS,
  // Sem laço de reinício (serviço) o exit 0 derrubaria o agente de vez: recusa antes.
  podeReiniciar = () => true,
} = {}) {
  const vistos = new Set(); // ids recentes (ordem de inserção) — executa uma vez só
  const fila = [];
  let rodando = false;
  let reinicioDesde = null; // timestamp em que o reinício foi marcado
  let saiu = false;

  function lembrar(id) {
    vistos.add(id);
    if (vistos.size > MAX_IDS_RECENTES) vistos.delete(vistos.values().next().value);
  }

  async function postar(id, resultado) {
    try {
      await postarResultado(id, resultado);
    } catch (e) {
      log.error(`[agente] suporte: falha ao devolver o resultado de ${id}: ${(e && e.message) || e}`);
    }
  }

  async function executar(pedido) {
    const { id, acao, args } = pedido;
    if (acao === 'agente.reiniciar') {
      let pode = false;
      try {
        pode = podeReiniciar() === true;
      } catch {
        pode = false;
      }
      if (!pode) {
        await postar(id, { ok: false, erro: 'sem laço de reinício — reinstale o agente pelo portal' });
        return;
      }
      await postar(id, { ok: true, dados: { reiniciando: true } });
      if (reinicioDesde === null) reinicioDesde = agora();
      log.log('[agente] suporte: reinício solicitado — sai quando as filas de comando esvaziarem');
      return;
    }
    const exec = Object.prototype.hasOwnProperty.call(executores, acao) ? executores[acao] : null;
    if (typeof exec !== 'function') {
      await postar(id, { ok: false, erro: `ação desconhecida: ${acao}` });
      return;
    }
    let resultado;
    try {
      resultado = await exec(args);
    } catch (e) {
      resultado = { ok: false, erro: String((e && e.message) || e).slice(0, 300) };
    }
    await postar(id, resultado);
  }

  async function drenar() {
    if (rodando) return;
    rodando = true;
    try {
      while (fila.length > 0) {
        const pedido = fila.shift();
        try {
          await executar(pedido);
        } catch (e) {
          log.error(`[agente] suporte: erro inesperado em ${pedido.id}: ${(e && e.message) || e}`);
        }
      }
    } finally {
      rodando = false;
    }
  }

  function receber(lista) {
    try {
      if (!Array.isArray(lista)) return;
      for (const p of lista) {
        if (!p || typeof p !== 'object') continue;
        if (typeof p.id !== 'string' && typeof p.id !== 'number') continue;
        if (p.id === '' || vistos.has(p.id)) continue;
        lembrar(p.id);
        fila.push({ id: p.id, acao: String(p.acao), args: p.args });
      }
      if (fila.length > 0) {
        // Solta do chamador: a execução começa depois que o laço seguiu.
        setImmediate(() => void drenar());
      }
    } catch (e) {
      try {
        log.error(`[agente] suporte: pedido ignorado: ${(e && e.message) || e}`);
      } catch {
        /* nunca lança */
      }
    }
  }

  function reinicioPendente() {
    return reinicioDesde !== null && !saiu;
  }

  /** Chamado no fim de cada iteração do poll. true se mandou sair. */
  function sairSeReinicioPendente(ocioso, sair) {
    if (!reinicioPendente()) return false;
    const estourou = agora() - reinicioDesde >= tetoReinicioMs;
    if (!ocioso && !estourou) return false;
    saiu = true;
    log.log(
      estourou && !ocioso
        ? '[agente] suporte: reiniciando (teto de espera atingido com comandos em curso)'
        : '[agente] suporte: reiniciando a pedido do suporte',
    );
    sair(0);
    return true;
  }

  return { receber, reinicioPendente, sairSeReinicioPendente };
}

module.exports = { criarSuporte, TETO_REINICIO_MS };
