import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, OnModuleInit, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DiagnosticoService } from '../diagnostico/diagnostico.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { comLock, executarComLock } from '../common/lock-distribuido';
import { RETENCAO_SUPORTE_DIAS } from '../common/retencao-suporte';
import type { Execucao } from '../diagnostico/diagnostico.tipos';
import { textoDiagnostico } from '../diagnostico/texto-diagnostico';

export const CAUSAS_SUPORTE = [
  'aparelho_facial', 'agente_local', 'internet_rede', 'cadastro_foto', 'regra_acesso',
  'app_conta', 'interfone', 'console', 'duvida_de_uso', 'outro',
] as const;
export type CausaSuporte = (typeof CAUSAS_SUPORTE)[number];

export type Abridor = { tipo: 'funcionario_portaria' | 'sindico'; id: number; nome: string };
export type AutorMensagem = { tipo: 'porteiro' | 'sindico' | 'operadora'; id: number; nome: string };

/** Nome com que a IA de suporte assina as mensagens (autor_tipo 'ia'). */
export const AUTOR_IA = 'Assistente Prestare';
export const TEXTO_ATENDENTE_CHAMADO = 'Um atendente da Prestare foi chamado e vai responder aqui.';

/**
 * Quem responde pela IA de suporte. Registrado pelo SuporteIaModule (que importa este módulo); assim este
 * módulo continua dependendo só do Prisma e não há ciclo. Chamado solto: o envio nunca espera a IA.
 */
export type RespondedorIa = (idConversa: number) => unknown;

export interface Conversa {
  id: number;
  id_condominio: number;
  aberta_por_tipo: string;
  aberta_por_id: number | null;
  aberta_por_nome: string;
  status: string;
  atendente_id: number | null;
  atendente_nome: string | null;
  contexto: any;
  causa: string | null;
  como_resolveu: string | null;
  criada_em: Date;
  atualizada_em: Date;
  resolvida_em: Date | null;
  /** A IA de suporte ainda responde nesta conversa. */
  ia_ativa: boolean;
  /** Quando um atendente humano foi chamado (pelo porteiro, pela IA ou por falha da IA). */
  pediu_atendente_em: Date | null;
  /** Quando a portaria arquivou a conversa ("Nova conversa"/"Arquivar"); null = não arquivada. */
  arquivada_em: Date | null;
  /** O console esconde as mensagens com id menor ou igual a este ("Limpar tela"); o CRM e a IA veem tudo. */
  limpa_ate_id: number | null;
}

export interface Mensagem {
  id: number;
  id_conversa: number;
  autor_tipo: string;
  autor_id: number | null;
  autor_nome: string;
  tipo: string;
  texto: string;
  /** JSON da coluna `dados` já lido (objeto) — na mensagem 'guia', { roteiro_id }; na 'diagnostico', { execucao }. */
  dados: Record<string, any> | null;
  criada_em: Date;
  lida_em: Date | null;
}

export interface ConversaResumo {
  id: number;
  id_condominio: number;
  condominio_nome: string | null;
  aberta_por_tipo: string;
  aberta_por_nome: string;
  status: string;
  atendente_nome: string | null;
  rota: string | null;
  criada_em: Date;
  atualizada_em: Date;
  /** Da 1a mensagem ainda não lida pela operadora (null se não há). */
  esperando_desde: Date | null;
  nao_lidas: number;
  causa: string | null;
  ia_ativa: boolean;
  pediu_atendente_em: Date | null;
  arquivada_em: Date | null;
}

export interface ConversaArquivada {
  id: number;
  criada_em: Date;
  arquivada_em: Date;
  /** 1a mensagem do porteiro/síndico, até 80 caracteres. */
  resumo: string;
}

export const TEXTO_ARQUIVADA = 'Conversa arquivada pela portaria';
export const COMO_RESOLVEU_ARQUIVADA = 'Arquivada pela portaria';
const MAX_RESUMO = 80;
const MAX_ARQUIVADAS = 20;

const DIA_MS = 86_400_000;
const ABERTAS = ['aberta', 'em_atendimento'];
const MAX_TEXTO = 2000;
const MAX_POR_MINUTO = 20;
const MAX_CONTEXTO_BYTES = 8192;
const MAX_ERROS = 20;
const MAX_ERRO_CHARS = 300;
const RETENCAO_DIAS = RETENCAO_SUPORTE_DIAS;
const CHAVES_CONTEXTO = ['rota', 'versao_console', 'navegador', 'erros', 'agente_online'];

function lerJson(texto: unknown): any {
  if (texto === null || texto === undefined || texto === '') return null;
  if (typeof texto !== 'string') return texto;
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** TINYINT → boolean; ausente (linha anterior à coluna) conta como desligada só se vier 0. */
function iaAtiva(linha: any): boolean {
  return linha?.ia_ativa === undefined || linha?.ia_ativa === null ? true : Number(linha.ia_ativa) === 1;
}

/** Linha do banco → Mensagem da API: `dados` (TEXT com JSON) sai como objeto ou null. */
export function paraMensagem(linha: any): Mensagem {
  const dados = lerJson(linha?.dados);
  return { ...linha, dados: dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : null };
}

function paraConversa(linha: any): Conversa {
  return { ...linha, contexto: lerJson(linha.contexto), ia_ativa: iaAtiva(linha), pediu_atendente_em: linha.pediu_atendente_em ?? null, arquivada_em: linha.arquivada_em ?? null, limpa_ate_id: linha.limpa_ate_id ?? null };
}

function bytes(valor: unknown): number {
  return Buffer.byteLength(JSON.stringify(valor), 'utf8');
}

/** Contexto da abertura: no máx. 8 KB. Corta primeiro os erros (do mais antigo ao mais novo ficam os iniciais). */
export function limitarContexto(contexto: unknown): string {
  const bruto: any = contexto && typeof contexto === 'object' && !Array.isArray(contexto) ? contexto : {};
  const base: any = {};
  for (const k of CHAVES_CONTEXTO) if (bruto[k] !== undefined) base[k] = bruto[k];
  if (Array.isArray(base.erros)) {
    base.erros = base.erros.slice(0, MAX_ERROS).map((e: unknown) => String(e).slice(0, MAX_ERRO_CHARS));
  }
  while (bytes(base) > MAX_CONTEXTO_BYTES && Array.isArray(base.erros) && base.erros.length > 0) {
    base.erros.pop();
  }
  if (bytes(base) > MAX_CONTEXTO_BYTES) {
    for (const k of Object.keys(base)) if (typeof base[k] === 'string') base[k] = base[k].slice(0, 200);
  }
  if (bytes(base) > MAX_CONTEXTO_BYTES) {
    return JSON.stringify({ rota: typeof base.rota === 'string' ? base.rota.slice(0, 200) : null });
  }
  return JSON.stringify(base);
}

function textoValido(texto: unknown): string {
  const t = typeof texto === 'string' ? texto.trim() : '';
  if (t.length < 1 || t.length > MAX_TEXTO) throw new BadRequestException('mensagem vazia ou longa demais');
  return t;
}

@Injectable()
export class SuporteConversasService implements OnModuleInit {
  private readonly logger = new Logger(SuporteConversasService.name);
  private respondedor: RespondedorIa | null = null;
  /** A IA de suporte está ligada e configurada agora (registrado junto com o respondedor). */
  private iaLigada: () => boolean = () => true;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly diagnostico?: DiagnosticoService,
  ) {}

  definirRespondedor(fn: RespondedorIa | null, ligada?: () => boolean): void {
    this.respondedor = fn;
    this.iaLigada = ligada ?? (() => true);
  }

  /** A IA responde nesta conversa: há respondedor, ela está ligada e configurada, e a conversa segue com IA. */
  private iaRespondeAqui(conversa: any): boolean {
    if (!this.respondedor) return false;
    let ligada = false;
    try {
      ligada = !!this.iaLigada();
    } catch {
      ligada = false;
    }
    return ligada && conversa?.status === 'aberta' && iaAtiva(conversa);
  }

  /** Dispara a IA sem esperar e sem deixar erro escapar (nem síncrono nem assíncrono). */
  private dispararIa(idConversa: number): void {
    const fn = this.respondedor;
    if (!fn) return;
    setImmediate(() => {
      try {
        Promise.resolve(fn(idConversa)).catch((e: any) => this.logger.warn(`IA de suporte (conversa ${idConversa}): ${e?.message ?? e}`));
      } catch (e: any) {
        this.logger.warn(`IA de suporte (conversa ${idConversa}): ${e?.message ?? e}`);
      }
    });
  }

  async porId(idConversa: number): Promise<Conversa | null> {
    const linha = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
    return linha ? paraConversa(linha) : null;
  }

  /**
   * Avisa o console de quem abriu a conversa que há mensagem nova. Só o id da conversa vai no socket
   * (o texto o cliente busca por REST). Nunca lança: o aviso é conforto, o REST é a fonte.
   */
  avisarConsole(conversa: Conversa): void {
    try {
      const dados = { id_conversa: conversa.id };
      if (conversa.aberta_por_tipo === 'funcionario_portaria') {
        if (conversa.aberta_por_id) this.realtime?.emitirPorteiro(conversa.aberta_por_id, 'suporte:mensagem', dados);
      } else if (conversa.aberta_por_tipo === 'sindico') {
        this.realtime?.emitToCondominio(conversa.id_condominio, 'suporte:mensagem', dados);
      }
    } catch {
      /* aviso é best-effort */
    }
  }

  /** O timer só nasce aqui (os testes não chamam onModuleInit). */
  onModuleInit(): void {
    // Retenção: warm-up de 3 min + tick de 1 h; intervaloMinimoMs (persistido) garante 1 execução a cada 6 h
    // no cluster, mesmo com deploys frequentes zerando os timers.
    const limpar = () =>
      void executarComLock(this.prisma, 'suporte-conversas:limpar', async () => { await this.limparAntigas(); }, { intervaloMinimoMs: 6 * 3600_000 });
    setTimeout(limpar, 3 * 60_000).unref?.();
    setInterval(limpar, 3600_000).unref?.();
  }

  private procurarAtual(idCondominio: number, quem: Abridor) {
    return this.prisma.suporte_Conversas.findFirst({
      where: { id_condominio: idCondominio, aberta_por_tipo: quem.tipo, aberta_por_id: quem.id, status: { in: ABERTAS } },
      orderBy: { id: 'asc' },
    });
  }

  /**
   * Conversa em andamento; se não há, a resolvida há menos de 24 h cujas respostas da operadora o console
   * ainda não leu (quem recarregou o console depois do "resolvido" ainda vê a última resposta). Depois do
   * POST /lidas volta a ser null.
   */
  async atual(idCondominio: number, quem: Abridor, agora = new Date()): Promise<Conversa | null> {
    const linha = await this.procurarAtual(idCondominio, quem);
    if (linha) return paraConversa(linha);
    const resolvida = await this.prisma.suporte_Conversas.findFirst({
      where: {
        id_condominio: idCondominio, aberta_por_tipo: quem.tipo, aberta_por_id: quem.id,
        status: 'resolvida',
        resolvida_em: { gte: new Date(agora.getTime() - DIA_MS) },
        arquivada_em: null,
        mensagens: { some: { autor_tipo: 'operadora', lida_em: null } },
      },
      orderBy: { id: 'desc' },
    });
    return resolvida ? paraConversa(resolvida) : null;
  }

  /** Abre a conversa ou volta para a atual (acrescentando a mensagem). Find + create sob lock: duas abas = uma conversa. */
  async abrirOuAtual(
    idCondominio: number,
    quem: Abridor,
    primeira: { texto: string; contexto: object },
  ): Promise<{ conversa: Conversa; nova: boolean }> {
    const texto = textoValido(primeira.texto);
    const autor: AutorMensagem = { tipo: quem.tipo === 'sindico' ? 'sindico' : 'porteiro', id: quem.id, nome: quem.nome };

    // comLock (e não executarComLock): erro de dentro da função (429, banco) é propagado, não engolido.
    const r = await comLock(
      this.prisma as any,
      `suporte-conversa:${idCondominio}:${quem.tipo}:${quem.id}`,
      async (): Promise<{ conversa: Conversa; nova: boolean }> => {
        const existente = await this.procurarAtual(idCondominio, quem);
        if (existente) {
          await this.enviar(existente.id, autor, texto);
          return { conversa: paraConversa(existente), nova: false };
        }
        const agora = new Date();
        const linha = await this.prisma.suporte_Conversas.create({
          data: {
            id_condominio: idCondominio,
            aberta_por_tipo: quem.tipo,
            aberta_por_id: quem.id,
            aberta_por_nome: quem.nome,
            status: 'aberta',
            contexto: limitarContexto(primeira.contexto),
            criada_em: agora,
            atualizada_em: agora,
          },
        });
        await this.prisma.suporte_Mensagens.create({
          data: { id_conversa: linha.id, autor_tipo: autor.tipo, autor_id: autor.id, autor_nome: autor.nome, tipo: 'texto', texto, criada_em: agora },
        });
        return { conversa: paraConversa(linha), nova: true };
      },
      { esperaSegundos: 5 },
    );
    if (r.obtido) {
      // Conversa existente: o `enviar` de dentro do lock já disparou a IA.
      if (r.valor.nova) this.dispararIa(r.valor.conversa.id);
      return r.valor;
    }

    // Não pegou o lock: quem está com ele provavelmente está abrindo a mesma conversa.
    const existente = await this.procurarAtual(idCondominio, quem);
    if (existente) {
      await this.enviar(existente.id, autor, texto);
      return { conversa: paraConversa(existente), nova: false };
    }
    throw new ServiceUnavailableException('Não foi possível abrir a conversa agora. Tente de novo.');
  }

  /**
   * Botão Resolver do painel Saúde (R6): abre (ou reaproveita) a conversa de quem clicou, sob o mesmo lock do
   * `abrirOuAtual`, e grava a mensagem dele e a mensagem `diagnostico` com a execução que o painel já rodou. **Não**
   * dispara a IA: o diagnóstico está pronto e os botões funcionam (a execução é anexada à conversa pelo controller).
   * O autor do diagnóstico é a IA quando ela responde nesta conversa (ela lê os ids das correções no histórico);
   * senão, `sistema`. Avisa o console no fim.
   * `anexar(idConversa)`: roda sob o lock, antes de gravar; `false` → 404 sem gravar nada (clique duplo: o segundo
   * pedido acha a conversa do primeiro e a execução já anexada).
   */
  async abrirComDiagnostico(
    idCondominio: number,
    quem: Abridor,
    texto: string,
    execucao: Execucao,
    anexar?: (idConversa: number) => Promise<boolean>,
  ): Promise<{ conversa: Conversa; nova: boolean }> {
    const limpo = textoValido(String(texto ?? '').slice(0, MAX_TEXTO));
    const autor: AutorMensagem = { tipo: quem.tipo === 'sindico' ? 'sindico' : 'porteiro', id: quem.id, nome: quem.nome };
    const gravar = async (linha: any, nova: boolean): Promise<{ conversa: Conversa; nova: boolean }> => {
      if (anexar && !(await anexar(linha.id))) throw new NotFoundException('diagnóstico não encontrado');
      const daIa = this.iaRespondeAqui(linha);
      const agora = new Date();
      await this.prisma.suporte_Mensagens.create({
        data: { id_conversa: linha.id, autor_tipo: autor.tipo, autor_id: autor.id, autor_nome: autor.nome, tipo: 'texto', texto: limpo, criada_em: agora },
      });
      await this.prisma.suporte_Mensagens.create({
        data: {
          id_conversa: linha.id,
          autor_tipo: daIa ? 'ia' : 'sistema',
          autor_id: null,
          autor_nome: daIa ? AUTOR_IA : 'Prestare',
          tipo: 'diagnostico',
          texto: textoDiagnostico(execucao).slice(0, MAX_TEXTO),
          dados: JSON.stringify({ execucao }),
          criada_em: agora,
        },
      });
      if (!nova) await this.prisma.suporte_Conversas.updateMany({ where: { id: linha.id }, data: { atualizada_em: agora } });
      return { conversa: paraConversa(linha), nova };
    };

    const r = await comLock(
      this.prisma as any,
      `suporte-conversa:${idCondominio}:${quem.tipo}:${quem.id}`,
      async (): Promise<{ conversa: Conversa; nova: boolean }> => {
        const existente = await this.procurarAtual(idCondominio, quem);
        if (existente) return gravar(existente, false);
        const agora = new Date();
        // IA desligada ou sem configuração: a conversa já nasce só humana (sem "Falar com atendente" à toa).
        const semIa = !this.iaRespondeAqui({ status: 'aberta', ia_ativa: 1 });
        const linha = await this.prisma.suporte_Conversas.create({
          data: {
            id_condominio: idCondominio,
            aberta_por_tipo: quem.tipo,
            aberta_por_id: quem.id,
            aberta_por_nome: quem.nome,
            status: 'aberta',
            contexto: limitarContexto({ rota: '/saude' }),
            criada_em: agora,
            atualizada_em: agora,
            ...(semIa ? { ia_ativa: 0 } : {}),
          },
        });
        return gravar(linha, true);
      },
      { esperaSegundos: 5 },
    );
    let saida: { conversa: Conversa; nova: boolean };
    if (r.obtido) {
      saida = r.valor;
    } else {
      // Não pegou o lock: quem está com ele provavelmente está abrindo a mesma conversa.
      const existente = await this.procurarAtual(idCondominio, quem);
      if (!existente) throw new ServiceUnavailableException('Não foi possível abrir a conversa agora. Tente de novo.');
      saida = await gravar(existente, false);
    }
    this.avisarConsole(saida.conversa);
    return saida;
  }

  /**
   * `opcoes.limpaAteId`: só a leitura do console passa (o "Limpar tela" esconde o que veio até ali). O CRM e a IA
   * chamam sem opções e veem a conversa inteira.
   */
  async mensagens(idConversa: number, depoisDe?: number, opcoes?: { limpaAteId?: number | null }): Promise<Mensagem[]> {
    const where: any = { id_conversa: idConversa };
    const limpa = opcoes?.limpaAteId ?? null;
    const temCursor = depoisDe !== undefined && depoisDe !== null;
    if (temCursor || limpa !== null) where.id = { gt: Math.max(temCursor ? depoisDe! : 0, limpa ?? 0) };
    let lista: Mensagem[];
    if (depoisDe !== undefined && depoisDe !== null) {
      lista = (await this.prisma.suporte_Mensagens.findMany({ where, orderBy: { id: 'asc' }, take: 200 })).map(paraMensagem);
    } else {
      // Sem cursor: as 200 mais recentes (em ordem cronológica), não as 200 mais antigas.
      const recentes = await this.prisma.suporte_Mensagens.findMany({ where, orderBy: { id: 'desc' }, take: 200 });
      lista = recentes.reverse().map(paraMensagem);
    }
    return this.comEstadoAtualDoDiagnostico(idConversa, lista);
  }

  /**
   * A mensagem `diagnostico` guarda um retrato do momento da gravação. Na leitura, sobrescreve (sem gravar nada)
   * o estado/texto das correções e acrescenta `resolveu`, com os valores atuais da execução (do condomínio da conversa).
   */
  private async comEstadoAtualDoDiagnostico(idConversa: number, lista: Mensagem[]): Promise<Mensagem[]> {
    const diag = lista.filter((m: any) => m.tipo === 'diagnostico' && m.dados?.execucao?.id);
    if (!diag.length || !this.diagnostico) return lista;
    try {
      const conversa = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
      if (!conversa) return lista;
      const estados = await this.diagnostico.estadosAtuais(diag.map((m: any) => String(m.dados.execucao.id)), conversa.id_condominio);
      return lista.map((m: any) => {
        if (m.tipo !== 'diagnostico' || !m.dados?.execucao?.id) return m;
        const atual = estados.get(String(m.dados.execucao.id));
        if (!atual) return m;
        const correcoes = Array.isArray(m.dados.execucao.correcoes)
          ? m.dados.execucao.correcoes.map((c: any) => {
              const a = atual.correcoes.find((x) => x.id === c.id || x.codigo === c.codigo);
              return a ? { ...c, estado: a.estado, texto: a.texto } : c;
            })
          : m.dados.execucao.correcoes;
        return { ...m, dados: { ...m.dados, execucao: { ...m.dados.execucao, correcoes, resolveu: atual.resolveu } } };
      });
    } catch (err: any) {
      this.logger.warn(`Falha ao atualizar estado do diagnóstico da conversa ${idConversa}: ${err?.message ?? err}`);
      return lista;
    }
  }

  async enviar(idConversa: number, autor: AutorMensagem, texto: string): Promise<Mensagem> {
    const limpo = textoValido(texto);
    const conversa = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
    if (!conversa) throw new NotFoundException('conversa não encontrada');
    if (conversa.status === 'resolvida' && conversa.arquivada_em) throw new ConflictException('conversa arquivada');
    if (conversa.status === 'resolvida') throw new BadRequestException('conversa resolvida');

    const agora = new Date();
    const recentes = await this.prisma.suporte_Mensagens.count({
      where: {
        id_conversa: idConversa,
        autor_tipo: autor.tipo === 'operadora' ? 'operadora' : { in: ['porteiro', 'sindico'] },
        criada_em: { gt: new Date(agora.getTime() - 60_000) },
      },
    });
    if (recentes >= MAX_POR_MINUTO) throw new HttpException('muitas mensagens, aguarde um minuto', 429);

    const msg = await this.prisma.suporte_Mensagens.create({
      data: { id_conversa: idConversa, autor_tipo: autor.tipo, autor_id: autor.id, autor_nome: autor.nome, tipo: 'texto', texto: limpo, criada_em: agora },
    });
    // Resposta da operadora = humano no atendimento: a IA para de responder nesta conversa.
    const data: any = autor.tipo === 'operadora' ? { atualizada_em: agora, ia_ativa: 0 } : { atualizada_em: agora };
    await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa }, data });
    if (autor.tipo !== 'operadora' && conversa.status === 'aberta' && iaAtiva(conversa)) this.dispararIa(idConversa);
    return paraMensagem(msg);
  }

  /**
   * Resposta da IA de suporte. Só grava se a conversa ainda está `aberta` com a IA ligada (a operadora pode
   * ter assumido ou o porteiro chamado atendente enquanto a IA pensava). Devolve null quando não grava.
   */
  async gravarDaIa(
    idConversa: number,
    m: { texto: string; tipo?: 'texto' | 'guia' | 'diagnostico'; dados?: Record<string, unknown> | null },
  ): Promise<Mensagem | null> {
    const conversa = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
    if (!conversa || conversa.status !== 'aberta' || !iaAtiva(conversa)) return null;
    const texto = String(m.texto ?? '').trim().slice(0, MAX_TEXTO);
    if (!texto) return null;
    const agora = new Date();
    const msg = await this.prisma.suporte_Mensagens.create({
      data: {
        id_conversa: idConversa, autor_tipo: 'ia', autor_id: null, autor_nome: AUTOR_IA,
        tipo: m.tipo ?? 'texto', texto, dados: m.dados ? JSON.stringify(m.dados) : null, criada_em: agora,
      },
    });
    await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa }, data: { atualizada_em: agora } });
    return paraMensagem(msg);
  }

  /** Mensagem de sistema na conversa (resultado de correção aplicada). Não liga nem desliga a IA. */
  async gravarSistema(idConversa: number, texto: string): Promise<Mensagem | null> {
    const limpo = String(texto ?? '').trim().slice(0, MAX_TEXTO);
    if (!limpo) return null;
    const agora = new Date();
    const msg = await this.prisma.suporte_Mensagens.create({
      data: { id_conversa: idConversa, autor_tipo: 'sistema', autor_id: null, autor_nome: 'Prestare', tipo: 'sistema', texto: limpo, criada_em: agora },
    });
    await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa }, data: { atualizada_em: agora } });
    return paraMensagem(msg);
  }

  /**
   * IA de suporte desligada (`SUPORTE_IA=0`) ou sem configuração: a conversa deixa de ter IA, senão o console
   * mostra "Assistente está digitando…" e o CRM "IA atendendo" sem ninguém responder. Condicional (só a
   * primeira vez muda algo; depois disso o envio nem dispara a IA). Avisa o console para ele reler a conversa.
   */
  async desligarIa(idConversa: number): Promise<boolean> {
    const r = await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa, ia_ativa: 1 }, data: { ia_ativa: 0 } });
    if (r.count !== 1) return false;
    const conversa = await this.porId(idConversa);
    if (conversa) this.avisarConsole(conversa);
    return true;
  }

  /**
   * Quantas respostas a IA já deu nesta conversa (teto por conversa). As mensagens `diagnostico` acompanham
   * uma resposta (uma por execução) e não contam.
   */
  contarDaIa(idConversa: number): Promise<number> {
    return this.prisma.suporte_Mensagens.count({ where: { id_conversa: idConversa, autor_tipo: 'ia', tipo: { not: 'diagnostico' } } });
  }

  /**
   * Chama um atendente humano: desliga a IA, marca `pediu_atendente_em` (o CRM destaca) e grava a mensagem
   * de sistema. Usado pelo botão "Falar com atendente" do console, pela ferramenta `chamar_atendente` da IA,
   * pela falha da IA e pelo teto de respostas. Idempotente: o segundo pedido não duplica a mensagem.
   * Em conversa já em atendimento só desliga a IA (já há humano).
   */
  async pedirAtendente(
    idConversa: number,
    texto: string = TEXTO_ATENDENTE_CHAMADO,
    agora = new Date(),
  ): Promise<{ conversa: Conversa; mensagem: Mensagem | null }> {
    const linha = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
    if (!linha) throw new NotFoundException('conversa não encontrada');
    if (linha.status === 'resolvida') throw new BadRequestException('conversa resolvida');

    // Já há humano (em atendimento) ou o atendente já foi chamado: só garante a IA desligada, sem mensagem.
    if (linha.status === 'em_atendimento' || linha.pediu_atendente_em) {
      if (iaAtiva(linha)) {
        await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa }, data: { ia_ativa: 0, atualizada_em: agora } });
      }
      return { conversa: paraConversa({ ...linha, ia_ativa: 0 }), mensagem: null };
    }

    // Update condicional: em clique duplo simultâneo só um pedido passa (count 1) e grava a mensagem.
    const data = { ia_ativa: 0, pediu_atendente_em: agora, atualizada_em: agora };
    const r = await this.prisma.suporte_Conversas.updateMany({
      where: { id: idConversa, status: 'aberta', pediu_atendente_em: null },
      data,
    });
    if (r.count !== 1) {
      const atual = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
      if (!atual || atual.status === 'resolvida') throw new BadRequestException('conversa resolvida ou inexistente');
      return { conversa: paraConversa(atual), mensagem: null };
    }
    const mensagem = await this.prisma.suporte_Mensagens.create({
      data: {
        id_conversa: idConversa, autor_tipo: 'sistema', autor_id: null, autor_nome: 'Prestare',
        tipo: 'sistema', texto: String(texto).slice(0, MAX_TEXTO), criada_em: agora,
      },
    });
    return { conversa: paraConversa({ ...linha, ...data }), mensagem: paraMensagem(mensagem) };
  }

  /**
   * "Arquivar"/"Nova conversa" do console: encerra a conversa pela portaria. A IA para (ia_ativa=0 e status
   * resolvida: `gravarDaIa` descarta a resposta que estiver em curso). Idempotente: a segunda chamada não grava
   * nada. Conversa que a operadora já resolveu só ganha `arquivada_em` (o que ela escreveu em como_resolveu fica).
   */
  async arquivar(idConversa: number, agora = new Date()): Promise<{ conversa: Conversa; mensagem: Mensagem | null }> {
    let linha = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
    if (!linha) throw new NotFoundException('conversa não encontrada');
    // Até 3 tentativas: o update é condicionado ao status lido (a operadora pode resolver no meio e o que ela
    // escreveu em como_resolveu não pode ser sobrescrito).
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      if (linha.arquivada_em) return { conversa: paraConversa(linha), mensagem: null };
      const data: any =
        linha.status === 'resolvida'
          ? { arquivada_em: agora, ia_ativa: 0, atualizada_em: agora }
          : {
              status: 'resolvida', resolvida_em: agora, arquivada_em: agora, ia_ativa: 0, atualizada_em: agora,
              como_resolveu: COMO_RESOLVEU_ARQUIVADA,
            };
      const r = await this.prisma.suporte_Conversas.updateMany({
        where: { id: idConversa, arquivada_em: null, status: linha.status },
        data,
      });
      if (r.count === 1) {
        const mensagem = await this.gravarSistema(idConversa, TEXTO_ARQUIVADA);
        return { conversa: paraConversa({ ...linha, ...data }), mensagem };
      }
      // Perdeu a corrida: outro arquivar (já gravou a mensagem) ou o status mudou (relê e tenta de novo).
      const atual = await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } });
      if (!atual) throw new NotFoundException('conversa não encontrada');
      linha = atual;
    }
    return { conversa: paraConversa(linha), mensagem: null };
  }

  /** "Limpar tela": o console passa a esconder tudo até a última mensagem de agora. O histórico fica no banco (CRM). */
  async limpar(idConversa: number): Promise<{ limpa_ate_id: number | null }> {
    const ultima = await this.prisma.suporte_Mensagens.findFirst({ where: { id_conversa: idConversa }, orderBy: { id: 'desc' }, select: { id: true } });
    const id = ultima?.id ?? null;
    if (id !== null) await this.prisma.suporte_Conversas.updateMany({ where: { id: idConversa }, data: { limpa_ate_id: id } });
    return { limpa_ate_id: id };
  }

  /** Quantas arquivadas a lista "Arquivadas" mostra (no máximo 20, como a lista). */
  async contarArquivadas(idCondominio: number, quem: Abridor): Promise<number> {
    const n = await this.prisma.suporte_Conversas.count({
      where: { id_condominio: idCondominio, aberta_por_tipo: quem.tipo, aberta_por_id: quem.id, arquivada_em: { not: null } },
    });
    return Math.min(n, MAX_ARQUIVADAS);
  }

  /** As 20 últimas conversas arquivadas de quem abriu (lista "Arquivadas" do console). */
  async arquivadas(idCondominio: number, quem: Abridor): Promise<ConversaArquivada[]> {
    const linhas: any[] = await this.prisma.suporte_Conversas.findMany({
      where: { id_condominio: idCondominio, aberta_por_tipo: quem.tipo, aberta_por_id: quem.id, arquivada_em: { not: null } },
      orderBy: { arquivada_em: 'desc' },
      take: MAX_ARQUIVADAS,
      include: { mensagens: { where: { autor_tipo: { in: ['porteiro', 'sindico'] } }, orderBy: { id: 'asc' }, take: 1 } },
    });
    return linhas.map((l) => ({
      id: l.id,
      criada_em: l.criada_em,
      arquivada_em: l.arquivada_em,
      resumo: String(l.mensagens?.[0]?.texto ?? '').trim().slice(0, MAX_RESUMO),
    }));
  }

  /** Marca como lidas as mensagens do OUTRO lado. */
  async marcarLidas(idConversa: number, lado: 'console' | 'operadora'): Promise<void> {
    const doOutroLado = lado === 'console' ? ['operadora', 'sistema', 'ia'] : ['porteiro', 'sindico'];
    await this.prisma.suporte_Mensagens.updateMany({
      where: { id_conversa: idConversa, lida_em: null, autor_tipo: { in: doOutroLado } },
      data: { lida_em: new Date() },
    });
  }

  async assumir(idConversa: number, op: { id: number; nome: string }): Promise<Conversa> {
    const r = await this.prisma.suporte_Conversas.updateMany({
      where: { id: idConversa, status: { in: ABERTAS } },
      // Humano assumiu: a IA para de responder nesta conversa.
      data: { status: 'em_atendimento', atendente_id: op.id, atendente_nome: op.nome, atualizada_em: new Date(), ia_ativa: 0 },
    });
    if (r.count !== 1) throw new BadRequestException('conversa resolvida ou inexistente');
    return paraConversa(await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } }));
  }

  async resolver(
    idConversa: number,
    op: { id: number; nome: string },
    r: { causa: CausaSuporte; como_resolveu: string },
  ): Promise<Conversa> {
    if (!(CAUSAS_SUPORTE as readonly string[]).includes(r?.causa as string)) throw new BadRequestException('causa inválida');
    const como = typeof r.como_resolveu === 'string' ? r.como_resolveu.trim() : '';
    if (como.length < 5 || como.length > 500) throw new BadRequestException('como foi resolvido: de 5 a 500 caracteres');
    const agora = new Date();
    const res = await this.prisma.suporte_Conversas.updateMany({
      where: { id: idConversa, status: { in: ABERTAS } },
      data: {
        status: 'resolvida', resolvida_em: agora, atualizada_em: agora, causa: r.causa, como_resolveu: como,
        atendente_id: op.id, atendente_nome: op.nome,
      },
    });
    if (res.count !== 1) throw new BadRequestException('conversa resolvida ou inexistente');
    return paraConversa(await this.prisma.suporte_Conversas.findFirst({ where: { id: idConversa } }));
  }

  async listarParaCrm(filtro: { status?: 'abertas' | 'resolvidas'; limite?: number }): Promise<ConversaResumo[]> {
    const limite = Math.min(Math.max(filtro.limite ?? 100, 1), 500);
    const consulta = (status: any, take: number) =>
      this.prisma.suporte_Conversas.findMany({
        where: { status },
        orderBy: { atualizada_em: 'desc' },
        take,
        include: { condominio: { select: { nome: true } } },
      }) as Promise<any[]>;
    // Abertas primeiro NA CONSULTA: com o limite, uma aberta antiga nunca fica de fora por causa das resolvidas.
    let linhas: any[] = [];
    if (filtro.status !== 'resolvidas') linhas = await consulta({ in: ABERTAS }, limite);
    if (filtro.status !== 'abertas' && linhas.length < limite) {
      linhas = linhas.concat(await consulta('resolvida', limite - linhas.length));
    }
    const ids = linhas.map(l => l.id);
    const naoLidas: any[] = ids.length
      ? await (this.prisma.suporte_Mensagens as any).groupBy({
          by: ['id_conversa'],
          where: { id_conversa: { in: ids }, lida_em: null, autor_tipo: { in: ['porteiro', 'sindico'] } },
          _count: { _all: true },
          _min: { criada_em: true },
        })
      : [];
    const porConversa = new Map<number, any>(naoLidas.map(n => [n.id_conversa, n]));
    const resumos = linhas.map((l): ConversaResumo => {
      const n = porConversa.get(l.id);
      return {
        id: l.id,
        id_condominio: l.id_condominio,
        condominio_nome: l.condominio?.nome ?? null,
        aberta_por_tipo: l.aberta_por_tipo,
        aberta_por_nome: l.aberta_por_nome,
        status: l.status,
        atendente_nome: l.atendente_nome ?? null,
        rota: lerJson(l.contexto)?.rota ?? null,
        criada_em: l.criada_em,
        atualizada_em: l.atualizada_em,
        esperando_desde: n?._min?.criada_em ?? null,
        nao_lidas: n?._count?._all ?? 0,
        causa: l.causa ?? null,
        ia_ativa: iaAtiva(l),
        pediu_atendente_em: l.pediu_atendente_em ?? null,
        arquivada_em: l.arquivada_em ?? null,
      };
    });
    const peso = (s: string) => (s === 'resolvida' ? 1 : 0);
    return resumos.sort((a, b) => peso(a.status) - peso(b.status) || b.atualizada_em.getTime() - a.atualizada_em.getTime());
  }

  /** Selo do menu do CRM: conversas abertas e mensagens do console ainda não lidas pela operadora. */
  async contagem(): Promise<{ abertas: number; nao_lidas: number }> {
    const [abertas, nao_lidas] = await Promise.all([
      this.prisma.suporte_Conversas.count({ where: { status: { in: ABERTAS } } }),
      this.prisma.suporte_Mensagens.count({
        where: { lida_em: null, autor_tipo: { in: ['porteiro', 'sindico'] }, conversa: { status: { in: ABERTAS } } },
      }),
    ]);
    return { abertas, nao_lidas };
  }

  /** Mensagens saem em cascata (FK). */
  async limparAntigas(agora = new Date()): Promise<number> {
    const r = await this.prisma.suporte_Conversas.deleteMany({
      where: { resolvida_em: { lt: new Date(agora.getTime() - RETENCAO_DIAS * DIA_MS) } },
    });
    return r.count;
  }
}
