import { Component, Input, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { finalize } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { TelaApi } from './tela-api.service';
import { TelaVisorStore } from './tela-visor.store';
import { TEXTO_CHAVE_DESLIGADA, erroTela, haQuanto, quemConsole, type ConsoleAberto, type SessaoTela } from './tela.models';

const INTERVALO_MS = 10_000;

/**
 * Aba Suporte do condomínio: consoles abertos agora (presença no socket), pedidos dos porteiros e o botão
 * "Ver tela". Consulta a cada 10 s enquanto a aba está aberta.
 */
@Component({
  selector: 'crm-tela-consoles',
  standalone: true,
  templateUrl: './tela-consoles.component.html',
})
export class TelaConsolesComponent implements OnInit, OnDestroy {
  private readonly api = inject(TelaApi);
  private readonly auth = inject(AuthService);
  readonly visor = inject(TelaVisorStore);

  @Input({ required: true }) idCondominio!: number;

  readonly consoles = signal<ConsoleAberto[]>([]);
  readonly sessoes = signal<SessaoTela[]>([]);
  readonly acessoDireto = signal(true);
  readonly carregou = signal(false);
  readonly erroLista = signal('');
  readonly erroTela = signal('');
  readonly abrindo = signal<string | null>(null);

  readonly pedidos = computed(() => this.sessoes().filter((s) => s.status === 'pedida'));
  readonly textoChave = TEXTO_CHAVE_DESLIGADA;
  readonly quem = quemConsole;

  private timer?: ReturnType<typeof setInterval>;
  private emVoo = false;

  constructor() {
    // Visor abriu/fechou: a lista muda (sessão nova, encerrada).
    let visto: number | null = null;
    effect(() => {
      const n = this.visor.mudou();
      if (visto !== null && n !== visto) untracked(() => this.carregar());
      visto = n;
    });
  }

  ngOnInit(): void {
    this.carregar();
    this.timer = setInterval(() => this.carregar(), INTERVALO_MS);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  carregar(): void {
    if (this.emVoo) return;
    this.emVoo = true;
    let faltam = 2;
    const fim = () => {
      if (--faltam === 0) this.emVoo = false;
    };
    this.api.consoles(this.idCondominio).pipe(finalize(fim)).subscribe({
      next: (r) => {
        this.consoles.set(Array.isArray(r?.consoles) ? r.consoles : []);
        this.acessoDireto.set(r?.acesso_direto !== false);
        this.erroLista.set('');
        this.carregou.set(true);
      },
      error: (e) => {
        this.erroLista.set(erroTela(e, 'Não foi possível ver os consoles abertos.'));
        this.carregou.set(true);
      },
    });
    this.api.sessoes(this.idCondominio).pipe(finalize(fim)).subscribe({
      next: (l) => this.sessoes.set(Array.isArray(l) ? l : []),
      error: () => undefined,
    });
  }

  /** Sessão pedida ou ativa daquele console. */
  sessaoDo(c: ConsoleAberto): SessaoTela | undefined {
    return this.sessoes().find((s) => s.alvo_socket === c.socketId && s.status !== 'encerrada');
  }

  minha(s: SessaoTela): boolean {
    return s.operador_id != null && s.operador_id === this.auth.adminInfo()?.id;
  }

  /** Ativa de outra operadora: não dá para entrar. */
  emUsoPor(c: ConsoleAberto): string | null {
    const s = this.sessaoDo(c);
    return s && s.status === 'ativa' && !this.minha(s) ? s.operador_nome || 'outra operadora' : null;
  }

  rotuloBotao(c: ConsoleAberto): string {
    const s = this.sessaoDo(c);
    if (s?.status === 'pedida') return 'Abrir tela (pedido)';
    if (s?.status === 'ativa') return 'Voltar à tela';
    return 'Ver tela';
  }

  ha(desde: string | null | undefined): string {
    return haQuanto(desde);
  }

  ver(c: ConsoleAberto): void {
    if (this.abrindo()) return;
    const s = this.sessaoDo(c);
    this.erroTela.set('');
    this.abrindo.set(c.socketId);
    const pedido = s ? this.visor.abrirSessao(s.id) : this.visor.iniciar(this.idCondominio, c.socketId, undefined);
    pedido.pipe(finalize(() => this.abrindo.set(null))).subscribe({
      error: (e) => {
        this.erroTela.set(erroTela(e, 'Não foi possível abrir a tela.'));
        this.carregar();
      },
    });
  }

  abrirPedido(s: SessaoTela): void {
    if (this.abrindo()) return;
    this.erroTela.set('');
    this.abrindo.set(s.alvo_socket);
    this.visor.abrirSessao(s.id).pipe(finalize(() => this.abrindo.set(null))).subscribe({
      error: (e) => {
        this.erroTela.set(erroTela(e, 'Não foi possível abrir a tela.'));
        this.carregar();
      },
    });
  }
}
