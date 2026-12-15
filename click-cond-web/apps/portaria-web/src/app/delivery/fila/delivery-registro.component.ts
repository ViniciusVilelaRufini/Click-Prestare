import { Component, ElementRef, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InterfoneApi, FacialParaLigar } from '../../interfone/interfone.api';
import { InterfoneStore } from '../../interfone/interfone.store';
import { DeliveryStore } from '../delivery.store';
import { UnidadeLabelPipe } from '../../shared/unidade-label.pipe';
import { unidadeExata } from '../shared/unidade-busca';
import { textoEstadoLigacao } from '../../interfone/estado-ligacao';

/** Formulário "Entregador chegou": entregador que chegou sem aviso do morador. */
@Component({
  selector: 'app-delivery-registro',
  standalone: true,
  host: { class: 'block' },
  imports: [FormsModule, UnidadeLabelPipe],
  templateUrl: './delivery-registro.component.html',
})
export class DeliveryRegistroComponent implements OnDestroy {
  readonly store = inject(DeliveryStore);
  readonly interfone = inject(InterfoneStore);
  private readonly interfoneApi = inject(InterfoneApi);
  /** Faciais que o console pode chamar (só com o interfone ativo). */
  readonly faciais = signal<FacialParaLigar[]>([]);
  private ultimoNomeIA: string | null = null;
  /** Chamada cujo vínculo a API recusou: o próximo envio vai sem `id_chamada_interfone`. */
  private chamadaRejeitada: number | null = null;
  private readonly videoLigacao = viewChild<ElementRef<HTMLVideoElement>>('videoLigacao');
  /** Facial que o porteiro mandou ligar (o nome aparece já na discagem, antes de a API devolver a chamada). */
  readonly facialEmLigacao = signal('');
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
      untracked(() => {
        if (!nome || this.store.entregadorDoRegistro()) return;
        const atual = this.store.buscaEntregadorRegistro();
        // Só escreve em campo vazio ou que ainda tem o último nome que esta tela escreveu (nunca sobre o que o porteiro digitou).
        if (atual === '' || atual === this.ultimoNomeIA) {
          this.store.buscaEntregadorRegistro.set(nome);
          this.ultimoNomeIA = nome;
        }
      });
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

  ngOnDestroy(): void {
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

  /** Registra; com ligação do facial feita aqui, a entrega fica ligada à chamada (se ela ainda existir). */
  registrar(): void {
    const atual = this.interfone.idChamadaHospedadaParaVinculo();
    if (this.chamadaRejeitada !== null && atual !== this.chamadaRejeitada) this.chamadaRejeitada = null;
    const id = atual !== null && atual === this.chamadaRejeitada ? null : atual;
    this.store.registrarEntrega({
      idChamadaInterfone: id,
      aoVinculoRejeitado: () => (this.chamadaRejeitada = id),
      aoRegistrar: () => this.interfone.concluirHospedagemDelivery(),
    });
  }

  /** "Outra" fica marcada quando o valor não é nenhum dos botões. */
  ehOutra(): boolean {
    const p = this.store.registro.plataforma;
    return this.outraAberta() || (!!p && !this.plataformas.includes(p));
  }

  escolherPlataforma(nome: string): void {
    this.outraAberta.set(false);
    this.store.registro.plataforma = nome;
  }

  escolherOutra(): void {
    this.outraAberta.set(true);
    if (this.plataformas.includes(this.store.registro.plataforma)) this.store.registro.plataforma = '';
  }

  digitarUnidade(texto: string): void {
    this.store.buscaUnidade.set(texto);
    this.destaque.set(-1);
    this.ambigua.set(false);
  }

  escolherUnidade(id: number | null): void {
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
