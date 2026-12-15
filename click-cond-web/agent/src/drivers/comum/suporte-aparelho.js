'use strict';

/**
 * agent/src/drivers/comum/suporte-aparelho.js — peças comuns dos comandos de
 * suporte remoto `info`, `relogio_acertar` e `reiniciar` (as três marcas).
 *
 * Forma do resultado (igual nas três marcas; a nuvem lê `dados`):
 *   info             { ok:true, dados:{ modelo, firmware, numero_serie, hora_aparelho, desvio_s } }
 *   relogio_acertar  { ok:true, dados:{ acertado_para, desvio_antes_s } }
 *   reiniciar        { ok:true, dados:{ reiniciando:true } }
 *   falha            { ok:false, statusCode?, error, motivo }   (motivo: classificarFalha)
 *
 * `info` devolve o que conseguir ler: campo ausente ou em formato estranho
 * vira `null`, nunca erro (o formato das linhas varia por firmware).
 */
const { classificarFalha } = require('../../lib/http');
const { avaliarDesvio } = require('../../lib/relogio-sp');
const { agoraDaNuvem } = require('../../core/nuvem');

const TIPOS_SUPORTE = Object.freeze(['info', 'relogio_acertar', 'reiniciar']);

/** Resultado `ok:false` com o motivo (credencial, sem_resposta...) a partir da resposta crua ou do erro lançado. */
function falhaDe(resOuErr, prefixo) {
  const status =
    resOuErr instanceof Error
      ? resOuErr.statusCode
      : typeof resOuErr.status === 'number'
        ? resOuErr.status
        : resOuErr.statusCode;
  const detalhe = resOuErr instanceof Error ? resOuErr.message : `HTTP ${status}`;
  const falha = { ok: false, error: `${prefixo}: ${detalhe}`, motivo: classificarFalha(resOuErr) };
  if (typeof status === 'number') falha.statusCode = status;
  return falha;
}

/** Roda `fn` e converte exceção (rede, login) em falha com motivo. */
async function comFalha(prefixo, fn) {
  try {
    return await fn();
  } catch (err) {
    return falhaDe(err, prefixo);
  }
}

const ok2xx = (res) => res && res.status >= 200 && res.status < 300;

/** Linhas `chave=valor` (CGI Dahua) → Map com a chave em minúsculas, sem o prefixo `table.`. */
function lerChaves(texto) {
  const mapa = new Map();
  for (const linha of String(texto || '').split(/\r?\n/)) {
    const i = linha.indexOf('=');
    if (i < 1) continue;
    const chave = linha.slice(0, i).trim().toLowerCase().replace(/^table\./, '');
    mapa.set(chave, linha.slice(i + 1).trim());
  }
  return mapa;
}

/** Texto de uma tag XML simples (`<model>X</model>`), ou null. */
function tagXml(xml, nome) {
  const m = new RegExp(String.raw`<${nome}>\s*([^<]*?)\s*</${nome}>`, 'i').exec(String(xml || ''));
  return m && m[1] ? m[1] : null;
}

/** String não vazia ou null (aceita número). */
function textoOuNull(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

/** Date válido → ISO; senão null. */
function isoOuNull(d) {
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

/** Desvio "aparelho − nuvem" em segundos, ou null se a hora do aparelho não foi lida. */
function desvioContraNuvem(horaAparelho) {
  if (!(horaAparelho instanceof Date) || Number.isNaN(horaAparelho.getTime())) return null;
  return avaliarDesvio(horaAparelho, agoraDaNuvem()).desvio_s;
}

/** Monta `dados` do `info` a partir do que foi lido (tudo opcional). */
function montarInfo({ modelo, firmware, numero_serie, horaAparelho } = {}) {
  return {
    ok: true,
    dados: {
      modelo: textoOuNull(modelo),
      firmware: textoOuNull(firmware),
      numero_serie: textoOuNull(numero_serie),
      hora_aparelho: isoOuNull(horaAparelho),
      desvio_s: desvioContraNuvem(horaAparelho),
    },
  };
}

/**
 * Reinício: o aparelho pode derrubar o socket antes/enquanto responde (já está
 * reiniciando). `pedir()` faz SÓ o pedido de reboot (login fica fora). Erro
 * depois do envio (reset, hang up, EPIPE, timeout/sem resposta) → sucesso
 * provável; recusa de conexão (nada escutando), 401/403 e HTTP 4xx/5xx reais
 * continuam falha.
 */
async function reiniciarTolerante(pedir, recusou = 'o aparelho recusou reiniciar') {
  let res;
  try {
    res = await pedir();
  } catch (err) {
    const motivo = classificarFalha(err);
    const causa = Array.isArray(err.errors) && err.errors.length > 0 ? err.errors[0] : err;
    const code = String((causa && causa.code) || err.code || '');
    const msg = String(err.message || '');
    const cortada = /ECONNRESET|EPIPE|socket hang up|aborted/i.test(`${code} ${msg}`);
    const semStatus = typeof err.statusCode !== 'number';
    if (semStatus && motivo !== 'recusado' && (cortada || motivo === 'sem_resposta')) {
      return { ok: true, dados: { reiniciando: true, provavel: true } };
    }
    return falhaDe(err, recusou);
  }
  if (!ok2xx(res)) return falhaDe(res, recusou);
  return resultadoReiniciar();
}

const resultadoReiniciar = () => ({ ok: true, dados: { reiniciando: true } });
const resultadoRelogio = (agora, desvioAntes) => ({
  ok: true,
  dados: { acertado_para: agora.toISOString(), desvio_antes_s: desvioAntes === undefined ? null : desvioAntes },
});

module.exports = {
  TIPOS_SUPORTE,
  falhaDe,
  comFalha,
  ok2xx,
  lerChaves,
  tagXml,
  textoOuNull,
  isoOuNull,
  desvioContraNuvem,
  montarInfo,
  resultadoReiniciar,
  reiniciarTolerante,
  resultadoRelogio,
};
