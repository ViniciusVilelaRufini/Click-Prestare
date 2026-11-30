// Batimento por minuto do voz → API (POST /interno/interfone/voz/batimento). A API transforma em
// métricas EMF (CloudWatch, Prestare/Interfone): o alarme de "dados ausentes" do VozBatimento pega o
// voz parado OU sem caminho até a API; IA lotada e escuta com erro saem como contadores.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';

const ZERADOS = { iaLotada: 0, escutaErro: 0, escutaLotada: 0 };
const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Dias que faltam para o certificado do controle vencer (fullchain.pem em certDir); null se não leu.
 * `teste` (só testes): { validTo, agora } no lugar do arquivo.
 */
export function diasDoCertificado(certDir, teste = null) {
  try {
    const validTo = teste?.validTo ?? new X509Certificate(readFileSync(path.join(certDir, 'fullchain.pem'))).validTo;
    const agora = teste?.agora ?? Date.now();
    return Math.floor((Date.parse(validTo) - agora) / DIA_MS);
  } catch {
    return null;
  }
}

export function criarBatimento({ api, servico, ari, certDias = () => null, log = console }) {
  // Contadores de envios que falharam: somam no próximo (nada se perde numa queda da API).
  let pendentes = { ...ZERADOS };

  async function enviar() {
    const s = servico();
    const lidos = s?.lerContadores?.() ?? ZERADOS;
    const total = {};
    for (const k of Object.keys(ZERADOS)) total[k] = (pendentes[k] || 0) + (lidos[k] || 0);
    const dados = {
      ativas: s?.ativas?.() ?? 0,
      sessoes_ia: s?.ativasIa?.() ?? 0,
      escutas: s?.ativasEscuta?.() ?? 0,
      ari: Boolean(ari()),
      drenando: Boolean(s?.drenando?.()),
      ia_lotada: total.iaLotada,
      escuta_erro: total.escutaErro,
      escuta_lotada: total.escutaLotada,
      ...(() => {
        const d = certDias();
        return Number.isFinite(d) ? { cert_dias: d } : {};
      })(),
    };
    try {
      await api.batimento(dados);
      pendentes = { ...ZERADOS };
    } catch (e) {
      pendentes = total;
      log.warn(`[batimento] não chegou à API: ${e.message}`);
    }
  }

  return {
    enviar,
    iniciar(intervaloMs = 60_000) {
      const h = setInterval(() => void enviar(), intervaloMs);
      h.unref?.();
      return () => clearInterval(h);
    },
  };
}
