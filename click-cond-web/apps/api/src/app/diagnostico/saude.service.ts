import { randomBytes } from 'crypto';
import { ConflictException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SuporteService } from '../suporte/suporte.service';
import { lerBiometriaAutorizada, REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { calcularIdade } from '../common/idade.util';
import { Alvo, Ficha, QuemAge } from './diagnostico.tipos';
import { DiagnosticoService } from './diagnostico.service';
import { comPrazo, rotuloDoCadastro } from './fichas/ficha-pessoa';
import { refFoto } from './envios.service';
import { AchadoValido, RostosColecaoService } from './rostos/rostos-colecao.service';

export type TipoItemSaude = 'foto_ruim' | 'foto_a_refazer' | 'rosto_erro' | 'rosto_pendente' | 'aguardando_aceite' | 'sem_app'
  | 'agente_offline' | 'aparelho_offline' | 'relogio' | 'pin_erro' | 'encomenda_sem_aviso' | 'rosto_duplicado' | 'rosto_trocado';

export interface ItemSaude {
  /** `${tipo}:${alvo.tipo}:${alvo.id ?? 0}` */
  chave: string;
  tipo: TipoItemSaude;
  titulo: string;
  texto: string;
  desde?: string | null;
  alvo: Alvo;
  ficha: Ficha['id'];
  acao: 'aplicar' | 'conversar';
}
export interface GrupoSaude { tipo: TipoItemSaude; titulo: string; total: number; itens: ItemSaude[]; naoVerificado?: boolean }
export interface PainelSaude {
  geradoEm: string;
  ultimaVarreduraEm: string | null;
  /** R16: o síndico desligou a conferência noturna → sem o grupo `foto_ruim`. */
  varreduraLigada: boolean;
  grupos: GrupoSaude[];
}
export interface ResumoGrupoSaude { tipo: TipoItemSaude; titulo: string; total: number; naoVerificado?: boolean }
/** Resposta do botão Resolver (R6): correção `sozinha` aplicada na hora, ou o chat abre com o diagnóstico pronto. */
export type RespostaResolver =
  | { acao: 'aplicada'; ok: boolean; texto: string; idExecucao: string }
  | { acao: 'chat'; idExecucao: string; rotulo: string };
export const TEXTO_ITEM_RESOLVIDO = 'Esse item já foi resolvido.';
/** Prazo da trava do Resolver: cobre a ficha (prazo de 4 s por consulta) e a correção mais lenta. */
const TRAVA_RESOLVER_MS = 90_000;

/**
 * Cada tipo de item do painel (R4) e o "voltou" da varredura (R10):
 * - `ficha` e `codigo`: a verificação da ficha que acusa o mesmo problema (código exato, com o id do aparelho);
 * - `sozinha`: a correção que o Resolver aplica na hora, quando a ficha a oferecer com autonomia `sozinha`;
 * - `voltou: false`: o item não conta como "voltou" (revisão 16/12: foto a refazer e aguardando aceite dependem
 *   do morador, e o agente offline não está na lista da R10).
 */
export const MAPA_ITEM: Record<TipoItemSaude, {
  ficha: Ficha['id'];
  codigo: string | ((alvo: Alvo) => string);
  sozinha?: string | ((alvo: Alvo) => string);
  voltou?: false;
}> = {
  foto_ruim: { ficha: 'pessoa', codigo: 'foto' },
  foto_a_refazer: { ficha: 'pessoa', codigo: 'foto', voltou: false },
  rosto_erro: { ficha: 'pessoa', codigo: 'gravacao', sozinha: 'regravar_rosto' },
  rosto_pendente: { ficha: 'pessoa', codigo: 'gravacao', sozinha: 'regravar_rosto' },
  aguardando_aceite: { ficha: 'pessoa', codigo: 'consentimento', voltou: false },
  sem_app: { ficha: 'app', codigo: 'aparelhos' },
  agente_offline: { ficha: 'aparelhos', codigo: 'agente', voltou: false },
  aparelho_offline: { ficha: 'aparelhos', codigo: (a) => `online:${a.id}` },
  relogio: { ficha: 'aparelhos', codigo: (a) => `relogio:${a.id}`, sozinha: (a) => `acertar_relogio:${a.id}` },
  pin_erro: { ficha: 'convite', codigo: 'pin_terminal', sozinha: 'regravar_pin' },
  encomenda_sem_aviso: { ficha: 'entrega', codigo: 'aviso' },
  // Entrega C: aviso para conferir; o Resolver abre o chat (a ficha oferece "tirar o aviso" com confirmação).
  rosto_duplicado: { ficha: 'pessoa', codigo: 'rosto_duplicado', voltou: false },
  rosto_trocado: { ficha: 'pessoa', codigo: 'rosto_trocado', voltou: false },
};

/** Código do mapa para o alvo (função ou texto). */
export const resolverCodigo = (c: string | ((alvo: Alvo) => string), alvo: Alvo): string =>
  typeof c === 'function' ? c(alvo) : c;

export const TITULO_GRUPO: Record<TipoItemSaude, string> = {
  foto_ruim: 'Fotos que não servem para o facial',
  foto_a_refazer: 'Foto nova pedida ao morador',
  rosto_erro: 'Rosto com erro no facial',
  rosto_pendente: 'Rosto esperando gravação no facial',
  aguardando_aceite: 'Aguardando o aceite da biometria no app',
  sem_app: 'Moradores sem o app no celular',
  agente_offline: 'Computador da portaria sem resposta',
  aparelho_offline: 'Aparelhos offline',
  relogio: 'Relógio errado no aparelho',
  pin_erro: 'PIN com problema no facial',
  encomenda_sem_aviso: 'Encomendas sem aviso ao morador',
  rosto_duplicado: 'Possível cadastro duplicado',
  rosto_trocado: 'Foto do cadastro pode ser de outra pessoa',
};

const ORDEM: TipoItemSaude[] = [
  'agente_offline', 'aparelho_offline', 'relogio', 'rosto_erro', 'rosto_pendente', 'pin_erro', 'foto_ruim', 'foto_a_refazer',
  'rosto_duplicado', 'rosto_trocado', 'encomenda_sem_aviso', 'aguardando_aceite', 'sem_app',
];

const PRAZO_GRUPO_MS = 4_000;
const CACHE_MS = 60_000;
const MIN = 60_000;
const PENDENTE_APOS_MS = 30 * MIN;
const ENCOMENDA_APOS_MS = 2 * 60 * MIN;
const FOTO_PEDIDA_JANELA_MS = 30 * 24 * 60 * MIN;
const DESVIO_RELOGIO_MAX_S = 60;
/** Listas grandes (aguardando aceite, sem app): o total e os primeiros. */
const MAX_ITENS = 50;
/** Busca do painel: de 2 a 60 letras (menos que 2 é ignorada). */
export const BUSCA_MIN = 2;
export const BUSCA_MAX = 60;
/** Paginação dentro do grupo (`tipo` + `desde`). */
export const LIMITE_PADRAO = 50;
export const LIMITE_MAX = 100;
export const TIPOS_ITEM_SAUDE: ReadonlySet<string> = new Set<string>(Object.keys(MAPA_ITEM));

export interface ConsultaSaude { tipo?: TipoItemSaude; busca?: string; limite: number; desde: number }

/** Palavras de unidade que o porteiro digita ou não ("bloco a 106" = "A-106"). */
const PALAVRAS_UNIDADE = /\b(bloco|bl|apto|apartamento|ap)\b/g;
const semAcento = (t: string): string => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Só letras e números, sem acento e em minúscula ("Bloco A-106" → "blocoa106"). */
export const normalizarBusca = (t: string): string => semAcento(t).replace(/[^a-z0-9]/g, '');
const normalizarSemUnidade = (t: string): string => normalizarBusca(semAcento(t).replace(PALAVRAS_UNIDADE, ' '));

/** O texto procurado casa com algum destes campos (com e sem as palavras "bloco"/"apto"). */
export function casaBusca(busca: string, campos: string[]): boolean {
  const q = normalizarBusca(busca);
  const qSem = normalizarSemUnidade(busca);
  if (!q) return false;
  return campos.some((c) => normalizarBusca(c).includes(q) || (!!qSem && normalizarSemUnidade(c).includes(qSem)));
}

type PessoaTipo = 'morador' | 'pessoa' | 'prestador' | 'visitante';

const unidade = (bloco?: string | null, apto?: string | null): string => {
  const b = String(bloco ?? '').trim();
  const a = String(apto ?? '').trim();
  if (!a && !b) return '';
  return b ? `${b}-${a}` : a;
};
const rotulo = (nome: string, bloco?: string | null, apto?: string | null): string => {
  const u = unidade(bloco, apto);
  return u ? `${nome} — ${u}` : nome;
};
const iso = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return isNaN(x.getTime()) ? null : x.toISOString();
};

function item(tipo: TipoItemSaude, alvo: Alvo, titulo: string, texto: string, desde: Date | string | null | undefined, acao?: 'aplicar' | 'conversar'): ItemSaude {
  const m = MAPA_ITEM[tipo];
  return {
    chave: `${tipo}:${alvo.tipo}:${alvo.id ?? 0}`,
    tipo,
    titulo,
    texto,
    desde: iso(desde),
    alvo,
    ficha: m.ficha,
    acao: acao ?? (m.sozinha ? 'aplicar' : 'conversar'),
  };
}

/**
 * Painel "Saúde do condomínio" (R4): calculado ao vivo do que o banco e a telemetria já guardam. Cada grupo corre
 * com prazo de 4 s; o que falha vem `naoVerificado` ("não consegui ler agora"), nunca como "tudo certo". Ao console vai
 * só nome e unidade (ele já vê): nunca CPF, e-mail, telefone ou foto.
 */
@Injectable()
export class SaudeService {
  private readonly logger = new Logger(SaudeService.name);
  private readonly cache = new Map<number, { em: number; painel: PainelSaude }>();

  /** Trava do botão Resolver (um clique por item de cada vez, mesmo com várias réplicas). */
  estado: Pick<EstadoCompartilhado, 'criarSeAusente' | 'remover' | 'substituirSe'>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly suporte: SuporteService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly diagnostico?: DiagnosticoService,
    @Optional() private readonly colecao?: RostosColecaoService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
    // T6 Minor 3: aviso de rosto tirado pelo chat some do painel na hora (o cache desta instância é esquecido).
    if (typeof this.colecao?.aoDescartarAchado === 'function') {
      this.colecao.aoDescartarAchado((idCondominio) => this.limparCache(idCondominio));
    }
  }

  /** Interruptor da varredura (R16) e a última passada terminada. */
  async lerVarredura(idCondominio: number): Promise<{ ligada: boolean; ultimaVarreduraEm: string | null }> {
    const [ligada, ultima] = await Promise.all([this.varreduraLigada(idCondominio), this.ultimaVarredura(idCondominio)]);
    return { ligada, ultimaVarreduraEm: ultima };
  }

  /**
   * Síndico liga ou desliga a conferência noturna das fotos (R16). Desligar apaga, na mesma transação, os vereditos
   * guardados do condomínio e os achados de rosto, e marca a coleção de rostos para sair; depois apaga a coleção na
   * Amazon (falha não derruba o desligar: o tickPendentes da coleção refaz). Mesmo valor não faz nada (nem audita).
   */
  async definirVarredura(idCondominio: number, ligada: boolean, sindico: { id: number; nome: string }): Promise<{ ligada: boolean }> {
    const atual = await this.varreduraLigada(idCondominio);
    if (atual === ligada) return { ligada };
    const valor = ligada ? 1 : 0;
    await this.prisma.$transaction([
      this.prisma.condominios.update({ where: { id: idCondominio }, data: { saude_varredura: valor }, select: { id: true } }),
      ...(ligada
        ? []
        : [
            this.prisma.saude_Fotos.deleteMany({ where: { id_condominio: idCondominio } }),
            // Entrega C: os achados saem e a coleção fica marcada; a Amazon vem depois (o tickPendentes refaz).
            this.prisma.rostos_Achados.deleteMany({ where: { id_condominio: idCondominio } }),
            this.prisma.rostos_Colecao.updateMany({ where: { id_condominio: idCondominio }, data: { apagar: 1 } }),
          ]),
    ]);
    if (!ligada) await this.colecao?.apagarColecao(idCondominio).catch(() => false);
    this.limparCache(idCondominio);
    await this.auditoria.registrar({
      id_condominio: idCondominio,
      usuario_nome: sindico.nome,
      autor_id: sindico.id,
      autor_tipo: 'user',
      acao: 'CONFIG',
      modulo: 'saude',
      descricao: `Síndico ${ligada ? 'ligou' : 'desligou'} a conferência noturna das fotos`,
      detalhes: { saude_varredura: valor },
    });
    return { ligada };
  }

  private async varreduraLigada(idCondominio: number): Promise<boolean> {
    const c = await this.prisma.condominios.findFirst({ where: { id: idCondominio }, select: { saude_varredura: true } });
    return Number(c?.saude_varredura ?? 1) === 1;
  }

  /** Esquece o painel guardado do condomínio (ex.: o síndico mudou o interruptor). */
  limparCache(idCondominio: number): void {
    this.cache.delete(idCondominio);
  }

  /**
   * Botão Resolver (R6). O corpo é só a chave: o item é relido agora (sem cache, só o grupo dele e sem o corte dos 50
   * primeiros) e a ficha, o alvo e a correção vêm do `MAPA_ITEM`. Roda a ficha com quem clicou (`origem:'painel'`).
   * Só aplica a correção `sozinha` do mapa quando a ficha a oferece com o mesmo código e autonomia `sozinha` (e o
   * item pede "aplicar"); `confirmar`, `guia` e o resto viram chat. A auditoria `SUPORTE_IA` sai do motor.
   */
  async resolver(idCondominio: number, chave: { tipo: TipoItemSaude; alvo: Alvo }, quem: QuemAge): Promise<RespostaResolver> {
    const m = Object.prototype.hasOwnProperty.call(MAPA_ITEM, chave?.tipo) ? MAPA_ITEM[chave.tipo] : null;
    if (!m) throw new NotFoundException(TEXTO_ITEM_RESOLVIDO);
    if (!this.diagnostico) throw new ServiceUnavailableException('Não consegui conferir esse item agora. Tente de novo.');
    const procurada = `${chave.tipo}:${chave.alvo?.tipo}:${chave.alvo?.id ?? 0}`;
    const trava = `saude:resolver:${idCondominio}:${chave.tipo}:${procurada}`;
    // O token diz de quem é a trava: se ela vencer (90 s) e outro pedido a pegar, este não solta a do outro.
    const token = randomBytes(16).toString('hex');
    if (!(await this.estado.criarSeAusente(trava, token, TRAVA_RESOLVER_MS))) throw new ConflictException('Já estão resolvendo esse item.');
    try {
      return await this.resolverTravado(idCondominio, chave, quem, m, procurada);
    } finally {
      // Solta só se ainda for deste pedido: troca condicional ao token que já vence a trava (prazo no passado).
      await this.estado.substituirSe(trava, token, '', -1).catch(() => undefined);
    }
  }

  private async resolverTravado(
    idCondominio: number,
    chave: { tipo: TipoItemSaude; alvo: Alvo },
    quem: QuemAge,
    m: (typeof MAPA_ITEM)[TipoItemSaude],
    procurada: string,
  ): Promise<RespostaResolver> {
    const diagnostico = this.diagnostico!;
    const painel = await this.levantar(idCondominio, { semCache: true, tipos: [chave.tipo], semCorte: true });
    const grupo = painel.grupos.find((g) => g.tipo === chave.tipo);
    if (grupo?.naoVerificado) throw new ServiceUnavailableException('Não consegui conferir esse item agora. Tente de novo.');
    const it = grupo?.itens.find((i) => i.chave === procurada);
    if (!it) throw new NotFoundException(TEXTO_ITEM_RESOLVIDO);

    const execucao = await diagnostico.executar(m.ficha, { idCondominio, quem, origem: 'painel' }, it.alvo);
    const codigo = it.acao === 'aplicar' && m.sozinha ? resolverCodigo(m.sozinha, it.alvo) : null;
    const correcao = codigo
      ? execucao.correcoes.find(
          (c) => c.codigo === codigo && c.autonomia === 'sozinha' && c.estado === 'oferecida' && (!c.soSindico || quem.tipo === 'sindico'),
        )
      : undefined;
    if (correcao) {
      const r = await diagnostico.corrigir(correcao.id, { idCondominio, quem, origem: 'painel' });
      this.limparCache(idCondominio);
      return { acao: 'aplicada', ok: r.ok, texto: r.texto, idExecucao: execucao.id };
    }
    return { acao: 'chat', idExecucao: execucao.id, rotulo: execucao.rotulo || it.titulo };
  }

  /**
   * GET do painel com a query opcional. Sem `tipo` nem `busca` (de 2 letras ou mais), a resposta é a de sempre (os 50
   * primeiros de cada grupo). Com eles, sai do mesmo painel guardado (60 s), sem o corte: `tipo` deixa só esse grupo,
   * `busca` deixa só os itens cujo título ou texto casam (e os grupos com algum), e `desde`/`limite` paginam cada grupo.
   * `total` é sempre o total depois do filtro.
   */
  async consultar(idCondominio: number, q: ConsultaSaude): Promise<PainelSaude> {
    const busca = String(q.busca ?? '').trim().slice(0, BUSCA_MAX);
    const comBusca = busca.length >= BUSCA_MIN;
    if (!q.tipo && !comBusca) return this.levantar(idCondominio);
    const painel = await this.levantar(idCondominio, { semCorte: true });
    const desde = Math.max(0, Math.floor(q.desde) || 0);
    const limite = Math.min(LIMITE_MAX, Math.max(1, Math.floor(q.limite) || LIMITE_PADRAO));
    const grupos: GrupoSaude[] = [];
    for (const g of painel.grupos) {
      if (q.tipo && g.tipo !== q.tipo) continue;
      if (!comBusca) {
        grupos.push({ ...g, itens: g.itens.slice(desde, desde + limite) });
        continue;
      }
      if (g.naoVerificado) continue;
      const achados = g.itens.filter((i) => casaBusca(busca, [i.titulo, i.texto]));
      if (!achados.length) continue;
      grupos.push({ tipo: g.tipo, titulo: g.titulo, total: achados.length, itens: achados.slice(desde, desde + limite) });
    }
    return { ...painel, grupos };
  }

  async levantar(idCondominio: number, opcoes: { semCache?: boolean; tipos?: TipoItemSaude[]; semCorte?: boolean } = {}): Promise<PainelSaude> {
    const agora = Date.now();
    const filtro = opcoes.tipos?.length ? new Set(opcoes.tipos) : null;
    // O cache guarda o painel inteiro (sem o corte dos 50): a busca e a paginação saem dele.
    const entregar = (p: PainelSaude): PainelSaude => {
      const grupos = filtro ? p.grupos.filter((g) => filtro.has(g.tipo)) : p.grupos;
      if (opcoes.semCorte) return grupos === p.grupos ? p : { ...p, grupos };
      return { ...p, grupos: grupos.map((g) => (g.itens.length > MAX_ITENS ? { ...g, itens: g.itens.slice(0, MAX_ITENS) } : g)) };
    };
    if (!opcoes.semCache) {
      const c = this.cache.get(idCondominio);
      if (c && agora - c.em < CACHE_MS) return entregar(c.painel);
    }

    const quer = (t: TipoItemSaude) => !filtro || filtro.has(t);
    const grupos: GrupoSaude[] = [];
    const juntar = async (tipos: TipoItemSaude[], fn: () => Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>>) => {
      const ativos = tipos.filter(quer);
      if (!ativos.length) return;
      const r = await comPrazo(fn, PRAZO_GRUPO_MS);
      if (!r.ok) {
        this.logger.warn(`Saúde ${idCondominio}: ${ativos.join(', ')} não lido (${r.motivo}).`);
        for (const t of ativos) grupos.push({ tipo: t, titulo: TITULO_GRUPO[t], total: 0, itens: [], naoVerificado: true });
        return;
      }
      for (const t of ativos) {
        const itens = r.valor[t] ?? [];
        if (!itens.length) continue;
        grupos.push({ tipo: t, titulo: TITULO_GRUPO[t], total: itens.length, itens });
      }
    };

    const agoraD = new Date(agora);
    const pUltima = comPrazo(() => this.ultimaVarredura(idCondominio), PRAZO_GRUPO_MS);
    // R16: sem a leitura do interruptor, conta como ligado (desligar já apagou os vereditos guardados).
    const rLigada = await comPrazo(() => this.varreduraLigada(idCondominio), PRAZO_GRUPO_MS);
    const ligada = rLigada.ok ? rLigada.valor : true;
    const fotosQuer: TipoItemSaude[] = ligada ? ['foto_ruim', 'foto_a_refazer'] : ['foto_a_refazer'];
    await Promise.all([
      juntar(fotosQuer, () => this.fotos(idCondominio, agoraD, ligada && quer('foto_ruim'), quer('foto_a_refazer'))),
      juntar(['rosto_erro', 'rosto_pendente'], () => this.rostos(idCondominio, agoraD)),
      juntar(['aguardando_aceite', 'sem_app'], () => this.contas(idCondominio)),
      juntar(['agente_offline', 'aparelho_offline', 'relogio'], () => this.aparelhos(idCondominio)),
      juntar(['pin_erro'], () => this.pins(idCondominio, agoraD)),
      juntar(['encomenda_sem_aviso'], () => this.encomendas(idCondominio, agoraD)),
      // Entrega C: como o foto_ruim, só com a conferência noturna ligada (desligar apaga os achados).
      ...(ligada && this.colecao ? [juntar(['rosto_duplicado', 'rosto_trocado'], () => this.rostosNaColecao(idCondominio))] : []),
    ]);
    grupos.sort((a, b) => ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo));
    const ult = await pUltima;
    const painel: PainelSaude = {
      geradoEm: agoraD.toISOString(),
      ultimaVarreduraEm: ult.ok ? ult.valor : null,
      varreduraLigada: ligada,
      grupos,
    };
    if (!filtro) this.cache.set(idCondominio, { em: agora, painel });
    return entregar(painel);
  }

  async resumo(idCondominio: number): Promise<ResumoGrupoSaude[]> {
    const p = await this.levantar(idCondominio);
    return p.grupos.map((g) => ({ tipo: g.tipo, titulo: g.titulo, total: g.total, ...(g.naoVerificado ? { naoVerificado: true } : {}) }));
  }

  private async ultimaVarredura(idCondominio: number): Promise<string | null> {
    const v = await this.prisma.saude_Varreduras.findFirst({
      where: { id_condominio: idCondominio, terminada_em: { not: null } },
      orderBy: { terminada_em: 'desc' },
      select: { terminada_em: true },
    });
    return iso(v?.terminada_em ?? null);
  }

  // ---------------------------------------------------------------- fotos

  /**
   * `foto_ruim`: veredito da varredura que ainda vale (mesma `ref` da foto atual) de quem ainda tem base (morador:
   * aceite relido em lote, sem a marca do operador). `foto_a_refazer`: foto nova pedida nos últimos 30 dias e a foto
   * ainda é a mesma; esconde o `foto_ruim` da mesma pessoa.
   */
  private async fotos(idCondominio: number, agora: Date, querRuim: boolean, querRefazer: boolean): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const [ruins, pedidos] = await Promise.all([
      querRuim
        ? this.prisma.saude_Fotos.findMany({
          where: { id_condominio: idCondominio, estado: 'ruim' },
          select: { pessoa_tipo: true, pessoa_id: true, ref: true, motivo: true, avaliada_em: true },
        })
        : Promise.resolve([] as Array<{ pessoa_tipo: string; pessoa_id: number; ref: string; motivo: string | null; avaliada_em: Date }>),
      this.prisma.diagnostico_Envios.findMany({
        where: {
          id_condominio: idCondominio, tipo: 'foto_nova', resultado: 'enviado', alvo_tipo: 'morador',
          criado_em: { gte: new Date(agora.getTime() - FOTO_PEDIDA_JANELA_MS) },
        },
        select: { alvo_id: true, ref: true, criado_em: true },
        orderBy: { criado_em: 'desc' },
      }),
    ]);

    const porTipo = (t: PessoaTipo) => [...new Set(ruins.filter((r) => r.pessoa_tipo === t).map((r) => r.pessoa_id))];
    const idsMoradores = [...new Set([...porTipo('morador'), ...pedidos.map((p) => p.alvo_id)])];
    const sel = { id: true, nome: true, foto_pessoa: true } as const;
    const [moradores, pessoas, prestadores, visitantes] = await Promise.all([
      idsMoradores.length
        ? this.prisma.moradores.findMany({
          where: { id: { in: idsMoradores }, id_condominio: idCondominio },
          select: { ...sel, bloco: true, apartamento: true, id_user: true, face_sync_error: true },
        })
        : [],
      porTipo('pessoa').length
        ? this.prisma.pessoas.findMany({ where: { id: { in: porTipo('pessoa') }, id_condominio: idCondominio, bloqueado: 0 }, select: sel })
        : [],
      porTipo('prestador').length
        ? this.prisma.prestadores_servico.findMany({ where: { id: { in: porTipo('prestador') }, id_condominio: idCondominio, bloqueado: 0, OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }] }, select: sel })
        : [],
      porTipo('visitante').length
        ? this.prisma.visitantes.findMany({ where: { id: { in: porTipo('visitante') }, id_condominio: idCondominio, bloqueado: 0, data_hora_termino: { gte: agora } }, select: sel })
        : [],
    ]);
    const mor = new Map<number, any>(moradores.map((m: any) => [m.id, m]));
    const autorizados = moradores.length ? await lerBiometriaAutorizada(this.prisma, moradores.map((m: any) => m.id_user)) : new Map<number, boolean>();

    const refazer: ItemSaude[] = [];
    const refazendo = new Set<number>();
    for (const p of pedidos) {
      if (refazendo.has(p.alvo_id)) continue;
      const m = mor.get(p.alvo_id);
      if (!m || !m.foto_pessoa || !p.ref || refFoto(m.foto_pessoa) !== p.ref) continue;
      refazendo.add(m.id);
      refazer.push(item('foto_a_refazer', { tipo: 'morador', id: m.id }, rotulo(m.nome, m.bloco, m.apartamento),
        'Foto nova pedida pelo app; esperando o morador mandar.', p.criado_em));
    }

    const ruim: ItemSaude[] = [];
    const tabelas: Record<PessoaTipo, Map<number, any>> = {
      morador: mor,
      pessoa: new Map(pessoas.map((x: any) => [x.id, x])),
      prestador: new Map(prestadores.map((x: any) => [x.id, x])),
      visitante: new Map(visitantes.map((x: any) => [x.id, x])),
    };
    for (const r of ruins) {
      const tipo = r.pessoa_tipo as PessoaTipo;
      const p = tabelas[tipo]?.get(r.pessoa_id);
      if (!p || !p.foto_pessoa || refFoto(p.foto_pessoa) !== r.ref) continue;
      if (tipo === 'morador') {
        if (refazendo.has(p.id)) continue;
        if (p.face_sync_error === REVOGADO_PELO_OPERADOR || autorizados.get(p.id_user) !== true) continue;
      }
      ruim.push(item('foto_ruim', { tipo, id: p.id }, tipo === 'morador' ? rotulo(p.nome, p.bloco, p.apartamento) : p.nome,
        'A foto do cadastro não serve para o reconhecimento facial.', r.avaliada_em));
    }
    return { ...(querRuim ? { foto_ruim: ruim } : {}), ...(querRefazer ? { foto_a_refazer: refazer } : {}) };
  }

  // ---------------------------------------------------------------- rostos

  private async rostos(idCondominio: number, agora: Date): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const status = { in: ['error', 'pending'] };
    const sel = { id: true, nome: true, face_sync_status: true, updated_at: true } as const;
    const [moradores, pessoas, prestadores, visitantes] = await Promise.all([
      this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio, face_sync_status: status },
        select: { ...sel, bloco: true, apartamento: true },
      }),
      this.prisma.pessoas.findMany({ where: { id_condominio: idCondominio, face_sync_status: status, bloqueado: 0 }, select: sel }),
      this.prisma.prestadores_servico.findMany({
        where: {
          id_condominio: idCondominio, face_sync_status: status, bloqueado: 0,
          OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }],
        },
        select: sel,
      }),
      this.prisma.visitantes.findMany({
        where: { id_condominio: idCondominio, face_sync_status: status, bloqueado: 0, data_hora_termino: { gte: agora } },
        select: sel,
      }),
    ]);
    const erro: ItemSaude[] = [];
    const pendente: ItemSaude[] = [];
    const limite = agora.getTime() - PENDENTE_APOS_MS;
    const somar = (tipo: PessoaTipo, linhas: any[], titulo: (x: any) => string) => {
      for (const x of linhas) {
        const alvo: Alvo = { tipo, id: x.id };
        if (x.face_sync_status === 'error') {
          erro.push(item('rosto_erro', alvo, titulo(x), 'O facial não aceitou o rosto deste cadastro.', x.updated_at));
        } else if (x.face_sync_status === 'pending' && x.updated_at && new Date(x.updated_at).getTime() < limite) {
          pendente.push(item('rosto_pendente', alvo, titulo(x), 'O rosto está esperando para ir ao facial há mais de 30 minutos.', x.updated_at));
        }
      }
    };
    somar('morador', moradores, (x) => rotulo(x.nome, x.bloco, x.apartamento));
    somar('pessoa', pessoas, (x) => x.nome);
    somar('prestador', prestadores, (x) => x.nome);
    somar('visitante', visitantes, (x) => x.nome);
    return { rosto_erro: erro, rosto_pendente: pendente };
  }

  // ---------------------------------------------------------------- rosto duplicado ou trocado (Entrega C)

  /**
   * Achados abertos que ainda valem (a coleção revalida vínculo, foto e "mesma pessoa" na leitura). Um item por `a`:
   * o texto fala do achado mais antigo e conta os outros. Ao painel vai só nome e unidade: nunca documento nem a
   * semelhança (ela fica na ficha).
   */
  private async rostosNaColecao(idCondominio: number): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const achados = await this.colecao!.achadosValidos(idCondominio);
    const ordem = (x: AchadoValido) => new Date(x.criadoEm).getTime();
    const porA = new Map<string, AchadoValido[]>();
    const trocados = new Map<string, AchadoValido>();
    for (const x of [...achados].sort((p, q) => ordem(p) - ordem(q) || p.id - q.id)) {
      const chave = `${x.a.tipo}:${x.a.id}`;
      if (x.tipo === 'duplicado' && x.b) {
        if (!porA.has(chave)) porA.set(chave, []);
        porA.get(chave)!.push(x);
      } else if (x.tipo === 'trocado' && !trocados.has(chave)) {
        trocados.set(chave, x);
      }
    }
    const duplicado: ItemSaude[] = [];
    for (const lista of porA.values()) {
      const [primeiro] = lista;
      const b = primeiro.b!;
      const mais = lista.length > 1 ? ` E mais ${lista.length - 1}.` : '';
      duplicado.push(item('rosto_duplicado', { tipo: primeiro.a.tipo, id: primeiro.a.id }, rotuloDoCadastro(primeiro.a),
        `O rosto parece o de ${rotuloDoCadastro(b)} (${b.tipoTexto}). Confira se é a mesma pessoa com dois cadastros.${mais}`,
        primeiro.criadoEm));
    }
    const trocado: ItemSaude[] = [...trocados.values()].map((x) =>
      item('rosto_trocado', { tipo: x.a.tipo, id: x.a.id }, String(x.a.nome ?? '').trim(),
        'A foto do cadastro não parece a pessoa aprovada no interfone. Confira se a foto é dela.', x.criadoEm));
    return { rosto_duplicado: duplicado, rosto_trocado: trocado };
  }

  // ---------------------------------------------------------------- contas (aceite e app)

  /**
   * `aguardando_aceite`: morador com conta que entra no app, sem nenhuma resposta de biometria e sem a marca do
   * operador (quem recusou não entra: é escolha dele). `sem_app`: morador maior com conta e sem aparelho registrado.
   */
  private async contas(idCondominio: number): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const moradores: any[] = await this.prisma.moradores.findMany({
      // Só quem tem conta (login preenchido): o valor do login (e-mail) nunca é lido, só filtrado.
      where: { id_condominio: idCondominio, user: { is: { login: { not: null }, NOT: { login: '' } } } },
      select: {
        id: true, nome: true, bloco: true, apartamento: true, id_user: true, face_sync_error: true, data_nascimento: true,
        created_at: true, user: { select: { fcm_token: true } },
      },
      orderBy: [{ bloco: 'asc' }, { apartamento: 'asc' }, { nome: 'asc' }],
    });
    const comConta = moradores.filter((m) => m.id_user != null);
    if (!comConta.length) return { aguardando_aceite: [], sem_app: [] };
    const idsUser = [...new Set(comConta.map((m) => Number(m.id_user)))];
    const [respostas, devices] = await Promise.all([
      lerBiometriaAutorizada(this.prisma, idsUser),
      this.prisma.users_Devices.findMany({ where: { id_user: { in: idsUser } }, select: { id_user: true } }),
    ]);
    const comAparelho = new Set<number>(devices.map((d: any) => Number(d.id_user)));
    const aguardando: ItemSaude[] = [];
    const semApp: ItemSaude[] = [];
    for (const m of comConta) {
      const alvo: Alvo = { tipo: 'morador', id: m.id };
      const titulo = rotulo(m.nome, m.bloco, m.apartamento);
      if (!respostas.has(Number(m.id_user)) && m.face_sync_error !== REVOGADO_PELO_OPERADOR) {
        aguardando.push(item('aguardando_aceite', alvo, titulo, 'Ainda não respondeu sobre a biometria no app.', m.created_at));
      }
      const maior = !m.data_nascimento || calcularIdade(m.data_nascimento) >= 18;
      if (maior && !comAparelho.has(Number(m.id_user)) && !String(m.user?.fcm_token ?? '').trim()) {
        semApp.push(item('sem_app', alvo, titulo, 'Tem conta, mas o app não está instalado em nenhum celular.', m.created_at));
      }
    }
    return { aguardando_aceite: aguardando, sem_app: semApp };
  }

  // ---------------------------------------------------------------- aparelhos

  /** Do estado do suporte. Agente offline vira um item só (os aparelhos dependem dele para responder). */
  private async aparelhos(idCondominio: number): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const est = await this.suporte.estado(idCondominio);
    if (!est.agente.online) {
      return {
        agente_offline: [item('agente_offline', { tipo: 'portaria', id: null }, 'Computador da portaria',
          'O computador da portaria não está respondendo; os aparelhos dependem dele.', est.agente.ultimoPollEm)],
        aparelho_offline: [],
        relogio: [],
      };
    }
    const offline: ItemSaude[] = [];
    const relogio: ItemSaude[] = [];
    for (const a of est.aparelhos) {
      if (a.ativo === false) continue;
      const alvo: Alvo = { tipo: 'aparelho', id: a.id };
      if (a.online === false) offline.push(item('aparelho_offline', alvo, a.nome, `${a.nome} está offline.`, null));
      const d = a.relogioDesvioS;
      if (d != null && Math.abs(d) > DESVIO_RELOGIO_MAX_S) {
        relogio.push(item('relogio', alvo, a.nome,
          `O relógio está ${Math.round(Math.abs(d))} segundos ${d > 0 ? 'adiantado' : 'atrasado'}.`, null));
      }
    }
    return { agente_offline: [], aparelho_offline: offline, relogio };
  }

  // ---------------------------------------------------------------- PIN

  /** Credencial com erro ou conflito, não removida, de visita ainda valendo. `erro` → regravar; `conflito` → chat. */
  private async pins(idCondominio: number, agora: Date): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const creds: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_condominio: idCondominio, status: { in: ['erro', 'conflito'] }, removido_em: null },
      select: { id_pessoa: true, id_visita: true, status: true, atualizado_em: true },
      orderBy: { atualizado_em: 'desc' },
    });
    if (!creds.length) return { pin_erro: [] };
    const idsVisita = [...new Set(creds.map((c) => c.id_visita))];
    const visitas: any[] = await this.prisma.visitantes.findMany({
      where: {
        id: { in: idsVisita }, id_condominio: idCondominio, bloqueado: 0,
        OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }],
      },
      select: { id: true, nome: true },
    });
    const valendo = new Map<number, any>(visitas.map((v) => [v.id, v]));
    const porPessoa = new Map<number, { conflito: boolean; nome: string; desde: Date }>();
    for (const c of creds) {
      const v = valendo.get(c.id_visita);
      if (!v) continue;
      const atual = porPessoa.get(c.id_pessoa);
      const conflito = c.status === 'conflito';
      if (!atual) porPessoa.set(c.id_pessoa, { conflito, nome: v.nome, desde: c.atualizado_em });
      else if (conflito) atual.conflito = true;
    }
    const itens: ItemSaude[] = [];
    for (const [idPessoa, p] of porPessoa) {
      itens.push(item('pin_erro', { tipo: 'pessoa', id: idPessoa }, p.nome,
        p.conflito ? 'O PIN desta visita está em conflito com outro no facial.' : 'O PIN desta visita não foi gravado no facial.',
        p.desde, p.conflito ? 'conversar' : 'aplicar'));
    }
    return { pin_erro: itens };
  }

  // ---------------------------------------------------------------- encomendas

  private async encomendas(idCondominio: number, agora: Date): Promise<Partial<Record<TipoItemSaude, ItemSaude[]>>> {
    const linhas: any[] = await this.prisma.encomendas.findMany({
      where: {
        id_condominio: idCondominio, status: 'Aguardando',
        OR: [{ notificado: 0 }, { notificado: null }],
        created_at: { lt: new Date(agora.getTime() - ENCOMENDA_APOS_MS) },
      },
      select: { id: true, destinatario_bloco: true, destinatario_apto: true, created_at: true },
      orderBy: { created_at: 'asc' },
    });
    return {
      encomenda_sem_aviso: linhas.map((e) => {
        const u = unidade(e.destinatario_bloco, e.destinatario_apto);
        return item('encomenda_sem_aviso', { tipo: 'encomenda', id: e.id }, u ? `Encomenda para ${u}` : 'Encomenda',
          'Está na portaria há mais de 2 horas e o morador não foi avisado.', e.created_at);
      }),
    };
  }
}
