import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { ReqUser } from '../../auth/req-user.decorator';
import { assertSindicoEstrito, assertTenantStrict, isSindicoEstrito } from '../../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../../auth/usuario-do-token.util';
import { SkipAudit } from '../../common/interceptors/skip-audit.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { AvisosService } from './avisos.service';
import type { Leitura } from './avisos.service';
import { CamerasService } from './cameras.service';
import { jpegDaDataUrl } from './jpeg';

const MAX_FOTO = 500 * 1024;

/** Câmeras e avisos no console. @SkipAudit: o corpo pode ter senha de câmera ou foto; o serviço audita o que importa. */
@SkipAudit()
@Controller('condominios/:idCondominio/monitoramento')
export class AvisosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cameras: CamerasService,
    private readonly avisos: AvisosService,
  ) {}

  private conferir(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'monitoramento');
    if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
      throw new ForbiddenException('Acesso negado: o monitoramento é só para a portaria e o síndico.');
    }
  }

  private conferirSindico(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'monitoramento');
    assertSindicoEstrito(user, 'configurar câmera');
  }

  @Get('cameras')
  async listarCameras(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    const sindico = isSindicoEstrito(user);
    const where = { id_condominio: id };
    const [cameras, areas, faciais] = await Promise.all([
      this.cameras.listar(id, sindico),
      sindico ? this.prisma.areas_Sociais.findMany({ where, select: { id: true, nome: true }, orderBy: { nome: 'asc' } }) : [],
      sindico ? this.prisma.facial_Devices.findMany({ where: { ...where, ativo: 1, tipo: 'facial' }, select: { id: true, nome: true }, orderBy: { nome: 'asc' } }) : [],
    ]);
    return { pode_editar: sindico, cameras, areas, faciais };
  }

  @Post('cameras')
  criar(@Param('idCondominio', ParseIntPipe) id: number, @Body() body: unknown, @ReqUser() user: JwtPayload) {
    this.conferirSindico(id, user);
    return this.cameras.criar(id, body, user);
  }

  @Patch('cameras/:idCamera')
  editar(@Param('idCondominio', ParseIntPipe) id: number, @Param('idCamera', ParseIntPipe) cam: number, @Body() body: unknown, @ReqUser() user: JwtPayload) {
    this.conferirSindico(id, user);
    return this.cameras.editar(id, cam, body, user);
  }

  @Delete('cameras/:idCamera')
  remover(@Param('idCondominio', ParseIntPipe) id: number, @Param('idCamera', ParseIntPipe) cam: number, @ReqUser() user: JwtPayload) {
    this.conferirSindico(id, user);
    return this.cameras.remover(id, cam, user);
  }

  @Post('cameras/:idCamera/leitura')
  @HttpCode(200)
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  leitura(@Param('idCondominio', ParseIntPipe) id: number, @Param('idCamera', ParseIntPipe) cam: number, @Body() body: Leitura, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    // Contagem de passagem só vem da câmera IP, pelo agente.
    return this.avisos.leitura(id, cam, { pessoa: body?.pessoa === true, ha_ms: body?.ha_ms, sem_imagem_ms: body?.sem_imagem_ms });
  }

  @Get('avisos')
  listarAvisos(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload, @Query('abertos') abertos?: string) {
    this.conferir(id, user);
    return this.avisos.listar(id, abertos === '1');
  }

  @Post('avisos/:idAviso/foto')
  @HttpCode(200)
  foto(@Param('idCondominio', ParseIntPipe) id: number, @Param('idAviso', ParseIntPipe) aviso: number, @Body() body: { foto?: unknown }, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    const jpeg = jpegDaDataUrl(body?.foto, MAX_FOTO);
    if (!jpeg) throw new BadRequestException('Envie a foto em JPEG de até 500 KB.');
    return this.avisos.foto(id, aviso, jpeg);
  }

  @Post('avisos/:idAviso/resolver')
  @HttpCode(200)
  resolver(
    @Param('idCondominio', ParseIntPipe) id: number,
    @Param('idAviso', ParseIntPipe) aviso: number,
    @Body() body: { acao?: unknown; tipo?: unknown; descricao?: unknown },
    @ReqUser() user: JwtPayload,
  ) {
    this.conferir(id, user);
    if (body?.acao !== 'ok' && body?.acao !== 'ocorrencia') throw new BadRequestException('Ação inválida.');
    return this.avisos.resolver(id, aviso, body, user);
  }
}
