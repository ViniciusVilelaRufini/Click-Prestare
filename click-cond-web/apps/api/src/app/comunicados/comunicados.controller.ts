import {
  Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put,
} from '@nestjs/common';
import { ComunicadosService, CreateComunicadoDto } from './comunicados.service';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';

@Controller('condominios/:idCondominio/comunicados')
export class ComunicadosController {
  constructor(private readonly service: ComunicadosService) {}

  @Get()
  list(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    return this.service.findAll(idCondominio, user);
  }

  // Antes de ':id' — senão 'acesso' cairia no ParseIntPipe do get.
  @Get('acesso')
  acesso(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    return this.service.acesso(idCondominio, user);
  }

  // Antes de ':id', pelo mesmo motivo de 'acesso'.
  @Get('destinos')
  destinos(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() user: JwtPayload) {
    return this.service.destinosDisponiveis(idCondominio, user);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.service.findOne(id, user);
  }

  @Get(':id/leituras')
  painelLeituras(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.leituras(idCondominio, id, user);
  }

  // O service registra na auditoria só o lembrete que saiu.
  @SkipAudit()
  @Post(':id/lembrete')
  @HttpCode(200)
  lembrete(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.lembrar(idCondominio, id, user);
  }

  // "Li e estou ciente" do morador. A própria linha de leitura é o registro.
  @SkipAudit()
  @Post(':id/ciencia')
  @HttpCode(200)
  ciencia(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.service.registrarCiencia(id, user);
  }

  @SkipAudit()
  @Post()
  create(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: Omit<CreateComunicadoDto, 'id_condominio'>,
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.create({ ...body, id_condominio: idCondominio }, user);
  }

  @SkipAudit()
  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Partial<CreateComunicadoDto>,
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.update(id, body, user);
  }

  @SkipAudit()
  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    await this.service.remove(id, user);
    return { ok: true };
  }
}
