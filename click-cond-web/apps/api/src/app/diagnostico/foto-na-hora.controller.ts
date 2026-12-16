import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Logger, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReqUser } from '../auth/req-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertTenantStrict, isSindicoEstrito } from '../auth/tenant.util';
import { idFuncionarioPortariaDoToken } from '../auth/usuario-do-token.util';
import { SkipAudit } from '../common/interceptors/skip-audit.decorator';
import { MotivoRosto } from '../interfone/foto-rosto';
import { DICA_FOTO_NA_HORA, FotoQualidadeService, TEXTO_MOTIVO_FOTO } from './foto-qualidade.service';

/** Telas de cadastro do console que conferem a foto na hora. */
const PARA = new Set(['morador', 'visitante', 'prestador', 'funcionario', 'liberacao']);
export type ParaFotoNaHora = 'morador' | 'visitante' | 'prestador' | 'funcionario' | 'liberacao';

/** R2: acima disso o console reduz a foto antes de mandar; o servidor não confere. */
const MAX_BYTES_CONFERENCIA = 1.5 * 1024 * 1024;
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const TEXTO_MENOR = 'Menor de idade: sem conferência automática; confira a foto você mesmo.';
const TEXTO_GRANDE = 'Foto grande demais para conferir; pode salvar assim mesmo.';
const TEXTO_LIMITE = 'Limite de conferências do dia atingido; pode salvar assim mesmo.';
const MOTIVO_LIMITE = 'limite de conferências do dia';

export interface RespostaFotoNaHora {
  estado: 'boa' | 'ruim' | 'nao_verificado';
  motivo?: MotivoRosto;
  texto: string;
}

/**
 * Conferência da foto na hora da coleta (R1): o porteiro ou o síndico tirou a foto no cadastro e quer saber se ela
 * serve para o facial antes de salvar. Sem identidade (não recebe id de pessoa) e sem guardar a imagem: só o cache
 * `fotos_avaliacao` (hash dos bytes + veredito) é gravado, como nas fichas.
 *
 * @SkipAudit: o interceptor global gravaria o corpo (a foto) no audit_logs. A foto nunca vai a log.
 */
@SkipAudit()
@Controller('condominios/:idCondominio/diagnostico/foto')
export class FotoNaHoraController {
  private readonly logger = new Logger(FotoNaHoraController.name);

  constructor(private readonly fotos: FotoQualidadeService) {}

  @Post('conferir')
  @HttpCode(200)
  @Throttle({ medium: { limit: 30, ttl: 60_000 } })
  async conferir(
    @Param('idCondominio', ParseIntPipe) idCondominio: number,
    @Body() body: { foto?: unknown; para?: unknown; menor?: unknown },
    @ReqUser() user: JwtPayload,
  ): Promise<RespostaFotoNaHora> {
    // Só porteiro do console ou síndico deste condomínio: morador, CRM e outro condomínio → 403.
    assertTenantStrict(idCondominio, user, 'diagnostico');
    if (!idFuncionarioPortariaDoToken(user) && !isSindicoEstrito(user)) {
      throw new ForbiddenException('Acesso negado: a conferência da foto é só para a portaria e o síndico.');
    }

    // Decisão do dono (16/12): foto de menor de 18 não vai à conferência automática. Defesa a mais caso a tela erre.
    const menor = body?.menor;
    if (menor === true || menor === 1 || menor === 'true' || menor === '1') throw new BadRequestException(TEXTO_MENOR);

    const para = typeof body?.para === 'string' ? body.para : '';
    if (!PARA.has(para)) throw new BadRequestException('Tela de cadastro inválida.');

    const foto = typeof body?.foto === 'string' ? body.foto : '';
    const m = DATA_URL.exec(foto);
    if (!m) throw new BadRequestException('Mande a foto como imagem (JPEG, PNG ou WebP).');

    const base64 = m[2];
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const bytes = Math.floor((base64.length * 3) / 4) - padding;
    if (bytes > MAX_BYTES_CONFERENCIA) {
      this.logger.debug(`foto na hora (${para}): grande demais`);
      return { estado: 'nao_verificado', texto: TEXTO_GRANDE };
    }

    const v = await this.fotos.avaliar(foto, { origem: 'na_hora', idCondominio });
    let resposta: RespostaFotoNaHora;
    if (v.estado === 'boa') {
      resposta = { estado: 'boa', texto: DICA_FOTO_NA_HORA.boa };
    } else if (v.estado === 'ruim' && v.motivo in TEXTO_MOTIVO_FOTO) {
      resposta = { estado: 'ruim', motivo: v.motivo, texto: DICA_FOTO_NA_HORA[v.motivo] };
    } else {
      const limite = v.estado === 'nao_verificado' && String(v.motivo ?? '').startsWith(MOTIVO_LIMITE);
      resposta = { estado: 'nao_verificado', texto: limite ? TEXTO_LIMITE : DICA_FOTO_NA_HORA.nao_verificado };
    }
    // Só a tela e o veredito: nunca a foto, o corpo ou quem está na foto.
    this.logger.debug(`foto na hora (${para}): ${resposta.estado}${resposta.motivo ? `/${resposta.motivo}` : ''}`);
    return resposta;
  }
}
