import { finalize } from 'rxjs';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CrmApi } from '../crm.service';
import { CrmStore } from '../crm.store';
import type { AtendimentoDetalhe, AtendimentoMensagem, AtendimentoResumo, CorrecaoDiag, ExecucaoDiag, VerificacaoDiag } from '../crm.models';
import { ToastService } from '../../shared/toast.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';

/** Rótulos das causas de encerramento (valores = CAUSAS_SUPORTE da API). */
export const ROTULOS_CAUSA: Record<string, string> = {
  aparelho_facial: 'Aparelho facial',
  agente_local: 'Agente local',
  internet_rede: 'Internet / rede',
  cadastro_foto: 'Cadastro / foto',
  regra_acesso: 'Regra de acesso',
  app_conta: 'App / conta',
  interfone: 'Interfone',
  console: 'Console',
  duvida_de_uso: 'Dúvida de uso',
  outro: 'Outro',
};

/** Títulos dos roteiros do passo a passo (espelho de suporte-ia/roteiros.ts da API; o CRM não importa código da API). */
export const TITULOS_ROTEIRO: Record<string, string> = {
  'cadastrar-visitante': 'Cadastrar um visitante',
  'liberar-visitante-pin': 'Liberar visitante com PIN',
  'receber-encomenda': 'Receber uma encomenda',
  'entregador-chegou': 'Entregador chegou (delivery)',
  'registrar-ocorrencia': 'Registrar uma ocorrência',
  'dar-baixa-saida': 'Dar baixa na saída',
  'cadastrar-prestador': 'Cadastrar um prestador de serviço',
};

const INTERVALO_MS = 3000;
const ABERTAS = ['aberta', 'em_atendimento'];

/** Problemas e alertas primeiro; dentro de cada grupo, a ordem da ficha (mesma regra do console, sem corte). */
export function ordenarVerificacoes(lista: VerificacaoDiag[]): VerificacaoDiag[] {
  const peso = (x: VerificacaoDiag) => (x.estado === 'problema' || x.estado === 'alerta' ? 0 : 1);
  return lista.map((x, i) => ({ x, i })).sort((a, b) => peso(a.x) - peso(b.x) || a.i - b.i).map((e) => e.x);
}

function erroDe(e: any, padrao: string): string {
  const m = e?.error?.message;
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m) && m.length) return m.join(' ');
  return padrao;
}

/**
 * Aba Atendimento: chat de suporte ("Pedir ajuda" do console) visto pela operadora.
 * Consulta a lista a cada 3 s enquanto aberta (e a conversa selecionada). Texto sempre por interpolação.
 */
@Component({
  selector: 'app-crm-atendimento',
  standalone: true,
  imports: [EmptyStateComponent],
  templateUrl: './crm-atendimento.component.html',
})
export class CrmAtendimentoComponent implements OnInit, OnDestroy {
  private readonly api = inject(CrmApi);
  private readonly store = inject(CrmStore);
  private readonly toast = inject(ToastService);

  readonly lista = signal<AtendimentoResumo[]>([]);
  readonly selecionada = signal<number | null>(null);
  readonly detalhe = signal<AtendimentoDetalhe | null>(null);
  readonly causas = signal<string[]>(Object.keys(ROTULOS_CAUSA));
  readonly rotuloCausa = (c: string | null) => (c ? ROTULOS_CAUSA[c] ?? c : '');

  readonly texto = signal('');
  readonly enviando = signal(false);
  readonly resolvendo = signal(false);
  readonly causa = signal('');
  readonly como = signal('');

  readonly aberta = computed(() => ABERTAS.includes(this.detalhe()?.conversa.status ?? ''));
  readonly podeConfirmar = computed(() => {
    const n = this.como().trim().length;
    return this.causa() !== '' && n >= 5 && n <= 500;
  });

  /** Estado local por id de correção: impede clique duplo e mostra o resultado até a próxima consulta trazer a mensagem de sistema. */
  readonly estadoCorrecao = signal<Record<string, { fase: 'enviando' | 'feito' | 'falhou'; texto: string }>>({});

  private timer?: ReturnType<typeof setInterval>;
  /** Consultas em andamento: o tick de 3 s pula quando a anterior ainda não voltou (sem pilha de requisições). */
  private listaEmVoo = false;
  private detalheEmVoo: number | null = null;

  ngOnInit(): void {
    this.api.atendimentoCausas().subscribe({
      next: (c) => {
        const conhecidas = c.filter((x) => x in ROTULOS_CAUSA);
        if (conhecidas.length) this.causas.set(conhecidas);
      },
      error: () => undefined,
    });
    this.atualizar();
    this.timer = setInterval(() => this.atualizar(), INTERVALO_MS);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  private avisarMenu(): void {
    this.store.atendimentoMudou.update((n) => n + 1);
  }

  private atualizar(): void {
    if (!this.listaEmVoo) {
      this.listaEmVoo = true;
      this.api.atendimentoLista().pipe(finalize(() => (this.listaEmVoo = false))).subscribe({
        next: (l) => this.lista.set([...l].sort((a, b) => this.peso(a) - this.peso(b))),
        error: () => undefined,
      });
    }
    const id = this.selecionada();
    if (id !== null) this.carregarDetalhe(id);
  }

  /** Ordem da lista: pediu atendente, demais abertas, resolvidas (estável dentro de cada grupo). */
  private peso(c: { status: string; pediu_atendente_em?: string | null }): number {
    if (!ABERTAS.includes(c.status)) return 2;
    return c.status === 'aberta' && c.pediu_atendente_em ? 0 : 1;
  }

  /** Selo de estado da conversa. */
  estado(c: { status: string; ia_ativa?: boolean; pediu_atendente_em?: string | null; atendente_nome?: string | null }): { rotulo: string; classe: string; chave: string } {
    if (c.status === 'resolvida') return { rotulo: 'Resolvida', classe: 'badge badge-success', chave: 'resolvida' };
    if (c.status === 'em_atendimento') return { rotulo: 'Em atendimento' + (c.atendente_nome ? ' · ' + c.atendente_nome : ''), classe: 'badge badge-info', chave: 'em_atendimento' };
    if (c.pediu_atendente_em) return { rotulo: 'Pediu atendente', classe: 'badge badge-warning font-semibold', chave: 'pediu' };
    if (c.ia_ativa) return { rotulo: 'IA atendendo', classe: 'badge badge-accent', chave: 'ia' };
    return { rotulo: 'Aberta', classe: 'badge badge-accent', chave: 'aberta' };
  }

  tituloRoteiro(id: string | undefined | null): string {
    return (id && TITULOS_ROTEIRO[id]) || id || 'passo a passo';
  }

  roteiroDe(m: AtendimentoMensagem): string | undefined {
    const d = this.dadosDe(m);
    return typeof d?.roteiro_id === 'string' ? d.roteiro_id : undefined;
  }

  /** `dados` pode vir objeto ou string JSON. */
  private dadosDe(m: AtendimentoMensagem): { roteiro_id?: string; execucao?: unknown } | null {
    let d: unknown = m.dados;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch { return null; }
    }
    return d && typeof d === 'object' ? (d as { roteiro_id?: string; execucao?: unknown }) : null;
  }

  execDe(m: AtendimentoMensagem): ExecucaoDiag | null {
    if (m.tipo !== 'diagnostico') return null;
    const e = this.dadosDe(m)?.execucao as Partial<ExecucaoDiag> | undefined;
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !Array.isArray(e.verificacoes)) return null;
    // Itens sem id/codigo (gravação antiga ou corrompida) não viram linha nem botão (igual ao console).
    const verificacoes = e.verificacoes.filter((v) => !!v && typeof v.codigo === 'string' && !!v.codigo);
    const correcoes = (Array.isArray(e.correcoes) ? e.correcoes : []).filter((c) => !!c && typeof c.id === 'string' && !!c.id);
    return { ...(e as ExecucaoDiag), rotulo: e.rotulo || 'Diagnóstico', verificacoes: ordenarVerificacoes(verificacoes), correcoes };
  }

  simbolo(v: VerificacaoDiag): string {
    return v.estado === 'ok' ? '✓' : v.estado === 'problema' ? '✗' : v.estado === 'alerta' ? '!' : '—';
  }

  textoLinha(v: VerificacaoDiag): string {
    return v.estado === 'nao_verificado' ? `${v.titulo}: não consegui verificar` : v.texto || v.titulo;
  }

  /** A operadora confirma qualquer correção `confirmar` (inclusive soSindico); a API valida a permissão. */
  corrigir(c: CorrecaoDiag): void {
    const id = this.selecionada();
    if (id === null || this.estadoCorrecao()[c.id]) return;
    const por = (e: { fase: 'enviando' | 'feito' | 'falhou'; texto: string }) => this.estadoCorrecao.update((m) => ({ ...m, [c.id]: e }));
    por({ fase: 'enviando', texto: 'Aplicando…' });
    this.api.atendimentoCorrigir(id, c.id).subscribe({
      next: (r) => {
        por({ fase: r?.ok ? 'feito' : 'falhou', texto: r?.texto || (r?.ok ? 'Feito.' : 'Não consegui aplicar.') });
        this.atualizar();
      },
      error: (e) => {
        const status = Number(e?.status ?? 0);
        if (status >= 400 && status < 500) {
          por({ fase: 'falhou', texto: erroDe(e, 'Não consegui aplicar.') });
          return;
        }
        // Rede ou 5xx: o botão volta para nova tentativa (igual ao console).
        this.estadoCorrecao.update((m) => {
          const { [c.id]: _, ...resto } = m;
          return resto;
        });
        this.toast.trigger(erroDe(e, 'Não consegui aplicar agora. Tente de novo.'), 'error');
      },
    });
  }

  private carregarDetalhe(id: number): void {
    if (this.detalheEmVoo === id) return;
    this.detalheEmVoo = id;
    this.api.atendimentoDetalhe(id).pipe(finalize(() => { if (this.detalheEmVoo === id) this.detalheEmVoo = null; })).subscribe({
      next: (d) => {
        if (this.selecionada() !== id) return;
        this.detalhe.set(d);
        if (d.mensagens.some((m) => (m.autor_tipo === 'porteiro' || m.autor_tipo === 'sindico') && !m.lida_em)) {
          this.api.atendimentoLidas(id).subscribe({ next: () => this.avisarMenu(), error: () => undefined });
        }
      },
      error: () => undefined,
    });
  }

  abrir(id: number): void {
    if (this.selecionada() === id) return;
    this.selecionada.set(id);
    this.detalhe.set(null);
    this.texto.set('');
    this.resolvendo.set(false);
    this.causa.set('');
    this.como.set('');
    this.estadoCorrecao.set({});
    this.carregarDetalhe(id);
  }

  /** "12 min" / "3 h" / "2 d" desde um instante ISO. */
  espera(desde: string | null): string {
    if (!desde) return '';
    const min = Math.max(0, Math.floor((Date.now() - Date.parse(desde)) / 60_000));
    if (min < 60) return `${min} min`;
    if (min < 1440) return `${Math.floor(min / 60)} h`;
    return `${Math.floor(min / 1440)} d`;
  }

  quem(tipo: string): string {
    return tipo === 'sindico' ? 'Síndico' : 'Portaria';
  }

  assumir(): void {
    const id = this.selecionada();
    if (id === null) return;
    this.api.atendimentoAssumir(id).subscribe({
      next: () => { this.atualizar(); this.avisarMenu(); },
      error: (e) => this.toast.trigger(erroDe(e, 'Não foi possível assumir.'), 'error'),
    });
  }

  enviar(): void {
    const id = this.selecionada();
    const t = this.texto().trim();
    if (id === null || !t || this.enviando()) return;
    this.enviando.set(true);
    this.api.atendimentoResponder(id, t).subscribe({
      next: () => {
        this.enviando.set(false);
        this.texto.set('');
        this.atualizar();
        this.avisarMenu();
      },
      error: (e) => {
        this.enviando.set(false);
        this.toast.trigger(erroDe(e, 'Não foi possível enviar.'), 'error');
      },
    });
  }

  confirmarResolver(): void {
    const id = this.selecionada();
    if (id === null || !this.podeConfirmar()) return;
    this.api.atendimentoResolver(id, { causa: this.causa(), como_resolveu: this.como().trim() }).subscribe({
      next: () => {
        this.resolvendo.set(false);
        this.causa.set('');
        this.como.set('');
        this.toast.trigger('Atendimento encerrado.', 'success');
        this.atualizar();
        this.avisarMenu();
      },
      error: (e) => this.toast.trigger(erroDe(e, 'Não foi possível encerrar.'), 'error'),
    });
  }

  /** Abre o drawer do condomínio já na aba Suporte . */
  abrirSuporteDoCondominio(): void {
    const d = this.detalhe();
    if (!d) return;
    const cliente = this.store.clientes().find((c) => c.id === d.conversa.id_condominio);
    if (!cliente) return;
    this.store.abaPedidaDrawer.set('suporte');
    this.store.abrirCliente(cliente);
  }
}
