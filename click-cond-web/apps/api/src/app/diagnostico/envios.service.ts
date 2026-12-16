import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { comLock } from '../common/lock-distribuido';
import { formatarDataHoraBrasilia, horaMinutoBrasilia } from '../common/hora-brasilia.util';
import { ContextoFicha } from './diagnostico.tipos';

/**
 * Envios a pessoas pedidos pela IA de diagnóstico e confirmados por um humano (entrega 3): push de teste,
 * link de senha, pedido de foto nova, lembrete de biometria e aviso ao síndico. Concentra o teto (R2), o
 * lock por alvo (R3) e o registro em `diagnostico_envios` (R1). Sem nome, e-mail, telefone ou foto na tabela.
 */
export type TipoEnvio = 'push_teste' | 'link_senha' | 'foto_nova' | 'lembrete_biometria' | 'aviso_sindico';
export interface AlvoEnvio { tipo: 'morador' | 'funcionario' | 'usuario' | 'unidade' | 'condominio'; id: number }
export type ResultadoEnvio = 'enviado' | 'sem_aparelho' | 'falhou';

const MIN = 60_000;
const HORA = 60 * MIN;

/** R2: 1 envio por janela, por alvo (no `aviso_sindico`, por `ref` = motivo + unidade). */
export const JANELA_ENVIO_MS: Record<TipoEnvio, number> = {
  push_teste: 10 * MIN,
  link_senha: 15 * MIN,
  foto_nova: 24 * HORA,
  lembrete_biometria: 7 * 24 * HORA,
  aviso_sindico: 6 * HORA,
};

/** R2: no máximo 30 envios a moradores por hora no condomínio, somando os tipos (fora `aviso_sindico`). */
export const TETO_CONDOMINIO_POR_HORA = 30;

/** sha256 hex do valor (aparado) de `foto_pessoa`: o pedido de foto nova vale enquanto a foto for a mesma. */
export const refFoto = (foto: string | null | undefined): string =>
  createHash('sha256').update(String(foto ?? '').trim()).digest('hex');

/** "às HH:MM" no mesmo dia (Brasília) de agora; senão "em DD/MM às HH:MM" (janelas de 24 h e 7 dias). */
export function quandoBrasilia(d: Date, agora: Date = new Date()): string {
  const dia = (x: Date) => formatarDataHoraBrasilia(x).slice(0, 10);
  return dia(d) === dia(agora) ? `às ${horaMinutoBrasilia(d)}` : `em ${dia(d).slice(0, 5)} às ${horaMinutoBrasilia(d)}`;
}

const TEXTO_EM_ANDAMENTO = 'Já está sendo enviado.';
const TEXTO_FALHOU = 'Não consegui enviar agora; tente de novo em instantes.';
const TEXTO_SEM_CONFERIR = 'Não consegui conferir os envios anteriores; tente de novo em instantes.';

interface Bloqueio { texto: string; liberaEm: Date }

@Injectable()
export class EnviosService {
  private readonly logger = new Logger(EnviosService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Quando o próximo envio fica liberado (teto do alvo e do condomínio); null = pode agora. Lança se o banco falhar. */
  async liberadoEm(tipo: TipoEnvio, alvo: AlvoEnvio, idCondominio: number, ref?: string | null): Promise<Date | null> {
    const bloqueios = await this.bloqueios(tipo, alvo, idCondominio, ref);
    if (bloqueios.length === 0) return null;
    return new Date(Math.max(...bloqueios.map((b) => b.liberaEm.getTime())));
  }

  /** Último envio `enviado` ao alvo (ou à `ref`, no aviso) dentro da janela do tipo; null = nenhum. Lança se o banco falhar. */
  async ultimoEnviado(tipo: TipoEnvio, alvo: AlvoEnvio, idCondominio: number, ref?: string | null): Promise<Date | null> {
    const porRef = tipo === 'aviso_sindico' && !!ref;
    const linha = await this.prisma.diagnostico_Envios.findFirst({
      where: {
        id_condominio: idCondominio,
        tipo,
        resultado: 'enviado',
        criado_em: { gte: new Date(Date.now() - JANELA_ENVIO_MS[tipo]) },
        ...(porRef ? { ref: ref! } : { alvo_tipo: alvo.tipo, alvo_id: alvo.id }),
      },
      orderBy: { criado_em: 'desc' },
      select: { criado_em: true },
    });
    return linha?.criado_em ?? null;
  }

  /**
   * "Foto a refazer": o último pedido `foto_nova` enviado ao morador neste condomínio para a foto de agora.
   * Quando a foto muda (app, console, importação), a `ref` deixa de bater e o estado some sozinho.
   */
  async fotoPedida(
    idMorador: number,
    idCondominio: number,
    fotoAtual: string | null | undefined,
  ): Promise<{ pedidaEm: Date; motivo: string | null } | null> {
    const linha = await this.prisma.diagnostico_Envios.findFirst({
      where: {
        id_condominio: idCondominio,
        tipo: 'foto_nova',
        alvo_tipo: 'morador',
        alvo_id: idMorador,
        resultado: 'enviado',
        ref: refFoto(fotoAtual),
      },
      orderBy: { criado_em: 'desc' },
      select: { criado_em: true, motivo: true },
    });
    return linha ? { pedidaEm: linha.criado_em, motivo: linha.motivo ?? null } : null;
  }

  /**
   * Envia sob lock e teto, e registra. Nunca lança.
   * 1. Lock por alvo (sem esperar): ocupado → "Já está sendo enviado."
   * 2. Teto do alvo e do condomínio conferidos de novo: dentro dele, recusa sem chamar `envio`.
   * 3. `envio` que lança vira `falhou`. A linha leva `pedido_por_*` de `ctx.quem`.
   */
  async enviar(
    tipo: TipoEnvio,
    alvo: AlvoEnvio,
    ctx: ContextoFicha,
    envio: () => Promise<{
      resultado: ResultadoEnvio;
      texto: string;
      idUser?: number | null;
      ref?: string | null;
      motivo?: string | null;
    }>,
    ref?: string | null,
  ): Promise<{ ok: boolean; texto: string }> {
    const nomeLock = `diag-envio:${tipo}:${alvo.tipo}:${alvo.id}${tipo === 'aviso_sindico' && ref ? `:${ref}` : ''}`;
    try {
      const r = await comLock(
        this.prisma,
        nomeLock,
        () => this.enviarSobLock(tipo, alvo, ctx, envio, ref),
        { esperaSegundos: 0, duracaoMaximaMs: 2 * MIN },
      );
      return r.obtido ? r.valor : { ok: false, texto: TEXTO_EM_ANDAMENTO };
    } catch (e: any) {
      this.logger.warn(`Envio ${tipo} (${alvo.tipo} ${alvo.id}) falhou: ${e?.message ?? e}`);
      return { ok: false, texto: TEXTO_FALHOU };
    }
  }

  private async enviarSobLock(
    tipo: TipoEnvio,
    alvo: AlvoEnvio,
    ctx: ContextoFicha,
    envio: () => Promise<{ resultado: ResultadoEnvio; texto: string; idUser?: number | null; ref?: string | null; motivo?: string | null }>,
    ref?: string | null,
  ): Promise<{ ok: boolean; texto: string }> {
    let bloqueios: Bloqueio[];
    try {
      bloqueios = await this.bloqueios(tipo, alvo, ctx.idCondominio, ref);
    } catch (e: any) {
      this.logger.warn(`Teto do envio ${tipo} não conferido: ${e?.message ?? e}`);
      return { ok: false, texto: TEXTO_SEM_CONFERIR };
    }
    if (bloqueios.length > 0) {
      // Alvo e condomínio no teto: vale o que libera mais tarde.
      const pior = bloqueios.reduce((a, b) => (b.liberaEm.getTime() > a.liberaEm.getTime() ? b : a));
      return { ok: false, texto: pior.texto };
    }

    let r: { resultado: ResultadoEnvio; texto: string; idUser?: number | null; ref?: string | null; motivo?: string | null };
    try {
      r = await envio();
    } catch (e: any) {
      this.logger.warn(`Envio ${tipo} (${alvo.tipo} ${alvo.id}) lançou: ${e?.message ?? e}`);
      r = { resultado: 'falhou', texto: TEXTO_FALHOU };
    }

    try {
      await this.prisma.diagnostico_Envios.create({
        data: {
          id_condominio: ctx.idCondominio,
          tipo,
          alvo_tipo: alvo.tipo,
          alvo_id: alvo.id,
          id_user: r.idUser ?? null,
          ref: r.ref ?? ref ?? null,
          motivo: r.motivo ?? null,
          resultado: r.resultado,
          pedido_por_tipo: ctx.quem.tipo,
          pedido_por_id: ctx.quem.id ?? null,
        },
      });
    } catch (e: any) {
      this.logger.warn(`Registro do envio ${tipo} (${alvo.tipo} ${alvo.id}) não gravado: ${e?.message ?? e}`);
    }
    return { ok: r.resultado === 'enviado', texto: r.texto };
  }

  /** Tetos que barram o envio agora: o do alvo (ou da `ref`, no aviso) e o do condomínio. Só contam linhas `enviado`. */
  private async bloqueios(tipo: TipoEnvio, alvo: AlvoEnvio, idCondominio: number, ref?: string | null): Promise<Bloqueio[]> {
    const agora = Date.now();
    const out: Bloqueio[] = [];
    const janela = JANELA_ENVIO_MS[tipo];
    const porRef = tipo === 'aviso_sindico' && !!ref;
    const ultimo = await this.prisma.diagnostico_Envios.findFirst({
      where: {
        id_condominio: idCondominio,
        tipo,
        resultado: 'enviado',
        criado_em: { gte: new Date(agora - janela) },
        ...(porRef ? { ref: ref! } : { alvo_tipo: alvo.tipo, alvo_id: alvo.id }),
      },
      orderBy: { criado_em: 'desc' },
      select: { criado_em: true },
    });
    if (ultimo) {
      const liberaEm = new Date(ultimo.criado_em.getTime() + janela);
      out.push({
        liberaEm,
        texto: `Já enviado ${quandoBrasilia(ultimo.criado_em, new Date(agora))}; dá para mandar de novo ${quandoBrasilia(liberaEm, new Date(agora))}.`,
      });
    }
    if (tipo !== 'aviso_sindico') {
      const naHora = await this.prisma.diagnostico_Envios.findMany({
        where: {
          id_condominio: idCondominio,
          resultado: 'enviado',
          tipo: { not: 'aviso_sindico' },
          criado_em: { gte: new Date(agora - HORA) },
        },
        orderBy: { criado_em: 'desc' },
        take: TETO_CONDOMINIO_POR_HORA,
        select: { criado_em: true },
      });
      if (naHora.length >= TETO_CONDOMINIO_POR_HORA) {
        // O teto libera quando o mais antigo dos 30 sai da janela de 1 h.
        const liberaEm = new Date(naHora[naHora.length - 1].criado_em.getTime() + HORA);
        out.push({
          liberaEm,
          texto: `O condomínio já fez ${TETO_CONDOMINIO_POR_HORA} envios na última hora; dá para mandar de novo ${quandoBrasilia(liberaEm, new Date(agora))}.`,
        });
      }
    }
    return out;
  }
}
