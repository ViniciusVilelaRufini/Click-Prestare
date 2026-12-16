import { Controller, ForbiddenException, Get, Param, ParseIntPipe } from '@nestjs/common';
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
}
