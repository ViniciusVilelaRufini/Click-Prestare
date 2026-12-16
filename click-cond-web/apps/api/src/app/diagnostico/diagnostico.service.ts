import { ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { executarComLock } from '../common/lock-distribuido';
import { RETENCAO_SUPORTE_DIAS } from '../common/retencao-suporte';
// Catálogo puro (sem Nest): o passo a passo "só síndico" vale também para a correção de guia.
import { roteiroPorId } from '../suporte-ia/roteiros';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, CorrecaoPublica, Execucao, Ficha, ResultadoFicha,
} from './diagnostico.tipos';

const TETO_FICHA_MS = 30_000;
const VALIDADE_CORRECAO_MS = 15 * 60_000;
const TEXTO_EXPIROU = 'Essa correção expirou; peça o diagnóstico de novo.';
const DIA_MS = 86_400_000;

interface EntradaCorrecao {
  idExecucao: string;
  idCondominio: number;
  alvo: Alvo;
  oferecida: CorrecaoOferecida;
  publica: CorrecaoPublica;
  /** Todas as correções da execução (para regravar o JSON da linha). */
  todas: CorrecaoPublica[];
  venceEm: number;
}

@Injectable()
export class DiagnosticoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiagnosticoService.name);
  private readonly fichas = new Map<string, Ficha>();
  /** Por processo (o EB roda uma instância): id desconhecido após reinício = expirou. */
  private readonly correcoes = new Map<string, EntradaCorrecao>();
  private readonly emAndamento = new Set<string>();
  private timers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(private readonly prisma: PrismaService, private readonly auditoria: AuditoriaService) {}

  /**
   * Retenção (mesmo prazo e mesmo agendamento das conversas de suporte): warm-up de 3 min + tick de 1 h; o
   * intervaloMinimoMs persistido garante 1 execução a cada 6 h no cluster.
   */
  onModuleInit(): void {
    const limpar = () =>
      void executarComLock(this.prisma as any, 'diagnostico-execucoes:limpar', async () => { await this.limparAntigas(); }, { intervaloMinimoMs: 6 * 3600_000 });
    const t1 = setTimeout(limpar, 3 * 60_000);
    const t2 = setInterval(limpar, 3600_000);
    (t1 as any)?.unref?.();
    (t2 as any)?.unref?.();
    this.timers = [t1, t2];
  }

  onModuleDestroy(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers = [];
  }

  /** Apaga execuções criadas antes do prazo de retenção (RETENCAO_SUPORTE_DIAS). */
  async limparAntigas(agora = new Date()): Promise<number> {
    const r = await this.prisma.diagnostico_Execucoes.deleteMany({
      where: { criada_em: { lt: new Date(agora.getTime() - RETENCAO_SUPORTE_DIAS * DIA_MS) } },
    });
    return r.count;
  }

  registrar(f: Ficha): void {
    this.fichas.set(f.id, f);
  }

  async executar(ficha: string, ctx: ContextoFicha, alvo: Alvo): Promise<Execucao> {
    const inicio = Date.now();
    this.limparVencidas(inicio);
    const f = this.fichas.get(ficha);
    let resultado: ResultadoFicha;
    if (!f) {
      resultado = semFicha(`Ficha '${ficha}' não existe.`);
    } else if (!f.alvos.includes(alvo.tipo)) {
      resultado = semFicha(`A ficha '${ficha}' não atende o alvo '${alvo.tipo}'.`);
    } else {
      resultado = await this.conferirComTeto(f, ctx, alvo);
    }

    // A ficha pode ter diagnosticado outro cadastro que o pedido (visitante → pessoa): vale o que foi diagnosticado.
    if (resultado.alvo) alvo = resultado.alvo;
    const id = randomBytes(16).toString('hex');
    const venceEm = inicio + VALIDADE_CORRECAO_MS;
    const publicas: CorrecaoPublica[] = [];
    const entradas: EntradaCorrecao[] = [];
    for (const c of resultado.correcoes ?? []) {
      const publica: CorrecaoPublica = {
        id: `${id}.${c.codigo}`,
        codigo: c.codigo,
        titulo: c.titulo,
        autonomia: c.autonomia,
        // Guia de tela do síndico: o porteiro não tem a tela, então a correção é "só síndico" também.
        soSindico: !!c.soSindico || (c.autonomia === 'guia' && !!c.roteiroId && !!roteiroPorId(c.roteiroId)?.soSindico),
        ...(c.roteiroId ? { roteiroId: c.roteiroId } : {}),
        estado: 'oferecida',
      };
      publicas.push(publica);
      entradas.push({ idExecucao: id, idCondominio: ctx.idCondominio, alvo, oferecida: c, publica, todas: publicas, venceEm });
    }
    const duracaoMs = Date.now() - inicio;
    const execucao: Execucao = {
      id,
      ficha,
      rotulo: resultado.rotulo,
      verificacoes: resultado.verificacoes,
      achados: resultado.achados,
      correcoes: publicas,
      duracaoMs,
    };

    await this.prisma.diagnostico_Execucoes.create({
      data: {
        id,
        id_condominio: ctx.idCondominio,
        ficha,
        alvo_tipo: alvo.tipo,
        alvo_id: alvo.id,
        alvo_rotulo: (resultado.rotulo ?? '').slice(0, 160),
        solicitante_tipo: ctx.quem.tipo,
        solicitante_id: ctx.quem.id,
        id_conversa: ctx.idConversa ?? null,
        // Só o resumo: o detalhe técnico (erro do aparelho etc.) fica na mensagem do chat, não no banco.
        verificacoes: JSON.stringify(
          execucao.verificacoes.map((v) => ({ codigo: v.codigo, titulo: v.titulo, estado: v.estado, texto: v.texto })),
        ),
        achados: JSON.stringify(execucao.achados),
        correcoes: JSON.stringify(publicas),
        duracao_ms: duracaoMs,
      },
    });
    for (const e of entradas) this.correcoes.set(e.publica.id, e);
    return execucao;
  }

  async corrigir(
    idCorrecao: string,
    ctx: ContextoFicha,
  ): Promise<{ ok: boolean; texto: string; estado: CorrecaoPublica['estado'] }> {
    const agora = Date.now();
    const e = this.correcoes.get(idCorrecao);
    if (!e || e.venceEm < agora) {
      if (e) this.correcoes.delete(idCorrecao);
      return { ok: false, texto: TEXTO_EXPIROU, estado: 'falhou' };
    }
    if (e.idCondominio !== ctx.idCondominio) throw new ForbiddenException('Correção de outro condomínio.');
    const tipoQuem = ctx.quem.tipo;
    if (e.publica.soSindico && tipoQuem !== 'sindico' && tipoQuem !== 'operadora') {
      throw new ForbiddenException('Só o síndico pode confirmar essa correção.');
    }
    if (e.publica.autonomia === 'confirmar' && !['porteiro', 'sindico', 'operadora'].includes(tipoQuem)) {
      throw new ForbiddenException('Essa correção precisa de confirmação de uma pessoa.');
    }
    if (e.publica.estado === 'aplicada') {
      return { ok: true, texto: e.publica.texto ?? 'Essa correção já foi aplicada.', estado: 'aplicada' };
    }
    const { autonomia } = e.publica;
    if (autonomia === 'guia' || autonomia === 'escalar' || !e.oferecida.executar) {
      return { ok: false, texto: 'Essa correção não é aplicada automaticamente.', estado: e.publica.estado };
    }
    if (this.emAndamento.has(idCorrecao)) {
      return { ok: false, texto: 'Essa correção já está em andamento.', estado: e.publica.estado };
    }
    this.emAndamento.add(idCorrecao);
    try {
      let r: { ok: boolean; texto: string };
      try {
        r = await e.oferecida.executar(ctx.quem);
      } catch (err: any) {
        this.logger.warn(`Correção ${idCorrecao} lançou: ${err?.message ?? err}`);
        r = { ok: false, texto: 'Não consegui aplicar a correção.' };
      }
      e.publica.estado = r.ok ? 'aplicada' : 'falhou';
      e.publica.texto = r.texto;
      await this.prisma.diagnostico_Execucoes
        .updateMany({
          where: { id: e.idExecucao, id_condominio: e.idCondominio },
          data: { correcoes: JSON.stringify(e.todas) },
        })
        .catch((err: any) => this.logger.warn(`Falha ao gravar correções de ${e.idExecucao}: ${err?.message ?? err}`));
      try {
        await this.auditoria.registrar({
        id_condominio: e.idCondominio,
        usuario_nome: ctx.quem.nome,
        acao: 'SUPORTE_IA',
        modulo: 'suporte-ia',
        entidade_id: e.alvo.id ?? undefined,
        descricao: `Correção '${e.publica.codigo}' ${r.ok ? 'aplicada' : 'falhou'} (pedida por ${ctx.quem.tipo})`,
        detalhes: { execucao: e.idExecucao, codigo: e.publica.codigo, alvo: e.alvo, quem: ctx.quem, ok: r.ok },
        });
      } catch (err: any) {
        this.logger.warn(`Falha ao auditar correção ${idCorrecao}: ${err?.message ?? err}`);
      }
      return { ok: r.ok, texto: r.texto, estado: e.publica.estado };
    } finally {
      this.emAndamento.delete(idCorrecao);
    }
  }

  /**
   * Correção emitida por uma execução deste condomínio e ainda válida (cópia; null se não existe, venceu ou é
   * de outro condomínio). Só leitura: a IA usa para saber a autonomia e o roteiro antes de agir.
   */
  consultar(idCorrecao: string, idCondominio: number): CorrecaoPublica | null {
    const e = this.correcoes.get(idCorrecao);
    if (!e || e.venceEm < Date.now() || e.idCondominio !== idCondominio) return null;
    return { ...e.publica };
  }

  /** A execução existe, é deste condomínio e foi feita nesta conversa (o id da correção é `${idExecucao}.${codigo}`). */
  async execucaoDaConversa(idExecucao: string, idCondominio: number, idConversa: number): Promise<boolean> {
    const linha = await this.prisma.diagnostico_Execucoes.findFirst({
      where: { id: idExecucao, id_condominio: idCondominio, id_conversa: idConversa },
      select: { id: true },
    });
    return !!linha;
  }

  /**
   * Estado atual das execuções (só leitura, uma consulta): correções com estado/texto de agora e o "Resolveu?".
   * Só linhas do condomínio informado; id sem linha não aparece no resultado.
   */
  async estadosAtuais(
    ids: string[],
    idCondominio: number,
  ): Promise<Map<string, { correcoes: CorrecaoPublica[]; resolveu: boolean | null }>> {
    const saida = new Map<string, { correcoes: CorrecaoPublica[]; resolveu: boolean | null }>();
    const unicos = [...new Set(ids.filter((i) => typeof i === 'string' && i))];
    if (!unicos.length) return saida;
    const linhas: any[] = await this.prisma.diagnostico_Execucoes.findMany({
      where: { id: { in: unicos }, id_condominio: idCondominio },
      select: { id: true, correcoes: true, resolveu: true },
    });
    for (const l of linhas) {
      let correcoes: CorrecaoPublica[] = [];
      try {
        const j = typeof l.correcoes === 'string' ? JSON.parse(l.correcoes) : l.correcoes;
        if (Array.isArray(j)) correcoes = j;
      } catch { /* linha ilegível: mantém sem correções */ }
      saida.set(l.id, { correcoes, resolveu: l.resolveu === null || l.resolveu === undefined ? null : !!l.resolveu });
    }
    return saida;
  }

  async marcarResolveu(idExecucao: string, idCondominio: number, resolveu: boolean): Promise<void> {
    await this.prisma.diagnostico_Execucoes.updateMany({
      where: { id: idExecucao, id_condominio: idCondominio },
      data: { resolveu: resolveu ? 1 : 0 },
    });
  }

  private limparVencidas(agora: number): void {
    for (const [k, v] of this.correcoes) if (v.venceEm < agora) this.correcoes.delete(k);
  }

  /** Nunca lança: erro ou estouro de 30 s viram verificação `nao_verificado`. */
  private async conferirComTeto(f: Ficha, ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const teto = new Promise<'teto'>((res) => {
      timer = setTimeout(() => res('teto'), TETO_FICHA_MS);
    });
    try {
      const r = await Promise.race([Promise.resolve().then(() => f.conferir(ctx, alvo)), teto]);
      if (r === 'teto') return semFicha('A verificação demorou demais e foi interrompida.', f.id);
      return {
        ...(r.alvo ? { alvo: r.alvo } : {}),
        rotulo: r.rotulo ?? '',
        verificacoes: r.verificacoes ?? [],
        achados: r.achados ?? [],
        correcoes: r.correcoes ?? [],
      };
    } catch (err: any) {
      this.logger.warn(`Ficha ${f.id} lançou: ${err?.message ?? err}`);
      return semFicha('Não consegui concluir a verificação.', f.id);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

function semFicha(motivo: string, ficha = 'ficha'): ResultadoFicha {
  return {
    rotulo: '',
    verificacoes: [{ codigo: `${ficha}_indisponivel`, titulo: 'Verificação', estado: 'nao_verificado', texto: motivo }],
    achados: [],
    correcoes: [],
  };
}
