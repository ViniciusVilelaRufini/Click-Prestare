// Batimento por minuto do voz → API (POST /interno/interfone/voz/batimento). A API transforma em
// métricas EMF (CloudWatch, Prestare/Interfone): o alarme de "dados ausentes" do VozBatimento pega o
// voz parado OU sem caminho até a API; IA lotada e escuta com erro saem como contadores.

const ZERADOS = { iaLotada: 0, escutaErro: 0, escutaLotada: 0 };

export function criarBatimento({ api, servico, ari, log = console }) {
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
