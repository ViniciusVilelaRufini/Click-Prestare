import {
  Controller,
  ConflictException,
  ForbiddenException,
  Get,
  GoneException,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { UsuarioAppGuard, idUsuarioApp } from '../auth/usuario-app.guard';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { ALARMES_DO_PLANTAO, ehNegado } from './alarme-plantao.tipos';
import type { AlarmesDoPlantao, Negado } from './alarme-plantao.tipos';

const MENSAGENS: Record<Negado['motivo'], string> = {
  nao_existe: 'Alarme não encontrado.',
  proibido: 'Este alarme não é seu.',
  nao_responsavel: 'Só responsáveis de plantão podem testar o alarme.',
  ja_ciente: 'Outra pessoa já está cuidando.',
  nao_e_a_vez: 'O alarme já passou para outra pessoa.',
  encerrado: 'Alarme encerrado.',
  teto: 'Limite de testes atingido. Tente de novo mais tarde.',
};

/** Negado do núcleo → HTTP (plano, frente B). O corpo leva `motivo` (e `ciente_nome` no 409 do Ciente). */
export function erroDoNegado(n: Negado): HttpException {
  const corpo = (status: number) => ({
    statusCode: status,
    motivo: n.motivo,
    message: MENSAGENS[n.motivo] ?? 'Não foi possível.',
    ...(n.motivo === 'ja_ciente' ? { ciente_nome: n.ciente_nome ?? null } : {}),
  });
  switch (n.motivo) {
    case 'nao_existe':
      return new NotFoundException(corpo(404));
    case 'proibido':
    case 'nao_responsavel':
      return new ForbiddenException(corpo(403));
    case 'ja_ciente':
    case 'nao_e_a_vez':
      return new ConflictException(corpo(409));
    case 'encerrado':
      return new GoneException(corpo(410));
    case 'teto':
      return new HttpException(corpo(429), HttpStatus.TOO_MANY_REQUESTS);
    default:
      return new ForbiddenException(corpo(403));
  }
}

function ouErro<T>(r: T | Negado): Exclude<T, Negado> {
  if (ehNegado(r)) throw erroDoNegado(r);
  return r as Exclude<T, Negado>;
}

/**
 * Alarme de plantão no app (spec 5.4). Só token de usuário do app; quem pode ver/confirmar cada alarme
 * (está nos toques ou é síndico atual) é conferido no núcleo.
 */
@UseGuards(UsuarioAppGuard)
@Controller('plantao')
export class PlantaoAppController {
  constructor(@Inject(ALARMES_DO_PLANTAO) private readonly alarmes: AlarmesDoPlantao) {}

  /**
   * Alarmes das últimas 24 h em que o usuário foi alcançado (banner da home).
   * Decisão: `abertos` é aceito mas não filtra — a rota só tem essa lista; o app manda `abertos=1`.
   */
  @Get('alarmes')
  async abertos(@Query('abertos') _abertos: string | undefined, @ReqUser() user: JwtPayload) {
    return this.alarmes.abertosDoUsuario(idUsuarioApp(user));
  }

  @Get('alarmes/:id')
  async detalhe(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    const uid = idUsuarioApp(user);
    return ouErro(await this.alarmes.detalhe(id, uid));
  }

  /** O núcleo grava a auditoria PLANTAO_ALARME_CIENTE (sem o log automático duplicado). */
  @SkipAudit()
  @Post('alarmes/:id/ciente')
  @HttpCode(200)
  async ciente(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    const uid = idUsuarioApp(user);
    ouErro(await this.alarmes.ciente(id, uid));
    return { estado: 'ciente' as const };
  }

  @Post('alarmes/:id/nao-posso')
  @HttpCode(200)
  async naoPosso(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    const uid = idUsuarioApp(user);
    ouErro(await this.alarmes.naoPosso(id, uid));
    return { ok: true as const };
  }

  @Post('alarmes/teste')
  @HttpCode(200)
  async teste(@ReqUser() user: JwtPayload) {
    const uid = idUsuarioApp(user);
    return ouErro(await this.alarmes.teste(uid));
  }

  @Get('meu-plantao')
  async meuPlantao(@ReqUser() user: JwtPayload) {
    return this.alarmes.meuPlantao(idUsuarioApp(user));
  }
}
