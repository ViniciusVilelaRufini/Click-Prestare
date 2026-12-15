import { Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CrmAdminGuard } from './crm-admin.guard';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { CATALOGO_SUPORTE } from '../suporte/suporte-catalogo';
import { SuporteService } from '../suporte/suporte.service';
import { SuportePedidosService } from '../suporte/suporte-pedidos.service';

const LIMITE_PADRAO = 50;
const LIMITE_MAX = 200;

/**
 * Aba Suporte do CRM (suporte remoto): estado do condomínio, pedido de ações do catálogo e histórico.
 * A auditoria é explícita nos serviços, por isso @SkipAudit() em todas as rotas.
 */
@UseGuards(CrmAdminGuard)
@Controller('crm')
export class CrmSuporteController {
  constructor(
    private readonly suporte: SuporteService,
    private readonly pedidos: SuportePedidosService,
  ) {}

  /** Catálogo sem o `executor` (detalhe interno). */
  @SkipAudit()
  @Get('suporte/catalogo')
  catalogo() {
    return CATALOGO_SUPORTE.map(({ executor: _executor, ...resto }) => resto);
  }

  @SkipAudit()
  @Get('clientes/:id/suporte/estado')
  estado(@Param('id', ParseIntPipe) id: number) {
    return this.suporte.estado(id);
  }

  @SkipAudit()
  @Post('clientes/:id/suporte/pedidos')
  pedir(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { acao: string; id_device?: number; args?: object; confirmado?: boolean },
    @ReqUser() user: JwtPayload,
  ) {
    const u = user as any;
    return this.suporte.pedir(
      id,
      { acao: body?.acao, idDevice: body?.id_device, args: body?.args, confirmado: body?.confirmado },
      { id: u.sub, nome: u.nome },
    );
  }

  @SkipAudit()
  @Get('clientes/:id/suporte/pedidos')
  listar(@Param('id', ParseIntPipe) id: number, @Query('limite') limite?: string) {
    const n = Number.parseInt(String(limite ?? ''), 10);
    const seguro = Number.isFinite(n) && n > 0 ? Math.min(n, LIMITE_MAX) : LIMITE_PADRAO;
    return this.pedidos.listar(id, seguro);
  }

  @SkipAudit()
  @Get('clientes/:id/suporte/pedidos/:pid')
  async pedido(@Param('id', ParseIntPipe) id: number, @Param('pid') pid: string) {
    const p = await this.suporte.obterAtualizado(id, pid);
    if (!p) throw new NotFoundException('Pedido não encontrado.');
    return p;
  }
}
