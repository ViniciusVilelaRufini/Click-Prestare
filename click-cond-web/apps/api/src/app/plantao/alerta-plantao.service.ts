import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from '../interfone/estado-interfone';
import { ResponsaveisService } from './responsaveis.service';

export interface AlertaDePlantao {
  idCondominio: number;
  /** Identifica o fato (ex.: `alarme:panico:device:10`): a mesma chave não avisa de novo dentro da janela. */
  chave: string;
  titulo: string;
  corpo: string;
  dados?: Record<string, string>;
}

export const JANELA_PADRAO_PLANTAO_MS = 10 * 60_000;

const FMT_QUANDO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * Avisa os responsáveis de plantão (motivo "alarmes") por push e e-mail: alarme do Guarita, central
 * de voz fora do ar. Nunca lança: um alarme que falha no aviso não pode derrubar o registro do evento.
 */
@Injectable()
export class AlertaPlantaoService {
  private readonly logger = new Logger(AlertaPlantaoService.name);
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly responsaveis: ResponsaveisService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  async avisar(
    e: AlertaDePlantao,
    agora: Date = new Date(),
    janelaMs: number = JANELA_PADRAO_PLANTAO_MS,
  ): Promise<{ avisados: number; motivo?: 'repetido' | 'sem_responsavel' }> {
    try {
      // Dedup compartilhado entre as instâncias: o mesmo pânico em 2 réplicas avisa uma vez.
      const livre = await adquirirJanela(this.estado, `plantao:${e.idCondominio}:${e.chave}`, agora.getTime(), janelaMs);
      if (!livre) return { avisados: 0, motivo: 'repetido' };

      const lista = await this.responsaveis.daHora(e.idCondominio, 'alarmes', agora);
      if (lista.length === 0) {
        this.logger.warn(`plantão: "${e.titulo}" (${e.chave}) sem responsável de alarmes no condomínio ${e.idCondominio}`);
        return { avisados: 0, motivo: 'sem_responsavel' };
      }
      const users = await this.prisma.users.findMany({
        where: { id: { in: lista.map((l) => l.idUser) } },
        select: { id: true, name: true, email: true, fcm_token: true, interfone_receber: true },
      });
      // Quem desligou os avisos do app não é chamado por alarme (só emergência ignora a preferência).
      const alvos = users.filter((u) => u.interfone_receber !== 0);
      const cond = await this.prisma.condominios.findUnique({ where: { id: e.idCondominio }, select: { nome: true } });
      const nomeCond = String(cond?.nome ?? '').replace(/\s+/g, ' ').trim();
      const quando = FMT_QUANDO.format(agora).replace(', ', ' ');
      const titulo = `${e.titulo}${nomeCond ? ` — ${nomeCond}` : ''}`;
      const dados = { type: 'plantao_alerta', id_condominio: String(e.idCondominio), ...(e.dados ?? {}) };

      const envios: Promise<unknown>[] = [];
      const tokens = new Set(alvos.map((u) => u.fcm_token).filter((t): t is string => !!t));
      for (const token of tokens) {
        envios.push(
          Promise.resolve()
            .then(() => this.notifications.sendPushNotification(token, titulo, e.corpo, dados))
            .catch((err) => this.logger.warn(`plantão: push falhou (${e.chave}): ${err?.message ?? err}`)),
        );
      }
      const vistos = new Set<string>();
      for (const u of alvos) {
        const destino = (u.email ?? '').trim();
        if (!destino || vistos.has(destino.toLowerCase())) continue;
        vistos.add(destino.toLowerCase());
        envios.push(
          Promise.resolve()
            .then(() => this.mail.sendAlertaPlantao(destino, u.name?.trim() || 'responsável', nomeCond, e.titulo, e.corpo, quando))
            .catch((err) => this.logger.warn(`plantão: e-mail ao usuário #${u.id} falhou (${e.chave}): ${err?.message ?? err}`)),
        );
      }
      await Promise.all(envios);
      this.logger.log(`plantão: "${e.titulo}" (${e.chave}) avisado a ${alvos.length} responsável(is) do condomínio ${e.idCondominio}`);
      return { avisados: alvos.length };
    } catch (err: any) {
      this.logger.error(`plantão: aviso "${e.titulo}" (${e.chave}) falhou: ${err?.message ?? err}`);
      return { avisados: 0 };
    }
  }
}
