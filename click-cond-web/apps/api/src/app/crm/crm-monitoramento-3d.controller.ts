import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { ReqUser } from '../auth/req-user.decorator';
import { autorDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AtorMolde, Molde3dService } from '../monitoramento/molde3d/molde3d.service';
import { CrmAdminGuard } from './crm-admin.guard';

/** Módulo Monitoramento 3D no CRM: liga condomínio a condomínio e envia o molde. @SkipAudit: o serviço audita sem o arquivo. */
@SkipAudit()
@UseGuards(CrmAdminGuard)
@Controller('crm/monitoramento-3d')
export class CrmMonitoramento3dController {
  constructor(private readonly moldes: Molde3dService) {}

  private ator(user?: JwtPayload): AtorMolde {
    return { nome: (user as any)?.nome ?? (user as any)?.email ?? 'Admin CRM', ...autorDoToken(user) };
  }

  @Get('clientes')
  clientes() {
    return this.moldes.clientes();
  }

  @Post('clientes/:id/contratado')
  contratado(@Param('id', ParseIntPipe) id: number, @Body('ligado') ligado: unknown, @ReqUser() user?: JwtPayload) {
    return this.moldes.definirContratado(id, ligado, this.ator(user));
  }

  @Put('clientes/:id/molde')
  enviar(@Param('id', ParseIntPipe) id: number, @Body() corpo: unknown, @ReqUser() user?: JwtPayload) {
    return this.moldes.salvar(id, corpo, this.ator(user));
  }

  @Delete('clientes/:id/molde')
  remover(@Param('id', ParseIntPipe) id: number, @ReqUser() user?: JwtPayload) {
    return this.moldes.remover(id, this.ator(user));
  }
}
