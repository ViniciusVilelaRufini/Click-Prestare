import { Component, Input, OnDestroy, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { finalize } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { TelaApi } from './tela-api.service';
import { TelaVisorStore } from './tela-visor.store';
import {
  TEXTO_CHAVE_DESLIGADA, erroTela, erroTelaPc, haQuanto, mensagemDaApi, quemConsole, type ConsoleAberto, type PcComAjudante, type SessaoTela,
} from './tela.models';

const INTERVALO_MS = 10_000;

/** Confirmação ao ligar o interruptor "Tela inteira do computador". */
export const CONFIRMA_LIGAR_PC =
  'Instala o ajudante de tela no computador da portaria na próxima conexão do agente. O porteiro sempre vê a faixa e pode encerrar.';
/** Confirmação ao desligar. */
export const CONFIRMA_DESLIGAR_PC = 'Desligar a tela inteira do computador? As sessões de PC abertas neste condomínio são encerradas.';
export const TEXTO_PC_NAO_LIBERADA_AQUI = 'Tela inteira não liberada neste condomínio';
export const TEXTO_ERRO_PCS = 'Não foi possível carregar os computadores';

/**
 * Aba Suporte do condomínio: consoles abertos agora (presença no socket), pedidos dos porteiros e o botão
 * "Ver tela". Consulta a cada 10 s enquanto a aba está aberta.
 *
 * Seção "Computadores (tela inteira)" (forma B): o interruptor "Tela inteira do computador" (liberação por
 * condomínio, desligado por padrão) e, ligado, os PCs com o ajudante de tela e o botão "Ver tela inteira". No pedido
 * do porteiro, "Ver tela inteira do PC" abre a tela do PC amarrada ao pedido (vale com a chave do síndico desligada).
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

  readonly pcs = signal<PcComAjudante[]>([]);
  readonly pcHabilitada = signal(false);
  readonly agenteComTela = signal(true);
  readonly carregouPcs = signal(false);
  readonly mudandoLiberacao = signal(false);
  readonly erroPc = signal('');
  /** A lista de PCs não veio (erro): não dá para dizer se está liberada. */
  readonly erroPcs = signal('');
  /** PC escolhido para os pedidos dos porteiros (com mais de um PC na lista). */
  readonly pcDoPedido = signal<number | null>(null);
  /** O PC do pedido: o único da lista, ou o escolhido. */
  readonly pcParaPedido = computed<PcComAjudante | null>(() => {
    const l = this.pcs();
    if (l.length === 1) return l[0];
    return l.find((p) => p.sessao === this.pcDoPedido()) ?? null;
  });
  readonly textoPcNaoLiberada = TEXTO_PC_NAO_LIBERADA_AQUI;

  readonly pedidos = computed(() => this.sessoes().filter((s) => s.status === 'pedida' && s.forma !== 'pc'));
  readonly textoChave = TEXTO_CHAVE_DESLIGADA;
  readonly quem = quemConsole;

  private timer?: ReturnType<typeof setInterval>;
  /** Rodadas de carregar() em voo (a do PATCH roda mesmo com outra em voo). */
  private emVoo = 0;
  /** Sobe a cada PATCH do interruptor: resposta de `pcs` que saiu antes dele é ignorada. */
  private geracaoPcs = 0;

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

  carregar(forcar = false): void {
    if (this.emVoo > 0 && !forcar) return;
    this.emVoo++;
    let faltam = 3;
    const fim = () => {
      if (--faltam === 0) this.emVoo--;
    };
    const geracao = this.geracaoPcs;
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
    this.api.pcs(this.idCondominio).pipe(finalize(fim)).subscribe({
      next: (r) => {
        // Saiu antes de um PATCH do interruptor (ou durante): a resposta é velha.
        if (geracao !== this.geracaoPcs || this.mudandoLiberacao()) return;
        const pcs = r?.habilitada === true && Array.isArray(r?.pcs) ? r.pcs : [];
        this.erroPcs.set('');
        this.pcHabilitada.set(r?.habilitada === true);
        this.agenteComTela.set(r?.agente_com_tela !== false);
        this.pcs.set(pcs);
        if (!pcs.some((p) => p.sessao === this.pcDoPedido())) this.pcDoPedido.set(null);
        this.carregouPcs.set(true);
      },
      error: () => {
        if (geracao !== this.geracaoPcs) return;
        this.erroPcs.set(TEXTO_ERRO_PCS);
        this.carregouPcs.set(true);
      },
    });
  }

  // ------------------------------------------------------------ tela inteira do PC

  /** Interruptor "Tela inteira do computador": confirma, manda o PATCH; erro volta o interruptor. */
  alternarLiberacao(caixa: HTMLInputElement): void {
    const ligado = caixa.checked;
    const antes = this.pcHabilitada();
    if (this.mudandoLiberacao() || !confirm(ligado ? CONFIRMA_LIGAR_PC : CONFIRMA_DESLIGAR_PC)) {
      caixa.checked = antes;
      return;
    }
    this.erroPc.set('');
    this.mudandoLiberacao.set(true);
    this.geracaoPcs++;
    this.api.pcLiberada(this.idCondominio, ligado).subscribe({
      next: (r) => {
        const agora = typeof r?.pc_liberada === 'boolean' ? r.pc_liberada : ligado;
        this.mudandoLiberacao.set(false);
        this.geracaoPcs++;
        this.pcHabilitada.set(agora);
        caixa.checked = agora;
        if (!agora) this.pcs.set([]);
        this.carregar(true);
      },
      error: (e) => {
        this.mudandoLiberacao.set(false);
        this.pcHabilitada.set(antes);
        caixa.checked = antes;
        // O 403 aqui não é a chave do síndico: vale a mensagem da API.
        this.erroPc.set(mensagemDaApi(e, 'Não foi possível mudar a tela inteira do computador.'));
      },
    });
  }

  /** Sessão aberta naquele PC (para "Voltar à tela" ou "Em uso por"). */
  private sessaoDoPc(pc: PcComAjudante): SessaoTela | undefined {
    if (!pc.sessao_aberta) return undefined;
    return this.sessoes().find((s) => s.id === pc.sessao_aberta && s.status !== 'encerrada');
  }

  pcEmUsoPor(pc: PcComAjudante): string | null {
    const s = this.sessaoDoPc(pc);
    return s && s.status === 'ativa' && !this.minha(s) ? s.operador_nome || 'outra operadora' : null;
  }

  rotuloPc(pc: PcComAjudante): string {
    return pc.sessao_aberta && this.sessaoDoPc(pc)?.status === 'ativa' ? 'Voltar à tela' : 'Ver tela inteira';
  }

  situacaoPc(pc: PcComAjudante): string {
    if (pc.bloqueada) return 'bloqueada';
    return pc.livre ? 'livre' : 'em atendimento';
  }

  private chavePc(pc: PcComAjudante): string {
    return `pc:${pc.sessao}`;
  }

  abrindoPc(pc: PcComAjudante): boolean {
    return this.abrindo() === this.chavePc(pc);
  }

  /** "Ver tela inteira": entra direto (403 com a chave do síndico desligada) ou volta à sessão já aberta. */
  verPc(pc: PcComAjudante): void {
    if (this.abrindo()) return;
    this.erroPc.set('');
    this.abrindo.set(this.chavePc(pc));
    const s = this.sessaoDoPc(pc);
    const pedido = s && s.status === 'ativa' && this.minha(s) ? this.visor.abrirSessao(s.id) : this.visor.iniciarPc(this.idCondominio, pc.sessao);
    pedido.pipe(finalize(() => this.abrindo.set(null))).subscribe({
      error: (e) => {
        this.erroPc.set(erroTelaPc(e, 'Não foi possível abrir a tela do computador.'));
        this.carregar();
      },
    });
  }

  /** "Ver tela inteira do PC" no pedido do porteiro: a sessão de PC nasce amarrada ao pedido. */
  verPcDoPedido(p: SessaoTela): void {
    const pc = this.pcParaPedido();
    if (!pc || this.abrindo()) return;
    this.erroTela.set('');
    this.abrindo.set(this.chavePc(pc));
    this.visor.iniciarPc(this.idCondominio, pc.sessao, p.id, p.id_conversa).pipe(finalize(() => this.abrindo.set(null))).subscribe({
      error: (e) => {
        this.erroTela.set(erroTelaPc(e, 'Não foi possível abrir a tela do computador.'));
        this.carregar();
      },
    });
  }

  escolherPcDoPedido(valor: string): void {
    const n = Number(valor);
    this.pcDoPedido.set(Number.isInteger(n) && n > 0 ? n : null);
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
