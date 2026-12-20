import { Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DiagnosticoService } from '../diagnostico/diagnostico.service';
import type { QuemAge } from '../diagnostico/diagnostico.tipos';
import { Abridor, AutorMensagem, SuporteConversasService } from './suporte-conversas.service';

/**
 * "Pedir ajuda" do console: conversa entre quem abriu (porteiro ou síndico) e a Prestare.
 * Só o abridor enxerga a conversa; qualquer outro token (morador, outro porteiro) não passa.
 */
/** @SkipAudit: o interceptor global gravaria o corpo (texto, contexto) no audit_logs do condomínio; a abertura é auditada à mão. */
@SkipAudit()
@Controller('condominios/:idCondominio/suporte/conversas')
export class SuporteConversasController {
  constructor(
    private readonly servico: SuporteConversasService,
    private readonly auditoria: AuditoriaService,
    private readonly diagnostico: DiagnosticoService,
  ) {}

  private nomeDe(user: JwtPayload, padrao: string): string {
    const u: any = user;
    return String(u?.nome || u?.user?.nome || u?.user?.name || padrao).slice(0, 120);
  }

  /** Abridor da sessão: porteiro do console ou síndico; qualquer outro token → 403. */
  private abridor(idCondominio: number, user: JwtPayload): Abridor {
    assertTenantStrict(idCondominio, user, 'suporte');
    const idPorteiro = idFuncionarioPortariaDoToken(user);
    if (idPorteiro) return { tipo: 'funcionario_portaria', id: idPorteiro, nome: this.nomeDe(user, 'Portaria') };
    if (isSindicoEstrito(user)) {
      const id = idUsuarioDoToken(user);
      if (id) return { tipo: 'sindico', id, nome: this.nomeDe(user, 'Síndico') };
    }
    throw new ForbiddenException('Acesso negado: o suporte é só para a portaria e o síndico.');
  }

  private autor(quem: Abridor): AutorMensagem {
    return { tipo: quem.tipo === 'sindico' ? 'sindico' : 'porteiro', id: quem.id, nome: quem.nome };
  }

  /** O abridor como `quem` do motor (o mesmo que o painel Saúde grava como solicitante da execução). */
  private quemAge(quem: Abridor): QuemAge {
    return { tipo: quem.tipo === 'sindico' ? 'sindico' : 'porteiro', id: quem.id, nome: quem.nome };
  }

  /** Conversa do condomínio e do abridor; qualquer outra → 404 (não revela que existe). */
  private async minha(idCondominio: number, id: number, quem: Abridor) {
    const c = await this.servico.porId(id);
    if (!c || c.id_condominio !== idCondominio || c.aberta_por_tipo !== quem.tipo || c.aberta_por_id !== quem.id) {
      throw new NotFoundException('conversa não encontrada');
    }
    return c;
  }

  @Post()
  async abrir(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { texto?: string; contexto?: object },
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    const { conversa, nova } = await this.servico.abrirOuAtual(idCondominio, quem, {
      texto: body?.texto as string,
      contexto: body?.contexto && typeof body.contexto === 'object' ? body.contexto : {},
    });
    if (nova) {
      const rota = typeof conversa.contexto?.rota === 'string' ? conversa.contexto.rota : null;
      await this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: quem.nome,
          usuario_email: (user as any)?.email ?? undefined,
          acao: 'SUPORTE_REMOTO',
          modulo: 'suporte-conversa',
          entidade_id: conversa.id,
          descricao: quem.tipo === 'sindico' ? 'Síndico pediu ajuda ao suporte da Prestare' : 'Portaria pediu ajuda ao suporte da Prestare',
          detalhes: { conversa: conversa.id, rota },
        })
        .catch(() => undefined);
    }
    return { conversa, mensagens: await this.servico.mensagens(conversa.id, undefined, { limpaAteId: conversa.limpa_ate_id }) };
  }

  /**
   * Botão Resolver do painel Saúde (R6): a execução que o painel rodou vira a conversa de quem clicou, com o
   * diagnóstico pronto e os botões funcionando, sem turno da IA. A execução precisa ser deste condomínio, de quem
   * clicou, de até 15 min e ainda sem conversa (senão 404). Confere antes de criar a conversa (nenhuma conversa fica
   * sem diagnóstico) e anexa sob o lock da conversa, antes de gravar (clique duplo: o segundo leva 404).
   */
  @Post('diagnostico')
  @Throttle({ medium: { limit: 20, ttl: 60_000 } })
  async abrirComDiagnostico(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { idExecucao?: string },
    @ReqUser() user: JwtPayload,
  ): Promise<{ id_conversa: number }> {
    const quem = this.abridor(idCondominio, user);
    const quemAge = this.quemAge(quem);
    const idExecucao = typeof body?.idExecucao === 'string' ? body.idExecucao : '';
    const execucao = await this.diagnostico.execucaoAnexavel(idExecucao, idCondominio, quemAge);
    if (!execucao) throw new NotFoundException('diagnóstico não encontrado');
    const rotulo = String(execucao.rotulo ?? '').trim() || 'item do painel';
    const { conversa, nova } = await this.servico.abrirComDiagnostico(
      idCondominio,
      quem,
      `Resolver pelo painel Saúde: ${rotulo}`,
      execucao,
      async (idConversa) => !!(await this.diagnostico.anexarConversa(idExecucao, idCondominio, idConversa, quemAge)),
    );
    if (nova) {
      await this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: quem.nome,
          usuario_email: (user as any)?.email ?? undefined,
          acao: 'SUPORTE_REMOTO',
          modulo: 'suporte-conversa',
          entidade_id: conversa.id,
          descricao: quem.tipo === 'sindico'
            ? 'Síndico abriu o diagnóstico do painel Saúde com o suporte da Prestare'
            : 'Portaria abriu o diagnóstico do painel Saúde com o suporte da Prestare',
          detalhes: { conversa: conversa.id, rota: '/saude', execucao: idExecucao },
        })
        .catch(() => undefined);
    }
    return { id_conversa: conversa.id };
  }

  /**
   * Conversa atual. Formato antigo por padrão (null sem conversa; `{ conversa, mensagens, nao_lidas }` com):
   * consoles antigos ficam abertos por dias e dependem dele. Com `?com_arquivadas=1` (console novo): sempre objeto
   * (`conversa: null` sem conversa) e `arquivadas`, o N do "Arquivadas (N)" do menu, sem outra chamada.
   */
  @Get('atual')
  async atual(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('com_arquivadas') comArquivadas?: string,
  ) {
    const quem = this.abridor(idCondominio, user);
    const novo = comArquivadas === '1';
    const [conversa, arquivadas] = await Promise.all([
      this.servico.atual(idCondominio, quem),
      novo ? this.servico.contarArquivadas(idCondominio, quem) : Promise.resolve(null),
    ]);
    if (!conversa) return novo ? { conversa: null, mensagens: [], nao_lidas: 0, arquivadas } : null;
    const mensagens = await this.servico.mensagens(conversa.id, undefined, { limpaAteId: conversa.limpa_ate_id });
    const nao_lidas = mensagens.filter((m) => (m.autor_tipo === 'operadora' || m.autor_tipo === 'ia') && !m.lida_em).length;
    return novo ? { conversa, mensagens, nao_lidas, arquivadas } : { conversa, mensagens, nao_lidas };
  }

  /** "Arquivadas (N)": as 20 últimas conversas arquivadas de quem está logado. */
  @Get('arquivadas')
  async arquivadas(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    return this.servico.arquivadas(idCondominio, this.abridor(idCondominio, user));
  }

  @Get(':id/mensagens')
  async listar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Query('depois') depois: string | undefined,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    const conversa = await this.minha(idCondominio, id, quem);
    const n = depois !== undefined && depois !== '' ? Number(depois) : undefined;
    return this.servico.mensagens(id, n !== undefined && Number.isInteger(n) && n >= 0 ? n : undefined, { limpaAteId: conversa.limpa_ate_id });
  }

  @Post(':id/mensagens')
  async enviar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { texto?: string },
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    await this.minha(idCondominio, id, quem);
    return this.servico.enviar(id, this.autor(quem), body?.texto as string);
  }

  /**
   * "Falar com atendente": a IA para de responder nesta conversa, o CRM destaca o pedido e o console recebe a
   * mensagem de sistema. Idempotente (o segundo clique não duplica a mensagem).
   */
  @Post(':id/atendente')
  @HttpCode(200)
  async atendente(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    await this.minha(idCondominio, id, quem);
    const r = await this.servico.pedirAtendente(id);
    if (r.mensagem) this.servico.avisarConsole(r.conversa);
    return r;
  }

  /** "Arquivar" e "Nova conversa": encerra a conversa pela portaria (a IA em curso é descartada). Idempotente. */
  @Post(':id/arquivar')
  @HttpCode(200)
  async arquivar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    await this.minha(idCondominio, id, quem);
    const r = await this.servico.arquivar(id);
    if (r.mensagem) {
      this.servico.avisarConsole(r.conversa);
      await this.auditoria
        .registrar({
          id_condominio: idCondominio,
          usuario_nome: quem.nome,
          usuario_email: (user as any)?.email ?? undefined,
          acao: 'SUPORTE_REMOTO',
          modulo: 'suporte-conversa',
          entidade_id: id,
          descricao: quem.tipo === 'sindico' ? 'Síndico arquivou a conversa com o suporte' : 'Portaria arquivou a conversa com o suporte',
          detalhes: { conversa: id, arquivada: true },
        })
        .catch(() => undefined);
    }
    return r;
  }

  /** "Limpar tela": só esconde as mensagens para o console; o histórico fica para a Prestare no CRM. */
  @Post(':id/limpar')
  @HttpCode(200)
  async limpar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    await this.minha(idCondominio, id, quem);
    return this.servico.limpar(id);
  }

  @Post(':id/lidas')
  @HttpCode(200)
  async lidas(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    await this.minha(idCondominio, id, quem);
    await this.servico.marcarLidas(id, 'console');
    return { ok: true };
  }

  /** Botão de correção do diagnóstico: quem clicou (porteiro ou síndico) confirma; a correção é só deste condomínio. */
  @Post(':id/correcoes/:idCorrecao')
  @HttpCode(200)
  async corrigir(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Param('idCorrecao') idCorrecao: string,
    @ReqUser() user: JwtPayload,
    /** I1: `confirmado: true` só depois da caixa de confirmação do console (correção que não se desfaz). */
    @Body() body?: { confirmado?: unknown },
  ) {
    const quem = this.abridor(idCondominio, user);
    const conversa = await this.minha(idCondominio, id, quem);
    if (conversa.arquivada_em) throw new ConflictException('conversa arquivada');
    await this.execucaoOu404(idCorrecao, idCondominio, id);
    const r = await this.diagnostico.corrigir(idCorrecao, {
      idCondominio,
      idConversa: id,
      quem: { tipo: quem.tipo === 'sindico' ? 'sindico' : 'porteiro', id: quem.id, nome: quem.nome },
      ...(body?.confirmado === true ? { confirmado: true } : {}),
    });
    await this.servico.gravarSistema(id, r.texto);
    this.servico.avisarConsole(conversa);
    return r;
  }

  @Post(':id/diagnosticos/:idExecucao/resolveu')
  @HttpCode(200)
  async resolveu(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Param('idExecucao') idExecucao: string,
    @Body() body: { resolveu?: boolean },
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.abridor(idCondominio, user);
    const conversa = await this.minha(idCondominio, id, quem);
    if (conversa.arquivada_em) throw new ConflictException('conversa arquivada');
    await this.execucaoOu404(idExecucao, idCondominio, id);
    await this.diagnostico.marcarResolveu(idExecucao, idCondominio, body?.resolveu === true);
    return { ok: true };
  }

  /** A execução (id da correção = `${execucao}.${codigo}`) precisa ser desta conversa e deste condomínio. */
  private async execucaoOu404(idCorrecaoOuExecucao: string, idCondominio: number, idConversa: number): Promise<void> {
    const idExecucao = String(idCorrecaoOuExecucao).split('.')[0];
    if (!(await this.diagnostico.execucaoDaConversa(idExecucao, idCondominio, idConversa))) {
      throw new NotFoundException('diagnóstico não encontrado');
    }
  }
}
