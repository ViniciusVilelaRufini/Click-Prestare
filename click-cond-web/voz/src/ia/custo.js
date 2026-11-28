// Custo da conversa pelos tokens que o Nova Sonic informa (usageEvent).
// Preços em USD por milhão de tokens; conferir na página de preços do Bedrock
// e, se mudarem, sobrescrever por VOZ_IA_PRECOS (JSON, ou JSON em base64 —
// como o instalar.sh grava, já que o arquivo de ambiente não aceita aspas).

const NOVA_SONIC = { falaEntrada: 3, falaSaida: 12, textoEntrada: 0.33, textoSaida: 2.75 };

export const PRECOS_USD_POR_MILHAO = Object.freeze({
  'amazon.nova-2-5-sonic': { ...NOVA_SONIC },
  'amazon.nova-2-sonic-v1:0': { ...NOVA_SONIC },
});

const CAMPOS = ['falaEntrada', 'falaSaida', 'textoEntrada', 'textoSaida'];

/**
 * Tabela de preços com a sobrescrita de VOZ_IA_PRECOS aplicada por cima.
 * Texto inválido não derruba o serviço: volta a tabela padrão e avisa.
 */
export function lerPrecos(texto, log = console) {
  const tabela = Object.fromEntries(Object.entries(PRECOS_USD_POR_MILHAO).map(([k, v]) => [k, { ...v }]));
  const bruto = String(texto ?? '').trim();
  if (!bruto) return tabela;
  try {
    const json = bruto.startsWith('{') ? bruto : Buffer.from(bruto, 'base64').toString('utf8');
    const extra = JSON.parse(json);
    for (const [modelo, precos] of Object.entries(extra ?? {})) {
      const linha = { ...(tabela[modelo] ?? { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 }) };
      for (const c of CAMPOS) if (Number.isFinite(Number(precos?.[c]))) linha[c] = Number(precos[c]);
      tabela[modelo] = linha;
    }
  } catch (e) {
    log.warn(`[ia] VOZ_IA_PRECOS inválido, usando a tabela padrão: ${e.message}`);
  }
  return tabela;
}

/** Custo em USD de um uso { falaEntrada, falaSaida, textoEntrada, textoSaida } (tokens); `null` se o modelo não tem preço. */
export function custoUsd(modelo, uso, tabela = PRECOS_USD_POR_MILHAO) {
  const p = tabela[modelo];
  if (!p) return null;
  let total = 0;
  for (const c of CAMPOS) total += (Number(uso?.[c]) || 0) * p[c];
  return total / 1_000_000;
}
