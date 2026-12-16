import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FacialParaLigar, InterfoneApi } from './interfone.api';
import { InterfoneStore } from './interfone.store';

/** O serviço de voz informa o registro dos faciais a cada 60 s: a lista acompanha no mesmo ritmo. */
const ATUALIZAR_MS = 60_000;
const FORA_DA_CENTRAL = 'O facial não está conectado à central agora.';

/**
 * "Ligar para o facial": o porteiro chama o terminal facial do portão para falar com quem está lá. O painel da
 * chamada mostra o vídeo do facial, Mudo/Encerrar e "Abrir portão" (com motivo). Facial fora da central: LIGAR
 * desabilitado. Zoneless: a resposta da API e o timer gravam em signal.
 */
@Component({
  selector: 'app-ligar-facial',
  standalone: true,
  host: { class: 'block' },
  template: `
    <section class="ps-panel" aria-labelledby="titulo-ligar-facial" data-guia-livre data-guia="interfone-ligar-facial">
      <div class="ps-panel-head">
        <h2 id="titulo-ligar-facial" class="ps-h2">Ligar para o facial</h2>
        <span class="ps-cap">Vídeo do portão</span>
      </div>
      @if (erro()) {
        <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--line-100)]">
          <p role="alert" class="text-sm text-[var(--ink-muted)]">{{ erro() }}</p>
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()">Tentar de novo</button>
        </div>
      }
      @for (f of faciais(); track f.id) {
        <div class="flex items-center gap-3 px-4 py-2 border-b border-[var(--line-100)] last:border-b-0" data-teste="facial-ligar">
          <span class="ps-dot shrink-0" [class.ps-dot-ok]="f.registrado" [class.ps-dot-danger]="!f.registrado" aria-hidden="true"></span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium truncate">{{ f.nome }}</p>
            <p class="ps-cap">{{ f.registrado ? 'Conectado' : 'Desconectado' }}</p>
          </div>
          <button
            type="button"
            class="ps-btn ps-btn-sec ps-btn-sm disabled:opacity-40"
            [disabled]="ocupado() || !f.registrado"
            [attr.title]="f.registrado ? null : foraDaCentral"
            [attr.aria-label]="'Ligar para ' + f.nome"
            (click)="ligar(f)"
          >Ligar</button>
        </div>
      } @empty {
        @if (!erro()) {
          <p class="ps-cap px-4 py-3" data-teste="sem-faciais">
            {{ carregando() ? 'Carregando…' : 'Nenhum facial com interfone configurado neste condomínio.' }}
          </p>
        }
      }
    </section>
  `,
})
export class LigarFacialComponent {
  readonly store = inject(InterfoneStore);
  private readonly api = inject(InterfoneApi);

  readonly faciais = signal<FacialParaLigar[]>([]);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  readonly foraDaCentral = FORA_DA_CENTRAL;
  readonly ocupado = computed(() => !!this.store.emChamada() || this.store.discando() || this.store.atendendo() !== null);

  constructor() {
    this.carregar();
    const t = setInterval(() => this.carregar(true), ATUALIZAR_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }

  /** `silencioso`: a atualização periódica não troca a lista por erro (fica a última que veio). */
  carregar(silencioso = false): void {
    if (!silencioso) {
      this.erro.set(null);
      this.carregando.set(true);
    }
    this.api.faciaisParaLigar().subscribe({
      next: (lista) => {
        this.carregando.set(false);
        this.erro.set(null);
        this.faciais.set(Array.isArray(lista) ? lista : []);
      },
      error: () => {
        this.carregando.set(false);
        if (!silencioso) this.erro.set('Não foi possível carregar os faciais.');
      },
    });
  }

  ligar(f: FacialParaLigar): void {
    if (!f.registrado || this.ocupado()) return;
    void this.store.ligarFacial(f.id, f.nome);
  }
}
