import { Body, Controller, Header, Headers, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { InterfoneEscutaService } from './interfone-escuta.service';
import { assertVozToken } from './voz-token.util';
import { emfEscutaFim, publicarEmf } from './voz-metricas';

/**
 * Escuta da IA na chamada do porteiro: serviço de voz → API. Sem JWT: `x-voz-token` (VOZ_INTERNAL_TOKEN,
 * falha fechado) conferido antes de qualquer consulta. Sem throttle de usuário e sem auditoria
 * automática (o corpo do `trecho` é a fala do visitante e nunca pode ir para `detalhes`). `no-store`.
 */
@Public()
@SkipThrottle({ short: true, medium: true })
@SkipAudit()
@Controller('interno/interfone/chamadas/:id/escuta')
export class InterfoneEscutaInternoController {
  constructor(private readonly escuta: InterfoneEscutaService) {}

  @Header('Cache-Control', 'no-store')
  @Post('inicio')
  @HttpCode(200)
  inicio(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.escuta.inicio(id);
  }

  @Header('Cache-Control', 'no-store')
  @Post('trecho')
  @HttpCode(200)
  trecho(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: { texto?: unknown }) {
    assertVozToken(token);
    return this.escuta.trecho(id, body?.texto);
  }

  @Header('Cache-Control', 'no-store')
  @Post('fim')
  @HttpCode(200)
  fim(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: { motivo?: unknown }) {
    assertVozToken(token);
    publicarEmf(emfEscutaFim(body?.motivo, Date.now(), id)); // EscutaFimErro / EscutaLotada (alarme)
    return this.escuta.fim(id, body?.motivo);
  }
}
