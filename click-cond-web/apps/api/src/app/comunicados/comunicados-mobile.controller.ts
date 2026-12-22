import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { UsuarioAppGuard } from '../auth/usuario-app.guard';
import { ComunicadosService, exigirIdValido } from './comunicados.service';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { formatarDataHoraBrasilia } from '../common/hora-brasilia.util';

// Horário de Brasília: o servidor roda em UTC e o app mostra a string como está.
function formatCreatedAt(date: Date | string | null | undefined): string {
  if (!date) return '';
  return formatarDataHoraBrasilia(new Date(date));
}

const CAMPOS_APP = [
  'alvo', 'exige_ciencia', 'anexos', 'destinos_resumo', // recorte e ciência
  'lido', 'ciente', // morador
  'leitura', // staff
] as const;

/**
 * Allowlist do que o app recebe: os quatro campos de sempre (mesmo formato de
 * data) + recorte/ciência/leitura. Colunas internas (user, id_condominio,
 * lembrete_em, updated_at) não saem, nem as que vierem a existir.
 */
function paraApp(c: any, detalhe = false) {
  const out: Record<string, unknown> = {
    id: c.id,
    titulo: c.titulo,
    descricao: c.descricao ?? '',
    created_at: formatCreatedAt(c.created_at),
  };
  for (const k of CAMPOS_APP) if (c[k] !== undefined) out[k] = c[k];
  if (detalhe) for (const k of ['blocos', 'unidades']) if (c[k] !== undefined) out[k] = c[k];
  return out;
}

/** id vindo da query/corpo: inteiro positivo ou 400. */
function idDe(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  exigirIdValido(n);
  return n;
}

/** Campos novos do corpo; só vão adiante os que o app mandou (app antigo não manda nenhum). `docs` é o nome do app para anexos. */
function camposNovos(data: any) {
  const out: Record<string, unknown> = {};
  for (const k of ['alvo', 'blocos', 'unidades', 'exige_ciencia'])
    if (data[k] !== undefined) out[k] = data[k];
  if (data.docs !== undefined) out['anexos'] = data.docs;
  else if (data.anexos !== undefined) out['anexos'] = data.anexos;
  return out;
}

// Rotas do app: o `sub` só é Users.id em token de usuário do app. O do
// porteiro (Funcionarios_Portaria.id) e o do CRM agiam como o usuário de
// mesmo número. Rotas @Public continuam abertas.
@UseGuards(UsuarioAppGuard)
@Controller('comunicados')
export class ComunicadosMobileController {
  constructor(private readonly service: ComunicadosService) {}

  @Get('get-all')
  async getAll(@Query('id_condominio') idCondominio: string, @ReqUser() payload: JwtPayload) {
    const list = await this.service.findAll(Number(idCondominio), payload);
    // Os quatro campos de sempre (mesmo formato de data) + os campos do recorte, ciência e leitura.
    return list.map(c => paraApp(c));
  }

  @Get('get')
  async getOne(@Query('id') id: string, @ReqUser() payload: JwtPayload) {
    const c = await this.service.findOne(idDe(id), payload);
    return paraApp(c, true);
  }

  @SkipAudit()
  @Post('insert')
  @HttpCode(200)
  create(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const idCondominio = Number(body.id_condominio);
    const data = body.comunicado || {};
    return this.service.create({
      id_condominio: idCondominio,
      titulo: data.titulo,
      descricao: data.descricao,
      ...camposNovos(data),
    }, payload);
  }

  @SkipAudit()
  @Post('update')
  @HttpCode(200)
  update(@Body() body: any, @ReqUser() payload: JwtPayload) {
    const data = body.comunicado || {};
    const id = Number(data.id);
    return this.service.update(id, {
      titulo: data.titulo,
      descricao: data.descricao,
      ...camposNovos(data),
    }, payload);
  }

  // "Li e estou ciente" do morador (o app não manda id_condominio: o service
  // resolve o condomínio pelo registro, como em `get`).
  @SkipAudit()
  @Post('ciencia')
  @HttpCode(200)
  async ciencia(@Body() body: { id: string | number }, @ReqUser() payload: JwtPayload) {
    return this.service.registrarCiencia(idDe(body?.id), payload);
  }

  @Get('leituras')
  async leituras(@Query('id') id: string, @ReqUser() payload: JwtPayload) {
    const idComunicado = idDe(id);
    const idCondominio = await this.service.idCondominioDoComunicado(idComunicado, payload);
    return this.service.leituras(idCondominio, idComunicado, payload);
  }

  @SkipAudit()
  @Post('lembrete')
  @HttpCode(200)
  async lembrete(@Body() body: { id: string | number }, @ReqUser() payload: JwtPayload) {
    const idComunicado = idDe(body?.id);
    const idCondominio = await this.service.idCondominioDoComunicado(idComunicado, payload);
    return this.service.lembrar(idCondominio, idComunicado, payload);
  }

  @Get('destinos')
  destinos(@Query('id_condominio') idCondominio: string, @ReqUser() payload: JwtPayload) {
    return this.service.destinosDisponiveis(Number(idCondominio), payload);
  }

  @Post('remove')
  @HttpCode(200)
  async remove(@Body() body: { id: string | number }, @ReqUser() payload: JwtPayload) {
    await this.service.remove(Number(body.id), payload);
    return { ok: true };
  }
}
