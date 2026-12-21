import type { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { MailService } from '../common/mail/mail.service';
import { limitarConcorrencia } from '../common/limitar-concorrencia';
import { ehEmailReservado } from '../common/email-reservado.util';

/** Máximo de e-mails que um comunicado dispara (o resto fica só no app/mural). */
export const TETO_EMAILS_COMUNICADO = 500;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * E-mails de comunicado em voo ao mesmo tempo (por instância). Fica abaixo do
 * bulkhead do SMTP (4 em voo, fila de 40) para não esgotá-lo nem tomar a vez
 * de MFA e redefinição de senha; a fila longa é deste limitador, não do SMTP.
 */
const limitarEmailsComunicado = limitarConcorrencia('email-comunicados', 2, {
  filaMaxima: 20_000,
  esperaMaximaMs: 30 * 60 * 1000,
});

type DepsEmail = { prisma: PrismaService; mail?: MailService | null; logger: Logger };

export interface RecorteEmail {
  /** Users.id de quem publicou: não é avisado do que ele mesmo fez. */
  excluirUserId?: number | null;
  /** Comunicado por bloco/unidade: só contas com vínculo nestas unidades. Ausente = condomínio inteiro. */
  idsApto?: number[];
}

/** Tira endereços de e-mail de mensagens de erro do provedor antes do log (LGPD). */
function semEmail(msg: string): string {
  return msg.replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, '[e-mail]');
}

/**
 * Contas que receberiam o push do comunicado (vínculo com unidade do recorte,
 * `notif_comunicados = 1`) mas não têm o app: sem `Users.fcm_token` e sem
 * nenhum aparelho em Users_Devices. Só e-mail válido, sem repetir, até o teto.
 */
export async function destinatariosEmailDoComunicado(
  deps: Pick<DepsEmail, 'prisma' | 'logger'>,
  idCondominio: number,
  recorte: RecorteEmail,
): Promise<{ emails: string[]; tetoAtingido: boolean }> {
  if (recorte.idsApto && recorte.idsApto.length === 0) return { emails: [], tetoAtingido: false };
  const vinculo = recorte.idsApto
    ? { id_apto: { in: recorte.idsApto }, apartamento: { id_condominio: idCondominio } }
    : { apartamento: { id_condominio: idCondominio } };
  const users = await deps.prisma.users.findMany({
    where: {
      notif_comunicados: 1,
      fcm_token: null,
      devices: { none: {} },
      email: { not: null },
      apartamentosUsers: { some: vinculo },
      ...(recorte.excluirUserId ? { id: { not: recorte.excluirUserId } } : {}),
    },
    select: { email: true },
    orderBy: { id: 'asc' },
    // Folga para descartar inválidos e ainda chegar ao teto.
    take: TETO_EMAILS_COMUNICADO * 2,
  });
  const vistos = new Set<string>();
  const emails: string[] = [];
  let tetoAtingido = false;
  for (const u of users as Array<{ email: string | null }>) {
    const email = String(u.email ?? '').trim();
    const chave = email.toLowerCase();
    if (!EMAIL_RE.test(email) || ehEmailReservado(email) || vistos.has(chave)) continue;
    if (emails.length >= TETO_EMAILS_COMUNICADO) {
      tetoAtingido = true;
      break;
    }
    vistos.add(chave);
    emails.push(email);
  }
  if (tetoAtingido) {
    deps.logger.warn(`[email.comunicado] teto de ${TETO_EMAILS_COMUNICADO} e-mails atingido no condomínio ${idCondominio}`);
  }
  return { emails, tetoAtingido };
}

/**
 * E-mail do comunicado recém-publicado para quem não tem o app. Nunca lança:
 * sem provedor de e-mail é no-op silencioso (como o push sem Firebase) e falha
 * de envio vai só para o log, sem o endereço.
 */
export async function avisarPorEmailQuemNaoTemApp(
  deps: DepsEmail,
  idCondominio: number,
  comunicado: { id: number; titulo: string; descricao: string | null; anexos: string | null },
  recorte: RecorteEmail,
): Promise<{ previstos: number; enviados: number; tetoAtingido: boolean }> {
  const nada = { previstos: 0, enviados: 0, tetoAtingido: false };
  const mail = deps.mail;
  if (!mail || !mail.estaConfigurado()) return nada;
  try {
    const { emails, tetoAtingido } = await destinatariosEmailDoComunicado(deps, idCondominio, recorte);
    if (emails.length === 0) return nada;
    const cond = await deps.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { nome: true } });
    const nome = cond?.nome ?? '';
    const temAnexos = !!String(comunicado.anexos ?? '').trim();
    const resultados = await Promise.all(
      emails.map((email) =>
        limitarEmailsComunicado(() =>
          mail.sendComunicado(email, nome, comunicado.titulo, comunicado.descricao, temAnexos),
        ).then(
          () => 1,
          (e: any) => {
            deps.logger.error(`[email.comunicado] comunicado ${comunicado.id}: ${semEmail(String(e?.message ?? e))}`);
            return 0;
          },
        ),
      ),
    );
    const enviados = resultados.reduce((a: number, b: number) => a + b, 0);
    return { previstos: emails.length, enviados, tetoAtingido };
  } catch (e: any) {
    deps.logger.error(`[email.comunicado] comunicado ${comunicado.id}: ${semEmail(String(e?.message ?? e))}`);
    return nada;
  }
}
