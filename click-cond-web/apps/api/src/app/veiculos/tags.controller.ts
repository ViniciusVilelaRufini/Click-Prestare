import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { TagsService } from './tags.service';
import type { TagDto } from './tags.service';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertOperador, assertSindicoEstrito, isSindicoEstrito } from '../auth/tenant.util';
import { TenantAccessService } from '../auth/tenant-access.service';

/**
 * Tags são credenciais físicas (RFID) do condomínio. O módulo não tinha
 * autorização nenhuma — nem no controller nem no service — só o TenantGuard
 * da rota, e morador pertence ao condomínio.
 *
 * Um morador conseguia listar TODOS os códigos de tag do prédio (com o
 * código, clona-se o cartão) e criar tags. Pior: o ramo `update` do upsert
 * faz `ativo: 1`, então repostar o código de uma tag revogada — um cartão
 * perdido ou roubado — a REATIVAVA.
 *
 * Só a portaria usa estas rotas; o app não as chama.
 *
 * G1 (11/12): as mutações exigem, do funcionário do app (inclusive no console pelo QR), a flag `apartamentos` da
 * ficha — antes qualquer funcionário cadastrava o controle dele e o ligava a um veículo (garagem).
 */
@Controller('condominios/:idCondominio/tags')
export class TagsController {
  constructor(
    private readonly service: TagsService,
    private readonly tenant: TenantAccessService,
  ) {}

  @Get()
  list(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() user: JwtPayload,
    @Query('livres') livres?: string,
    @Query('inativas') inativas?: string,
  ) {
    assertOperador(user, 'listar as tags de acesso');
    return this.service.findAll(idCondominio, livres === 'true', inativas === 'true');
  }

  @SkipAudit()
  @Post()
  async create(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: TagDto,
    @ReqUser() user: JwtPayload,
  ) {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'cadastrar ou reativar tag de acesso');
    return this.service.upsert(idCondominio, body);
  }

  /** Bloqueia (`ativo: false`) ou reativa (`ativo: true`) a tag. */
  @Patch(':id')
  async update(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { ativo: boolean | number },
    @ReqUser() user: JwtPayload,
  ) {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'bloquear ou reativar tag de acesso');
    // varredura 30/11: bloquear (tag perdida) é urgência da portaria; destravar uma tag
    // bloqueada devolve a abertura do portão e é decisão do síndico.
    const reativar = body?.ativo === true || body?.ativo === 1;
    if (reativar) assertSindicoEstrito(user, 'reativar tag de acesso');
    return this.service.definirAtivo(idCondominio, id, body?.ativo);
  }

  /** Exclui a tag e a desvincula do veículo. */
  @Delete(':id')
  async remove(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    await this.tenant.assertOperadorCom(idCondominio, 'apartamentos', user, 'excluir tag de acesso');
    // G2 (11/12): apagar a tag BLOQUEADA apagava também o bloqueio — o POST seguinte recriava o código ativo, e o
    // porteiro contornava "só o síndico reativa". Com a linha bloqueada mantida, o POST continua recusando o código.
    if (!isSindicoEstrito(user) && (await this.service.estaBloqueada(idCondominio, id))) {
      assertSindicoEstrito(user, 'excluir tag bloqueada (excluir e recadastrar equivale a reativar)');
    }
    return this.service.remove(idCondominio, id);
  }
}
