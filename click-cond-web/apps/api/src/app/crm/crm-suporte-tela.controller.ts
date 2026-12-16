import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Optional,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CrmAdminGuard } from './crm-admin.guard';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { Operadora, SuporteTelaService } from '../suporte-tela/suporte-tela.service';
import { idConversaValido, socketValido } from '../suporte-tela/suporte-tela.entrada';
import { CODIGO_PC_NAO_LIBERADA, TEXTO_PC_NAO_LIBERADA, alvoSocketPc, proibidoTela } from '../suporte-tela/tela-pc';
import { AgentBridgeService, AgentTelemetriaAjudanteTela } from '../facial/agent-bridge.service';

/** Telemetria mais velha que isto não lista PC (o agente manda a cada 60 s e na hora, quando muda). */
const TELEMETRIA_TELA_VALIDA_MS = 3 * 60_000;

/** Inteiro positivo opcional do corpo; outra coisa → 400. */
function idOpcional(v: unknown, nome: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new BadRequestException(`${nome} inválido`);
  return v;
}

/**
 * Sessões de tela vistas pela operadora no CRM: consoles abertos, entrar direto, abrir o visor, sinal,
 * controle, continuar e encerrar; e a tela inteira do computador (forma B): PCs com ajudante, iniciar e o
 * interruptor de liberação por condomínio (só aqui, sob CrmAdminGuard: o console não tem esta rota).
 * A auditoria é do serviço (sem corpo de requisição), por isso @SkipAudit().
 */
@SkipAudit()
@UseGuards(CrmAdminGuard)
@Controller('crm/suporte/tela')
export class CrmSuporteTelaController {
  constructor(
    private readonly servico: SuporteTelaService,
    // FacialModule (importado pelo CrmModule) exporta o bridge: a lista de PCs vem da telemetria do agente.
    @Optional() private readonly bridge?: AgentBridgeService,
  ) {}

  /** Ajudantes da telemetria recente (< 3 min); vazia se velha, ausente ou sem bridge. */
  private async ajudantes(id: number): Promise<AgentTelemetriaAjudanteTela[]> {
    const t = await this.bridge?.getTelemetria(id).catch(() => null);
    if (!t?.tela?.ajudantes) return [];
    const recebido = new Date(t.recebido_em).getTime();
    if (!Number.isFinite(recebido) || Date.now() - recebido > TELEMETRIA_TELA_VALIDA_MS) return [];
    return t.tela.ajudantes;
  }

  /**
   * PCs da portaria com o ajudante de tela. `habilitada` = liberação do CRM (`tela_pc_liberada`). Só lista com a
   * liberação ligada, a capacidade `tela` gravada e a telemetria recente. `sessao_aberta` = sid da sessão de PC
   * aberta naquele PC e sessão do Windows.
   */
  @Get('clientes/:id/pcs')
  async pcs(@Param('id', ParseIntPipe) id: number) {
    const acesso_direto = await this.condominioOu404(id);
    const habilitada = (await this.servico.pcLiberada(id)) === true;
    const agente_com_tela = (await this.bridge?.agenteFalaTela(id)) === true;
    if (!habilitada || !agente_com_tela) return { acesso_direto, habilitada, agente_com_tela, pcs: [] };
    const [ajudantes, abertas] = await Promise.all([this.ajudantes(id), this.servico.listarAbertas(id)]);
    const pcs = ajudantes.map((a) => {
      const alvo = alvoSocketPc(a.maquina, a.sessao);
      const aberta = abertas.find((s) => s.forma === 'pc' && s.alvo_socket === alvo);
      return { sessao: a.sessao, maquina: a.maquina, usuario: a.usuario, livre: a.livre, bloqueada: a.bloqueada, desde: a.desde, sessao_aberta: aberta?.id ?? null };
    });
    return { acesso_direto, habilitada, agente_com_tela, pcs };
  }

  /** Entra na tela inteira do PC (a sessão do Windows tem que estar na telemetria recente). */
  @Post('clientes/:id/iniciar-pc')
  @HttpCode(200)
  async iniciarPc(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { sessao?: number; idSessaoPedida?: number; idConversa?: number },
    @ReqUser() user: JwtPayload,
  ) {
    const sessao = body?.sessao;
    if (typeof sessao !== 'number' || !Number.isInteger(sessao) || sessao < 1 || sessao > 65535) throw new BadRequestException('sessao inválida');
    const idSessaoPedida = idOpcional(body?.idSessaoPedida, 'idSessaoPedida');
    const idConversa = idOpcional(body?.idConversa, 'idConversa');
    const liberada = await this.servico.pcLiberada(id);
    if (liberada === null) throw new NotFoundException('Condomínio não encontrado.');
    if (!liberada) throw proibidoTela(CODIGO_PC_NAO_LIBERADA, TEXTO_PC_NAO_LIBERADA);
    const a = (await this.ajudantes(id)).find((x) => x.sessao === sessao);
    if (!a) throw new NotFoundException('Computador não encontrado: o ajudante de tela não está conectado nesta sessão do Windows.');
    return this.servico.iniciarPc(id, this.operador(user), { sessao, maquina: a.maquina, usuario: a.usuario }, { idSessaoPedida, idConversa });
  }

  /** Interruptor "Tela inteira do computador" (só a operadora da Prestare). */
  @Patch('clientes/:id/pc-liberada')
  async pcLiberada(@Param('id', ParseIntPipe) id: number, @Body() body: { ligado?: boolean }, @ReqUser() user: JwtPayload) {
    if (typeof body?.ligado !== 'boolean') throw new BadRequestException('ligado deve ser true ou false');
    return this.servico.definirPcLiberada(id, body.ligado, this.operador(user));
  }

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
