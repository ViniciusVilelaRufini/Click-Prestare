import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from '../interfone/estado-interfone';
import { ResponsaveisService } from './responsaveis.service';
import { AlarmePlantaoService } from './alarme-plantao.service';

export interface AlertaDePlantao {
  idCondominio: number;
  /** Identifica o fato (ex.: `alarme:panico:device:10`): a mesma chave não avisa de novo dentro da janela. */
  chave: string;
  titulo: string;
  corpo: string;
  dados?: Record<string, string>;
  /** Hora do fato (ex.: o evento do Guarita), para o "Quando" do e-mail; sem ela, `agora`. */
  quando?: Date;
  /**
   * Toca como alarme que acorda, com "Ciente" (pânico, porta violada, voz fora). Sem ele, o aviso
   * comum de sempre (decisão D5: "porta aberta" continua aviso comum).
   */
  alarme?: 'alarme' | 'voz_fora';
  /** O alerta do Guarita que originou o fato (o "Ciente" grava o visto nele). */
  origem?: { tipo: 'guarita_alerta'; id: number };
}

type ResultadoAviso = { avisados: number; motivo?: 'repetido' | 'sem_responsavel' };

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
 * de voz fora do ar. Sem destinatário → `sem_responsavel` (warn). Nunca lança: um alarme que falha no aviso não pode derrubar o registro do evento.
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
    /** O alarme que acorda (cascata com "Ciente"). Sem ele, tudo segue como aviso comum. */
    @Optional() private readonly alarmes?: AlarmePlantaoService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  /**
   * Fachada: os motivos de alarme vão para a cascata (`AlarmePlantaoService.acionar`, que avisa na hora
   * quem tem app antigo); o resto, ou qualquer falha do alarme, segue o aviso comum de hoje. Nunca lança.
   */
  async avisar(e: AlertaDePlantao, agora: Date = new Date(), janelaMs: number = JANELA_PADRAO_PLANTAO_MS): Promise<ResultadoAviso> {
    if (e.alarme && this.alarmes) {
      const r = await this.viaAlarme(e, agora, janelaMs);
      if (r) return r;
    }
    return this.avisarComum(e, agora, janelaMs);
  }

  /** null = o alarme falhou: o chamador cai no aviso comum. */
  private async viaAlarme(e: AlertaDePlantao, agora: Date, janelaMs: number): Promise<ResultadoAviso | null> {
    const chaveJanela = `plantao:${e.idCondominio}:${e.chave}`;
    let pegouJanela = false;
    try {
      // Janela maior que a padrão (voz fora: no máximo 1 por hora) continua sendo a 1ª barreira. Na
      // padrão, o anti-flood da cascata (mesma chave aberta / pós-Ciente) faz esse papel e conta as repetições.
      if (janelaMs > JANELA_PADRAO_PLANTAO_MS) {
        if (!(await adquirirJanela(this.estado, chaveJanela, agora.getTime(), janelaMs))) return { avisados: 0, motivo: 'repetido' };
        pegouJanela = true;
      }
      const d = await this.alarmes!.acionarDetalhado(
        {
          idCondominio: e.idCondominio,
          motivo: e.alarme!,
          chave: e.chave,
          titulo: e.titulo,
          corpo: e.corpo,
          ...(e.origem ? { origem: e.origem } : {}),
          ...(e.quando ? { quando: e.quando } : {}),
        },
        agora,
      );
      const r = d.resultado;
      // R8: só aviso comum e nada saiu (push e e-mail falharam) → devolve a janela de 1 h, como hoje.
      if (r === 'legado' && d.entregues === 0 && pegouJanela) await this.liberarJanela(chaveJanela);
      if (r === 'tocando' || r === 'legado') return { avisados: 1 };
      if (r === 'absorvido') return { avisados: 0, motivo: 'repetido' };
      if (pegouJanela) await this.liberarJanela(chaveJanela);
      if (r === 'sem_responsavel') return { avisados: 0, motivo: 'sem_responsavel' };
      return null;
    } catch (err: any) {
      if (pegouJanela) await this.liberarJanela(chaveJanela);
      this.logger.error(`plantão: alarme "${e.titulo}" (${e.chave}) falhou, vai como aviso comum: ${err?.message ?? err}`);
      return null;
    }
  }

  /** O aviso de hoje: push comum + e-mail a todos os responsáveis de alarmes, com janela de repetição. */
  private async avisarComum(e: AlertaDePlantao, agora: Date, janelaMs: number): Promise<ResultadoAviso> {
    const chaveJanela = `plantao:${e.idCondominio}:${e.chave}`;
    let pegouJanela = false;
    try {
      const lista = await this.responsaveis.daHora(e.idCondominio, 'alarmes', agora);
      // Revisão final F4/F14: alarme não olha Users.interfone_receber (preferência do toque do
      // interfone); estar na lista de alarmes é a adesão. Quem não tem app recebe pelo e-mail.
      const alvos = lista.length
        ? (
            await this.prisma.users.findMany({
              where: { id: { in: lista.map((l) => l.idUser) } },
              select: { id: true, name: true, email: true, fcm_token: true },
            })
          ).filter((u) => !!u.fcm_token || !!(u.email ?? '').trim())
        : [];
      if (alvos.length === 0) {
        this.logger.warn(`plantão: "${e.titulo}" (${e.chave}) sem responsável de alarmes no condomínio ${e.idCondominio}`);
        return { avisados: 0, motivo: 'sem_responsavel' };
      }
      // Dedup compartilhado entre as instâncias: o mesmo pânico em 2 réplicas avisa uma vez. Só depois
      // de haver destinatário (minor da Task 5): sem ninguém, a janela não é gasta.
      if (!(await adquirirJanela(this.estado, chaveJanela, agora.getTime(), janelaMs))) return { avisados: 0, motivo: 'repetido' };
      pegouJanela = true;

      const cond = await this.prisma.condominios.findUnique({ where: { id: e.idCondominio }, select: { nome: true } });
      const nomeCond = String(cond?.nome ?? '').replace(/\s+/g, ' ').trim();
      const quando = FMT_QUANDO.format(e.quando ?? agora).replace(', ', ' ');
      const titulo = `${e.titulo}${nomeCond ? ` — ${nomeCond}` : ''}`;
      const dados = { type: 'plantao_alerta', id_condominio: String(e.idCondominio), ...(e.dados ?? {}) };

      let entregues = 0;
      const envios: Promise<unknown>[] = [];
      const tokens = new Set(alvos.map((u) => u.fcm_token).filter((t): t is string => !!t));
      for (const token of tokens) {
        envios.push(
          Promise.resolve()
            .then(() => this.notifications.sendPushNotification(token, titulo, e.corpo, dados))
            // null = Firebase desligado ou token morto: não foi entregue (mesma regra do alerta da IA).
            .then((id) => {
              if (id != null) entregues++;
            })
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
            .then(() => entregues++)
            .catch((err) => this.logger.warn(`plantão: e-mail ao usuário #${u.id} falhou (${e.chave}): ${err?.message ?? err}`)),
        );
      }
      await Promise.all(envios);
      if (entregues === 0) {
        // Nada saiu: devolve a janela para o próximo alarme do mesmo aparelho poder avisar.
        await this.liberarJanela(chaveJanela);
        this.logger.error(`plantão: "${e.titulo}" (${e.chave}) não chegou a ninguém no condomínio ${e.idCondominio} (push e e-mail falharam)`);
        return { avisados: 0 };
      }
      this.logger.log(`plantão: "${e.titulo}" (${e.chave}) avisado a ${alvos.length} responsável(is) do condomínio ${e.idCondominio}`);
      return { avisados: alvos.length };
    } catch (err: any) {
      if (pegouJanela) await this.liberarJanela(chaveJanela);
      this.logger.error(`plantão: aviso "${e.titulo}" (${e.chave}) falhou: ${err?.message ?? err}`);
      return { avisados: 0 };
    }
  }

  private async liberarJanela(chave: string): Promise<void> {
    await this.estado.remover(chave).catch((err) => this.logger.warn(`plantão: janela ${chave} não liberada: ${err?.message ?? err}`));
  }
}
