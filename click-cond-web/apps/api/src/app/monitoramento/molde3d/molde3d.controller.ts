import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { ReqUser } from '../../auth/req-user.decorator';
import { assertSindicoEstrito, assertTenantStrict, isSindicoEstrito } from '../../auth/tenant.util';
import { autorDoToken, idFuncionarioPortariaDoToken } from '../../auth/usuario-do-token.util';
import { SkipAudit } from '../../common/interceptors/skip-audit.decorator';
import { ARQUIVOS, ArquivoDoMolde, Molde3dService } from './molde3d.service';

/** O 3D do condomínio, só para a portaria e o síndico dele, com o módulo contratado. */
@Controller('condominios/:idCondominio/monitoramento/3d')
export class Molde3dController {
  constructor(private readonly moldes: Molde3dService) {}

  private conferir(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'monitoramento');
    if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
      throw new ForbiddenException('Acesso negado: o monitoramento é só para a portaria e o síndico.');
    }
  }

  @Get()
  async abrir(@Param('idCondominio', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    this.conferir(id, user);
    return this.moldes.abrir(id);
  }

  @SkipAudit()
  @Put('desenho')
  async salvarDesenho(@Param('idCondominio', ParseIntPipe) id: number, @Body() corpo: unknown, @ReqUser() user: JwtPayload) {
    this.conferirSindico(id, user);
    return this.moldes.salvarDesenho(id, corpo, { nome: user?.nome ?? 'Síndico', ...autorDoToken(user) });
  }

  @SkipAudit()
  @Post('planta')
  async salvarPlanta(@Param('idCondominio', ParseIntPipe) id: number, @Body('imagem') imagem: unknown, @ReqUser() user: JwtPayload) {
    this.conferirSindico(id, user);
    return this.moldes.salvarPlanta(id, imagem);
  }

  @Get('planta/:id')
  async planta(@Param('idCondominio', ParseIntPipe) id: number, @Param('id') planta: string, @ReqUser() user: JwtPayload, @Res() res: Response): Promise<void> {
    this.conferir(id, user);
    this.enviar(res, 'image/jpeg', await this.moldes.planta(id, planta));
  }

  @Get(':versao/:qual')
  async arquivo(@Param('idCondominio', ParseIntPipe) id: number, @Param('versao') versao: string, @Param('qual') qual: string, @ReqUser() user: JwtPayload, @Res() res: Response): Promise<void> {
    this.conferir(id, user);
    if (!Object.hasOwn(ARQUIVOS, qual)) throw new NotFoundException('Molde não encontrado.');
    const corpo = await this.moldes.arquivo(id, versao, qual as ArquivoDoMolde);
    this.enviar(res, ARQUIVOS[qual as ArquivoDoMolde].tipo, corpo);
  }

  private conferirSindico(idCondominio: number, user: JwtPayload): void {
    assertTenantStrict(idCondominio, user, 'monitoramento');
    assertSindicoEstrito(user, 'montar o 3D');
  }

  private enviar(res: Response, tipo: string, corpo: Buffer): void {
    res.setHeader('Content-Type', tipo);
    // Não fica no disco do computador da portaria, que várias pessoas usam.
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(corpo);
  }
}
