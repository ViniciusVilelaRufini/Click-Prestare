import {
  Body, BadRequestException, Controller, Delete, ForbiddenException, Get, Param, ParseIntPipe, Post, Put, Query,
} from '@nestjs/common';
import { CreateMoradorDto, MoradoresService } from './moradores.service';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { TenantAccessService, ehFuncionarioDoApp } from '../auth/tenant-access.service';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { assertOperador, assertSindicoEstrito, assertStaff, isSindicoEstrito } from '../auth/tenant.util';
import { autorDoToken } from '../auth/usuario-do-token.util';
import { mascararDocumento } from '../common/auditoria-redacao.util';

/**
 * Resposta da ficha (GET :id, POST, PUT) com o CPF mascarado, como a lista: a ficha
 * em laço pelos ids da lista entregava o prédio inteiro sem auditoria. O valor cheio
 * vem só por GET :id/documento. O service segue cheio (o envio de credenciais grava
 * Users.cpf a partir dele).
 */
function fichaMascarada<T>(m: T): T {
  if (!m || typeof m !== 'object') return m;
  const doc = (m as any).documento;
  return { ...m, documento: doc ? mascararDocumento(String(doc)) : doc };
}

/**
 * Superfície do CONSOLE (portaria-web). Enxerga o cadastro de moradores do
 * condomínio inteiro — nome, CPF, telefone, e-mail, unidade — e permite
 * criar, editar, apagar e vincular pessoas a apartamentos.
 *
 * O TenantGuard protege pelo :idCondominio da rota, mas morador também
 * pertence ao condomínio: sozinho ele não separa quem administra de quem
 * mora. O app usa a superfície própria (/moradores/*) e, daqui, só o
 * send-credentials.
 */
@Controller('condominios/:idCondominio/moradores')
export class MoradoresController {
  constructor(
    private readonly service: MoradoresService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Get()
  list(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('search') search?: string,
    @Query('id_apto') idApto?: string,
  ) {
    assertOperador(user, 'listar os moradores do condomínio');
    return this.service.findAll(idCondominio, search, idApto ? Number(idApto) : undefined);
  }

  @Get('export-excel')
  async exportExcel(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('mascarar') mascarar?: string,
    @Query('finalidade') finalidade?: string,
  ) {
    // Planilha com o cadastro inteiro do prédio: protegido e auditado conforme LGPD (Art. 46)
    await this.assertGestorDeMoradores(idCondominio, user, 'exportar a lista de moradores');
    // Finalidade é obrigatória para todos (LGPD Art. 6º, I): sem ela não há o que registrar.
    const finalidadeInformada = typeof finalidade === 'string' ? finalidade.trim() : '';
    if (!finalidadeInformada) {
      throw new BadRequestException('Informe a finalidade da exportação.');
    }
    // Só o síndico estrito exporta o CPF inteiro; para os demais a máscara é forçada (a exportação sai, protegida).
    const deveMascarar = isSindicoEstrito(user) ? mascarar !== 'false' : true;
    return this.service.exportExcel(idCondominio, {
      mascarar: deveMascarar,
      finalidade: finalidadeInformada,
      ...autorDoToken(user),
      usuarioNome: user.nome || 'Operador',
      usuarioEmail: (user as any)?.email,
    });
  }

  // Síndicos do condomínio (para o admin/porteiro escolher quem vincular como morador).
  // Declarado antes de @Get(':id') para não ser capturado como id.
  @Get('sindicos')
  listSindicos(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
  ) {
    assertOperador(user, 'listar os síndicos do condomínio');
    return this.service.listSindicosCondominio(idCondominio);
  }

  @Post('import-bulk')
  async importBulk(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { linhas: any[] },
    @ReqUser() user: JwtPayload,
  ) {
    // Dono 12/12: importar é do síndico ou do funcionário com a flag `apartamentos`, não do porteiro de turno.
    await this.assertGestorDeMoradores(idCondominio, user, 'importar moradores em massa');
    // A unidade da planilha que não existe só é criada por quem gerencia unidades — a mesma regra de
    // POST apartamentos: síndico, ou funcionário (inclusive no console por QR) com a permissão
    // "apartamentos". O porteiro importa só nas unidades que já existem.
    return this.podeCriarUnidade(idCondominio, user).then((podeCriarUnidade) =>
      this.service.importBulk(idCondominio, body.linhas, { podeCriarUnidade, operador: user }),
    );
  }

  /**
   * Dono 12/12: remover, importar e exportar moradores é do síndico ou do funcionário com a permissão
   * "Apartamentos" (que o síndico liga na ficha). O porteiro de turno (login da portaria, sem
   * typeAccess) cadastra e edita, mas não apaga nem leva o cadastro do prédio.
   */
  private async assertGestorDeMoradores(idCondominio: number, user: JwtPayload, contexto: string): Promise<void> {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, contexto);
    if (isSindicoEstrito(user) || ehFuncionarioDoApp(user)) return;
    throw new ForbiddenException(`Acesso negado: ${contexto} é do síndico ou de funcionário com a permissão "Apartamentos".`);
  }

  private async podeCriarUnidade(idCondominio: number, user: JwtPayload): Promise<boolean> {
    try {
      assertStaff(user, 'cadastrar apartamento');
      await this.tenant.assertPermissaoFuncionario(idCondominio, 'apartamentos', user);
      return true;
    } catch (e) {
      if (e instanceof ForbiddenException) return false;
      throw e;
    }
  }

  @Get(':id')
  async get(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    assertOperador(user, 'abrir a ficha de um morador');
    const morador = await this.service.findOne(id);
    await this.tenant.assertEntidade((morador as any)?.id_condominio, user, `morador #${id}`);
    return fichaMascarada(morador);
  }

  /**
   * Atividade completa do morador para o painel de detalhes: visitas
   * que convidou, encomendas do apto, ocorrências que abriu, histórico
   * de acessos faciais. Tudo num único request paralelo.
   */
  /**
   * CPF cheio de um morador (o olho da lista). A lista sai mascarada; esta rota
   * devolve o valor e registra DOCUMENTO_REVELADO. O TenantGuard confere o
   * :idCondominio e o service recusa (404) morador de outro condomínio.
   */
  @Get(':id/documento')
  async revelarDocumento(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'ver o documento de um morador');
    return this.service.revelarDocumento(idCondominio, id, user);
  }

  @Get(':id/atividade')
  async atividade(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    // Dossiê do morador: visitas que convidou, encomendas, ocorrências e o
    // histórico de acessos faciais dele. Nada disso é dado de vizinho.
    assertOperador(user, 'ver a atividade de um morador');
    // findOne só pra validar tenant; atividade tem queries paralelas próprias.
    const morador = await this.service.findOne(id);
    await this.tenant.assertEntidade((morador as any)?.id_condominio, user, `morador #${id}`);
    // Funcionário do app sem a flag `ocorrencias`: só as públicas + as que ele abriu (como nos outros leitores).
    const recorte = await this.tenant.recorteOcorrenciasPrivadas((morador as any)?.id_condominio, user);
    return this.service.atividade(id, recorte);
  }

  @SkipAudit()
  @Post()
  async create(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: Omit<CreateMoradorDto, 'id_condominio'>,
    @ReqUser() user: JwtPayload,
  ) {
    // F4-1: sem a flag `apartamentos` o funcionário do app criava conta de morador de qualquer unidade (com a senha
    // no e-mail dele). As rotas do app já cobravam a flag; esta, não.
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'cadastrar morador');
    return this.service.create({ ...body, id_condominio: idCondominio }, user).then(fichaMascarada);
  }

  // Vincula um usuário existente (síndico) a um apartamento como morador.
  @SkipAudit()
  @Post('link-user')
  linkUser(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { id_user: number; id_apartamento: number; tipo?: string },
    @ReqUser() user: JwtPayload,
  ) {
    // Esta rota não recebia sequer o usuário autenticado. Ela cria a linha em
    // Apartamentos_Users — a tabela pela qual TODO o isolamento do sistema
    // resolve "de quem é este apartamento". Sem checagem de papel, um morador
    // vinculava a si mesmo a qualquer unidade do prédio e passava a enxergar
    // os visitantes, o financeiro e o histórico do vizinho. Era a chave-mestra
    // que anulava as demais regras.
    assertSindicoEstrito(user, 'vincular usuário a apartamento');
    return this.service.linkExistingUser(idCondominio, body, user);
  }

  @SkipAudit()
  @Put(':id')
  async update(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Partial<CreateMoradorDto>,
    @ReqUser() user: JwtPayload,
  ) {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'editar morador');
    const morador = await this.service.findOne(id);
    await this.tenant.assertEntidade((morador as any)?.id_condominio, user, `morador #${id}`);
    return fichaMascarada(await this.service.update(id, body, user));
  }

  @SkipAudit()
  @Delete(':id')
  async remove(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    await this.assertGestorDeMoradores(idCondominio, user, 'remover morador');
    const morador = await this.service.findOne(id);
    await this.tenant.assertEntidade((morador as any)?.id_condominio, user, `morador #${id}`);
    // Faltava o `await` — terceira ocorrência do mesmo padrão (prestadores e
    // apartamentos foram as outras). Respondia { ok: true } antes de saber se
    // apagou, e a exceção virava unhandled rejection.
    return this.service.remove(id, user);
  }

  @SkipAudit()
  @Post(':id/send-credentials')
  async sendCredentials(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    // Dispara e-mail/SMS com credencial de acesso. É a única rota daqui que o
    // app chama (tela do síndico), e assertOperador cobre síndico.
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'enviar credenciais de acesso');
    const morador = await this.service.findOne(id);
    await this.tenant.assertEntidade((morador as any)?.id_condominio, user, `morador #${id}`);
    return this.service.sendCredentials(id, user);
  }
}
