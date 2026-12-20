import type { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { limitarConcorrencia } from '../common/limitar-concorrencia';
import { maiorVinculo } from '../common/tipo-vinculo.util';

/**
 * Pushes em voo ao mesmo tempo (por instância, somando todos os avisos em
 * andamento). Antes era um await por morador: num condomínio de 500 unidades
 * levava minutos, e um deploy no meio deixava parte sem aviso. A fila é longa
 * de propósito: o aviso de um condomínio inteiro entra de uma vez.
 */
const limitarPushAvisos = limitarConcorrencia('push-avisos-condominio', 5, {
  filaMaxima: 20_000,
  esperaMaximaMs: 15 * 60 * 1000,
});

/**
 * Push para os moradores do condomínio que deixaram ligada a preferência de
 * avisos do condomínio (`notif_comunicados`). É o mesmo envio do "Novo
 * comunicado", usado também ao convocar assembleia, abrir enquete e publicar
 * ATA.
 *
 * Nunca lança: o chamador grava primeiro e chama isto depois, sem esperar
 * (`void`). Falha no FCM ou na consulta só vai para o log — a gravação fica.
 * Devolve quantos pushes saíram sem erro (o lembrete do comunicado mostra o número).
 */
export async function avisarMoradoresDoCondominio(
  deps: { prisma: PrismaService; notifications?: NotificationsService | null; logger: Logger },
  idCondominio: number,
  aviso: {
    titulo: string;
    corpo: string;
    data: Record<string, string>;
    /** Users.id de quem publicou: não é avisado do que ele mesmo fez. */
    excluirUserId?: number | null;
    /** Só quem tem vínculo de proprietário (enquete/pauta em que inquilino e membro não votam). */
    somenteProprietarios?: boolean;
    /**
     * Comunicado por bloco ou unidade: só contas com vínculo numa destas
     * unidades (Apartamentos.id). Ausente = condomínio inteiro, como sempre.
     */
    idsApto?: number[];
  },
): Promise<number> {
  if (!deps.notifications) return 0;
  if (aviso.idsApto && aviso.idsApto.length === 0) return 0;
  try {
    // Morador atual = vínculo com uma unidade do condomínio (Apartamentos_Users,
    // o mesmo critério do assertCondominio). A linha em Moradores sobrevive à
    // exclusão da unidade (só perde bloco/apto), e o ex-morador seguia avisado.
    const vinculo = aviso.idsApto
      ? { id_apto: { in: aviso.idsApto }, apartamento: { id_condominio: idCondominio } }
      : { apartamento: { id_condominio: idCondominio } };
    const users = await deps.prisma.users.findMany({
      where: {
        notif_comunicados: 1,
        fcm_token: { not: null },
        apartamentosUsers: { some: vinculo },
        ...(aviso.excluirUserId ? { id: { not: aviso.excluirUserId } } : {}),
      },
      select: {
        fcm_token: true,
        ...(aviso.somenteProprietarios
          ? { apartamentosUsers: { where: vinculo, select: { tipo: true } } }
          : {}),
      },
    });
    // Mesmo critério de voto: o vínculo mais alto da conta no condomínio.
    const destinatarios = aviso.somenteProprietarios
      ? users.filter((u: any) => maiorVinculo((u.apartamentosUsers ?? []).map((v: any) => v.tipo)) === 'proprietario')
      : users;
    const notifications = deps.notifications;
    // id_condominio no data: o app abre o detalhe no condomínio certo quando
    // o push chega com o app fechado (ou noutro condomínio).
    const data = { ...aviso.data, id_condominio: String(idCondominio) };
    const enviados = await Promise.all(
      destinatarios.map((u) =>
        limitarPushAvisos(() => notifications.sendPushNotification(u.fcm_token!, aviso.titulo, aviso.corpo, data)).then(
          () => 1,
          (e: any) => {
            deps.logger.error(`[push.${aviso.data['type'] ?? 'aviso'}] ${e?.message ?? e}`);
            return 0;
          },
        ),
      ),
    );
    return enviados.reduce((a: number, b: number) => a + b, 0);
  } catch (e: any) {
    deps.logger.error(`[push.${aviso.data['type'] ?? 'aviso'}] ${e?.message ?? e}`);
    return 0;
  }
}
