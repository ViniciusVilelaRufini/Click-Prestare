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

type DepsAviso = { prisma: PrismaService; notifications?: NotificationsService | null; logger: Logger };

export interface AvisoMoradores {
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
}

/**
 * Contas que recebem o aviso: vínculo com unidade do condomínio (ou com uma
 * de `idsApto`), preferência `notif_comunicados` ligada e token de push.
 * Lança se a consulta falhar (quem chama decide).
 */
export async function destinatariosDoAviso(
  deps: DepsAviso,
  idCondominio: number,
  aviso: Omit<AvisoMoradores, 'titulo' | 'corpo' | 'data'>,
): Promise<Array<{ fcm_token: string }>> {
  if (aviso.idsApto && aviso.idsApto.length === 0) return [];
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
  const lista = aviso.somenteProprietarios
    ? users.filter((u: any) => maiorVinculo((u.apartamentosUsers ?? []).map((v: any) => v.tipo)) === 'proprietario')
    : users;
  return lista.map((u: any) => ({ fcm_token: u.fcm_token as string }));
}

/**
 * Envia o aviso às contas dadas. Nunca lança. Devolve quantos pushes saíram
 * de fato: retorno nulo (FCM desligado, token sem envio) ou erro não contam.
 */
export async function enviarAvisoMoradores(
  deps: DepsAviso,
  idCondominio: number,
  aviso: Pick<AvisoMoradores, 'titulo' | 'corpo' | 'data'>,
  destinatarios: Array<{ fcm_token: string }>,
): Promise<number> {
  const notifications = deps.notifications;
  if (!notifications) return 0;
  // id_condominio no data: o app abre o detalhe no condomínio certo quando
  // o push chega com o app fechado (ou noutro condomínio).
  const data = { ...aviso.data, id_condominio: String(idCondominio) };
  const enviados = await Promise.all(
    destinatarios.map((u) =>
      limitarPushAvisos(() => notifications.sendPushNotification(u.fcm_token, aviso.titulo, aviso.corpo, data)).then(
        (r: unknown) => (r != null ? 1 : 0),
        (e: any) => {
          deps.logger.error(`[push.${aviso.data['type'] ?? 'aviso'}] ${e?.message ?? e}`);
          return 0;
        },
      ),
    ),
  );
  return enviados.reduce((a: number, b: number) => a + b, 0);
}

/**
 * Push para os moradores do condomínio que deixaram ligada a preferência de
 * avisos do condomínio (`notif_comunicados`). É o mesmo envio do "Novo
 * comunicado", usado também ao convocar assembleia, abrir enquete e publicar
 * ATA.
 *
 * Nunca lança: o chamador grava primeiro e chama isto depois, sem esperar
 * (`void`). Falha no FCM ou na consulta só vai para o log — a gravação fica.
 * Devolve quantos pushes saíram de fato.
 */
export async function avisarMoradoresDoCondominio(
  deps: DepsAviso,
  idCondominio: number,
  aviso: AvisoMoradores,
): Promise<number> {
  if (!deps.notifications) return 0;
  try {
    const destinatarios = await destinatariosDoAviso(deps, idCondominio, aviso);
    return await enviarAvisoMoradores(deps, idCondominio, aviso, destinatarios);
  } catch (e: any) {
    deps.logger.error(`[push.${aviso.data['type'] ?? 'aviso'}] ${e?.message ?? e}`);
    return 0;
  }
}
