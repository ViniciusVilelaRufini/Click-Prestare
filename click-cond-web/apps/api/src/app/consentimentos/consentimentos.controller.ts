import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { UsuarioAppGuard } from '../auth/usuario-app.guard';
import { ConsentimentosService } from './consentimentos.service';
import { ConsentimentosTerceirosService, TipoPessoaTerceiro } from './consentimentos-terceiros.service';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertOperador, assertSindicoEstrito } from '../auth/tenant.util';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';

// Rotas do app: o `sub` só é Users.id em token de usuário do app. O do
// porteiro (Funcionarios_Portaria.id) e o do CRM agiam como o usuário de
// mesmo número. Rotas @Public continuam abertas.
@UseGuards(UsuarioAppGuard)
@Controller('consentimentos')
export class ConsentimentosController {
  constructor(private readonly service: ConsentimentosService) {}

  /** O app consulta no login e no bootstrap. */
  @Get('pendentes')
  pendentes(@ReqUser() user: JwtPayload) {
    return this.service.pendentes(user);
  }

  @Post()
  @HttpCode(200)
  registrar(
    @Body() body: { privacidade?: boolean; biometria?: boolean },
    @ReqUser() user: JwtPayload,
  ) {
    return this.service.registrar(user, {
      privacidade: body?.privacidade === true,
      biometria: body?.biometria === true,
    });
  }

  /**
   * Tela "Reconhecimento facial" do app: o titular autoriza (`aceito: true`) ou revoga (`false`) só a
   * biometria, sem regravar a privacidade. Sem booleano explícito é 400: revogar apaga a foto, então
   * nunca acontece por corpo vazio ou malformado.
   */
  @Post('biometria')
  @HttpCode(200)
  responderBiometria(@Body() body: { aceito?: unknown } | null, @ReqUser() user: JwtPayload) {
    if (typeof body?.aceito !== 'boolean') {
      throw new BadRequestException('Informe aceito: true ou false.');
    }
    return this.service.responderBiometria(user, body.aceito);
  }

  /**
   * Titular revoga a própria biometria pelo aplicativo móvel.
   */
  @Post('revogar-biometria')
  @HttpCode(200)
  revogarBiometria(@ReqUser() user: JwtPayload) {
    return this.service.revogarBiometria(user);
  }
}

@Controller('condominios/:idCondominio/consentimentos')
export class ConsentimentosCondominioController {
  constructor(
    private readonly service: ConsentimentosService,
    private readonly terceirosService: ConsentimentosTerceirosService,
  ) {}

  /**
   * Registro de declaração de consentimento biométrico para terceiros (visitante ou prestador).
   */
  @Post('terceiros')
  @HttpCode(200)
  async registrarTerceiro(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body()
    body: {
      tipoPessoa: TipoPessoaTerceiro;
      idPessoa: number;
      doc?: string;
      biometria: boolean;
      maiorIdade: boolean;
      /** C11 (12/12): de qual tabela é o `idPessoa`, para ressincronizar o rosto na hora. */
      fonte?: 'prestador_servico' | 'pessoa';
    },
    @ReqUser() user: JwtPayload,
  ) {
    assertOperador(user, 'registrar declaração de biometria de terceiros');
    const r = await this.terceirosService.registrar({
      idCondominio,
      tipoPessoa: body.tipoPessoa,
      idPessoa: Number(body.idPessoa),
      doc: body.doc,
      biometria: body.biometria === true,
      maiorIdade: body.maiorIdade === true,
      declaradoPorId: idUsuarioDoToken(user),
      declaradoPorNome: user?.user?.name ?? (user as any)?.nome ?? 'Operador Portaria',
    });
    // C11 (12/12): a revogação só gravava a linha e o rosto ficava no terminal. Em segundo plano (o
    // sync nunca lança aqui); sem a fonte não adivinha a tabela — o tick horário cobre.
    if (body?.fonte === 'prestador_servico' || body?.fonte === 'pessoa') {
      void this.service.sincronizarRostoDoTerceiro(idCondominio, body.fonte, Number(body.idPessoa));
    }
    return r;
  }

  /**
   * Consulta status de consentimento biométrico de visitante ou prestador.
   */
  @Get('terceiros/status')
  async statusTerceiro(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Query('tipoPessoa') tipoPessoa?: string,
    @Query('idPessoa') idPessoa?: string,
    @Query('doc') doc?: string,
    @ReqUser() user?: JwtPayload,
  ) {
    assertOperador(user, 'consultar status de consentimento de terceiros');
    return this.terceirosService.consultar({
      idCondominio,
      tipoPessoa: (tipoPessoa as TipoPessoaTerceiro) || 'visitante',
      idPessoa: Number(idPessoa || 0),
      doc: doc || null,
    });
  }

  /**
   * Síndico revoga a biometria de um morador a pedido deste (M5: o porteiro não).
   */
  @Post('moradores/:idMorador/revogar-biometria')
  @HttpCode(200)
  async revogarBiometriaMorador(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Param('idMorador', ParseIntPipe) idMorador: number,
    @ReqUser() user: JwtPayload,
  ) {
    // M5 (11/12): tirar o rosto do morador de todos os terminais é decisão do síndico, não do porteiro.
    assertSindicoEstrito(user, 'revogar biometria do morador');
    const morador = await this.service.prismaClient.moradores.findUnique({
      where: { id: idMorador },
    });
    if (!morador || morador.id_condominio !== idCondominio) {
      throw new NotFoundException('Morador não encontrado neste condomínio.');
    }
    return this.service.revogarBiometria(
      morador.id_user,
      user?.user?.name ?? (user as any)?.nome ?? 'Portaria',
      idCondominio,
    );
  }
}
