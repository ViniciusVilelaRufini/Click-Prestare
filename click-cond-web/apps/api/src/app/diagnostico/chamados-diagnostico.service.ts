import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { horaMinutoBrasilia } from '../common/hora-brasilia.util';
import { FacialService, EventoChamadoAutomatico } from '../facial/facial.service';
import { OcorrenciasService } from '../ocorrencias/ocorrencias.service';
import { DiagnosticoService } from './diagnostico.service';
import { Alvo, ContextoFicha, Execucao, Ficha, QuemAge, Verificacao, codigoBase } from './diagnostico.tipos';

type EventoAberto = Extract<EventoChamadoAutomatico, { evento: 'aberto' }>;

/** Categorias técnicas de chamado automático que chegam diagnosticadas. Categoria nova entra só aqui. */
export const DIAGNOSTICO_POR_CHAMADO: Record<string, { ficha: Ficha['id']; alvo: (e: EventoChamadoAutomatico) => Alvo }> = {
  Dispositivos: { ficha: 'aparelhos', alvo: (e) => ({ tipo: 'aparelho', id: e.device.id }) },
};

/**
 * Correções `sozinha` que o chamado aplica sem ninguém pedir (R12). As outras `sozinha` da ficha (relógio, conferir
 * cadastros) exigem o aparelho online; reiniciar continua `confirmar` (botão de uma pessoa).
 */
export const SOZINHA_NO_CHAMADO: readonly string[] = ['atualizar_agente'];
/** Com correção aplicada, a ficha roda de novo depois disto (em memória: reinício da API perde, lacuna aceita). */
export const REVERIFICAR_EM_MS = 5 * 60_000;

const TETO_POR_HORA = 6;
const HORA_MS = 3600_000;
const DIA_MS = 24 * HORA_MS;
const QUEM: QuemAge = { tipo: 'sistema', id: null, nome: 'Diagnóstico automático' };
const ROTULO_NOTA = 'Diagnóstico Prestare';
const STATUS_ABERTO = ['Pendente', 'Ciente'];

const MAX_LINHAS = 7;
const MAX_NOTA = 2000;
const FECHA_SOZINHO = 'Este chamado fecha sozinho quando o aparelho voltar.';
const SIMBOLO: Partial<Record<Verificacao['estado'], string>> = { ok: '✓', problema: '✗', alerta: '✗', nao_verificado: '?' };

/**
 * Texto para o síndico (decisão do dono 3): sem jargão ("agente" vira "computador da portaria"), sem endereço de rede,
 * numa linha só. O `detalhe` técnico das verificações nunca entra.
 */
function paraSindico(texto: unknown): string {
  return String(texto ?? '')
    .replace(/\b(?:o\s+)?agente\s+local\b/gi, 'o computador da portaria')
    .replace(/\bagentes\b/gi, 'computadores da portaria')
    .replace(/\bagente\b/gi, 'computador da portaria')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '(endereço de rede)')
    .replace(/\s+/g, ' ')
    .trim();
}

function cortar(linhas: string[]): string {
  const corpo = linhas.join('\n');
  const total = `${corpo}\n${FECHA_SOZINHO}`;
  if (total.length <= MAX_NOTA) return total;
  const cabe = MAX_NOTA - FECHA_SOZINHO.length - 2;
  return `${corpo.slice(0, cabe).trimEnd()}…\n${FECHA_SOZINHO}`;
}

/**
 * Nota do diagnóstico no chat do chamado (R8): o que verificou (✓/✗, até 7 linhas, problemas primeiro), o que tentou,
 * o próximo passo (o primeiro achado) e o aviso de que o chamado fecha sozinho. Até 2.000 caracteres.
 */
export function notaDoDiagnostico(
  execucao: Execucao,
  aplicadas: Array<{ titulo: string; texto: string }>,
  quando: Date,
  opcoes: { cabecalho?: string } = {},
): string {
  const linhas: string[] = [opcoes.cabecalho ?? `Diagnóstico automático às ${horaMinutoBrasilia(quando)}:`];
  const vs = (execucao?.verificacoes ?? []).filter((v) => v && SIMBOLO[v.estado]);
  const ruins = vs.filter((v) => v.estado === 'problema' || v.estado === 'alerta');
  const resto = vs.filter((v) => v.estado !== 'problema' && v.estado !== 'alerta');
  for (const v of [...ruins, ...resto].slice(0, MAX_LINHAS)) {
    linhas.push(`${SIMBOLO[v.estado]} ${paraSindico(v.titulo)}: ${paraSindico(v.texto)}`);
  }
  if (aplicadas.length) {
    linhas.push(`Tentei: ${aplicadas.map((a) => `${paraSindico(a.titulo)} (${paraSindico(a.texto)})`).join('; ')}`);
  }
  const achado = (execucao?.achados ?? []).find((a) => typeof a === 'string' && a.trim());
  if (achado) linhas.push(`Próximo passo: ${paraSindico(achado)}`);
  return cortar(linhas);
}

/** Segunda nota (R7): "Reverificado às HH:MM: <aparelho> continua offline" ou "…está online". */
export function notaDaReverificacao(execucao: Execucao, device: { id: number; nome: string }, quando: Date): string {
  const vs = execucao?.verificacoes ?? [];
  const online = vs.find((v) => v.codigo === `online:${device.id}`);
  const agente = vs.find((v) => v.codigo === 'agente');
  const nome = paraSindico(device.nome) || 'O aparelho';
  let situacao: string;
  if (online?.estado === 'ok') situacao = `${nome} está online.`;
  else if (online?.estado === 'problema') situacao = `${nome} continua offline.`;
  else if (agente?.estado === 'problema') situacao = `${nome} continua sem resposta: o computador da portaria não está respondendo.`;
  else situacao = `não consegui confirmar se ${nome} voltou.`;
  const linhas = [`Reverificado às ${horaMinutoBrasilia(quando)}: ${situacao}`];
  const achado = online?.estado === 'ok' ? null : (execucao?.achados ?? []).find((a) => typeof a === 'string' && a.trim());
  if (achado) linhas.push(`Próximo passo: ${paraSindico(achado)}`);
  return cortar(linhas);
}

/**
 * Chamado automático diagnosticado (R7). O `FacialService` avisa quando abre ou fecha um chamado de aparelho offline
 * (ouvinte registrado no init: o facial não importa este módulo). Ao abrir: roda a ficha da categoria, aplica só
 * `atualizar_agente` (no máximo 1 vez por condomínio a cada 24 h), anota no chat do chamado sem push e, se aplicou,
 * reverifica em 5 min. Ao fechar (pela regra de sempre): marca as execuções como resolvidas. **Nunca** fecha chamado.
 * Nada aqui lança: falha vira aviso no log.
 */
@Injectable()
export class ChamadosDiagnosticoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChamadosDiagnosticoService.name);
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  estado: Pick<EstadoCompartilhado, 'incrementarSeAbaixo' | 'criarSeAusente'>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly facial: FacialService,
    private readonly diagnostico: DiagnosticoService,
    private readonly ocorrencias: OcorrenciasService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  onModuleInit(): void {
    const f: any = this.facial;
    if (typeof f?.aoChamadoAutomatico !== 'function') return;
    f.aoChamadoAutomatico((e: EventoChamadoAutomatico) => (e?.evento === 'aberto' ? this.aoAbrir(e) : this.aoResolver(e)));
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  async aoAbrir(e: EventoChamadoAutomatico): Promise<void> {
    try {
      if (e?.evento !== 'aberto') return;
      const reg = Object.prototype.hasOwnProperty.call(DIAGNOSTICO_POR_CHAMADO, e.categoria) ? DIAGNOSTICO_POR_CHAMADO[e.categoria] : null;
      if (!reg) return;
      const idCondominio = e.device.id_condominio;
      const hora = new Date().toISOString().slice(0, 13);
      if (!(await this.estado.incrementarSeAbaixo(`diag:chamado:hora:${idCondominio}:${hora}`, TETO_POR_HORA, HORA_MS))) {
        this.logger.warn(`Chamado ${e.idOcorrencia}: teto de ${TETO_POR_HORA} diagnósticos por hora do condomínio ${idCondominio}; sem diagnóstico.`);
        return;
      }
      const ctx = this.contexto(e);
      const execucao = await this.diagnostico.executar(reg.ficha, ctx, reg.alvo(e));
      const aplicadas = await this.aplicarSozinhas(execucao, ctx, e);
      await this.anotar(e.idOcorrencia, notaDoDiagnostico(execucao, aplicadas, new Date()));
      if (aplicadas.length) this.agendarReverificacao(e);
    } catch (err: any) {
      this.logger.warn(`Diagnóstico do chamado ${(e as any)?.idOcorrencia ?? '?'} falhou: ${err?.message ?? err}`);
    }
  }

  async aoResolver(e: EventoChamadoAutomatico): Promise<void> {
    try {
      if (e?.evento !== 'resolvido') return;
      await this.diagnostico.marcarResolvidaPorChamado(e.idsOcorrencia, e.device.id_condominio);
    } catch (err: any) {
      this.logger.warn(`Marcar o diagnóstico dos chamados fechados falhou: ${err?.message ?? err}`);
    }
  }

  private contexto(e: EventoAberto): ContextoFicha {
    return { idCondominio: e.device.id_condominio, quem: QUEM, origem: 'chamado', idOcorrencia: e.idOcorrencia };
  }

  /** Só as da lista R12, oferecidas como `sozinha`, uma vez por condomínio a cada 24 h. */
  private async aplicarSozinhas(execucao: Execucao, ctx: ContextoFicha, e: EventoAberto): Promise<Array<{ titulo: string; texto: string }>> {
    const aplicadas: Array<{ titulo: string; texto: string }> = [];
    for (const c of execucao.correcoes ?? []) {
      const base = codigoBase(c.codigo);
      if (!SOZINHA_NO_CHAMADO.includes(base) || c.autonomia !== 'sozinha' || c.estado !== 'oferecida') continue;
      const marca = base === 'atualizar_agente' ? `diag:chamado:atualizar:${ctx.idCondominio}` : `diag:chamado:${base}:${ctx.idCondominio}`;
      if (!(await this.estado.criarSeAusente(marca, { ocorrencia: e.idOcorrencia }, DIA_MS))) continue;
      let r: { ok: boolean; texto: string } = { ok: false, texto: '' };
      try {
        r = await this.diagnostico.corrigir(c.id, ctx);
      } catch (err: any) {
        this.logger.warn(`Correção ${base} do chamado ${e.idOcorrencia} lançou: ${err?.message ?? err}`);
      }
      // Falha: texto fixo (o texto da correção pode trazer o erro bruto do aparelho).
      aplicadas.push({ titulo: c.titulo, texto: r.ok ? r.texto : 'não deu certo agora' });
    }
    return aplicadas;
  }

  private agendarReverificacao(e: EventoAberto): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      void this.reverificar(e);
    }, REVERIFICAR_EM_MS);
    (t as any).unref?.();
    this.timers.add(t);
  }

  /** Relê o chamado: fechado (fora de Pendente/Ciente) → nada; senão roda a ficha de novo e grava a segunda nota. */
  private async reverificar(e: EventoAberto): Promise<void> {
    try {
      const reg = DIAGNOSTICO_POR_CHAMADO[e.categoria];
      if (!reg) return;
      const oc = await this.prisma.ocorrencias.findFirst({
        where: { id: e.idOcorrencia, id_condominio: e.device.id_condominio },
        select: { id: true, status: true },
      });
      if (!oc || !STATUS_ABERTO.includes(String(oc.status))) return;
      const execucao = await this.diagnostico.executar(reg.ficha, this.contexto(e), reg.alvo(e));
      await this.anotar(e.idOcorrencia, notaDaReverificacao(execucao, e.device, new Date()));
    } catch (err: any) {
      this.logger.warn(`Reverificação do chamado ${e.idOcorrencia} falhou: ${err?.message ?? err}`);
    }
  }

  /** Nota sem push (R8). Sem síndico nem autor (422) → aviso; a execução segue ligada ao chamado pelo id. */
  private async anotar(idOcorrencia: number, mensagem: string): Promise<void> {
    try {
      await this.ocorrencias.createMessageDoSistema({ idOcorrencia, mensagem, autorRotulo: ROTULO_NOTA, origem: 'diagnostico', notificar: false });
    } catch (err: any) {
      const status = err?.getStatus?.() ?? err?.status;
      this.logger.warn(
        status === 422
          ? `Chamado ${idOcorrencia}: sem síndico nem autor para gravar a nota do diagnóstico.`
          : `Nota do diagnóstico no chamado ${idOcorrencia} falhou: ${err?.message ?? err}`,
      );
    }
  }
}
