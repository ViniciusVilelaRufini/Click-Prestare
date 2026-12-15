import { FacialCaptureComponent } from '../shared/facial-capture.component';
import { MaskDocPipe, documentoParaEnvio } from '../shared/mask-doc.pipe';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';
import { compressImage } from '../shared/image-compress.util';
import { normalizarBusca } from '../shared/busca-unidade';
import { erroDocumento } from '../shared/documento.util';
import { formatarSaoPauloLocal, diaSaoPaulo, horaSaoPaulo, somarDiasSaoPaulo, dataHoraSaoPaulo } from '../core/sao-paulo-time';
import { UnidadeLabelPipe } from '../shared/unidade-label.pipe';
import { Component, ElementRef, OnInit, OnDestroy, effect, inject, signal, computed, untracked, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { DashboardApi, DashboardSummary, DispositivosDashboard } from './dashboard.service';
import { AuthService } from '../auth/auth.service';
import { VisitantesService, Pessoa } from '../visitantes/visitantes.service';
import { ApartamentosApi, Apartamento } from '../apartamentos/apartamentos.service';
import { ServerClockService } from '../core/server-clock.service';
import { statusVisitante } from '../core/status-visitante.util';
import { NetworkStatusService } from '../core/network-status.service';
import { direcaoLabel as direcaoLabelUtil } from '../shared/direcao-label.util';
import { rotuloTipoPessoa } from '../shared/rotulos-pessoa.util';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { BuscaDocumentoNoServidor } from '../shared/busca-documento-servidor';
import { GuaritaPortariaComponent } from '../guarita/guarita-portaria.component';
import { MovimentoExpandidoComponent } from './movimento-expandido.component';
import { NaPortariaExpandidaComponent } from './na-portaria-expandida.component';
import { DispositivosExpandidoComponent } from './dispositivos-expandido.component';
import { seloDoResumo, tomDoResumo } from './dispositivos.util';
import { HttpErrorResponse } from '@angular/common/http';
import { InterfoneStore, PreCadastroChamada } from '../interfone/interfone.store';
import { FacialParaLigar, InterfoneApi } from '../interfone/interfone.api';
import { soDigitos } from '../shared/documento.util';
import { rotuloUnidade } from '../shared/bloco-label.util';
import { CadastroChamadaComponent } from '../interfone/cadastro-chamada.component';

@Component({
  selector: 'app-dashboard-page',
  standalone: true,
  imports: [CommonModule, RouterLink, FormsModule, MaskDocPipe, SlideIndicatorDirective, GuaritaPortariaComponent, UnidadeLabelPipe, MovimentoExpandidoComponent, NaPortariaExpandidaComponent, DispositivosExpandidoComponent, FacialCaptureComponent, CadastroChamadaComponent],
  templateUrl: './dashboard-page.component.html',
  host: {
    '(window:keydown.escape)': 'onEscapePressed($event)'
  }
})
export class DashboardPageComponent implements OnInit, OnDestroy {
  private api = inject(DashboardApi);
  private router = inject(Router);
  readonly auth = inject(AuthService);
  private visitantesService = inject(VisitantesService);
  private aptosService = inject(ApartamentosApi);
  private relogio = inject(ServerClockService);
  readonly network = inject(NetworkStatusService);
  private confirm = inject(ConfirmService);
  private toast = inject(ToastService);
  readonly interfone = inject(InterfoneStore);
  private interfoneApi = inject(InterfoneApi);

  readonly data = signal<DashboardSummary | null>(null);
  /** Bloco do Módulo Guarita (só desenha algo se o condomínio tiver um). */
  private readonly guaritaPortaria = viewChild(GuaritaPortariaComponent);
  readonly loading = signal(true);
  readonly agora = signal(new Date());
  readonly eventoSelecionado = signal<any | null>(null);
  readonly filtroEvento = signal<string>('Todos');
  readonly eventosMaximizados = signal(false);
  readonly buscaTexto = signal('');
  readonly filtroDirecao = signal<'todos' | 'entrada' | 'saida'>('todos');
  readonly modoCompacto = signal(false);
  readonly fotoAmpliadaUrl = signal<string | null>(null);
  readonly fotoAmpliadaTitulo = signal<string>('');

  // Estados do Modal de Liberação Rápida
  readonly showLiberarModal = signal(false);
  readonly buscaPessoa = signal('');
  readonly pessoasEncontradas = signal<Pessoa[]>([]);
  readonly pessoaSelecionada = signal<Pessoa | null>(null);
  readonly apartamentos = signal<Apartamento[]>([]);
  readonly carregandoApartamentos = signal(false);
  readonly idApartamentoSelecionado = signal<number | null>(null);
  readonly liberarInicio = signal<string>('');
  readonly liberarTermino = signal<string>('');
  /** Início sugerido ao abrir o modal (agora); enquanto igual, a tela mostra "Começa agora". */
  readonly liberarInicioPadrao = signal<string>('');
  readonly liberarComecaAgora = computed(() => !!this.liberarInicio() && this.liberarInicio() === this.liberarInicioPadrao());
  /** A pessoa tem mais de uma unidade possível: o operador precisa confirmar qual. */
  readonly aptoAmbiguo = signal(false);
  private visitaCriadaParaRetry: { chave: string; id: number } | null = null;
  readonly carregandoPessoas = signal(false);

  // Cadastro de visitante/prestador NOVO direto da gaveta "Liberar acesso".
  readonly abaLiberar = signal<'cadastrado' | 'novo'>('cadastrado');
  readonly novoNome = signal('');
  readonly novoDoc = signal('');
  readonly novoPrestador = signal(false);
  readonly novoFoto = signal<string | null>(null);
  readonly novoConsentimento = signal(false);
  readonly novoConsentimentoTocado = signal(false);
  readonly novoIdApto = signal<number | null>(null);
  readonly novoInicio = signal('');
  readonly novoTermino = signal('');
  readonly salvandoNovo = signal(false);
  readonly cameraNovoAberta = signal(false);
  readonly modoNovo = signal<'liberar' | 'pedir'>('liberar');
  /** Nome (normalizado) que o operador disse ser outra pessoa: não pergunta duplicado de novo. */
  private duplicadoIgnoradoNovo: string | null = null;
  private fecharNovoTimer: ReturnType<typeof setTimeout> | null = null;

  /** "Ligar para o facial" na aba Novo (adendo 11/12): faciais que o console pode chamar. */
  readonly faciaisLigar = signal<FacialParaLigar[]>([]);
  readonly carregandoFaciais = signal(false);
  readonly erroFaciais = signal<string | null>(null);
  /** Número do último pedido da lista de faciais: resposta mais velha é ignorada. */
  private pedidoFaciais = 0;
  /**
   * Sessão da gaveta Liberar (muda ao abrir e ao fechar): resposta que chega depois de fechar/reabrir é de outra
   * sessão e é ignorada (não mostra sucesso nem fecha a gaveta nova).
   */
  private sessaoLiberar = 0;

  /**
   * Task 7b (dono, 11/12): a ligação com o facial fica DENTRO da gaveta ("modo ligação"): vídeo do portão, Abrir
   * portão / Mudo / Encerrar e o cadastro da chamada. Fechar a gaveta devolve a ligação ao painel global (não encerra).
   */
  readonly facialEmLigacao = signal('');
  private readonly cadastroLigacao = viewChild(CadastroChamadaComponent);
  private readonly videoLigacao = viewChild<ElementRef<HTMLVideoElement>>('videoLigacao');
  private fecharLigacaoTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // O <video> da gaveta mostra o mesmo stream do <video> do painel global (o áudio continua lá).
    effect(() => {
      const el = this.videoLigacao()?.nativeElement ?? null;
      untracked(() => this.interfone.espelharVideo(el));
    });
    // Cadastro concluído na ligação: a gaveta fecha sozinha.
    effect(() => {
      this.modoLigacao();
      this.interfone.cadastro();
      untracked(() => this.verificarCadastroConcluidoNaLigacao());
    });
  }

  /** "YYYY-MM-DDTHH:mm" em hora local (formato do input datetime-local). */
  private localDateTime(horas = 0): string {
    // Hora do SERVIDOR: com o relógio do computador da portaria adiantado, a
    // janela começava no futuro e o PIN/rosto não abriam até o servidor alcançar.
    // Em horário de Brasília (a API lê o texto sem fuso como Brasília), não no fuso do navegador.
    return formatarSaoPauloLocal(this.relogio.agora().getTime() + horas * 3600_000);
  }
  readonly liberandoVisitante = signal(false);
  readonly erroLiberar = signal<string | null>(null);
  readonly sucessoLiberar = signal<string | null>(null);

  // Estados do Modal de Validação de PIN
  readonly showValidationModal = signal(false);
  readonly pinCode = signal('');
  readonly validationResult = signal<any | null>(null);
  readonly validationError = signal<string | null>(null);
  readonly validating = signal(false);
  readonly checkingIn = signal(false);

  // Estados do Modal de Dar Baixa Rápida
  readonly showBaixaModal = signal(false);
  readonly buscaPessoaBaixa = signal('');
  readonly pessoasNoLocal = signal<Pessoa[]>([]);
  readonly carregandoBaixa = signal(false);
  readonly registrandoSaida = signal(false);
  readonly erroBaixa = signal<string | null>(null);
  readonly sucessoBaixa = signal<string | null>(null);

  /** O documento vem mascarado: com 3+ dígitos a busca da baixa também vai ao servidor. */
  private readonly buscaBaixaServidor = new BuscaDocumentoNoServidor<Pessoa>(
    () => this.buscaPessoaBaixa(),
    (t) => this.visitantesService.listarPessoas(t),
  );

  onBuscaBaixa(termo: string) {
    this.buscaPessoaBaixa.set(termo);
    this.buscaBaixaServidor.agendar(termo);
  }

  readonly filtradasBaixa = computed(() => {
    const busca = this.buscaPessoaBaixa().toLowerCase().trim();
    const lista = this.pessoasNoLocal();
    if (!busca) return lista;
    const doServidor = new Set(this.buscaBaixaServidor.doTermoAtual().map((p) => p.id));
    return lista.filter(p =>
      doServidor.has(p.id) ||
      p.nome.toLowerCase().includes(busca) ||
      (p.doc_identificacao && p.doc_identificacao.toLowerCase().includes(busca))
    );
  });

  /** Estado vazio da baixa: distingue "ninguém dentro" de "a busca não achou". */
  readonly mensagemVaziaBaixa = computed(() => {
    const busca = this.buscaPessoaBaixa().trim();
    return this.pessoasNoLocal().length === 0 || !busca
      ? 'Ninguém está no condomínio agora.'
      : `Nenhum resultado para "${busca}".`;
  });

  readonly copiaSucessoTexto = signal<string | null>(null);
  private copiaSucessoTimeout?: any;

  copiarTexto(texto: string, label: string) {
    if (!texto) return;
    navigator.clipboard.writeText(texto).then(() => {
      this.copiaSucessoTexto.set(`${label} copiado!`);
      if (this.copiaSucessoTimeout) clearTimeout(this.copiaSucessoTimeout);
      this.copiaSucessoTimeout = setTimeout(() => {
        this.copiaSucessoTexto.set(null);
      }, 2000);
    });
  }

  abrirValidador() {
    this.showValidationModal.set(true);
    this.pinCode.set('');
    this.validationResult.set(null);
    this.validationError.set(null);
    this.validating.set(false);
    this.checkingIn.set(false);
  }

  fecharValidador() {
    this.showValidationModal.set(false);
    this.pinCode.set('');
    this.validationResult.set(null);
    this.validationError.set(null);
  }

  /** Dígitos do PIN digitado (a máscara "000-000" põe hífen). Mesma regra do modal de Visitantes. */
  pinDigitos(): string {
    return this.pinCode().replace(/\D/g, '');
  }

  /** O PIN tem exatamente 6 dígitos: com menos, "12" ia à API e voltava 404. */
  pinCompleto(): boolean {
    return this.pinDigitos().length === 6;
  }

  validarPIN() {
    const code = this.pinDigitos();
    if (!code) return;
    if (!this.pinCompleto()) {
      this.validationError.set('Digite os 6 dígitos do PIN');
      return;
    }

    this.validating.set(true);
    this.validationError.set(null);
    this.validationResult.set(null);

    this.visitantesService.validarCodigo(code).subscribe({
      next: (res) => {
        this.validationResult.set(res);
        this.validating.set(false);
      },
      error: (err) => {
        this.validationError.set(err?.error?.message || 'Código inválido ou visita não agendada.');
        this.validating.set(false);
      }
    });
  }

  confirmarEntradaPIN() {
    const res = this.validationResult();
    if (!res || !res.id) return;
    
    this.checkingIn.set(true);
    const isSaida = !!res.data_entrada;
    const obs = isSaida 
      ? this.visitantesService.checkOut(res.id) 
      : this.visitantesService.checkIn(res.id);

    obs.subscribe({
      next: () => {
        this.checkingIn.set(false);
        this.fecharValidador();
        this.load(true);
      },
      error: (err) => {
        this.validationError.set(err?.error?.message || `Erro ao registrar ${isSaida ? 'saída' : 'entrada'}.`);
        this.checkingIn.set(false);
      }
    });
  }

  iniciais(nome: string): string {
    if (!nome) return '';
    const partes = nome.trim().split(/\s+/);
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0].substring(0, 1) + partes[partes.length - 1].substring(0, 1)).toUpperCase();
  }

  carregarApartamentos() {
    this.carregandoApartamentos.set(true);
    this.erroLiberar.set(null);
    this.aptosService.list().subscribe({
      next: (data) => {
        this.apartamentos.set(data);
        this.carregandoApartamentos.set(false);
      },
      error: (e) => {
        this.carregandoApartamentos.set(false);
        this.erroLiberar.set(this.network.getFriendlyErrorMessage(e, 'Falha ao carregar apartamentos'));
      },
    });
  }

  abrirModalLiberar() {
    this.sessaoLiberar++;
    this.showLiberarModal.set(true);
    this.buscaPessoa.set('');
    this.pessoasEncontradas.set([]);
    this.pessoaSelecionada.set(null);
    this.idApartamentoSelecionado.set(null);
    this.liberarInicioPadrao.set(this.localDateTime(0));
    this.liberarInicio.set(this.liberarInicioPadrao()); // agora
    this.aptoAmbiguo.set(false);
    this.visitaCriadaParaRetry = null;
    this.liberarTermino.set(this.localDateTime(4)); // +4h
    this.erroLiberar.set(null);
    this.sucessoLiberar.set(null);
    this.zerarNovo();

    // Carrega a lista de apartamentos se estiver vazia
    if (this.apartamentos().length === 0) {
      this.carregarApartamentos();
    }
  }

  fecharModalLiberar() {
    // Task 7b: com a ligação dentro da gaveta, fechar devolve a ligação ao painel global (nunca encerra).
    if (this.interfone.chamadaNoPainelLiberar()) this.devolverLigacao();
    if (this.fecharLigacaoTimer) clearTimeout(this.fecharLigacaoTimer);
    this.fecharLigacaoTimer = null;
    this.sessaoLiberar++;
    this.showLiberarModal.set(false);
    this.buscaPessoa.set('');
    this.pessoasEncontradas.set([]);
    this.pessoaSelecionada.set(null);
    this.idApartamentoSelecionado.set(null);
    this.erroLiberar.set(null);
    this.sucessoLiberar.set(null);
    this.zerarNovo();
  }

  private zerarNovo() {
    if (this.fecharNovoTimer) clearTimeout(this.fecharNovoTimer);
    this.fecharNovoTimer = null;
    this.abaLiberar.set('cadastrado');
    this.novoNome.set('');
    this.novoDoc.set('');
    this.novoPrestador.set(false);
    this.novoFoto.set(null);
    this.novoConsentimento.set(false);
    this.novoConsentimentoTocado.set(false);
    this.novoIdApto.set(null);
    this.novoInicio.set('');
    this.novoTermino.set('');
    this.salvandoNovo.set(false);
    this.cameraNovoAberta.set(false);
    this.duplicadoIgnoradoNovo = null;
  }

  /**
   * Fix wave B2: trocar de aba não apaga o Novo (só abrir/fechar a gaveta zera) nem destrava um salvamento no ar. A
   * busca pré-preenche só com nome e documento vazios; a janela, só na primeira entrada (o "até" vazio é de propósito).
   */
  irParaNovo() {
    if (this.abaLiberar() === 'novo') return;
    const busca = this.buscaPessoa().trim();
    this.abaLiberar.set('novo');
    this.erroLiberar.set(null);
    this.sucessoLiberar.set(null);
    if (!this.novoInicio()) {
      this.novoInicio.set(this.localDateTime(0));
      this.novoTermino.set(this.localDateTime(4));
    }
    if (!this.novoNome().trim() && !this.novoDoc().trim()) {
      const pareceDoc = /^[\d.\-/ ]+$/.test(busca) && busca.replace(/\D/g, '').length >= 5;
      if (pareceDoc) this.novoDoc.set(busca);
      else this.novoNome.set(busca);
    }
    this.carregarFaciaisLigar();
  }

  /**
   * Faciais para "Ligar para o facial" (mesma fonte da tela Interfone). Só com o interfone ativo neste console; 403/404
   * é o módulo desligado (o bloco some, sem mensagem).
   */
  carregarFaciaisLigar(): void {
    const pedido = ++this.pedidoFaciais;
    this.erroFaciais.set(null);
    if (!this.interfone.ativo()) {
      this.carregandoFaciais.set(false);
      this.faciaisLigar.set([]);
      return;
    }
    this.carregandoFaciais.set(true);
    this.interfoneApi.faciaisParaLigar().subscribe({
      next: (lista) => {
        if (pedido !== this.pedidoFaciais) return;
        this.carregandoFaciais.set(false);
        this.faciaisLigar.set(Array.isArray(lista) ? lista : []);
      },
      error: (e: HttpErrorResponse) => {
        if (pedido !== this.pedidoFaciais) return;
        this.carregandoFaciais.set(false);
        this.faciaisLigar.set([]);
        if (e?.status !== 403 && e?.status !== 404) this.erroFaciais.set('Não foi possível carregar os faciais.');
      },
    });
  }

  /** Mesma regra da tela Interfone: com chamada, discagem ou atendimento em andamento, não liga. */
  interfoneOcupado(): boolean {
    return !!this.interfone.emChamada() || this.interfone.discando() || this.interfone.atendendo() !== null;
  }

  /**
   * Liga para o facial: a gaveta fecha, o painel da chamada assume e, quando conecta, o cadastro da chamada abre já
   * com o que foi digitado aqui (como digitado pelo porteiro: a IA só sugere o que ficou vazio).
   */
  ligarFacialDoPainel(f: FacialParaLigar): void {
    if (!f.registrado || this.interfoneOcupado()) return;
    const doc = this.novoDoc();
    const digitos = soDigitos(doc);
    const idApto = this.novoIdApto();
    const apto = idApto === null ? undefined : this.apartamentos().find((a) => a.id === idApto);
    const pre: PreCadastroChamada = {
      nome: this.novoNome().trim(),
      // O cadastro da chamada só tem CPF: documento com outro tamanho (RG) não vai.
      cpf: digitos.length === 11 && !doc.includes('*') ? digitos : null,
      id_apartamento: idApto,
      tipo: this.novoPrestador() ? 'servico' : 'visita',
      rotulo_apartamento: apto ? rotuloUnidade(apto.bloco, apto.apto) : null,
    };
    // Task 7b: a gaveta fica aberta e entra no modo ligação; o formulário dela continua para quando a ligação acabar.
    this.facialEmLigacao.set(f.nome);
    void this.interfone.ligarFacialComCadastro(f.id, f.nome, pre);
  }

  /** A gaveta está hospedando a ligação com o facial (Task 7b). */
  modoLigacao(): boolean {
    return this.showLiberarModal() && this.interfone.chamadaNoPainelLiberar();
  }

  /** Cabeçalho do modo ligação: ligando, chamando, em conversa (com o tempo) ou encerrada. */
  estadoLigacao(): string {
    this.agora(); // o relógio da tela (1 s) atualiza o tempo
    const i = this.interfone;
    if (i.discando()) return 'Ligando…';
    // Fix wave A1: só a ligação hospedada (e o cadastro dela) conta; o cadastro de outra chamada não.
    if (!i.chamadaHospedada()) return i.cadastroHospedado() ? 'Ligação encerrada' : '';
    if (i.estado() !== 'em_chamada') return 'Chamando o facial…';
    const inicio = i.inicioConversa();
    const d = inicio ? Math.max(0, Math.floor((Date.now() - inicio) / 1000)) : 0;
    return `Em conversa · ${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
  }

  /** Devolve a ligação ao painel global com o que já foi digitado no cadastro da gaveta. */
  private devolverLigacao(): void {
    this.interfone.devolverAoPainelGlobal(this.cadastroLigacao()?.rascunho() ?? null);
  }

  /**
   * Cadastro concluído na ligação: o resultado aparece e a gaveta fecha sozinha 2 s depois — também se o porteiro
   * clicou "Fechar" no resultado antes (Fix wave A2: a gaveta não fica no Novo com o visitante que acabou de cadastrar).
   */
  verificarCadastroConcluidoNaLigacao(): void {
    if (this.fecharLigacaoTimer || !this.modoLigacao() || !this.interfone.cadastroHospedado()?.concluido) return;
    this.fecharLigacaoTimer = setTimeout(() => {
      this.fecharLigacaoTimer = null;
      if (this.showLiberarModal()) this.fecharModalLiberar();
    }, 2000);
  }

  irParaCadastrado() {
    this.abaLiberar.set('cadastrado');
    this.erroLiberar.set(null);
  }

  aoCapturarFotoNovo(foto: string) {
    this.cameraNovoAberta.set(false);
    this.novoFoto.set(foto);
  }

  async aoEscolherArquivoNovo(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    try {
      await this.lerArquivoNovo(file);
    } finally {
      // Permite escolher o mesmo arquivo de novo depois de "Remover".
      input.value = '';
    }
  }

  private async lerArquivoNovo(file: File): Promise<void> {
    try {
      this.novoFoto.set(await compressImage(file));
    } catch {
      await new Promise<void>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          this.novoFoto.set(String(reader.result));
          resolve();
        };
        reader.onerror = () => resolve();
        reader.readAsDataURL(file);
      });
    }
  }

  async cadastrarNovo(modo: 'liberar' | 'pedir'): Promise<void> {
    if (this.salvandoNovo()) return;
    const nome = this.novoNome().trim();
    const idApto = this.novoIdApto();
    const inicio = this.novoInicio();
    const termino = this.novoTermino();
    this.erroLiberar.set(null);
    if (!nome) return this.erroLiberar.set('Informe o nome completo.');
    if (!idApto) return this.erroLiberar.set('Selecione o apartamento de destino.');
    const erroDoc = erroDocumento(this.novoDoc());
    if (erroDoc) return this.erroLiberar.set(erroDoc);
    if (inicio && termino && termino <= inicio) {
      return this.erroLiberar.set('"Liberado até" precisa ser depois de "Liberado a partir de".');
    }

    this.salvandoNovo.set(true);
    try {
      // Pessoa nova com o nome de alguém já cadastrado: oferece o cadastro existente.
      const chave = normalizarBusca(nome);
      if (this.duplicadoIgnoradoNovo !== chave) {
        let achadas: Pessoa[] = [];
        try {
          achadas = (await firstValueFrom(this.visitantesService.listarPessoas(nome))) ?? [];
        } catch {
          achadas = []; // a checagem de duplicado não bloqueia o cadastro
        }
        if (!this.showLiberarModal()) return; // gaveta fechada durante a busca
        const existente = achadas.find((p) => normalizarBusca(p.nome) === chave);
        if (existente) {
          const usar = await this.confirm.ask({
            title: 'Possível duplicado',
            message: `Já existe ${existente.nome} cadastrado. Usar o cadastro existente?`,
            confirmLabel: 'Usar o cadastro existente',
            cancelLabel: 'Não, é outra pessoa',
            variant: 'primary',
          });
          if (!this.showLiberarModal()) return; // gaveta fechada durante a pergunta
          if (usar) {
            this.abaLiberar.set('cadastrado');
            this.selecionarPessoa(existente);
            // O apartamento veio do formulário: não há o que escolher (Fix wave C3).
            this.idApartamentoSelecionado.set(idApto);
            this.aptoAmbiguo.set(false);
            this.liberarInicio.set(inicio);
            this.liberarTermino.set(termino);
            this.salvandoNovo.set(false);
            return;
          }
          this.duplicadoIgnoradoNovo = chave;
        }
      }

      if (modo === 'liberar' && !termino) {
        const ok = await this.confirm.ask({
          title: 'Acesso sem prazo',
          message: 'O campo "Liberado até" está em branco: o acesso ficará permanente (sem prazo) até alguém revogar. Deseja continuar?',
          confirmLabel: 'Liberar sem prazo',
        });
        if (!this.showLiberarModal()) return;
        if (!ok) {
          this.salvandoNovo.set(false);
          return;
        }
      }
    } catch {
      this.salvandoNovo.set(false);
      return;
    }

    const prestador = this.novoPrestador();
    const foto = this.novoFoto();
    const sessao = this.sessaoLiberar;
    this.visitantesService
      .create({
        nome,
        doc_identificacao: documentoParaEnvio(this.novoDoc()),
        id_apartamento: idApto,
        is_visitante: prestador ? 0 : 1,
        is_prestador: prestador ? 1 : 0,
        foto_pessoa: foto ?? undefined,
        data_hora_inicio: inicio,
        data_hora_termino: termino || undefined,
        ...(modo === 'pedir' && { pedir_autorizacao: true }),
        ...(foto && this.novoConsentimentoTocado() && { consentimento_biometria: this.novoConsentimento() }),
      })
      .subscribe({
        next: (r: any) => {
          if (sessao !== this.sessaoLiberar) return; // gaveta fechada/reaberta: outra sessão
          this.salvandoNovo.set(false);
          if (r?.aviso_bloqueio) this.toast.warning(r.aviso_bloqueio);
          if (r?.reaproveitado) {
            this.toast.warning('Já havia um agendamento sem entrada com este nome e unidade: ele foi religado com a nova janela (nenhum cadastro novo foi criado).');
          }
          this.sucessoLiberar.set(
            modo === 'pedir'
              ? `${nome} cadastrado. Pedido de autorização enviado ao morador.`
              : `${nome} cadastrado e liberado.`,
          );
          this.load(true);
          this.fecharNovoTimer = setTimeout(() => this.fecharModalLiberar(), 2000);
        },
        error: (e) => {
          if (sessao !== this.sessaoLiberar) return;
          this.salvandoNovo.set(false);
          this.erroLiberar.set(this.network.getFriendlyErrorMessage(e, 'Falha ao cadastrar o visitante'));
        },
      });
  }

  onPesquisarPessoa() {
    const termo = this.buscaPessoa().trim();
    if (termo.length < 2) {
      this.pessoasEncontradas.set([]);
      return;
    }
    this.carregandoPessoas.set(true);
    this.visitantesService.listarPessoas(termo).subscribe({
      next: (data) => {
        this.pessoasEncontradas.set(data);
        this.carregandoPessoas.set(false);
      },
      error: (e) => {
        this.erroLiberar.set(this.network.getFriendlyErrorMessage(e, 'Falha ao buscar visitantes'));
        this.carregandoPessoas.set(false);
      }
    });
  }

  selecionarPessoa(p: Pessoa) {
    this.pessoaSelecionada.set(p);
    this.erroLiberar.set(null);
    const ids = new Set<number>();
    if (p.id_apartamento) ids.add(p.id_apartamento);
    for (const a of p.apartamentosVisitados ?? []) ids.add(a.id);
    this.aptoAmbiguo.set(ids.size > 1);
    // Só pré-seleciona quando há uma única unidade possível; com várias, o operador escolhe.
    this.idApartamentoSelecionado.set(ids.size === 1 ? [...ids][0] : null);
    this.visitaCriadaParaRetry = null;
  }

  confirmarLiberacao() {
    const p = this.pessoaSelecionada();
    const idApto = this.idApartamentoSelecionado();

    if (!p) {
      this.erroLiberar.set('Selecione uma pessoa para liberar o acesso.');
      return;
    }

    if (!idApto) {
      this.erroLiberar.set('Selecione o apartamento de destino.');
      return;
    }

    this.liberandoVisitante.set(true);
    this.erroLiberar.set(null);
    // Fix wave C1: resposta que chega depois de fechar/reabrir a gaveta é de outra sessão.
    const sessao = this.sessaoLiberar;
    const outraSessao = () => sessao !== this.sessaoLiberar;

    // `id` da lista de pessoas é o da VISITA principal; a rota quer o da
    // pessoa. Mesmo critério de chavePessoa() na tela de Visitantes.
    const idPessoa = p.id_pessoa ?? (p.id as number);
    const liberarVisita = (idVisita: number) =>
      this.visitantesService.liberar(idVisita).subscribe({
        next: () => {
          this.liberandoVisitante.set(false);
          if (outraSessao()) return;
          this.sucessoLiberar.set(`Acesso de ${p.nome} liberado com sucesso!`);
          this.load(true);
          setTimeout(() => {
            if (!outraSessao()) this.fecharModalLiberar();
          }, 2000);
        },
        error: (e) => {
          this.liberandoVisitante.set(false);
          if (outraSessao()) return;
          this.erroLiberar.set(this.network.getFriendlyErrorMessage(e, 'A visita foi cadastrada, mas falhou ao liberar o acesso'));
        },
      });

    // Repetir o clique depois de uma falha em liberar() não cria outra visita.
    // A janela entra na chave: mudou início/término depois da falha, é outra visita (não libera a antiga com a janela velha).
    const chave = `${idPessoa}:${idApto}:${this.liberarInicio()}:${this.liberarTermino()}`;
    if (this.visitaCriadaParaRetry?.chave === chave) {
      liberarVisita(this.visitaCriadaParaRetry.id);
      return;
    }

    this.visitantesService.novaVisitaPessoa(idPessoa, {
      id_apartamento: idApto,
      data_hora_inicio: this.liberarInicio() || undefined,
      data_hora_termino: this.liberarTermino() || undefined,
    }).subscribe({
      next: (visitanteCriado) => {
        this.visitaCriadaParaRetry = { chave, id: visitanteCriado.id };
        liberarVisita(visitanteCriado.id);
      },
      error: (e) => {
        this.liberandoVisitante.set(false);
        if (outraSessao()) return;
        this.erroLiberar.set(this.network.getFriendlyErrorMessage(e, 'Falha ao criar visita'));
      },
    });
  }

  abrirAmpliarFoto(url: string, titulo: string) {
    this.fotoAmpliadaUrl.set(url);
    this.fotoAmpliadaTitulo.set(titulo);
  }

  fecharAmpliarFoto() {
    this.fotoAmpliadaUrl.set(null);
    this.fotoAmpliadaTitulo.set('');
  }

  /** Quantos eventos a lista mostra; "Carregar mais" soma 15 até acabar o que a API mandou. */
  readonly limiteEventos = signal(15);

  /** Minúsculas e sem acento: "lezbo" acha "Lézbo", como a busca de Visitantes. */
  private semAcento(t: string | undefined | null): string {
    return (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  /** Eventos que casam com aba, direção e busca, antes do corte do limite. */
  private readonly eventosDoFiltro = computed(() => {
    const summary = this.data();
    if (!summary) return [];

    let filtrados = summary.ultimosEventos;
    const filtro = this.filtroEvento();
    const busca = this.semAcento(this.buscaTexto()).trim();
    const direcao = this.filtroDirecao();

    // 1. Filtro por tipo de evento
    if (filtro !== 'Todos') {
      if (filtro === 'Visitante') {
        filtrados = filtrados.filter(e => 
          e.tipo === 'Visitante' || 
          e.tipo === 'Prestador' || 
          (e.tipo === 'Acesso Facial' && (e.detalhes?.tipoPessoa === 'visitante' || e.detalhes?.tipoPessoa === 'prestador'))
        );
      } else {
        filtrados = filtrados.filter(e => e.tipo === filtro);
      }
    }

    // 2. Filtro por direção (Entrada/Saída)
    if (direcao !== 'todos') {
      filtrados = filtrados.filter(e => e.direcao === direcao);
    }

    // 3. Filtro de pesquisa de texto
    if (busca) {
      filtrados = filtrados.filter(e => {
        const descricao = this.semAcento(e.descricao);
        const tipo = this.semAcento(e.tipo);
        const apto = this.semAcento(e.detalhes?.blocoApto);
        const nome = this.semAcento(e.detalhes?.nome);

        return descricao.includes(busca) || 
               tipo.includes(busca) || 
               apto.includes(busca) || 
               nome.includes(busca);
      });
    }

    return filtrados;
  });

  /** Total que casa com o filtro (o "de N" do rodapé). */
  readonly totalEventosFiltro = computed(() => this.eventosDoFiltro().length);

  readonly eventosFiltrados = computed(() => {
    const todos = this.eventosDoFiltro();
    // A API manda os 15 mais recentes no geral + os 15 de cada tipo (para as abas de tipo não
    // ficarem vazias). Todas as abas, "Todos" inclusive, usam o mesmo limite; com busca, vale o
    // que foi carregado, para não esconder o resultado.
    if (this.buscaTexto().trim()) return todos;
    return todos.slice(0, this.limiteEventos());
  });

  readonly temMaisEventos = computed(
    () => !this.buscaTexto().trim() && this.eventosDoFiltro().length > this.limiteEventos(),
  );

  carregarMaisEventos() {
    this.limiteEventos.update(n => n + 15);
  }

  escolherFiltroEvento(filtro: string) {
    this.filtroEvento.set(filtro);
    this.limiteEventos.set(15);
  }

  toggleMaximizacao() {
    this.eventosMaximizados.update(v => !v);
    if (!this.eventosMaximizados()) {
      this.buscaTexto.set('');
      this.filtroDirecao.set('todos');
      this.limiteEventos.set(15);
    }
  }

  limparFiltros() {
    this.buscaTexto.set('');
    this.filtroDirecao.set('todos');
    this.filtroEvento.set('Todos');
    this.limiteEventos.set(15);
  }

  onEscapePressed(ev?: Event) {
    // Esc já tratado (a confirmação por cima marca com preventDefault): não fecha o modal junto.
    if (ev?.defaultPrevented) return;
    // Câmera do cadastro novo aberta: o Esc fecha só ela, sem perder o formulário.
    if (this.cameraNovoAberta()) {
      this.cameraNovoAberta.set(false);
      return;
    }
    // A ficha aberta de dentro de um painel expandido fecha primeiro; o painel, no próximo Esc.
    if (this.eventoSelecionado() && (this.movimentoAberto() || this.portariaAberta())) {
      this.fecharDetalhes();
      return;
    }
    if (this.movimentoAberto()) {
      this.movimentoAberto.set(false);
      return;
    }
    if (this.portariaAberta()) {
      this.portariaAberta.set(false);
      return;
    }
    if (this.dispositivosAberto()) {
      this.dispositivosAberto.set(false);
      return;
    }
    if (this.eventosMaximizados()) {
      this.toggleMaximizacao();
    }
    if (this.showLiberarModal()) {
      this.fecharModalLiberar();
    }
    if (this.showValidationModal()) {
      this.fecharValidador();
    }
    if (this.showBaixaModal()) {
      this.fecharModalBaixa();
    }
  }

  abrirModalBaixa() {
    this.showBaixaModal.set(true);
    this.buscaPessoaBaixa.set('');
    this.pessoasNoLocal.set([]);
    this.erroBaixa.set(null);
    this.sucessoBaixa.set(null);
    this.carregandoBaixa.set(true);

    this.visitantesService.listarPessoas().subscribe({
      next: (data) => {
        const noLocalList = data.filter(p => p.noLocal);
        this.pessoasNoLocal.set(noLocalList);
        this.carregandoBaixa.set(false);
      },
      error: (e) => {
        this.erroBaixa.set(this.network.getFriendlyErrorMessage(e, 'Falha ao carregar pessoas no condomínio'));
        this.carregandoBaixa.set(false);
      }
    });
  }

  fecharModalBaixa() {
    this.buscaBaixaServidor.cancelar();
    this.showBaixaModal.set(false);
    this.buscaPessoaBaixa.set('');
    this.pessoasNoLocal.set([]);
    this.erroBaixa.set(null);
    this.sucessoBaixa.set(null);
  }

  confirmarBaixa(p: Pessoa) {
    if (p.id == null) return; // sem visita não há saída a registrar
    this.registrandoSaida.set(true);
    this.erroBaixa.set(null);
    this.sucessoBaixa.set(null);

    this.visitantesService.checkOut(p.id).subscribe({
      next: () => {
        this.registrandoSaida.set(false);
        this.sucessoBaixa.set(`Saída de ${p.nome} registrada com sucesso!`);
        this.load(true);
        
        // Remove da lista local para atualização instantânea
        this.pessoasNoLocal.update(lista => lista.filter(x => x.id !== p.id));
        
        setTimeout(() => {
          this.sucessoBaixa.set(null);
        }, 3000);
      },
      error: (e) => {
        this.registrandoSaida.set(false);
        this.erroBaixa.set(this.network.getFriendlyErrorMessage(e, 'Falha ao registrar saída'));
      }
    });
  }

  /** Gráfico "Movimento de hoje"; null enquanto a API não envia o dado. */
  readonly movimento = computed(() => {
    const horas = this.data()?.movimentoHoje;
    if (!horas?.length) return null;
    const LARGURA = 340;
    const ALTURA = 150;
    const UTIL = ALTURA - 34;
    const maximo = Math.max(...horas, 1);
    const largura = LARGURA / horas.length;
    const pico = horas.indexOf(Math.max(...horas));
    return {
      viewBox: `0 0 ${LARGURA} ${ALTURA}`,
      largura: LARGURA,
      base: ALTURA - 18,
      topo: ALTURA - 18 - UTIL,
      maximo,
      total: horas.reduce((s, v) => s + v, 0),
      pico: `${pico}h`,
      rotuloY: ALTURA - 4,
      barras: horas.map((v, h) => {
        const alt = (v / maximo) * UTIL;
        return {
          h,
          v,
          x: h * largura + 1.5,
          y: ALTURA - 18 - alt,
          largura: largura - 3,
          altura: Math.max(alt, 1),
          destaque: v > 0 && h === pico,
          rotulo: h % 6 === 0,
          meio: h * largura + largura / 2,
        };
      }),
    };
  });

  /** Mini-gráficos dos indicadores: últimos 7 dias, um ponto por dia. */
  readonly tendencias = computed(() => {
    const t = this.data()?.tendencia7d;
    if (!t) return null;
    return {
      visitantes: this.serie(t.visitantes),
      encomendas: this.serie(t.encomendas),
      ocorrencias: this.serie(t.ocorrencias),
    };
  });

  private serie(valores: number[]) {
    if (valores.length < 2) return null;
    const L = 120;
    const A = 36;
    const maximo = Math.max(...valores, 1);
    const pts = valores.map((v, i) => [(i * L) / (valores.length - 1), A - 3 - (v / maximo) * (A - 8)]);
    const linha = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const [ux, uy] = pts[pts.length - 1];
    return {
      linha,
      area: `${linha} L${L} ${A} L0 ${A}Z`,
      x: ux - 1,
      y: uy,
      total: valores.reduce((s, v) => s + v, 0),
    };
  }

  /**
   * Painel "Na portaria agora": só quem está dentro; quem apenas foi liberado aparece à parte, como "ainda não chegaram".
   * "Liberado" é o mesmo da tela de Visitantes (statusVisitante): o
   * `statusLabel` da API diz "Liberado" também com a janela encerrada ou a
   * autorização do morador vencida. Recalcula com o relógio do servidor, então
   * quem tem a janela vencendo sai do painel sem esperar a próxima carga.
   */
  readonly naPortaria = signal<Pessoa[]>([]);
  /** Quem está DENTRO (entrou e não saiu). */
  readonly naPortariaDentro = computed(() => this.naPortaria().filter((p) => p.noLocal).slice(0, 5));
  /** Liberados de fato (janela e autorização vigentes) que ainda não chegaram. */
  readonly naPortariaAChegar = computed(() => {
    const agoraMs = this.agora().getTime();
    return this.naPortaria()
      .filter((p) => !p.noLocal && statusVisitante(p, agoraMs) === 'liberado')
      .slice(0, 3);
  });
  readonly qtdNoLocal = computed(() => this.naPortaria().filter((p) => p.noLocal).length);

  private carregandoNaPortaria = false;

  private carregarNaPortaria() {
    if (this.carregandoNaPortaria) return;
    this.carregandoNaPortaria = true;
    this.visitantesService.listarPessoas().subscribe({
      next: (lista) => {
        this.carregandoNaPortaria = false;
        this.naPortaria.set(lista.filter((p) => p.noLocal || p.statusLabel === 'Liberado'));
      },
      error: () => { this.carregandoNaPortaria = false; },
    });
  }

  /** Painéis expandidos dos cartões "Movimento de hoje" e "Na portaria agora" (01/12). */
  readonly movimentoAberto = signal(false);
  readonly portariaAberta = signal(false);

  abrirMovimento() {
    this.portariaAberta.set(false);
    this.dispositivosAberto.set(false);
    this.movimentoAberto.set(true);
  }

  abrirPortaria() {
    this.movimentoAberto.set(false);
    this.dispositivosAberto.set(false);
    this.portariaAberta.set(true);
  }

  /**
   * Cartão "Dispositivos" (01/12, no lugar de "Funcionários cadastrados"): X/Y online e o painel com
   * faciais, antenas e interfone. null = ainda carregando.
   */
  readonly dispositivos = signal<DispositivosDashboard | null>(null);
  readonly erroDispositivos = signal(false);
  readonly dispositivosAberto = signal(false);
  readonly tomDispositivos = computed(() => {
    const d = this.dispositivos();
    return d ? tomDoResumo(d.resumo) : null;
  });
  readonly seloDispositivos = computed(() => {
    const d = this.dispositivos();
    return d ? seloDoResumo(d.resumo) : null;
  });

  abrirDispositivos() {
    this.movimentoAberto.set(false);
    this.portariaAberta.set(false);
    this.dispositivosAberto.set(true);
  }

  /** O painel aberto carregou: o cartão acompanha sem esperar a própria recarga. */
  aoCarregarDispositivos(d: DispositivosDashboard) {
    this.dispositivos.set(d);
    this.erroDispositivos.set(false);
  }

  private carregarDispositivos() {
    this.api.dispositivos().subscribe({
      next: (d) => this.aoCarregarDispositivos(d),
      // Mantém o último número conhecido; só sem nenhum o cartão mostra a falha.
      error: () => this.erroDispositivos.set(this.dispositivos() === null),
    });
  }

  /** Item clicado dentro de um painel expandido: abre a mesma ficha (gaveta) de "Últimos eventos". */
  abrirFichaDoExpandido(evento: any) {
    this.eventoSelecionado.set(evento);
  }

  /** Saída registrada pelo painel expandido: atualiza os números e o cartão. */
  aoAlterarPortaria() {
    this.load();
    this.carregarNaPortaria();
  }

  /** Ficha completa da visita (tela de Visitantes/Prestadores abre o detalhe com `?ficha=`). */
  rotaFichaCompleta(ev: any): { rota: string; ficha: number } | null {
    const id = ev?.detalhes?.idVisita;
    if (typeof id !== 'number') return null;
    const prestador = ev.detalhes.categoria === 'prestador' || ev.detalhes.tipoPessoa === 'prestador';
    return { rota: prestador ? '/prestadores' : '/visitantes', ficha: id };
  }

  fecharTudoParaNavegar() {
    this.fecharDetalhes();
    this.movimentoAberto.set(false);
    this.portariaAberta.set(false);
    this.dispositivosAberto.set(false);
  }

  abrirBaixaDe(p: Pessoa) {
    this.abrirModalBaixa();
    this.buscaPessoaBaixa.set(p.nome);
  }

  private clockInterval?: ReturnType<typeof setInterval>;
  private portariaInterval?: ReturnType<typeof setInterval>;
  private refreshInterval?: ReturnType<typeof setInterval>;
  private dispositivosInterval?: ReturnType<typeof setInterval>;

  ngOnInit() {
    this.load();
    // Hora do SERVIDOR, não a da máquina. O PC da portaria costuma rodar sem
    // sincronização de horário e mostrava aqui um horário que não batia com o
    // dos eventos gravados pela API. Ver ServerClockService.
    this.agora.set(this.relogio.agora());
    this.clockInterval = setInterval(
      () => this.agora.set(this.relogio.agora()),
      1000,
    );
    // Atualiza eventos do dashboard a cada 4s para refletir acessos faciais
    // e outros eventos em near-real-time
    this.refreshInterval = setInterval(() => this.load(), 4_000);
    // Lista pesada: não acompanha os 4s dos eventos.
    this.carregarNaPortaria();
    this.portariaInterval = setInterval(() => this.carregarNaPortaria(), 30_000);
    // O estado dos aparelhos vem do heartbeat do agente (janela de 45–60 s): 30 s basta.
    this.carregarDispositivos();
    this.dispositivosInterval = setInterval(() => this.carregarDispositivos(), 30_000);

    // Também recarrega quando a aba volta a ficar visível
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  ngOnDestroy() {
    // Task 7b: saiu do dashboard com a ligação na gaveta: ela volta ao painel global.
    if (this.interfone.chamadaNoPainelLiberar()) this.devolverLigacao();
    this.interfone.espelharVideo(null);
    if (this.fecharLigacaoTimer) clearTimeout(this.fecharLigacaoTimer);
    if (this.portariaInterval) clearInterval(this.portariaInterval);
    if (this.dispositivosInterval) clearInterval(this.dispositivosInterval);
    clearInterval(this.clockInterval);
    clearInterval(this.refreshInterval);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  private onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      this.load();
    }
  };

  /** GET do painel no ar: timer de 4 s, volta da aba e carga inicial não empilham pedidos se a API demora. */
  private carregandoPainel = false;

  /** Ação (check-in/out, liberar) com o GET do timer no ar: a resposta em voo é anterior à ação, então roda de novo ao fim. */
  private repetirPainel = false;

  private load(aposAcao = false) {
    // Alertas do Guarita vêm na mesma consulta periódica do painel (sem canal novo).
    this.guaritaPortaria()?.atualizarAlertas();
    if (this.carregandoPainel) {
      if (aposAcao) this.repetirPainel = true;
      return;
    }
    this.carregandoPainel = true;
    const fim = () => {
      this.carregandoPainel = false;
      this.loading.set(false);
      if (this.repetirPainel) {
        this.repetirPainel = false;
        this.load();
      }
    };
    this.api.get().subscribe({
      next: (d) => { this.data.set(d); fim(); },
      error: () => fim(),
    });
  }

  /** Classe do ponto de sinal (ps-dot-*) da tag do evento; '' = ponto neutro. */
  tipoColor(evento: any): string {
    const direcao = evento?.direcao;
    const tipo = typeof evento === 'string' ? evento : (evento?.tipo ?? '');

    if (direcao === 'entrada' || direcao === 'online') {
      return 'ps-dot-ok';
    } else if (direcao === 'saida') {
      return '';
    } else if (direcao === 'negado' || direcao === 'bloqueado' || direcao === 'offline') {
      return 'ps-dot-danger';
    }

    if (tipo === 'Visitante' || tipo === 'Prestador' || tipo === 'Encomenda' || tipo === 'Delivery') {
      return '';
    }
    return 'ps-dot-warn';
  }

  /** Linha de apoio da capa do detalhe, conforme o tipo do evento. */
  subtituloEvento(evento: any): string {
    switch (evento?.tipo) {
      case 'Prestador': return 'Prestador de serviço';
      case 'Visitante': return 'Visitante cadastrado';
      case 'Encomenda': return 'Encomenda / correspondência';
      case 'Delivery': return 'Delivery';
      case 'Ocorrência': return 'Registro de ocorrência';
      case 'Dispositivo': return 'Status do dispositivo';
      case 'Acesso Facial': return evento.detalhes?.reconhecimentoLabel || 'Reconhecido pelo terminal facial';
      default: return '';
    }
  }
  /** Cor da faixa do evento na lista: mesma regra dos pontos de sinal (tipoColor). */
  tomEvento(evento: any): string {
    if ((evento?.tipo === 'Encomenda' || evento?.tipo === 'Delivery') && !evento?.direcao) return 'var(--brand)';
    const classe = this.tipoColor(evento);
    if (classe === 'ps-dot-ok') return 'var(--signal-ok)';
    if (classe === 'ps-dot-danger') return 'var(--signal-danger)';
    if (classe === 'ps-dot-warn') return 'var(--signal-warn)';
    return 'var(--ink-subtle)';
  }
  /**
   * Selo (badge) do evento na lista/modal de detalhes. Lógica compartilhada
   * com a página de Relatórios em shared/direcao-label.util.ts — ver lá o
   * porquê de dispositivo (Offline/Online) não poder herdar Entrada/Saída.
   */
  rotuloPessoa(tipo: string | null | undefined): string {
    return rotuloTipoPessoa(tipo);
  }

  direcaoLabel(direcao: string | undefined, tipo: string): string {
    return direcaoLabelUtil(direcao, tipo);
  }

  abrirDetalhes(evento: any) {
    // Delivery não tem ficha aqui: abre aquela entrega na tela de Delivery, onde se atende.
    if (evento?.tipo === 'Delivery') {
      const id = evento?.detalhes?.id;
      void (id ? this.router.navigate(['/delivery'], { queryParams: { atendimento: id } }) : this.router.navigate(['/delivery']));
      return;
    }
    this.eventoSelecionado.set(evento);
  }

  fecharDetalhes() {
    this.eventoSelecionado.set(null);
  }

  formatarDataEvento(quandoStr: string): string {
    // Tudo em Brasília: o relógio do PC da portaria costuma estar em outro fuso.
    const dia = diaSaoPaulo(quandoStr);
    if (!dia) return '';
    const horaStr = horaSaoPaulo(quandoStr);
    if (dia === diaSaoPaulo()) return `Hoje, ${horaStr}`;
    if (dia === somarDiasSaoPaulo(Date.now(), -1)) return `Ontem, ${horaStr}`;
    return `${dataHoraSaoPaulo(quandoStr).split(' ')[0]} às ${horaStr}`;
  }

  obterRotaCadastro(tipoPessoa?: string): string {
    switch (tipoPessoa) {
      case 'morador': return '/moradores';
      case 'visitante': return '/visitantes';
      case 'prestador': return '/prestadores';
      case 'funcionario': return '/prestadores/cadastro';
      default: return '';
    }
  }
}
