'use strict';

/**
 * agent/src/core/evento-acesso.js — corpo do evento de acesso que index.js
 * (`forwardAccessEvent`) manda para a nuvem.
 *
 * Fora de index.js para ser testável (index.js chama main() ao ser carregado).
 *
 * `metodo` (PIN/QR no facial): o driver informa como a pessoa passou —
 * 'face' | 'senha' | 'cartao' | 'qr'. Só sobe quando é um desses; sem ele o
 * corpo é exatamente o de sempre (a nuvem trata como rosto). Nada do que a
 * pessoa digitou/mostrou (senha, número do cartão/QR) entra no corpo — só o
 * UserID, que a nuvem resolve pela Facial_Credenciais.
 */

const METODOS = new Set(['face', 'senha', 'cartao', 'qr']);

function corpoDoEventoDeAcesso(device, data, eventTimestamp, opts = {}) {
  const userId = data.UserID;
  return {
    deviceId: device.id,
    external_id: String(userId),
    person_id: String(userId),
    event: 'recognized',
    // Similarity vem 0-100; a nuvem guarda a confiança como fração 0-1 (a tela
    // multiplica por 100 na exibição). Sem dividir, 86 vira "8600%".
    confidence: typeof data.Similarity === 'number' ? data.Similarity / 100 : undefined,
    timestamp: eventTimestamp,
    ...(opts.backlog ? { backlog: true } : {}),
    ...(typeof data.metodo === 'string' && METODOS.has(data.metodo) ? { metodo: data.metodo } : {}),
  };
}

module.exports = { corpoDoEventoDeAcesso, METODOS };
