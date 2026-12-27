import { ChangeDetectorRef, Component, OnInit, OnDestroy, computed, inject, signal, effect, untracked } from '@angular/core';
import { rotuloTipoPessoa } from '../shared/rotulos-pessoa.util';
import { UnidadeLabelPipe } from '../shared/unidade-label.pipe';
import { Observable, defer, switchMap, tap } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import {
  VisitantesService,
  VisitanteDetalhes,
  PessoaEncontrada,
  Pessoa,
  ApartamentoVisitado,
  AUTORIZACAO_EXPIRACAO_MS,
  AUTORIZACAO_SEM_RESPOSTA_MS,
} from './visitantes.service';
import { ApartamentosApi, Apartamento } from '../apartamentos/apartamentos.service';
import { CreateVisitante, Visitante } from './visitante.model';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';
import { InputMaskDirective } from '../shared/input-mask.directive';
import { FacialCaptureComponent } from '../shared/facial-capture.component';
import { fecharComEsc } from '../shared/fechar-com-esc';
import { ResumoVisitanteComponent } from '../ajuda-porteiro/resumo-visitante.component';
import { DetalheVisitanteFocoComponent } from './detalhe-visitante-foco.component';
import { type DetalheFoco, resumoMetodo } from './detalhe-visitante.util';
import { facialSincronizado } from './facial-sincronizado.util';
import { casaUnidade, normalizarBusca } from '../shared/busca-unidade';
import { SeletorApartamentoComponent } from '../shared/seletor-apartamento.component';
import { compressImage } from '../shared/image-compress.util';
import { GuiaRostoComponent } from '../shared/rosto-guia/guia-rosto.component';
import { confirmarUsoDaFoto } from '../shared/rosto-guia/confirmar-foto';
import { aceitarFotoDeUpload } from '../shared/rosto-guia/aceitar-foto-upload';
import { DETECTOR_ROSTO, dicaDaImagem } from '../shared/rosto-guia/detector-rosto';
import { DicaRosto } from '../shared/rosto-guia/dica-rosto';
import { RealtimeService } from '../shared/realtime.service';
import { MaskDocPipe, documentoParaEnvio } from '../shared/mask-doc.pipe';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { ArrastavelDirective } from '../shared/arrastavel.directive';
import { BlocoLabelPipe } from '../shared/bloco-label.pipe';
import { AuthService } from '../auth/auth.service';
import { erroDocumento } from '../shared/documento.util';
import { ServerClockService } from '../core/server-clock.service';
import { formatarSaoPauloLocal, instanteSaoPaulo } from '../core/sao-paulo-time';
import {
  autorizacaoExpirada as autorizacaoExpiradaUtil,
  janelaEncerrada as janelaEncerradaUtil,
  seloPin as seloPinUtil,
  statusVisitante,
  StatusVisitante,
  VisitaParaStatus,
} from '../core/status-visitante.util';
import { rotuloStatusVisita, RotuloStatusVisita, TomStatusVisita } from './rotulo-status-visita.util';
import { FotoVereditoComponent } from '../shared/foto-veredito.component';
import { LerDocumentoComponent } from '../shared/ler-documento.component';
import { LerPrestadorComponent } from '../shared/ler-prestador.component';
import { aplicarLeituraPrestador, type LeituraPrestador } from '../shared/ler-prestador.util';
import {
  aplicarLeituraDocumento,
  resumoLeitura,
  TEXTO_DIVERGE_DOCUMENTO,
  TEXTO_LIDO_DOCUMENTO,
  TEXTO_LIDO_DOCUMENTO_BAIXA,
  type CampoForm,
  type RespostaLeituraDocumento,
} from '../shared/leitura-documento.util';
import { avisoVisitaDeUmDia, ComDiasSemana, ehVisitaRecorrente } from './recorrencia-visita.util';

@Component({
  selector: 'app-visitantes-page',
  standalone: true,
  imports: [CommonModule, FormsModule, InputMaskDirective, RouterLink, FacialCaptureComponent, SeletorApartamentoComponent, MaskDocPipe, SlideIndicatorDirective, ArrastavelDirective, BlocoLabelPipe, UnidadeLabelPipe, DetalheVisitanteFocoComponent, ResumoVisitanteComponent, FotoVereditoComponent, LerDocumentoComponent, LerPrestadorComponent, GuiaRostoComponent],
  templateUrl: './visitantes-page.component.html',
  styleUrl: './visitantes-page.component.css',
})
export class VisitantesPageComponent implements OnInit, OnDestroy {
  private service = inject(VisitantesService);
  private aptApi = inject(ApartamentosApi);
  private confirm = inject(ConfirmService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private sanitizer = inject(DomSanitizer);
  private realtime = inject(RealtimeService);
  private auth = inject(AuthService);
  private relogio = inject(ServerClockService);
  private cdr = inject(ChangeDetectorRef);

  readonly consentimentoBiometria = signal(false);
  /** So grava consentimento se o operador mexeu na caixa (nunca sobrescreve um aceite anterior com "nao"). */
  readonly consentimentoTocado = signal(false);
  /** O operador confirmou salvar sem "Liberado até" (acesso permanente). */
  private semPrazoConfirmado = false;
  /** Nome (normalizado) que o operador já disse não ser duplicado: o Salvar não pergunta de novo. */
  private duplicadoIgnorado: string | null = null;

  /** Campo do cadastro com erro (destacado, com a mensagem ao lado do campo). */
  readonly erroCampo = signal<{ campo: 'nome' | 'apto' | 'doc'; msg: string } | null>(null);

  /** Primeiro erro na ordem dos campos: nome, apartamento, documento. */
  private validarCampos(): { campo: 'nome' | 'apto' | 'doc'; msg: string } | null {
    const editandoPessoa = !!(this.editingId && this.editandoIdentidade());
    const novaPara = !!this.novaVisitaPara();
    if (!novaPara && !this.novo.nome?.trim()) {
      return { campo: 'nome', msg: editandoPessoa ? 'Informe o nome da pessoa.' : 'Informe o nome completo.' };
    }
    if (!editandoPessoa && !this.novo.id_apartamento) {
      return { campo: 'apto', msg: novaPara ? 'Selecione o apartamento da visita.' : 'Selecione o apartamento de destino.' };
    }
    const erroDoc = erroDocumento(this.novo.doc_identificacao);
    return erroDoc ? { campo: 'doc', msg: erroDoc } : null;
  }

  /** Leva o foco ao campo com erro (depois da renderização do destaque). */
  private focarCampo(campo: string) {
    setTimeout(() => {
      try {
        (document.querySelector(`[data-campo="${campo}"]`) as HTMLElement | null)?.focus();
      } catch {
        /* sem DOM */
      }
    });
  }

  /** Pessoa já listada com o mesmo nome (sem acento/caixa/espaços extras). */
  private pessoaComMesmoNome(nome: string | null | undefined): Pessoa | null {
    const alvo = normalizarBusca(nome);
    if (!alvo) return null;
    return this.pessoas().find((p) => normalizarBusca(p.nome) === alvo) ?? null;
  }

  readonly isPorteiro = computed(() => {
    const info = this.auth.porteiroInfo();
    return !!info?.turno && info.turno !== 'Síndico';
  });

  constructor() {
    // Esc fecha uma camada por vez: câmera/foto por cima do drawer fecham antes dele.
    fecharComEsc(() => this.showForm, () => this.cancelarForm());
    fecharComEsc(() => !!this.detalheFoco(), () => this.voltarFoco(), 6);
    fecharComEsc(() => !!this.detalhesLoading() || !!this.detalhesData() || !!this.detalhesError(), () => this.fecharDetalhes(), 5);
    fecharComEsc(() => !!this.solicitarModalPessoa(), () => this.fecharSolicitar(), 5);
    fecharComEsc(() => !!this.entradaModalPessoa(), () => this.fecharEntradaModal(), 5);
    fecharComEsc(() => this.authModalPessoaId() != null, () => this.fecharAuthModal(), 5);
    fecharComEsc(() => this.showValidationModal(), () => this.fecharValidador(), 5);
    fecharComEsc(() => !!this.fotoAmpliadaUrl(), () => this.fecharAmpliarFoto(), 8);
    fecharComEsc(() => !!this.activeCamera(), () => this.fecharCamera(), 10);
    effect(() => {
      this.viewFilter();
      const termo = this.search();
      untracked(() => {
        this.pagina.set(1);
        this.agendarBuscaServidor(termo);
      });
    });
  }

  /** Quantos dígitos o termo precisa ter para a busca ir ao servidor (a lista só mostra os 4 finais do CPF). */
  private static readonly MIN_DIGITOS_BUSCA = 3;
  private static readonly DEBOUNCE_BUSCA_MS = 300;
  private buscaServidorTimer: ReturnType<typeof setTimeout> | null = null;
  /** Pessoas que o servidor achou para o termo digitado (por dígitos do documento); somam-se ao filtro local. */
  readonly buscaServidor = signal<{ termo: string; pessoas: Pessoa[] }>({ termo: '', pessoas: [] });

  private agendarBuscaServidor(termo: string) {
    if (this.buscaServidorTimer) clearTimeout(this.buscaServidorTimer);
    this.buscaServidorTimer = null;
    const t = termo.trim();
    const digitos = t.replace(/\D/g, '');
    if (digitos.length < VisitantesPageComponent.MIN_DIGITOS_BUSCA) {
      if (this.buscaServidor().pessoas.length) this.buscaServidor.set({ termo: '', pessoas: [] });
      return;
    }
    this.buscaServidorTimer = setTimeout(() => {
      this.buscaServidorTimer = null;
      this.service.listarPessoas(t).subscribe({
        // Resposta atrasada de um termo que o operador já trocou não vale.
        next: (pessoas) => {
          if (this.search().trim() === t) this.buscaServidor.set({ termo: t, pessoas });
        },
        // Sem o servidor, fica o filtro local (nome e 4 finais do documento).
        error: () => undefined,
      });
    }, VisitantesPageComponent.DEBOUNCE_BUSCA_MS);
  }

  // Modo da página: 'visitante' (default) ou 'prestador' (mesma UI, filtrada por
  // is_prestador=1; cadastro nasce is_prestador=1). Lido de route.data.
  readonly modo = signal<'visitante' | 'prestador'>('visitante');
  readonly isPrestadorModo = computed(() => this.modo() === 'prestador');

  // Lista agregada por pessoa (1 pessoa = 1 linha). Fonte da página /visitantes.
  readonly pessoas = signal<Pessoa[]>([]);
  readonly apartamentos = signal<Apartamento[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  // Erros de quem está com a gaveta (cadastro) ou um modal aberto: o `error`
  // da página fica atrás do scrim e o porteiro não via nada.
  readonly erroForm = signal<string | null>(null);
  readonly erroModal = signal<string | null>(null);
  // Ação da janela de autorização (Liberar) ainda sem resposta: os botões da
  // janela ficam desabilitados — o duplo clique mandava duas liberações.
  readonly acaoModalEmAndamento = signal(false);
  // Pessoa (chavePessoa) cujo último pedido não chegou a ninguém da unidade
  // (sem app, sem token ou aviso desligado): a janela manda interfonar.
  readonly pedidoSemAviso = signal<number | null>(null);
  readonly search = signal('');
  readonly viewFilter = signal<'todos' | 'ativos' | 'liberados' | 'historico'>('todos');
  readonly pinsRevelados = signal<Set<number>>(new Set());
  /**
   * Documentos revelados pelo olho da lista (chavePessoa → valor cheio). A lista vem
   * mascarada da API: revelar pede o valor à rota auditada; esconder só tira daqui.
   */
  readonly docsRevelados = signal<Map<number, string>>(new Map());
  /** Chave da pessoa no modal de detalhes: `id` ali é o da visita; o olho pede pela Pessoa. */
  chaveDetalhe(v: { id: number; id_pessoa?: number | null }): number {
    return v.id_pessoa ?? v.id;
  }

  readonly showValidationModal = signal(false);

  // Portaria remota: modal de seleção de apartamento ao solicitar.
  readonly solicitarModalPessoa = signal<Pessoa | null>(null);
  readonly solicitarAptoId = signal<number | null>(null);

  // Portaria remota: janela "ao vivo" do pedido de autorização.
  // Guarda a CHAVE DA PESSOA (chavePessoa), não o id da linha: o id da linha
  // é o da visita principal e muda quando Solicitar/Liberar abre uma visita
  // nova — o modal fechava sozinho no primeiro recarregamento.
  readonly authModalPessoaId = signal<number | null>(null);
  readonly authModalPessoa = computed(() => {
    const chave = this.authModalPessoaId();
    if (chave == null) return null;
    return this.pessoas().find((p) => this.chavePessoa(p) === chave) ?? null;
  });

  /** Identidade estável da pessoa: `id_pessoa` (Pessoas/Visitas) ou `id` (legado). */
  chavePessoa(v: Visitante | Pessoa): number {
    return (v as Pessoa).id_pessoa ?? (v.id as number);
  }

  // Modal de registro de entrada com abas/seleção de apartamento liberado
  readonly entradaModalPessoa = signal<Pessoa | null>(null);
  readonly entradaModalAptoSelecionado = signal<ApartamentoVisitado | null>(null);
  readonly entradaSalvando = signal(false);
  // Nova janela da visita quando a autorização do morador venceu (formato do
  // input datetime-local, igual ao do cadastro de "Nova Visita").
  readonly entradaJanelaInicio = signal('');
  readonly entradaJanelaFim = signal('');
  readonly entradaPrecisaNovaJanela = computed(
    () => !!this.entradaModalAptoSelecionado()?.autorizacao_expirada,
  );
  readonly pinCode = signal('');
  readonly validationResult = signal<any | null>(null);
  readonly validationError = signal<string | null>(null);
  readonly validating = signal(false);
  readonly checkingIn = signal(false);

  // Câmera ativa para foto de pessoa ou de documento
  readonly activeCamera = signal<'pessoa' | 'documento' | 'cracha' | null>(null);
  /** Última dica do guia na webcam (só foto de rosto); null = sem detector. */
  dicaWebcam: DicaRosto | null = null;
  private readonly carregarDetector = inject(DETECTOR_ROSTO);
  private readonly analisarFoto = (d: string) => dicaDaImagem(d, this.carregarDetector);
  private videoStream: MediaStream | null = null;

  // Imagens capturadas (Base64 ou URL)
  readonly fotoPessoaBase64 = signal<string | null>(null);
  readonly fotoDocumentoBase64 = signal<string | null>(null);

  // Leitura do documento pela IA ("Ler documento"): o que veio do documento, com que confiança,
  // e o que diverge do digitado. Cada campo sai do set quando o porteiro o edita.
  readonly camposLidos = signal<ReadonlySet<CampoForm>>(new Set());
  readonly camposBaixa = signal<ReadonlySet<CampoForm>>(new Set());
  readonly camposDivergentes = signal<ReadonlySet<CampoForm>>(new Set());
  readonly resumoDocumento = signal<string | null>(null);
  readonly textoLidoDoc = TEXTO_LIDO_DOCUMENTO;
  readonly textoLidoDocBaixa = TEXTO_LIDO_DOCUMENTO_BAIXA;
  readonly textoDivergeDoc = TEXTO_DIVERGE_DOCUMENTO;

  /** Preenche só nome e CPF vazios; o que o porteiro digitou fica e ganha o aviso de divergência. */
  aoLerDocumento(r: RespostaLeituraDocumento): void {
    const res = aplicarLeituraDocumento(
      { nome: this.novo.nome, documento: this.novo.doc_identificacao },
      ['nome', 'documento'],
      r,
    );
    if (res.valores.nome) this.novo.nome = res.valores.nome;
    if (res.valores.documento) this.novo.doc_identificacao = res.valores.documento;
    this.camposLidos.set(new Set(res.preenchidos));
    this.camposBaixa.set(new Set(res.baixaConfianca));
    this.camposDivergentes.set(new Set(res.divergentes));
    this.resumoDocumento.set(resumoLeitura(res));
    // A mesma conferência do blur do campo: o card "já cadastrado" aparece se o CPF lido já existe.
    if (res.valores.documento) this.verificarPessoaExistente();
    this.cdr.markForCheck();
  }

  /** O porteiro editou o campo: ele deixa de ser "lido do documento". */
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

  // Crachá ou ordem de serviço: a foto serve só para a leitura, não vai para o cadastro.
  readonly fotoCracha = signal<string | null>(null);
  readonly resumoCracha = signal<string | null>(null);

  /** Preenche só o vazio: nome, serviço, empresa e unidade. */
  aoLerPrestador(l: LeituraPrestador): void {
    const r = aplicarLeituraPrestador(
      { nome: this.novo.nome, categorias: this.categoriasSelecionadas(), ...(!(this.editingId && this.editandoIdentidade()) && { idApartamento: this.novo.id_apartamento || 0 }) },
      l,
      this.categoriasPredefinidas,
      this.apartamentos(),
    );
    if (r.nome) this.novo.nome = r.nome;
    if (r.idApartamento) this.novo.id_apartamento = r.idApartamento;
    this.categoriasSelecionadas.set(r.categorias);
    this.resumoCracha.set(r.resumo);
    this.fotoCracha.set(null);
    this.cdr.markForCheck();
  }

  private limparLeituraDocumento(): void {
    this.fotoCracha.set(null);
    this.resumoCracha.set(null);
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

  // Modal de detalhes do visitante (timeline, stats, apartamentos)
  readonly detalhesData = signal<VisitanteDetalhes | null>(null);
  /** 14/12: o card "Método" pela linha do tempo — facial, PIN e interfone (portaria virtual, porteiro, morador). */
  readonly metodosDoDetalhe = computed(() => resumoMetodo(this.detalhesData()?.timeline ?? []));
  /** 14/12: selo "Facial sincronizado" só com foto de rosto E status synced (o synced fica após remover o rosto). */
  protected readonly facialSincronizado = facialSincronizado;
  readonly detalhesLoading = signal(false);
  readonly detalhesError = signal<string | null>(null);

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

  // Lookup de pessoa existente no formulário (mesmo doc)
  readonly pessoaEncontrada = signal<PessoaEncontrada | null>(null);

  readonly categoriasSelecionadas = signal<Set<string>>(new Set());
  readonly categoriasPredefinidas = [
    'Elétrica',
    'Hidráulica',
    'Reformas',
    'Pintura',
    'Jardinagem',
    'Limpeza',
    'Segurança',
    'Marcenaria',
    'Ar Condicionado',
    'Chaveiro'
  ];

  readonly categoriasCustomSelecionadas = computed(() => {
    return Array.from(this.categoriasSelecionadas()).filter(
      (c) => !this.categoriasPredefinidas.includes(c)
    );
  });

  readonly diasSemanaOrdem: { key: string; abrev: string; nome: string }[] = [
    { key: 'seg', abrev: 'S', nome: 'Segunda' },
    { key: 'ter', abrev: 'T', nome: 'Terça' },
    { key: 'qua', abrev: 'Q', nome: 'Quarta' },
    { key: 'qui', abrev: 'Q', nome: 'Quinta' },
    { key: 'sex', abrev: 'S', nome: 'Sexta' },
    { key: 'sab', abrev: 'S', nome: 'Sábado' },
    { key: 'dom', abrev: 'D', nome: 'Domingo' },
  ];

  diasSemanaSelecionados(): string[] {
    return (this.novo.dias_semana ?? '').split(',').filter(Boolean);
  }

  isDiaSelecionado(dia: string): boolean {
    return this.diasSemanaSelecionados().includes(dia);
  }

  toggleDiaSemana(dia: string) {
    const selecionados = this.diasSemanaSelecionados();
    if (selecionados.includes(dia)) {
      this.novo.dias_semana = selecionados.filter((d) => d !== dia).join(',');
    } else {
      this.novo.dias_semana = [...selecionados, dia].join(',');
    }
    this.ajustarTerminoRecorrente(selecionados.length > 0);
  }

  /**
   * Dica perto do "Liberado até" quando o término padrão de 4 h foi limpo ao
   * marcar dias da semana (acesso recorrente).
   */
  readonly dicaRecorrente = signal<string | null>(null);

  /**
   * A API trata a janela como ABSOLUTA e os dias só restringem dentro dela:
   * prestador "Segunda a Sexta" com o término padrão (agora + 4 h) valia só
   * 4 h num dia. Ao marcar o 1º dia com o término ainda no padrão (não
   * editado), o término vai para daqui a 30 dias — padrão FINITO: acesso sem
   * data para acabar só por escolha explícita do operador (campo em branco).
   */
  private ajustarTerminoRecorrente(jaTinhaDias: boolean) {
    if (jaTinhaDias || !this.diasSemanaSelecionados().length) return;
    const fim = this.novo.data_hora_termino;
    if (!fim || fim !== this.terminoPadrao) return;
    this.novo.data_hora_termino = this.terminoPadrao = this.localDateTime(24 * 30);
    this.dicaRecorrente.set(
      'Acesso recorrente: o "Liberado até" foi para daqui a 30 dias. Ajuste até quando vale o acesso (ou deixe em branco: recorrente vale 1 ano; visita de um dia vale até o fim do dia).',
    );
  }

  aplicarPresetDias(preset: 'semana' | 'fim-semana' | 'todos' | 'nenhum') {
    const jaTinhaDias = this.diasSemanaSelecionados().length > 0;
    this.aplicarPresetDiasSemAjuste(preset);
    this.ajustarTerminoRecorrente(jaTinhaDias);
  }

  private aplicarPresetDiasSemAjuste(preset: 'semana' | 'fim-semana' | 'todos' | 'nenhum') {
    if (preset === 'semana') {
      this.novo.dias_semana = 'seg,ter,qua,qui,sex';
    } else if (preset === 'fim-semana') {
      this.novo.dias_semana = 'sab,dom';
    } else if (preset === 'todos') {
      this.novo.dias_semana = 'seg,ter,qua,qui,sex,sab,dom';
    } else {
      this.novo.dias_semana = '';
    }
  }

  toggleCategoriaSelecionada(cat: string) {
    const current = new Set(this.categoriasSelecionadas());
    if (current.has(cat)) {
      current.delete(cat);
    } else {
      current.add(cat);
    }
    this.categoriasSelecionadas.set(current);
  }

  adicionarCustomCategoria(val: string) {
    const clean = val.trim();
    if (!clean) return;
    const formatted = clean.charAt(0).toUpperCase() + clean.slice(1);
    const current = new Set(this.categoriasSelecionadas());
    current.add(formatted);
    this.categoriasSelecionadas.set(current);
  }

  formatarDiasSemanaExtenso(diasStr: string | null | undefined): string {
    if (!diasStr) return 'Nenhum dia permitido';
    const dias = diasStr.split(',').filter(Boolean);
    if (dias.length === 7) return 'Todos os dias';
    if (dias.length === 5 && !dias.includes('sab') && !dias.includes('dom')) return 'Segunda a Sexta';
    if (dias.length === 2 && dias.includes('sab') && dias.includes('dom')) return 'Finais de semana';
    
    const mapa: { [key: string]: string } = {
      seg: 'Seg',
      ter: 'Ter',
      qua: 'Qua',
      qui: 'Qui',
      sex: 'Sex',
      sab: 'Sáb',
      dom: 'Dom'
    };
    return dias.map((d) => mapa[d] || d).join(', ');
  }

  /**
   * "Recorrente" só quando a visita vale por mais de um dia (ehVisitaRecorrente): a visita de hoje
   * do interfone tem o dia de hoje em `dias_semana` só para sobreviver à saída até 23:59.
   */
  tipoPessoa(pessoa: Pick<Pessoa, 'is_prestador'> & ComDiasSemana): string {
    if (pessoa.is_prestador === 1) return rotuloTipoPessoa('prestador');
    return ehVisitaRecorrente(pessoa) ? `${rotuloTipoPessoa('visitante')} recorrente` : rotuloTipoPessoa('visitante');
  }

  /** `dias_semana` para exibir como recorrência; null na visita de um dia só (ou sem dias). */
  diasRecorrentes(p: ComDiasSemana | null | undefined): string | null {
    return p && ehVisitaRecorrente(p) ? (p.dias_semana ?? null) : null;
  }

  /** "Visita de hoje (até 23:59) — sem recorrência" para a visita de um dia com dias gravados. */
  avisoDiasDeUmDia(p: ComDiasSemana | null | undefined): string | null {
    return p ? avisoVisitaDeUmDia(p, this.agoraMs()) : null;
  }

  /**
   * Aviso no seletor de dias do "Editar pessoa" quando a visita é de um dia só: o seletor abre
   * sem dias marcados e, sem o operador mexer, o save não envia `dias_semana` (o gravado fica —
   * é ele que mantém a liberação na saída até 23:59). Marcou dias: vale como recorrência.
   */
  private readonly avisoUmDiaAoAbrir = signal<string | null>(null);
  avisoVisitaUmDia(): string | null {
    return this.diasSemanaSelecionados().length ? null : this.avisoUmDiaAoAbrir();
  }

  // Modos do formulário:
  //   - editandoIdentidade=true: alterando dados da pessoa (nome/foto/doc)
  //     -> salva via atualizarPessoa(), reflete em TODAS as visitas
  //   - novaVisitaPara != null: cadastrando uma nova visita pra pessoa
  //     que já existe -> form curto (só apto + validade), salva via
  //     novaVisitaPessoa()
  //   - ambos false e editingId=null: cadastro de pessoa nova
  readonly editandoIdentidade = signal(false);
  readonly novaVisitaPara = signal<Pessoa | null>(null);

  /**
   * Ao sair do campo "documento", busca se já há cadastro anterior dessa
   * pessoa no condomínio. Se houver, mostra um banner sugerindo reutilizar
   * foto/face_id. (O backend já reutiliza automaticamente quando o operador
   * não envia foto — esse banner é só feedback visual.)
   */
  verificarPessoaExistente() {
    const doc = (this.novo.doc_identificacao ?? '').trim();
    if (!doc || doc.length < 3) {
      this.pessoaEncontrada.set(null);
      return;
    }
    // Não busca se estiver editando (já é o registro principal), na Nova visita (a pessoa já
    // é conhecida) nem com o documento mascarado da lista (iria ao servidor como termo).
    if (this.editingId || this.novaVisitaPara() || doc.includes('*')) {
      this.pessoaEncontrada.set(null);
      return;
    }
    this.service.buscarPessoa(doc).subscribe({
      next: (p) => this.pessoaEncontrada.set(p ?? null),
      error: () => this.pessoaEncontrada.set(null),
    });
  }

  /**
   * Copia foto/nome da pessoa encontrada para o formulário atual.
   * Útil quando o operador quer pré-preencher visualmente antes de salvar.
   */
  reutilizarPessoa(p: PessoaEncontrada) {
    if (p.nome && !this.novo.nome) {
      this.novo.nome = p.nome;
    }
    if (p.foto_pessoa) {
      this.novo.foto_pessoa = p.foto_pessoa;
      this.fotoPessoaBase64.set(p.foto_pessoa);
    }
    if (p.foto_documento) {
      this.novo.foto_documento = p.foto_documento;
      this.fotoDocumentoBase64.set(p.foto_documento);
    }
  }

  /**
   * A pessoa tem alguma visita? Sem visita, o `id` da linha é o id da PESSOA
   * e as ações de visita (detalhes, entrada, solicitar) acertariam a visita de
   * outra pessoa — a linha só oferece Nova Visita, Editar e Remover.
   */
  temVisita(v: Visitante | Pessoa): boolean {
    const total = (v as Pessoa).totalVisitas;
    return total === undefined || total > 0;
  }

  /**
   * Linha da lista clicada para abrir o detalhe. O objeto do detalhe (API) não
   * traz auth_status/liberado/pedido_expirado; o status do cabeçalho e do selo
   * "Visita Atual" sai desta linha, pela mesma regra da lista.
   */
  readonly detalhesLinha = signal<Visitante | Pessoa | null>(null);

  /** Sub-tela aberta por um card do modal de detalhes (null = ficha completa). */
  readonly detalheFoco = signal<DetalheFoco | null>(null);
  abrirFoco(f: DetalheFoco): void {
    this.detalheFoco.set(f);
  }
  voltarFoco(): void {
    this.detalheFoco.set(null);
  }

  /** Dias permitidos como texto para a sub-tela; null = sem restrição (a sub-tela mostra "Todos os dias"). */
  diasPermitidosTexto(v: ComDiasSemana | null | undefined): string | null {
    const aviso = this.avisoDiasDeUmDia(v);
    if (aviso) return aviso;
    const dias = this.diasRecorrentes(v);
    return dias ? this.formatarDiasSemanaExtenso(dias) || null : null;
  }

  abrirDetalhes(v: Visitante | Pessoa) {
    if (!this.temVisita(v) || v.id == null) return;
    const idVisita = v.id;
    this.detalheFoco.set(null);
    this.detalhesLinha.set(v);
    this.detalhesData.set(null);
    this.detalhesError.set(null);
    this.detalhesLoading.set(true);
    this.service.detalhes(idVisita).subscribe({
      next: (d) => {
        this.detalhesData.set(d);
        this.detalhesLoading.set(false);
      },
      error: (err) => {
        this.detalhesLoading.set(false);
        this.detalhesError.set(err?.error?.message ?? 'Falha ao carregar detalhes do visitante.');
      },
    });
  }

  fecharDetalhes() {
    this.detalheFoco.set(null);
    this.detalhesLinha.set(null);
    this.detalhesData.set(null);
    this.detalhesError.set(null);
    this.detalhesLoading.set(false);
  }

  formatarPermanencia(ms: number | null): string {
    if (ms == null || ms <= 0) return '—';
    const minutos = Math.floor(ms / 60000);
    if (minutos < 60) return `${minutos} min`;
    const horas = Math.floor(minutos / 60);
    const restoMin = minutos % 60;
    if (horas < 24) return `${horas}h ${restoMin}min`;
    const dias = Math.floor(horas / 24);
    const restoHoras = horas % 24;
    return `${dias}d ${restoHoras}h`;
  }

  /** Formata data ISO para exibição amigável ("Hoje às 14:11", "Amanhã às 14:11" ou "11 de Set às 14:11") */
  formatarDataExtensoAmigavel(dataIso: string | null | undefined): string {
    if (!dataIso) return '—';
    const ms = new Date(dataIso).getTime();
    if (isNaN(ms)) return '—';

    // Dia e hora em Brasilia (relogio do servidor), nao no fuso do navegador.
    const local = formatarSaoPauloLocal(ms); // AAAA-MM-DDTHH:mm
    const diaDe = (m: number) => formatarSaoPauloLocal(m).slice(0, 10);
    const agora = this.agoraMs();
    const hora = local.slice(11, 16);
    const dia0 = local.slice(0, 10);

    if (dia0 === diaDe(agora)) {
      return `Hoje às ${hora}`;
    }
    if (dia0 === diaDe(agora + 24 * 3600_000)) {
      return `Amanhã às ${hora}`;
    }
    if (dia0 === diaDe(agora - 24 * 3600_000)) {
      return `Ontem às ${hora}`;
    }

    const dia = local.slice(8, 10);
    const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const mes = meses[Number(local.slice(5, 7)) - 1];
    const ano = local.slice(0, 4) !== diaDe(agora).slice(0, 4) ? `/${local.slice(0, 4)}` : '';
    return `${dia} de ${mes}${ano} às ${hora}`;
  }

  /** Retorna o status de validade da janela de acesso com rótulo e classes Tailwind */
  statusJanelaAcesso(inicioIso?: string | null, fimIso?: string | null): {
    status: 'valido' | 'agendado' | 'expirado' | 'aberto' | 'sem_janela';
    label: string;
    cls: string;
  } {
    if (!inicioIso && !fimIso) {
      return { status: 'sem_janela', label: 'Sem restrição de data', cls: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300' };
    }
    const now = Date.now();
    const inicio = inicioIso ? new Date(inicioIso).getTime() : null;
    const fim = fimIso ? new Date(fimIso).getTime() : null;

    if (inicio && now < inicio) {
      return { status: 'agendado', label: 'Agendado para o futuro', cls: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40' };
    }
    if (fim && now > fim) {
      return { status: 'expirado', label: 'Janela Expirada', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200/60 dark:border-rose-800/40' };
    }
    if (inicio && fim) {
      return { status: 'valido', label: 'Janela Válida Agora', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/40' };
    }
    return { status: 'aberto', label: 'Acesso Liberado', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/40' };
  }

  readonly pagina = signal(1);
  readonly itensPorPagina = 20;

  readonly totalPaginas = computed(() => {
    const total = this.pessoasFiltradas().length;
    return Math.max(1, Math.ceil(total / this.itensPorPagina));
  });

  readonly visitantesPaginados = computed(() => {
    const list = this.pessoasFiltradas();
    const p = this.pagina();
    const start = (p - 1) * this.itensPorPagina;
    const end = start + this.itensPorPagina;
    return list.slice(start, end);
  });

  readonly exibindoInicio = computed(() => {
    if (this.pessoasFiltradas().length === 0) return 0;
    return (this.pagina() - 1) * this.itensPorPagina + 1;
  });

  readonly exibindoFim = computed(() => {
    return Math.min(this.pagina() * this.itensPorPagina, this.pessoasFiltradas().length);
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

  // Apenas VISITANTES (is_prestador=0). Prestadores com acesso ficam na aba
  // Base de KPIs e da lista, filtrada pelo MODO da página:
  // - 'visitante': só is_prestador=0 (prestadores ficam na aba Prestadores)
  // - 'prestador': só is_prestador=1 (mesma UI, voltada a prestadores)
  // O registro permanece na tabela em ambos os casos (acesso intacto).
  readonly visitantesPessoas = computed(() =>
    this.modo() === 'prestador'
      ? this.pessoas().filter((p) => p.is_prestador === 1)
      : this.pessoas().filter((p) => !p.is_prestador),
  );

  // KPIs do topo — agora contam PESSOAS únicas, não registros de visita.
  readonly visitantesAtivos = computed(() =>
    this.visitantesPessoas().filter((p) => this.categoriaKpi(p) === 'ativos'),
  );
  readonly visitantesLiberados = computed(() =>
    this.visitantesPessoas().filter((p) => this.categoriaKpi(p) === 'liberados'),
  );
  readonly visitantesHistorico = computed(() =>
    this.visitantesPessoas().filter((p) => this.categoriaKpi(p) === 'historico'),
  );
  readonly totalPessoas = computed(() => this.visitantesPessoas().length);
  /**
   * Lista de pessoas filtradas (1 pessoa = 1 linha). Renderizada na tabela.
   * Substitui o antigo visitantesFiltrados — agora a lista representa
   * identidades, não visitas.
   */
  readonly pessoasFiltradas = computed(() => {
    // Base já sem prestadores (eles aparecem na aba Prestadores). Quem o servidor achou pelo
    // documento e ainda não está na lista carregada entra junto (respeitando o modo da página).
    let list = this.visitantesPessoas();
    const achadosServidor = this.buscaServidor();
    const doServidor = new Set<number>();
    if (achadosServidor.termo && achadosServidor.termo === this.search().trim()) {
      const prestador = this.modo() === 'prestador';
      const presentes = new Set(list.map((p) => this.chavePessoa(p)));
      const extras: Pessoa[] = [];
      for (const p of achadosServidor.pessoas) {
        if (!!p.is_prestador !== prestador) continue;
        const chave = this.chavePessoa(p);
        doServidor.add(chave);
        if (!presentes.has(chave)) extras.push(p);
      }
      if (extras.length) list = [...list, ...extras];
    }

    // 1. Filtrar por status
    const f = this.viewFilter();
    if (f === 'ativos' || f === 'liberados' || f === 'historico') {
      list = list.filter((p) => this.categoriaKpi(p) === f);
    }

    // 2. Busca por nome, documento ou apartamento. Sem acento/caixa, documento
    // só pelos dígitos (aceita digitado com máscara) e palavras em qualquer
    // ordem ("bloco a 106" acha "106/Bloco A").
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const tokens = norm(this.search()).split(/[\s/·-]+/).filter(Boolean);
    if (tokens.length) {
      const digitosBusca = this.search().replace(/\D/g, '');
      list = list.filter((p) => {
        if (doServidor.has(this.chavePessoa(p))) return true;
        const doc = (p.doc_identificacao ?? '').replace(/\D/g, '');
        if (digitosBusca.length >= 3 && digitosBusca.length === this.search().replace(/[\s.\-/]/g, '').length && doc.includes(digitosBusca)) {
          return true;
        }
        // Unidade pela mesma busca das outras telas ("b104", "b 104", "Bloco B 104", "04").
        if ((p.apartamentosVisitados ?? []).some((a) => {
          const u = unidadeDoRotulo(a.label);
          return casaUnidade(this.search(), u.bloco, u.apto);
        })) {
          return true;
        }
        // No texto livre o rótulo vai sem "Bloco"/"Apto": senão "Ap" casava toda linha.
        const rotulos = (p.apartamentosVisitados ?? []).map((a) => (a.label ?? '').replace(/\b(bloco|apto)\b/gi, ' '));
        const alvo = norm([p.nome, p.doc_identificacao ?? '', ...rotulos].join(' '));
        return tokens.every((t) => alvo.includes(t));
      });
    }

    return list;
  });

  /**
   * @deprecated mantido para compatibilidade com templates antigos.
   * Use pessoasFiltradas.
   */
  readonly visitantesFiltrados = this.pessoasFiltradas;

  /** Término proposto pelo `estadoInicial` (agora + 4 h): "não editado" = igual a este. */
  private terminoPadrao: string | null = null;
  private inicioPadrao: string | null = null;
  /** O início ainda é o sugerido (agora): só então vale o aviso "Começa agora". */
  comecaAgora(): boolean {
    return !!this.novo.data_hora_inicio && this.novo.data_hora_inicio === this.inicioPadrao;
  }
  novo: CreateVisitante = this.estadoInicial();
  showForm = false;
  editingId: number | null = null;
  // Id da Pessoa a editar (endpoint atualizarPessoa) — separado de
  // `editingId` (id da Visita principal). Sem essa separação, editar
  // identidade usava o mesmo id ambíguo que `removerPessoa`.
  editingIdPessoa: number | null = null;
  readonly saving = signal(false);

  // Portaria remota: timer de polling enquanto há pedidos pendentes.
  private authPollTimer: ReturnType<typeof setInterval> | null = null;
  // Lista viva: entrada/saída pelo terminal não passa pelo pedido nem chega
  // sempre pelo WebSocket — recarrega em silêncio enquanto a aba está visível.
  private recargaTimer: ReturnType<typeof setInterval> | null = null;
  private static readonly RECARGA_MS = 20_000;
  // Ações (solicitar, entrada, baixa, liberar) ainda sem resposta: as recargas
  // automáticas esperam, para não sobrescrever o estado otimista da linha.
  private acoesEmAndamento = 0;

  /** Conta a requisição de ação enquanto ela não responde (antes do next/error de quem assina). */
  private acao<T>(obs$: Observable<T>): Observable<T> {
    return defer(() => {
      this.acoesEmAndamento++;
      let feito = false;
      const fim = () => {
        if (!feito) {
          feito = true;
          this.acoesEmAndamento--;
        }
      };
      return obs$.pipe(tap({ next: fim, error: fim, complete: fim, finalize: fim }));
    });
  }

  ngOnDestroy() {
    this.stopAuthPolling();
    if (this.buscaServidorTimer) clearTimeout(this.buscaServidorTimer);
    if (this.recargaTimer) clearInterval(this.recargaTimer);
    this.recargaTimer = null;
    this.tirarOuvintesRealtime?.();
    this.tirarOuvintesRealtime = null;
    this.realtime.disconnect();
  }

  ngOnInit() {
    // Define o modo da página a partir da rota (data: { modo: 'prestador' }).
    this.route.data.subscribe((d) => {
      this.modo.set(d['modo'] === 'prestador' ? 'prestador' : 'visitante');
    });
    this.carregar();
    this.startAuthPolling();
    this.recargaTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (this.loading() || this.acoesEmAndamento > 0) return;
      this.carregar(true);
    }, VisitantesPageComponent.RECARGA_MS);
    this.conectarRealtime();
    this.aptApi.list().subscribe({
      next: (data) => {
        data.sort((a, b) => {
          if (a.bloco === b.bloco) return a.apto.localeCompare(b.apto, 'pt', { numeric: true });
          return (a.bloco ?? '').localeCompare(b.bloco ?? '');
        });
        this.apartamentos.set(data);
      },
    });
    this.route.queryParams.subscribe((params) => {
      if (params['novo'] === 'true') {
        this.abrirNovo();
      }
      if (params['validar'] === 'true') {
        this.abrirValidador();
      }
      if (params['search']) {
        this.search.set(params['search']);
      }
      // "Ficha completa" do dashboard: abre o detalhe da visita assim que a lista chegar.
      if (params['ficha']) {
        this.pedirFicha(Number(params['ficha']));
      }
    });
  }

  /** Recarga da lista no ar: gatilhos que chegam enquanto ela não volta entram nela em vez de abrir outra. */
  private carregando = false;
  private depoisDaCarga: Array<(lista: Pessoa[]) => void> = [];
  /** Pedido não silencioso (veio de uma ação) com outra carga no ar: roda de novo ao fim, com dado posterior à ação. */
  private repetirCarga: { depois: Array<(lista: Pessoa[]) => void> } | null = null;

  /** Visita pedida por `?ficha=` (dashboard) esperando a lista; a lista já chegou alguma vez. */
  private fichaPedida: number | null = null;
  private listaCarregada = false;

  /** Abre o detalhe (a ficha) da pessoa desta visita; com a lista ainda a caminho, abre quando ela chegar. */
  pedirFicha(idVisita: number) {
    if (!Number.isInteger(idVisita) || idVisita <= 0) return;
    this.fichaPedida = idVisita;
    if (this.listaCarregada) this.abrirFichaPedida(this.pessoas());
  }

  private abrirFichaPedida(lista: Pessoa[]) {
    const id = this.fichaPedida;
    if (id == null) return;
    this.fichaPedida = null;
    const p =
      lista.find((x) => x.id === id) ??
      lista.find((x) => (x.apartamentosVisitados ?? []).some((a) => a.visitanteId === id));
    if (p) this.abrirDetalhes(p);
  }

  carregar(silent = false, depois?: (lista: Pessoa[]) => void) {
    // Carga inicial, timers e eventos do socket (autorizado + checkin chegam juntos) disparavam
    // 5 GETs seguidos. Silenciosa com outra no ar: junta-se a ela. Vinda de ação: a carga em voo
    // pode ser anterior à ação, então espera ela voltar e roda uma vez só.
    if (this.carregando) {
      if (silent) {
        if (depois) this.depoisDaCarga.push(depois);
      } else {
        this.repetirCarga ??= { depois: [] };
        if (depois) this.repetirCarga.depois.push(depois);
        this.loading.set(true);
        this.error.set(null);
      }
      return;
    }
    this.carregando = true;
    if (depois) this.depoisDaCarga.push(depois);
    if (!silent) this.loading.set(true);
    // A recarga silenciosa (a cada 20 s) não apaga o erro que o porteiro ainda está lendo.
    if (!silent) this.error.set(null);
    const terminar = (): Array<(lista: Pessoa[]) => void> => {
      this.carregando = false;
      const cbs = this.depoisDaCarga;
      this.depoisDaCarga = [];
      return cbs;
    };
    const repetirSeHouver = () => {
      const r = this.repetirCarga;
      this.repetirCarga = null;
      if (r) this.carregar(false, r.depois.length ? (l) => r.depois.forEach((f) => f(l)) : undefined);
    };
    // Lista agrupada por pessoa para a tabela principal
    this.service.listarPessoas().subscribe({
      next: (data) => {
        this.pessoas.set(data);
        this.loading.set(false);
        this.listaCarregada = true;
        this.abrirFichaPedida(data);
        const cbs = terminar();
        cbs.forEach((f) => f(data));
        repetirSeHouver();
      },
      error: (e) => {
        if (!silent) this.error.set(`Falha ao carregar: ${e?.error?.message ?? e?.message ?? e}`);
        this.loading.set(false);
        terminar();
        repetirSeHouver();
      },
    });
  }

  // ===== Portaria remota — autorização em tempo real =====

  /** Enquanto houver alguém pendente (ou o modal aberto), atualiza a lista p/ refletir a decisão. */
  private startAuthPolling() {
    this.stopAuthPolling();
    this.authPollTimer = setInterval(() => {
      const temPendente = this.pessoas().some((p) => p.auth_status === 'pendente');
      const modalAberto = this.authModalPessoaId() != null;
      if (temPendente || modalAberto) {
        if (this.acoesEmAndamento === 0) this.carregar(true);
      } else {
        this.stopAuthPolling();
      }
    }, 4000);
  }

  /**
   * Além do polling de 3s (mantido como rede de segurança — ver RealtimeService),
   * escuta o WebSocket para atualizar na hora quando ele conseguir conectar.
   */
  private conectarRealtime() {
    const socket = this.realtime.connect();
    if (!socket) return;
    const recarregar = () => this.carregar(true);
    const eventos = ['visitante.autorizacao_solicitada', 'visitante.autorizado', 'visitante.negado'];
    for (const ev of eventos) socket.on(ev, recarregar);
    // O socket pode sobreviver à tela (o interfone o mantém aberto): sai tirando os próprios ouvintes.
    this.tirarOuvintesRealtime = () => { for (const ev of eventos) socket.off(ev, recarregar); };
  }

  private tirarOuvintesRealtime: (() => void) | null = null;

  fecharAuthModal() {
    this.authModalPessoaId.set(null);
    this.erroModal.set(null);
  }

  /**
   * "Registrar Entrada Manual" da janela de autorização: fecha a janela e abre
   * o MESMO modal da linha (registrarEntradaManual). O check-in direto falhava
   * com a autorização vencida — o modal da linha pede uma nova janela.
   */
  registrarEntradaEFechar(p: Pessoa) {
    if (this.acaoModalEmAndamento()) return;
    this.fecharAuthModal();
    this.registrarEntradaManual(p);
  }

  /**
   * Libera o acesso sem registrar entrada: o visitante/prestador passa quando
   * chegar, pela facial ou pelo código. O evento de entrada é gravado pelo
   * terminal, não pela portaria.
   */
  liberarAcessoEFechar(p: Pessoa) {
    const aptos = p.apartamentosVisitados ?? [];
    // Pedido em andamento (o morador autorizou por interfone): libera a
    // unidade DO PEDIDO, não outra já liberada da mesma pessoa.
    const doPedido = p.auth_status === 'pendente' ? aptos.find((a) => a.auth_status === 'pendente') : undefined;
    const apto = doPedido ?? aptos.find((a) => a.liberado || a.auth_status === 'autorizado') ?? aptos[0];
    const targetId = apto?.visitanteId ?? p.id;
    const targetAptoId = apto?.id ?? p.id_apartamento;
    if (targetId == null) return; // sem visita: nada a liberar
    if (this.acaoModalEmAndamento()) return; // duplo clique: a primeira ainda não respondeu
    this.acaoModalEmAndamento.set(true);
    this.erroModal.set(null);
    // O estado que a tela viu: se o morador negou antes da recarga, a API recusa (409).
    this.acao(this.service.liberar(targetId, targetAptoId, apto?.auth_status ?? null)).subscribe({
      next: () => {
        this.acaoModalEmAndamento.set(false);
        this.fecharAuthModal();
        this.carregar();
      },
      // A janela do pedido está aberta: o erro aparece nela.
      error: (e) => {
        this.acaoModalEmAndamento.set(false);
        this.erroModal.set(`Falha ao liberar acesso: ${e?.error?.message ?? e?.message ?? e}`);
        if (e?.status === 409) this.carregar(true);
      },
    });
  }

  private stopAuthPolling() {
    if (this.authPollTimer) {
      clearInterval(this.authPollTimer);
      this.authPollTimer = null;
    }
  }

  /** Pedido pendente ou autorizado há mais que 10 minutos (expirado). Regra em core/status-visitante.util. */
  autorizacaoExpirada(p: Pessoa | Visitante): boolean {
    return autorizacaoExpiradaUtil(p as VisitaParaStatus, this.agoraMs());
  }

  /** Rótulo + classes Tailwind do status de autorização para o badge na lista. */
  authBadge(p: Pessoa): { label: string; cls: string } | null {
    if (this.autorizacaoExpirada(p)) return null;
    switch (p.auth_status) {
      case 'pendente':
        return this.autorizacaoSemResposta(p)
          ? { label: 'Sem resposta', cls: 'bg-orange-50 text-orange-700 border border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60 font-semibold' }
          : { label: 'Aguardando morador', cls: 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60 font-semibold' };
      case 'autorizado':
        return { label: 'Autorizado', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 font-semibold' };
      case 'negado':
        return { label: 'Negado', cls: 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60 font-semibold' };
      default:
        return null;
    }
  }

  /** Pedido pendente há mais que AUTORIZACAO_SEM_RESPOSTA_MS e ainda dentro do prazo. */
  autorizacaoSemResposta(p: Pessoa): boolean {
    if (p.auth_status !== 'pendente' || !p.auth_solicitado_em) return false;
    const diff = this.agoraMs() - new Date(p.auth_solicitado_em).getTime();
    return diff > AUTORIZACAO_SEM_RESPOSTA_MS && diff <= AUTORIZACAO_EXPIRACAO_MS;
  }

  formatarApartamentosTooltip(apts?: { id: number; label: string }[]): string {
    if (!apts || !apts.length) return '';
    return apts.map((a) => a.label).join(', ');
  }

  /** Abre o modal para escolher o apartamento de destino antes de solicitar. */
  abrirSolicitar(v: Pessoa) {
    if (!this.temVisita(v)) return;
    this.solicitarModalPessoa.set(v);
    this.solicitarAptoId.set(v.id_apartamento ?? null);
  }

  fecharSolicitar() {
    this.solicitarModalPessoa.set(null);
  }

  /** Confirma o pedido de autorização direcionado ao apartamento selecionado. */
  confirmarSolicitar() {
    const pessoa = this.solicitarModalPessoa();
    const idApto = this.solicitarAptoId();
    if (!pessoa || !idApto) return;
    pessoa.auth_status = 'pendente';
    pessoa.auth_solicitado_em = new Date().toISOString();
    this.fecharSolicitar();
    const chave = this.chavePessoa(pessoa);
    this.erroModal.set(null);
    if (this.pedidoSemAviso() === chave) this.pedidoSemAviso.set(null);
    this.authModalPessoaId.set(chave); // abre a janela "ao vivo" do pedido
    this.startAuthPolling();

    // A visita DA UNIDADE escolhida; sem visita lá, a principal + a unidade
    // (a API abre uma visita nova nessa unidade, sem mexer na principal).
    const daUnidade = (pessoa.apartamentosVisitados ?? []).find((a) => a.id === idApto);
    const alvo = daUnidade?.visitanteId ?? pessoa.id;
    if (alvo == null) return; // sem visita (abrirSolicitar já bloqueia)
    this.acao(this.service.solicitarAutorizacao(alvo, idApto)).subscribe({
      next: (res) => {
        if (res?.avisados === 0) this.pedidoSemAviso.set(chave);
        this.carregar(true);
      },
      error: (e) => {
        pessoa.auth_status = null;
        // A janela do pedido já está aberta: o erro aparece nela.
        this.erroModal.set(`Falha ao solicitar autorização: ${e?.error?.message ?? e?.message ?? e}`);
        // 409: outro porteiro/morador mudou o pedido — mostra o estado atual.
        if (e?.status === 409) this.carregar(true);
      },
    });
  }

  abrirNovo() {
    this.editingId = null;
    this.editingIdPessoa = null;
    this.editandoIdentidade.set(false);
    this.novaVisitaPara.set(null);
    this.novo = this.estadoInicial();
    this.categoriasSelecionadas.set(new Set());
    this.fotoPessoaBase64.set(null);
    this.fotoDocumentoBase64.set(null);
    this.limparLeituraDocumento();
    this.pessoaEncontrada.set(null);
    this.error.set(null);
    this.erroForm.set(null);
    this.dicaRecorrente.set(null);
    this.avisoUmDiaAoAbrir.set(null);
    this.showForm = true;
  }

  /**
   * Abre o formulário em modo "Nova Visita" para uma pessoa já cadastrada.
   * Pré-preenche nome/foto/doc (somente leitura no template) e zera
   * apartamento + datas para o operador escolher.
   */
  abrirNovaVisita(p: Pessoa) {
    this.editingId = null;
    this.editingIdPessoa = null;
    this.editandoIdentidade.set(false);
    this.novaVisitaPara.set(p);
    this.novo = {
      ...this.estadoInicial(),
      nome: p.nome,
      doc_identificacao: p.doc_identificacao ?? '',
      is_visitante: p.is_visitante ?? 1,
      is_prestador: p.is_prestador ?? 0,
      foto_pessoa: p.foto_pessoa ?? undefined,
      foto_documento: p.foto_documento ?? undefined,
      // Visita de um dia só (interfone "hoje"): o dia gravado não é recorrência a herdar.
      dias_semana: ehVisitaRecorrente(p) ? (p.dias_semana ?? '') : '',
      categorias: p.categorias ?? '',
    } as CreateVisitante;
    const cats = (p.categorias ?? '').split(';').map((x) => x.trim()).filter(Boolean);
    this.categoriasSelecionadas.set(new Set(cats));
    this.fotoPessoaBase64.set(p.foto_pessoa ?? null);
    this.fotoDocumentoBase64.set(p.foto_documento ?? null);
    this.limparLeituraDocumento();
    this.pessoaEncontrada.set(null);
    this.error.set(null);
    this.erroForm.set(null);
    this.dicaRecorrente.set(null);
    this.avisoUmDiaAoAbrir.set(null);
    // Pessoa recorrente: a nova visita nasce com o término em 30 dias em vez das
    // 4 h padrão, que o salvar recusaria para quem tem dias marcados.
    this.ajustarTerminoRecorrente(false);
    this.showForm = true;
  }

  /**
   * Remove a PESSOA inteira (todas as visitas + face_id do terminal).
   * Pede confirmação porque é destrutivo.
   */
  removerPessoa(p: Pessoa) {
    const visitas = p.totalVisitas;
    const aviso = visitas > 1
      ? `Remover ${p.nome}? Isso vai apagar todas as ${visitas} visitas dele e remover do terminal facial.`
      : `Remover ${p.nome}? Isso também vai remover do terminal facial.`;
    this.confirm.ask({
      title: 'Remover pessoa',
      message: aviso,
      confirmLabel: 'Remover',
      variant: 'danger',
    }).then((ok) => {
      if (!ok) return;
      // `id_pessoa` (id da Pessoa) quando disponível — `p.id` é o id da
      // VISITA principal e é ambíguo para um endpoint que remove a pessoa
      // inteira (colide com o id de Visita de outra pessoa qualquer).
      //
      // Dual-mode de propósito: `id_pessoa` só vem preenchido quando o
      // backend já serve `listarPessoas` pelo caminho Pessoas/Visitas
      // (PESSOAS_MIGRATION_ENABLED=true). Não confirmamos ainda se essa flag
      // está de fato ligada no ambiente de produção (Elastic Beanstalk) — o
      // default é OFF e o bundle de deploy não carrega a variável. Enquanto
      // isso não for confirmado, `p.id` continua sendo o id certo no caminho
      // legado, e o fallback `?? p.id` é o que faz esta chamada funcionar
      // nos dois modos. Não remover até o caminho legado sair de cena.
      this.service.removerPessoa(this.chavePessoa(p)).subscribe({
        next: () => this.carregar(),
        error: (e) => this.error.set(`Falha ao remover: ${e?.error?.message ?? e?.message ?? e}`),
      });
    });
  }

  /**
   * 'p' pode ser uma Pessoa (vinda da nova lista agregada) ou um Visitante
   * legacy. Ambos têm os campos básicos (id, nome, doc, fotos).
   * Em modo edição, ID representa "registro principal da pessoa" e o save
   * usa atualizarPessoa() para refletir em todas as visitas dela.
   */
  abrirEditar(v: Visitante | Pessoa) {
    // Sem visita o `id` é null; `editingId` é a marca do modo edição.
    this.editingId = v.id ?? this.chavePessoa(v);
    // `id_pessoa` quando o backend já serve pelo caminho Pessoas/Visitas;
    // cai para `v.id` no caminho legado (onde já é o id certo).
    this.editingIdPessoa = (v as Pessoa).id_pessoa ?? v.id;
    this.editandoIdentidade.set(true);
    const avisoUmDia = (v as any).is_prestador === 1 ? null : this.avisoDiasDeUmDia(v as ComDiasSemana);
    this.avisoUmDiaAoAbrir.set(avisoUmDia);
    this.novo = {
      nome: v.nome,
      doc_identificacao: v.doc_identificacao ?? '',
      id_apartamento: (v as any).id_apartamento,
      is_visitante: v.is_visitante ?? 1,
      is_prestador: v.is_prestador ?? 0,
      foto_pessoa: v.foto_pessoa ?? undefined,
      foto_documento: v.foto_documento ?? undefined,
      tag_rfid: (v as any).tag_rfid ?? '',
      // Visita de um dia só: o seletor abre vazio (com o aviso) e editOriginal também fica vazio,
      // então salvar sem mexer não envia `dias_semana` e o dia gravado continua valendo.
      dias_semana: avisoUmDia ? '' : ((v as any).dias_semana ?? ''),
      categorias: (v as any).categorias ?? '',
      bloqueado: (v as any).bloqueado ?? 0,
      // Sem janela: a edição da pessoa não altera a visita (os campos ficam
      // fora do formulário). Antes vinha o ISO em UTC cortado (+3 h) e editável.
    } as CreateVisitante;
    const cats = ((v as any).categorias ?? '').split(';').map((x: string) => x.trim()).filter(Boolean);
    this.categoriasSelecionadas.set(new Set(cats));
    this.editOriginal = {
      is_prestador: Number(this.novo.is_prestador ?? 0),
      tag_rfid: (this.novo.tag_rfid ?? '').trim(),
      bloqueado: Number(this.novo.bloqueado ?? 0),
      dias_semana: this.novo.dias_semana ?? '',
      categorias: cats.join(';'),
    };
    this.fotoPessoaBase64.set(v.foto_pessoa ?? null);
    this.fotoDocumentoBase64.set(v.foto_documento ?? null);
    this.limparLeituraDocumento();
    this.error.set(null);
    this.erroForm.set(null);
    this.dicaRecorrente.set(null);
    this.showForm = true;
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * Valores do cadastro ao abrir a edição. O save só envia tipo, tag,
   * bloqueio, dias e categorias quando o operador os mudou: reenviar tudo
   * fazia a API revogar liberações (bloqueado), apagar a tag e trocar o tipo.
   */
  private editOriginal: {
    is_prestador: number;
    tag_rfid: string;
    bloqueado: number;
    dias_semana: string;
    categorias: string;
  } | null = null;

  cancelarForm() {
    this.fecharCamera();
    this.showForm = false;
    this.editingId = null;
    this.editingIdPessoa = null;
    this.editOriginal = null;
    this.editandoIdentidade.set(false);
    this.novaVisitaPara.set(null);
    this.fotoPessoaBase64.set(null);
    this.fotoDocumentoBase64.set(null);
    this.limparLeituraDocumento();
    this.pessoaEncontrada.set(null);
    this.consentimentoBiometria.set(false);
    this.consentimentoTocado.set(false);
    this.error.set(null);
    this.erroForm.set(null);
    this.erroCampo.set(null);
    this.duplicadoIgnorado = null;
    this.dicaRecorrente.set(null);
    this.avisoUmDiaAoAbrir.set(null);
  }

  /**
   * `modo` só vale no cadastro de pessoa nova: 'liberar' (padrão — nasce
   * liberada, com PIN e facial) ou 'pedir' (nasce sem liberação e o pedido
   * vai ao morador da unidade; a janela "ao vivo" do pedido abre em seguida).
   */
  /** Declaração de biometria para o corpo do cadastro/edição; só quando há foto e a caixa foi tocada. */
  private consentimentoNoCorpo(): { consentimento_biometria?: boolean } {
    if (!this.novo.foto_pessoa || !this.consentimentoTocado()) return {};
    return { consentimento_biometria: this.consentimentoBiometria() };
  }

  salvar(modo: 'liberar' | 'pedir' = 'liberar') {
    this.novo.categorias = Array.from(this.categoriasSelecionadas()).join(';');
    this.erroForm.set(null);
    this.erroCampo.set(null);

    // Erros na ordem dos campos (nome, apto, CPF), com o campo destacado: antes saía só o do
    // CPF, no rodapé da gaveta, longe do campo.
    const invalido = this.validarCampos();
    if (invalido) {
      this.erroCampo.set(invalido);
      this.erroForm.set(invalido.msg);
      this.focarCampo(invalido.campo);
      return;
    }
    // "Liberado até" antes de "a partir de" deixava a visita liberada com uma
    // janela impossível. Vazio no término = padrão da API (recorrente 1 ano; um dia, fim do dia).
    const { data_hora_inicio: ini, data_hora_termino: fim } = this.novo;
    if (!(this.editingId && this.editandoIdentidade()) && ini && fim && fim <= ini) {
      this.erroForm.set('"Liberado até" precisa ser depois de "Liberado a partir de".');
      return;
    }
    // Recorrente (dias da semana): a API trata a janela como absoluta e os dias
    // só restringem dentro dela — "Seg a Sex" com término em 4 h valia 4 h num dia.
    if (!(this.editingId && this.editandoIdentidade()) && fim && (this.novo.dias_semana ?? '').trim()) {
      const inicioMs = ini ? instanteSaoPaulo(ini) : this.agoraMs();
      if (instanteSaoPaulo(fim) - inicioMs < 24 * 3600_000) {
        this.erroForm.set(
          'Acesso recorrente: o "Liberado até" precisa cobrir mais de um dia (até quando vale o acesso) — ou deixe em branco: recorrente vale 1 ano; visita de um dia vale até o fim do dia.',
        );
        return;
      }
    }

    // Pessoa nova com o nome de alguém já cadastrado: oferece o cadastro existente antes de duplicar.
    if (!this.novaVisitaPara() && !this.editingId) {
      const existente = this.pessoaComMesmoNome(this.novo.nome);
      if (existente && this.duplicadoIgnorado !== normalizarBusca(this.novo.nome)) {
        void this.confirm
          .ask({
            title: 'Possível duplicado',
            message: `Já existe ${existente.nome} cadastrado. Usar o cadastro existente?`,
            confirmLabel: 'Usar o cadastro existente',
            cancelLabel: 'Não, é outra pessoa',
            variant: 'primary',
          })
          .then((usar) => {
            if (usar) {
              const apto = this.novo.id_apartamento;
              this.abrirNovaVisita(existente);
              if (apto) this.novo.id_apartamento = apto;
            } else {
              // Homônimo de verdade: o próximo Salvar cadastra sem perguntar de novo.
              this.duplicadoIgnorado = normalizarBusca(this.novo.nome);
            }
            this.cdr.markForCheck();
          });
        return;
      }
    }

    // Sem "Liberado até" a API grava o padrão (recorrente 1 ano; um dia, fim do dia): confirma antes de gravar.
    const semPrazoConfirmado = this.semPrazoConfirmado;
    this.semPrazoConfirmado = false;
    if (!(this.editingId && this.editandoIdentidade()) && modo === 'liberar' && !fim && !semPrazoConfirmado) {
      void this.confirm
        .ask({
          title: 'Sem "Liberado até"',
          message: 'O campo "Liberado até" está em branco: acesso recorrente (dias da semana) vale 1 ano; visita de um dia vale até o fim do dia. Deseja continuar?',
          confirmLabel: 'Liberar com o padrão',
        })
        .then((ok) => {
          if (ok) {
            this.semPrazoConfirmado = true;
            this.salvar(modo);
          }
        });
      return;
    }

    // Modo: Nova Visita para pessoa existente (form curto, só apto+validade)
    const novaPara = this.novaVisitaPara();
    if (novaPara) {
      if (!this.novo.id_apartamento) {
        this.erroForm.set('Selecione o apartamento da visita.');
        return;
      }
      this.saving.set(true);
      // `id_pessoa` (id da Pessoa) quando disponível, com fallback para
      // `novaPara.id` (id da VISITA principal, certo no caminho legado) —
      // mesmo dual-mode de `removerPessoa`/`atualizarPessoa` acima:
      // `id_pessoa` só vem preenchido quando `listarPessoas` já serve pelo
      // caminho Pessoas/Visitas (PESSOAS_MIGRATION_ENABLED=true), o que
      // ainda não está confirmado no ambiente de produção. Sem o fallback,
      // com a flag desligada `id_pessoa` vem `undefined` e a chamada quebra
      // (rota vira `/pessoa/undefined/nova-visita`). Não remover.
      this.service.novaVisitaPessoa(this.chavePessoa(novaPara), {
        id_apartamento: this.novo.id_apartamento,
        data_hora_inicio: this.novo.data_hora_inicio,
        data_hora_termino: this.novo.data_hora_termino,
        // Dias da visita recorrente escolhidos na gaveta; vazio = todos os dias.
        // Nome e documento não vão: a identidade é a do cadastro (a tela só tem o mascarado).
        dias_semana: this.novo.dias_semana ?? '',
      }).subscribe({
        next: (r) => {
          if ((r as any)?.aviso_bloqueio) this.toast.warning((r as any).aviso_bloqueio);
          this.saving.set(false);
          this.cancelarForm();
          this.novo = this.estadoInicial();
          this.carregar();
        },
        error: (e) => {
          this.saving.set(false);
          this.erroForm.set(`Falha ao criar visita: ${e?.error?.message ?? e?.message ?? e}`);
        },
      });
      return;
    }

    // Modo: Editar identidade da pessoa (reflete em todas as visitas dela)
    if (this.editingId && this.editandoIdentidade()) {
      if (!this.novo.nome?.trim()) {
        this.erroForm.set('Informe o nome da pessoa.');
        return;
      }
      this.saving.set(true);
      // `editingIdPessoa` (id da Pessoa) quando disponível, com fallback
      // para `this.editingId` (id da VISITA principal, certo no caminho
      // legado) — mesmo dual-mode de `removerPessoa` acima: `editingIdPessoa`
      // só vem preenchido quando `listarPessoas` já serve pelo caminho
      // Pessoas/Visitas (PESSOAS_MIGRATION_ENABLED=true), o que ainda não
      // está confirmado no ambiente de produção. `abrirEditar` (linha ~795)
      // atribui `editingIdPessoa` com o mesmo fallback, então este `??` aqui
      // é redundante NO CAMINHO NOVO — mas é o que mantém o caminho legado
      // funcionando enquanto ele existir. Não remover.
      const o = this.editOriginal;
      const tag = (this.novo.tag_rfid ?? '').trim();
      const mudou = <T>(atual: T, antes: T | undefined) => !o || atual !== antes;
      this.service.atualizarPessoa(this.editingIdPessoa ?? this.editingId, {
        nome: this.novo.nome,
        // O documento que veio mascarado da lista não volta (a API também o ignoraria).
        doc_identificacao: documentoParaEnvio(this.novo.doc_identificacao),
        foto_pessoa: this.novo.foto_pessoa ?? undefined,
        foto_documento: this.novo.foto_documento ?? undefined,
        ...(mudou(Number(this.novo.is_prestador ?? 0), o?.is_prestador) && {
          is_visitante: this.novo.is_visitante,
          is_prestador: this.novo.is_prestador,
        }),
        ...(mudou(tag, o?.tag_rfid) && { tag_rfid: tag || null }),
        ...(mudou(this.novo.dias_semana ?? '', o?.dias_semana) && { dias_semana: this.novo.dias_semana }),
        ...(mudou(this.novo.categorias ?? '', o?.categorias) && { categorias: this.novo.categorias }),
        ...(mudou(Number(this.novo.bloqueado ?? 0), o?.bloqueado) && { bloqueado: this.novo.bloqueado }),
        // Declaração de biometria vai no próprio corpo: a API grava com o id da
        // Pessoa ANTES do re-sync (o POST à parte corria depois do sync).
        ...this.consentimentoNoCorpo(),
      }).subscribe({
        next: () => {
          this.saving.set(false);
          this.cancelarForm();
          this.novo = this.estadoInicial();
          this.carregar();
        },
        error: (e) => {
          this.saving.set(false);
          this.erroForm.set(`Falha ao salvar: ${e?.error?.message ?? e?.message ?? e}`);
        },
      });
      return;
    }

    // Modo: Pessoa nova (cria pessoa + primeira visita)
    if (!this.novo.nome?.trim() || !this.novo.id_apartamento) {
      this.erroForm.set('Informe nome e selecione o apartamento.');
      return;
    }
    this.saving.set(true);
    const pedir = modo === 'pedir';
    // Declaração de biometria no próprio corpo: a API grava com o id da PESSOA
    // antes do sync (antes ia num POST à parte com `created.id`, que é o id da
    // visita, e depois do sync).
    this.service.create({ ...this.novo, ...(pedir && { pedir_autorizacao: true }), ...this.consentimentoNoCorpo() }).subscribe({
      next: (created) => {
        // Nome/documento parecido com o de uma pessoa bloqueada: a API cadastrou e avisa.
        if ((created as any)?.aviso_bloqueio) this.toast.warning((created as any).aviso_bloqueio);
        if ((created as any)?.reaproveitado) {
          this.toast.warning('Já havia um agendamento sem entrada com este nome e unidade: ele foi religado com a nova janela (nenhum cadastro novo foi criado).');
        }
        this.saving.set(false);
        this.cancelarForm();
        this.novo = this.estadoInicial();
        // Pedido enviado: abre a janela "ao vivo" do pedido da pessoa criada.
        this.carregar(false, pedir && created?.id
          ? (lista) => {
              const p = lista.find(
                (x) => x.id === created.id || (x.apartamentosVisitados ?? []).some((a) => a.visitanteId === created.id),
              );
              if (p) {
                this.erroModal.set(null);
                this.pedidoSemAviso.set((created as any).avisados === 0 ? this.chavePessoa(p) : null);
                this.authModalPessoaId.set(this.chavePessoa(p));
                this.startAuthPolling();
              }
            }
          : undefined);
      },
      error: (e) => {
        this.saving.set(false);
        this.erroForm.set(`Falha ao salvar: ${e?.error?.message ?? e?.message ?? e}`);
      },
    });
  }

  async iniciarCamera(tipo: 'pessoa' | 'documento' | 'cracha') {
    this.fecharCamera();
    this.activeCamera.set(tipo);

    try {
      this.videoStream = await navigator.mediaDevices.getUserMedia({
        // Crachá e ordem de serviço têm letra miúda: pede mais resolução.
        video: tipo === 'cracha'
          ? { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });

      // Aguardar renderização no DOM do elemento video webcam-preview
      setTimeout(() => {
        const videoElement = document.getElementById('webcam-preview') as HTMLVideoElement;
        if (videoElement && this.videoStream) {
          videoElement.srcObject = this.videoStream;
          videoElement.play().catch(err => console.error('Erro ao dar play no vídeo da webcam:', err));
        }
      }, 100);
    } catch (err: any) {
      this.erroForm.set('Não foi possível acessar a câmera: ' + (err.message || err));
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
      } else if (tipo === 'cracha') {
        this.resumoCracha.set(null);
        this.fotoCracha.set(dataUrl);
      }
    }

    this.fecharCamera();
  }

  onFileSelected(event: any, tipo: 'pessoa' | 'documento') {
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

  removerFoto(tipo: 'pessoa' | 'documento') {
    // Vazio "" (não null) para sobreviver a coerções `?? undefined` no payload —
    // `undefined` some do JSON e o backend nunca removeria a foto. O backend
    // converte "" em null. Mesma abordagem do cadastro de morador.
    if (tipo === 'pessoa') {
      this.fotoPessoaBase64.set(null);
      this.novo.foto_pessoa = '';
    } else if (tipo === 'documento') {
      this.fotoDocumentoBase64.set(null);
      this.novo.foto_documento = '';
    }
  }

  async darBaixa(v: Visitante | Pessoa) {
    // Vaga vigente cedida pelo morador não é desfeita pela baixa (é só a saída de hoje).
    const vaga = (v as Pessoa).vagaMorador;
    const ok = await this.confirm.ask({
      title: 'Dar baixa (Saída)',
      message: (v as Pessoa).temVaga
        ? `Confirmar a saída de ${v.nome}? A vaga cedida${vaga ? ` por ${vaga}` : ''} continua valendo; para encerrá-la, revogue em Vagas.`
        : `Confirmar a saída de ${v.nome}?`,
      confirmLabel: 'Confirmar Saída',
      variant: 'primary',
    });
    if (!ok || v.id == null) return;
    this.acao(this.service.checkOut(v.id)).subscribe({
      next: () => this.carregar(),
      error: (e) => this.error.set(`Falha ao registrar saída: ${e?.error?.message ?? e?.message ?? e}`),
    });
  }

  registrarEntradaManual(v: Visitante | Pessoa) {
    if (!this.temVisita(v)) return;
    const p: Pessoa = (v as Pessoa).apartamentosVisitados
      ? (v as Pessoa)
      : (this.pessoas().find((item) => item.id === v.id) ?? (v as any));

    const aptos = p.apartamentosVisitados ?? [];
    // Pedido em aberto: a entrada é da unidade DO PEDIDO (o morador autorizou
    // por interfone), não de outra unidade já liberada da mesma pessoa.
    const doPedido = p.auth_status === 'pendente' ? aptos.find((a) => a.auth_status === 'pendente') : undefined;
    const aptoPadrao =
      doPedido ??
      aptos.find((a) => a.liberado || a.auth_status === 'autorizado') ??
      aptos.find((a) => a.autorizacao_expirada) ??
      aptos.find((a) => a.id === p.id_apartamento) ??
      aptos[0] ??
      null;

    this.erroModal.set(null);
    this.entradaModalPessoa.set(p);
    this.entradaModalAptoSelecionado.set(aptoPadrao);
    this.entradaJanelaInicio.set(this.localDateTime(0));
    this.entradaJanelaFim.set(this.localDateTime(4));
  }

  /**
   * Situação de uma unidade no modal de entrada, em texto claro e com o tom
   * da cor. `liberado` sozinho não diz QUEM liberou — pelo menos três
   * caminhos gravam `liberado: 1` sem tocar `auth_status`: o cadastro pela
   * portaria/síndico em "Registrar nova visita" (`create`/
   * `createViaPessoasVisitas` na API) E a reserva de vaga pelo morador para
   * o visitante (`mobile-auth.service.ts` ~5036-5058) — os dois caem no
   * mesmo bucket ambíguo. Só `auth_status === 'autorizado'` vem de fato do
   * morador de forma inequívoca: setado em `autorizar()`/
   * `autorizarViaPessoasVisitas()` (app do morador) e na transição
   * pendente→autorizado da portaria remota. Sem um campo que separe os dois
   * outros casos, o texto fica neutro ("Liberado") em vez de arriscar
   * atribuir a liberação a quem não liberou.
   */
  situacaoUnidade(apto: ApartamentoVisitado): { texto: string; tom: 'ok' | 'aviso' | 'info' | 'neutro' } {
    if (apto.auth_status === 'autorizado') return { texto: 'Liberado pelo morador', tom: 'ok' };
    if (apto.agendado) return { texto: 'Agendado', tom: 'info' };
    if (apto.liberado) return { texto: 'Liberado', tom: 'ok' };
    if (apto.auth_status === 'pendente') return { texto: 'Aguardando o morador', tom: 'aviso' };
    if (apto.auth_status === 'negado') return { texto: 'Negado pelo morador', tom: 'aviso' };
    if (apto.autorizacao_expirada) return { texto: 'Autorização expirada', tom: 'aviso' };
    if (apto.noLocal) return { texto: 'Dentro do condomínio', tom: 'info' };
    return { texto: 'Sem autorização ativa', tom: 'neutro' };
  }

  fecharEntradaModal() {
    this.entradaModalPessoa.set(null);
    this.entradaModalAptoSelecionado.set(null);
    this.entradaSalvando.set(false);
    this.erroModal.set(null);
  }

  /** Troca a cópia do modal de entrada pela pessoa da lista nova (mesma unidade selecionada). */
  private atualizarEntradaModal(lista: Pessoa[]) {
    const atual = this.entradaModalPessoa();
    if (!atual) return;
    const nova = lista.find((x) => this.chavePessoa(x) === this.chavePessoa(atual));
    if (!nova) return;
    const idApto = this.entradaModalAptoSelecionado()?.id;
    this.entradaModalPessoa.set(nova);
    this.entradaModalAptoSelecionado.set(
      (nova.apartamentosVisitados ?? []).find((a) => a.id === idApto) ?? this.entradaModalAptoSelecionado(),
    );
  }

  confirmarEntradaModal() {
    const p = this.entradaModalPessoa();
    if (!p) return;

    const apto = this.entradaModalAptoSelecionado();
    const idParaCheckIn = apto?.visitanteId ?? p.id;
    const idApartamento = apto?.id ?? p.id_apartamento;

    // Autorização do morador vencida: o check-in nessa visita seria recusado.
    // A portaria define uma nova janela; cria-se uma visita nova com ela (o
    // histórico da antiga fica intacto) e a entrada é registrada nessa visita.
    let entrada$: Observable<unknown>;
    if (this.entradaPrecisaNovaJanela()) {
      const inicio = this.entradaJanelaInicio();
      const fim = this.entradaJanelaFim();
      if (!inicio || !fim || new Date(fim).getTime() <= new Date(inicio).getTime()) {
        this.erroModal.set('Informe uma janela válida: o término deve ser depois do início.');
        return;
      }
      entrada$ = this.service
        .novaVisitaPessoa(this.chavePessoa(p), {
          id_apartamento: idApartamento,
          data_hora_inicio: inicio,
          data_hora_termino: fim,
        })
        .pipe(switchMap((nova: any) => this.service.checkIn(nova.id, idApartamento)));
    } else {
      if (idParaCheckIn == null) return; // sem visita (registrarEntradaManual já bloqueia)
      // O estado que o modal viu: se o morador negou depois, a API recusa (409).
      entrada$ = this.service.checkIn(idParaCheckIn, idApartamento, apto?.auth_status ?? null);
    }

    this.erroModal.set(null);
    this.entradaSalvando.set(true);
    this.acao(entrada$).subscribe({
      next: () => {
        this.entradaSalvando.set(false);
        this.fecharEntradaModal();
        this.carregar();
      },
      error: (e) => {
        this.entradaSalvando.set(false);
        this.erroModal.set(`Falha ao registrar entrada: ${e?.error?.message ?? e?.message ?? e}`);
        // 409: o pedido mudou com o modal aberto — o modal passa a mostrar o estado atual.
        if (e?.status === 409) this.carregar(true, (lista) => this.atualizarEntradaModal(lista));
      },
    });
  }

  /** Letra do bloco de foto da lista (mesmo placeholder dos Últimos eventos do Dashboard). */
  inicial(nome: string | null | undefined): string {
    return (nome?.trim() || 'V').substring(0, 1).toUpperCase();
  }

  /**
   * Tom (--tom) do degradê da linha, como nos Últimos eventos: verde dentro do
   * condomínio, âmbar aguardando o morador, vermelho bloqueado/negado e neutro
   * no resto. Segue a mesma ordem do selo de status da linha.
   */
  tomPessoa(v: Visitante | Pessoa): string {
    if (v.bloqueado === 1) return 'var(--signal-danger)';
    if (!this.temVisita(v)) return 'var(--ink-subtle)';
    if (this.getStatusVisitante(v) === 'presente') return 'var(--signal-ok)';
    if (!this.autorizacaoExpirada(v)) {
      if ((v as Pessoa).auth_status === 'pendente') return 'var(--signal-warn)';
      if ((v as Pessoa).auth_status === 'negado') return 'var(--signal-danger)';
    }
    return 'var(--ink-subtle)';
  }

  iniciais(nome: string): string {
    return nome.trim().split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? '').join('');
  }

  togglePin(id: number, event: Event) {
    event.stopPropagation();
    const current = new Set(this.pinsRevelados());
    if (current.has(id)) {
      current.delete(id);
    } else {
      current.add(id);
    }
    this.pinsRevelados.set(current);
  }

  toggleDoc(chave: number, event: Event) {
    event.stopPropagation();
    if (this.docsRevelados().has(chave)) {
      const semEle = new Map(this.docsRevelados());
      semEle.delete(chave);
      this.docsRevelados.set(semEle);
      return;
    }
    this.service.revelarDocumento(chave).subscribe({
      next: (r) => {
        const com = new Map(this.docsRevelados());
        com.set(chave, r?.documento ?? '');
        this.docsRevelados.set(com);
      },
      error: (e) => this.toast.error(e?.error?.message ?? 'Não foi possível mostrar o documento.'),
    });
  }

  /**
   * A lista só tem o documento mascarado: copiar aquilo dizia "copiado" com `***.***.*88-52` na área de
   * transferência. Ainda oculto, revela pela rota auditada (fica à mostra, como no olho) e copia o valor cheio.
   */
  copiarDocumento(chave: number, event: Event) {
    event.stopPropagation();
    const revelado = this.docsRevelados().get(chave);
    if (revelado !== undefined) {
      this.copiarTexto(revelado, 'Documento');
      return;
    }
    this.service.revelarDocumento(chave).subscribe({
      next: (r) => {
        const doc = r?.documento ?? '';
        const com = new Map(this.docsRevelados());
        com.set(chave, doc);
        this.docsRevelados.set(com);
        this.copiarTexto(doc, 'Documento');
      },
      error: (e) => this.toast.error(e?.error?.message ?? 'Não foi possível copiar o documento.'),
    });
  }


  duracao(v: Visitante | Pessoa): string {
    if (!v.data_entrada) {
      return '—';
    }
    const inicio = new Date(v.data_entrada).getTime();
    const fim = v.data_saida
      ? new Date(v.data_saida).getTime()
      : Date.now();
    const min = Math.floor((fim - inicio) / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m > 0 ? `${h}h ${m}min` : `${h}h`;
  }

  /**
   * Card/aba em que a pessoa entra. "Liberados" segue o status da linha:
   * contar só `liberado === 1` punha ali quem já saiu da visita atual ou
   * teve a autorização do morador vencida — o card dizia "Liberado" e a
   * linha, "Saiu"/"Expirado". Pedido em andamento e autorização do morador
   * valendo também são "Liberados (Aguardando)", não "Inativos / Saíram".
   */
  categoriaKpi(p: Pessoa): 'ativos' | 'liberados' | 'historico' {
    if (p.noLocal) return 'ativos';
    if (this.getStatusVisitante(p) === 'liberado') return 'liberados';
    if ((p.auth_status === 'pendente' || p.auth_status === 'autorizado') && !this.autorizacaoExpirada(p)) {
      return 'liberados';
    }
    return 'historico';
  }

  /** Rótulo do status da linha — regra única (rotulo-status-visita.util), igual à lista. */
  rotuloStatusVisita(v: Visitante | Pessoa): RotuloStatusVisita {
    return rotuloStatusVisita(v as any, this.agoraMs());
  }

  /**
   * Status do detalhe aberto, pela linha clicada (a versão mais nova dela na
   * lista, se a lista recarregou). Sem linha, null: o template usa o fallback.
   */
  rotuloDetalhe(): RotuloStatusVisita | null {
    const linha = this.detalhesLinha();
    if (!linha) return null;
    const chave = this.chavePessoa(linha);
    const atual = this.pessoas().find((p) => this.chavePessoa(p) === chave) ?? linha;
    return this.rotuloStatusVisita(atual);
  }

  /** Cor (variável CSS) do tom do status — capa e card "Visita Atual". */
  tomVar(tom: TomStatusVisita): string {
    return tom === 'ok' ? 'var(--signal-ok)' : tom === 'warn' ? 'var(--signal-warn)' : tom === 'danger' ? 'var(--signal-danger)' : 'var(--ink-subtle)';
  }

  /** Hora do SERVIDOR (o PC da portaria costuma estar com o relógio errado). Ver ServerClockService. */
  private agoraMs(): number {
    return this.relogio ? this.relogio.agora().getTime() : Date.now();
  }

  /** Permanência acima disso sem baixa: provavelmente saiu sem passar pelo terminal. */
  static readonly PERMANENCIA_LONGA_MS = 12 * 3600_000;

  /** Selo do PIN no detalhe: "ativo" ou "expirado" (término vencido). Regra em core/status-visitante.util. */
  seloPin(v: {
    temPinAtivo?: boolean | null;
    codigo_acesso?: string | null;
    data_hora_termino?: string | null;
    data_entrada?: string | null;
    data_saida?: string | null;
  }) {
    return seloPinUtil(v, this.agoraMs());
  }

  /** Dentro há mais de 12 h: a linha avisa (o estado não expira sozinho). */
  dentroHaMuitoTempo(v: Visitante | Pessoa): boolean {
    if (!v.data_entrada || v.data_saida) return false;
    return this.agoraMs() - new Date(v.data_entrada).getTime() > VisitantesPageComponent.PERMANENCIA_LONGA_MS;
  }

  /**
   * Liberado, mas a janela da visita já terminou (com a tolerância de 15 min do
   * terminal/PIN). Regra em core/status-visitante.util, a mesma do dashboard.
   */
  janelaEncerrada(v: Visitante | Pessoa): boolean {
    return janelaEncerradaUtil(v as VisitaParaStatus, this.agoraMs());
  }

  /**
   * Status da linha (decide os botões). Regra em core/status-visitante.util — a
   * mesma do painel "Na portaria agora" do dashboard —, com a hora do servidor.
   */
  getStatusVisitante(v: Visitante | Pessoa): StatusVisitante {
    return statusVisitante(v as VisitaParaStatus, this.agoraMs());
  }

  abrirValidador() {
    this.pinCode.set('');
    this.validationResult.set(null);
    this.validationError.set(null);
    this.showValidationModal.set(true);
  }

  fecharValidador() {
    this.showValidationModal.set(false);
  }

  /** Dígitos do PIN digitado (a máscara "000-000" põe hífen). */
  pinDigitos(): string {
    return this.pinCode().replace(/\D/g, '');
  }

  /** O PIN tem exatamente 6 dígitos: com menos, "12" ia à API e voltava 404. */
  pinCompleto(): boolean {
    return this.pinDigitos().length === 6;
  }

  validarPIN() {
    const code = this.pinDigitos();
    if (!code) {
      this.validationError.set('Por favor, informe o código PIN.');
      return;
    }
    if (!this.pinCompleto()) {
      this.validationError.set('Digite os 6 dígitos do PIN');
      return;
    }
    
    this.validating.set(true);
    this.validationError.set(null);
    this.validationResult.set(null);
    
    this.service.validarCodigo(code).subscribe({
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

  /** PIN de quem está dentro é para a SAÍDA: só a ENTRADA fora da vigência é recusada. */
  pinRecusado(res: { data_entrada?: string | null; status_vigencia?: string; acao?: string } | null): boolean {
    if (!res) return true;
    if (res.data_entrada || res.acao === 'saida') return false;
    return res.status_vigencia === 'EXPIRADO';
  }

  /** Selo do resultado: "Registrar saída" para quem está dentro; senão a vigência. */
  rotuloVigenciaPin(res: { data_entrada?: string | null; status_vigencia?: string; acao?: string } | null): string {
    if (!res) return '';
    return res.data_entrada || res.acao === 'saida' ? 'Registrar saída' : (res.status_vigencia ?? '');
  }

  confirmarEntradaPIN() {
    const res = this.validationResult();
    if (!res || !res.id) return;
    
    this.checkingIn.set(true);
    const isSaida = !!res.data_entrada;
    const obs = isSaida 
      ? this.service.checkOut(res.id) 
      : this.service.checkIn(res.id);

    obs.subscribe({
      next: () => {
        this.checkingIn.set(false);
        this.fecharValidador();
        this.carregar();
      },
      error: (err) => {
        this.validationError.set(err?.error?.message || `Erro ao registrar ${isSaida ? 'saída' : 'entrada'}.`);
        this.checkingIn.set(false);
      }
    });
  }

  abrirAmpliarFoto(url: string, titulo: string, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    this.fotoAmpliadaUrl.set(url);
    this.fotoAmpliadaTitulo.set(titulo);
  }

  fecharAmpliarFoto() {
    this.fotoAmpliadaUrl.set(null);
  }

  private estadoInicial(): CreateVisitante {
    const prest = this.modo() === 'prestador';
    return {
      nome: '',
      doc_identificacao: '',
      id_apartamento: 0,
      is_visitante: prest ? 0 : 1,
      is_prestador: prest ? 1 : 0,
      tag_rfid: '',
      // Janela de validade padrão: a partir de agora, por 4h. O operador ajusta.
      data_hora_inicio: (this.inicioPadrao = this.localDateTime(0)),
      data_hora_termino: (this.terminoPadrao = this.localDateTime(4)),
    };
  }

  /** "YYYY-MM-DDTHH:mm" em hora local (formato do input datetime-local). */
  private localDateTime(horas = 0): string {
    // Hora do SERVIDOR: com o relógio do computador da portaria adiantado, a
    // janela começava no futuro e o PIN/rosto não abriam até o servidor alcançar.
    // Formatado em Brasilia (a API le o texto como horario de Brasilia), nao no fuso do navegador.
    return formatarSaoPauloLocal(this.agoraMs() + horas * 3600_000);
  }

  getMapUrl(d: any): SafeResourceUrl | null {
    if (!d || !d.visitante) return null;
    const cond = d.visitante.condominio;
    if (!cond) return null;

    const bloco = d.visitante.blocoAptoAtual || '';
    let query = '';

    if (typeof cond === 'object') {
      const end = cond.enderecoRel;
      if (end && (end.rua || end.cidade)) {
        const addressStr = `${end.rua || ''}, ${end.numero || ''}, ${end.cidade || ''} - ${end.uf || ''}`;
        query = `${addressStr} ${bloco ? ' ' + bloco : ''}`;
      } else {
        query = `${cond.nome || ''} ${bloco ? ' ' + bloco : ''}`;
      }
    } else if (typeof cond === 'string') {
      query = `${cond} ${bloco ? ' ' + bloco : ''}`;
    }

    if (!query) return null;
    const url = `https://maps.google.com/maps?q=${encodeURIComponent(query)}&t=&z=17&ie=UTF8&iwloc=&output=embed`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }

  getShareRouteLink(d: any): string {
    if (!d || !d.visitante) return '';
    const cond = d.visitante.condominio;
    if (!cond) return '';

    const bloco = d.visitante.blocoAptoAtual || '';
    let query = '';

    if (typeof cond === 'object') {
      const end = cond.enderecoRel;
      if (end && (end.rua || end.cidade)) {
        const addressStr = `${end.rua || ''}, ${end.numero || ''}, ${end.cidade || ''} - ${end.uf || ''}`;
        query = `${addressStr} ${bloco ? ' ' + bloco : ''}`;
      } else {
        query = `${cond.nome || ''} ${bloco ? ' ' + bloco : ''}`;
      }
    } else if (typeof cond === 'string') {
      query = `${cond} ${bloco ? ' ' + bloco : ''}`;
    }

    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  getCondominioNome(cond: any): string {
    if (!cond) return '';
    if (typeof cond === 'object') return cond.nome || '';
    return String(cond);
  }
}

/**
 * Bloco e apto de volta do rótulo da API ("Bloco B · Apto 104", "Apto 205", "Bloco A"),
 * que é o que a lista traz de cada unidade visitada.
 */
export function unidadeDoRotulo(rotulo: string | null | undefined): { bloco: string | null; apto: string | null } {
  const r = (rotulo ?? '').trim();
  const m = /^(?:(.*?) · )?Apto (.+)$/.exec(r);
  if (m) return { bloco: m[1] ?? null, apto: m[2] };
  return { bloco: r || null, apto: null };
}
