import { Logger } from '@nestjs/common';
import type { EstadoCompartilhado } from '../common/estado-compartilhado';

/**
 * Segurança 11/12 (A1/P7): força bruta de PIN/QR no leitor.
 *
 * O PIN da visita tem 900 mil valores e o leitor de QR aceitava palpites sem limite: um celular
 * mostrando números em sequência acertava um PIN válido em horas (minutos pelo webhook). Agora,
 * por leitor, LIMITE_NEGACOES leituras de QR desconhecido dentro de JANELA_NEGACOES_MS travam o
 * leitor por TRAVA_MS: ele nega TUDO (inclusive credenciais válidas, para quebrar a busca), o
 * fato vira evento, e o plantão e a portaria são avisados.
 *
 * Contador e trava ficam no EstadoCompartilhado (tabela `estado_compartilhado`), comuns às
 * réplicas da API. Falha do estado nunca derruba a leitura (falha aberto só na contagem: sem
 * estado, o leitor segue como antes).
 *
 * Contrapartida aceita pelo dono: qualquer um com 5 QR aleatórios trava o leitor por 5 min
 * (negação de serviço local), e a portaria é avisada disso também.
 */
export const LIMITE_NEGACOES = 5;
export const JANELA_NEGACOES_MS = 2 * 60_000;
export const TRAVA_MS = 5 * 60_000;
/** Durante a trava, no máximo um evento "negado (leitor travado)" por leitor a cada 30 s. */
export const AMOSTRA_EVENTO_TRAVADO_MS = 30_000;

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

export class TravaForcaBrutaLeitor {
  private readonly logger = new Logger('TravaForcaBrutaLeitor');
  private readonly eventoTravadoEm = new Map<number, number>();

  constructor(
    private readonly estado: Pick<EstadoCompartilhado, 'obter' | 'somar' | 'criarSeAusente'>,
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
   * Conta uma leitura de código desconhecido. Devolve true só para a chamada que TRAVOU o leitor
   * (uma só entre as réplicas): é ela que grava o evento e avisa. Nunca lança.
   */
  async registrarDesconhecida(leitor: LeitorParaTrava): Promise<boolean> {
    try {
      const n = await this.estado.somar(chaveNegacoesLeitor(leitor.id), 1, JANELA_NEGACOES_MS);
      if (n < LIMITE_NEGACOES) return false;
      const criou = await this.estado.criarSeAusente(chaveTravaLeitor(leitor.id), { em: this.agora(), n }, TRAVA_MS);
      if (!criou) return false;
      this.logger.warn(
        `Leitor ${leitor.id} ("${leitor.nome ?? ''}", condomínio ${leitor.id_condominio}) travado por ${TRAVA_MS / 60_000} min: ${n} códigos desconhecidos em ${JANELA_NEGACOES_MS / 60_000} min`,
      );
      this.avisar(leitor, n);
      return true;
    } catch (e: any) {
      this.logger.warn(`Trava do leitor ${leitor.id}: falha ao contar (${e?.message ?? e})`);
      return false;
    }
  }

  private avisar(leitor: LeitorParaTrava, n: number): void {
    const nome = (leitor.nome ?? '').trim() || `leitor ${leitor.id}`;
    const corpo = `${nome}: ${n} códigos desconhecidos em menos de ${JANELA_NEGACOES_MS / 60_000} min. O leitor nega tudo por ${TRAVA_MS / 60_000} min. Confira a câmera do portão.`;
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
