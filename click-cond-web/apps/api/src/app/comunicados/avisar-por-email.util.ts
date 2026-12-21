import type { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { semEmailNoTexto, type MailService } from '../common/mail/mail.service';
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

const semEmail = semEmailNoTexto;

/** Contas lidas no máximo por comunicado antes do sorteio do teto. */
const MAX_CONTAS_LIDAS = 5000;

/**
 * Posição estável e embaralhada da conta para um comunicado (FNV-1a de
 * comunicado:conta). Acima do teto, cada comunicado deixa de fora um grupo
 * diferente, e o mesmo comunicado sempre o mesmo (reprocessar não muda).
 */
export function ordemNoComunicado(idComunicado: number, idUser: number): number {
  let h = 0x811c9dc5;
  for (const ch of `${idComunicado}:${idUser}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Contas que receberiam o push do comunicado (vínculo com unidade do recorte,
 * `notif_comunicados = 1`) mas não têm o app: `Users.fcm_token` nulo ou vazio
 * e nenhum aparelho com token em Users_Devices. Só e-mail válido, sem repetir,
 * até o teto; acima dele, quem fica de fora varia por comunicado (ordemNoComunicado).
 */
export async function destinatariosEmailDoComunicado(
  deps: Pick<DepsEmail, 'prisma' | 'logger'>,
  idCondominio: number,
  recorte: RecorteEmail,
  idComunicado = 0,
): Promise<{ emails: string[]; tetoAtingido: boolean }> {
  if (recorte.idsApto && recorte.idsApto.length === 0) return { emails: [], tetoAtingido: false };
  const vinculo = recorte.idsApto
    ? { id_apto: { in: recorte.idsApto }, apartamento: { id_condominio: idCondominio } }
    : { apartamento: { id_condominio: idCondominio } };
  const users = await deps.prisma.users.findMany({
    where: {
      notif_comunicados: 1,
      // Mesmo critério do push (NotificationsService): token vazio não é token.
      OR: [{ fcm_token: null }, { fcm_token: '' }],
      devices: { none: { fcm_token: { not: '' } } },
      email: { not: null },
      apartamentosUsers: { some: vinculo },
      ...(recorte.excluirUserId ? { id: { not: recorte.excluirUserId } } : {}),
    },
    select: { id: true, email: true },
    orderBy: { id: 'asc' },
    take: MAX_CONTAS_LIDAS,
  });
  const ordenados = [...(users as Array<{ id: number; email: string | null }>)].sort(
    (a, b) => ordemNoComunicado(idComunicado, a.id) - ordemNoComunicado(idComunicado, b.id) || a.id - b.id,
  );
  const vistos = new Set<string>();
  const emails: string[] = [];
  let tetoAtingido = false;
  for (const u of ordenados) {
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
    const { emails, tetoAtingido } = await destinatariosEmailDoComunicado(deps, idCondominio, recorte, comunicado.id);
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
