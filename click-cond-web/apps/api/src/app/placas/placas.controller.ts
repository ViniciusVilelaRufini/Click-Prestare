import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ReqUser } from '../auth/req-user.decorator';
import { assertOperador } from '../auth/tenant.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { PlacasService } from './placas.service';

/** Carros lidos pela câmera LPR, para a portaria. O TenantGuard confere o condomínio; o papel é conferido aqui. */
@SkipAudit()
@Controller('condominios/:idCondominio/placas')
export class PlacasController {
  constructor(private readonly placas: PlacasService) {}

  @Get('recentes')
  recentes(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'ver os carros lidos pela câmera');
    return this.placas.recentes(id);
  }

  @Get('consulta')
  consultar(@Param('idCondominio', ParseIntPipe) id: number, @Query('placa') placa: string, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'consultar uma placa');
    return this.placas.consultar(id, String(placa ?? ''));
  }

  @Post('ligar')
  @HttpCode(200)
  ligar(@Param('idCondominio', ParseIntPipe) id: number, @Body() body: { placa?: unknown; id_pessoa?: unknown }, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'ligar uma placa a um visitante');
    return this.placas.ligar(id, body, user);
  }

  @Delete('ligacao/:placa')
  desligar(@Param('idCondominio', ParseIntPipe) id: number, @Param('placa') placa: string, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'desligar uma placa de um visitante');
    return this.placas.desligar(id, placa, user);
  }
}
