'use strict';

/**
 * agent/src/lib/mascara-credencial.js — PIN e número do QR do visitante
 * nunca vão para log.
 *
 * Com PIN/QR no facial, o usuário do visitante no aparelho tem ID = PIN (6
 * dígitos, 100000–999999) e a senha também é o PIN; o cartão é o número do QR
 * do facial (12 dígitos). Logar o UserID desse usuário é logar o PIN. Mesmo
 * critério da API (`mascararCredencial` em apps/api/.../facial.service.ts).
 */

const ID_DE_CREDENCIAL = /^[1-9]\d{5}$/;

/** ID para log: o PIN vira `cred:****NN` (só os 2 últimos dígitos); os demais ficam iguais. */
function mascararId(id) {
  const s = String(id);
  return ID_DE_CREDENCIAL.test(s) ? `cred:****${s.slice(-2)}` : s;
}

/** Texto livre (erro do aparelho, registro cru): some com PIN e número do QR. */
function mascararTexto(texto) {
  return String(texto ?? '').replace(/\b[1-9]\d{11}\b|\b[1-9]\d{5}\b/g, '******');
}

module.exports = { ID_DE_CREDENCIAL, mascararId, mascararTexto };
