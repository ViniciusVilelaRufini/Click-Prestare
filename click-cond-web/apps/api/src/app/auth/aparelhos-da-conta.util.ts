/**
 * Seg-pessoas (11/12): apaga os aparelhos (Users_Devices: FCM, VoIP, card ao vivo) da conta. Chamado na troca e
 * na redefinição de senha — o celular perdido deixa de receber o push do interfone e o card ao vivo com nome/foto
 * do visitante. O aparelho em uso registra o token de novo ao abrir o app. Nunca lança.
 */
export async function apagarAparelhosDaConta(
  prisma: { users_Devices?: { deleteMany: (a: any) => Promise<{ count?: number } | unknown> } },
  idUser: number,
  logger?: { warn: (m: string) => void },
): Promise<void> {
  if (!idUser || typeof prisma.users_Devices?.deleteMany !== 'function') return;
  try {
    await prisma.users_Devices.deleteMany({ where: { id_user: Number(idUser) } });
  } catch (e: any) {
    logger?.warn(`Aparelhos da conta ${idUser} não foram apagados: ${e?.message ?? e}`);
  }
}
