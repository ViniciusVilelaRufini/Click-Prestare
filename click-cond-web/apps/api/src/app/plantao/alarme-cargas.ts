import type * as admin from 'firebase-admin';
import { ALARME_CRITICO_LIBERADO, MotivoAlarme } from './alarme-regras';

/**
 * Cargas do push do alarme de plantão (spec 5.3). Funções puras: o NotificationsService só envia.
 *  - Android (alarme_versao >= 1): só dados, prioridade alta, ttl = o que resta do passo. O app monta a
 *    notificação insistente no canal de alarme.
 *  - iPhone: alerta Time Sensitive com o som do alarme (< 30 s), `apns-collapse-id` por alarme e a
 *    categoria PLANTAO_ALARME (ações Ciente / Não posso). Crítico só com o aparelho autorizado E a
 *    constante ligada (aval da Apple).
 *  - Fim: Android só dados; iPhone substitui a notificação (mesmo collapse-id), passiva e sem som.
 */

export const SOM_ALARME_IOS = 'alarme_plantao.caf';
export const CATEGORIA_ALARME_IOS = 'PLANTAO_ALARME';
/** Validade do push de alarme no APNs: um toque velho não serve (o laço re-toca). */
export const EXPIRACAO_ALARME_S = 120;
/** O fim vale mais: tira o alarme da tela de quem ficou sem rede. */
export const VALIDADE_FIM_MS = 60 * 60_000;

export type MotivoFimAlarme = 'ciente' | 'passou' | 'esgotado' | 'resolvido' | 'cancelado';

export interface CargaAlarme {
  tipo: 'alarme';
  id: number;
  titulo: string;
  corpo: string;
  motivo: MotivoAlarme;
  criadoEm: Date;
  passo: number;
}

export interface CargaFimAlarme {
  tipo: 'fim';
  id: number;
  motivo: MotivoFimAlarme;
  /** O que aparece no aviso silencioso (ex.: "Fulano está cuidando"). */
  texto: string;
  titulo: string;
  cienteNome?: string | null;
  /** Quem deu Ciente: o app dele mostra "você está cuidando" em vez de "Fulano está cuidando". */
  cientePor?: number | null;
}

export interface OpcoesAlarme {
  /** Android: quanto o push vale (o que resta do passo). Padrão: 60 s. */
  ttlMs?: number;
  /** iPhone com `alarme_critico = 1`. Só vale com ALARME_CRITICO_LIBERADO. */
  critico?: boolean;
  /** Relógio (testes). */
  agoraMs?: number;
  /** Sobrepõe a constante (testes). */
  criticoLiberado?: boolean;
}

export function ehIos(plataforma: string | null | undefined): boolean {
  return String(plataforma ?? '').toLowerCase() === 'ios';
}

export function dadosDoAlarme(c: CargaAlarme): Record<string, string> {
  return {
    type: 'plantao_alarme',
    id: String(c.id),
    titulo: c.titulo,
    corpo: c.corpo,
    motivo: c.motivo,
    criado_em: c.criadoEm.toISOString(),
    passo: String(c.passo),
  };
}

export function dadosDoFim(c: CargaFimAlarme): Record<string, string> {
  return {
    type: 'plantao_alarme_fim',
    id: String(c.id),
    motivo: c.motivo,
    // O app lê `corpo`; `texto` fica por compatibilidade.
    corpo: c.texto,
    texto: c.texto,
    titulo: c.titulo,
    ciente_nome: c.cienteNome ?? '',
    ciente_por: c.cientePor ? String(c.cientePor) : '',
  };
}

export function mensagemDoAlarme(
  token: string,
  plataforma: string | null | undefined,
  carga: CargaAlarme | CargaFimAlarme,
  opcoes: OpcoesAlarme = {},
): admin.messaging.Message {
  const agoraS = Math.floor((opcoes.agoraMs ?? Date.now()) / 1000);
  const collapse = `plantao-${carga.id}`;
  if (carga.tipo === 'fim') {
    const data = dadosDoFim(carga);
    if (!ehIos(plataforma)) return { token, data, android: { priority: 'high', ttl: VALIDADE_FIM_MS } };
    return {
      token,
      data,
      apns: {
        headers: {
          'apns-priority': '10',
          'apns-push-type': 'alert',
          'apns-collapse-id': collapse,
          'apns-expiration': String(agoraS + Math.floor(VALIDADE_FIM_MS / 1000)),
        },
        // Sem `sound`: substitui a notificação do alarme em silêncio.
        payload: { aps: { alert: { title: carga.titulo, body: carga.texto }, 'interruption-level': 'passive', 'thread-id': collapse } },
      },
    };
  }
  const data = dadosDoAlarme(carga);
  if (!ehIos(plataforma)) {
    const ttl = Math.max(1_000, Math.round(opcoes.ttlMs ?? 60_000));
    return { token, data, android: { priority: 'high', ttl } };
  }
  const critico = !!opcoes.critico && (opcoes.criticoLiberado ?? ALARME_CRITICO_LIBERADO);
  return {
    token,
    // titulo/corpo também no data: a faixa do app sobre a chamada mostra o texto real.
    data: { type: data.type, id: data.id, titulo: data.titulo, corpo: data.corpo, motivo: data.motivo, passo: data.passo, criado_em: data.criado_em },
    apns: {
      headers: {
        'apns-priority': '10',
        'apns-push-type': 'alert',
        'apns-collapse-id': collapse,
        'apns-expiration': String(agoraS + EXPIRACAO_ALARME_S),
      },
      payload: {
        aps: {
          alert: { title: carga.titulo, body: carga.corpo },
          sound: critico ? { critical: true, name: SOM_ALARME_IOS, volume: 1 } : SOM_ALARME_IOS,
          'interruption-level': critico ? 'critical' : 'time-sensitive',
          'relevance-score': 1,
          category: CATEGORIA_ALARME_IOS,
          'thread-id': collapse,
        },
      },
    },
  };
}
