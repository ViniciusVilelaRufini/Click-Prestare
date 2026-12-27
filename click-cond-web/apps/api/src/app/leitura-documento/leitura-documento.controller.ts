import { Body, Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { LeituraDocumentoService } from './leitura-documento.service';

/**
 * Leitura da foto do documento (RG, CNH, CIN) pela IA, para preencher o cadastro.
 *
 * Console (porteiro, funcionário, síndico) e app (cadastro de dependente pelo proprietário).
 * O TenantGuard confere o vínculo com o condomínio; o papel é conferido no serviço.
 * Fora do log automático: o corpo traz a imagem. O serviço grava a própria linha, sem dados.
 */
@Controller('condominios/:idCondominio/documento')
export class LeituraDocumentoController {
  constructor(private readonly service: LeituraDocumentoService) {}

  @SkipAudit()
  @Post('ler')
  @HttpCode(200)
  ler(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { imagem?: string; id_apartamento?: number },
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.ler(idCondominio, user, body ?? {});
  }

  /** Crachá ou ordem de serviço do prestador (só a portaria). */
  @SkipAudit()
  @Post('ler-prestador')
  @HttpCode(200)
  lerPrestador(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { imagem?: string },
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.lerPrestador(idCondominio, user, body ?? {});
  }
}
