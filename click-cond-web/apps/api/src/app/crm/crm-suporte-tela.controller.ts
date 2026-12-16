import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { CrmAdminGuard } from './crm-admin.guard';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { Operadora, SuporteTelaService } from '../suporte-tela/suporte-tela.service';
import { idConversaValido, socketValido } from '../suporte-tela/suporte-tela.entrada';

/**
 * Sessões de tela vistas pela operadora no CRM: consoles abertos, entrar direto, abrir o visor, sinal,
 * controle, continuar e encerrar. A auditoria é do serviço (sem corpo de requisição), por isso @SkipAudit().
 */
@SkipAudit()
@UseGuards(CrmAdminGuard)
@Controller('crm/suporte/tela')
export class CrmSuporteTelaController {
  constructor(private readonly servico: SuporteTelaService) {}

  private operador(user: JwtPayload): Operadora {
    const u = user as any;
    return { id: Number(u.sub), nome: String(u.nome ?? 'Operador').slice(0, 120) };
  }

  private async condominioOu404(id: number): Promise<boolean> {
    const acesso = await this.servico.acessoDireto(id);
    if (acesso === null) throw new NotFoundException('Condomínio não encontrado.');
    return acesso;
  }

  /** Consoles abertos (presença no socket) e se a chave do síndico permite entrar direto. */
  @Get('clientes/:id/consoles')
  async consoles(@Param('id', ParseIntPipe) id: number) {
    const acesso_direto = await this.condominioOu404(id);
    return { acesso_direto, consoles: await this.servico.consoles(id) };
  }

  /** Pedidas (pedidos dos porteiros) e ativas do condomínio. */
  @Get('clientes/:id/sessoes')
  async sessoes(@Param('id', ParseIntPipe) id: number) {
    await this.condominioOu404(id);
    return this.servico.listarAbertas(id);
  }

  @Post('clientes/:id/iniciar')
  @HttpCode(200)
  async iniciar(@Param('id', ParseIntPipe) id: number, @Body() body: { socketId?: string; idConversa?: number }, @ReqUser() user: JwtPayload) {
    return this.servico.iniciarPelaPrestare(id, this.operador(user), socketValido(body?.socketId), idConversaValido(body?.idConversa));
  }

  @Post(':sid/visor')
  @HttpCode(200)
  async visor(@Param('sid', ParseIntPipe) sid: number, @ReqUser() user: JwtPayload) {
    return this.servico.abrirVisor(sid, this.operador(user));
  }

  @Post(':sid/sinal')
  @HttpCode(200)
  async sinal(@Param('sid', ParseIntPipe) sid: number, @ReqUser() user: JwtPayload) {
    return this.servico.sinal(sid, this.operador(user));
  }

  @Post(':sid/controle')
  @HttpCode(200)
  async controle(@Param('sid', ParseIntPipe) sid: number, @Body() body: { ligado?: boolean }, @ReqUser() user: JwtPayload) {
    if (typeof body?.ligado !== 'boolean') throw new BadRequestException('ligado deve ser true ou false');
    return this.servico.ligarControle(sid, this.operador(user), body.ligado);
  }

  @Post(':sid/continuar')
  @HttpCode(200)
  async continuar(@Param('sid', ParseIntPipe) sid: number, @ReqUser() user: JwtPayload) {
    return this.servico.continuar(sid, this.operador(user));
  }

  /** Só a operadora dona da sessão encerra; a pedida ainda sem operadora, qualquer uma (409 para as outras). */
  @Post(':sid/encerrar')
  @HttpCode(200)
  async encerrar(@Param('sid', ParseIntPipe) sid: number, @ReqUser() user: JwtPayload) {
    return this.servico.encerrarPelaOperadora(sid, this.operador(user));
  }
}
