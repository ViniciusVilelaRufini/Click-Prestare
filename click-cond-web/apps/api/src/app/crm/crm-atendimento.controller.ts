import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CrmAdminGuard } from './crm-admin.guard';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DiagnosticoService } from '../diagnostico/diagnostico.service';
import { CAUSAS_SUPORTE, CausaSuporte, SuporteConversasService } from '../suporte-conversas/suporte-conversas.service';

/**
 * Aba Atendimento do CRM: chat de suporte ("Pedir ajuda" do console) visto pela operadora.
 * A auditoria do encerramento é explícita (sem texto de mensagem), por isso @SkipAudit() nas rotas.
 */
@UseGuards(CrmAdminGuard)
@Controller('crm/suporte')
export class CrmAtendimentoController {
  constructor(
    private readonly servico: SuporteConversasService,
    private readonly auditoria: AuditoriaService,
    private readonly diagnostico: DiagnosticoService,
  ) {}

  private operador(user: JwtPayload) {
    const u = user as any;
    return { id: u.sub as number, nome: String(u.nome ?? 'Operador') };
  }

  private async conversa(id: number) {
    const c = await this.servico.porId(id);
    if (!c) throw new NotFoundException('Conversa não encontrada.');
    return c;
  }

  @SkipAudit()
  @Get('causas')
  causas() {
    return [...CAUSAS_SUPORTE];
  }

  @SkipAudit()
  @Get('conversas')
  listar(@Query('status') status?: string, @Query('limite') limite?: string) {
    const n = Number.parseInt(String(limite ?? ''), 10);
    return this.servico.listarParaCrm({
      status: status === 'abertas' || status === 'resolvidas' ? status : undefined,
      limite: Number.isFinite(n) && n > 0 ? n : undefined,
    });
  }

  /** Antes de `conversas/:id` (a rota fixa não pode virar id). */
  @SkipAudit()
  @Get('conversas/contagem')
  contagem() {
    return this.servico.contagem();
  }

  @SkipAudit()
  @Get('conversas/:id')
  async detalhe(@Param('id', ParseIntPipe) id: number) {
    const conversa = await this.conversa(id);
    return { conversa, mensagens: await this.servico.mensagens(id) };
  }

  @SkipAudit()
  @Post('conversas/:id/mensagens')
  async responder(@Param('id', ParseIntPipe) id: number, @Body() body: { texto?: string }, @ReqUser() user: JwtPayload) {
    const conversa = await this.conversa(id);
    const op = this.operador(user);
    const msg = await this.servico.enviar(id, { tipo: 'operadora', id: op.id, nome: op.nome }, body?.texto as string);
    this.servico.avisarConsole(conversa);
    return msg;
  }

  /** A operadora confirma a correção no condomínio da conversa (inclui as que só o síndico confirma). */
  @SkipAudit()
  @Post('conversas/:id/correcoes/:idCorrecao')
  async corrigir(
    @Param('id', ParseIntPipe) id: number,
    @Param('idCorrecao') idCorrecao: string,
    @ReqUser() user: JwtPayload,
    /** I1: `confirmado: true` só depois da caixa de confirmação do CRM (correção que não se desfaz). */
    @Body() body?: { confirmado?: unknown },
  ) {
    const conversa = await this.conversa(id);
    // A portaria arquivou a conversa: nenhuma correção sai dela (o console já não mostra os botões).
    if (conversa.arquivada_em) throw new ConflictException('Conversa arquivada pela portaria.');
    const idExecucao = String(idCorrecao).split('.')[0];
    if (!(await this.diagnostico.execucaoDaConversa(idExecucao, conversa.id_condominio, id))) {
      throw new NotFoundException('Diagnóstico não encontrado.');
    }
    const op = this.operador(user);
    const r = await this.diagnostico.corrigir(idCorrecao, {
      idCondominio: conversa.id_condominio,
      idConversa: id,
      quem: { tipo: 'operadora', id: op.id, nome: op.nome },
      ...(body?.confirmado === true ? { confirmado: true } : {}),
    });
    await this.servico.gravarSistema(id, r.texto);
    this.servico.avisarConsole(conversa);
    return r;
  }

  @SkipAudit()
  @Post('conversas/:id/lidas')
  async lidas(@Param('id', ParseIntPipe) id: number) {
    await this.servico.marcarLidas(id, 'operadora');
    return { ok: true };
  }

  @SkipAudit()
  @Post('conversas/:id/assumir')
  assumir(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.servico.assumir(id, this.operador(user));
  }

  @SkipAudit()
  @Post('conversas/:id/resolver')
  async resolver(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { causa: CausaSuporte; como_resolveu: string },
    @ReqUser() user: JwtPayload,
  ) {
    const op = this.operador(user);
    const conversa = await this.servico.resolver(id, op, { causa: body?.causa, como_resolveu: body?.como_resolveu });
    await this.auditoria
      .registrar({
        id_condominio: conversa.id_condominio,
        usuario_nome: op.nome,
        autor_id: op.id,
        autor_tipo: 'crm_admin',
        acao: 'SUPORTE_REMOTO',
        modulo: 'suporte-conversa',
        entidade_id: conversa.id,
        descricao: `Suporte Prestare encerrou o atendimento (causa: ${conversa.causa ?? body?.causa})`,
        detalhes: { conversa: conversa.id, causa: conversa.causa ?? body?.causa },
      })
      .catch(() => undefined);
    // O console relê /atual com o evento e mostra "Atendimento encerrado".
    this.servico.avisarConsole(conversa);
    return conversa;
  }
}
