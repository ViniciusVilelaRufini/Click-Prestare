/**
 * Campos do alarme de plantão no registro do aparelho (`POST users/update-fcm-token`).
 * Cada campo ausente ou inválido fica de fora (não mexe no que está gravado): o app antigo não manda nada
 * e o aparelho continua com `alarme_versao = 0` (recebe o aviso de hoje).
 *
 * Decisão: `alarme_versao` inteiro 0–99 (mesma faixa do `interfone_versao`); `alarme_pronto` e
 * `alarme_critico` aceitam 0/1 ou booleano — o Flutter manda bool com naturalidade.
 */
export function camposDoAlarme(a?: { versao?: unknown; pronto?: unknown; critico?: unknown }): {
  alarme_versao?: number;
  alarme_pronto?: number;
  alarme_critico?: number;
} {
  if (!a) return {};
  const v = a.versao;
  const versao = typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 99 ? v : null;
  const pronto = flag01(a.pronto);
  const critico = flag01(a.critico);
  return {
    ...(versao !== null ? { alarme_versao: versao } : {}),
    ...(pronto !== null ? { alarme_pronto: pronto } : {}),
    ...(critico !== null ? { alarme_critico: critico } : {}),
  };
}

function flag01(x: unknown): 0 | 1 | null {
  if (x === true || x === 1) return 1;
  if (x === false || x === 0) return 0;
  return null;
}
