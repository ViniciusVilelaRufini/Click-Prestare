import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ReqUser } from '../auth/req-user.decorator';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AjudaPorteiroService } from './ajuda-porteiro.service';

/** Resumo do visitante, avisos e passagem de turno no console. @SkipAudit: o serviço audita a passagem. */
@SkipAudit()
@Controller('condominios/:idCondominio/ajuda-porteiro')
export class AjudaPorteiroController {
  constructor(private readonly service: AjudaPorteiroService) {}

  private conferir(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'ajuda ao porteiro');
    if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
      throw new ForbiddenException('Acesso negado: só para a portaria e o síndico.');
    }
  }

  @Get('pessoas/:idPessoa/resumo')
  async resumo(@Param('idCondominio', ParseIntPipe) id: number, @Param('idPessoa', ParseIntPipe) idPessoa: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return { resumo: await this.service.resumoVisitante(id, idPessoa) };
  }

  @Get('avisos')
  avisos(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.service.avisos(id);
  }

  @Post('avisos/visto')
  @HttpCode(200)
  visto(@Param('idCondominio', ParseIntPipe) id: number, @Body() body: { chave?: unknown }, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.service.marcarVisto(id, body?.chave);
  }

  @Get('turno')
  turno(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.service.turno(id);
  }

  /** Só a última passagem: é o que o cartão do Dashboard lê ao abrir. */
  @Get('turno/ultima')
  async ultima(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return { passagem: (await this.service.passagens(id, 1))[0] ?? null };
  }

  @Post('turno/resumo')
  @HttpCode(200)
  resumoTurno(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.service.resumoTurno(id);
  }

  @Post('turno/passagens')
  passar(@Param('idCondominio', ParseIntPipe) id: number, @Body() body: { recado?: unknown }, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.service.passarTurno(id, user, body?.recado);
  }
}
