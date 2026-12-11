import { Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import type { EstadoCompartilhado } from '../common/estado-compartilhado';

/**
 * Segurança 11/12 (A1/P7): força bruta de PIN/QR no leitor.
 *
 * O PIN da visita tem 900 mil valores e o leitor de QR aceitava palpites sem limite: um celular
 * mostrando números em sequência acertava um PIN válido em horas (minutos pelo webhook). Agora,
 * LIMITE_CODIGOS_LEITOR códigos DISTINTOS desconhecidos (QR/PIN ou tag) num mesmo leitor, ou
 * LIMITE_CODIGOS_CONDOMINIO no condomínio todo, dentro de uma janela DESLIZANTE de
 * JANELA_NEGACOES_MS travam o leitor por TRAVA_MS: ele nega TUDO (inclusive credenciais válidas,
 * para quebrar a busca), o fato vira evento, e o plantão e a portaria são avisados.
 *
 * Regressão 11/12 (I5): o mesmo PIN vencido repetido por um visitante honesto travava o leitor
 * (contava cada leitura). Agora só conta código distinto — quem insiste no PIN de ontem não trava.
 * O código é guardado como hash curto (nunca o PIN em claro).
 *
 * Contador e trava ficam no EstadoCompartilhado (tabela `estado_compartilhado`), comuns às
 * réplicas da API. Falha do estado nunca derruba a leitura (falha aberto só na contagem: sem
 * estado, o leitor segue como antes). Leitura-e-gravação do conjunto não é atômica entre
 * réplicas: uma corrida pode perder um código da conta (o atacante precisa de mais palpites).
 *
 * Contrapartida aceita pelo dono: quem mostra 8 códigos aleatórios trava o leitor por 5 min
 * (negação de serviço local), e a portaria é avisada disso também.
 */
export const LIMITE_CODIGOS_LEITOR = 8;
export const LIMITE_CODIGOS_CONDOMINIO = 20;
/** Compatibilidade: limite por leitor. */
export const LIMITE_NEGACOES = LIMITE_CODIGOS_LEITOR;
export const JANELA_NEGACOES_MS = 10 * 60_000;
export const TRAVA_MS = 5 * 60_000;
/** Durante a trava, no máximo um evento "negado (leitor travado)" por leitor a cada 30 s. */
export const AMOSTRA_EVENTO_TRAVADO_MS = 30_000;
/** Teto de códigos guardados por chave (a conta só precisa chegar ao limite). */
const MAX_CODIGOS_GUARDADOS = 64;

export const TEXTO_LEITOR_TRAVADO = 'Leitor travado por excesso de tentativas com código desconhecido (5 min)';
export const TEXTO_TRAVOU = 'Leitor travado: muitas leituras de código desconhecido em sequência (possível força bruta de PIN)';

export interface LeitorParaTrava {
  id: number;
  id_condominio: number;
  nome?: string | null;
}

export interface AvisosDaTrava {
  plantao?: { avisar(e: { idCondominio: number; chave: string; titulo: string; corpo: string; dados?: Record<string, string> }): Promise<unknown> } | null;
  realtime?: { emitirPortaria(idCondominio: number, evento: string, dados: unknown): void } | null;
}

export const chaveTravaLeitor = (idDevice: number) => `leitor:trava:${idDevice}`;
export const chaveNegacoesLeitor = (idDevice: number) => `leitor:negadas:${idDevice}`;
export const chaveNegacoesCondominio = (idCondominio: number) => `leitor:negadas:cond:${idCondominio}`;

/** Hash curto do código lido: distingue códigos sem guardar o PIN. */
export function hashDoCodigo(codigo: string): string {
  return createHash('sha256').update(String(codigo).trim()).digest('hex').slice(0, 16);
}

/** {hash: visto por último em (ms)} — conjunto de códigos distintos da janela deslizante. */
type CodigosVistos = Record<string, number>;

export class TravaForcaBrutaLeitor {
  private readonly logger = new Logger('TravaForcaBrutaLeitor');
  private readonly eventoTravadoEm = new Map<number, number>();

  constructor(
    private readonly estado: Pick<EstadoCompartilhado, 'obter' | 'definir' | 'criarSeAusente'>,
    private readonly avisos: () => AvisosDaTrava,
    private readonly agora: () => number = () => Date.now(),
  ) {}

  /** true = o leitor está travado agora. Erro no estado: false (não derruba a leitura). */
  async travado(idDevice: number): Promise<boolean> {
    try {
      return !!(await this.estado.obter(chaveTravaLeitor(idDevice)));
    } catch (e: any) {
      this.logger.warn(`Trava do leitor ${idDevice}: falha ao ler o estado (${e?.message ?? e})`);
      return false;
    }
  }

  /** Durante a trava: grava o evento "negado" desta leitura? (amostrado por leitor, em memória). */
  gravarEventoTravado(idDevice: number): boolean {
    const t = this.agora();
    const ultimo = this.eventoTravadoEm.get(idDevice);
    if (ultimo !== undefined && t - ultimo < AMOSTRA_EVENTO_TRAVADO_MS) return false;
    this.eventoTravadoEm.set(idDevice, t);
    if (this.eventoTravadoEm.size > 1000) {
      for (const [id, em] of this.eventoTravadoEm) if (t - em >= AMOSTRA_EVENTO_TRAVADO_MS) this.eventoTravadoEm.delete(id);
    }
    return true;
  }

  /**
   * Conta um código desconhecido (QR/PIN ou tag) lido neste leitor. Só código DISTINTO na janela
   * deslizante soma. Devolve true só para a chamada que TRAVOU o leitor (uma só entre as réplicas):
   * é ela que grava o evento e avisa. Nunca lança. Sem `codigo` (chamador antigo), cada leitura
   * conta como um código novo.
   */
  async registrarDesconhecida(leitor: LeitorParaTrava, codigo?: string | null): Promise<boolean> {
    try {
      const t = this.agora();
      const h = codigo != null && String(codigo).trim() ? hashDoCodigo(String(codigo)) : `x${t}-${Math.random()}`;
      const nLeitor = await this.anotar(chaveNegacoesLeitor(leitor.id), h, t);
      const nCond = await this.anotar(chaveNegacoesCondominio(leitor.id_condominio), h, t);
      if (nLeitor < LIMITE_CODIGOS_LEITOR && nCond < LIMITE_CODIGOS_CONDOMINIO) return false;
      const n = Math.max(nLeitor, nCond);
      const criou = await this.estado.criarSeAusente(chaveTravaLeitor(leitor.id), { em: t, n }, TRAVA_MS);
      if (!criou) return false;
      this.logger.warn(
        `Leitor ${leitor.id} ("${leitor.nome ?? ''}", condomínio ${leitor.id_condominio}) travado por ${TRAVA_MS / 60_000} min: ${nLeitor} códigos distintos desconhecidos no leitor e ${nCond} no condomínio em ${JANELA_NEGACOES_MS / 60_000} min`,
      );
      this.avisar(leitor, n);
      return true;
    } catch (e: any) {
      this.logger.warn(`Trava do leitor ${leitor.id}: falha ao contar (${e?.message ?? e})`);
      return false;
    }
  }

  /** Grava o código na janela deslizante da chave e devolve quantos códigos distintos ela tem. */
  private async anotar(chave: string, h: string, t: number): Promise<number> {
    const atual = (await this.estado.obter<CodigosVistos>(chave))?.valor;
    const vistos: CodigosVistos = {};
    for (const [k, em] of Object.entries(atual && typeof atual === 'object' ? atual : {})) {
      if (typeof em === 'number' && t - em < JANELA_NEGACOES_MS) vistos[k] = em;
    }
    vistos[h] = t;
    const chaves = Object.keys(vistos);
    if (chaves.length > MAX_CODIGOS_GUARDADOS) {
      chaves.sort((a, b) => vistos[a] - vistos[b]);
      for (const k of chaves.slice(0, chaves.length - MAX_CODIGOS_GUARDADOS)) delete vistos[k];
    }
    await this.estado.definir(chave, vistos, JANELA_NEGACOES_MS);
    return Object.keys(vistos).length;
  }

  private avisar(leitor: LeitorParaTrava, n: number): void {
    const nome = (leitor.nome ?? '').trim() || `leitor ${leitor.id}`;
    const corpo = `${nome}: ${n} códigos distintos desconhecidos em menos de ${JANELA_NEGACOES_MS / 60_000} min. O leitor nega tudo por ${TRAVA_MS / 60_000} min. Confira a câmera do portão.`;
    let avisos: AvisosDaTrava = {};
    try {
      avisos = this.avisos() ?? {};
    } catch {
      avisos = {};
    }
    try {
      avisos.realtime?.emitirPortaria(leitor.id_condominio, 'alerta:novo', {
        id: -leitor.id,
        id_condominio: leitor.id_condominio,
        tipo: 'leitor_travado',
        descricao: `Possível força bruta de PIN — ${corpo}`,
        created_at: new Date(this.agora()),
      });
    } catch (e: any) {
      this.logger.warn(`Trava do leitor ${leitor.id}: aviso em tempo real falhou (${e?.message ?? e})`);
    }
    const plantao = avisos.plantao;
    if (plantao) {
      void Promise.resolve()
        .then(() =>
          plantao.avisar({
            idCondominio: leitor.id_condominio,
            chave: `leitor_travado:device:${leitor.id}`,
            titulo: 'Possível força bruta de PIN no portão',
            corpo,
            dados: { tipo: 'leitor_travado', id_device: String(leitor.id) },
          }),
        )
        .catch((e: any) => this.logger.warn(`Trava do leitor ${leitor.id}: aviso ao plantão falhou (${e?.message ?? e})`));
    }
  }
}
