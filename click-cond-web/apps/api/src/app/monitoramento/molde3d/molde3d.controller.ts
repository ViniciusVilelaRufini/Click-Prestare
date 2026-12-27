import { Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { ReqUser } from '../../auth/req-user.decorator';
import { assertTenantStrict, isSindicoEstrito } from '../../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../../auth/usuario-do-token.util';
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

  @Get(':versao/:qual')
  async arquivo(@Param('idCondominio', ParseIntPipe) id: number, @Param('versao') versao: string, @Param('qual') qual: string, @ReqUser() user: JwtPayload, @Res() res: Response): Promise<void> {
    this.conferir(id, user);
    if (!Object.hasOwn(ARQUIVOS, qual)) throw new NotFoundException('Molde não encontrado.');
    const corpo = await this.moldes.arquivo(id, versao, qual as ArquivoDoMolde);
    res.setHeader('Content-Type', ARQUIVOS[qual as ArquivoDoMolde].tipo);
    // Não fica no disco do computador da portaria, que várias pessoas usam.
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(corpo);
  }
}
