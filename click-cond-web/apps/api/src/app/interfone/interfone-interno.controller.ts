import { BadRequestException, Body, Controller, Get, Header, Headers, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { InterfoneService } from './interfone.service';
import type { EventoServico, TrocaContatoVoz } from './interfone.service';
import { assertVozToken } from './voz-token.util';
import { emfBatimentoVoz, publicarEmf, type BatimentoVoz } from './voz-metricas';
import { registrarBatimentoVoz } from './batimento-voz';

/**
 * Rotas do serviço de voz (Asterisk + ARI) → API. Sem JWT: autenticadas pelo
 * cabeçalho `x-voz-token` (VOZ_INTERNAL_TOKEN), que falha fechado. Sem
 * throttle (o serviço consulta a cada chamada e a cada 60 s) e sem auditoria
 * automática (o registro da chamada já é o histórico). `no-store` em todas:
 * `contas` devolve as senhas SIP.
 */
@Public()
@SkipThrottle({ short: true, medium: true })
@SkipAudit()
@Controller('interno/interfone')
export class InterfoneInternoController {
  constructor(private readonly interfone: InterfoneService) {}

  @Header('Cache-Control', 'no-store')
  @Get('contas')
  contas(@Headers('x-voz-token') token: string | undefined) {
    assertVozToken(token);
    return this.interfone.contas();
  }

  @Header('Cache-Control', 'no-store')
  @Post('chamadas')
  @HttpCode(200)
  novaChamada(@Headers('x-voz-token') token: string | undefined, @Body() body: { conta?: string; numero?: string }) {
    assertVozToken(token);
    if (typeof body?.conta !== 'string' || typeof body?.numero !== 'string') {
      throw new BadRequestException('conta e numero são obrigatórios.');
    }
    return this.interfone.novaChamadaFacial(body.conta, body.numero);
  }

  @Header('Cache-Control', 'no-store')
  @Get('chamadas/:id')
  chamada(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number) {
    assertVozToken(token);
    return this.interfone.dadosParaServico(id);
  }

  @Header('Cache-Control', 'no-store')
  @Post('chamadas/:id/evento')
  @HttpCode(200)
  evento(@Headers('x-voz-token') token: string | undefined, @Param('id', ParseIntPipe) id: number, @Body() body: EventoServico) {
    assertVozToken(token);
    return this.interfone.evento(id, body);
  }

  @Header('Cache-Control', 'no-store')
  @Post('registros')
  @HttpCode(200)
  registros(
    @Headers('x-voz-token') token: string | undefined,
    @Body() body: { contas?: { conta: string; registrado: boolean }[]; trocas?: TrocaContatoVoz[] },
  ) {
    assertVozToken(token);
    // C23 (12/12): `trocas` = contas cujo registro passou a vir de outro IP (o voz compara).
    return this.interfone.registros(body?.contas as any, body?.trocas);
  }

  /** Batimento por minuto do voz (ativas, sessões de IA, escutas, ARI, IA lotada, escuta com erro) → EMF. */
  @Header('Cache-Control', 'no-store')
  @Post('voz/batimento')
  @HttpCode(200)
  batimento(@Headers('x-voz-token') token: string | undefined, @Body() body: BatimentoVoz) {
    assertVozToken(token);
    const agora = Date.now();
    publicarEmf(emfBatimentoVoz(body ?? {}, agora));
    // Último batimento para o painel "Dispositivos" (central de voz monitorada). Sem esperar: a
    // resposta ao voz não depende do banco, e falha aqui só deixa o painel em "sem sinal".
    const estado = this.interfone?.estadoComp;
    if (estado) {
      void registrarBatimentoVoz(estado, agora).catch((err: any) =>
        console.warn(`[voz] batimento não gravado no estado compartilhado: ${err?.message ?? err}`),
      );
    }
    return { ok: true };
  }
}
