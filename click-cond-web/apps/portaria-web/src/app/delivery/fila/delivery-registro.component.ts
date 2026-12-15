import { ChangeDetectorRef, Component, computed, ElementRef, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InterfoneApi, FacialParaLigar } from '../../interfone/interfone.api';
import { InterfoneStore } from '../../interfone/interfone.store';
import { DeliveryStore } from '../delivery.store';
import { UnidadeLabelPipe } from '../../shared/unidade-label.pipe';
import { MaskDocPipe } from '../../shared/mask-doc.pipe';
import { unidadeExata } from '../shared/unidade-busca';
import { textoEstadoLigacao } from '../../interfone/estado-ligacao';

/** Teto da foto automática antes do registro: sem resposta, a entrega vai sem esperar mais. */
const ESPERA_FOTO_MS = 3_000;

/** Chave para comparar empresas sem acento, caixa ou espaços ("Mercado Livre" = "mercadolivre"). */
function chaveEmpresa(t: string): string {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** "52998224725" → "529.982.247-25". */
function formatarCpf(d: string): string {
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** Formulário "Entregador chegou": entregador que chegou sem aviso do morador. */
@Component({
  selector: 'app-delivery-registro',
  standalone: true,
  host: { class: 'block' },
  imports: [FormsModule, UnidadeLabelPipe, MaskDocPipe],
  templateUrl: './delivery-registro.component.html',
})
export class DeliveryRegistroComponent implements OnDestroy {
  readonly store = inject(DeliveryStore);
  readonly interfone = inject(InterfoneStore);
  private readonly interfoneApi = inject(InterfoneApi);
  private readonly cdr = inject(ChangeDetectorRef);
  /** Faciais que o console pode chamar (só com o interfone ativo). */
  readonly faciais = signal<FacialParaLigar[]>([]);
  private ultimoNomeIA: string | null = null;
  /** Último nome que esta tela escreveu no "Nome" do cadastro rápido (M5). */
  private ultimoNomeRapidoIA: string | null = null;
  /** Último CPF (formatado) que esta tela escreveu no "CPF ou RG" do cadastro rápido. */
  private ultimoDocumentoIA: string | null = null;
  /** Chamada e abertura do formulário já vistas pelo efeito de reinício (o fim da chamada não reinicia). */
  private chamadaVista: number | null = null;
  private aberturasVistas: number | undefined;
  /** Última unidade / plataforma que a IA preencheu (só estas a IA pode trocar depois). */
  private ultimaUnidadeIA: number | null = null;
  private ultimaPlataformaIA: string | null = null;
  /** O porteiro escolheu/limpou/digitou a unidade (ou a plataforma) nesta ligação: a IA não escreve mais nela. */
  private unidadeMexida = false;
  private plataformaMexida = false;
  private readonly unidadeOuvida = computed(() => this.interfone.sugestaoHospedada()?.unidade?.id_apartamento ?? null);
  private readonly empresaOuvida = computed(() => this.interfone.sugestaoHospedada()?.empresa?.trim() ?? '');
  private readonly iaNaTela = computed(() => this.interfone.donoDaHospedagem() === 'delivery');
  /** Chamada cujo vínculo a API recusou: o próximo envio vai sem `id_chamada_interfone`. */
  private chamadaRejeitada: number | null = null;
  private readonly videoLigacao = viewChild<ElementRef<HTMLVideoElement>>('videoLigacao');
  /** Facial que o porteiro mandou ligar (o nome aparece já na discagem, antes de a API devolver a chamada). */
  readonly facialEmLigacao = signal('');
  /** Chamada cuja foto da entrada já foi tirada aqui ("Tirar foto" ou antes do registro). */
  readonly fotoTiradaNaChamada = signal<number | null>(null);
  /** Tirando a foto automática antes do POST (o botão de enviar espera). */
  readonly preparandoRegistro = signal(false);
  private destruido = false;
  /** Relógio da linha de estado (1 s, só com a ligação no formulário). */
  readonly agora = signal(Date.now());
  readonly plataformas = ['iFood', 'Rappi', '99Food', 'Mercado Livre', 'Shopee', 'Amazon'];
  /** Posição da opção destacada na lista de unidades (-1 = nenhuma). */
  readonly destaque = signal(-1);
  /** "Outra" foi tocada: mostra o campo mesmo com o texto ainda vazio. */
  readonly outraAberta = signal(false);
  /** Enter com o mesmo número em vários blocos: pede para escolher na lista. */
  readonly ambigua = signal(false);
  readonly classeOpcao = 'ps-btn ps-btn-sec ps-btn-sm';
  readonly classeSelecionada = 'outline outline-2 [outline-color:var(--ink)]';
  private readonly campoUnidade = viewChild<ElementRef<HTMLInputElement>>('campoUnidade');

  constructor() {
    // Foco na Unidade sempre que o formulário abre (botão ou ?registrar=1) e ao voltar para a busca.
    effect(() => {
      this.store.aberturasRegistro();
      this.campoUnidade()?.nativeElement.focus();
    });
    // O <video> do formulário espelha o stream do painel global (o áudio continua lá).
    effect(() => {
      const el = this.videoLigacao()?.nativeElement ?? null;
      untracked(() => this.interfone.espelharVideo(el));
    });
    // A IA ouviu o nome do entregador: vai para a busca, sem trocar quem o porteiro já escolheu.
    effect(() => {
      const nome = this.interfone.nomeOuvidoHospedado();
      const dono = this.iaNaTela();
      untracked(() => {
        if (!dono || !nome || this.store.entregadorDoRegistro()) return;
        const atual = this.store.buscaEntregadorRegistro();
        // Só escreve em campo vazio ou que ainda tem o último nome que esta tela escreveu (nunca sobre o que o porteiro digitou).
        if (atual === '' || atual === this.ultimoNomeIA) {
          this.store.buscaEntregadorRegistro.set(nome);
          this.ultimoNomeIA = nome;
        }
      });
    });
    // M5 + bancada 15/12 (D2): cadastro rápido aberto → o nome da IA vai direto para o "Nome" dele (também quando
    // ele abre depois). Fechado → só pré-preenche quando a busca com o nome da IA não achou ninguém (sem abrir).
    // D1: o cadastro rápido é objeto simples; a escrita sai fora do efeito e pede nova checagem (aplicarFora).
    effect(() => {
      const nome = this.interfone.nomeOuvidoHospedado();
      const dono = this.iaNaTela();
      this.store.cadastrandoNoRegistro();
      this.store.entregadoresParaRegistro();
      untracked(() => this.aplicarFora(() => {
        const s = this.store;
        if (!dono || !nome || s.entregadorDoRegistro()) return;
        if (!s.cadastrandoNoRegistro()) {
          if (s.entregadoresParaRegistro().length > 0) return;
          if (s.buscaEntregadorRegistro() !== nome) return; // a busca não é a da IA
        }
        const atual = s.cadastroRapido.nome;
        // Mesma regra da busca: nunca sobre o que o porteiro digitou.
        if (atual !== nome && (atual === '' || atual === this.ultimoNomeRapidoIA)) {
          s.cadastroRapido.nome = nome;
          this.ultimoNomeRapidoIA = nome;
        }
      }));
    });
    // CPF ouvido pela IA → "CPF ou RG" do cadastro rápido aberto (ou quando ele abrir), formatado, com a mesma regra.
    effect(() => {
      const cpf = this.interfone.sugestaoHospedada()?.cpf ?? null;
      const dono = this.iaNaTela();
      this.store.cadastrandoNoRegistro();
      untracked(() => this.aplicarFora(() => {
        const s = this.store;
        if (!dono || !cpf || !/^\d{11}$/.test(cpf) || !s.cadastrandoNoRegistro() || s.entregadorDoRegistro()) return;
        const doc = formatarCpf(cpf);
        const atual = s.cadastroRapido.documento;
        if (atual !== doc && (atual === '' || atual === this.ultimoDocumentoIA)) {
          s.cadastroRapido.documento = doc;
          this.ultimoDocumentoIA = doc;
        }
      }));
    });
    // Nova ligação ou formulário reaberto: o porteiro ainda não mexeu em nada.
    // Só quando o id da chamada muda para outro não nulo, ou o formulário reabre: o fim da chamada (null) não reinicia,
    // senão uma sugestão tardia repreencheria a unidade que o porteiro limpou com "Trocar".
    effect(() => {
      const c = this.interfone.chamadaHospedada() as { id?: number } | null;
      const idChamada = c?.id ?? null;
      const aberturas = this.store.aberturasRegistro();
      untracked(() => {
        const outraChamada = idChamada !== null && idChamada !== this.chamadaVista;
        const reaberto = aberturas !== this.aberturasVistas;
        if (idChamada !== null) this.chamadaVista = idChamada;
        this.aberturasVistas = aberturas;
        // O cadastro rápido volta vazio a cada abertura; numa nova ligação, o que a IA escreveu antes ela ainda refina.
        if (reaberto) {
          this.ultimoNomeRapidoIA = null;
          this.ultimoDocumentoIA = null;
        }
        if (!outraChamada && !reaberto) return;
        this.unidadeMexida = false;
        this.plataformaMexida = false;
        this.ultimaUnidadeIA = null;
        this.ultimaPlataformaIA = null;
      });
    });
    // A IA ouviu a unidade: escolhe se o porteiro não mexeu; troca só o que ela mesma escolheu.
    effect(() => {
      const idUnidade = this.unidadeOuvida();
      const dono = this.iaNaTela();
      untracked(() => this.aplicarFora(() => {
        if (!dono || idUnidade === null || this.unidadeMexida || this.ocupadoRegistrando()) return;
        if (this.store.buscaUnidade().trim() !== '') return;
        if (!this.store.unidadesRegistro().some((u) => u.id === idUnidade)) return;
        const atual = this.store.registro.id_apartamento;
        if (atual === idUnidade) return;
        if (atual == null || atual === this.ultimaUnidadeIA) {
          this.ultimaUnidadeIA = idUnidade;
          this.destaque.set(-1);
          this.ambigua.set(false);
          this.store.escolherUnidade(idUnidade);
        }
      }));
    });
    // A IA ouviu a empresa: marca o botão (ou "Outra" com o nome), com a mesma regra.
    effect(() => {
      const empresa = this.empresaOuvida();
      const dono = this.iaNaTela();
      untracked(() => this.aplicarFora(() => {
        if (!dono || !empresa || this.plataformaMexida || this.ocupadoRegistrando()) return;
        const atual = this.store.registro.plataforma;
        if (atual !== '' && atual !== this.ultimaPlataformaIA) return;
        const chip = this.plataformas.find((p) => chaveEmpresa(p) === chaveEmpresa(empresa));
        this.ultimaPlataformaIA = chip ?? empresa;
        this.outraAberta.set(!chip);
        this.store.registro.plataforma = chip ?? empresa;
      }));
    });
    effect(() => {
      const ativo = this.interfone.ativo();
      untracked(() => this.carregarFaciais(ativo));
    });
    effect((onCleanup) => {
      if (!this.ligacaoNoFormulario()) return;
      const t = setInterval(() => this.agora.set(Date.now()), 1000);
      onCleanup(() => clearInterval(t));
    });
  }

  /**
   * `store.registro` é um objeto simples (não signal): escrever nele dentro do efeito, em plena detecção de mudanças,
   * deixa a tela velha. Roda logo depois (microtask) e pede nova checagem.
   */
  private aplicarFora(fn: () => void): void {
    queueMicrotask(() => {
      if (this.destruido) return;
      fn();
      this.cdr.markForCheck();
    });
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.interfone.espelharVideo(null);
    this.soltarLigacao();
  }

  private carregarFaciais(ativo: boolean): void {
    if (!ativo) {
      this.faciais.set([]);
      return;
    }
    this.interfoneApi.faciaisParaLigar().subscribe({
      next: (lista) => this.faciais.set(Array.isArray(lista) ? lista : []),
      error: () => this.faciais.set([]),
    });
  }

  /** A ligação desta tela está de pé (vídeo e botões no formulário). */
  modoLigacao(): boolean {
    return this.interfone.donoDaHospedagem() === 'delivery' && !!this.interfone.chamadaHospedada();
  }

  /** A ligação do Delivery está discando ou de pé: o formulário mostra o portão e o estado dela. */
  ligacaoNoFormulario(): boolean {
    return this.interfone.donoDaHospedagem() === 'delivery' && (this.interfone.discando() || !!this.interfone.chamadaHospedada());
  }

  /** "Ligando…", "Chamando o facial…", "Em conversa · 0:17" (o mesmo cabeçalho do painel Liberar). */
  estadoLigacao(): string {
    this.agora(); // o relógio (1 s) relê o tempo
    return textoEstadoLigacao(this.interfone);
  }

  /** Portão da ligação: o da chamada; na discagem, o facial clicado. */
  portaoLigacao(): string {
    const c = this.interfone.chamadaHospedada() as { portao?: string | null } | null;
    return c?.portao || this.facialEmLigacao() || 'Facial';
  }

  interfoneOcupado(): boolean {
    return !!this.interfone.emChamada() || this.interfone.discando() || this.interfone.atendendo() !== null;
  }

  ligar(f: FacialParaLigar): void {
    if (!f.registrado || this.interfoneOcupado()) return;
    this.facialEmLigacao.set(f.nome);
    void this.interfone.ligarFacialNoDelivery(f.id, f.nome);
  }

  /** Devolve a ligação ao painel global (não encerra), só se ela é desta tela. */
  private soltarLigacao(): void {
    if (this.interfone.donoDaHospedagem() === 'delivery') this.interfone.devolverAoPainelGlobal(null);
  }

  cancelar(): void {
    this.soltarLigacao();
    this.store.fecharRegistro();
  }

  /** A ligação do Delivery está em conversa com o cadastro escondido aberto: a foto pode sair. */
  podeTirarFoto(): boolean {
    const c = this.interfone.chamadaHospedada() as { id?: number } | null;
    const cad = this.interfone.cadastroHospedado() as { chamada?: { id?: number } } | null;
    return this.modoLigacao() && this.interfone.estado() === 'em_chamada' && !!c && cad?.chamada?.id === c.id;
  }

  /** Mensagem da foto: o erro do facial (no cadastro escondido) ou "Foto tirada.". */
  mensagemFoto(): { erro: boolean; texto: string } | null {
    const cad = this.interfone.cadastroHospedado() as { mensagem?: { tipo: string; texto: string } | null } | null;
    if (cad?.mensagem?.tipo === 'erro') return { erro: true, texto: cad.mensagem.texto };
    const c = this.interfone.chamadaHospedada() as { id?: number } | null;
    return c && this.fotoTiradaNaChamada() === c.id ? { erro: false, texto: 'Foto tirada.' } : null;
  }

  /** "Tirar foto": a foto da entrada fica na chamada (a fila e o histórico mostram). */
  async tirarFoto(): Promise<void> {
    if (!this.podeTirarFoto() || this.interfone.fotografando()) return;
    const id = (this.interfone.chamadaHospedada() as { id: number }).id;
    const r = await this.interfone.tirarFotoNoDelivery();
    if (r?.ok) this.fotoTiradaNaChamada.set(id);
  }

  /** Registra; com ligação do facial feita aqui, a entrega fica ligada à chamada (se ela ainda existir). */
  registrar(): void {
    if (this.preparandoRegistro() || this.store.salvandoRegistro()) return;
    // I1: com a ligação viva e sem foto tirada, a foto sai antes do POST (até 3 s; falha não impede o registro).
    const c = this.interfone.chamadaHospedada() as { id?: number } | null;
    const semFoto = this.podeTirarFoto() && !!c && this.fotoTiradaNaChamada() !== c.id && this.interfone.idChamadaHospedadaParaVinculo() === c.id;
    if (!semFoto || !this.store.validarRegistro()) return this.enviarRegistro();
    this.preparandoRegistro.set(true);
    const id = c!.id!;
    const foto = this.interfone.tirarFotoNoDelivery().then(
      (r) => {
        if (r?.ok) this.fotoTiradaNaChamada.set(id);
      },
      () => undefined,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const teto = new Promise<void>((r) => (timer = setTimeout(r, ESPERA_FOTO_MS)));
    void Promise.race([foto, teto]).then(() => {
      clearTimeout(timer);
      this.preparandoRegistro.set(false);
      // Cancelou (ou saiu da tela) esperando a foto: a entrega não vai.
      if (this.destruido || !this.store.registrando()) return;
      this.enviarRegistro();
    });
  }

  private enviarRegistro(): void {
    const atual = this.interfone.idChamadaHospedadaParaVinculo();
    if (this.chamadaRejeitada !== null && atual !== this.chamadaRejeitada) this.chamadaRejeitada = null;
    const id = atual !== null && atual === this.chamadaRejeitada ? null : atual;
    this.store.registrarEntrega({
      idChamadaInterfone: id,
      aoVinculoRejeitado: () => (this.chamadaRejeitada = id),
      aoRegistrar: () => this.interfone.concluirHospedagemDelivery(),
    });
  }

  private ocupadoRegistrando(): boolean {
    return this.preparandoRegistro() || this.store.salvandoRegistro();
  }

  /** Selo da escuta da IA (null: sem estado ou já encerrada). */
  textoEscuta(): string | null {
    const e = this.interfone.escutaHospedada();
    return e === 'ouvindo' ? 'IA ouvindo' : e === 'indisponivel' ? 'IA indisponível' : null;
  }

  /** "Outra" fica marcada quando o valor não é nenhum dos botões. */
  ehOutra(): boolean {
    const p = this.store.registro.plataforma;
    return this.outraAberta() || (!!p && !this.plataformas.includes(p));
  }

  escolherPlataforma(nome: string): void {
    this.plataformaMexida = true;
    this.outraAberta.set(false);
    this.store.registro.plataforma = nome;
  }

  escolherOutra(): void {
    this.plataformaMexida = true;
    this.outraAberta.set(true);
    if (this.plataformas.includes(this.store.registro.plataforma)) this.store.registro.plataforma = '';
  }

  digitarOutra(texto: string): void {
    this.plataformaMexida = true;
    this.store.registro.plataforma = texto;
  }

  digitarUnidade(texto: string): void {
    this.unidadeMexida = true;
    this.store.buscaUnidade.set(texto);
    this.destaque.set(-1);
    this.ambigua.set(false);
  }

  escolherUnidade(id: number | null): void {
    this.unidadeMexida = true;
    this.destaque.set(-1);
    this.ambigua.set(false);
    this.store.escolherUnidade(id);
  }

  idOpcao(i: number): string {
    return `registro-unidade-op-${i}`;
  }

  /**
   * ↑/↓ movem o destaque; Enter escolhe a destacada, a única sugestão ou a correspondência exata única
   * (A1 entre A10…A14), sem enviar o formulário.
   */
  teclaUnidade(ev: KeyboardEvent): void {
    const lista = this.store.sugestoesUnidade();
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      if (!lista.length) return;
      ev.preventDefault();
      const passo = ev.key === 'ArrowDown' ? 1 : -1;
      const atual = this.destaque();
      const prox = atual < 0 ? (passo > 0 ? 0 : lista.length - 1) : (atual + passo + lista.length) % lista.length;
      this.destaque.set(prox);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const alvo = lista[this.destaque()]
        ?? (lista.length === 1 ? lista[0] : unidadeExata(this.store.buscaUnidade(), this.store.unidadesRegistro()));
      if (alvo) this.escolherUnidade(alvo.id);
      else this.ambigua.set(lista.length > 1 && this.store.buscaUnidade().trim() !== '');
    }
  }

  /** Enter na busca de entregador: escolhe se só um livre aparece; nunca envia o formulário. */
  enterEntregador(ev: Event): void {
    ev.preventDefault();
    const livres = this.store.entregadoresParaRegistro().filter((e) => e.status !== 'BLOQUEADO');
    if (livres.length === 1) this.store.escolherEntregadorRegistro(livres[0].id);
  }

  /** Enter no cadastro rápido salva o entregador (não envia a entrega pela metade). */
  enterCadastroRapido(ev: Event): void {
    ev.preventDefault();
    this.store.cadastrarEntregadorNoRegistro();
  }
}
