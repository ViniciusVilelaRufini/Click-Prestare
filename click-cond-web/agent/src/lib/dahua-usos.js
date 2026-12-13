'use strict';

/**
 * A10/N5 — o re-sync de uma pessoa não pode devolver usos já gastos.
 *
 * O cadastro na Dahua/Intelbras é um "replace limpo" (removeMulti + insertMulti),
 * que recria o usuário com o UseTime cheio. Quem tem `dias_semana` é re-sincronizado
 * a cada 30 min, e a reconexão re-sincroniza antes de o replay do log offline
 * chegar: a passagem já feita voltava a valer.
 *
 * Regras (na ordem):
 *  1. Nada mudou no que seria gravado (mesma impressão do último cadastro bem-sucedido
 *     neste aparelho) e o usuário continua lá (ou não deu para ler) → NÃO recria.
 *  2. Dá para ler o usuário no aparelho, ele existe com a MESMA janela (ValidFrom/
 *     ValidTo) e tem UseTime ≥ 0 → grava min(pedido, restante): o uso gasto continua gasto.
 *  3. Caso contrário (pessoa nova, janela nova, sem limite) → grava o pedido.
 */
const crypto = require('crypto');

/**
 * Impressão do que seria gravado: usuário (sem o UseTime ajustado) + foto, e
 * a credencial do PIN/QR no facial (senha = `Password`, `cartao` = número do
 * QR). Sem credencial os dois ficam `undefined` e somem do JSON — a impressão
 * de quem não tem PIN/QR é a mesma de antes.
 */
function impressaoDoCadastro(usuario, fotoBase64, cartao) {
  const campos = {
    UserID: usuario.UserID,
    UserName: usuario.UserName,
    UserType: usuario.UserType,
    ValidFrom: usuario.ValidFrom,
    ValidTo: usuario.ValidTo,
    UseTime: usuario.UseTime,
    Doors: usuario.Doors,
    TimeSections: usuario.TimeSections,
    Password: usuario.Password,
    Cartao: cartao || undefined,
  };
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(campos))
    .update('\n')
    .update(String(fotoBase64 || ''))
    .digest('hex');
}

/** UseTime a gravar (regras 2 e 3). `atual` = usuário lido do aparelho, ou null. */
function useTimeAGravar(novo, atual) {
  const pedido = novo.UseTime;
  if (typeof pedido !== 'number' || pedido < 0) return pedido;
  if (!atual) return pedido;
  const restante = Number(atual.UseTime);
  if (!Number.isInteger(restante) || restante < 0) return pedido;
  const mesmaJanela =
    String(atual.ValidFrom || '').trim() === String(novo.ValidFrom || '').trim() &&
    String(atual.ValidTo || '').trim() === String(novo.ValidTo || '').trim();
  return mesmaJanela ? Math.min(pedido, restante) : pedido;
}

/**
 * Lê um usuário no aparelho (CGI `AccessUser.cgi?action=list`). Devolve
 * `{ lido: true, usuario }` (usuario null = não existe) ou `{ lido: false }`
 * quando o firmware não responde um JSON interpretável.
 */
async function lerUsuarioDahua(lanRequest, device, userId) {
  try {
    const r = await lanRequest(
      device,
      'GET',
      `/cgi-bin/AccessUser.cgi?action=list&UserIDList[0]=${encodeURIComponent(userId)}`,
    );
    const raw = typeof r.raw === 'string' ? r.raw : r.data && typeof r.data === 'object' ? JSON.stringify(r.data) : String(r.raw || '');
    if (!(r.status >= 200 && r.status < 300)) {
      // "não encontrado" de alguns firmwares vem como 400 + Error; não é leitura confiável.
      return { lido: false };
    }
    let dados;
    try {
      dados = typeof r.data === 'object' && r.data ? r.data : JSON.parse(raw);
    } catch {
      return { lido: false };
    }
    if (!dados || !Array.isArray(dados.UserList)) return { lido: false };
    const usuario = dados.UserList.find((u) => u && String(u.UserID) === String(userId)) || null;
    return { lido: true, usuario };
  } catch {
    return { lido: false };
  }
}

/** Última impressão gravada com sucesso, por aparelho e usuário (memória do processo). */
function criarMemoriaDeCadastros(max = 20000) {
  const mapa = new Map();
  const chave = (deviceId, userId) => `${deviceId}\u0000${userId}`;
  return {
    obter: (deviceId, userId) => mapa.get(chave(deviceId, userId)),
    gravar(deviceId, userId, impressao) {
      if (mapa.size >= max) mapa.clear();
      mapa.set(chave(deviceId, userId), impressao);
    },
    esquecer: (deviceId, userId) => mapa.delete(chave(deviceId, userId)),
  };
}

module.exports = { impressaoDoCadastro, useTimeAGravar, lerUsuarioDahua, criarMemoriaDeCadastros };
