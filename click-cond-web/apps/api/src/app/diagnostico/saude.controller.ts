import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, ParseIntPipe, Patch } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { PainelSaude, ResumoGrupoSaude, SaudeService } from './saude.service';

/** Porteiro do console ou síndico deste condomínio (a regra do "Pedir ajuda"); morador, CRM e outro condomínio → 403. */
export function assertPortariaOuSindico(idCondominio: number, user: JwtPayload): void {
  assertTenantStrict(idCondominio, user, 'saude');
  if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
    throw new ForbiddenException('Acesso negado: a Saúde do condomínio é só para a portaria e o síndico.');
  }
}

/** Painel "Saúde do condomínio" (R4): leitura ao vivo, frequente (o console atualiza a cada 60 s). */
@Controller('condominios/:idCondominio/saude')
export class SaudeController {
  constructor(private readonly saude: SaudeService) {}

  @Get()
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async painel(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload): Promise<PainelSaude> {
    assertPortariaOuSindico(idCondominio, user);
    return this.saude.levantar(idCondominio);
  }

  @Get('resumo')
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async resumo(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload): Promise<ResumoGrupoSaude[]> {
    assertPortariaOuSindico(idCondominio, user);
    return this.saude.resumo(idCondominio);
  }

  @Get('varredura')
  @SkipAudit()
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  async lerVarredura(
    @Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload,
  ): Promise<{ ligada: boolean; ultimaVarreduraEm: string | null }> {
    assertPortariaOuSindico(idCondominio, user);
    return this.saude.lerVarredura(idCondominio);
  }

  /** R16: só o síndico liga ou desliga (o porteiro leva 403). A auditoria CONFIG sai do serviço. */
  @Patch('varredura')
  @SkipAudit()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  async definirVarredura(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { ligada?: unknown },
    @ReqUser() user: JwtPayload,
  ): Promise<{ ligada: boolean }> {
    assertTenantStrict(idCondominio, user, 'saude');
    if (!isSindicoEstrito(user)) throw new ForbiddenException('Só o síndico liga ou desliga a conferência noturna das fotos.');
    if (typeof body?.ligada !== 'boolean') throw new BadRequestException('ligada deve ser verdadeiro ou falso.');
    const id = Number(user.user?.id ?? user.sub);
    const nome = String(user.nome ?? (user.user as any)?.name ?? 'Síndico');
    return this.saude.definirVarredura(idCondominio, body.ligada, { id, nome });
  }
}
