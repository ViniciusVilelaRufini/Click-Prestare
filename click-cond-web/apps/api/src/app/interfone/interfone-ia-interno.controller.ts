import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { InterfoneIaService } from './interfone-ia.service';
import type { FimIaEntrada, PedidoIaEntrada } from './interfone-ia.service';
import { assertVozToken } from './voz-token.util';

/**
 * Ferramentas da portaria virtual: o agente de IA do serviço de voz → API, sobre a chamada que ele
 * atende. Sem JWT: autenticadas pelo `x-voz-token` (VOZ_INTERNAL_TOKEN, falha fechado), conferido
 * antes de qualquer consulta. Sem throttle de usuário (os limites por chamada ficam no agente e no
 * pedido) e sem auditoria automática (o registro é a própria chamada). `no-store` em todas.
 *
 * Toda rota menos `fim` exige a chamada em `ia` de condomínio liberado (409 `fora_da_ia`). Nenhuma
 * abre portão e nenhuma resposta leva dado de morador (InterfoneIaService).
 */
@Public()
@SkipThrottle({ short: true, medium: true })
@SkipAudit()
@Controller('interno/interfone/chamadas/:id/ia')
export class InterfoneIaInternoController {
  constructor(private readonly ia: InterfoneIaService) {}

  @Header('Cache-Control', 'no-store')
  @Get('contexto')
  contexto(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.ia.contexto(id);
  }

  /**
   * Tokens de nome do condomínio (sem vínculo com pessoa ou unidade) para o detector de língua do
   * serviço de voz: um sobrenome estrangeiro do condomínio não conta como outra língua. Nunca vão à IA.
   */
  @Header('Cache-Control', 'no-store')
  @Get('nomes')
  nomes(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.ia.nomes(id);
  }

  @Header('Cache-Control', 'no-store')
  @Post('unidade')
  @HttpCode(200)
  unidade(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: { texto?: unknown; nome_morador?: unknown }) {
    assertVozToken(token);
    return this.ia.unidade(id, body?.texto, body?.nome_morador);
  }

  @Header('Cache-Control', 'no-store')
  @Post('esperado')
  @HttpCode(200)
  esperado(
    @Headers('x-voz-token') token: string | undefined,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { nome?: unknown; documento?: unknown; documento_tipo?: unknown; tipo?: unknown },
  ) {
    assertVozToken(token);
    return this.ia.esperado(id, body?.nome, body?.documento, body?.documento_tipo, body?.tipo);
  }

  @Header('Cache-Control', 'no-store')
  @Post('pedido')
  @HttpCode(200)
  pedido(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: PedidoIaEntrada) {
    assertVozToken(token);
    return this.ia.pedido(id, body);
  }

  @Header('Cache-Control', 'no-store')
  @Get('pedido')
  situacao(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.ia.situacao(id);
  }

  @Header('Cache-Control', 'no-store')
  @Post('chamar')
  @HttpCode(200)
  chamar(
    @Headers('x-voz-token') token: string | undefined,
    @Param('id', ParseIntPipe) id: number,
    // C01 (revisão 12/12): o nome/documento que a IA confirmou, para a conferência de bloqueio (opcionais).
    @Body() body?: { nome?: unknown; documento?: unknown },
  ) {
    assertVozToken(token);
    return this.ia.chamar(id, body);
  }

  /** chamar_responsavel: toca o responsável de plantão do motivo. A resposta nunca diz quem. */
  @Header('Cache-Control', 'no-store')
  @Post('responsavel')
  @HttpCode(200)
  responsavel(
    @Headers('x-voz-token') token: string | undefined,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { motivo?: unknown; resumo?: unknown; nome?: unknown; documento?: unknown },
  ) {
    assertVozToken(token);
    return this.ia.responsavel(id, body);
  }

  @Header('Cache-Control', 'no-store')
  @Post('pergunta')
  @HttpCode(200)
  pergunta(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: { pergunta?: unknown }) {
    assertVozToken(token);
    return this.ia.pergunta(id, body?.pergunta);
  }

  @Header('Cache-Control', 'no-store')
  @Post('alerta')
  @HttpCode(200)
  alerta(
    @Headers('x-voz-token') token: string | undefined,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { motivo?: unknown; urgente?: unknown },
  ) {
    assertVozToken(token);
    return this.ia.alerta(id, body);
  }

  @Header('Cache-Control', 'no-store')
  @Post('foto')
  @HttpCode(200)
  foto(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.ia.foto(id);
  }

  @Header('Cache-Control', 'no-store')
  @Post('fim')
  @HttpCode(200)
  fim(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: FimIaEntrada) {
    assertVozToken(token);
    return this.ia.fim(id, body);
  }
}
