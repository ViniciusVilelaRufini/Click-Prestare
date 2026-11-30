/**
 * Métricas EMF do serviço de voz e da portaria virtual (CloudWatch, namespace `Prestare/Interfone`).
 * Uma linha JSON no stdout da API vira métrica (mesmo caminho do `IaPortaoCustoUsd`). Alarmes em
 * click-cond-web/voz/deploy/alarmes-voz.sh.
 */
const NAMESPACE = 'Prestare/Interfone';
const TETO_CONTAGEM = 10_000;

export interface BatimentoVoz {
  ativas?: unknown;
  sessoes_ia?: unknown;
  escutas?: unknown;
  ari?: unknown;
  drenando?: unknown;
  ia_lotada?: unknown;
  escuta_erro?: unknown;
  escuta_lotada?: unknown;
  /** Dias até o certificado do voz vencer (certbot na EC2). */
  cert_dias?: unknown;
}

/** Inteiro ≥ 0 com teto (corpo do voz é confiável, mas nunca NaN/negativo numa métrica). */
function contagem(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
  return Math.min(TETO_CONTAGEM, Math.max(0, n));
}

function emf(agora: number, nomes: string[], dimensoes: string[][], valores: Record<string, unknown>) {
  return {
    _aws: {
      Timestamp: agora,
      CloudWatchMetrics: [{ Namespace: NAMESPACE, Dimensions: dimensoes, Metrics: nomes.map((Name) => ({ Name, Unit: 'Count' })) }],
    },
    ...valores,
  };
}

/**
 * Batimento por minuto do voz. `VozBatimento` = 1 sempre: o alarme com dados ausentes = violado pega o
 * voz parado (ou sem caminho até a API). O resto é retrato do minuto e contadores desde o último envio.
 */
export function emfBatimentoVoz(b: BatimentoVoz, agora: number) {
  const valores = {
    VozBatimento: 1,
    VozChamadasAtivas: contagem(b?.ativas),
    VozSessoesIa: contagem(b?.sessoes_ia),
    VozEscutas: contagem(b?.escutas),
    VozAriConectada: b?.ari === true ? 1 : 0,
    VozDrenando: b?.drenando === true ? 1 : 0,
    VozIaLotada: contagem(b?.ia_lotada),
    VozEscutaErro: contagem(b?.escuta_erro),
    VozEscutaLotada: contagem(b?.escuta_lotada),
    ...(typeof b?.cert_dias === 'number' && Number.isFinite(b.cert_dias) ? { VozCertificadoDias: Math.max(-1000, Math.min(1000, Math.floor(b.cert_dias))) } : {}),
  };
  return emf(agora, Object.keys(valores), [[]], valores);
}

/** Fim da escuta do porteiro: só `erro` e `lotada` viram métrica (fim normal é rotina). */
export function emfEscutaFim(motivo: unknown, agora: number, idChamada: number) {
  if (motivo === 'erro') return emf(agora, ['EscutaFimErro'], [[]], { EscutaFimErro: 1, chamada: idChamada });
  if (motivo === 'lotada') return emf(agora, ['EscutaLotada'], [[]], { EscutaLotada: 1, chamada: idChamada });
  return null;
}

/** Minutos de IA do dia por condomínio (cota diária, cota-minutos-ia.ts), com dimensão `condominio`. */
export function emfMinutosIa(m: { condominio: number; minutosHoje: number; cotaMinutos: number }, agora: number) {
  const valores = {
    IaMinutosDia: Math.round(m.minutosHoje * 1000) / 1000,
    IaCotaEstourada: m.minutosHoje >= m.cotaMinutos ? 1 : 0,
    condominio: String(m.condominio),
  };
  return {
    _aws: {
      Timestamp: agora,
      CloudWatchMetrics: [
        {
          Namespace: NAMESPACE,
          Dimensions: [['condominio']],
          Metrics: [
            { Name: 'IaMinutosDia', Unit: 'None' },
            { Name: 'IaCotaEstourada', Unit: 'Count' },
          ],
        },
      ],
    },
    ...valores,
  };
}

/** Escreve a linha EMF (null = nada). */
export function publicarEmf(linha: object | null): void {
  if (linha) console.log(JSON.stringify(linha));
}
