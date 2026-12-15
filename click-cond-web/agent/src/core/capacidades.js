'use strict';

/**
 * agent/src/core/capacidades.js — o que este agente sabe operar além do
 * básico, declarado à nuvem em TODO poll do condomínio (query
 * `capacidades=guarita`) e na telemetria (`capacidades: ['guarita']`).
 *
 * Por quê: um agente ANTIGO que recebesse um device `tipo 'guarita'` cairia
 * no REST genérico e falaria HTTP na porta 9000 do Módulo Guarita. Com a
 * declaração, a API só entrega o Guarita a quem diz saber falar com ele.
 *
 * `credencial_facial` (PIN/QR do visitante no terminal facial): este agente
 * grava senha/cartão no MESMO usuário do rosto, devolve conflito com ID manual
 * e desfaz gravação parcial. Sem a declaração a nuvem trata o terminal como
 * "só rosto" (pessoa_N): um agente antigo ignoraria a credencial e gravaria o
 * usuário com ID = PIN, sem senha e sem a proteção do ID do instalador.
 */

const CAPACIDADES = Object.freeze(['guarita', 'rotacao_token', 'credencial_facial', 'suporte']);
const QUERY_CAPACIDADES = `capacidades=${CAPACIDADES.join(',')}`;

/** Acrescenta `capacidades=...` à URL do poll (preserva query existente). */
function urlComCapacidades(caminho) {
  return `${caminho}${caminho.includes('?') ? '&' : '?'}${QUERY_CAPACIDADES}`;
}

module.exports = { CAPACIDADES, QUERY_CAPACIDADES, urlComCapacidades };
