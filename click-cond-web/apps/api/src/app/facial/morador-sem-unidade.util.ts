/**
 * Morador "Sem unidade" no condomínio: a linha de Moradores ficou sem bloco/apto (o console escolheu
 * "Sem unidade") e a conta, quando existe, não tem mais vínculo (Apartamentos_Users) com unidade
 * deste condomínio. Esse cadastro não pode ficar com rosto nos terminais: QR, carteira e Guarita já
 * cortam no mesmo evento, e o rosto seguia abrindo o portão sem prazo.
 *
 * Conservador de propósito: só o texto vazio não basta quando há conta com vínculo (cadastro antigo
 * com a unidade só no Apartamentos_Users), e o vínculo sozinho não basta quando a linha ainda aponta
 * uma unidade (cadastro sem conta, ou conta a ser revinculada).
 */
export async function moradorSemUnidade(
  prisma: { apartamentos_Users?: { findFirst: (a: any) => Promise<unknown> } },
  morador: { id_user?: number | null; id_condominio?: number | null; apartamento?: string | null },
): Promise<boolean> {
  if (morador.id_condominio == null) return false;
  if ((morador.apartamento ?? '').trim()) return false;
  if (!morador.id_user) return true;
  if (typeof prisma.apartamentos_Users?.findFirst !== 'function') return false;
  const vinc = await prisma.apartamentos_Users.findFirst({
    where: { id_user: morador.id_user, apartamento: { id_condominio: morador.id_condominio } },
    select: { id_apto: true },
  });
  return !vinc;
}
