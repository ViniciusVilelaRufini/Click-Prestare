import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { requireTenant } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { InterfoneAcoesService } from './interfone-acoes.service';
import type { QuemPortaria } from './interfone-acoes.service';
import { idDoCorpo } from './interfone-app.controller';
import { validarCadastroPortaria } from './cadastro-portaria';

/**
 * Interfone no console da portaria. Só o porteiro (`tipo_sub ===
 * 'funcionario_portaria'`, carimbado no login): o síndico no console não
 * atende o interfone. O condomínio da chamada é conferido contra o do token
 * no serviço (mesmo efeito de assertTenantStrict). Condomínio sem o módulo
 * (ativo, contratado e ligado) → 403 `modulo_desligado` em toda rota
 * (InterfoneAcoesService.assertModulo): o console só mostra o interfone com 200.
 */
@Controller('interfone/portaria')
export class InterfonePortariaController {
  constructor(private readonly acoes: InterfoneAcoesService) {}

  private porteiro(user: JwtPayload | undefined): QuemPortaria {
    const uid = idFuncionarioPortariaDoToken(user);
    if (!uid) throw new ForbiddenException('Acesso negado: o interfone do console é do porteiro.');
    requireTenant(user, 'interfone da portaria');
    return { papel: 'portaria', uid, nome: String(user?.nome ?? '').trim(), idCondominio: Number(user?.id_condominio) };
  }

  @SkipAudit()
  @Post('chamadas/:id/atender')
  @HttpCode(200)
  atender(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.atender(id, this.porteiro(user));
  }

  @SkipAudit()
  @Post('ligar')
  @HttpCode(200)
  ligar(@Body() body: { id_apartamento?: number }, @ReqUser() user: JwtPayload) {
    return this.acoes.ligarUnidade(this.porteiro(user), idDoCorpo(body?.id_apartamento, 'id_apartamento'));
  }

  /** Console liga para um facial do condomínio (portaria_facial); auditado no serviço (INTERFONE_LIGAR_FACIAL). */
  @SkipAudit()
  @Post('ligar-facial')
  @HttpCode(200)
  ligarFacial(@Body() body: { id_facial?: number }, @ReqUser() user: JwtPayload) {
    return this.acoes.ligarFacial(this.porteiro(user), idDoCorpo(body?.id_facial, 'id_facial'));
  }

  /** Faciais do condomínio que o console pode chamar (conta SIP configurada), com o estado na central. */
  @Get('faciais')
  faciais(@ReqUser() user: JwtPayload) {
    return this.acoes.faciaisParaLigar(this.porteiro(user));
  }

  @SkipAudit()
  @Post('chamadas/:id/abrir')
  @HttpCode(200)
  abrir(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.abrir(id, this.porteiro(user));
  }

  @SkipAudit()
  @Post('chamadas/:id/encerrar')
  @HttpCode(200)
  encerrar(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.encerrarPortaria(id, this.porteiro(user));
  }

  /** "Cadastrar" / "Cadastrar e abrir portão" (corpo validado antes do serviço; CPF nunca auditado). */
  @SkipAudit()
  @Post('chamadas/:id/cadastro')
  @HttpCode(200)
  cadastro(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @ReqUser() user: JwtPayload) {
    const quem = this.porteiro(user);
    return this.acoes.cadastrarNaChamada(id, quem, validarCadastroPortaria(body));
  }

  @SkipAudit()
  @Post('chamadas/:id/foto')
  @HttpCode(200)
  foto(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.fotoNaChamada(id, this.porteiro(user));
  }

  /** "Cadastro encontrado": nome e foto da Pessoa do condomínio pelo CPF (CPF nunca auditado). */
  @SkipAudit()
  @Post('chamadas/:id/pessoa-pelo-cpf')
  @HttpCode(200)
  pessoaPeloCpf(@Param('id', ParseIntPipe) id: number, @Body() body: { cpf?: unknown; nome?: unknown }, @ReqUser() user: JwtPayload) {
    const quem = this.porteiro(user);
    const texto = (v: unknown) => (typeof v === 'string' ? v : '');
    return this.acoes.pessoaPeloCpf(id, quem, texto(body?.cpf), texto(body?.nome).slice(0, 120));
  }

  /**
   * Pedido do dono (02/12): Pessoas JÁ cadastradas no condomínio (visitantes e prestadores) cujo nome casa com o que o
   * porteiro digitou no cadastro da chamada — até 6, com o CPF só mascarado. Só o porteiro que atendeu.
   */
  @Get('chamadas/:id/pessoas')
  pessoasParaCadastro(@Param('id', ParseIntPipe) id: number, @Query('q') q: string, @ReqUser() user: JwtPayload) {
    const quem = this.porteiro(user);
    return this.acoes.pessoasParaCadastro(id, quem, (typeof q === 'string' ? q : '').slice(0, 60));
  }

  @SkipAudit()
  @Post('chamadas/:id/escuta/parar')
  @HttpCode(200)
  pararEscuta(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.pararEscuta(id, this.porteiro(user));
  }

  /** Sem a chamada em andamento direcionada a outro porteiro (facial com porteiros escolhidos). */
  @Get('hoje')
  hoje(@ReqUser() user: JwtPayload) {
    const quem = this.porteiro(user);
    return this.acoes.hoje(quem.idCondominio, quem.uid);
  }

  /**
   * Chamadas de um dia anterior (`?data=AAAA-MM-DD`, até 30 dias atrás). Auditoria 12/12 (C14): com a data de
   * hoje, a chamada em andamento direcionada a outro porteiro fica fora, como no /hoje.
   */
  @Get('dia')
  dia(@ReqUser() user: JwtPayload, @Query('data') data: string) {
    const quem = this.porteiro(user);
    return this.acoes.dia(quem.idCondominio, data, quem.uid);
  }
}
