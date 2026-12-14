import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { UsuarioAppGuard, idUsuarioApp } from '../auth/usuario-app.guard';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { InterfoneAcoesService } from './interfone-acoes.service';
import type { QuemMorador } from './interfone-acoes.service';
import { InterfonePedidosService } from './interfone-pedidos.service';
import type { DecisaoPedido } from './interfone-pedidos.service';

/** Id inteiro positivo do corpo, ou 400. */
export function idDoCorpo(v: unknown, campo: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestException(`${campo} inválido.`);
  return n;
}

/**
 * Interfone no app do morador. Só token de usuário do app (UsuarioAppGuard);
 * o vínculo com a unidade é conferido no serviço em toda rota.
 *
 * Atender/recusar/ligar não geram auditoria automática (o registro da chamada
 * é o histórico); abrir grava INTERFONE_ABRIR no serviço.
 */
@UseGuards(UsuarioAppGuard)
@Controller('interfone')
export class InterfoneAppController {
  constructor(
    private readonly acoes: InterfoneAcoesService,
    private readonly pedidos: InterfonePedidosService,
  ) {}

  private quem(user: JwtPayload | undefined): QuemMorador {
    const uid = idUsuarioApp(user);
    return { papel: 'morador', uid, nome: String(user?.nome ?? user?.user?.name ?? '').trim() };
  }

  @Get('disponivel')
  disponivel(@ReqUser() user: JwtPayload) {
    return this.acoes.disponivel(this.quem(user).uid);
  }

  @Get('chamadas/:id')
  estado(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.estadoParaApp(id, this.quem(user).uid);
  }

  @SkipAudit()
  @Post('chamadas/:id/atender')
  @HttpCode(200)
  atender(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload, @Body() body?: { interfone_versao?: unknown }) {
    // R-versao: o app novo manda a versão do interfone do aparelho (a escuta só liga a partir da 4).
    return this.acoes.atender(id, this.quem(user), body?.interfone_versao);
  }

  @SkipAudit()
  @Post('chamadas/:id/recusar')
  @HttpCode(200)
  recusar(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.recusar(id, this.quem(user).uid);
  }

  @SkipAudit()
  @Post('chamadas/:id/abrir')
  @HttpCode(200)
  abrir(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.abrir(id, this.quem(user));
  }

  /**
   * "Deslize para abrir e cadastrar" (30/11): `{ nome, usar_cpf_ouvido, consentimento_rosto, cpf_mascarado?,
   * validade?: 'hoje'|'semana'|'sempre', tipo?: 'visita'|'entrega', motivo?: string|null,
   * usar_visita_vigente?: boolean }` (validade/tipo/motivo: melhorias 30/11; em entrega, nome e caixas
   * podem faltar; usar_visita_vigente: refinamentos 30/11, reaproveita a visita que o app mostrou). Só o
   * morador que atendeu (vínculo conferido no serviço). Caminho do contrato com o app:
   * `interfone/app/chamadas/:id/cadastrar-e-abrir`. Sem auditoria automática (o corpo não leva CPF,
   * mas a auditoria do cadastro e da abertura é feita no serviço).
   */
  @SkipAudit()
  @Post('app/chamadas/:id/cadastrar-e-abrir')
  @HttpCode(200)
  cadastrarEAbrir(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body:
      | {
          nome?: unknown;
          usar_cpf_ouvido?: unknown;
          consentimento_rosto?: unknown;
          cpf_mascarado?: unknown;
          validade?: unknown;
          tipo?: unknown;
          motivo?: unknown;
          usar_visita_vigente?: unknown;
          confirmou_mesma_pessoa?: unknown;
        }
      | undefined,
    @ReqUser() user: JwtPayload,
  ) {
    const quem = this.quem(user);
    const tipo = body?.tipo;
    if (tipo !== undefined && tipo !== 'visita' && tipo !== 'entrega') throw new BadRequestException('tipo deve ser visita ou entrega.');
    // Entrega (melhorias 30/11): ninguém é cadastrado — nome e caixas podem faltar.
    const entrega = tipo === 'entrega';
    const nome = entrega && (body?.nome === undefined || body?.nome === null) ? '' : body?.nome;
    const usarCpf = entrega && body?.usar_cpf_ouvido === undefined ? false : body?.usar_cpf_ouvido;
    const consentimento = entrega && body?.consentimento_rosto === undefined ? false : body?.consentimento_rosto;
    if (typeof nome !== 'string') throw new BadRequestException('nome inválido.');
    if (typeof usarCpf !== 'boolean') throw new BadRequestException('usar_cpf_ouvido deve ser true ou false.');
    if (typeof consentimento !== 'boolean') throw new BadRequestException('consentimento_rosto deve ser true ou false.');
    const mascarado = body?.cpf_mascarado;
    if (mascarado !== undefined && mascarado !== null && typeof mascarado !== 'string') throw new BadRequestException('cpf_mascarado inválido.');
    const validade = body?.validade;
    if (validade !== undefined && validade !== 'hoje' && validade !== 'semana' && validade !== 'sempre') {
      throw new BadRequestException('validade deve ser hoje, semana ou sempre.');
    }
    const motivo = body?.motivo;
    if (motivo !== undefined && motivo !== null && typeof motivo !== 'string') throw new BadRequestException('motivo deve ser texto.');
    const usarVigente = body?.usar_visita_vigente;
    if (usarVigente !== undefined && typeof usarVigente !== 'boolean') throw new BadRequestException('usar_visita_vigente deve ser true ou false.');
    const confirmou = body?.confirmou_mesma_pessoa;
    if (confirmou !== undefined && typeof confirmou !== 'boolean') throw new BadRequestException('confirmou_mesma_pessoa deve ser true ou false.');
    return this.acoes.cadastrarEAbrirPeloMorador(id, quem, {
      nome: nome.slice(0, 200),
      usar_cpf_ouvido: usarCpf,
      consentimento_rosto: consentimento,
      ...(mascarado !== undefined ? { cpf_mascarado: typeof mascarado === 'string' ? mascarado.slice(0, 20) : null } : {}),
      ...(validade !== undefined ? { validade } : {}),
      ...(tipo !== undefined ? { tipo } : {}),
      ...(motivo !== undefined ? { motivo: typeof motivo === 'string' ? motivo.slice(0, 200) : null } : {}),
      ...(usarVigente !== undefined ? { usar_visita_vigente: usarVigente } : {}),
      ...(confirmou !== undefined ? { confirmou_mesma_pessoa: confirmou } : {}),
    });
  }

  /**
   * "Tirar foto agora" (30/11): só o morador que atendeu (vínculo e escopo conferidos no serviço, como
   * no cadastrar-e-abrir). Tira a foto do rosto já, com espera curta entre toques. `{ ok, motivo? }`.
   */
  @SkipAudit()
  @Post('app/chamadas/:id/tirar-foto')
  @HttpCode(200)
  tirarFoto(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.acoes.tirarFotoPeloMorador(id, this.quem(user));
  }

  @SkipAudit()
  @Post('ligar-portaria')
  @HttpCode(200)
  ligarPortaria(@Body() body: { id_apartamento?: number }, @ReqUser() user: JwtPayload) {
    return this.acoes.ligarPortaria(this.quem(user), idDoCorpo(body?.id_apartamento, 'id_apartamento'));
  }

  /** Pedido do portão (tela de Autorizar/Negar). Vínculo com a unidade do pedido conferido no serviço. */
  @Get('pedidos/:id')
  pedido(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.pedidos.paraApp(id, this.quem(user).uid);
  }

  /**
   * `{ decisao: 'autorizar' | 'negar', mensagem? }`. Autorizar abre o portão da chamada uma vez
   * (auditado no serviço); 409 `pedido_respondido` / `pedido_expirado`; 403 sem vínculo.
   */
  @SkipAudit()
  @Post('pedidos/:id/responder')
  @HttpCode(200)
  responderPedido(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { decisao?: DecisaoPedido; mensagem?: string } | undefined,
    @ReqUser() user: JwtPayload,
  ) {
    const uid = this.quem(user).uid;
    const decisao = body?.decisao;
    if (decisao !== 'autorizar' && decisao !== 'negar') throw new BadRequestException('decisao deve ser autorizar ou negar.');
    if (body?.mensagem !== undefined && body.mensagem !== null && typeof body.mensagem !== 'string') {
      throw new BadRequestException('mensagem deve ser texto.');
    }
    return this.pedidos.responder(id, uid, decisao, body?.mensagem ?? undefined);
  }

  /**
   * 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): tela ao vivo do pedido da portaria virtual. Com a
   * IA na linha devolve a entrada de observador (mudo); sem ela, só o pedido. Vínculo conferido no serviço.
   */
  @SkipAudit()
  @Post('pedidos/:id/observar')
  @HttpCode(200)
  observarPedido(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.pedidos.observar(id, this.quem(user).uid);
  }

  /** 14/12: o morador que assiste toma a conversa (a IA sai). 409 pedido_assumido / ia_saiu / nao_observando. */
  @SkipAudit()
  @Post('pedidos/:id/assumir')
  @HttpCode(200)
  assumirPedido(@Param('id', ParseIntPipe) id: number, @ReqUser() user: JwtPayload) {
    return this.pedidos.assumir(id, this.quem(user).uid);
  }

  @Get('historico')
  historico(@Query('id_apartamento', ParseIntPipe) idApartamento: number, @ReqUser() user: JwtPayload) {
    return this.acoes.historico(this.quem(user).uid, idApartamento);
  }

  /** Redesenho 30/11: o morador zera o selo de não atendidas desta unidade (ao abrir a tela). */
  @SkipAudit()
  @Post('historico/visto')
  @HttpCode(200)
  visto(@Query('id_apartamento', ParseIntPipe) idApartamento: number, @ReqUser() user: JwtPayload) {
    return this.acoes.marcarVisto(this.quem(user).uid, idApartamento);
  }

  /** Redesenho 30/11: detalhe de uma chamada da unidade (mesmo escopo do histórico; 404 fora dela). */
  @Get('chamadas/:id/detalhe')
  detalhe(
    @Param('id', ParseIntPipe) id: number,
    @Query('id_apartamento', ParseIntPipe) idApartamento: number,
    @ReqUser() user: JwtPayload,
  ) {
    return this.acoes.detalheParaApp(id, this.quem(user).uid, idApartamento);
  }

  /** Redesenho 30/11: topo ao vivo (faciais, portaria online, pedidos pendentes, não atendidas novas). */
  @Get('painel')
  painel(@Query('id_apartamento', ParseIntPipe) idApartamento: number, @ReqUser() user: JwtPayload) {
    return this.acoes.painel(this.quem(user).uid, idApartamento);
  }

  /**
   * Redesenho 30/11: `{ id_apartamento, id_facial }` — o morador liga para o facial do condomínio
   * (unidade_facial). Resposta = a do ligar-portaria (entrada WebRTC). Abrir o portão nessa chamada
   * é o `chamadas/:id/abrir` de sempre (só quem ligou).
   */
  @SkipAudit()
  @Post('ligar-portao')
  @HttpCode(200)
  ligarPortao(@Body() body: { id_apartamento?: number; id_facial?: number; interfone_versao?: unknown }, @ReqUser() user: JwtPayload) {
    const idApartamento = idDoCorpo(body?.id_apartamento, 'id_apartamento');
    const idFacial = idDoCorpo(body?.id_facial, 'id_facial');
    // R-versao (01/12): o app novo manda a versão do interfone do aparelho (a escuta do "Ver portão" liga a partir da 4).
    return this.acoes.ligarPortao(this.quem(user), idApartamento, idFacial, body?.interfone_versao);
  }

  @Get('preferencia')
  preferencia(@ReqUser() user: JwtPayload) {
    return this.acoes.preferencia(this.quem(user).uid);
  }

  @Put('preferencia')
  definirPreferencia(@Body() body: { receber?: boolean }, @ReqUser() user: JwtPayload) {
    if (typeof body?.receber !== 'boolean') throw new BadRequestException('receber deve ser true ou false.');
    return this.acoes.definirPreferencia(this.quem(user).uid, body.receber);
  }
}
