import { carimbarVersaoSessao } from '../sessao-versao.util';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../common/mail/mail.service';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { EstadoCompartilhado } from '../../common/estado-compartilhado';

export interface CreateChallengeResult {
  mfa_required: true;
  mfa_token: string;
  email_masked: string;
  expires_in_seconds: number;
}

export interface VerifyMfaResult {
  token: string;
  user: { id: number; name: string; photo: string };
  device_token?: string;
}

// Formato do mfa_token gerado em createChallenge (crypto.randomUUID, minúsculo).
const MFA_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TENTATIVAS = 5;
const MAX_REENVIOS = 3;
const MSG_ENVIO_FALHOU = 'Não foi possível enviar o código agora. Tente novamente em instantes.';
/** Códigos de confirmação de e-mail ainda válidos por conta: cada login de conta não confirmada pede um. */
const MAX_DESAFIOS_CONFIRMACAO_VIVOS = 3;
export const MSG_CONFIRME_EMAIL =
  'Confirme seu e-mail para ativar a conta: enviamos um código de 6 dígitos para o seu e-mail.';

/**
 * Conta do cadastro público de síndico que ainda não provou a posse do e-mail (decisão do dono 11/12,
 * prof-4 A10). Só `null` conta: a coluna sempre vem nos findFirst/include de Users; `undefined` (select
 * parcial) não é tratado como pendente para não trancar contas por engano.
 */
export function emailNaoConfirmado(user: { email_confirmado_em?: Date | null } | null | undefined): boolean {
  return !!user && user.email_confirmado_em === null;
}

@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly jwt: JwtService,
  ) {
    this.estado = new EstadoCompartilhado(prisma);
  }

  /** O corpo das rotas é tipo inline: objeto em mfa_token viraria filtro do Prisma. */
  private tokenValido(mfaToken: unknown): mfaToken is string {
    return typeof mfaToken === 'string' && MFA_TOKEN_RE.test(mfaToken);
  }

  /**
   * Conta e condomínios do síndico dono do desafio, lidos ANTES da conferência (no sucesso o desafio é
   * apagado). Usado pela auditoria do login do app (MfaController). Token inválido ou desafio
   * inexistente/expirado → null; nunca lança.
   */
  async contaDoDesafio(
    mfaToken: unknown,
  ): Promise<{ id_user: number; nome: string; email: string | null; condominios: number[] } | null> {
    if (!this.prisma.isConnected || !this.tokenValido(mfaToken)) return null;
    try {
      const desafio: any = await this.prisma.mfa_Challenges.findFirst({
        where: { token: mfaToken, expires_at: { gt: new Date() } },
        include: {
          user: { include: { sindicos: true, sindicosCondominios: { select: { id_condominio: true } } } },
        },
      });
      if (!desafio?.user) return null;
      return {
        id_user: desafio.id_user,
        nome: desafio.user.sindicos?.[0]?.name ?? 'Síndico',
        email: desafio.user.email ?? null,
        condominios: (desafio.user.sindicosCondominios ?? [])
          .map((v: any) => Number(v?.id_condominio))
          .filter((id: number) => Number.isInteger(id) && id > 0),
      };
    } catch {
      return null;
    }
  }

  maskEmail(email: string): string {
    if (!email || !email.includes('@')) return 'e-mail';
    const [user, domain] = email.split('@');
    if (user.length <= 2) {
      return `${user.charAt(0)}*@${domain}`;
    }
    const prefix = user.substring(0, 2);
    return `${prefix}****@${domain}`;
  }

  async createChallenge(user: { id: number; email: string; name: string }): Promise<CreateChallengeResult> {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }

    const code = crypto.randomInt(100000, 999999).toString();
    const token = crypto.randomUUID();
    const codeHash = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutos

    // Desafios vencidos nunca eram apagados: limpa os do mesmo usuário.
    await this.prisma.mfa_Challenges
      .deleteMany({ where: { id_user: user.id, expires_at: { lte: new Date() } } })
      .catch(() => null);

    await this.prisma.mfa_Challenges.create({
      data: {
        id_user: user.id,
        token,
        code_hash: codeHash,
        tentativas: 0,
        expires_at: expiresAt,
      },
    });

    try {
      await this.mail.sendMfaCode(user.email, user.name, code);
    } catch (err: any) {
      this.logger.error(`Falha ao disparar e-mail de 2FA para ${user.email}: ${err?.message ?? err}`);
      await this.prisma.mfa_Challenges.deleteMany({ where: { token } }).catch(() => null);
      throw new ServiceUnavailableException(MSG_ENVIO_FALHOU);
    }

    return {
      mfa_required: true,
      mfa_token: token,
      email_masked: this.maskEmail(user.email),
      expires_in_seconds: 600,
    };
  }

  /**
   * Desafio de confirmação do e-mail (signup e login de conta não confirmada): o mesmo desafio do MFA,
   * com teto de códigos válidos ao mesmo tempo por conta (o reenvio do próprio desafio já tem o seu).
   */
  async desafioConfirmacaoEmail(user: { id: number; email: string; name: string }) {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }
    const vivos = await this.prisma.mfa_Challenges.count({
      where: { id_user: user.id, expires_at: { gt: new Date() } },
    });
    if (vivos >= MAX_DESAFIOS_CONFIRMACAO_VIVOS) {
      throw new HttpException(
        'Você já pediu vários códigos. Use o último que chegou no seu e-mail ou tente de novo em 10 minutos.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const desafio = await this.createChallenge(user);
    return { ...desafio, email_nao_confirmado: true as const, message: MSG_CONFIRME_EMAIL };
  }

  async verifyChallenge(
    mfaToken: string,
    code: string,
    rememberDevice = false,
    meta?: { userAgent?: string; ip?: string },
  ): Promise<VerifyMfaResult> {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }

    if (!this.tokenValido(mfaToken) || typeof code !== 'string') {
      throw new BadRequestException('Código expirado ou inválido. Solicite um novo.');
    }

    const challenge = await this.prisma.mfa_Challenges.findFirst({
      where: {
        token: mfaToken,
        expires_at: { gt: new Date() },
      },
      include: {
        user: {
          include: { sindicos: true },
        },
      },
    });

    if (!challenge || !challenge.user) {
      throw new BadRequestException('Código expirado ou inválido. Solicite um novo.');
    }

    if (challenge.tentativas >= MAX_TENTATIVAS) {
      await this.prisma.mfa_Challenges.delete({ where: { id: challenge.id } }).catch(() => null);
      throw new HttpException(
        'Muitas tentativas incorretas. O código foi invalidado por segurança.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Reserva a tentativa ANTES de conferir o código (atômico): requisições paralelas não leem o
    // mesmo contador e cada uma só testa um código se conseguiu uma vaga.
    const reserva = await this.prisma.mfa_Challenges.updateMany({
      where: { id: challenge.id, tentativas: { lt: MAX_TENTATIVAS }, expires_at: { gt: new Date() } },
      data: { tentativas: { increment: 1 } },
    });
    if (Number(reserva?.count ?? 0) !== 1) {
      await this.prisma.mfa_Challenges.deleteMany({ where: { id: challenge.id } }).catch(() => null);
      throw new HttpException(
        'Muitas tentativas incorretas. O código foi invalidado por segurança.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const isMatch = await bcrypt.compare(String(code).trim(), challenge.code_hash);
    if (!isMatch) {
      const restam = Math.max(0, MAX_TENTATIVAS - (challenge.tentativas + 1));
      if (restam === 0) {
        // Esgotou: apaga o desafio, o próximo passo é novo login com senha.
        await this.prisma.mfa_Challenges.deleteMany({ where: { id: challenge.id } }).catch(() => null);
        throw new HttpException(
          'Muitas tentativas incorretas. O código foi invalidado por segurança.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new UnauthorizedException(`Código incorreto. Restam ${restam} tentativa(s).`);
    }

    // Código correto: consome o desafio de forma exclusiva (só um chamador emite token).
    const consumido = await this.prisma.mfa_Challenges.deleteMany({ where: { id: challenge.id } });
    if (Number(consumido?.count ?? 0) !== 1) {
      throw new BadRequestException('Código expirado ou inválido. Solicite um novo.');
    }

    // Código certo = posse do e-mail provada: ativa a conta do signup público (só se ainda não estava).
    try {
      await this.prisma.users.updateMany({
        where: { id: challenge.id_user, email_confirmado_em: null },
        data: { email_confirmado_em: new Date() },
      });
    } catch (err: any) {
      this.logger.warn(`Confirmação do e-mail não gravada: ${err?.message ?? err}`);
    }

    let deviceToken: string | undefined;
    if (rememberDevice) {
      deviceToken = crypto.randomBytes(32).toString('hex');
      const deviceHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 dias

      await this.prisma.user_Trusted_Devices.create({
        data: {
          id_user: challenge.id_user,
          device_hash: deviceHash,
          user_agent: meta?.userAgent ?? null,
          ip_address: meta?.ip ?? null,
          expires_at: expiresAt,
        },
      }).catch((err) => {
        this.logger.warn(`Falha ao registrar dispositivo confiável: ${err?.message}`);
      });
    }

    const user = challenge.user;
    const sindico = user.sindicos?.[0];
    const userObj = {
      id: user.id,
      name: sindico?.name ?? 'Síndico',
      photo: user.photo ?? '',
    };
    const payload = {
      sub: user.id,
      nome: userObj.name,
      typeAccess: 'Sindico',
      user: userObj,
    };

    const token = this.jwt.sign(await carimbarVersaoSessao(this.prisma, payload), { expiresIn: '365d' });

    return {
      token,
      user: userObj,
      device_token: deviceToken,
    };
  }

  async resendChallenge(mfaToken: string): Promise<{ success: boolean; message: string; expires_in_seconds: number }> {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Banco de dados indisponível.');
    }

    if (!this.tokenValido(mfaToken)) {
      throw new BadRequestException('Desafio não encontrado ou expirado.');
    }

    // Só reenvia para desafio ainda válido: reenviar não ressuscita desafio vencido.
    const challenge = await this.prisma.mfa_Challenges.findFirst({
      where: { token: mfaToken, expires_at: { gt: new Date() } },
      include: {
        user: {
          include: { sindicos: true },
        },
      },
    });

    if (!challenge || !challenge.user) {
      throw new BadRequestException('Desafio não encontrado ou expirado.');
    }

    // Cooldown de 60 segundos
    const tempoDecorridoMs = Date.now() - new Date(challenge.created_at).getTime();
    if (tempoDecorridoMs < 60_000) {
      const segundosRestantes = Math.ceil((60_000 - tempoDecorridoMs) / 1000);
      throw new HttpException(
        `Aguarde ${segundosRestantes}s para solicitar um novo código.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Teto de reenvios por desafio (sem coluna nova: contador no estado compartilhado,
    // com a mesma validade do desafio).
    const chaveReenvios = `mfa-reenvios:${mfaToken}`;
    const feitos = (await this.estado.obter<{ n: number }>(chaveReenvios))?.valor?.n ?? 0;
    if (feitos >= MAX_REENVIOS) {
      throw new HttpException(
        'Limite de reenvios atingido. Faça login novamente para receber um novo código.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const restanteMs = Math.max(1000, new Date(challenge.expires_at).getTime() - Date.now());
    await this.estado.definir(chaveReenvios, { n: feitos + 1 }, restanteMs);

    const novoCodigo = crypto.randomInt(100000, 999999).toString();
    const novoHash = await bcrypt.hash(novoCodigo, 10);

    // Não zera `tentativas` nem estende `expires_at`: o reenvio troca o código, não dá fôlego novo.
    await this.prisma.mfa_Challenges.update({
      where: { id: challenge.id },
      data: {
        code_hash: novoHash,
        created_at: new Date(),
      },
    });

    const user = challenge.user;
    const nome = user.sindicos?.[0]?.name ?? 'Síndico';
    const email = (user.sindicos?.[0]?.email?.trim() && user.sindicos[0].email.includes('@'))
      ? user.sindicos[0].email.trim()
      : (user.email?.trim() && user.email.includes('@'))
        ? user.email.trim()
        : (user.login?.trim() && user.login.includes('@'))
          ? user.login.trim()
          : '';

    if (!email) {
      throw new BadRequestException('E-mail cadastrado inválido para reenvio do código.');
    }

    try {
      await this.mail.sendMfaCode(email, nome, novoCodigo);
    } catch (err: any) {
      this.logger.error(`Falha ao reenviar e-mail de 2FA para ${email}: ${err?.message ?? err}`);
      throw new ServiceUnavailableException(MSG_ENVIO_FALHOU);
    }

    // O app reinicia o contador da tela com este valor: o reenvio não estende a validade.
    const expiresInSeconds = Math.max(0, Math.floor((new Date(challenge.expires_at).getTime() - Date.now()) / 1000));
    return { success: true, message: 'Novo código enviado com sucesso!', expires_in_seconds: expiresInSeconds };
  }

  async checkMailHealth(): Promise<{ configured: boolean; provider: string; from: string; error?: string }> {
    const h = await this.mail.getHealth();
    if (h.configured) return { configured: true, provider: h.provider, from: h.from };
    // M2: o detalhe (mensagem crua do servidor SMTP: host, usuário, código) fica só no log do servidor.
    if (h.error) this.logger.warn(`Saúde do e-mail: falha no provedor ${h.provider}: ${h.error}`);
    return {
      configured: false,
      provider: h.provider,
      from: h.from,
      error: h.provider === 'none' ? 'Nenhum provedor configurado' : 'Falha ao conectar ao provedor de e-mail (detalhes no log do servidor).',
    };
  }

  async isDeviceTrusted(userId: number, deviceToken?: string): Promise<boolean> {
    if (!deviceToken || !this.prisma.isConnected) return false;

    const deviceHash = crypto.createHash('sha256').update(deviceToken.trim()).digest('hex');

    const trusted = await this.prisma.user_Trusted_Devices.findFirst({
      where: {
        id_user: Number(userId),
        device_hash: deviceHash,
        expires_at: { gt: new Date() },
      },
    });

    return !!trusted;
  }
}
