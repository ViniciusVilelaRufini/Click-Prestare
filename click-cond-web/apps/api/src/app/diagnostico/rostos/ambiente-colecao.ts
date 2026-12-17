import { Logger } from '@nestjs/common';

/**
 * C1 + I4 (revisão final da Entrega C): trava de ambiente única do lado Amazon da coleção de rostos (indexar,
 * buscar, comparar, apagar, listar, reconciliar e os ticks). As coleções `prestare-cond-<id>` não têm prefixo de
 * ambiente: uma API de dev com a chave da conta Prestare mexeria nas coleções de produção (indexar fotos de dev,
 * apagar coleções e "órfãos" de produção).
 *
 * Liberado quando a linha de comando tem `--xray` (é como o EB sobe a API: Procfile `web: node main.js --xray`,
 * ver scripts/migration/bundle-eb.mjs e common/xray.ts) ou com `PRESTARE_AMBIENTE=producao`. NODE_ENV não serve:
 * o EB não o define, e o env do EB não comporta variável nova obrigatória (limite de 4096 caracteres).
 */
export function ladoAmazonLiberado(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return argv.includes('--xray') || String(env['PRESTARE_AMBIENTE'] ?? '').trim() === 'producao';
}

const logger = new Logger('ColecaoRostos');
let avisado = false;

/** `ladoAmazonLiberado()`; bloqueado → um `warn` só por processo (não enche o log a cada evento). */
export function ladoAmazonLiberadoComAviso(): boolean {
  if (ladoAmazonLiberado()) return true;
  if (!avisado) {
    avisado = true;
    logger.warn(
      'Coleção de rostos desligada neste ambiente (sem --xray nem PRESTARE_AMBIENTE=producao): nada vai à Amazon nem é apagado.',
    );
  }
  return false;
}

/** Só para os testes: volta a avisar no próximo bloqueio. */
export function reiniciarAvisoAmbiente(): void {
  avisado = false;
}
