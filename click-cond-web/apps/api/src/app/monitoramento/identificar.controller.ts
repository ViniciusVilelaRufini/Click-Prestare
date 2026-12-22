import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ReqUser } from '../auth/req-user.decorator';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { IdentificarService, RespostaIdentificar } from './identificar.service';

const MAX_BYTES = 200 * 1024;
const DATA_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

/** Quem é a pessoa que a câmera está vendo. @SkipAudit: o interceptor global gravaria o corpo (o rosto) no audit_logs. */
@SkipAudit()
@Controller('condominios/:idCondominio/monitoramento/identificar')
export class IdentificarController {
  constructor(private readonly identificar: IdentificarService) {}

  private conferir(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'monitoramento');
    if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
      throw new ForbiddenException('Acesso negado: o monitoramento é só para a portaria e o síndico.');
    }
  }

  @Get()
  async estado(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload): Promise<{ ligado: boolean }> {
    this.conferir(idCondominio, user);
    return { ligado: await this.identificar.ligado(idCondominio) };
  }

  @Post()
  @HttpCode(200)
  @Throttle({ medium: { limit: 40, ttl: 60_000 } })
  async buscar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { foto?: unknown },
    @ReqUser() user: JwtPayload,
  ): Promise<RespostaIdentificar> {
    this.conferir(idCondominio, user);
    const foto = typeof body?.foto === 'string' && body.foto.length <= MAX_BYTES * 1.4 ? DATA_URL.exec(body.foto) : null;
    const jpeg = foto && Buffer.from(foto[1], 'base64');
    if (!jpeg || jpeg.length > MAX_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new BadRequestException('Envie só o recorte do rosto, em JPEG de até 200 KB.');
    return this.identificar.identificar(idCondominio, jpeg);
  }
}
