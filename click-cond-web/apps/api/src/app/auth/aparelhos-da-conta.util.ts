/**
 * Seg-pessoas (11/12): apaga os aparelhos (Users_Devices: FCM, VoIP, card ao vivo) da conta. Chamado na troca e
 * na redefinição de senha — o celular perdido deixa de receber o push do interfone e o card ao vivo com nome/foto
 * do visitante. O aparelho em uso registra o token de novo ao abrir o app. Nunca lança.
 */
export async function apagarAparelhosDaConta(
  prisma: { users_Devices?: { deleteMany: (a: any) => Promise<{ count?: number } | unknown> } },
  idUser: number,
  logger?: { warn: (m: string) => void },
  /** Token FCM do aparelho que pediu a troca: fica (o próprio celular segue recebendo push). */
  manterToken?: string | null,
): Promise<void> {
  if (!idUser || typeof prisma.users_Devices?.deleteMany !== 'function') return;
  const manter = typeof manterToken === 'string' && manterToken.trim() ? manterToken.trim() : null;
  try {
    await prisma.users_Devices.deleteMany({
      where: manter ? { id_user: Number(idUser), fcm_token: { not: manter } } : { id_user: Number(idUser) },
    });
  } catch (e: any) {
    logger?.warn(`Aparelhos da conta ${idUser} não foram apagados: ${e?.message ?? e}`);
  }
}
