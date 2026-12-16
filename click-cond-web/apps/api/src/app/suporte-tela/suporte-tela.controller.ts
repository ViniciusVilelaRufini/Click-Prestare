import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { QuemConsole, SuporteTelaService } from './suporte-tela.service';
import { idConversaValido, socketValido } from './suporte-tela.entrada';

/**
 * Sessão de tela vista pelo console (porteiro ou síndico): pedir que a Prestare veja a tela, encerrar pela
 * faixa e a chave do síndico. Sempre no próprio socket e na própria sessão.
 * @SkipAudit: a auditoria é feita pelo serviço, sem o corpo da requisição.
 */
@SkipAudit()
@Controller('condominios/:idCondominio/suporte/tela')
export class SuporteTelaController {
  constructor(private readonly servico: SuporteTelaService) {}

  private nomeDe(user: JwtPayload, padrao: string): string {
    const u: any = user;
    return String(u?.nome || u?.user?.nome || u?.user?.name || padrao).slice(0, 120);
  }

  /** Quem está no console: porteiro (Funcionarios_Portaria) ou síndico; qualquer outro token → 403. */
  private quem(idCondominio: number, user: JwtPayload): QuemConsole {
    assertTenantStrict(idCondominio, user, 'suporte');
    const idPorteiro = idFuncionarioPortariaDoToken(user);
    if (idPorteiro) return { tipo: 'funcionario_portaria', id: idPorteiro, nome: this.nomeDe(user, 'Portaria') };
    if (isSindicoEstrito(user)) {
      const id = idUsuarioDoToken(user);
      if (id) return { tipo: 'sindico', id, nome: this.nomeDe(user, 'Síndico') };
    }
    throw new ForbiddenException('Acesso negado: o suporte é só para a portaria e o síndico.');
  }

  private ehDele(s: { id_condominio: number; alvo_tipo: string; alvo_id: number | null }, idCondominio: number, quem: QuemConsole) {
    return s.id_condominio === idCondominio && s.alvo_tipo === quem.tipo && s.alvo_id === quem.id;
  }

  @Post('pedir')
  @HttpCode(200)
  async pedir(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { socketId?: string; idConversa?: number },
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.quem(idCondominio, user);
    return this.servico.pedirPeloConsole(idCondominio, quem, socketValido(body?.socketId), idConversaValido(body?.idConversa));
  }

  /** Encerrar da faixa: sempre vence. Só a sessão deste console (alvo = quem está logado). */
  @Post(':sid/encerrar')
  @HttpCode(200)
  async encerrar(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('sid', ParseIntPipe) sid: number,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.quem(idCondominio, user);
    const s = await this.servico.porId(sid);
    if (!s || !this.ehDele(s, idCondominio, quem)) throw new NotFoundException('sessão de tela não encontrada');
    return this.servico.encerrar(sid, 'porteiro', 'encerrada pela portaria', quem);
  }

  /** Sessão aberta deste socket (pedida ou ativa) e a chave do síndico. */
  @Get('atual')
  async atual(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Query('socketId') socketId: string | undefined,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.quem(idCondominio, user);
    const [s, acesso] = await Promise.all([
      socketId ? this.servico.atualDoConsole(idCondominio, socketValido(socketId)) : Promise.resolve(null),
      this.servico.acessoDireto(idCondominio),
    ]);
    return { sessao: s && this.ehDele(s, idCondominio, quem) ? s : null, acesso_direto: acesso === true };
  }

  /** Chave do síndico: "Permitir que a Prestare acesse a tela sem pedir". */
  @Patch('acesso-direto')
  async acessoDireto(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { ligado?: boolean },
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.quem(idCondominio, user);
    if (quem.tipo !== 'sindico') throw new ForbiddenException('Acesso negado: só o síndico muda esta opção.');
    if (typeof body?.ligado !== 'boolean') throw new BadRequestException('ligado deve ser true ou false');
    return this.servico.definirAcessoDireto(idCondominio, body.ligado, quem);
  }
}
