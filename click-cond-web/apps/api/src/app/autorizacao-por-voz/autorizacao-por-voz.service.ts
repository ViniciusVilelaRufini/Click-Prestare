import { BadRequestException, ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { TenantAccessService } from '../auth/tenant-access.service';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { IaClient } from '../chat-ia/ia.client';
import { consumirCotaDiaria, limiteCota } from '../common/cota-ia';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { PrismaService } from '../prisma/prisma.service';
import { INSTRUCAO_AVISO, interpretarAviso, rascunhoVazio, type RascunhoAutorizacao } from './interpretar-aviso';

export const TAMANHO_MAXIMO_AVISO = 400;
/** Avisos por morador por dia. Sobrescreve: AVISO_IA_COTA_USUARIO_DIA. */
export const COTA_AVISO_USUARIO_DIA = 30;
/** Avisos por condomínio por dia. Sobrescreve: AVISO_IA_COTA_CONDOMINIO_DIA. */
export const COTA_AVISO_CONDOMINIO_DIA = 300;
const PRAZO_MS = 6000;

/**
 * Lê o aviso do morador ("minha irmã Paula chega às 19h") e devolve um RASCUNHO. Não grava e não
 * autoriza nada: quem autoriza é o morador, ao confirmar o formulário de visitante de sempre.
 */
@Injectable()
export class AutorizacaoPorVozService {
  private readonly logger = new Logger(AutorizacaoPorVozService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantAccessService,
    @Optional() private readonly ia?: IaClient,
  ) {
    this.estado = new EstadoCompartilhado(prisma);
  }

  async interpretar(idCondominio: number, user: JwtPayload, body: { texto?: unknown }): Promise<RascunhoAutorizacao> {
    await this.tenant.assertCondominio(idCondominio, user);
    const idUser = idUsuarioDoToken(user);
    const vinculos = idUser
      ? await this.prisma.apartamentos_Users.findMany({
          where: { id_user: idUser, apartamento: { id_condominio: Number(idCondominio) } },
          orderBy: { id: 'asc' },
          select: { id_apto: true, apartamento: { select: { apto: true, bloco: true } } },
        })
      : [];
    if (!idUser || vinculos.length === 0) throw new ForbiddenException('Só o morador da unidade pode avisar uma visita.');

    const texto = typeof body?.texto === 'string' ? body.texto.replace(/\s+/g, ' ').trim() : '';
    if (texto.length < 3) throw new BadRequestException('Diga quem vem e quando.');
    if (texto.length > TAMANHO_MAXIMO_AVISO) throw new BadRequestException('O aviso ficou longo. Diga só quem vem e quando.');

    // A frase traz nome de terceiros: em contingência fora da AWS ela não sai, e o morador preenche à mão.
    if (!this.ia?.isConfigured || this.ia.provedorAtual === 'gemini') return rascunhoVazio();

    await consumirCotaDiaria(this.estado, [
      { prefixo: `aviso-ia:cota:usuario:${idUser}`, limite: limiteCota('AVISO_IA_COTA_USUARIO_DIA', COTA_AVISO_USUARIO_DIA) },
      { prefixo: `aviso-ia:cota:condominio:${idCondominio}`, limite: limiteCota('AVISO_IA_COTA_CONDOMINIO_DIA', COTA_AVISO_CONDOMINIO_DIA) },
    ]);

    let resposta: string;
    try {
      resposta = await this.ia.gerarCurto(INSTRUCAO_AVISO, `Frase do morador: ${JSON.stringify(texto)}`, {
        signal: AbortSignal.timeout(PRAZO_MS),
      });
    } catch (e: any) {
      // Só o nome do erro: a mensagem pode trazer a frase.
      this.logger.warn(`aviso de visita: IA falhou (${e?.name ?? 'erro'} ${e?.status ?? ''})`);
      return rascunhoVazio();
    }
    return interpretarAviso(
      resposta,
      texto,
      vinculos.map((v) => ({ id_apartamento: v.id_apto, apto: String(v.apartamento.apto ?? ''), bloco: v.apartamento.bloco ?? null })),
    );
  }
}
