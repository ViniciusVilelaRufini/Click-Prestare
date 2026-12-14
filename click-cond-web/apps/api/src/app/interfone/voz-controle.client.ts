import { Injectable, Logger } from '@nestjs/common';

export const VOZ_CONTROLE_PADRAO = 'https://voz.prestarecondominios.com.br';
export const VOZ_CONTROLE_TIMEOUT_MS = 5_000;
/** Teto do texto do `ia-aviso` (o serviço responde 400 acima disso). */
export const AVISO_IA_MAX = 300;

/**
 * API → serviço de voz: força a portaria ou a portaria virtual (IA), avisa a IA,
 * manda DTMF (abrir pelo facial) e encerra a chamada. POST em `<base>/controle/chamadas/:id/<acao>` com
 * `x-voz-token` (VOZ_INTERNAL_TOKEN). Base = VOZ_CONTROLE_URL ou o padrão.
 *
 * Nunca lança: qualquer falha (sem segredo, rede, timeout, resposta ≠ ok)
 * vira `false` e quem chamou decide.
 */
@Injectable()
export class VozControleClient {
  private readonly logger = new Logger(VozControleClient.name);
  private avisouSemToken = false;
  /** Público para os testes trocarem por um falso. */
  fetch: typeof fetch = (...a) => fetch(...a);

  portaria(id: number): Promise<boolean> {
    return this.post(id, 'portaria', {});
  }

  /**
   * Leva a chamada do facial para a portaria virtual (`chamando`/`portaria` → `ia`). `true` só diz
   * que o serviço conhece a chamada: com a IA recusada (desligada, lotada) ou falhando ao abrir, ela
   * fecha com `encerrada nao_atendida`.
   */
  ia(id: number): Promise<boolean> {
    return this.post(id, 'ia', {});
  }

  /**
   * Aviso `[sistema]` para a IA que está na chamada (texto de 1 a 300 caracteres). `false` também
   * quando a chamada não está em `ia` ou o agente ainda está abrindo (404 do serviço).
   */
  avisoIa(id: number, texto: string): Promise<boolean> {
    const t = typeof texto === 'string' ? texto.trim() : '';
    if (!t || t.length > AVISO_IA_MAX) return Promise.resolve(false);
    return this.post(id, 'ia-aviso', { texto: t });
  }

  dtmf(id: number, digitos: string): Promise<boolean> {
    if (typeof digitos !== 'string' || !/^[0-9*#]{1,10}$/.test(digitos)) return Promise.resolve(false);
    return this.post(id, 'dtmf', { digitos });
  }

  /** O porteiro desliga a escuta da IA na chamada (o serviço manda o fim com motivo `porteiro`). */
  /**
   * 14/12: o morador `uid` que assiste à portaria virtual toma a conversa. `recusado`: a voz respondeu que não
   * (409/404: não estava na ponte, outro assumiu, chamada acabou); `falha`: sem resposta (rede, timeout,
   * 5xx, sem token) — a voz pode ter assumido.
   */
  async assumir(id: number, uid: number): Promise<'ok' | 'recusado' | 'falha' | 'erro'> {
    if (!Number.isInteger(uid) || uid <= 0) return 'recusado';
    const token = process.env['VOZ_INTERNAL_TOKEN'];
    if (!token || !Number.isInteger(id) || id <= 0) return 'falha';
    try {
      const r = await this.fetch(`${this.base()}/controle/chamadas/${id}/assumir`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-voz-token': token },
        body: JSON.stringify({ uid }),
        signal: AbortSignal.timeout(VOZ_CONTROLE_TIMEOUT_MS),
      });
      if (r.status === 409 || r.status === 404) return 'recusado';
      if (!r.ok) {
        this.logger.warn(`Interfone: controle assumir da chamada ${id} respondeu ${r.status}`);
        // A voz respondeu que não fez (teste real 14/12: 500) — diferente de não responder (504/rede/timeout).
        return r.status === 500 || r.status === 502 || r.status === 503 ? 'erro' : 'falha';
      }
      const j: any = await r.json().catch(() => null);
      return j?.ok === true ? 'ok' : 'falha';
    } catch (e: any) {
      this.logger.warn(`Interfone: controle assumir da chamada ${id} falhou: ${e?.name ?? ''} ${e?.message ?? e}`.trim());
      return 'falha';
    }
  }

  pararEscuta(id: number): Promise<boolean> {
    return this.post(id, 'escuta-parar', {});
  }

  encerrar(id: number): Promise<boolean> {
    return this.post(id, 'encerrar', {});
  }

  private base(): string {
    return (process.env['VOZ_CONTROLE_URL'] || VOZ_CONTROLE_PADRAO).replace(/\/+$/, '');
  }

  private async post(id: number, acao: string, corpo: object): Promise<boolean> {
    const token = process.env['VOZ_INTERNAL_TOKEN'];
    if (!token) {
      if (!this.avisouSemToken) {
        this.avisouSemToken = true;
        this.logger.warn('Interfone: VOZ_INTERNAL_TOKEN ausente; controle do serviço de voz desligado.');
      }
      return false;
    }
    if (!Number.isInteger(id) || id <= 0) return false;
    try {
      const r = await this.fetch(`${this.base()}/controle/chamadas/${id}/${acao}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-voz-token': token },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(VOZ_CONTROLE_TIMEOUT_MS),
      });
      if (!r.ok) {
        this.logger.warn(`Interfone: controle ${acao} da chamada ${id} respondeu ${r.status}`);
        return false;
      }
      const j: any = await r.json().catch(() => null);
      return j?.ok === true;
    } catch (e: any) {
      this.logger.warn(`Interfone: controle ${acao} da chamada ${id} falhou: ${e?.name ?? ''} ${e?.message ?? e}`.trim());
      return false;
    }
  }
}
