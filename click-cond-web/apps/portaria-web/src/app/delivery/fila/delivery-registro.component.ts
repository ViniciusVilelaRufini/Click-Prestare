import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DeliveryStore } from '../delivery.store';
import { UnidadeLabelPipe } from '../../shared/unidade-label.pipe';
import { unidadeExata } from '../shared/unidade-busca';

/** Formulário "Entregador chegou": entregador que chegou sem aviso do morador. */
@Component({
  selector: 'app-delivery-registro',
  standalone: true,
  host: { class: 'block' },
  imports: [FormsModule, UnidadeLabelPipe],
  templateUrl: './delivery-registro.component.html',
})
export class DeliveryRegistroComponent {
  readonly store = inject(DeliveryStore);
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
