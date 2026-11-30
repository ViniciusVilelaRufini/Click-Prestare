import {
  Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import {
  CreateOcorrenciaDto,
  OcorrenciaStatus,
  OcorrenciasService,
} from './ocorrencias.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { assertOperador } from '../auth/tenant.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';

@Controller('condominios/:idCondominio/ocorrencias')
export class OcorrenciasController {
  constructor(private readonly service: OcorrenciasService) {}

  @Get('categorias')
  categorias() {
    return this.service.listCategorias();
  }

  @Post('categorias')
  createCategoria(
    @Body() body: { nome: string; prioridade?: number; sla_horas?: number | null },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.createCategoria(body, payload);
  }

  @Patch('categorias/:catId')
  updateCategoria(
    @Param('catId', ParseIntPipe) catId: number,
    @Body() body: { nome?: string; prioridade?: number; sla_horas?: number | null },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.updateCategoria(catId, body, payload);
  }

  @Delete('categorias/:catId')
  async removeCategoria(@Param('catId', ParseIntPipe) catId: number, @ReqUser() payload: JwtPayload) {
    // await: sem ele a rejeição (403/404) vira unhandledRejection e derruba o processo Node.
    await this.service.removeCategoria(catId, payload);
    return { ok: true };
  }

  @Get('funcionarios')
  funcionarios(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() payload: JwtPayload) {
    // Lista a equipe para atribuir responsável — ação do síndico/portaria.
    assertOperador(payload, 'listar os funcionários do condomínio');
    return this.service.listFuncionariosAtribuiveis(idCondominio);
  }

  // Antes de ':id' — senão 'acesso' cairia no ParseIntPipe do get.
  @Get('acesso')
  acesso(@Param('idCondominio', ParseIntPipe) idCondominio: number, @ReqUser() payload: JwtPayload) {
    return this.service.acesso(idCondominio, payload);
  }

  @Get()
  list(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
    @Query('status') status?: string,
  ) {
    return this.service.findAll(idCondominio, status, payload);
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number, @ReqUser() payload: JwtPayload) {
    return this.service.findOne(id, payload);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  async create(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @ReqUser() payload: JwtPayload,
    @Body() body: Omit<CreateOcorrenciaDto, 'id_condominio'>,
  ) {
    await this.service.exigirCategoria(body?.tipo);
    // Users.id real: `sub` do porteiro é Funcionarios_Portaria.id — ele entra
    // como origem 'portaria'. A autoria vem só do token, nunca do corpo.
    const idUser = idUsuarioDoToken(payload);
    const idFuncPortaria = idFuncionarioPortariaDoToken(payload);
    return this.service.create(
      {
        ...body,
        id_condominio: idCondominio,
        user: idUser ? Number(idUser) : undefined,
      },
      idFuncPortaria ? { origem: 'portaria', id_funcionario_portaria: idFuncPortaria } : undefined,
    );
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    // status_esperado / updated_at_esperado: o que a tela mostrava (opcionais;
    // sem eles vale só a regra de origem — cliente antigo e app).
    @Body() body: { status: OcorrenciaStatus; status_esperado?: string; updated_at_esperado?: string },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.updateStatus(id, body.status, payload, {
      status: body?.status_esperado,
      updated_at: body?.updated_at_esperado,
    });
  }

  @Patch(':id/publica')
  updatePublica(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { publica: boolean },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.updatePublica(id, body.publica, payload);
  }

  // O service grava a linha RESPOSTA (com o condomínio e o autor): sem o log genérico em duplicata.
  @SkipAudit()
  @Patch(':id/resposta')
  updateResposta(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { resposta: string },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.updateResposta(id, body.resposta, payload);
  }

  @Patch(':id/responsavel')
  atribuir(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { id_responsavel: number | null },
    @ReqUser() payload: JwtPayload,
  ) {
    return this.service.atribuir(id, body.id_responsavel ?? null, payload);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @ReqUser() payload: JwtPayload) {
    // await: sem ele a rejeição (403/404) vira unhandledRejection e derruba o processo Node.
    await this.service.remove(id, payload);
    return { ok: true };
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/mensagens')
  listMessages(@Param('id', ParseIntPipe) id: number, @ReqUser() payload: JwtPayload) {
    return this.service.listMessages(id, payload);
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/mensagens')
  createMessage(
    @Param('id', ParseIntPipe) id: number,
    @ReqUser() payload: JwtPayload,
    @Body() body: { mensagem: string },
  ) {
    return this.service.createMessage(id, idUsuarioDoToken(payload), body.mensagem, payload);
  }
}
