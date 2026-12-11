import type { Logger } from '@nestjs/common';
import type { AlertaPlantaoService } from '../plantao/alerta-plantao.service';
import type { RealtimeGateway } from '../realtime/realtime.gateway';

/**
 * Alertas de segurança do Guarita decididos pelo dono (11/12, prof-5 N6). Nomes curtos, minúsculos, sem
 * acento, como os de `TIPOS_ALERTA` (guarita-eventos.service).
 */
export const TIPOS_ALERTA_SEGURANCA = {
  /** (a) TAG/cartão cadastrado pelo código digitado, não lido no aparelho. */
  tagDigitada: 'tag_digitada',
  /** (b) O mesmo serial abriu em dois receptores diferentes em menos de 30 s. */
  possivelClone: 'possivel_clone',
} as const;

export interface AlertaSegurancaGuarita {
  tipo: string;
  /** Título do aviso de plantão. */
  titulo: string;
  /** Texto do alerta (console e plantão). Nunca nome de pessoa, unidade ou placa. */
  descricao: string;
  /** Chave do fato no plantão: a mesma não avisa de novo dentro da janela do AlertaPlantaoService. */
  chave: string;
  /** Só para o banco (Guarita_Alertas.dados): o console não mostra. */
  dados?: Record<string, unknown>;
  quando?: Date;
}

export interface DepsAlertaSeguranca {
  prisma: any;
  logger: Logger;
  realtime?: RealtimeGateway;
  plantao?: AlertaPlantaoService;
}

/**
 * Grava o alerta (Guarita_Alertas, aparece na lista do console), avisa o console ao vivo (`alerta:novo`,
 * e a central se contratada) e o plantão (aviso comum, não alarme que acorda). Nunca lança: o cadastro
 * ou o evento que originou o alerta não pode falhar por causa dele.
 */
export async function registrarAlertaSegurancaGuarita(
  deps: DepsAlertaSeguranca,
  device: { id: number; id_condominio: number },
  a: AlertaSegurancaGuarita,
): Promise<number | null> {
  let alerta: { id: number; id_condominio: number; tipo: string; descricao: string; created_at: Date } | null = null;
  try {
    alerta = await deps.prisma.guarita_Alertas.create({
      data: {
        id_condominio: device.id_condominio,
        id_device: device.id,
        tipo: a.tipo,
        descricao: a.descricao.slice(0, 255),
        dados: JSON.stringify(a.dados ?? {}),
      },
    });
  } catch (e: any) {
    deps.logger.warn(`Guarita: alerta ${a.tipo} não gravado: ${e?.message ?? e}`);
  }
  if (alerta && deps.realtime) {
    try {
      const cond = await deps.prisma.condominios.findUnique({
        where: { id: device.id_condominio },
        select: { nome: true, central_contratada: true },
      });
      const dados = {
        id: alerta.id,
        id_condominio: alerta.id_condominio,
        condominio: cond?.nome ?? '',
        tipo: alerta.tipo,
        descricao: alerta.descricao,
        created_at: alerta.created_at,
      };
      deps.realtime.emitirPortaria(device.id_condominio, 'alerta:novo', dados);
      if (cond?.central_contratada === 1) deps.realtime.emitirCentral('alerta:novo', dados);
    } catch (e: any) {
      deps.logger.warn(`Guarita: aviso ao vivo do alerta ${a.tipo} falhou: ${e?.message ?? e}`);
    }
  }
  if (deps.plantao) {
    try {
      await deps.plantao.avisar({
        idCondominio: device.id_condominio,
        chave: a.chave,
        titulo: a.titulo,
        corpo: a.descricao,
        ...(a.quando ? { quando: a.quando } : {}),
        ...(alerta ? { origem: { tipo: 'guarita_alerta' as const, id: alerta.id } } : {}),
      });
    } catch (e: any) {
      deps.logger.warn(`Guarita: aviso de plantão do alerta ${a.tipo} falhou: ${e?.message ?? e}`);
    }
  } else {
    deps.logger.warn(`Guarita: plantão indisponível, alerta ${a.tipo} só no console`);
  }
  return alerta?.id ?? null;
}
