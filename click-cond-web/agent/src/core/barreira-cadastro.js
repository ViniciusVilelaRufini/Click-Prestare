'use strict';

/**
 * agent/src/core/barreira-cadastro.js — N5: na reconexão, o replay do log
 * offline vem ANTES do re-sync de pendentes.
 *
 * A nuvem dispara o back-fill (`onlyPending`) no primeiro poll depois da queda,
 * e o replay do log do aparelho / a fila offline sobem em paralelo. Um cadastro
 * (enroll/update) executado antes de a nuvem saber da passagem offline regravava
 * o UseTime cheio. Aqui, o cadastro de um aparelho espera o replay/flush em
 * curso terminar (com teto, para não estourar o prazo do comando). O
 * lib/dahua-usos.js cobre o resto: mesmo um cadastro "velho" não devolve uso.
 */
const TIPOS_CADASTRO = new Set(['enroll', 'update']);
const TETO_ESPERA_MS = 8000;
const PASSO_MS = 200;

function criarBarreiraDeCadastro({
  ocupado,
  tetoMs = TETO_ESPERA_MS,
  passoMs = PASSO_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  agora = Date.now,
}) {
  /** Resolve `{ esperouMs, estourou }`; nunca rejeita. */
  async function antesDoComando(device, cmd) {
    if (!cmd || !TIPOS_CADASTRO.has(cmd.type) || !device) return { esperouMs: 0, estourou: false };
    // Não espera além de uma fração do prazo que a nuvem deu ao comando.
    const ttl = Number(cmd.ttl_ms);
    const teto = Number.isFinite(ttl) && ttl > 0 ? Math.min(tetoMs, Math.floor(ttl / 3)) : tetoMs;
    const inicio = agora();
    let ocupadoAgora = false;
    try {
      ocupadoAgora = !!ocupado(device.id);
    } catch {
      ocupadoAgora = false;
    }
    while (ocupadoAgora) {
      if (agora() - inicio >= teto) return { esperouMs: agora() - inicio, estourou: true };
      await sleep(passoMs);
      try {
        ocupadoAgora = !!ocupado(device.id);
      } catch {
        ocupadoAgora = false;
      }
    }
    return { esperouMs: agora() - inicio, estourou: false };
  }
  return { antesDoComando };
}

module.exports = { criarBarreiraDeCadastro, TIPOS_CADASTRO, TETO_ESPERA_MS };
