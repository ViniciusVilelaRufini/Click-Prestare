import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UsuarioAppGuard, papelUsuarioApp } from './usuario-app.guard';
import { MobileAuthService } from './mobile-auth.service';
import { Public } from './public.decorator';
import { ReqUser } from './req-user.decorator';
import type { JwtPayload } from './jwt-payload.interface';
import { OcorrenciasService } from '../ocorrencias/ocorrencias.service';
import { EncomendasService } from '../encomendas/encomendas.service';
import { assertOperador } from './tenant.util';
import { idUsuarioDoToken } from './usuario-do-token.util';

// ==========================================
// SÍNDICO
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('sindico')
export class SindicoMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(
    @Body() body: { login: string; password?: string; senha?: string; device_token?: string },
    @Req() req: any,
  ) {
    const pwd = body.password ?? body.senha ?? '';
    const deviceToken = (req?.headers?.['x-device-token'] as string) || body.device_token;
    return this.service.loginSindico(body.login, pwd, deviceToken);
  }

  @Public()
  // Cria conta e grava foto sem autenticação: 10 por hora por IP (pentest P-09).
  // Antes eram 10 por minuto (600/h). Uma pessoa só faz um cadastro.
  @Throttle({ medium: { limit: 10, ttl: 60 * 60_000 } })
  @Post('signup')
  @HttpCode(200)
  signup(@Body() body: any) {
    return this.service.signupSindico(body);
  }

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('recovery-password')
  @HttpCode(200)
  recoveryPassword(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarRedefinicaoSenha(body.email, 'sindico', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('solicitar-codigo-redefinicao')
  @HttpCode(200)
  solicitarCodigoRedefinicao(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarCodigoRedefinicao(body.email, 'sindico', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('validar-codigo-redefinicao')
  @HttpCode(200)
  validarCodigoRedefinicao(@Body() body: { ticket_id?: string; ticketId?: string; codigo?: string; code?: string }) {
    const ticketId = body.ticket_id ?? body.ticketId ?? '';
    const codigo = body.codigo ?? body.code ?? '';
    return this.service.validarCodigoRedefinicao(ticketId, codigo);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('redefinir-senha')
  @HttpCode(200)
  redefinirSenha(@Body() body: { token: string; novaSenha?: string; nova_senha?: string }) {
    const novaSenha = body.novaSenha ?? body.nova_senha ?? '';
    return this.service.confirmarRedefinicaoSenha(body.token, novaSenha);
  }

  @Get('list-condominios')
  listCondominios(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listCondominiosSindico(Number(idUser));
  }

  @Get('get')
  getSindico(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.getSindicoByIdUser(Number(idUser));
  }

  @Post('update')
  @HttpCode(200)
  // Aceita senha_atual (troca de e-mail): sem limite próprio seria oráculo de senha.
  @Throttle({ medium: { limit: 10, ttl: 10 * 60_000 } })
  updateSindico(@ReqUser() payload: JwtPayload, @Body() body: any) {
    // A resposta traz um token de síndico (365 dias). Sem conferir o papel de
    // quem chama, um token de morador/funcionário da mesma conta — emitido sem
    // o 2º fator do login de síndico — virava sessão de síndico só porque a
    // conta tem perfil em Sindicos.
    if (papelUsuarioApp(payload) !== 'Sindico') {
      throw new ForbiddenException('Acesso negado: atualizar o cadastro de síndico exige sessão de síndico.');
    }
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.updateSindico(Number(idUser), body);
  }

  @Post('new-password')
  @HttpCode(200)
  newPassword(
    @ReqUser() payload: JwtPayload,
    @Body() body: { senha?: string; password?: string; senha_atual?: string; fcm_token?: string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const pwd = body.password ?? body.senha ?? '';
    return this.service.updatePassword(Number(idUser), pwd, papelUsuarioApp(payload), body.senha_atual, body.fcm_token);
  }

  // Vincula o próprio síndico logado como morador de um apartamento (auto-vínculo).
  @Post('link-morador')
  @HttpCode(200)
  linkMorador(@ReqUser() payload: JwtPayload, @Body() body: { id_apartamento: number; tipo?: string }) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.linkUserAsMorador(Number(idUser), Number(body.id_apartamento), body.tipo, payload);
  }

  @Get('list-sindicos')
  listSindicos(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.listSindicosByCondominio(Number(idCond), payload);
  }
}

// ==========================================
// MORADORES
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('moradores')
export class MoradoresMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() body: { login: string; password?: string; senha?: string }) {
    const pwd = body.password ?? body.senha ?? '';
    return this.service.loginMorador(body.login, pwd);
  }

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('recovery-password')
  @HttpCode(200)
  recoveryPassword(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarRedefinicaoSenha(body.email, 'morador', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('solicitar-codigo-redefinicao')
  @HttpCode(200)
  solicitarCodigoRedefinicao(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarCodigoRedefinicao(body.email, 'morador', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('validar-codigo-redefinicao')
  @HttpCode(200)
  validarCodigoRedefinicao(@Body() body: { ticket_id?: string; ticketId?: string; codigo?: string; code?: string }) {
    const ticketId = body.ticket_id ?? body.ticketId ?? '';
    const codigo = body.codigo ?? body.code ?? '';
    return this.service.validarCodigoRedefinicao(ticketId, codigo);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('redefinir-senha')
  @HttpCode(200)
  redefinirSenha(@Body() body: { token: string; novaSenha?: string; nova_senha?: string }) {
    const novaSenha = body.novaSenha ?? body.nova_senha ?? '';
    return this.service.confirmarRedefinicaoSenha(body.token, novaSenha);
  }

  @Get('list-condominios')
  listCondominios(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listCondominiosMorador(Number(idUser));
  }

  @Get('get-all')
  getAllMoradores(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getAllMoradores(Number(idCond), payload);
  }

  @Get('get')
  getMorador(
    @ReqUser() payload: JwtPayload,
    @Query('id') id: string,
    @Query('id_condominio') idCondominio?: string,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.getMoradorById(
      Number(id),
      Number(idUser),
      idCondominio ? Number(idCondominio) : undefined,
      payload,
    );
  }

  @Post('insert')
  @HttpCode(200)
  insertMorador(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveMorador(body, false, payload);
  }

  // Cadastro de familiar pelo próprio morador proprietário do apartamento.
  @Post('insert-familiar')
  @HttpCode(200)
  insertFamiliar(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.insertFamiliar(body, payload);
  }

  @Post('update')
  @HttpCode(200)
  // Sem @Throttle próprio: o app usa esta rota também quando síndico/porteiro
  // editam moradores em sequência, de IP compartilhado (tablet da portaria,
  // Wi-Fi do prédio). A senha_atual da autoedição é contida POR CONTA em
  // exigirSenhaAtualParaTrocaDeEmail.
  updateMorador(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveMorador(body, true, payload);
  }

  @Post('remove')
  @HttpCode(200)
  removeMorador(@Body() body: { id: number }, @ReqUser() payload: JwtPayload) {
    return this.service.removeMorador(Number(body.id), payload);
  }

  @Post('new-password')
  @HttpCode(200)
  newPassword(
    @ReqUser() payload: JwtPayload,
    @Body() body: { senha?: string; password?: string; senha_atual?: string; fcm_token?: string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const pwd = body.password ?? body.senha ?? '';
    return this.service.updatePassword(Number(idUser), pwd, papelUsuarioApp(payload), body.senha_atual, body.fcm_token);
  }
}

// ==========================================
// FUNCIONÁRIOS
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('funcionarios')
export class FuncionariosMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() body: { login: string; password?: string; senha?: string }) {
    const pwd = body.password ?? body.senha ?? '';
    return this.service.loginFuncionario(body.login, pwd);
  }

  @Public()
  // Credencial pública: sem limite próprio ficava no global (600/min/IP).
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('recovery-password')
  @HttpCode(200)
  recoveryPassword(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarRedefinicaoSenha(body.email, 'funcionario', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('solicitar-codigo-redefinicao')
  @HttpCode(200)
  solicitarCodigoRedefinicao(@Body() body: { email: string }, @Req() req: any) {
    const ip = req?.ip || req?.headers?.['x-forwarded-for'];
    return this.service.solicitarCodigoRedefinicao(body.email, 'funcionario', ip);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('validar-codigo-redefinicao')
  @HttpCode(200)
  validarCodigoRedefinicao(@Body() body: { ticket_id?: string; ticketId?: string; codigo?: string; code?: string }) {
    const ticketId = body.ticket_id ?? body.ticketId ?? '';
    const codigo = body.codigo ?? body.code ?? '';
    return this.service.validarCodigoRedefinicao(ticketId, codigo);
  }

  @Public()
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post('redefinir-senha')
  @HttpCode(200)
  redefinirSenha(@Body() body: { token: string; novaSenha?: string; nova_senha?: string }) {
    const novaSenha = body.novaSenha ?? body.nova_senha ?? '';
    return this.service.confirmarRedefinicaoSenha(body.token, novaSenha);
  }

  @Get('list-condominios')
  listCondominios(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listCondominiosFuncionario(Number(idUser));
  }

  @Get('get-all')
  getAllFuncionarios(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getAllFuncionarios(Number(idCond), payload);
  }

  @Get('get')
  getFuncionario(@Query('id') id: string, @ReqUser() payload: JwtPayload) {
    return this.service.getFuncionarioById(Number(id), payload);
  }

  @Post('insert')
  @HttpCode(200)
  insertFuncionario(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveFuncionario(body, false, payload);
  }

  @Post('update')
  @HttpCode(200)
  updateFuncionario(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveFuncionario(body, true, payload);
  }

  // Funcionário editando o próprio perfil. O alvo vem do JWT, não do corpo.
  @Post('update-infos')
  @HttpCode(200)
  // Aceita senha_atual (troca de e-mail): sem limite próprio seria oráculo de senha.
  @Throttle({ medium: { limit: 10, ttl: 10 * 60_000 } })
  updateInfos(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.updateInfosFuncionario(body, payload);
  }

  @Post('remove')
  @HttpCode(200)
  removeFuncionario(@Body() body: { id: number }, @ReqUser() payload: JwtPayload) {
    return this.service.removeFuncionario(Number(body.id), payload);
  }

  @Post('new-password')
  @HttpCode(200)
  newPassword(
    @ReqUser() payload: JwtPayload,
    @Body() body: { senha?: string; password?: string; senha_atual?: string; fcm_token?: string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const pwd = body.password ?? body.senha ?? '';
    return this.service.updatePassword(Number(idUser), pwd, papelUsuarioApp(payload), body.senha_atual, body.fcm_token);
  }
}

// ==========================================
// DASHBOARD
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('dashboard')
export class DashboardMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Get('summary')
  summary(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Sindico';
    return this.service.getSummary(Number(idUser), typeAccess, payload);
  }

  @Get('meus-eventos')
  meusEventos(@ReqUser() payload: JwtPayload, @Query('limit') limit?: string) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Sindico';
    return this.service.getMeusEventos(Number(idUser), limit ? Number(limit) : 15, typeAccess);
  }

  @Get('condominios/get-all')
  getAllCondominios(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Sindico';
    if (typeAccess === 'Morador') return this.service.listCondominiosMorador(Number(idUser));
    if (typeAccess === 'Funcionario') return this.service.listCondominiosFuncionario(Number(idUser));
    return this.service.listCondominiosSindico(Number(idUser));
  }
}

// ==========================================
// NOTIFICAÇÕES (central do app — feed agregado)
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('notificacoes')
export class NotificacoesMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Get('get-all')
  getAll(@ReqUser() payload: JwtPayload, @Query('limit') limit?: string) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.getNotificacoes(Number(idUser), limit ? Number(limit) : 50);
  }
}

// ==========================================
// CONDOMÍNIO GERAL
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('condominio')
export class CondominioMobileController {
  constructor(private readonly service: MobileAuthService) {}

  // O payload é OBRIGATÓRIO aqui: sem ele o assertCondominio do service passa
  // direto (`if (!payload) return`) e qualquer usuário logado lia nome, CNPJ,
  // endereço e SALDO de qualquer condomínio só trocando o id na query.
  @Get('get-condominio')
  getCondominio(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getCondominioById(Number(idCond), payload);
  }

  @Post('register')
  @HttpCode(200)
  register(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.registerCondominio(body, Number(idUser));
  }

  // Mesmo motivo do get-condominio acima: sem @ReqUser o assertCondominio do
  // service passa direto e estas duas rotas entregavam CNPJ, subsíndico e
  // endereço de qualquer condomínio a qualquer usuário logado.
  @Get('infos/get')
  getInfos(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getInfosCondominio(Number(idCond), payload);
  }

  @Get('address/get')
  getAddress(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getAddressCondominio(Number(idCond), payload);
  }

  @Post('update')
  @HttpCode(200)
  update(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.updateInfosCondominio(body, payload);
  }

  @Post('update-address')
  @HttpCode(200)
  updateAddress(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.updateAddressCondominio(body, payload);
  }

  @Post('update-moeda')
  @HttpCode(200)
  updateMoeda(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.updateMoedaCondominio(body, payload);
  }

  @Post('update-assinatura')
  @HttpCode(200)
  updateAssinatura(@ReqUser() payload: JwtPayload, @Body() body: any) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.updateAssinaturaCondominio(body, Number(idUser), payload);
  }

  @Get('aptos/get-all')
  getAllAptos(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getAllApartamentos(Number(idCond), payload);
  }
}

// ==========================================
// APARTAMENTOS MOBILE
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('apartamentos')
export class ApartamentosMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Get('get-all')
  getAllApartamentos(@Query('id_condominio') idCond: string, @ReqUser() payload: JwtPayload) {
    return this.service.getAllApartamentos(Number(idCond), payload);
  }

  @Get('get-moradores')
  getMoradoresApto(@Query('id_apto') idApto: string, @Query('tipo') tipo: string | undefined, @ReqUser() payload: JwtPayload) {
    return this.service.getMoradoresApto(Number(idApto), tipo, payload);
  }

  // Sem @HttpCode(200), o @Post() do Nest responde 201 — e o app só trata
  // 200 como sucesso (apiSaveApto), então o apartamento salvava de verdade e
  // o app mostrava "Houve um erro, tente novamente!" mesmo assim.
  @Post('insert')
  @HttpCode(200)
  insertApto(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveApto(body, false, payload);
  }

  @Post('update')
  @HttpCode(200)
  updateApto(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.saveApto(body, true, payload);
  }

  @Post('remove')
  removeApto(@Body() body: any, @ReqUser() payload: JwtPayload) {
    return this.service.removeApto(Number(body.id), payload);
  }
}

// ==========================================
// OCORRÊNCIAS MOBILE
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('ocorrencias')
export class OcorrenciasMobileController {
  constructor(
    private readonly service: MobileAuthService,
    private readonly ocorrenciasService: OcorrenciasService,
  ) {}

  @Get('categorias/get-all')
  categorias() {
    return this.service.listOcorrenciasCategorias();
  }

  @Post('insert')
  @HttpCode(200)
  insert(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.saveOcorrencia(body, Number(idUser), payload);
  }

  @Get('get-all')
  list(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listOcorrencias(Number(idUser));
  }

  @Get('todos/get-all')
  listTodos(
    @Query('id_condominio') idCond: string,
    @ReqUser() payload: JwtPayload,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Morador';
    return this.service.listOcorrenciasTodos(Number(idCond), Number(idUser), typeAccess, payload);
  }

  @Get('pendentes/get-all')
  listPendentes(
    @Query('id_condominio') idCond: string,
    @ReqUser() payload: JwtPayload,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Morador';
    return this.service.listOcorrenciasPendentes(Number(idCond), Number(idUser), typeAccess, payload);
  }

  @Get('get')
  get(@Query('id') id: string, @ReqUser() payload: JwtPayload) {
    return this.service.getOcorrenciaById(Number(id), payload);
  }

  // O app usa a mesma rota para duas coisas (apiSaveObject com isEdit):
  //  - isResposta=true: síndico/funcionário respondendo (detail_ocorrencia);
  //  - isResposta=false: o autor editando o relato (new_ocorrencia).
  // A flag vem do cliente, mas não autoriza nada: cada caminho confere o
  // próprio papel, a autoria e o condomínio da ocorrência.
  @Post('update')
  @HttpCode(200)
  update(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const o = body?.ocorrencia ?? body ?? {};
    const ehResposta = o.isResposta === true || o.isResposta === 1 || o.isResposta === 'true';
    if (ehResposta) {
      return this.ocorrenciasService.responderPeloApp(o.id, { resposta: o.descricao, status: o.status }, payload);
    }
    return this.ocorrenciasService.editarPeloAutor(
      o.id,
      { descricao: o.descricao, tipo: o.tipo, publica: o.publica, docs: o.docs },
      payload,
    );
  }

  @Post('remove')
  @HttpCode(200)
  async remove(@Body() body: { id: number }, @ReqUser() payload: JwtPayload) {
    await this.ocorrenciasService.removerPeloApp(body?.id, payload);
    return { ok: true };
  }

  // Atribui a ocorrência a um funcionário (Users.id) e dispara push a ele.
  @Post('update-responsavel')
  @HttpCode(200)
  atribuir(@Body() body: { id: number; id_responsavel: number | null }, @ReqUser() payload: JwtPayload) {
    return this.ocorrenciasService.atribuir(
      Number(body.id),
      body.id_responsavel != null && body.id_responsavel !== ('' as any)
        ? Number(body.id_responsavel)
        : null,
      payload,
    );
  }

  // ----- Categorias: escrita só pelo CRM; aqui o service responde 403 -----
  @Post('categorias/insert')
  @HttpCode(200)
  insertCategoria(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const c = body.categoria ?? body;
    return this.ocorrenciasService.createCategoria({
      nome: c.nome,
      prioridade: c.prioridade != null ? Number(c.prioridade) : 0,
      sla_horas: c.sla_horas != null && c.sla_horas !== '' ? Number(c.sla_horas) : null,
    }, payload);
  }

  @Post('categorias/update')
  @HttpCode(200)
  updateCategoria(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const c = body.categoria ?? body;
    return this.ocorrenciasService.updateCategoria(Number(c.id), {
      nome: c.nome,
      prioridade: c.prioridade != null ? Number(c.prioridade) : undefined,
      sla_horas: c.sla_horas === '' ? null : (c.sla_horas != null ? Number(c.sla_horas) : undefined),
    }, payload);
  }

  @Post('categorias/remove')
  @HttpCode(200)
  async removeCategoria(@Body() body: { id: number }, @ReqUser() payload: JwtPayload) {
    await this.ocorrenciasService.removeCategoria(Number(body.id), payload);
    return { ok: true };
  }

  @Get('mensagens/get-all')
  listMessages(@Query('id') id: string, @ReqUser() payload: JwtPayload) {
    return this.ocorrenciasService.listMessages(Number(id), payload);
  }

  @Post('mensagens/enviar')
  @HttpCode(200)
  createMessage(
    @Body() body: { id_ocorrencia: number; mensagem: string },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.ocorrenciasService.createMessage(
      Number(body.id_ocorrencia),
      idUsuarioDoToken(payload),
      body.mensagem,
      payload,
    );
  }
}


// ==========================================
// ENCOMENDAS MOBILE
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('encomendas')
export class EncomendasMobileController {
  constructor(
    private readonly service: MobileAuthService,
    private readonly encomendasService: EncomendasService,
  ) {}

  @Get('get-all')
  listByUser(
    @ReqUser() payload: JwtPayload,
    @Query('id_condominio') idCondominio?: string,
    @Query('status') status?: string,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    const typeAccess = payload.typeAccess ?? payload.user?.typeAccess ?? 'Morador';
    return this.service.listEncomendasByUser(
      Number(idUser),
      idCondominio ? Number(idCondominio) : undefined,
      typeAccess,
      status,
      payload,
    );
  }

  @Post('cadastrar')
  @HttpCode(200)
  cadastrar(
    @ReqUser() payload: JwtPayload,
    @Body()
    body: {
      descricao: string;
      recebido_de?: string | null;
      codigo_rastreio?: string;
      codigo_validacao?: string;
      id_condominio?: number;
      destinatario_apto?: string;
      destinatario_bloco?: string;
    },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.cadastrarRastreioMorador(Number(idUser), body, payload);
  }

  @Post('insert')
  @HttpCode(200)
  insert(
    @ReqUser() payload: JwtPayload,
    @Body() body: any,
  ) {
    // Registrar/editar/excluir encomenda é da portaria (síndico/funcionário
    // no app). Só com a checagem de condomínio do service, um morador
    // chamando a API mexia na encomenda de qualquer apartamento.
    assertOperador(payload, 'registrar encomenda');
    const enc = body.encomenda || body;
    const idCondominio = Number(body.id_condominio || enc.id_condominio);
    return this.encomendasService.create({
      descricao: enc.descricao,
      destinatario_apto: String(enc.destinatario_apto ?? enc.apto ?? ''),
      destinatario_bloco: enc.destinatario_bloco ?? enc.bloco ?? null,
      recebido_de: enc.recebido_de ?? enc.transportadora ?? null,
      codigo_rastreio: enc.codigo_rastreio ?? null,
      foto_volume: enc.foto_volume ?? enc.photo ?? null,
      id_condominio: idCondominio,
    }, payload);
  }

  @Post('update')
  @HttpCode(200)
  update(
    @ReqUser() payload: JwtPayload,
    @Body() body: any,
  ) {
    assertOperador(payload, 'editar encomenda');
    const enc = body.encomenda || body;
    const id = Number(enc.id ?? body.id);
    return this.encomendasService.update(id, {
      descricao: enc.descricao,
      destinatario_apto: enc.destinatario_apto !== undefined ? String(enc.destinatario_apto ?? enc.apto ?? '') : undefined,
      destinatario_bloco: enc.destinatario_bloco !== undefined ? (enc.destinatario_bloco ?? enc.bloco ?? null) : undefined,
      recebido_de: enc.recebido_de !== undefined ? (enc.recebido_de ?? enc.transportadora ?? null) : undefined,
      codigo_rastreio: enc.codigo_rastreio !== undefined ? (enc.codigo_rastreio ?? null) : undefined,
      foto_volume: enc.foto_volume !== undefined ? (enc.foto_volume ?? enc.photo ?? null) : undefined,
    }, payload);
  }

  @Post('remove')
  @HttpCode(200)
  async remove(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id: number | string },
  ) {
    assertOperador(payload, 'excluir encomenda');
    await this.encomendasService.remove(Number(body.id), payload);
    return { ok: true };
  }

  @Post('retirar')
  @HttpCode(200)
  retirar(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id: number | string; retirado_por?: string; retirado_doc?: string; retirado_assinatura?: string; retirado_foto?: string },
  ) {
    const typeAccess = (payload.typeAccess ?? payload.user?.typeAccess ?? 'Morador').toLowerCase();
    if (typeAccess === 'sindico' || typeAccess === 'funcionario') {
      return this.encomendasService.retirar(
        Number(body.id),
        body.retirado_por || 'Morador',
        body.retirado_doc,
        body.retirado_assinatura,
        body.retirado_foto,
        payload,
      );
    }
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.retirarEncomendaMorador(
      Number(idUser),
      Number(body.id),
      body.retirado_foto,
    );
  }
}

/**
 * Unidade aberta no app (`id_apartamento`, opcional): só escolhe entre os
 * vínculos do próprio usuário (o serviço confere e dá 403). O app já publicado
 * não manda — undefined, e o serviço usa o vínculo mais antigo.
 */
function unidadeDoApp(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

// ==========================================
// VEÍCULOS (app do morador) — paridade com as rotas Express /veiculos/*
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('veiculos')
export class VeiculosMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Get('get-all')
  getAll(
    @ReqUser() payload: JwtPayload,
    @Query('id_condominio') idCondominio?: string,
    @Query('id_apartamento') idApartamento?: string,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listVeiculosByUser(Number(idUser), Number(idCondominio), unidadeDoApp(idApartamento));
  }

  @Post('insert')
  insert(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id_condominio: number | string; id_apartamento?: number | string; veiculo: any },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.criarVeiculoMorador(Number(idUser), Number(body.id_condominio), body.veiculo, unidadeDoApp(body.id_apartamento));
  }

  @Post('update')
  update(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id_condominio: number | string; id_apartamento?: number | string; veiculo: any },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.atualizarVeiculoMorador(Number(idUser), Number(body.id_condominio), body.veiculo, unidadeDoApp(body.id_apartamento));
  }

  @Post('remove')
  remove(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id: number; id_condominio: number | string; id_apartamento?: number | string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.removerVeiculoMorador(Number(idUser), Number(body.id_condominio), Number(body.id), unidadeDoApp(body.id_apartamento));
  }
}

// ==========================================
// VAGAS (app do morador) — liberar vaga p/ visitante/inquilino
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('vagas')
export class VagasMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Get('get-all')
  getAll(
    @ReqUser() payload: JwtPayload,
    @Query('id_condominio') idCondominio?: string,
    @Query('id_apartamento') idApartamento?: string,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listVagasByUser(Number(idUser), Number(idCondominio), unidadeDoApp(idApartamento));
  }

  @Get('beneficiarios')
  beneficiarios(
    @ReqUser() payload: JwtPayload,
    @Query('id_condominio') idCondominio?: string,
    @Query('id_apartamento') idApartamento?: string,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.listBeneficiariosVaga(Number(idUser), Number(idCondominio), unidadeDoApp(idApartamento));
  }

  @Post('liberar')
  liberar(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id_condominio: number | string } & Record<string, any>,
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.liberarVaga(Number(idUser), Number(body.id_condominio), body, unidadeDoApp(body.id_apartamento));
  }

  @Post('revogar')
  revogar(
    @ReqUser() payload: JwtPayload,
    @Body() body: { id: number; id_condominio: number | string; id_apartamento?: number | string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.revogarVaga(Number(idUser), Number(body.id_condominio), Number(body.id), unidadeDoApp(body.id_apartamento));
  }
}

// ==========================================
// USUÁRIO / CONTA
// ==========================================
@UseGuards(UsuarioAppGuard)
@Controller('users')
export class UsersMobileController {
  constructor(private readonly service: MobileAuthService) {}

  @Post('delete-account')
  @HttpCode(200)
  deleteAccount(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.deleteAccount(Number(idUser));
  }

  // Registro do aparelho para push. O app chama na abertura e após o login.
  // Grava em Users_Devices (um usuário pode ter vários aparelhos) e mantém
  // Users.fcm_token com o mais recente, que é o lido por
  // visitantes/ocorrências/áreas/financeiro para disparar notificação.
  //
  // `plataforma` é opcional: versões antigas do app não enviam.
  @Post('update-fcm-token')
  @HttpCode(200)
  updateFcmToken(
    @ReqUser() payload: JwtPayload,
    @Body()
    body: {
      fcm_token?: string;
      plataforma?: string;
      card_token_inicio?: string;
      card_android?: boolean;
      card_tema?: string;
      card_versao?: number;
      // Interfone: token PushKit do iPhone (hex 16–200) e versão do interfone no app (0–99).
      voip_token?: string;
      interfone_versao?: number;
      // Alarme de plantão: versão do alarme no app (0 = sem), permissões prontas e alerta crítico (0/1).
      alarme_versao?: number;
      alarme_pronto?: number | boolean;
      alarme_critico?: number | boolean;
    },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.updateFcmToken(
      Number(idUser),
      body?.fcm_token ?? '',
      body?.plataforma,
      body?.card_token_inicio,
      body?.card_android === true,
      body?.card_tema,
      body?.card_versao,
      body?.voip_token,
      body?.interfone_versao,
      { versao: body?.alarme_versao, pronto: body?.alarme_pronto, critico: body?.alarme_critico },
    );
  }

  @Post('remove-fcm-token')
  @HttpCode(200)
  removeFcmToken(
    @ReqUser() payload: JwtPayload,
    @Body() body: { fcm_token?: string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.removeFcmToken(
      Number(idUser),
      body?.fcm_token,
    );
  }

  @Post('logout')
  @HttpCode(200)
  logout(
    @ReqUser() payload: JwtPayload,
    @Body() body: { fcm_token?: string },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.removeFcmToken(
      Number(idUser),
      body?.fcm_token,
    );
  }

  // Diagnóstico de push: envia para os aparelhos do próprio usuário logado e
  // devolve a resposta do FCM, inclusive o erro. Existe porque "não chega
  // notificação" tem várias causas mudas (credencial, token morto, APNs sem
  // chave, app errado no Firebase) e nenhuma delas aparece de fora.
  //
  // Só afeta quem chama: não há como pedir push para outro usuário.
  @Post('push-teste')
  @HttpCode(200)
  pushTeste(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.diagnosticarPush(Number(idUser));
  }

  // Preferências de notificação (tela NotificationSettingsPage do app).
  @Get('settings')
  getSettings(@ReqUser() payload: JwtPayload) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.getNotificationSettings(Number(idUser));
  }

  @Post('settings')
  @HttpCode(200)
  updateSettings(
    @ReqUser() payload: JwtPayload,
    @Body()
    body: {
      notif_encomendas?: boolean;
      notif_comunicados?: boolean;
      notif_ocorrencias?: boolean;
      notif_visitantes?: boolean;
    },
  ) {
    const idUser = payload.user?.id ?? payload.sub;
    return this.service.updateNotificationSettings(Number(idUser), body ?? {});
  }
}
