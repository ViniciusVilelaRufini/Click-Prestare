import { ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { executarComLock } from '../common/lock-distribuido';
import { RETENCAO_SUPORTE_DIAS } from '../common/retencao-suporte';
// Catálogo puro (sem Nest): o passo a passo "só síndico" vale também para a correção de guia.
import { roteiroPorId } from '../suporte-ia/roteiros';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, CorrecaoPublica, Execucao, Ficha, QuemAge, ResultadoFicha, Verificacao,
  codigoBase, problemasDe,
} from './diagnostico.tipos';
import { comPrazo } from './fichas/ficha-pessoa';

const TETO_FICHA_MS = 30_000;
const VALIDADE_CORRECAO_MS = 15 * 60_000;
const TEXTO_EXPIROU = 'Essa correção expirou; peça o diagnóstico de novo.';
const TEXTO_MUDOU = 'A situação mudou; peça o diagnóstico de novo.';
/** I1 (20/12): correção com texto de confirmação pedida sem a caixa (aba antiga do console, CRM antigo). */
export const TEXTO_PRECISA_CONFIRMAR = 'Recarregue a página (F5) e tente de novo — essa ação precisa de confirmação.';
/** Folga para relógio do banco um pouco à frente do da API (criada_em no "futuro" além disso = linha suspeita). */
const FOLGA_RELOGIO_MS = 2 * 60_000;
const DIA_MS = 86_400_000;
/** "Voltou": o mesmo problema reaparece até 7 dias depois de dado como resolvido (R10). */
const JANELA_VOLTOU_MS = 7 * DIA_MS;
/** Prazo de cada consulta best-effort do motor (marcar "voltou"). */
const PRAZO_CONSULTA_MS = 4_000;
/** Execução do painel só pode ser anexada a uma conversa até 15 min depois de criada (R6). */
const JANELA_ANEXAR_MS = 15 * 60_000;

const SELECT_PUBLICA = { id: true, ficha: true, alvo_rotulo: true, verificacoes: true, achados: true, correcoes: true, duracao_ms: true } as const;

interface EntradaCorrecao {
  idExecucao: string;
  idCondominio: number;
  alvo: Alvo;
  oferecida: CorrecaoOferecida;
  publica: CorrecaoPublica;
  /** Todas as correções da execução (para regravar o JSON da linha). */
  todas: CorrecaoPublica[];
  venceEm: number;
  /** Reconstruída do banco depois de a API reiniciar (a ficha foi conferida de novo); vai na auditoria. */
  reconstruida?: boolean;
}

type RespostaCorrecao = { ok: boolean; texto: string; estado: CorrecaoPublica['estado'] };

interface LinhaExecucao {
  id: string;
  id_condominio: number;
  ficha: string;
  alvo_tipo: string;
  alvo_id: number | null;
  id_conversa: number | null;
  correcoes: string;
  criada_em: Date;
}

@Injectable()
export class DiagnosticoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiagnosticoService.name);
  private readonly fichas = new Map<string, Ficha>();
  /** Por processo (o EB roda uma instância): id desconhecido após reinício = expirou. */
  private readonly correcoes = new Map<string, EntradaCorrecao>();
  private readonly emAndamento = new Set<string>();
  /** Reexecução da ficha em curso por execução (clique duplo após reinício confere a ficha uma vez só). */
  private readonly reexecucoes = new Map<string, Promise<void>>();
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

  /**
   * Apaga execuções, envios a pessoas (diagnostico_envios) e passadas da varredura de fotos (saude_varreduras)
   * criados antes do prazo de retenção (RETENCAO_SUPORTE_DIAS). Uma falha nos envios ou nas passadas não impede o
   * resto.
   */
  async limparAntigas(agora = new Date()): Promise<number> {
    const corte = new Date(agora.getTime() - RETENCAO_SUPORTE_DIAS * DIA_MS);
    const r = await this.prisma.diagnostico_Execucoes.deleteMany({ where: { criada_em: { lt: corte } } });
    let envios = 0;
    try {
      envios = (await this.prisma.diagnostico_Envios.deleteMany({ where: { criado_em: { lt: corte } } })).count;
    } catch (e: any) {
      this.logger.warn(`Limpeza de diagnostico_envios falhou: ${e?.message ?? e}`);
    }
    let varreduras = 0;
    try {
      varreduras = (await this.prisma.saude_Varreduras.deleteMany({ where: { iniciada_em: { lt: corte } } })).count;
    } catch (e: any) {
      this.logger.warn(`Limpeza de saude_varreduras falhou: ${e?.message ?? e}`);
    }
    return r.count + envios + varreduras;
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
      const publica = correcaoPublica(id, c);
      publicas.push(publica);
      entradas.push({ idExecucao: id, idCondominio: ctx.idCondominio, alvo, oferecida: c, publica, todas: publicas, venceEm });
    }
    const duracaoMs = Date.now() - inicio;
    const problemas = problemasDe(resultado.verificacoes);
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
        origem: ctx.origem ?? (ctx.idConversa ? 'chat' : null),
        id_ocorrencia: ctx.idOcorrencia ?? null,
        problemas,
      },
    });
    for (const e of entradas) this.correcoes.set(e.publica.id, e);
    // "Voltou em 7 dias" (R10): best-effort, com prazo, sem atrasar a resposta e sem nunca derrubar o executar.
    if (problemas) {
      const criadaEm = new Date(inicio);
      void comPrazo(
        () => this.marcarVoltas({ id, idCondominio: ctx.idCondominio, ficha, alvo, problemas, criadaEm }),
        PRAZO_CONSULTA_MS,
      ).then((r) => {
        if (!r.ok) {
          this.logger.warn(`Marcar "voltou" da execução ${id} ${r.motivo === 'prazo' ? 'demorou demais' : 'falhou'}.`);
        }
      });
    }
    return execucao;
  }

  /**
   * E1 "dada como resolvida" (R10): o porteiro respondeu "Resolveu" ou alguma correção foi aplicada.
   * Correção de envio (pedir foto, lembrete, link, push, aviso) aplicada só quer dizer que a mensagem saiu, não que o
   * problema sumiu: sozinha não conta, só `resolveu=1`.
   */
  dadaComoResolvida(linha: { resolveu: number | null; correcoes: string }): boolean {
    if (linha.resolveu === 1) return true;
    return lerCorrecoes(linha.correcoes).some(
      (c) => c?.estado === 'aplicada' && !CORRECOES_DE_ENVIO.has(codigoBase(String(c?.codigo ?? ''))),
    );
  }

  /**
   * R10, no motor: a execução nova (E2) achou um problema que uma execução anterior (E1) do mesmo condomínio,
   * ficha e alvo (alvo nulo casa só com nulo) deu como resolvido nos 7 dias antes. Marca `voltou_em` em E1.
   * Só compara pelos códigos das verificações (`problemas`); linhas antigas sem `problemas` ficam de fora.
   * Nunca lança: erro vira 0 com aviso no log.
   */
  async marcarVoltas(nova: {
    id: string; idCondominio: number; ficha: string; alvo: Alvo; problemas: string; criadaEm: Date;
  }): Promise<number> {
    try {
      const codigos = separarProblemas(nova.problemas);
      if (!codigos.size) return 0;
      return await this.marcarVoltasDe(
        { idCondominio: nova.idCondominio, ficha: nova.ficha, alvo: nova.alvo, ate: nova.criadaEm, excetoId: nova.id },
        (ps) => [...separarProblemas(ps)].some((c) => codigos.has(c)),
        { voltou_em: nova.criadaEm, voltou_execucao: nova.id },
      );
    } catch (err: any) {
      this.logger.warn(`Marcar "voltou" falhou: ${err?.message ?? err}`);
      return 0;
    }
  }

  /**
   * R10, na varredura: o painel ainda mostra o problema `codigo` (ex.: 'foto', 'online:12') para este alvo; a E1
   * dada como resolvida nos 7 dias antes de `agora` ganha `voltou_em = agora` (sem `voltou_execucao`). Nunca lança.
   */
  async marcarVoltaDoPainel(idCondominio: number, ficha: string, alvo: Alvo, codigo: string, agora = new Date()): Promise<number> {
    try {
      const alvoCodigo = String(codigo ?? '').trim();
      if (!alvoCodigo) return 0;
      return await this.marcarVoltasDe(
        { idCondominio, ficha, alvo, ate: agora },
        (ps) => separarProblemas(ps).has(alvoCodigo),
        { voltou_em: agora, voltou_execucao: null },
      );
    } catch (err: any) {
      this.logger.warn(`Marcar "voltou" pelo painel falhou: ${err?.message ?? err}`);
      return 0;
    }
  }

  private async marcarVoltasDe(
    busca: { idCondominio: number; ficha: string; alvo: Alvo; ate: Date; excetoId?: string },
    cruza: (problemas: string) => boolean,
    data: { voltou_em: Date; voltou_execucao: string | null },
  ): Promise<number> {
    const desde = new Date(busca.ate.getTime() - JANELA_VOLTOU_MS);
    const candidatas: Array<{ id: string; resolveu: number | null; correcoes: string; problemas: string | null }> =
      await this.prisma.diagnostico_Execucoes.findMany({
        where: {
          id_condominio: busca.idCondominio,
          ficha: busca.ficha,
          alvo_tipo: busca.alvo.tipo,
          alvo_id: busca.alvo.id ?? null,
          criada_em: { gte: desde, lt: busca.ate },
          voltou_em: null,
          problemas: { not: null },
          ...(busca.excetoId ? { id: { not: busca.excetoId } } : {}),
        },
        select: { id: true, resolveu: true, correcoes: true, problemas: true },
        orderBy: { criada_em: 'desc' },
        take: 50,
      });
    let marcadas = 0;
    for (const c of candidatas) {
      if (!c.problemas || !cruza(c.problemas) || !this.dadaComoResolvida(c)) continue;
      const r = await this.prisma.diagnostico_Execucoes.updateMany({
        where: { id: c.id, id_condominio: busca.idCondominio, voltou_em: null },
        data,
      });
      marcadas += r.count;
    }
    return marcadas;
  }

  /**
   * R6: a execução do Resolver pode ser anexada a uma conversa por este `quem` (deste condomínio, criada por ele há
   * menos de 15 min e ainda sem conversa)? Só leitura: o controller confere antes de criar a conversa, para não ficar
   * conversa sem diagnóstico. Devolve a execução pública (sem `detalhe`, que não vai ao banco) ou null.
   */
  async execucaoAnexavel(idExecucao: string, idCondominio: number, quem: QuemAge): Promise<Execucao | null> {
    const where = this.ondeAnexavel(idExecucao, idCondominio, quem);
    if (!where) return null;
    return this.lerPublica(await this.prisma.diagnostico_Execucoes.findFirst({ where, select: SELECT_PUBLICA }));
  }

  /**
   * R6: liga a execução feita pelo botão Resolver do painel à conversa do "Pedir ajuda" que o console acabou de
   * abrir. Só se a linha é deste condomínio, foi criada por este `quem` há menos de 15 min e ainda não tem conversa.
   * Devolve a execução pública (sem `detalhe`, que não vai ao banco) ou null.
   */
  async anexarConversa(idExecucao: string, idCondominio: number, idConversa: number, quem: QuemAge): Promise<Execucao | null> {
    const where = this.ondeAnexavel(idExecucao, idCondominio, quem);
    if (!where) return null;
    const r = await this.prisma.diagnostico_Execucoes.updateMany({ where, data: { id_conversa: idConversa } });
    if (r.count !== 1) return null;
    return this.lerPublica(
      await this.prisma.diagnostico_Execucoes.findFirst({ where: { id: idExecucao, id_condominio: idCondominio }, select: SELECT_PUBLICA }),
    );
  }

  private ondeAnexavel(idExecucao: string, idCondominio: number, quem: QuemAge) {
    if (typeof idExecucao !== 'string' || !/^[0-9a-f]{32}$/.test(idExecucao)) return null;
    return {
      id: idExecucao,
      id_condominio: idCondominio,
      id_conversa: null,
      solicitante_tipo: quem.tipo,
      solicitante_id: quem.id ?? null,
      criada_em: { gte: new Date(Date.now() - JANELA_ANEXAR_MS) },
    };
  }

  private lerPublica(linha: any): Execucao | null {
    if (!linha) return null;
    return {
      id: linha.id,
      ficha: linha.ficha,
      rotulo: linha.alvo_rotulo ?? '',
      verificacoes: lerLista<Verificacao>(linha.verificacoes).map((v) => ({
        codigo: v.codigo, titulo: v.titulo, estado: v.estado, texto: v.texto,
      })),
      achados: lerLista<string>(linha.achados).filter((a) => typeof a === 'string'),
      correcoes: lerCorrecoes(linha.correcoes),
      duracaoMs: linha.duracao_ms ?? 0,
    };
  }

  /**
   * R7: a regra de sempre fechou o chamado automático (o aparelho voltou): as execuções ligadas a ele, ainda sem
   * resposta, ficam como "resolveu". Nunca sobrescreve um "não resolveu" e nunca fecha chamado.
   */
  async marcarResolvidaPorChamado(idsOcorrencia: number[], idCondominio: number): Promise<number> {
    const ids = [...new Set((idsOcorrencia ?? []).filter((i) => Number.isInteger(i) && i > 0))];
    if (!ids.length) return 0;
    const r = await this.prisma.diagnostico_Execucoes.updateMany({
      where: { id_ocorrencia: { in: ids }, id_condominio: idCondominio, resolveu: null },
      data: { resolveu: 1 },
    });
    return r.count;
  }

  async corrigir(idCorrecao: string, ctx: ContextoFicha): Promise<RespostaCorrecao> {
    const agora = Date.now();
    let e = this.correcoes.get(idCorrecao);
    if (e && e.venceEm < agora) {
      this.correcoes.delete(idCorrecao);
      return { ok: false, texto: TEXTO_EXPIROU, estado: 'falhou' };
    }
    if (!e) {
      // Fora da memória (a API reiniciou, ex.: deploy, entre o diagnóstico e o clique): reconstrói do banco.
      const r = await this.reconstruir(idCorrecao, ctx, agora);
      if ('resposta' in r) return r.resposta;
      e = r.entrada;
    }
    return this.aplicar(idCorrecao, e, ctx);
  }

  /** Checagens de condomínio/permissão/autonomia, trava do clique duplo, execução, gravação na linha e auditoria. */
  private async aplicar(idCorrecao: string, e: EntradaCorrecao, ctx: ContextoFicha): Promise<RespostaCorrecao> {
    this.checarPermissao(e.idCondominio, e.publica, ctx);
    if (e.publica.estado === 'aplicada') {
      return { ok: true, texto: e.publica.texto ?? 'Essa correção já foi aplicada.', estado: 'aplicada' };
    }
    // I1: ação que não se desfaz só com a caixa de confirmação (não executa e não marca falhou).
    if (e.publica.confirmacao && ctx.confirmado !== true) {
      return { ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: e.publica.estado };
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
          detalhes: {
            execucao: e.idExecucao, codigo: e.publica.codigo, alvo: e.alvo, quem: ctx.quem, ok: r.ok,
            ...(e.reconstruida ? { reconstruida: true } : {}),
          },
        });
      } catch (err: any) {
        this.logger.warn(`Falha ao auditar correção ${idCorrecao}: ${err?.message ?? err}`);
      }
      return { ok: r.ok, texto: r.texto, estado: e.publica.estado };
    } finally {
      this.emAndamento.delete(idCorrecao);
    }
  }

  private checarPermissao(idCondominio: number, publica: CorrecaoPublica, ctx: ContextoFicha): void {
    if (idCondominio !== ctx.idCondominio) throw new ForbiddenException('Correção de outro condomínio.');
    const tipoQuem = ctx.quem.tipo;
    if (publica.soSindico && tipoQuem !== 'sindico' && tipoQuem !== 'operadora') {
      throw new ForbiddenException('Só o síndico pode confirmar essa correção.');
    }
    if (publica.autonomia === 'confirmar' && !['porteiro', 'sindico', 'operadora'].includes(tipoQuem)) {
      throw new ForbiddenException('Essa correção precisa de confirmação de uma pessoa.');
    }
  }

  /**
   * Correção fora da memória: lê a linha da execução (mesmo condomínio, criada há menos de 15 min, correção
   * ainda não aplicada), confere a ficha de novo sobre o mesmo alvo e, se ela ainda oferece a mesma correção,
   * usa o executor novo; o estado continua sendo gravado na linha ORIGINAL (console/CRM leem dela).
   * A reexecução interna não grava linha nova: a conferência é só para recuperar o executor, o diagnóstico que
   * o porteiro viu é o da linha original, e a auditoria da correção sai marcada com `reconstruida`.
   */
  private async reconstruir(
    idCorrecao: string,
    ctx: ContextoFicha,
    agora: number,
  ): Promise<{ entrada: EntradaCorrecao } | { resposta: RespostaCorrecao }> {
    const expirou = { resposta: { ok: false, texto: TEXTO_EXPIROU, estado: 'falhou' as const } };
    const ponto = String(idCorrecao ?? '').indexOf('.');
    const idExecucao = ponto > 0 ? idCorrecao.slice(0, ponto) : '';
    const codigo = ponto > 0 ? idCorrecao.slice(ponto + 1) : '';
    if (!/^[0-9a-f]{32}$/.test(idExecucao) || !codigo) return expirou;

    let linha: LinhaExecucao | null;
    try {
      linha = (await this.prisma.diagnostico_Execucoes.findFirst({
        where: { id: idExecucao },
        select: {
          id: true, id_condominio: true, ficha: true, alvo_tipo: true, alvo_id: true,
          id_conversa: true, correcoes: true, criada_em: true,
        },
      })) as LinhaExecucao | null;
    } catch (err: any) {
      this.logger.warn(`Falha ao ler a execução ${idExecucao}: ${err?.message ?? err}`);
      return expirou;
    }
    if (!linha) return expirou;
    if (linha.id_condominio !== ctx.idCondominio) throw new ForbiddenException('Correção de outro condomínio.');
    const criada = linha.criada_em instanceof Date ? linha.criada_em.getTime() : new Date(linha.criada_em as any).getTime();
    const idade = agora - criada;
    if (!Number.isFinite(idade) || idade > VALIDADE_CORRECAO_MS || idade < -FOLGA_RELOGIO_MS) return expirou;
    const antiga = lerCorrecoes(linha.correcoes).find((c) => c?.codigo === codigo);
    if (!antiga) return expirou;

    // Mesmas recusas do caminho normal, antes de conferir a ficha de novo (quem não pode não dispara consulta).
    this.checarPermissao(linha.id_condominio, antiga, ctx);
    if (antiga.estado === 'aplicada') {
      return { resposta: { ok: true, texto: antiga.texto ?? 'Essa correção já foi aplicada.', estado: 'aplicada' } };
    }
    if (antiga.autonomia === 'guia' || antiga.autonomia === 'escalar') {
      return { resposta: { ok: false, texto: 'Essa correção não é aplicada automaticamente.', estado: antiga.estado } };
    }
    // I1: sem a caixa de confirmação, nem confere a ficha de novo.
    if (antiga.confirmacao && ctx.confirmado !== true) {
      return { resposta: { ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: antiga.estado } };
    }

    // Outro clique terminou a reconstrução enquanto esta lia o banco.
    const pronta = this.correcoes.get(idCorrecao);
    if (pronta) return { entrada: pronta };
    let emCurso = this.reexecucoes.get(linha.id);
    if (!emCurso) {
      emCurso = this.reexecutar(linha, ctx, criada).finally(() => this.reexecucoes.delete(linha!.id));
      this.reexecucoes.set(linha.id, emCurso);
    }
    await emCurso;
    const e = this.correcoes.get(idCorrecao);
    if (!e) return { resposta: { ok: false, texto: TEXTO_MUDOU, estado: antiga.estado } };
    return { entrada: e };
  }

  /** Confere a ficha da linha de novo e registra na memória as correções que ela ainda oferece. Nunca lança. */
  private async reexecutar(linha: LinhaExecucao, ctx: ContextoFicha, criada: number): Promise<void> {
    const f = this.fichas.get(linha.ficha);
    const alvo: Alvo = { tipo: linha.alvo_tipo as Alvo['tipo'], id: linha.alvo_id ?? null };
    if (!f || !f.alvos.includes(alvo.tipo)) return;
    const ctxFicha: ContextoFicha = { idCondominio: linha.id_condominio, quem: ctx.quem, idConversa: linha.id_conversa ?? null };
    const resultado = await this.conferirComTeto(f, ctxFicha, alvo);
    // A ficha passou a diagnosticar outro cadastro: a correção agiria em outra pessoa.
    const efetivo = resultado.alvo ?? alvo;
    if (efetivo.tipo !== alvo.tipo || (efetivo.id ?? null) !== alvo.id) return;
    // Outra correção desta execução já reconstruída: compartilha o mesmo JSON para uma não apagar a outra.
    const irma = [...this.correcoes.values()].find((x) => x.idExecucao === linha.id);
    const todas = irma?.todas ?? lerCorrecoes(linha.correcoes);
    for (const c of resultado.correcoes ?? []) {
      const publica = todas.find((p) => p?.codigo === c.codigo);
      if (!publica) continue;
      const id = `${linha.id}.${c.codigo}`;
      if (this.correcoes.has(id)) continue;
      const nova = correcaoPublica(linha.id, c);
      // Outra autonomia ou outro texto no botão: a pessoa confirmou algo diferente do que rodaria agora.
      if (nova.autonomia !== publica.autonomia || nova.titulo !== publica.titulo) continue;
      publica.id = id;
      // Ficou "só síndico" desde o diagnóstico: vale o mais restrito.
      if (nova.soSindico) publica.soSindico = true;
      this.correcoes.set(id, {
        idExecucao: linha.id,
        idCondominio: linha.id_condominio,
        alvo,
        oferecida: c,
        publica,
        todas,
        venceEm: criada + VALIDADE_CORRECAO_MS,
        reconstruida: true,
      });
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

function correcaoPublica(idExecucao: string, c: CorrecaoOferecida): CorrecaoPublica {
  return {
    id: `${idExecucao}.${c.codigo}`,
    codigo: c.codigo,
    titulo: c.titulo,
    autonomia: c.autonomia,
    // Guia de tela do síndico: o porteiro não tem a tela, então a correção é "só síndico" também.
    soSindico: !!c.soSindico || (c.autonomia === 'guia' && !!c.roteiroId && !!roteiroPorId(c.roteiroId)?.soSindico),
    ...(c.roteiroId ? { roteiroId: c.roteiroId } : {}),
    ...(c.confirmacao ? { confirmacao: c.confirmacao } : {}),
    estado: 'oferecida',
  };
}

/** Correções que só mandam uma mensagem (R10, revisão): aplicada não quer dizer resolvida. */
export const CORRECOES_DE_ENVIO: ReadonlySet<string> = new Set([
  'pedir_foto_app', 'lembrar_biometria', 'enviar_link_senha', 'push_teste', 'push_teste_unidade', 'reenviar_aviso', 'avisar_sindico',
]);

/** Códigos de uma coluna `problemas` (CSV). */
function separarProblemas(csv: string | null | undefined): Set<string> {
  return new Set(String(csv ?? '').split(',').map((c) => c.trim()).filter(Boolean));
}

function lerLista<T>(json: unknown): T[] {
  try {
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    return Array.isArray(j) ? j.filter((x) => x !== null && x !== undefined) : [];
  } catch {
    return [];
  }
}

function lerCorrecoes(json: unknown): CorrecaoPublica[] {
  try {
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    return Array.isArray(j) ? j.filter((c) => c && typeof c === 'object') : [];
  } catch {
    return [];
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
