import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';

/** Por quanto tempo a versão do aparelho que atendeu fica lembrada (a conversa dura no máximo 3 min). */
const VALIDADE_MS = 30 * 60_000;

/**
 * R-versao (auditoria 30/11): qual versão do interfone tem o aparelho do morador que ATENDEU a
 * chamada. O app manda `interfone_versao` no "atender"; a escuta (com a caça do rosto e a sugestão
 * na tela) só liga para o morador quando esse aparelho tem a INTERFONE_VERSAO_ESCUTA — o app antigo
 * não mostra o aviso nem a sugestão do jeito novo. Fica no estado compartilhado (as réplicas da API
 * atendem o "atender" e o início da escuta em processos diferentes). Nunca lança.
 */
@Injectable()
export class InterfoneVersaoAtendeuService {
  private readonly logger = new Logger(InterfoneVersaoAtendeuService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(@Optional() prisma?: PrismaService) {
    this.estado = new EstadoCompartilhado(prisma ?? null);
  }

  private chave(idChamada: number, uid: number): string {
    return `interfone:versao-atendeu:${idChamada}:${uid}`;
  }

  /** Guarda a versão que o app mandou no "atender" (ausente ou inválida = 0: app antigo). */
  async gravar(idChamada: number, uid: number, versao: unknown): Promise<void> {
    const v = typeof versao === 'number' && Number.isInteger(versao) && versao >= 0 && versao <= 99 ? versao : 0;
    try {
      await this.estado.definir(this.chave(idChamada, uid), v, VALIDADE_MS);
    } catch (e) {
      this.logger.warn(`Interfone: versão do aparelho que atendeu a chamada ${idChamada} não gravada: ${(e as Error)?.message ?? e}`);
    }
  }

  /** A versão do aparelho com que o morador `uid` atendeu a chamada; 0 sem registro (ou falha). */
  async daChamada(idChamada: number, uid: number): Promise<number> {
    try {
      const e = await this.estado.obter<number>(this.chave(idChamada, uid));
      return Number(e?.valor) || 0;
    } catch (e) {
      this.logger.warn(`Interfone: versão do aparelho que atendeu a chamada ${idChamada} não lida: ${(e as Error)?.message ?? e}`);
      return 0;
    }
  }
}
