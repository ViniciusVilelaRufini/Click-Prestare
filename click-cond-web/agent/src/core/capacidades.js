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
 *
 * `cameras` (Monitoramento): lê os eventos das câmeras IP do condomínio e manda foto (core/cameras.js). Sem a
 * declaração a nuvem não entrega o endereço nem a senha delas.
 *
 * `tela` (tela inteira do PC, forma B) é CONDICIONAL: só Windows, exe SEA de
 * verdade e o asset `prestare-tela.exe` embutido (ver core/tela.js,
 * `telaDisponivel`). Por isso não está na lista fixa: quem monta a lista é
 * `capacidadesDoAgente({ tela })`.
 */

const CAPACIDADES = Object.freeze(['guarita', 'rotacao_token', 'credencial_facial', 'suporte', 'cameras']);
const QUERY_CAPACIDADES = `capacidades=${CAPACIDADES.join(',')}`;

/** Lista declarada por este processo: as fixas mais `tela` quando o ajudante de tela está disponível. */
function capacidadesDoAgente({ tela = false } = {}) {
  return tela === true ? [...CAPACIDADES, 'tela'] : [...CAPACIDADES];
}

/** Acrescenta `capacidades=...` à URL do poll (preserva query existente). Sem `caps`, as fixas. */
function urlComCapacidades(caminho, caps) {
  const query = Array.isArray(caps) ? `capacidades=${caps.join(',')}` : QUERY_CAPACIDADES;
  return `${caminho}${caminho.includes('?') ? '&' : '?'}${query}`;
}

module.exports = { CAPACIDADES, QUERY_CAPACIDADES, capacidadesDoAgente, urlComCapacidades };
