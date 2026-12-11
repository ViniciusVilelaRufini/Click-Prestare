import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { executarComLock } from '../common/lock-distribuido';
import { hojeBrasilia } from '../common/hora-brasilia.util';
import { vinculoVigente } from '../facial/lpr-vinculo.util';
import { RevogarAcessosDoMoradorService } from './revogar-acessos-do-morador.service';

/** Depois disto a pendência para de ser tentada (fica no banco para a revisão manual). */
export const MAX_TENTATIVAS_REVOGACAO = 48;
const LOTE = 200;

/** "YYYY-MM-DD" de uma coluna DATE (o Prisma devolve meia-noite UTC). */
function dia(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

/**
 * F5 (11/12) — rede de segurança da revogação de acessos do morador que saiu da unidade.
 *
 *  - Retentativa: `RevogarAcessosDoMoradorService.revogarUnidadesPerdidas` grava em `Revogacoes_Pendentes`
 *    quando falha; o tick horário refaz.
 *  - Vínculo VENCIDO (`Apartamentos_Users.vencimento` < hoje, o inquilino cujo contrato acabou): o tick
 *    grava UMA linha por (conta, unidade, vencimento), chave única, e revoga o que a conta cadastrou para
 *    aquela unidade (visitas, vagas, convites, veículos, prestadores). Renovar o vencimento e vencer de
 *    novo gera outra chave (outra revogação). Audita cada vínculo vencido tratado.
 *
 * Em qualquer caso a revogação só vale para as unidades em que a conta NÃO tem vínculo vigente agora
 * (renovou ou voltou: nada a fazer).
 */
/** Desligado: o vínculo do morador não depende do vencimento (decisão do dono). */
export const REVOGAR_VINCULO_VENCIDO = false;

@Injectable()
export class RevogacoesPendentesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RevogacoesPendentesService.name);
  private timer?: ReturnType<typeof setTimeout>;
  private intervalo?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly revogador: RevogarAcessosDoMoradorService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    const tick = () =>
      void executarComLock(this.prisma, 'moradores:revogacoes-pendentes', () => this.rodarTick(), {
        intervaloMinimoMs: 55 * 60 * 1000,
      });
    this.timer = setTimeout(tick, 7 * 60 * 1000);
    this.intervalo = setInterval(tick, 60 * 60 * 1000);
    this.intervalo.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
    if (this.intervalo) clearInterval(this.intervalo);
  }

  /** true = passada completa. */
  async rodarTick(): Promise<boolean> {
    if (!this.prisma.isConnected) return false;
    try {
      // Vínculo vencido NÃO revoga (decisão do dono: o vínculo não depende do vencimento — em 11/12 havia
      // 35 vínculos "vencidos" de moradores ativos). Ligar só com aval do dono: REVOGAR_VINCULO_VENCIDO.
      if (REVOGAR_VINCULO_VENCIDO) await this.registrarVinculosVencidos();
      await this.processarPendentes();
      return true;
    } catch (err: any) {
      this.logger.error(`[revogacoes-pendentes] tick falhou: ${err?.message ?? err}`);
      return false;
    }
  }

  /** Grava (uma vez por chave) os vínculos vencidos e audita os novos. Devolve quantos novos. */
  async registrarVinculosVencidos(agora: Date = new Date()): Promise<number> {
    const p: any = this.prisma;
    const hoje = new Date(`${dia(hojeBrasilia(agora))}T00:00:00.000Z`);
    const vencidos: Array<{ id_user: number; id_apto: number; vencimento: Date; apartamento?: { id_condominio: number } | null }> =
      await p.apartamentos_Users.findMany({
        where: { vencimento: { lt: hoje } },
        select: { id_user: true, id_apto: true, vencimento: true, apartamento: { select: { id_condominio: true } } },
      });
    if (!vencidos.length) return 0;
    const linhas = vencidos
      .filter((v) => v.apartamento?.id_condominio != null)
      .map((v) => ({
        chave: `vencido:${v.id_user}:${v.id_apto}:${dia(v.vencimento)}`,
        tipo: 'vencido',
        id_user: Number(v.id_user),
        id_condominio: Number(v.apartamento!.id_condominio),
        aptos: String(v.id_apto),
        origem: `vínculo vencido em ${dia(v.vencimento)}`,
      }));
    const existentes = new Set<string>(
      ((await p.revogacoes_Pendentes.findMany({
        where: { chave: { in: linhas.map((l) => l.chave) } },
        select: { chave: true },
      })) ?? []).map((r: any) => r.chave),
    );
    let novos = 0;
    for (const l of linhas) {
      if (existentes.has(l.chave)) continue;
      try {
        await p.revogacoes_Pendentes.create({ data: l });
      } catch (err: any) {
        // Corrida com outra instância (chave única): já registrado, segue.
        if (err?.code === 'P2002') continue;
        throw err;
      }
      novos++;
      await this.auditoria
        ?.registrar({
          id_condominio: l.id_condominio,
          usuario_nome: 'Sistema',
          autor_tipo: 'sistema',
          acao: 'VINCULO_VENCIDO_REVOGACAO',
          modulo: 'moradores',
          entidade_id: l.id_user,
          descricao: `Vínculo da conta com a unidade venceu (${l.origem}): acessos cadastrados por ela para a unidade serão revogados.`,
          detalhes: { id_user: l.id_user, id_apto: Number(l.aptos), chave: l.chave },
        })
        .catch(() => undefined);
    }
    return novos;
  }

  /** Refaz as pendências (falhas e vencidos). Devolve quantas concluiu. */
  async processarPendentes(): Promise<number> {
    const p: any = this.prisma;
    const pendentes: any[] = await p.revogacoes_Pendentes.findMany({
      where: { status: 'pendente', tentativas: { lt: MAX_TENTATIVAS_REVOGACAO } },
      orderBy: { id: 'asc' },
      take: LOTE,
    });
    let feitas = 0;
    for (const r of pendentes) {
      try {
        await this.processar(r);
        await p.revogacoes_Pendentes.update({ where: { id: r.id }, data: { status: 'feito', feito_em: new Date() } });
        feitas++;
      } catch (err: any) {
        this.logger.warn(`[revogacoes-pendentes] pendência ${r.id} (conta ${r.id_user}): ${err?.message ?? err}`);
        await p.revogacoes_Pendentes
          .update({
            where: { id: r.id },
            data: { tentativas: { increment: 1 }, ultimo_erro: String(err?.message ?? err).slice(0, 500) },
          })
          .catch(() => undefined);
      }
    }
    return feitas;
  }

  /** Revoga nas unidades da pendência em que a conta não tem vínculo vigente agora. Lança em falha. */
  private async processar(r: { id_user: number; id_condominio: number; aptos: string; origem: string }) {
    const aptos = String(r.aptos ?? '')
      .split(',')
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0);
    if (!aptos.length) return;
    const vinculos: Array<{ id_apto: number; vencimento: Date | null }> = await (this.prisma as any).apartamentos_Users.findMany({
      where: { id_user: r.id_user, id_apto: { in: aptos } },
      select: { id_apto: true, vencimento: true },
    });
    const alvo = aptos.filter((a) => !vinculos.some((v) => Number(v.id_apto) === a && vinculoVigente(v)));
    if (!alvo.length) return;
    const plano = await this.revogador.coletar(
      r.id_user,
      alvo.map((idApto) => ({ idApto, idCondominio: r.id_condominio })),
    );
    await this.revogador.aplicar(plano, r.origem);
  }
}
