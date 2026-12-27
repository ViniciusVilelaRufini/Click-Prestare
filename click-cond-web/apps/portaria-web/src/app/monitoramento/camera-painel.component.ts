import { AfterViewInit, Component, ElementRef, OnDestroy, input, output, signal, viewChild } from '@angular/core';
import { Caixa } from './quem-ve';
import { FonteDeQuadro, medidasDaFonte } from './recorte-rosto';

export interface CameraDaPessoa {
  titulo: string;
  camera: string;
  fonte: FonteDeQuadro | null;
  /** Onde a pessoa está na imagem; null = a câmera não a vê agora. */
  caixa: Caixa | null;
  /** O rosto dela pode ser aberto de perto. */
  temRosto: boolean;
}

const INTERVALO_MS = 40;

/** Clicaram num boneco: a câmera que está vendo a pessoa, ao vivo, com ela marcada. Se ela muda de câmera, a imagem vai junto. */
@Component({
  selector: 'app-camera-painel',
  standalone: true,
  host: { '(document:keydown.escape)': 'fechar.emit()' },
  template: `
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" (click)="fechar.emit()">
      <section #janela class="ps-panel w-full max-w-[1100px] max-h-full overflow-y-auto" role="dialog" aria-modal="true" [attr.aria-label]="'Câmera que vê: ' + titulo()" (click)="$event.stopPropagation()" (keydown.tab)="prender($event)">
        <div class="ps-panel-head">
          <div class="min-w-0">
            <h2 class="ps-h2 truncate" data-teste="camera-titulo">{{ camera() }}</h2>
            <p class="ps-cap">{{ titulo() }}</p>
          </div>
          <div class="flex gap-2 shrink-0">
            @if (temRosto()) { <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="rosto.emit()">Ver rosto</button> }
            <button #voltar type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="fechar.emit()">Voltar</button>
          </div>
        </div>
        <div class="relative aspect-video max-h-[75vh] w-full bg-black overflow-hidden">
          <canvas #tela width="1280" height="720" class="absolute inset-0 w-full h-full object-contain"></canvas>
        </div>
        <p class="px-5 py-3 text-sm text-[var(--ink-muted)]" role="status" data-teste="camera-situacao">{{ situacao() }}</p>
      </section>
    </div>
  `,
})
export class CameraPainelComponent implements AfterViewInit, OnDestroy {
  /** Lido a cada imagem. */
  readonly ver = input.required<() => CameraDaPessoa | null>();
  readonly fechar = output<void>();
  readonly rosto = output<void>();

  readonly titulo = signal('Pessoa');
  readonly camera = signal('');
  readonly temRosto = signal(false);
  readonly situacao = signal('');
  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');
  private readonly janela = viewChild.required<ElementRef<HTMLElement>>('janela');
  private readonly voltar = viewChild.required<ElementRef<HTMLButtonElement>>('voltar');
  private readonly antes = document.activeElement as HTMLElement | null;
  private pedido = 0;
  private ultimo = -Infinity;
  private marca: { camera: string; caixa: Caixa } | null = null;

  ngAfterViewInit(): void {
    this.voltar().nativeElement.focus();
    this.pedido = requestAnimationFrame(this.quadro);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.pedido);
    this.antes?.focus?.();
  }

  /** O Tab não sai do painel. */
  prender(e: Event): void {
    e.preventDefault();
    const botoes = Array.from(this.janela().nativeElement.querySelectorAll('button'));
    const passo = (e as KeyboardEvent).shiftKey ? botoes.length - 1 : 1;
    botoes[(botoes.indexOf(document.activeElement as HTMLButtonElement) + passo) % botoes.length]?.focus();
  }

  private readonly quadro = (agora: number): void => {
    this.pedido = requestAnimationFrame(this.quadro);
    if (agora - this.ultimo < INTERVALO_MS) return;
    this.ultimo = agora;
    const v = this.ver()();
    if (!v) {
      this.situacao.set('Nenhuma câmera viu esta pessoa ainda.');
      return;
    }
    this.titulo.set(v.titulo);
    this.camera.set(v.camera);
    this.temRosto.set(v.temRosto);
    this.situacao.set(!v.fonte ? 'Esta câmera está sem imagem agora.' : v.caixa ? 'Ao vivo. A pessoa está marcada na imagem.' : 'Ao vivo. Foi a última câmera que viu esta pessoa; agora nenhuma a vê.');
    this.desenhar(v);
  };

  private desenhar({ fonte, caixa, camera }: CameraDaPessoa): void {
    const c = this.tela().nativeElement;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const { w, h } = fonte ? medidasDaFonte(fonte) : { w: 0, h: 0 };
    if (!fonte || !w || !h) return ctx.clearRect(0, 0, c.width, c.height);
    if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
    ctx.drawImage(fonte, 0, 0, w, h);
    if (!caixa) {
      this.marca = null;
      return;
    }
    const a = this.marca?.camera === camera ? this.marca.caixa : caixa;
    const anda = (k: keyof Caixa) => a[k] + (caixa[k] - a[k]) * 0.35;
    const m = { esq: anda('esq'), topo: anda('topo'), dir: anda('dir'), base: anda('base') };
    this.marca = { camera, caixa: m };
    ctx.strokeStyle = '#ffc83d';
    ctx.lineWidth = Math.max(2, w / 320);
    ctx.strokeRect(m.esq * w, m.topo * h, (m.dir - m.esq) * w, (m.base - m.topo) * h);
  }
}
