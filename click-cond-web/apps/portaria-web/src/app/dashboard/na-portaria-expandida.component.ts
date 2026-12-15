import { Component, ElementRef, Injector, OnDestroy, OnInit, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { VisitantesService, Pessoa } from '../visitantes/visitantes.service';
import { InterfoneStore } from '../interfone/interfone.store';
import { NetworkStatusService } from '../core/network-status.service';
import { dataHoraSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { MaskDocPipe } from '../shared/mask-doc.pipe';
import { BuscaDocumentoNoServidor } from '../shared/busca-documento-servidor';
import { LinhaNaPortaria, TipoNaPortaria, duracaoCurta, filtrarNaPortaria, linhasNaPortaria, pessoaParaFicha } from './portaria-agora.util';

/** Recarga da lista com o painel aberto (a mesma cadência do card do dashboard). */
const RECARGA_MS = 30_000;
/** Depois de abrir uma confirmação, o Confirmar ignora cliques/Enter por este tempo (clique duplo não pula a confirmação). */
const TRAVA_CONFIRMAR_MS = 400;

/**
 * Painel expandido "Na portaria agora" (01/12): todos no local, com foto, tipo, unidade de destino, hora
 * de entrada, tempo dentro e validade; destaque para quem passou do horário. Ações por pessoa (dar
 * baixa, ver ficha, ligar para a unidade) e "Dar baixa nos atrasados" em lote, com confirmação.
 * Sem zone.js: tudo que chega por callback grava em signal.
 *
 * Modo `baixa` (15/12): a gaveta "Dar baixa" do dashboard é este mesmo painel, aberto para registrar uma
 * saída — título "Registrar saída", foco na busca, Enter com um resultado pede a confirmação, ordem por
 * entrada mais recente, documento mascarado na linha e busca do documento no servidor (a lista vem com o
 * CPF mascarado). O modo `painel` (padrão) segue como era.
 */
@Component({
  selector: 'app-na-portaria-expandida',
  standalone: true,
  imports: [SlideIndicatorDirective, MaskDocPipe],
  // Esc com uma baixa em curso não fecha (o dashboard ignora o Esc marcado com preventDefault).
  host: { '(document:keydown.escape)': 'aoEscDocumento($event)' },
  template: `
    <div class="ps-scrim on z-[80]" (click)="pedirFechar()">
      <aside class="ps-drawer on !w-[min(880px,100%)]" role="dialog" aria-modal="true" [attr.aria-labelledby]="idTitulo()"
             (click)="$event.stopPropagation()" (keydown.escape)="aoEsc($event)">
        <div class="ps-drawer-head !px-5 !py-4 gap-3">
          <div class="min-w-0">
            <h2 [id]="idTitulo()" class="ps-h2">{{ baixa() ? 'Registrar saída' : 'Na portaria agora' }}</h2>
            <p class="ps-cap mt-1">
              @if (baixa()) { Selecione quem está saindo · }
              {{ linhas().length }} no local
              @if (atrasados().length) {
                · <span class="text-[var(--signal-danger)]">{{ atrasados().length }} {{ atrasados().length === 1 ? 'passou' : 'passaram' }} do horário</span>
              }
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()" [disabled]="carregando() || processando() !== null">Atualizar</button>
            <button type="button" class="ps-ibtn" aria-label="Fechar" (click)="pedirFechar()">
              <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        </div>

        <!-- Filtros -->
        <div class="px-5 py-3 border-b border-[var(--line-100)] flex flex-wrap items-center gap-2">
          <label class="ps-field flex-1 min-w-[200px] !h-[36px]">
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
            <input #campoBusca type="search" placeholder="Nome, documento ou unidade" aria-label="Buscar quem está no local" data-guia="baixa-busca"
                   [value]="busca()" (input)="aoDigitar($any($event.target).value)" (keydown.enter)="aoEnter($event)" />
          </label>
          <div class="ps-seg" role="group" aria-label="Tipo" [psSlideIndicator]="'x'" psSlideInd=".ps-seg-pill">
            <span class="ps-seg-pill" aria-hidden="true"></span>
            @for (t of tipos; track t.valor) {
              <button type="button" class="!h-[34px] !px-3" [class.on]="tipo() === t.valor" [attr.aria-pressed]="tipo() === t.valor"
                      (click)="definirTipo(t.valor)">{{ t.rotulo }}</button>
            }
          </div>
          @if (unidades().length > 1) {
            <label class="ps-field !h-[36px] min-w-[150px]">
              <select aria-label="Unidade" [value]="unidade()" (change)="definirUnidade($any($event.target).value)">
                <option value="">Todas as unidades</option>
                @for (u of unidades(); track u) { <option [value]="u">{{ u }}</option> }
              </select>
            </label>
          }
          <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!soAtrasados()" [attr.aria-pressed]="soAtrasados()"
                  (click)="alternarSoAtrasados()">Só atrasados</button>
        </div>

        <!-- Baixa em lote dos atrasados (no modo baixa, só os da lista filtrada) -->
        @if (alvoLote().length && !carregando()) {
          <div class="px-5 py-3 border-b border-[var(--line-100)] flex flex-wrap items-center gap-3"
               [style.background]="'color-mix(in srgb, var(--signal-danger) 8%, transparent)'">
            @if (confirmandoLote()) {
              <p class="text-sm flex-1 min-w-[220px]" role="alert">
                Registrar a saída de <b>{{ alvoLote().length }} {{ alvoLote().length === 1 ? 'pessoa' : 'pessoas' }}</b> que
                {{ alvoLote().length === 1 ? 'passou' : 'passaram' }} do horário liberado?
                @if (baixa() && alvoLote().length <= 5) {
                  <span class="block ps-cap mt-0.5" data-nomes-lote>{{ nomesLote() }}</span>
                }
              </p>
              <!-- Confirmar antes do Cancelar: o segundo clique de um clique duplo cai no Cancelar, não no Confirmar. -->
              <button type="button" class="ps-btn ps-btn-danger ps-btn-sm" data-confirmar-lote (click)="aoConfirmarLote()"
                      (keydown.enter)="aoEnterConfirmar($event)" [disabled]="processando() !== null">
                {{ processando() === 'lote' ? 'Registrando…' : 'Confirmar baixa (' + alvoLote().length + ')' }}
              </button>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="cancelarConfirmacao()" [disabled]="processando() !== null">Cancelar</button>
            } @else {
              <p class="text-sm flex-1 min-w-[220px]">
                <span class="ps-dot ps-dot-danger inline-block mr-1.5 align-middle"></span>
                {{ alvoLote().length }} {{ alvoLote().length === 1 ? 'pessoa passou' : 'pessoas passaram' }} do horário liberado@if (alvoLote().length !== atrasados().length) { nesta lista (de {{ atrasados().length }})}.
              </p>
              <button type="button" class="ps-btn ps-btn-danger ps-btn-sm" (click)="pedirBaixaLote()" [disabled]="processando() !== null">
                Dar baixa nos atrasados ({{ alvoLote().length }})
              </button>
            }
          </div>
        }

        @if (mensagem(); as m) {
          <p class="px-5 py-2.5 text-sm border-b border-[var(--line-100)]" role="status"
             [style.color]="m.tipo === 'ok' ? 'var(--signal-ok)' : 'var(--signal-danger)'">{{ m.texto }}</p>
        }

        <div class="ps-drawer-body !p-0 !gap-0 custom-scrollbar">
          @if (carregando() && !linhas().length) {
            <div class="ps-empty"><p class="text-sm">Carregando quem está no local…</p></div>
          } @else if (erro() && !linhas().length) {
            <div class="ps-empty">
              <p class="text-sm">{{ erro() }}</p>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()">Tentar de novo</button>
            </div>
          } @else if (!linhas().length) {
            <div class="ps-empty"><p class="text-sm font-medium">Ninguém está no condomínio agora.</p></div>
          } @else if (!filtradas().length) {
            <div class="ps-empty">
              <p class="text-sm">{{ baixa() && busca().trim() ? 'Nenhum resultado para "' + busca().trim() + '".' : 'Ninguém encontrado com estes filtros.' }}</p>
            </div>
          } @else {
            <ul>
              @for (l of filtradas(); track l.pessoa.id) {
                <li class="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-5 py-3 border-b border-[var(--line-100)]"
                    [style.box-shadow]="l.atrasado ? 'inset 3px 0 0 var(--signal-danger)' : null"
                    [style.background]="l.atrasado ? 'color-mix(in srgb, var(--signal-danger) 5%, transparent)' : null">
                  <span class="ps-avatar shrink-0 !w-11 !h-11 overflow-hidden relative">
                    {{ iniciais(l.pessoa.nome) }}
                    @if (l.pessoa.foto_pessoa) {
                      <img [src]="l.pessoa.foto_pessoa" alt="" class="absolute inset-0 w-full h-full object-cover" (error)="$any($event.target).hidden = true" />
                    }
                  </span>
                  <div class="min-w-0 flex-1 basis-[220px]">
                    <p class="text-sm font-medium truncate flex items-center gap-2">
                      <span class="truncate">{{ l.pessoa.nome }}</span>
                      <span class="ps-tag !h-[18px] shrink-0">{{ l.tipo === 'prestador' ? 'Prestador' : 'Visitante' }}</span>
                      @if (l.atrasado) {
                        <span class="ps-tag !h-[18px] shrink-0" [style.color]="'var(--signal-danger)'" [style.border-color]="'var(--signal-danger)'">
                          Passou {{ duracao(l.atrasoMs) }}
                        </span>
                      }
                      @if (baixa() && l.pessoa.doc_identificacao) {
                        <span class="ps-cap font-mono shrink-0">{{ l.pessoa.doc_identificacao | maskDoc }}</span>
                      }
                    </p>
                    <p class="ps-cap truncate max-[640px]:whitespace-normal mt-0.5">
                      {{ l.unidade || 'Unidade não informada' }}
                      · entrou {{ l.entrouEm ? horaOuData(l.entrouEm) : '—' }}
                      · há {{ duracao(l.dentroMs) }}
                      · {{ l.validadeAte ? 'liberado até ' + horaOuData(l.validadeAte) : 'sem horário de saída' }}
                    </p>
                  </div>
                  <div class="flex items-center gap-1.5 flex-wrap justify-end ml-auto">
                    @if (confirmandoBaixa() === l.pessoa.id) {
                      <span class="ps-cap">Registrar a saída?</span>
                      <!-- Confirmar antes do Cancelar: o segundo clique de um clique duplo cai no Cancelar, não no Confirmar. -->
                      <button type="button" class="ps-btn ps-btn-danger ps-btn-sm" data-confirmar-baixa data-guia="baixa-confirmar" (click)="aoConfirmar(l)"
                              (keydown.enter)="aoEnterConfirmar($event, l)" [disabled]="processando() !== null">
                        {{ processando() === l.pessoa.id ? 'Registrando…' : 'Confirmar' }}
                      </button>
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="cancelarConfirmacao()" [disabled]="processando() !== null">Cancelar</button>
                    } @else {
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="verFicha(l)" [attr.aria-label]="'Ver ficha de ' + l.pessoa.nome">Ficha</button>
                      @if (podeLigar(l)) {
                        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="ligar(l)" [attr.aria-label]="'Ligar para ' + l.unidade">Ligar</button>
                      }
                      <button type="button" class="ps-btn ps-btn-sm" data-guia="baixa-dar" [class.ps-btn-danger]="baixa()" (click)="pedirBaixa(l)" [disabled]="processando() !== null || l.pessoa.id == null"
                              [attr.aria-label]="'Dar baixa de ' + l.pessoa.nome">Dar baixa</button>
                    }
                  </div>
                </li>
              }
            </ul>
          }
        </div>

        <div class="ps-drawer-foot !justify-between !py-3 ps-cap">
          <span>{{ filtradas().length }} de {{ linhas().length }}</span>
          <span class="hidden sm:inline">
            {{ baixa() ? 'Enter na busca com 1 resultado pede a confirmação · Esc ou clique fora para fechar' : 'Esc ou clique fora para fechar' }}
          </span>
        </div>
      </aside>
    </div>
  `,
})
export class NaPortariaExpandidaComponent implements OnInit, OnDestroy {
  private readonly visitantes = inject(VisitantesService);
  private readonly interfone = inject(InterfoneStore);
  private readonly network = inject(NetworkStatusService, { optional: true });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly campoBusca = viewChild<ElementRef<HTMLInputElement>>('campoBusca');

  /** Hora do servidor (o relógio do dashboard). */
  readonly agora = input.required<Date>();
  /** `painel`: o cartão expandido; `baixa`: a gaveta "Dar baixa" (registrar uma saída). */
  readonly modo = input<'painel' | 'baixa'>('painel');
  /** Busca ao abrir (o botão "Baixa" do cartão abre com o nome da pessoa). */
  readonly buscaInicial = input('');
  readonly fechar = output<void>();
  /** Evento no formato da ficha do dashboard (a mesma gaveta de "Últimos eventos"). */
  readonly abrirFicha = output<any>();
  /** Registrou alguma saída: o dashboard recarrega os números. */
  readonly alterou = output<void>();

  readonly pessoas = signal<Pessoa[]>([]);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  readonly busca = signal('');
  readonly tipo = signal<'todos' | TipoNaPortaria>('todos');
  readonly unidade = signal('');
  readonly soAtrasados = signal(false);
  readonly confirmandoBaixa = signal<number | null>(null);
  readonly confirmandoLote = signal(false);
  readonly processando = signal<number | 'lote' | null>(null);
  readonly mensagem = signal<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  readonly tipos: { valor: 'todos' | TipoNaPortaria; rotulo: string }[] = [
    { valor: 'todos', rotulo: 'Todos' },
    { valor: 'visitante', rotulo: 'Visitantes' },
    { valor: 'prestador', rotulo: 'Prestadores' },
  ];

  readonly baixa = computed(() => this.modo() === 'baixa');
  readonly idTitulo = computed(() => (this.baixa() ? 'titulo-dar-baixa' : 'titulo-na-portaria-exp'));

  /** O documento vem mascarado: com 3+ dígitos a busca do modo baixa também vai ao servidor. */
  private readonly buscaServidor = new BuscaDocumentoNoServidor<Pessoa>(
    () => this.busca(),
    (t) => this.visitantes.listarPessoas(t),
  );

  readonly linhas = computed<LinhaNaPortaria[]>(() =>
    linhasNaPortaria(this.pessoas(), this.agora().getTime(), this.baixa() ? 'recentes' : 'antigos'),
  );
  readonly atrasados = computed(() => this.linhas().filter((l) => l.atrasado && l.pessoa.id != null));
  /** Quem o lote atinge: no painel, todos os atrasados; no modo baixa, só os atrasados da lista mostrada (filtros e busca). */
  readonly alvoLote = computed(() =>
    this.baixa() ? this.filtradas().filter((l) => l.atrasado && l.pessoa.id != null) : this.atrasados(),
  );
  readonly nomesLote = computed(() => this.alvoLote().map((l) => l.pessoa.nome).join(', '));
  readonly unidades = computed(() =>
    [...new Set(this.linhas().map((l) => l.unidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })),
  );
  readonly filtradas = computed(() =>
    filtrarNaPortaria(this.linhas(), {
      busca: this.busca(),
      tipo: this.tipo(),
      unidade: this.unidade(),
      soAtrasados: this.soAtrasados(),
      idsDoServidor: this.baixa() ? this.idsAchadosNoServidor() : undefined,
    }),
  );

  private idsAchadosNoServidor(): Set<number> {
    const ids = new Set<number>();
    for (const p of this.buscaServidor.doTermoAtual()) if (p.id != null) ids.add(p.id);
    return ids;
  }

  /** Quando a confirmação (linha ou lote) abriu: o Confirmar só vale depois de TRAVA_CONFIRMAR_MS. */
  private confirmacaoAbertaEm = 0;
  /** Número do último GET da lista; só a resposta dele é aplicada. */
  private pedidoCarga = 0;
  /** Saídas registradas aqui → o último GET que já tinha partido quando a saída foi registrada. */
  private readonly saidaNoPedido = new Map<number, number>();
  private recarga?: ReturnType<typeof setInterval>;
  private timerMensagem?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    if (this.buscaInicial()) this.aoDigitar(this.buscaInicial());
    if (this.baixa()) this.focarBusca();
    this.carregar();
    this.recarga = setInterval(() => {
      if (this.processando() === null) this.carregar();
    }, RECARGA_MS);
  }

  ngOnDestroy(): void {
    if (this.recarga) clearInterval(this.recarga);
    if (this.timerMensagem) clearTimeout(this.timerMensagem);
    this.buscaServidor.cancelar();
  }

  aoDigitar(termo: string): void {
    this.busca.set(termo);
    this.soltarConfirmacaoNoModoBaixa();
    if (this.baixa()) this.buscaServidor.agendar(termo);
  }

  /** Modo baixa: Enter na busca com exatamente um resultado pede a confirmação dessa pessoa (não registra direto). */
  aoEnter(ev: Event): void {
    if (!this.baixa() || (ev as KeyboardEvent).repeat) return;
    const achados = this.filtradas();
    if (achados.length !== 1 || this.processando() !== null || achados[0].pessoa.id == null) return;
    ev.preventDefault();
    this.pedirBaixa(achados[0]);
  }

  definirTipo(valor: 'todos' | TipoNaPortaria): void {
    this.tipo.set(valor);
    this.soltarConfirmacaoNoModoBaixa();
  }

  definirUnidade(valor: string): void {
    this.unidade.set(valor);
    this.soltarConfirmacaoNoModoBaixa();
  }

  alternarSoAtrasados(): void {
    this.soAtrasados.set(!this.soAtrasados());
    this.soltarConfirmacaoNoModoBaixa();
  }

  /** Modo baixa: a lista mudou (busca/filtro), a confirmação aberta não vale mais (a pessoa ou o lote podem ter mudado). */
  private soltarConfirmacaoNoModoBaixa(): void {
    if (!this.baixa() || this.processando() !== null) return;
    this.confirmandoBaixa.set(null);
    this.confirmandoLote.set(false);
  }

  /** X e clique fora: com uma baixa em curso a gaveta fica aberta até a resposta (o aviso precisa aparecer). */
  pedirFechar(): void {
    if (this.processando() !== null) return;
    this.fechar.emit();
  }

  aoEscDocumento(ev: Event): void {
    if (this.processando() !== null) ev.preventDefault();
  }

  /** Cancelar da confirmação (linha ou lote); no modo baixa o foco volta para a busca. */
  cancelarConfirmacao(): void {
    this.confirmandoBaixa.set(null);
    this.confirmandoLote.set(false);
    if (this.baixa()) this.focarBusca();
  }

  /** Modo baixa: Esc com uma confirmação aberta cancela só ela; o dashboard ignora o Esc já tratado. */
  aoEsc(ev: Event): void {
    if (!this.baixa() || (this.confirmandoBaixa() === null && !this.confirmandoLote())) return;
    ev.preventDefault();
    this.cancelarConfirmacao();
  }

  private focarBusca(): void {
    this.focar(() => this.campoBusca()?.nativeElement ?? null);
  }

  private focarSeletor(seletor: string): void {
    this.focar(() => this.host.nativeElement.querySelector<HTMLElement>(seletor));
  }

  private focar(alvo: () => HTMLElement | null): void {
    afterNextRender(() => alvo()?.focus(), { injector: this.injector });
  }

  carregar(): void {
    const pedido = ++this.pedidoCarga;
    this.carregando.set(true);
    this.visitantes.listarPessoas().subscribe({
      next: (lista) => {
        if (pedido !== this.pedidoCarga) return; // resposta de um GET mais velho: o último é que vale
        // Quem saiu depois que este GET partiu pode ainda vir "no local" na resposta: fica fora.
        const saiu = (p: Pessoa) => p.id != null && (this.saidaNoPedido.get(p.id) ?? 0) >= pedido;
        this.pessoas.set((Array.isArray(lista) ? lista : []).filter((p) => p.noLocal && !saiu(p)));
        this.erro.set(null);
        this.carregando.set(false);
      },
      error: (e) => {
        if (pedido !== this.pedidoCarga) return;
        this.erro.set(this.network?.getFriendlyErrorMessage(e, 'Falha ao carregar quem está no local') ?? 'Falha ao carregar quem está no local');
        this.carregando.set(false);
      },
    });
  }

  iniciais(nome: string): string {
    const partes = (nome ?? '').trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return '';
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
  }

  duracao(ms: number): string {
    return duracaoCurta(ms);
  }

  /** "14:05" hoje; "30/11 14:05" em outro dia (Brasília). */
  horaOuData(iso: string): string {
    if (diaSaoPaulo(iso) === diaSaoPaulo(this.agora())) return horaSaoPaulo(iso);
    return dataHoraSaoPaulo(iso, true).replace(/\/\d{2} /, ' ');
  }

  verFicha(l: LinhaNaPortaria): void {
    this.soltarConfirmacaoNoModoBaixa();
    this.abrirFicha.emit(pessoaParaFicha(l));
  }

  podeLigar(l: LinhaNaPortaria): boolean {
    return this.interfone.ativo() && l.idApartamento != null;
  }

  ligar(l: LinhaNaPortaria): void {
    if (!this.podeLigar(l) || l.idApartamento == null) return;
    this.soltarConfirmacaoNoModoBaixa();
    void this.interfone.ligar(l.idApartamento, l.unidade || 'Unidade');
  }

  pedirBaixa(l: LinhaNaPortaria): void {
    if (l.pessoa.id == null) return;
    this.confirmandoLote.set(false);
    this.confirmandoBaixa.set(l.pessoa.id);
    this.confirmacaoAbertaEm = Date.now();
    // O botão clicado some (vira a confirmação): no modo baixa o foco vai para o Confirmar.
    if (this.baixa()) this.focarSeletor('[data-confirmar-baixa]');
  }

  private confirmacaoRecente(): boolean {
    return Date.now() - this.confirmacaoAbertaEm < TRAVA_CONFIRMAR_MS;
  }

  /** Clique no Confirmar da linha: o segundo clique de um clique duplo em "Dar baixa" não conta. */
  aoConfirmar(l: LinhaNaPortaria): void {
    if (this.confirmacaoRecente()) return;
    this.confirmarBaixa(l);
  }

  aoConfirmarLote(): void {
    if (this.confirmacaoRecente()) return;
    void this.confirmarBaixaLote();
  }

  /** Enter no Confirmar: o clique do navegador é suprimido; Enter segurado (repeat) não confirma. */
  aoEnterConfirmar(ev: Event, l?: LinhaNaPortaria): void {
    ev.preventDefault();
    if ((ev as KeyboardEvent).repeat) return;
    if (l) this.aoConfirmar(l);
    else this.aoConfirmarLote();
  }

  /** A mesma ação do botão "Baixa" de hoje: registra a saída da visita (check-out). */
  confirmarBaixa(l: LinhaNaPortaria): void {
    const id = l.pessoa.id;
    if (id == null || this.processando() !== null) return;
    this.processando.set(id);
    this.visitantes.checkOut(id).subscribe({
      next: () => {
        this.processando.set(null);
        this.confirmandoBaixa.set(null);
        this.saidaNoPedido.set(id, this.pedidoCarga);
        this.pessoas.update((lista) => lista.filter((p) => p.id !== id));
        this.avisar('ok', `Saída de ${l.pessoa.nome} registrada.`);
        this.alterou.emit();
        if (this.baixa()) {
          // Próxima saída: busca limpa e com o foco.
          this.buscaServidor.cancelar();
          this.busca.set('');
          this.focarBusca();
        }
      },
      error: (e) => {
        this.processando.set(null);
        this.avisar('erro', this.network?.getFriendlyErrorMessage(e, 'Falha ao registrar a saída') ?? 'Falha ao registrar a saída');
        // O Confirmar ficou desabilitado durante o envio e perdeu o foco: devolve para tentar de novo.
        if (this.baixa()) this.focarSeletor('[data-confirmar-baixa]');
      },
    });
  }

  pedirBaixaLote(): void {
    if (!this.alvoLote().length) return;
    this.confirmandoBaixa.set(null);
    this.confirmandoLote.set(true);
    this.confirmacaoAbertaEm = Date.now();
    if (this.baixa()) this.focarSeletor('[data-confirmar-lote]');
  }

  /** Baixa dos atrasados do lote, um de cada vez (a API registra cada saída como no botão individual). */
  async confirmarBaixaLote(): Promise<void> {
    const alvo = this.alvoLote();
    if (!alvo.length || this.processando() !== null) return;
    this.processando.set('lote');
    const ok: number[] = [];
    let falhas = 0;
    for (const l of alvo) {
      try {
        await firstValueFrom(this.visitantes.checkOut(l.pessoa.id as number));
        ok.push(l.pessoa.id as number);
        this.saidaNoPedido.set(l.pessoa.id as number, this.pedidoCarga);
      } catch {
        falhas++;
      }
    }
    this.processando.set(null);
    this.confirmandoLote.set(false);
    if (this.baixa()) this.focarBusca();
    if (ok.length) {
      this.pessoas.update((lista) => lista.filter((p) => p.id == null || !ok.includes(p.id)));
      this.alterou.emit();
    }
    if (falhas) {
      this.avisar('erro', `${ok.length} ${ok.length === 1 ? 'saída registrada' : 'saídas registradas'}; ${falhas} ${falhas === 1 ? 'falhou' : 'falharam'}. Tente de novo.`);
    } else {
      this.avisar('ok', `${ok.length} ${ok.length === 1 ? 'saída registrada' : 'saídas registradas'}.`);
    }
  }

  private avisar(tipo: 'ok' | 'erro', texto: string): void {
    this.mensagem.set({ tipo, texto });
    if (this.timerMensagem) clearTimeout(this.timerMensagem);
    this.timerMensagem = setTimeout(() => this.mensagem.set(null), 6_000);
  }
}
