import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';
import { pacotePrincipal } from '../core/versao-nova.service';
import { ColetorErros, caminhoSemQuery } from './coletor-erros';
import { GuiaService } from './guia/guia.service';
import { ehPorteiro } from '../auth/papel';
import { ConfirmService } from '../shared/confirm.service';

export interface ConversaSuporte {
  id: number;
  status: 'aberta' | 'em_atendimento' | 'resolvida' | string;
  atendente_nome: string | null;
  /** A IA (Assistente Prestare) responde enquanto verdadeiro (a API pode mandar 0/1). */
  ia_ativa?: boolean | number;
  pediu_atendente_em?: string | null;
}

export interface MensagemSuporte {
  id: number;
  id_conversa: number;
  autor_tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | 'ia' | string;
  autor_nome: string;
  /** 'texto' | 'sistema' | 'guia' (a IA propõe um passo a passo: `dados.roteiro_id`). */
  tipo: string;
  texto: string;
  /** A API devolve como texto JSON ('{"roteiro_id":"…"}'); aceita também o objeto. */
  dados?: string | { roteiro_id?: string } | Record<string, unknown> | null;
  criada_em: string;
  lida_em: string | null;
}

/** Espelho (só leitura) do que a API manda em `dados.execucao` da mensagem `diagnostico`. */
export interface VerificacaoDiag {
  codigo: string;
  titulo: string;
  estado: 'ok' | 'problema' | 'alerta' | 'nao_se_aplica' | 'nao_verificado';
  texto: string;
}
export interface CorrecaoDiag {
  id: string;
  codigo: string;
  titulo: string;
  autonomia: 'sozinha' | 'confirmar' | 'guia' | 'escalar';
  soSindico: boolean;
  roteiroId?: string;
  /** Só `confirmar`: texto da caixa de confirmação antes de aplicar (ação que não se desfaz, ex.: tirar a foto). */
  confirmacao?: string;
  estado: 'oferecida' | 'aplicada' | 'falhou';
  texto?: string;
}
export interface ExecucaoDiag {
  id: string;
  ficha: string;
  rotulo: string;
  verificacoes: VerificacaoDiag[];
  achados: string[];
  correcoes: CorrecaoDiag[];
  /** Resposta já dada ao "Resolveu?" (true/false); null/ausente = ainda não respondeu. */
  resolveu?: boolean | null;
}

/** Resultado mostrado no lugar do botão de uma correção. */
export interface EstadoCorrecao {
  fase: 'enviando' | 'feito' | 'falhou';
  texto: string;
}

/** Quantas verificações a mensagem mostra antes do "ver todas (N)". */
export const VERIFICACOES_VISIVEIS = 7;

/** Problemas e alertas primeiro; dentro de cada grupo, a ordem que a ficha mandou (ordenação estável). */
export function ordenarVerificacoes(lista: VerificacaoDiag[]): VerificacaoDiag[] {
  const peso = (x: VerificacaoDiag) => (x.estado === 'problema' || x.estado === 'alerta' ? 0 : 1);
  return lista.map((x, i) => ({ x, i })).sort((a, b) => peso(a.x) - peso(b.x) || a.i - b.i).map((e) => e.x);
}

/** Execução de uma mensagem `diagnostico` (null se não for, ou se `dados` vier ilegível). */
export function execucaoDaMensagem(m: MensagemSuporte): ExecucaoDiag | null {
  if (m.tipo !== 'diagnostico') return null;
  let dados: unknown = m.dados;
  if (typeof dados === 'string') {
    try {
      dados = JSON.parse(dados);
    } catch {
      return null;
    }
  }
  const e = dados && typeof dados === 'object' ? (dados as { execucao?: unknown }).execucao : null;
  if (!e || typeof e !== 'object') return null;
  const x = e as Partial<ExecucaoDiag>;
  if (typeof x.id !== 'string' || !Array.isArray(x.verificacoes)) return null;
  return {
    id: x.id,
    ficha: x.ficha ?? '',
    rotulo: x.rotulo ?? '',
    // Todas, com os problemas no topo: a tela mostra as VERIFICACOES_VISIVEIS primeiras e "ver todas (N)".
    verificacoes: ordenarVerificacoes(x.verificacoes.filter((v) => v && typeof v.codigo === 'string' && v.codigo)),
    achados: x.achados ?? [],
    correcoes: (Array.isArray(x.correcoes) ? x.correcoes : []).filter((c) => c && typeof c.id === 'string' && c.id),
    resolveu: typeof x.resolveu === 'boolean' ? x.resolveu : null,
  };
}

/** Item da lista "Arquivadas" (a API manda as 20 últimas). */
export interface ConversaArquivada {
  id: number;
  criada_em: string;
  arquivada_em: string;
  resumo: string;
}

/** Conversa arquivada aberta para leitura (sem envio, sem botões de correção). */
export interface LeituraArquivada {
  id: number;
  resumo: string;
  mensagens: MensagemSuporte[];
}

export const AVISO_ARQUIVAR_EM_ATENDIMENTO = 'Um atendente da Prestare está nesta conversa. Arquivar mesmo assim?';

interface RespostaAtual {
  /** null: sem conversa em andamento (a resposta ainda traz `arquivadas`). */
  conversa: ConversaSuporte | null;
  mensagens: MensagemSuporte[];
  nao_lidas: number;
  /** O N do "Arquivadas (N)" (no máximo 20, como a lista). */
  arquivadas?: number;
}

export function mensagemDoErro(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const m = (e.error as { message?: unknown } | null)?.message;
    const texto = Array.isArray(m) ? m.join(' ') : m;
    if (typeof texto === 'string' && texto) return texto;
  }
  return 'Não foi possível enviar agora. Tente novamente.';
}

/** Id do roteiro de uma mensagem `guia` (null se não for guia). */
export function roteiroDaMensagem(m: MensagemSuporte): string | null {
  if (m.tipo !== 'guia') return null;
  let dados: unknown = m.dados;
  if (typeof dados === 'string') {
    try {
      dados = JSON.parse(dados);
    } catch {
      return null;
    }
  }
  const id = dados && typeof dados === 'object' ? (dados as { roteiro_id?: unknown }).roteiro_id : null;
  return typeof id === 'string' && id ? id : null;
}

/**
 * Resposta do outro lado que conta como não lida no botão "Ajuda": operadora e Assistente Prestare (IA),
 * inclusive a mensagem de passo a passo (`tipo: 'guia'`). Mesmo critério do POST /lidas da API.
 */
export function ehRespostaNaoLida(m: MensagemSuporte): boolean {
  return !m.lida_em && (m.autor_tipo === 'operadora' || m.autor_tipo === 'ia' || m.tipo === 'guia');
}

/** Estado e chamadas do chat "Ajuda — Suporte Prestare" do console. */
@Injectable({ providedIn: 'root' })
export class AjudaService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly coletor = inject(ColetorErros);
  private readonly guia = inject(GuiaService);
  private readonly confirmar = inject(ConfirmService);
  /** Correções com a caixa de confirmação aberta (o segundo clique não abre outra). */
  private readonly confirmando = new Set<string>();

  readonly aberto = signal(false);
  /** false quando a sessão não pode pedir ajuda (403): o botão some. */
  readonly disponivel = signal(true);
  readonly conversa = signal<ConversaSuporte | null>(null);
  readonly mensagens = signal<MensagemSuporte[]>([]);
  readonly encerrada = signal(false);
  readonly erro = signal<string | null>(null);
  readonly enviando = signal(false);
  readonly chamandoAtendente = signal(false);
  /** A IA ainda atende esta conversa (o botão "Falar com atendente" aparece). */
  readonly iaAtiva = computed(() => {
    const c = this.conversa();
    return !!c && c.status === 'aberta' && !!c.ia_ativa;
  });
  readonly naoLidas = computed(() =>
    this.aberto() ? 0 : this.mensagens().filter(ehRespostaNaoLida).length,
  );

  /** Lista "Arquivadas" (null = ainda não carregada) e a tela dela aberta no painel. */
  readonly arquivadas = signal<ConversaArquivada[] | null>(null);
  readonly arquivadasAberta = signal(false);
  /** Conversa arquivada aberta só para leitura (botão "Voltar" volta para a lista). */
  readonly leitura = signal<LeituraArquivada | null>(null);
  readonly arquivando = signal(false);
  /** N do "Arquivadas (N)" vindo do GET /atual (antes de a lista ser carregada). */
  private readonly qtdArquivadas = signal<number | null>(null);
  /** N do menu: a lista carregada manda; antes dela, a contagem do GET /atual. */
  readonly totalArquivadas = computed(() => this.arquivadas()?.length ?? this.qtdArquivadas());

  /** Resultado por id de correção: some o botão e impede o duplo clique. */
  readonly estadoCorrecoes = signal<Record<string, EstadoCorrecao>>({});
  /** "Resolveu?" por id de execução: 'enviando' enquanto o POST corre, depois a resposta. */
  readonly resolveuPorExecucao = signal<Record<string, 'enviando' | 'sim' | 'nao'>>({});
  /** Porteiro (turno que não é Síndico): correção `soSindico` não tem botão. */
  readonly porteiro = computed(() => ehPorteiro(this.auth.porteiroInfo()));

  /** Id da conversa encerrada ainda com respostas por marcar como lidas (a conversa em si já é null). */
  private idEncerrada: number | null = null;
  /** Sessão (id + condomínio) a que o estado pertence; undefined = ainda não iniciado. */
  private chaveSessao: string | null | undefined;
  /** Muda a cada troca de sessão: resposta de requisição da sessão anterior é descartada. */
  private geracao = 0;

  constructor() {
    // O serviço é singleton e sobrevive ao logout (só navega): sem isto o porteiro B veria mensagens do A.
    effect(() => {
      const info = this.auth.porteiroInfo();
      const chave = info ? `${info.id ?? ''}:${info.id_condominio ?? ''}` : null;
      untracked(() => this.aoTrocarSessao(chave, !!info?.id_condominio));
    });
  }

  private aoTrocarSessao(chave: string | null, temCondominio: boolean): void {
    if (chave === this.chaveSessao) return;
    const primeira = this.chaveSessao === undefined;
    this.chaveSessao = chave;
    if (!primeira) {
      this.geracao++;
      this.guia.parar();
    }
    this.aberto.set(false);
    this.conversa.set(null);
    this.mensagens.set([]);
    this.encerrada.set(false);
    this.erro.set(null);
    this.enviando.set(false);
    this.estadoCorrecoes.set({});
    this.resolveuPorExecucao.set({});
    this.idEncerrada = null;
    this.arquivadas.set(null);
    this.qtdArquivadas.set(null);
    this.arquivadasAberta.set(false);
    this.leitura.set(null);
    this.arquivando.set(false);
    this.disponivel.set(chave !== null && temCondominio);
    if (this.disponivel()) void this.carregar();
  }

  /** Sem condomínio na sessão não há URL: nunca cai num condomínio padrão. */
  private get base(): string | null {
    const cid = this.auth.porteiroInfo()?.id_condominio;
    return cid ? `${API_BASE}/condominios/${cid}/suporte/conversas` : null;
  }

  /** Carrega a conversa em andamento (se houver). Chamado ao montar o botão e ao abrir o painel. */
  async carregar(): Promise<void> {
    const base = this.base;
    if (!base) {
      this.disponivel.set(false);
      return;
    }
    const g = this.geracao;
    try {
      // com_arquivadas=1: formato novo (sempre objeto, com o N do "Arquivadas (N)"); sem ele a API responde no antigo.
      const r = await firstValueFrom(this.http.get<RespostaAtual | null>(`${base}/atual`, { params: { com_arquivadas: '1' } }));
      if (g !== this.geracao) return;
      if (typeof r?.arquivadas === 'number') this.qtdArquivadas.set(r.arquivadas);
      if (r?.conversa && r.conversa.status !== 'resolvida') {
        this.conversa.set(r.conversa);
        this.mensagens.set(r.mensagens);
        this.encerrada.set(false);
        this.idEncerrada = null;
      } else if (r?.conversa) {
        // Resolvida com resposta ainda não lida (o console recarregou depois do "resolvido"): mostra como encerrada.
        this.conversa.set(null);
        this.mensagens.set(r.mensagens);
        this.encerrada.set(true);
        this.idEncerrada = r.conversa.id;
        if (this.aberto()) await this.marcarLidas();
      } else if (this.conversa()) {
        // /atual não devolve conversa aberta: o suporte encerrou.
        this.idEncerrada = this.conversa()!.id;
        this.conversa.set(null);
        this.encerrada.set(true);
        if (this.aberto()) await this.marcarLidas();
      }
    } catch (e) {
      if (g === this.geracao && e instanceof HttpErrorResponse && e.status === 403) this.disponivel.set(false);
    }
  }

  async abrir(): Promise<void> {
    this.aberto.set(true);
    await this.carregar();
    await this.marcarLidas();
  }

  fechar(): void {
    this.aberto.set(false);
    this.arquivadasAberta.set(false);
    this.leitura.set(null);
  }

  /** Busca o que chegou depois da última mensagem conhecida (evento do socket ou consulta de 5 s). */
  async buscarNovas(): Promise<void> {
    const c = this.conversa();
    const base = this.base;
    if (!c || !base) return;
    const ultimo = this.mensagens().at(-1)?.id;
    const url = `${base}/${c.id}/mensagens` + (ultimo ? `?depois=${ultimo}` : '');
    const g = this.geracao;
    try {
      const novas = await firstValueFrom(this.http.get<MensagemSuporte[]>(url));
      if (g !== this.geracao) return;
      const conhecidas = new Set(this.mensagens().map((m) => m.id));
      const inedit = novas.filter((m) => !conhecidas.has(m.id));
      if (inedit.length) this.mensagens.update((l) => [...l, ...inedit]);
      // Passo a passo que a IA acabou de propor, com o painel aberto: começa sozinho (o último, se vieram vários).
      // O mesmo roteiro já em andamento não recomeça do passo 1 (o porteiro estava no meio dele).
      const guiaNovo = this.aberto() ? inedit.filter((m) => roteiroDaMensagem(m)).at(-1) : undefined;
      if (guiaNovo && roteiroDaMensagem(guiaNovo) !== this.guia.roteiro()?.id) this.comecarGuia(guiaNovo);
      if (this.aberto()) await this.marcarLidas();
    } catch {
      /* próxima tentativa (evento ou consulta) resolve */
    }
  }

  /** Resposta do suporte para a conversa atual (outro id é de outra pessoa e é ignorado). */
  aoEvento(dados: { id_conversa?: number } | null | undefined): void {
    const c = this.conversa();
    if (!c || dados?.id_conversa !== c.id) return;
    void this.atualizar();
  }

  /** Mensagens novas e, em seguida, se a conversa segue aberta (o suporte pode ter resolvido). */
  async atualizar(): Promise<void> {
    await this.buscarNovas();
    await this.carregar();
  }

  /** Começa o passo a passo de uma mensagem `guia` e fecha o painel para a tela ficar livre. */
  comecarGuia(m: MensagemSuporte): boolean {
    if (!this.guia.iniciar(roteiroDaMensagem(m))) return false;
    this.fechar();
    return true;
  }

  /** Botão `confirmar` do diagnóstico: um POST por correção, resultado no lugar do botão. */
  async corrigir(c: CorrecaoDiag): Promise<void> {
    if (!this.conversa() || !this.base || this.estadoCorrecoes()[c.id]) return;
    // Correção com texto de confirmação (não se desfaz): pergunta antes; recusada, nada muda.
    if (c.confirmacao) {
      if (this.confirmando.has(c.id)) return;
      this.confirmando.add(c.id);
      let ok = false;
      try {
        ok = await this.confirmar.ask({ title: c.titulo, message: c.confirmacao, confirmLabel: 'Confirmar', variant: 'danger' });
      } finally {
        this.confirmando.delete(c.id);
      }
      if (!ok) return;
    }
    const conv = this.conversa();
    const base = this.base;
    if (!conv || !base || this.estadoCorrecoes()[c.id]) return;
    const g = this.geracao;
    const por = (e: EstadoCorrecao) => this.estadoCorrecoes.update((m) => ({ ...m, [c.id]: e }));
    por({ fase: 'enviando', texto: 'Aplicando…' });
    try {
      const r = await firstValueFrom(
        // I1: a API só aplica a correção com confirmação quando o corpo diz que a caixa foi aceita.
        this.http.post<{ ok: boolean; texto: string }>(
          `${base}/${conv.id}/correcoes/${encodeURIComponent(c.id)}`,
          c.confirmacao ? { confirmado: true } : {},
        ),
      );
      if (g !== this.geracao) return;
      por({ fase: r?.ok ? 'feito' : 'falhou', texto: r?.texto || (r?.ok ? 'Feito.' : 'Não consegui aplicar.') });
    } catch (e) {
      if (g === this.geracao) {
        // 4xx: o resultado de erro fica. Rede/5xx: o botão volta para nova tentativa.
        if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) por({ fase: 'falhou', texto: mensagemDoErro(e) });
        else {
          this.estadoCorrecoes.update((m) => {
            const { [c.id]: _, ...resto } = m;
            return resto;
          });
          this.erro.set(mensagemDoErro(e));
        }
      }
    }
    if (g === this.geracao) void this.buscarNovas();
  }

  /** "Resolveu?" Sim/Não: uma resposta por execução. */
  async responderResolveu(idExecucao: string, resolveu: boolean): Promise<void> {
    const conv = this.conversa();
    const base = this.base;
    if (!conv || !base || this.resolveuPorExecucao()[idExecucao]) return;
    const g = this.geracao;
    const por = (v: 'enviando' | 'sim' | 'nao') => this.resolveuPorExecucao.update((m) => ({ ...m, [idExecucao]: v }));
    por('enviando');
    try {
      await firstValueFrom(this.http.post(`${base}/${conv.id}/diagnosticos/${encodeURIComponent(idExecucao)}/resolveu`, { resolveu }));
      if (g === this.geracao) por(resolveu ? 'sim' : 'nao');
    } catch (e) {
      if (g === this.geracao) {
        this.resolveuPorExecucao.update((m) => {
          const { [idExecucao]: _, ...resto } = m;
          return resto;
        });
        this.erro.set(mensagemDoErro(e));
      }
    }
  }

  /** "Mostrar na tela" de uma correção `guia`: inicia o roteiro e fecha o painel. */
  mostrarNaTela(c: CorrecaoDiag): boolean {
    if (!this.guia.iniciar(c.roteiroId)) return false;
    this.fechar();
    return true;
  }

  /** "Falar com atendente": a IA para e a conversa vai para a fila da Prestare. */
  async chamarAtendente(): Promise<void> {
    const c = this.conversa();
    const base = this.base;
    if (!c || !base || this.chamandoAtendente()) return;
    const g = this.geracao;
    this.chamandoAtendente.set(true);
    this.erro.set(null);
    try {
      const r = await firstValueFrom(this.http.post<ConversaSuporte | { conversa: ConversaSuporte }>(`${base}/${c.id}/atendente`, {}));
      if (g !== this.geracao) return;
      const nova = r && 'conversa' in r ? r.conversa : (r as ConversaSuporte | null);
      this.conversa.set(nova?.id === c.id ? nova : { ...c, ia_ativa: false, pediu_atendente_em: new Date().toISOString() });
      await this.buscarNovas();
    } catch (e) {
      if (g === this.geracao) this.erro.set(mensagemDoErro(e));
    } finally {
      this.chamandoAtendente.set(false);
    }
  }

  /**
   * "Nova conversa" e "Arquivar": arquiva a conversa atual (a Prestare mantém o histórico) e deixa o painel
   * vazio; a próxima mensagem abre conversa nova. Com atendente na conversa pede confirmação. O passo a passo
   * em andamento (GuiaService) não é tocado. Devolve false se o porteiro desistiu ou deu erro.
   */
  async arquivar(): Promise<boolean> {
    const c = this.conversa();
    const base = this.base;
    if (!base || this.arquivando()) return false;
    if (c?.status === 'em_atendimento') {
      const ok = await this.confirmar.ask({
        title: 'Arquivar conversa',
        message: AVISO_ARQUIVAR_EM_ATENDIMENTO,
        confirmLabel: 'Arquivar',
        variant: 'primary',
      });
      if (!ok) return false;
    }
    const g = this.geracao;
    this.arquivando.set(true);
    this.erro.set(null);
    try {
      const r = c ? await firstValueFrom(this.http.post<{ mensagem?: unknown } | null>(`${base}/${c.id}/arquivar`, {})) : null;
      if (g !== this.geracao) return false;
      // Arquivou de fato (não foi a 2ª aba): mais uma na lista, até o teto de 20 que a API conta.
      if (r?.mensagem) this.qtdArquivadas.update((n) => Math.min((n ?? 0) + 1, 20));
      this.zerarConversa();
      if (this.arquivadas() !== null) void this.carregarArquivadas();
      return true;
    } catch (e) {
      if (g === this.geracao) this.erro.set(mensagemDoErro(e));
      return false;
    } finally {
      if (g === this.geracao) this.arquivando.set(false);
    }
  }

  /** Painel vazio, sem conversa: a próxima mensagem abre outra. Não mexe no passo a passo. */
  private zerarConversa(): void {
    this.conversa.set(null);
    this.mensagens.set([]);
    this.encerrada.set(false);
    this.idEncerrada = null;
    this.estadoCorrecoes.set({});
    this.resolveuPorExecucao.set({});
    this.arquivadasAberta.set(false);
    this.leitura.set(null);
  }

  /** "Limpar tela": esconde as mensagens daqui; o histórico continua com a Prestare. */
  async limparTela(): Promise<void> {
    const c = this.conversa();
    const base = this.base;
    if (!base) return;
    const g = this.geracao;
    this.erro.set(null);
    try {
      if (c) await firstValueFrom(this.http.post(`${base}/${c.id}/limpar`, {}));
      if (g !== this.geracao) return;
      this.mensagens.set([]);
      this.encerrada.set(false);
      this.idEncerrada = null;
    } catch (e) {
      if (g === this.geracao) this.erro.set(mensagemDoErro(e));
    }
  }

  async carregarArquivadas(): Promise<void> {
    const base = this.base;
    if (!base) return;
    const g = this.geracao;
    try {
      const lista = await firstValueFrom(this.http.get<ConversaArquivada[]>(`${base}/arquivadas`));
      if (g === this.geracao) this.arquivadas.set(Array.isArray(lista) ? lista : []);
    } catch {
      /* o contador é só conforto; abrir a lista tenta de novo */
    }
  }

  async abrirArquivadas(): Promise<void> {
    this.arquivadasAberta.set(true);
    this.leitura.set(null);
    await this.carregarArquivadas();
  }

  async lerArquivada(item: ConversaArquivada): Promise<void> {
    const base = this.base;
    if (!base) return;
    const g = this.geracao;
    this.erro.set(null);
    try {
      const mensagens = await firstValueFrom(this.http.get<MensagemSuporte[]>(`${base}/${item.id}/mensagens`));
      if (g === this.geracao) this.leitura.set({ id: item.id, resumo: item.resumo, mensagens });
    } catch (e) {
      if (g === this.geracao) this.erro.set(mensagemDoErro(e));
    }
  }

  /** "Voltar": da leitura para a lista; da lista para a conversa atual. */
  voltar(): void {
    if (this.leitura()) this.leitura.set(null);
    else this.arquivadasAberta.set(false);
  }

  private async marcarLidas(): Promise<void> {
    const id = this.conversa()?.id ?? this.idEncerrada;
    const base = this.base;
    if (!id || !base || !this.mensagens().some(ehRespostaNaoLida)) return;
    const agora = new Date().toISOString();
    this.mensagens.update((l) => l.map((m) => (ehRespostaNaoLida(m) ? { ...m, lida_em: agora } : m)));
    try {
      await firstValueFrom(this.http.post(`${base}/${id}/lidas`, {}));
    } catch {
      /* só o contador; a próxima abertura marca de novo */
    }
  }

  private contexto() {
    const src = typeof document !== 'undefined' ? document.querySelector('script[src*="main-"]')?.getAttribute('src') : null;
    return {
      rota: caminhoSemQuery(this.router.url),
      versao_console: (src ? pacotePrincipal(src) : null) ?? 'dev',
      navegador: (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 200),
      erros: this.coletor.ultimos(),
      agente_online: null,
    };
  }

  /** Devolve true se a mensagem foi enviada (o painel limpa o campo). */
  async enviar(texto: string): Promise<boolean> {
    const limpo = texto.trim();
    if (!limpo || this.enviando()) return false;
    const base = this.base;
    if (!base) return false;
    this.enviando.set(true);
    this.erro.set(null);
    try {
      const c = this.conversa();
      const g = this.geracao;
      if (c) {
        const m = await firstValueFrom(this.http.post<MensagemSuporte>(`${base}/${c.id}/mensagens`, { texto: limpo }));
        // "Nova conversa"/"Arquivar" (ou troca de sessão) enquanto o envio voava: a resposta é de outra conversa.
        if (g !== this.geracao || this.conversa()?.id !== c.id || (m?.id_conversa !== undefined && m.id_conversa !== c.id)) return true;
        this.mensagens.update((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]));
      } else {
        const r = await firstValueFrom(
          this.http.post<{ conversa: ConversaSuporte; mensagens: MensagemSuporte[] }>(base, {
            texto: limpo,
            contexto: this.contexto(),
          }),
        );
        this.conversa.set(r.conversa);
        this.mensagens.set(r.mensagens);
        this.encerrada.set(false);
        this.idEncerrada = null;
      }
      return true;
    } catch (e) {
      const msg = mensagemDoErro(e);
      if (e instanceof HttpErrorResponse && e.status === 409) {
        // Arquivada em outra aba: o painel esvazia e o próximo envio (o texto continua no campo) abre outra conversa.
        this.zerarConversa();
        this.qtdArquivadas.update((n) => (n === null ? null : Math.min(n + 1, 20)));
        if (this.arquivadas() !== null) void this.carregarArquivadas();
        this.erro.set('Esta conversa foi arquivada. Envie de novo para abrir uma conversa nova.');
      } else if (e instanceof HttpErrorResponse && e.status === 400 && /resolvida/i.test(msg)) {
        // O suporte encerrou: a conversa some do envio e a próxima mensagem abre outra.
        this.idEncerrada = this.conversa()?.id ?? this.idEncerrada;
        this.conversa.set(null);
        this.encerrada.set(true);
        if (this.aberto()) await this.marcarLidas();
      } else {
        this.erro.set(msg);
      }
      return false;
    } finally {
      this.enviando.set(false);
    }
  }
}
