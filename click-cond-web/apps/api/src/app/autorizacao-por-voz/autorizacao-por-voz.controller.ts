import { Body, Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ReqUser } from '../auth/req-user.decorator';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AutorizacaoPorVozService } from './autorizacao-por-voz.service';

/** Fora do log automático: a frase traz nome e rotina de terceiros, e nada é gravado aqui. */
@Controller('condominios/:idCondominio/autorizacao-por-voz')
export class AutorizacaoPorVozController {
  constructor(private readonly service: AutorizacaoPorVozService) {}

  @SkipAudit()
  @Post('interpretar')
  @HttpCode(200)
  interpretar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { texto?: string },
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.interpretar(idCondominio, user, body ?? {});
  }
}
