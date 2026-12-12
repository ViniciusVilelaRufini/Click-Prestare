// Ciclo de vida do processo (frente INFRA, 30/11): saúde pública com as travas, drenagem antes de
// reiniciar e rede de segurança para erro não tratado. Tudo com temporizador injetável (testes).

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

/**
 * Corpo extra do GET /controle/saude (público, sem token): ARI, drenagem e as travas da portaria
 * virtual e da escuta com os máximos. Sem contagem de chamadas (isso vai só no batimento, com token).
 * O deploy confere estes valores com o SSM (deploy/conferir-saude.mjs).
 */
export function montarSaude({ ari, servico, ia, escuta }) {
  return () => ({
    ari: Boolean(ari()),
    drenando: Boolean(servico()?.drenando?.()),
    ia: { ativa: Boolean(ia?.ativa), max: ia?.maxSessoes ?? null },
    escuta: { ativa: Boolean(escuta?.ativa), max: escuta?.max ?? null },
  });
}

/**
 * Drenagem (SIGTERM do systemd, deploy ou reinício): recusa chamadas novas e espera as em curso
 * terminarem, checando a cada `intervaloMs`, até `tetoMs`. O que sobrar vira "encerrada falha" na API
 * (teto de 3 s). O TimeoutStopSec do prestare-voz.service tem de ser maior que o teto.
 *
 * 12/12 (C19): a `avisoAntesMs` do teto, as conversas com a IA que ainda estão abertas recebem o
 * [sistema] para concluir (como o aviso de tempo do próprio agente), para o visitante ouvir a despedida
 * em vez de cair mudo no corte. As que terminam antes não recebem nada.
 */
export const AVISO_DRENAGEM = 'Falta um minuto. Conclua e encerre.';

export async function drenarEsair({
  servico, tetoMs, intervaloMs = 1000, avisoAntesMs = 60_000, temporizador = TEMPORIZADOR_REAL, log = console,
}) {
  const esperar = (ms) => new Promise((r) => temporizador.agendar(r, ms));
  servico.drenar();
  let esperou = 0;
  let avisou = false;
  while (servico.emCurso() > 0 && esperou < tetoMs) {
    await esperar(intervaloMs);
    esperou += intervaloMs;
    if (!avisou && esperou >= tetoMs - avisoAntesMs && esperou < tetoMs && servico.emCurso() > 0) {
      avisou = true;
      const n = servico.avisarIa?.(AVISO_DRENAGEM) ?? 0;
      if (n) log.info(`[voz] drenagem: ${n} conversa(s) com a IA avisada(s) para concluir`);
    }
  }
  const sobraram = servico.emCurso();
  if (sobraram > 0) {
    log.warn(`[voz] drenagem: ${sobraram} chamada(s) ainda em curso depois de ${Math.round(tetoMs / 1000)} s; encerrando como falha`);
    await servico.encerrarTodasPorFalha({ tetoMs: 3000 }).catch(() => {});
  } else if (esperou > 0) {
    log.info(`[voz] drenagem: chamadas terminaram em ${Math.round(esperou / 1000)} s`);
  }
  return { sobraram };
}

/**
 * Erro não tratado (exceção ou promessa rejeitada): o estado do processo não é confiável. Encerra as
 * chamadas pelo caminho de falha (a API fecha as telas e o visitante não fica preso), com teto de
 * 3 s, e sai com 1 para o systemd reiniciar (Restart=always). Só a primeira ocorrência age.
 */
export function instalarRedeDeSeguranca({ processo = process, obterServico, log = console, sair = (c) => process.exit(c), temporizador = TEMPORIZADOR_REAL }) {
  let saindo = false;
  const aoErro = (tipo) => async (erro) => {
    log.error(`[voz] ${tipo}: ${erro?.stack ?? erro}`);
    if (saindo) return;
    saindo = true;
    const servico = obterServico();
    if (servico) {
      let h;
      const teto = new Promise((r) => { h = temporizador.agendar(r, 3000); });
      await Promise.race([Promise.resolve().then(() => servico.encerrarTodasPorFalha({ tetoMs: 3000 })).catch(() => {}), teto]);
      temporizador.cancelar(h);
    }
    sair(1);
  };
  processo.on('uncaughtException', aoErro('exceção não tratada'));
  processo.on('unhandledRejection', aoErro('promessa rejeitada sem tratamento'));
}
