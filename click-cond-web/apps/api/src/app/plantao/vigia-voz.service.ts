import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { executarComLock } from '../common/lock-distribuido';
import { lerEstadoCentralVoz } from '../interfone/batimento-voz';
import { condominiosComIa } from '../interfone/ia-portao';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { AlarmePlantaoService } from './alarme-plantao.service';

const VIGIA_A_CADA_MS = 60_000;
/** A central de voz é uma só: o aviso de "fora do ar" sai no máximo 1 vez por hora por condomínio. */
const JANELA_VOZ_FORA_MS = 60 * 60_000;
const CHAVE_VOZ_FORA = 'voz_fora';

/**
 * Vigia o batimento da central de voz: sem sinal por mais de 2 min, os condomínios em que a IA
 * atende portão avisam os responsáveis de plantão (o facial não está atendendo chamadas).
 * Não grava em Guarita_Alertas: lá todo alerta exige um dispositivo.
 */
@Injectable()
export class VigiaVozService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VigiaVozService.name);
  private readonly estado: EstadoCompartilhado;
  private intervalo?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerta: AlertaPlantaoService,
    /** Batimento voltou → cancela o alarme "voz fora" que ainda toca. */
    @Optional() private readonly alarmes?: AlarmePlantaoService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    this.intervalo = setInterval(() => void this.rodada(), VIGIA_A_CADA_MS);
    this.intervalo.unref?.();
  }

  onModuleDestroy() {
    if (this.intervalo) clearInterval(this.intervalo);
  }

  /** Uma checagem; só uma instância roda por vez. Nunca lança. */
  async rodada(): Promise<void> {
    try {
      await executarComLock(this.prisma as any, 'plantao:vigia-voz', async () => void (await this.avisarSeFora(new Date())));
    } catch (e: any) {
      this.logger.warn(`plantão: vigia da voz falhou: ${e?.message ?? e}`);
    }
  }

  async avisarSeFora(agora: Date): Promise<void> {
    // 'desconhecido' (nunca chegou batimento, ou estado fora do ar) não avisa: seria alarme falso.
    const voz = await lerEstadoCentralVoz(this.estado, agora.getTime());
    const ids = [...condominiosComIa()];
    if (voz.estado === 'ok' && this.alarmes) {
      // A causa sumiu: o alarme aberto de "voz fora" para de tocar (fim "voltou ao ar").
      for (const id of ids) await this.alarmes.cancelarPorChave(id, CHAVE_VOZ_FORA, 'A portaria virtual voltou ao ar.');
    }
    if (voz.estado !== 'sem_sinal') return;
    if (ids.length === 0) return;
    const conds = await this.prisma.condominios.findMany({
      where: { id: { in: ids }, central_contratada: 1, ia_portao_ativa: 1, ativo: 1 },
      select: { id: true, nome: true },
    });
    for (const c of conds) {
      await this.alerta.avisar(
        {
          idCondominio: c.id,
          chave: CHAVE_VOZ_FORA,
          alarme: 'voz_fora',
          titulo: 'Portaria virtual fora do ar',
          corpo: 'A central de voz parou de responder. O facial não está atendendo chamadas; os moradores entram por rosto, PIN ou QR.',
        },
        agora,
        JANELA_VOZ_FORA_MS,
      );
    }
  }
}
