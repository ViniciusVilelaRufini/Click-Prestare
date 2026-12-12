import { Logger } from '@nestjs/common';

const logger = new Logger('SessaoVersao');

/**
 * F8 (11/12): carimba no token do app a versão da sessão do usuário (Users.sessao_versao). A JwtStrategy recusa o
 * token cujo `sv` diverge do banco — é assim que "Sair de todos os aparelhos", a troca de senha e a perda da última
 * unidade derrubam os tokens de 365 dias. Falha ao ler: emite sem `sv` (vale só enquanto a versão for 0).
 */
export async function carimbarVersaoSessao<T extends Record<string, any>>(prisma: any, payload: T): Promise<T> {
  const idUser = Number(payload?.user?.id ?? payload?.sub);
  if (!idUser) return payload;
  try {
    const u = await prisma.users.findUnique({ where: { id: idUser }, select: { sessao_versao: true } });
    if (u) return { ...payload, sv: Number(u.sessao_versao ?? 0) };
  } catch (e: any) {
    logger.warn(`Não foi possível ler a versão da sessão do usuário ${idUser}: ${e?.message ?? e}`);
  }
  return payload;
}

/** Sobe a versão da sessão: todo token do app emitido antes deixa de valer. Devolve a versão nova (ou null). */
export async function subirVersaoSessao(prisma: any, idUser: number): Promise<number | null> {
  if (!Number(idUser)) return null;
  const u = await prisma.users.update({
    where: { id: Number(idUser) },
    data: { sessao_versao: { increment: 1 } },
    select: { sessao_versao: true },
  });
  return Number(u?.sessao_versao ?? 0);
}
