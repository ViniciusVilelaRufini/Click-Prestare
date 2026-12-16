import { Injectable } from '@nestjs/common';
import { SuporteService, EstadoSuporte } from '../../suporte/suporte.service';
import { AgentVersionService, compararVersoesAgente } from '../../facial/agent-version.service';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';

/** Prazo de cada consulta (estado do agente, versão mais nova). Estourou → `nao_verificado`. */
export const PRAZO_CONSULTA_MS = 4_000;
/** Acima disto o relógio do aparelho atrapalha eventos e janelas de horário. */
const DESVIO_RELOGIO_MAX_S = 60;
const FILA_OFFLINE_ALERTA = 100;
const TEXTO_PEDIDO_ENVIADO = 'Pedido enviado ao computador da portaria; o resultado aparece em instantes.';

type Resultado<T> = { ok: true; valor: T } | { ok: false };

/** Nunca lança: erro ou estouro do prazo viram `{ ok: false }`. */
async function comPrazo<T>(fn: () => Promise<T>, ms: number): Promise<Resultado<T>> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<'prazo'>((res) => {
    relogio = setTimeout(() => res('prazo'), ms);
  });
  try {
    const r = await Promise.race([Promise.resolve().then(fn), prazo]);
    return r === 'prazo' ? { ok: false } : { ok: true, valor: r as T };
  } catch {
    return { ok: false };
  } finally {
    if (relogio) clearTimeout(relogio);
  }
}

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Chamar um atendente', autonomia: 'escalar' };

type Aparelho = EstadoSuporte['aparelhos'][number];

const disponivel = (acoes: Array<{ id: string; disponivel: boolean }> | undefined, id: string) =>
  !!acoes?.some((a) => a.id === id && a.disponivel);

@Injectable()
export class FichaAparelhos implements Ficha {
  readonly id = 'aparelhos' as const;
  readonly alvos: TipoAlvo[] = ['aparelho', 'portaria'];

  constructor(
    private readonly suporte: SuporteService,
    private readonly versoes: AgentVersionService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    const pEstado = comPrazo(() => this.suporte.estado(ctx.idCondominio), PRAZO_CONSULTA_MS);
    const pVersao = comPrazo(() => this.versoes.getLatest(), PRAZO_CONSULTA_MS);
    const [est, ver] = await Promise.all([pEstado, pVersao]);

    if (!est.ok) {
      return {
        rotulo: 'Aparelhos',
        verificacoes: [{ codigo: 'agente', titulo: 'Computador da portaria', estado: 'nao_verificado', texto: 'Não consegui consultar o estado agora.' }],
        achados: ['Não consegui consultar o estado dos aparelhos agora; tente de novo em instantes.'],
        correcoes: [ESCALAR],
      };
    }
    const estado = est.valor;
    const maisNova = ver.ok ? ver.valor?.versao ?? null : null;

    if (!estado.agente.online) {
      return {
        rotulo: 'Computador da portaria',
        verificacoes: [{ codigo: 'agente', titulo: 'Computador da portaria', estado: 'problema', texto: 'O computador da portaria não está respondendo.' }],
        achados: ['O computador da portaria parece desligado ou sem internet; confira.'],
        correcoes: [ESCALAR],
      };
    }

    const escolhidos = alvo.tipo === 'aparelho' ? estado.aparelhos.filter((a) => a.id === alvo.id) : estado.aparelhos;
    if (alvo.tipo === 'aparelho' && !escolhidos.length) {
      return {
        rotulo: 'Aparelho',
        verificacoes: [{ codigo: 'aparelho', titulo: 'Aparelho', estado: 'nao_verificado', texto: 'Não encontrei esse aparelho neste condomínio.' }],
        achados: ['Não encontrei esse aparelho neste condomínio.'],
        correcoes: [ESCALAR],
      };
    }

    const verificacoes: Verificacao[] = [];
    const achados: string[] = [];
    const correcoes: CorrecaoOferecida[] = [];
    let problema = false;

    this.verificarAgente(ctx, estado, maisNova, ver.ok, verificacoes, achados, correcoes, () => { problema = true; });
    for (const a of escolhidos) {
      if (this.verificarAparelho(ctx, a, verificacoes, achados, correcoes)) problema = true;
    }

    const atualizacaoFalhou = (estado.agente.atualizacao as any)?.estado === 'falhou';
    if ((problema || atualizacaoFalhou) && disponivel(estado.acoesAgente, 'agente.reiniciar')) {
      correcoes.push({
        codigo: 'reiniciar_agente', titulo: 'Reiniciar o programa do computador da portaria', autonomia: 'confirmar',
        executar: (q) => this.pedir(ctx, q, { acao: 'agente.reiniciar', confirmado: true }, 'reiniciar o programa da portaria'),
      });
    }
    if (problema || atualizacaoFalhou) correcoes.push(ESCALAR);

    return {
      rotulo: alvo.tipo === 'aparelho' ? escolhidos[0].nome : 'Computador da portaria e aparelhos',
      verificacoes, achados, correcoes,
    };
  }

  private verificarAgente(
    ctx: ContextoFicha, estado: EstadoSuporte, maisNova: string | null, versaoConsultada: boolean,
    verificacoes: Verificacao[], achados: string[], correcoes: CorrecaoOferecida[], marcar: () => void,
  ): void {
    verificacoes.push({ codigo: 'agente', titulo: 'Computador da portaria', estado: 'ok', texto: 'O computador da portaria está online.' });

    const atual = estado.agente.versao;
    if (!atual || !versaoConsultada || !maisNova) {
      verificacoes.push({ codigo: 'agente_versao', titulo: 'Versão do programa', estado: 'nao_verificado', texto: 'Não consegui comparar com a versão mais nova.' });
    } else if (compararVersoesAgente(atual, maisNova) < 0) {
      marcar();
      verificacoes.push({ codigo: 'agente_versao', titulo: 'Versão do programa', estado: 'problema', texto: `O programa está na versão ${atual} e a mais nova é ${maisNova}.` });
      achados.push('O programa do computador da portaria está desatualizado.');
      if (disponivel(estado.acoesAgente, 'agente.atualizar')) {
        correcoes.push({
          codigo: 'atualizar_agente', titulo: 'Atualizar o programa da portaria', autonomia: 'sozinha',
          executar: (q) => this.pedir(ctx, q, { acao: 'agente.atualizar', confirmado: true }, 'atualizar o programa da portaria'),
        });
      }
    } else {
      verificacoes.push({ codigo: 'agente_versao', titulo: 'Versão do programa', estado: 'ok', texto: `O programa está na versão mais nova (${atual}).` });
    }

    const fila = estado.agente.eventosPendentes;
    if (fila == null) {
      verificacoes.push({ codigo: 'agente_fila', titulo: 'Fila offline', estado: 'nao_verificado', texto: 'O programa não informou a fila offline.' });
    } else if (fila >= FILA_OFFLINE_ALERTA) {
      verificacoes.push({ codigo: 'agente_fila', titulo: 'Fila offline', estado: 'alerta', texto: `Há ${fila} eventos esperando para subir.` });
    } else {
      verificacoes.push({ codigo: 'agente_fila', titulo: 'Fila offline', estado: 'ok', texto: fila ? `Há ${fila} eventos esperando para subir.` : 'Nenhum evento esperando.' });
    }

    const at: any = estado.agente.atualizacao;
    if (at?.estado === 'falhou') {
      marcar();
      verificacoes.push({ codigo: 'agente_atualizacao', titulo: 'Atualização do programa', estado: 'problema', texto: 'A última atualização do programa falhou.', ...(at.erro ? { detalhe: String(at.erro).slice(0, 200) } : {}) });
      achados.push('A última atualização do programa da portaria falhou.');
    } else if (at) {
      verificacoes.push({ codigo: 'agente_atualizacao', titulo: 'Atualização do programa', estado: 'ok', texto: 'Sem problema na atualização do programa.' });
    } else {
      verificacoes.push({ codigo: 'agente_atualizacao', titulo: 'Atualização do programa', estado: 'nao_verificado', texto: 'O programa não informou o estado da atualização.' });
    }
  }

  /** Devolve true se achou problema no aparelho. */
  private verificarAparelho(
    ctx: ContextoFicha, a: Aparelho, verificacoes: Verificacao[], achados: string[], correcoes: CorrecaoOferecida[],
  ): boolean {
    let problema = false;
    const nome = a.nome;

    if (a.ativo === false) {
      verificacoes.push({ codigo: `online:${a.id}`, titulo: `${nome}: comunicação`, estado: 'nao_se_aplica', texto: `${nome} está desativado no cadastro.` });
      return false;
    }

    let precisaReiniciar = false;
    if (a.online === true) {
      verificacoes.push({ codigo: `online:${a.id}`, titulo: `${nome}: comunicação`, estado: 'ok', texto: `${nome} está online.` });
    } else if (a.online === false) {
      problema = precisaReiniciar = true;
      verificacoes.push({ codigo: `online:${a.id}`, titulo: `${nome}: comunicação`, estado: 'problema', texto: `${nome} está offline.` });
      achados.push(`${nome} está offline.`);
    } else {
      verificacoes.push({ codigo: `online:${a.id}`, titulo: `${nome}: comunicação`, estado: 'nao_verificado', texto: `Não consegui saber se ${nome} está online.` });
    }

    const d = a.relogioDesvioS;
    if (d == null) {
      verificacoes.push({ codigo: `relogio:${a.id}`, titulo: `${nome}: relógio`, estado: 'nao_verificado', texto: `O relógio de ${nome} não foi medido.` });
    } else if (Math.abs(d) > DESVIO_RELOGIO_MAX_S) {
      problema = true;
      verificacoes.push({ codigo: `relogio:${a.id}`, titulo: `${nome}: relógio`, estado: 'problema', texto: `O relógio de ${nome} está ${Math.round(Math.abs(d))} segundos ${d > 0 ? 'adiantado' : 'atrasado'}.` });
      achados.push(`O relógio de ${nome} está errado.`);
      if (disponivel(a.acoes, 'aparelho.relogio_acertar')) {
        correcoes.push({
          codigo: `acertar_relogio:${a.id}`, titulo: `Acertar o relógio de ${nome}`, autonomia: 'sozinha',
          executar: (q) => this.pedir(ctx, q, { acao: 'aparelho.relogio_acertar', idDevice: a.id, confirmado: true }, `acertar o relógio de ${nome}`),
        });
      }
    } else {
      verificacoes.push({ codigo: `relogio:${a.id}`, titulo: `${nome}: relógio`, estado: 'ok', texto: `O relógio de ${nome} está certo.` });
    }

    if (a.ultimoErro) {
      problema = precisaReiniciar = true;
      verificacoes.push({ codigo: `ultimo_erro:${a.id}`, titulo: `${nome}: último erro`, estado: 'problema', texto: `${nome} registrou um erro.`, detalhe: String(a.ultimoErro).slice(0, 200) });
      achados.push(`${nome} registrou um erro.`);
    } else {
      verificacoes.push({ codigo: `ultimo_erro:${a.id}`, titulo: `${nome}: último erro`, estado: 'ok', texto: `${nome} não registrou erro.` });
    }

    if (precisaReiniciar && disponivel(a.acoes, 'aparelho.reiniciar')) {
      correcoes.push({
        codigo: `reiniciar_aparelho:${a.id}`, titulo: `Reiniciar ${nome}`, autonomia: 'confirmar',
        executar: (q) => this.pedir(ctx, q, { acao: 'aparelho.reiniciar', idDevice: a.id, confirmado: true }, `reiniciar ${nome}`),
      });
    }
    if (problema && a.tipo === 'facial' && disponivel(a.acoes, 'conferencia.corrigir')) {
      correcoes.push({
        codigo: `conferir_cadastros:${a.id}`, titulo: `Conferir os cadastros de ${nome}`, autonomia: 'sozinha',
        executar: (q) => this.pedir(ctx, q, { acao: 'conferencia.corrigir', idDevice: a.id, confirmado: true }, `conferir os cadastros de ${nome}`),
      });
    }
    return problema;
  }

  private async pedir(
    ctx: ContextoFicha, quem: QuemAge, entrada: { acao: string; idDevice?: number; confirmado: true }, oQue: string,
  ): Promise<{ ok: boolean; texto: string }> {
    try {
      const tipo = quem.tipo === 'sistema' ? 'ia' : quem.tipo;
      const pedido = await this.suporte.pedir(
        ctx.idCondominio, entrada, { id: quem.id ?? 0, nome: quem.nome }, { tipo, canal: 'ia_console' },
      );
      if (pedido?.status === 'concluido') return { ok: true, texto: `Pronto: ${oQue}.` };
      if (pedido && ['falhou', 'expirado', 'cancelado'].includes(pedido.status)) {
        return { ok: false, texto: `Não consegui ${oQue}${pedido.erro ? `: ${String(pedido.erro).slice(0, 120)}` : ''}.` };
      }
      return { ok: true, texto: TEXTO_PEDIDO_ENVIADO };
    } catch (e: any) {
      const motivo = String(e?.message ?? '').trim();
      return { ok: false, texto: `Não consegui pedir isso agora${motivo ? `: ${motivo}` : ''}.` };
    }
  }
}
