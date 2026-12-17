import { ChangeDetectorRef, Component, OnInit, computed, inject, signal, effect, untracked } from '@angular/core';
import { casaUnidade } from '../shared/busca-unidade';
import { dataHoraSaoPaulo } from '../core/sao-paulo-time';
import { UnidadeLabelPipe } from '../shared/unidade-label.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FotoVereditoComponent } from '../shared/foto-veredito.component';
import { LerDocumentoComponent } from '../shared/ler-documento.component';
import {
  aplicarLeituraDocumento,
  resumoLeitura,
  TEXTO_DIVERGE_DOCUMENTO,
  TEXTO_LIDO_DOCUMENTO,
  TEXTO_LIDO_DOCUMENTO_BAIXA,
  type CampoForm,
  type RespostaLeituraDocumento,
} from '../shared/leitura-documento.util';
import { CreateMorador, Morador, MoradoresApi, MoradorAtividade, SindicoOption } from './moradores.service';
import { VeiculosApi, Veiculo, Tag, CreateVeiculo } from './veiculos.service';
import { OriginalEdicaoMorador, ajusteMenorDeIdade, confirmacaoEnviarAcesso, payloadCadastroMorador, payloadEdicaoMorador } from './edicao-morador';
import { dataNascimentoDaPlanilha, temDataNascimento, validarVinculosDaPlanilha, type ErroVinculoPlanilha } from './importacao-morador';
import { ActivatedRoute } from '@angular/router';
import { SaudeService } from '../saude/saude.service';

type AbaDetalhe = 'geral' | 'visitas' | 'encomendas' | 'ocorrencias' | 'acessos';
import { ApartamentosApi, Apartamento } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { InputMaskDirective, formatarTelefoneExibicao, validators } from '../shared/input-mask.directive';
import { EnrollCaptureComponent } from '../shared/enroll-capture.component';
import { FacialCaptureComponent } from '../shared/facial-capture.component';
import { fecharComEsc } from '../shared/fechar-com-esc';
import { AuthService } from '../auth/auth.service';
import { ehSindicoDoToken, papelDoToken } from '../auth/papel';
import { ToastService } from '../shared/toast.service';
import { NetworkStatusService } from '../core/network-status.service';
import { recarregarAoReconectar } from '../core/recarregar-ao-reconectar';

import { compressImage } from '../shared/image-compress.util';
import { GuiaRostoComponent } from '../shared/rosto-guia/guia-rosto.component';
import { confirmarUsoDaFoto } from '../shared/rosto-guia/confirmar-foto';
import { aceitarFotoDeUpload } from '../shared/rosto-guia/aceitar-foto-upload';
import { DETECTOR_ROSTO, dicaDaImagem } from '../shared/rosto-guia/detector-rosto';
import { DicaRosto } from '../shared/rosto-guia/dica-rosto';
import { MaskDocPipe } from '../shared/mask-doc.pipe';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { ArrastavelDirective } from '../shared/arrastavel.directive';
import { BlocoLabelPipe } from '../shared/bloco-label.pipe';
import { gerarQrFixo, qrFixoFraco } from './qr-fixo';

declare var require: any;

/** Chave do filtro "Sem data de nascimento" (fica no mesmo seletor dos tipos). */
const FILTRO_SEM_NASCIMENTO = 'sem_nascimento';

@Component({
  selector: 'app-moradores-page',
  standalone: true,
  imports: [CommonModule, FormsModule, InputMaskDirective, EnrollCaptureComponent, FacialCaptureComponent, MaskDocPipe, SlideIndicatorDirective, ArrastavelDirective, BlocoLabelPipe, UnidadeLabelPipe, FotoVereditoComponent, LerDocumentoComponent, GuiaRostoComponent],
  templateUrl: './moradores-page.component.html',
})
export class MoradoresPageComponent implements OnInit {
  /** Telefone sempre formatado na lista e na ficha (cadastro antigo guarda cru). */
  readonly telefoneExibicao = formatarTelefoneExibicao;
  /** Segurança 11/12: QR fixo curto não abre mais no leitor; a ficha pede para gerar outro. */
  readonly qrFixoFraco = qrFixoFraco;
  gerarQrFixo(): void {
    this.novo.qrcode_acesso = gerarQrFixo();
  }

  private api = inject(MoradoresApi);
  private veiculosApi = inject(VeiculosApi);
  private aptApi = inject(ApartamentosApi);
  private confirm = inject(ConfirmService);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  private network = inject(NetworkStatusService);
  private cdr = inject(ChangeDetectorRef);
  private route = inject(ActivatedRoute);
  private saude = inject(SaudeService);

  /** Moradores com foto nova pedida (grupo `foto_a_refazer` do painel Saúde); erro na leitura → sem selo. */
  readonly fotoARefazer = signal<ReadonlySet<number>>(new Set());

  /** Só o síndico vincula síndico (a API recusa o porteiro, varredura 30/11); o botão some para os demais. */
  readonly souSindico = ehSindicoDoToken(this.auth.token);
  /**
   * Dono 12/12: remover, importar e exportar é do síndico ou do funcionário com a permissão "Apartamentos"
   * (a API confere a flag). O porteiro de turno não vê os botões.
   */
  readonly podeGerenciarMoradores = ['sindico', 'funcionario'].includes(papelDoToken(this.auth.token) ?? '');

  idCondominioAtual = () => this.auth.porteiroInfo()?.id_condominio ?? null;

  constructor() {
    // Esc fecha uma camada por vez (câmera/foto por cima do drawer fecham antes dele).
    fecharComEsc(() => this.showForm, () => this.cancelarForm());
    fecharComEsc(() => !!this.selectedMorador(), () => this.fecharDetalhes(), 1);
    fecharComEsc(() => this.showVincularSindico(), () => this.fecharVincularSindico(), 5);
    fecharComEsc(() => this.showBulkModal, () => this.fecharBulkModal(), 5);
    fecharComEsc(() => this.showExportModal(), () => this.fecharModalExportar(), 5);
    fecharComEsc(() => !!this.fotoAmpliadaUrl(), () => this.fecharAmpliarFoto(), 8);
    fecharComEsc(() => !!this.activeCamera(), () => this.fecharCamera(), 10);
    recarregarAoReconectar(() => !!this.erroCarga(), () => { this.carregar(); this.carregarApartamentos(); });
    effect(() => {
      this.filtroTipo();
      const termo = this.search();
      untracked(() => {
        this.pagina.set(1);
        this.agendarBuscaServidor(termo);
      });
    });
  }

  /** A lista vem com o CPF mascarado: a partir de 3 dígitos o termo é procurado no servidor. */
  private static readonly MIN_DIGITOS_BUSCA = 3;
  private static readonly DEBOUNCE_BUSCA_MS = 300;
  private buscaServidorTimer: ReturnType<typeof setTimeout> | null = null;
  /** Moradores que o servidor achou para o termo (por dígitos do documento); somam-se ao filtro local. */
  readonly buscaServidor = signal<{ termo: string; moradores: Morador[] }>({ termo: '', moradores: [] });

  private agendarBuscaServidor(termo: string) {
    if (this.buscaServidorTimer) clearTimeout(this.buscaServidorTimer);
    this.buscaServidorTimer = null;
    const t = termo.trim();
    if (t.replace(/\D/g, '').length < MoradoresPageComponent.MIN_DIGITOS_BUSCA) {
      if (this.buscaServidor().moradores.length) this.buscaServidor.set({ termo: '', moradores: [] });
      return;
    }
    this.buscaServidorTimer = setTimeout(() => {
      this.buscaServidorTimer = null;
      this.api.list(t).subscribe({
        // Resposta atrasada de um termo que o operador já trocou não vale.
        next: (moradores) => {
          if (this.search().trim() === t) this.buscaServidor.set({ termo: t, moradores });
        },
        // Sem o servidor, fica o filtro local (nome e 4 finais do documento).
        error: () => undefined,
      });
    }, MoradoresPageComponent.DEBOUNCE_BUSCA_MS);
  }

  /**
   * CPFs revelados pelo olho (id do morador → valor cheio). A lista vem mascarada da API:
   * revelar pede o valor à rota auditada; esconder só tira daqui.
   */
  readonly docsRevelados = signal<Map<number, string>>(new Map());

  toggleDoc(id: number, event: Event) {
    event.stopPropagation();
    if (this.docsRevelados().has(id)) {
      const semEle = new Map(this.docsRevelados());
      semEle.delete(id);
      this.docsRevelados.set(semEle);
      return;
    }
    this.api.revelarDocumento(id).subscribe({
      next: (r) => {
        const com = new Map(this.docsRevelados());
        com.set(id, r?.documento ?? '');
        this.docsRevelados.set(com);
      },
      error: (e) => this.toast.error(e?.error?.message ?? 'Não foi possível mostrar o CPF.'),
    });
  }

  readonly selectedMorador = signal<Morador | null>(null);
  /** Erros por campo do formulário (aparecem embaixo do campo, dentro do drawer). */
  readonly erroNascimento = signal<string | null>(null);
  readonly erroEmail = signal<string | null>(null);
  readonly erroTelefone = signal<string | null>(null);

  // Painel de detalhes — atividade do morador (lazy-loaded ao abrir)
  readonly abaDetalhe = signal<AbaDetalhe>('geral');
  readonly atividade = signal<MoradorAtividade | null>(null);
  readonly atividadeLoading = signal(false);
  readonly atividadeError = signal<string | null>(null);

  formatarData(d: string | null | undefined): string {
    if (!d) return '—';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    return dataHoraSaoPaulo(dt, true);
  }

  // Câmera ativa para foto de pessoa ou de documento
  readonly activeCamera = signal<'pessoa' | 'documento' | null>(null);
  /** Última dica do guia na webcam (só foto de rosto); null = sem detector. */
  dicaWebcam: DicaRosto | null = null;
  private readonly carregarDetector = inject(DETECTOR_ROSTO);
  private readonly analisarFoto = (d: string) => dicaDaImagem(d, this.carregarDetector);
  videoStream: MediaStream | null = null;

  // Imagens capturadas (Base64 ou URL)
  readonly fotoPessoaBase64 = signal<string | null>(null);
  readonly fotoDocumentoBase64 = signal<string | null>(null);

  // Leitura do documento pela IA ("Ler documento"): o que veio do documento, com que confiança,
  // e o que diverge do digitado. Cada campo sai do set quando é editado.
  readonly camposLidos = signal<ReadonlySet<CampoForm>>(new Set());
  readonly camposBaixa = signal<ReadonlySet<CampoForm>>(new Set());
  readonly camposDivergentes = signal<ReadonlySet<CampoForm>>(new Set());
  readonly resumoDocumento = signal<string | null>(null);
  readonly textoLidoDoc = TEXTO_LIDO_DOCUMENTO;
  readonly textoLidoDocBaixa = TEXTO_LIDO_DOCUMENTO_BAIXA;
  readonly textoDivergeDoc = TEXTO_DIVERGE_DOCUMENTO;

  /**
   * Preenche só nome, CPF e nascimento vazios; o que já está no formulário fica e ganha o aviso
   * de divergência. O nascimento passa pela mesma regra de menor da digitação.
   */
  aoLerDocumento(r: RespostaLeituraDocumento): void {
    const res = aplicarLeituraDocumento(
      { nome: this.novo.nome, documento: this.novo.documento, nascimento: this.dataNascimentoMasked },
      ['nome', 'documento', 'nascimento'],
      r,
    );
    if (res.valores.nome) this.novo.nome = res.valores.nome;
    if (res.valores.documento) this.novo.documento = res.valores.documento;
    if (res.valores.nascimento) {
      this.dataNascimentoMasked = res.valores.nascimento;
      this.onDataNascimentoMaskedChange(res.valores.nascimento);
    }
    this.camposLidos.set(new Set(res.preenchidos));
    this.camposBaixa.set(new Set(res.baixaConfianca));
    this.camposDivergentes.set(new Set(res.divergentes));
    this.resumoDocumento.set(resumoLeitura(res));
    this.cdr.markForCheck();
  }

  /** O campo foi editado: deixa de ser "lido do documento". */
  campoEditado(campo: CampoForm): void {
    const tirar = (s: ReadonlySet<CampoForm>) => {
      if (!s.has(campo)) return s;
      const n = new Set(s);
      n.delete(campo);
      return n;
    };
    this.camposLidos.update(tirar);
    this.camposBaixa.update(tirar);
    this.camposDivergentes.update(tirar);
  }

  private limparLeituraDocumento(): void {
    this.camposLidos.set(new Set());
    this.camposBaixa.set(new Set());
    this.camposDivergentes.set(new Set());
    this.resumoDocumento.set(null);
  }
  // Modal de captura ao vivo pela câmera do facial
  readonly facialModalOpen = signal(false);

  onFacialCaptured(foto: string) {
    this.facialModalOpen.set(false);
    this.fotoPessoaBase64.set(foto);
    this.novo.foto_pessoa = foto;
  }

  // Modal de visualização de foto ampliada
  readonly fotoAmpliadaUrl = signal<string | null>(null);
  readonly fotoAmpliadaTitulo = signal<string>('');

  readonly moradores = signal<Morador[]>([]);
  readonly apartamentos = signal<Apartamento[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  /** A carga da lista falhou (contadores viram "—", some o vazio; recarrega ao reconectar). */
  readonly erroCarga = signal<string | null>(null);
  readonly search = signal('');
  readonly filtroTipo = signal<string>('');

  readonly pagina = signal(1);
  readonly itensPorPagina = 20;

  readonly totalPaginas = computed(() => {
    const total = this.moradoresFiltrados().length;
    return Math.max(1, Math.ceil(total / this.itensPorPagina));
  });

  readonly moradoresPaginados = computed(() => {
    const list = this.moradoresFiltrados();
    const p = this.pagina();
    const start = (p - 1) * this.itensPorPagina;
    const end = start + this.itensPorPagina;
    return list.slice(start, end);
  });

  readonly exibindoInicio = computed(() => {
    if (this.moradoresFiltrados().length === 0) return 0;
    return (this.pagina() - 1) * this.itensPorPagina + 1;
  });

  readonly exibindoFim = computed(() => {
    return Math.min(this.pagina() * this.itensPorPagina, this.moradoresFiltrados().length);
  });

  readonly paginasLista = computed(() => {
    const current = this.pagina();
    const total = this.totalPaginas();
    const list: number[] = [];
    
    if (total <= 5) {
      for (let i = 1; i <= total; i++) list.push(i);
    } else {
      list.push(1);
      
      if (current > 3) {
        list.push(-1);
      }
      
      const start = Math.max(2, current - 1);
      const end = Math.min(total - 1, current + 1);
      
      for (let i = start; i <= end; i++) {
        if (!list.includes(i)) list.push(i);
      }
      
      if (current < total - 2) {
        list.push(-1);
      }
      
      if (!list.includes(total)) list.push(total);
    }
    return list;
  });

  normalizeTipo(tipo: string | null | undefined): string {
    if (!tipo) return '';
    const t = tipo
      .toLowerCase()
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (t.startsWith('proprietari')) return 'proprietario';
    if (t.startsWith('inquilin')) return 'inquilino';
    if (t.startsWith('dependent')) return 'dependente';
    return t;
  }

  tipoLabel(tipo: string | null | undefined): string {
    const t = this.normalizeTipo(tipo);
    if (t === 'proprietario') return 'Proprietário';
    if (t === 'inquilino') return 'Inquilino';
    if (t === 'dependente') return 'Dependente';
    return tipo ? (tipo.charAt(0).toUpperCase() + tipo.slice(1).toLowerCase()) : '—';
  }

  // Filtro por tipo (chip buttons)
  readonly moradoresPorTipo = computed(() => {
    const t = this.filtroTipo();
    if (!t) return this.moradores();
    // Implantação: quem ainda não tem a data não recebe o acesso ao app (nem rosto nos terminais).
    if (t === FILTRO_SEM_NASCIMENTO) return this.moradores().filter((m) => !m.data_nascimento);
    return this.moradores().filter((m) => this.normalizeTipo(m.tipo) === t);
  });

  // Filtro combinado: tipo + busca textual (local, sem chamar API)
  readonly moradoresFiltrados = computed(() => {
    const q = this.search().toLowerCase().trim();
    const digitosBusca = q.replace(/[^0-9]/g, '');
    let list = this.moradoresPorTipo();
    if (!q) return list;
    // Quem o servidor achou pelos dígitos do documento entra mesmo sem casar no filtro local
    // (a lista só mostra os 4 finais do CPF), respeitando o chip de tipo.
    const achados = this.buscaServidor();
    const doServidor = new Set<number>();
    if (achados.termo && achados.termo === this.search().trim()) {
      const t = this.filtroTipo();
      for (const m of achados.moradores) {
        if (t === FILTRO_SEM_NASCIMENTO ? m.data_nascimento : t && this.normalizeTipo(m.tipo) !== t) continue;
        doServidor.add(m.id);
      }
      const presentes = new Set(list.map((m) => m.id));
      const extras = achados.moradores.filter((m) => doServidor.has(m.id) && !presentes.has(m.id));
      if (extras.length) list = [...list, ...extras];
    }
    return list.filter(m =>
      doServidor.has(m.id) ||
      m.nome.toLowerCase().includes(q) ||
      (m.documento && m.documento.toLowerCase().includes(q)) ||
      (m.email && m.email.toLowerCase().includes(q)) ||
      (m.telefone && m.telefone.toLowerCase().includes(q)) ||
      // Telefone: compara só os dígitos (com 4 ou mais), qualquer que seja a máscara digitada ou gravada.
      (digitosBusca.length >= 4 && !!m.telefone && m.telefone.replace(/[^0-9]/g, '').includes(digitosBusca)) ||
      (m.apartamento && String(m.apartamento).toLowerCase().includes(q)) ||
      (m.bloco && m.bloco.toLowerCase().includes(q)) ||
      // "b 104", "b104" e "Bloco B 104": bloco + apartamento juntos.
      casaUnidade(q, m.bloco, m.apartamento == null ? null : String(m.apartamento))
    );
  });

  // Stats sempre baseadas em TODOS os moradores (nunca afetadas pelo filtro)
  readonly stats = computed(() => {
    const list = this.moradores();
    return {
      total: list.length,
      proprietarios: list.filter((m) => this.normalizeTipo(m.tipo) === 'proprietario').length,
      inquilinos: list.filter((m) => this.normalizeTipo(m.tipo) === 'inquilino').length,
      dependentes: list.filter((m) => this.normalizeTipo(m.tipo) === 'dependente').length,
      semNascimento: list.filter((m) => !m.data_nascimento).length,
    };
  });

  readonly filtroSemNascimento = FILTRO_SEM_NASCIMENTO;

  novo: CreateMorador = this.estadoInicial();
  dataNascimentoMasked = '';
  showForm = false;
  editingId: number | null = null;
  /** Unidade, tag e QR como vieram do cadastro: na edição só vai o que o operador mudou. */
  private originalEdicao: OriginalEdicaoMorador = { id_apartamento: 0, tag_rfid: null, qrcode_acesso: null };
  /** Aceite de biometria do morador em edição (null no cadastro novo ou quando não se sabe). */
  biometriaAutorizadaEdicao: boolean | null = null;
  /** Morador em edição sem conta que entra no app: o aceite da biometria depende de enviar o acesso. */
  semContaAppEdicao = false;
  readonly saving = signal(false);
  readonly revogandoBiometria = signal(false);

  // === Veículos do morador (só ao editar um morador existente) ===
  readonly veiculos = signal<Veiculo[]>([]);
  readonly tagsLivres = signal<Tag[]>([]);
  readonly savingVeiculo = signal(false);
  novoVeiculo: CreateVeiculo = { placa: '', cor: '', marca_modelo: '', id_tag: null };

  // === Vincular síndico como morador ===
  readonly showVincularSindico = signal(false);
  readonly sindicos = signal<SindicoOption[]>([]);
  readonly sindicosLoading = signal(false);
  readonly vincularSaving = signal(false);
  vincSindicoId: number | null = null;
  vincAptoId: number | null = null;
  vincTipo = 'proprietario';

  ngOnInit() {
    this.carregar();
    this.carregarApartamentos();
    this.carregarFotoARefazer();
    this.route.queryParams.subscribe((params) => {
      if (params['search']) {
        this.search.set(params['search']);
      }
    });
  }

  /** Uma chamada ao abrir a lista: os ids do grupo "Foto nova pedida ao morador" do painel Saúde. */
  carregarFotoARefazer() {
    this.saude.painel().subscribe({
      next: (p) => {
        const g = (p?.grupos ?? []).find((x) => x.tipo === 'foto_a_refazer' && !x.naoVerificado);
        const ids = (g?.itens ?? []).filter((i) => i.alvo?.tipo === 'morador' && typeof i.alvo.id === 'number').map((i) => i.alvo.id as number);
        this.fotoARefazer.set(new Set(ids));
      },
      error: () => this.fotoARefazer.set(new Set()),
    });
  }

  abrirVincularSindico() {
    this.vincSindicoId = null;
    this.vincAptoId = null;
    this.vincTipo = 'proprietario';
    this.showVincularSindico.set(true);
    this.sindicosLoading.set(true);
    this.api.listSindicos().subscribe({
      next: (data) => { this.sindicos.set(data); this.sindicosLoading.set(false); },
      error: () => { this.sindicos.set([]); this.sindicosLoading.set(false); },
    });
  }

  fecharVincularSindico() {
    this.showVincularSindico.set(false);
  }

  salvarVinculoSindico() {
    if (!this.vincSindicoId || !this.vincAptoId) {
      this.toast.warning('Selecione o síndico e o apartamento.');
      return;
    }
    this.vincularSaving.set(true);
    this.api.linkUser({
      id_user: this.vincSindicoId,
      id_apartamento: this.vincAptoId,
      tipo: this.vincTipo,
    }).subscribe({
      next: () => {
        this.vincularSaving.set(false);
        this.showVincularSindico.set(false);
        this.toast.success('Síndico vinculado como morador!');
        this.carregar();
      },
      error: (e) => {
        this.vincularSaving.set(false);
        this.toast.error(e?.error?.message ?? 'Não foi possível vincular.');
      },
    });
  }

  /** Sem `error`, a queda da API virava `Uncaught [object Object]` no console. */
  private carregarApartamentos() {
    this.aptApi.list().subscribe({
      next: (data) => this.apartamentos.set(data),
      error: () => undefined,
    });
  }

  /** Contador do painel: com a API fora (lista não carregou) mostra "—", não "00". */
  contador(n: number): string {
    if (this.erroCarga() && this.moradores().length === 0) return '—';
    return String(n);
  }

  carregar() {
    this.loading.set(true);
    this.error.set(null);
    this.erroCarga.set(null);
    // Sempre carrega TODOS os moradores — filtro textual é feito localmente via computed
    this.api.list(undefined).subscribe({
      next: (data) => { 
        this.moradores.set(data); 
        this.pagina.set(1);
        this.loading.set(false); 
      },
      error: (e) => {
        this.erroCarga.set(this.network.getFriendlyErrorMessage(e, 'Não foi possível carregar os moradores'));
        this.loading.set(false);
      },
    });
  }

  abrirDetalhes(m: Morador) {
    this.selectedMorador.set(m);
    this.abaDetalhe.set('geral');
    // Tag RFID e QR Code não vêm na lista: o painel os lê da ficha.
    this.api.get(m.id).subscribe({
      next: (ficha) => {
        if (this.selectedMorador()?.id === m.id) this.selectedMorador.set({ ...this.selectedMorador()!, ...ficha });
      },
      error: (e) => this.toast.error(e?.error?.message ?? e?.message ?? 'Não foi possível carregar a ficha do morador.'),
    });
    // Lazy-load das outras abas — só dispara o request ao abrir o painel
    this.atividade.set(null);
    this.atividadeError.set(null);
    this.atividadeLoading.set(true);
    this.api.atividade(m.id).subscribe({
      next: (data) => {
        this.atividade.set(data);
        this.atividadeLoading.set(false);
      },
      error: (e) => {
        this.atividadeLoading.set(false);
        this.atividadeError.set(e?.error?.message ?? 'Falha ao carregar atividade');
      },
    });
  }

  fecharDetalhes() {
    this.selectedMorador.set(null);
    this.atividade.set(null);
    this.atividadeError.set(null);
    this.atividadeLoading.set(false);
    this.abaDetalhe.set('geral');
  }
  abrirNovo() {
    this.abrindoEdicaoId = null;
    this.editingId = null;
    this.fotoPessoaBase64.set(null);
    this.fotoDocumentoBase64.set(null);
    this.limparLeituraDocumento();
    this.dataNascimentoMasked = '';
    this.novo = this.estadoInicial();
    this.biometriaAutorizadaEdicao = null;
    this.semContaAppEdicao = false;
    this.veiculos.set([]);
    this.resetNovoVeiculo();
    this.error.set(null);
    this.showForm = true;
  }
  /**
   * A lista não traz tag RFID nem QR Code: o formulário nasce da ficha (GET :id). Sem ela o
   * formulário não abre — montar com tag vazia faria parecer que o morador não tem credencial.
   */
  abrirEditar(m: Morador) {
    this.abrindoEdicaoId = m.id;
    this.api.get(m.id).subscribe({
      next: (ficha) => {
        // Resposta atrasada de outro morador não monta por cima do formulário aberto depois.
        if (this.abrindoEdicaoId !== m.id) return;
        this.abrindoEdicaoId = null;
        this.montarEdicao({ ...m, ...ficha });
        // Zoneless: showForm é campo comum e esta resposta HTTP não passa por evento do template.
        this.cdr.markForCheck();
      },
      error: (e) => {
        if (this.abrindoEdicaoId !== m.id) return;
        this.abrindoEdicaoId = null;
        this.toast.error(e?.error?.message ?? e?.message ?? 'Não foi possível abrir o cadastro do morador.');
      },
    });
  }

  /** Morador cuja ficha está sendo carregada para a edição (null: nenhum, ou o formulário foi fechado/trocado). */
  private abrindoEdicaoId: number | null = null;

  private montarEdicao(m: Morador) {
    this.editingId = m.id;
    this.fotoPessoaBase64.set(m.foto_pessoa ?? m.photo ?? null);
    this.fotoDocumentoBase64.set(m.foto_documento ?? null);
    this.limparLeituraDocumento();
    this.dataNascimentoMasked = this.formatarParaBr(m.data_nascimento);
    this.novo = {
      nome: m.nome,
      documento: m.documento ?? '',
      email: m.email ?? '',
      telefone: m.telefone ?? '',
      data_nascimento: m.data_nascimento ? (typeof m.data_nascimento === 'string' ? m.data_nascimento.slice(0, 10) : new Date(m.data_nascimento).toISOString().slice(0, 10)) : '',
      tipo: m.tipo ?? '',
      id_apartamento: m.id_apartamento,
      sendCredentials: false,
      foto_pessoa: m.foto_pessoa ?? m.photo ?? undefined,
      foto_documento: m.foto_documento ?? undefined,
      tag_rfid: m.tag_rfid ?? '',
      qrcode_acesso: m.qrcode_acesso ?? '',
    };
    this.originalEdicao = {
      id_apartamento: m.id_apartamento,
      tag_rfid: m.tag_rfid,
      qrcode_acesso: m.qrcode_acesso,
      tipo: m.tipo,
      email: this.novo.email,
      foto_pessoa: this.novo.foto_pessoa,
      foto_documento: this.novo.foto_documento,
      data_nascimento: this.novo.data_nascimento,
    };
    this.biometriaAutorizadaEdicao = m.biometria_autorizada ?? null;
    // Com rosto parado no cadastro, a API já separa o menor dependente (conta sem login de propósito).
    this.semContaAppEdicao = m.tem_conta_app === false && (m.foto_pessoa ? m.biometria_sem_conta_app === true : true);
    this.error.set(null);
    this.showForm = true;
    this.resetNovoVeiculo();
    this.carregarVeiculos(m.id);
    this.carregarTagsLivres();
  }

  // === Passe da carteira (só ao editar um morador existente) ===
  readonly cancelandoPasse = signal(false);

  /**
   * Celular perdido: o operador cancela o passe da carteira do morador em
   * edição. O formulário continua aberto em qualquer resultado.
   */
  async cancelarPasseCarteira() {
    const id = this.editingId;
    if (!id || this.cancelandoPasse()) return;
    const nome = this.novo.nome?.trim() || 'este morador';
    const ok = await this.confirm.ask({
      title: 'Cancelar passe da carteira',
      message: `Cancelar o passe da carteira de ${nome}? O passe e o QR do app deixam de abrir na hora e a sessão do app é encerrada em todos os aparelhos, também a de síndico ou funcionário que use a mesma conta (basta entrar de novo com a senha). O rosto continua funcionando.`,
      confirmLabel: 'Cancelar passe',
      cancelLabel: 'Voltar',
      variant: 'danger',
    });
    if (!ok) return;
    this.cancelandoPasse.set(true);
    await new Promise<void>((fim) => {
      this.api.cancelarPasseCarteira(id).subscribe({
        next: (r) => {
          this.cancelandoPasse.set(false);
          if ((r?.cancelados ?? 0) > 0) this.toast.success('Passe e QR do app cancelados.');
          else if ((r?.qr_app_cancelados ?? 0) > 0) this.toast.success('QR do app cancelado. Este morador não tinha passe ativo.');
          else this.toast.info('Este morador não tinha passe ativo.');
          fim();
        },
        error: (e) => {
          this.cancelandoPasse.set(false);
          this.toast.error(e?.error?.message ?? e?.message ?? 'Não foi possível cancelar o passe. Tente de novo.');
          fim();
        },
      });
    });
  }

  // === Veículos ===
  private resetNovoVeiculo() {
    this.novoVeiculo = { placa: '', cor: '', marca_modelo: '', id_tag: null };
  }

  private carregarVeiculos(idMorador: number) {
    this.veiculosApi.listByMorador(idMorador).subscribe({
      next: (list) => this.veiculos.set(list),
      error: () => this.veiculos.set([]),
    });
  }

  private carregarTagsLivres() {
    this.veiculosApi.listTags(true).subscribe({
      next: (list) => this.tagsLivres.set(list),
      error: () => this.tagsLivres.set([]),
    });
  }

  adicionarVeiculo() {
    if (!this.editingId) return;
    if (!this.novoVeiculo.placa?.trim()) {
      this.error.set('Informe a placa do veículo.');
      return;
    }
    this.savingVeiculo.set(true);
    this.veiculosApi.create(this.editingId, this.novoVeiculo).subscribe({
      next: () => {
        this.savingVeiculo.set(false);
        this.resetNovoVeiculo();
        this.carregarVeiculos(this.editingId!);
        this.carregarTagsLivres();
      },
      error: (e) => {
        this.savingVeiculo.set(false);
        this.error.set(e?.error?.message ?? e?.message ?? 'Erro ao adicionar veículo');
      },
    });
  }

  async removerVeiculo(v: Veiculo) {
    const ok = await this.confirm.ask({
      title: 'Remover veículo',
      message: `O veículo ${v.placa} será removido.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    this.veiculosApi.remove(v.id).subscribe({
      next: () => {
        if (this.editingId) {
          this.carregarVeiculos(this.editingId);
          this.carregarTagsLivres();
        }
      },
      error: (e) => this.error.set(e?.error?.message ?? 'Erro ao remover veículo'),
    });
  }

  /** Captura de tag nova pelo leitor: cria a tag e vincula ao novo veículo. */
  onTagVeiculoCaptured(codigo: string) {
    if (!codigo?.trim()) return;
    this.veiculosApi.createTag({ codigo: codigo.trim(), tipo: 'rfid' }).subscribe({
      next: (tag) => {
        this.novoVeiculo.id_tag = tag.id;
        this.carregarTagsLivres();
      },
      error: (e) => this.error.set(e?.error?.message ?? 'Erro ao capturar tag'),
    });
  }
  cancelarForm() {
    this.abrindoEdicaoId = null;
    this.fecharCamera();
    this.fotoPessoaBase64.set(null);
    this.fotoDocumentoBase64.set(null);
    this.limparLeituraDocumento();
    this.dataNascimentoMasked = '';
    this.showForm = false;
    this.editingId = null;
    this.error.set(null);
    this.limparErrosCampo();
  }
  private limparErrosCampo() {
    this.erroNascimento.set(null);
    this.erroEmail.set(null);
    this.erroTelefone.set(null);
  }
  /** Data real (sem 31/02), não futura e com ano plausível; vazio não é erro aqui. */
  dataNascimentoValida(iso: string): boolean {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return false;
    const [a, me, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(a, me - 1, d);
    if (dt.getFullYear() !== a || dt.getMonth() !== me - 1 || dt.getDate() !== d) return false;
    return a >= 1900 && dt.getTime() <= Date.now();
  }
  async salvar() {
    this.limparErrosCampo();
    if (!this.novo.nome?.trim() || !this.novo.id_apartamento) {
      this.error.set('Nome e apartamento são obrigatórios.');
      return;
    }
    if (!this.novo.tipo) {
      this.error.set('Escolha o tipo de vínculo (proprietário, inquilino ou dependente).');
      return;
    }
    // Valida todos os campos de uma vez: a mensagem aparece junto de cada campo e o salvar não segue.
    let invalido = false;
    if (this.novo.email && !validators.isEmail(this.novo.email)) {
      this.erroEmail.set('E-mail inválido.');
      invalido = true;
    }
    if (this.novo.telefone && !validators.isPhone(this.novo.telefone)) {
      this.erroTelefone.set('Telefone inválido. Use o formato (11) 99999-9999.');
      invalido = true;
    }
    const digitosData = (this.dataNascimentoMasked || '').replace(/\D/g, '');
    if (digitosData.length === 8 && !this.dataNascimentoValida(this.formatarParaIso(this.dataNascimentoMasked))) {
      this.erroNascimento.set('Data de nascimento inválida.');
      invalido = true;
    }
    if (invalido) return;
    // CPF mascarado vindo da lista não é validado (nem enviado: payloadEdicaoMorador o tira).
    if (this.novo.documento && !this.novo.documento.includes('*') && !validators.isCpf(this.novo.documento)) {
      this.error.set('CPF inválido. Use o formato 000.000.000-00.');
      return;
    }

    const digitos = (this.dataNascimentoMasked || '').replace(/\D/g, '');
    if (digitos.length > 0 && digitos.length < 8) {
      this.error.set('Data de nascimento incompleta. Digite os 8 números no formato DD/MM/AAAA.');
      return;
    }

    if (this.isMenorDeIdade(this.novo.data_nascimento)) {
      const { aviso, ajuste } = ajusteMenorDeIdade(this.novo, !!this.editingId, this.originalEdicao.foto_pessoa);
      if (aviso) {
        const ok = await this.confirm.ask({
          title: 'Morador Menor de 18 Anos',
          message: aviso,
          confirmLabel: 'Prosseguir',
          cancelLabel: 'Corrigir Data',
          variant: 'danger',
        });
        if (!ok) {
          return;
        }
      }
      Object.assign(this.novo, ajuste);
      if ('foto_pessoa' in ajuste) this.fotoPessoaBase64.set(null);
    }

    this.saving.set(true);
    const obs = this.editingId
      ? this.api.update(this.editingId, payloadEdicaoMorador(this.originalEdicao, this.novo))
      : this.api.create(payloadCadastroMorador(this.novo));
    obs.subscribe({
      next: (res: any) => {
        this.saving.set(false);
        // O cadastro entrou, mas o e-mail de acesso não saiu: diz isso em vez de ficar calado.
        if (res?.credenciais_enviadas === false && res?.aviso_email) this.toast.warning(res.aviso_email);
        this.cancelarForm();
        this.novo = this.estadoInicial();
        this.carregar();
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(e?.error?.message ?? e?.message ?? 'Erro');
      },
    });
  }

  // Métodos da Câmera / Webcam
  async iniciarCamera(tipo: 'pessoa' | 'documento') {
    this.fecharCamera();
    this.activeCamera.set(tipo);

    try {
      this.videoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });

      setTimeout(() => {
        const videoElement = document.getElementById('webcam-preview') as HTMLVideoElement;
        if (videoElement && this.videoStream) {
          videoElement.srcObject = this.videoStream;
          videoElement.play().catch(err => console.error('Erro ao dar play no vídeo da webcam:', err));
        }
      }, 100);
    } catch (err: any) {
      this.error.set('Não foi possível acessar a câmera: ' + (err.message || err));
      this.activeCamera.set(null);
    }
  }

  fecharCamera() {
    if (this.videoStream) {
      this.videoStream.getTracks().forEach(track => track.stop());
      this.videoStream = null;
    }
    this.activeCamera.set(null);
    this.dicaWebcam = null;
  }

  capturarFoto() {
    // Foto de rosto não-boa: pergunta. Recusou → câmera segue aberta, sem capturar.
    if (this.activeCamera() === 'pessoa' && !confirmarUsoDaFoto(this.dicaWebcam)) return;
    const videoElement = document.getElementById('webcam-preview') as HTMLVideoElement;
    if (!videoElement) return;

    const canvas = document.createElement('canvas');
    canvas.width = videoElement.videoWidth || 640;
    canvas.height = videoElement.videoHeight || 480;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoElement, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      
      const tipo = this.activeCamera();
      if (tipo === 'pessoa') {
        this.fotoPessoaBase64.set(dataUrl);
        this.novo.foto_pessoa = dataUrl;
      } else if (tipo === 'documento') {
        this.fotoDocumentoBase64.set(dataUrl);
        this.novo.foto_documento = dataUrl;
      }
    }

    this.fecharCamera();
  }

  onFileSelectedImage(event: any, tipo: 'pessoa' | 'documento') {
    const file = event.target.files?.[0];
    if (!file) return;

    compressImage(file).then(
      (compressedBase64) => this.usarFotoEscolhida(event, tipo, compressedBase64),
      (err) => {
        console.error('Erro ao comprimir imagem:', err);
        // Fallback para o comportamento padrão sem compressão
        const reader = new FileReader();
        reader.onload = (e: any) => void this.usarFotoEscolhida(event, tipo, e.target.result as string);
        reader.readAsDataURL(file);
      },
    );
  }

  /** Foto de rosto passa pela conferência do detector; recusou → limpa o input e não usa. */
  private async usarFotoEscolhida(event: any, tipo: 'pessoa' | 'documento', dataUrl: string) {
    if (tipo === 'pessoa' && !(await aceitarFotoDeUpload(dataUrl, this.analisarFoto))) {
      if (event?.target) event.target.value = '';
      return;
    }
    if (tipo === 'pessoa') {
      this.fotoPessoaBase64.set(dataUrl);
      this.novo.foto_pessoa = dataUrl;
    } else if (tipo === 'documento') {
      this.fotoDocumentoBase64.set(dataUrl);
      this.novo.foto_documento = dataUrl;
    }
  }

  abrirAmpliarFoto(url: string, titulo: string) {
    this.fotoAmpliadaUrl.set(url);
    this.fotoAmpliadaTitulo.set(titulo);
  }

  fecharAmpliarFoto() {
    this.fotoAmpliadaUrl.set(null);
    this.fotoAmpliadaTitulo.set('');
  }
  async remover(m: Morador) {
    if (!this.podeGerenciarMoradores) return;
    const ok = await this.confirm.ask({
      title: 'Remover morador',
      message: `${m.nome} será desvinculado do condomínio.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    this.api.remove(m.id).subscribe({
      next: () => this.carregar(),
      error: (e) => this.toast.error(e?.error?.message ?? e?.message ?? 'Não foi possível remover o morador.'),
    });
  }
  async sendCredentials(m: Morador) {
    if (!m.email) {
      this.toast.warning('Este morador não possui e-mail cadastrado.');
      return;
    }
    // Mesmas recusas da API (Cláusula 8.3): sem a data não há como saber a idade; menor não recebe acesso ao app.
    if (!m.data_nascimento) {
      this.toast.warning('Informe a data de nascimento do morador antes de enviar o acesso.');
      return;
    }
    if (this.isMenorDeIdade(m.data_nascimento)) {
      this.toast.warning('Este morador é menor de 18 anos e não recebe acesso ao app. O acesso do menor é pelo responsável.');
      return;
    }
    const ok = await this.confirm.ask(confirmacaoEnviarAcesso(m));
    if (!ok) return;
    this.api.sendCredentials(m.id).subscribe({
      // A API diz o que fez: link para nova senha (conta que já tem senha) ou senha inicial.
      next: (r) => this.toast.success(r?.message ?? 'Acesso enviado.'),
      error: (e) => this.toast.error(e?.error?.message ?? e?.message ?? 'Houve um erro ao enviar as credenciais.'),
    });
  }

  vincularApartamentoRapido(m: Morador, idApto: number) {
    if (!idApto) {
      this.toast.warning('Selecione um apartamento válido.');
      return;
    }
    // Com a unidade que sai: a API troca só esse vínculo e mantém as outras unidades do morador.
    this.api.update(m.id, { id_apartamento: idApto, id_apartamento_anterior: m.id_apartamento || 0 }).subscribe({
      next: (updated) => {
        this.moradores.update(list => list.map(item => item.id === m.id ? { ...item, id_apartamento: updated.id_apartamento, bloco: updated.bloco, apartamento: updated.apartamento } : item));
        const current = this.selectedMorador();
        if (current && current.id === m.id) {
          this.selectedMorador.set({ ...current, id_apartamento: updated.id_apartamento, bloco: updated.bloco, apartamento: updated.apartamento });
        }
        this.toast.success('Vínculo de unidade atualizado com sucesso!');
      },
      error: (e) => {
        this.toast.error(e?.error?.message ?? e?.message ?? 'Erro ao atualizar vínculo');
      }
    });
  }

  iniciais(nome: string): string {
    return nome.trim().split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? '').join('');
  }

  rotuloVinculo(m: { tipo?: string | null; id_apartamento?: number | null }): string {
    if (!m.id_apartamento || m.id_apartamento <= 0) return 'Sem unidade vinculada';
    return this.tipoLabel(m.tipo);
  }
  tipoColor(tipo: string | null): string {
    const t = this.normalizeTipo(tipo);
    if (t === 'proprietario') return '!text-[var(--ink)] !border-[var(--ink)]';
    if (t === 'inquilino') return '!text-[var(--ink)]';
    if (t === 'dependente') return '';
    return '';
  }

  private estadoInicial(): CreateMorador {
    return { nome: '', documento: '', email: '', telefone: '', data_nascimento: '', tipo: '', id_apartamento: 0, sendCredentials: true, tag_rfid: '', qrcode_acesso: '' };
  }

  formatarParaBr(data: string | Date | null | undefined): string {
    if (!data) return '';
    if (typeof data === 'string') {
      const s = data.trim();
      if (!s) return '';
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
      const ymdMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (ymdMatch) {
        return `${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]}`;
      }
    }
    const d = new Date(data);
    if (isNaN(d.getTime())) return '';
    const dia = String(d.getUTCDate()).padStart(2, '0');
    const mes = String(d.getUTCMonth() + 1).padStart(2, '0');
    const ano = d.getUTCFullYear();
    return `${dia}/${mes}/${ano}`;
  }

  formatarParaIso(dataBr: string): string {
    if (!dataBr) return '';
    const digits = dataBr.replace(/\D/g, '');
    if (digits.length === 8) {
      const dia = digits.slice(0, 2);
      const mes = digits.slice(2, 4);
      const ano = digits.slice(4, 8);
      return `${ano}-${mes}-${dia}`;
    }
    return '';
  }

  getIdade(data?: string | null): number | null {
    if (!data) return null;
    const s = String(data).trim();
    if (!s) return null;
    let d: Date | null = null;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
      const [dia, mes, ano] = s.split('/').map(Number);
      d = new Date(ano, mes - 1, dia);
      if (d.getFullYear() !== ano || d.getMonth() !== mes - 1 || d.getDate() !== dia) {
        return null;
      }
    } else {
      const match = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (match) {
        d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      } else {
        d = new Date(s);
      }
    }
    if (!d || isNaN(d.getTime())) return null;

    const hoje = new Date();
    let idade = hoje.getFullYear() - d.getFullYear();
    const m = hoje.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && hoje.getDate() < d.getDate())) {
      idade--;
    }
    return Math.max(0, idade);
  }

  isMenorDeIdade(dataNascimento?: string | null): boolean {
    const idade = this.getIdade(dataNascimento);
    return idade !== null && idade < 18;
  }

  onDataNascimentoMaskedChange(valor: string) {
    const digits = (valor || '').replace(/\D/g, '');
    this.erroNascimento.set(null);
    if (digits.length === 8) {
      const iso = this.formatarParaIso(valor);
      // Data impossível (31/02) ou futura: não vira data do morador, então a regra de menor nem roda.
      if (!this.dataNascimentoValida(iso)) {
        this.novo.data_nascimento = '';
        this.erroNascimento.set('Data de nascimento inválida.');
        return;
      }
      this.novo.data_nascimento = iso;
      // Só no cadastro novo: na edição o tipo do menor fica como está (inquilino de 17 anos segue inquilino).
      if (this.isMenorDeIdade(iso) && !this.editingId) {
        this.novo.sendCredentials = false;
        this.novo.tipo = 'dependente';
      }
    } else if (digits.length === 0) {
      this.novo.data_nascimento = '';
    }
  }

  abrirCalendarioNativo(picker: HTMLInputElement) {
    if (this.novo.data_nascimento) {
      picker.value = this.novo.data_nascimento;
    }
    if (typeof (picker as any).showPicker === 'function') {
      try {
        (picker as any).showPicker();
      } catch {
        picker.click();
      }
    } else {
      picker.click();
    }
  }

  onNativeDateChange(isoValue: string) {
    if (isoValue) {
      this.erroNascimento.set(null);
      if (!this.dataNascimentoValida(isoValue)) {
        this.novo.data_nascimento = '';
        this.dataNascimentoMasked = this.formatarParaBr(isoValue);
        this.erroNascimento.set('Data de nascimento inválida.');
        return;
      }
      this.novo.data_nascimento = isoValue;
      this.dataNascimentoMasked = this.formatarParaBr(isoValue);
      if (this.isMenorDeIdade(isoValue) && !this.editingId) {
        this.novo.sendCredentials = false;
        this.novo.tipo = 'dependente';
      }
    }
  }

  removerFotoPessoa() {
    this.fotoPessoaBase64.set(null);
    this.novo.foto_pessoa = '';
  }

  revogarBiometria(m: Morador) {
    if (!confirm(`Deseja realmente revogar a biometria facial de ${m.nome}? Os acessos faciais serão removidos das catracas e terminais (Cláusula 8.4 e DPA 9.3).`)) {
      return;
    }
    this.revogandoBiometria.set(true);
    this.api.revogarBiometria(m.id).subscribe({
      next: (res) => {
        this.revogandoBiometria.set(false);
        m.face_id = null;
        m.face_sync_status = res.status || 'revoked';
        m.foto_pessoa = null;
        m.photo = null;
        this.carregar();
      },
      error: (err) => {
        this.revogandoBiometria.set(false);
        alert(`Erro ao revogar biometria: ${err?.error?.message || err?.message || 'Falha na comunicação'}`);
      },
    });
  }

  // Controle de Importação em Lote (Excel/CSV)
  showBulkModal = false;
  bulkLinhas = signal<any[]>([]);
  bulkErrosVinculo = signal<ErroVinculoPlanilha[]>([]);
  bulkStatus = signal<'idle' | 'reading' | 'ready' | 'uploading' | 'done'>('idle');
  bulkResult = signal<{ total?: number; criados?: any[]; erros?: { nome: string; erro: string }[]; sem_acesso?: { nome: string; motivo: string }[]; sem_email?: { linha: number; nome: string }[]; email_pendente?: { linha: number; nome: string }[] }>({});
  readonly temDataNascimento = temDataNascimento;

  downloadTemplate() {
    try {
      const xlsx = require('xlsx');
      const data = [
        {
          'Nome Completo': 'Carlos Exemplo',
          'Documento': '12345678900',
          'E-mail': 'carlos@email.com',
          'Telefone': '11988887777',
          'Quadra/Bloco': 'Quadra A',
          'Lote/Apto': 'Lote 12',
          'Vínculo': 'proprietario',
          'Data de Nascimento': '15/05/1985',
        }
      ];
      const ws = xlsx.utils.json_to_sheet(data);
      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, ws, 'Template');
      const wbout = xlsx.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/octet-stream' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'template_importacao_moradores.xlsx';
      link.click();
    } catch {
      const headers = 'Nome Completo;Documento;E-mail;Telefone;Quadra/Bloco;Lote/Apto;Vínculo;Data de Nascimento\nCarlos Exemplo;12345678900;carlos@email.com;11988887777;Quadra A;Lote 12;proprietario;15/05/1985';
      const blob = new Blob(['\ufeff' + headers], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'template_importacao_moradores.csv';
      link.click();
    }
  }

  // Modal de Exportação com Controle e Auditoria LGPD
  readonly showExportModal = signal(false);
  readonly exportMascarar = signal(true);
  readonly exportFinalidade = signal('Atualização cadastral interna');
  readonly exporting = signal(false);

  abrirModalExportar() {
    // Fora do síndico a API força a máscara de qualquer jeito; a tela trava o checkbox para não prometer o contrário.
    this.exportMascarar.set(true);
    this.exportFinalidade.set('Atualização cadastral interna');
    this.showExportModal.set(true);
  }

  fecharModalExportar() {
    this.showExportModal.set(false);
  }

  exportarPlanilha() {
    if (!this.podeGerenciarMoradores) return;
    this.abrirModalExportar();
  }

  confirmarExportar() {
    this.exporting.set(true);
    this.api.exportExcel({
      mascarar: this.souSindico ? this.exportMascarar() : true,
      finalidade: this.exportFinalidade(),
    }).subscribe({
      next: (res) => {
        this.exporting.set(false);
        this.showExportModal.set(false);
        const link = document.createElement('a');
        link.href = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${res.base64}`;
        link.download = res.filename || 'moradores.xlsx';
        link.click();
        this.toast.success('Planilha exportada com sucesso e evento registrado em auditoria.');
      },
      error: () => {
        this.exporting.set(false);
        this.toast.error('Erro ao exportar planilha');
      },
    });
  }

  onFileSelected(event: any) {
    const file = event.target?.files[0];
    if (!file) return;
    this.bulkStatus.set('reading');
    const reader = new FileReader();
    reader.onload = (e: any) => {
      try {
        const data = e.target.result;
        const linhas: any[] = [];
        if (file.name.endsWith('.csv')) {
          const text = new TextDecoder().decode(data);
          const rows = text.split('\n').map(r => r.trim()).filter(r => r);
          if (rows.length > 0) {
            const header = rows[0];
            const separator = (header.split(';').length > header.split(',').length) ? ';' : ',';
            for (let i = 1; i < rows.length; i++) {
              const cols = rows[i].split(separator).map(c => c.replace(/^"|"$/g, '').trim());
              if (cols[0]) {
                linhas.push({
                  nome: cols[0],
                  documento: cols[1] || '',
                  email: cols[2] || '',
                  telefone: cols[3] || '',
                  quadra: cols[4] || '',
                  lote: cols[5] || '',
                  tipo: cols[6] || '',
                  data_nascimento: dataNascimentoDaPlanilha(cols[7]),
                  // Sem e-mail não há conta a criar; sem a data, o morador entra sem acesso ao app.
                  sendCredentials: !!(cols[2] || '').trim() && temDataNascimento(dataNascimentoDaPlanilha(cols[7])),
                });
              }
            }
          }
        } else {
          try {
            const xlsx = require('xlsx');
            const wb = xlsx.read(data, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const json: any[] = xlsx.utils.sheet_to_json(ws);
            json.forEach(row => {
              const nome = row['Nome Completo'] || row['Nome'] || row['nome'];
              if (nome) {
                const dataNasc =
                  row['Data de Nascimento'] ||
                  row['Data Nascimento'] ||
                  row['Nascimento'] ||
                  row['Dt Nascimento'] ||
                  row['Data Nasc'] ||
                  row['data_nascimento'] ||
                  '';
                // Célula de data do Excel chega como número de série: vira AAAA-MM-DD aqui.
                const dataIso = dataNascimentoDaPlanilha(dataNasc);
                linhas.push({
                  nome,
                  documento: row['Documento'] || row['CPF'] || '',
                  email: row['E-mail'] || row['Email'] || row['email'] || '',
                  telefone: row['Telefone'] || row['Phone'] || '',
                  quadra: row['Quadra/Bloco'] || row['Quadra'] || row['Bloco'] || '',
                  lote: row['Lote/Apto'] || row['Lote'] || row['Apto'] || '',
                  tipo: row['Vínculo'] || row['Tipo'] || '',
                  data_nascimento: dataIso,
                  sendCredentials: !!String(row['E-mail'] || row['Email'] || row['email'] || '').trim() && temDataNascimento(dataIso),
                });
              }
            });
          } catch {
            this.toast.warning('Para arquivos .xlsx nativos, por favor converta para .csv ou baixe nosso template em CSV padronizado.');
            this.bulkStatus.set('idle');
            return;
          }
        }
        // Sem vinculo valido nao ha padrao (define quem vota em pauta de proprietarios):
        // qualquer linha sem vinculo reconhecido bloqueia a importacao e e listada.
        const { validas, erros } = validarVinculosDaPlanilha(linhas);
        this.bulkErrosVinculo.set(erros);
        if (erros.length) {
          this.bulkLinhas.set([]);
          this.bulkStatus.set('ready');
          return;
        }
        this.bulkLinhas.set(validas);
        this.bulkStatus.set('ready');
      } catch {
        this.toast.error('Erro ao decodificar a planilha.');
        this.bulkStatus.set('idle');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  confirmBulkImport() {
    const list = this.bulkLinhas();
    if (!list.length) return;
    this.bulkStatus.set('uploading');
    this.api.importBulk(list).subscribe({
      next: (res) => {
        this.bulkStatus.set('done');
        this.bulkResult.set(res);
        this.carregar();
      },
      error: (e) => {
        this.toast.error(e?.error?.message ?? e?.message ?? 'Erro ao importar em lote');
        this.bulkStatus.set('ready');
      },
    });
  }

  fecharBulkModal() {
    this.showBulkModal = false;
    this.bulkLinhas.set([]);
    this.bulkErrosVinculo.set([]);
    this.bulkStatus.set('idle');
    this.bulkResult.set({});
  }
}
