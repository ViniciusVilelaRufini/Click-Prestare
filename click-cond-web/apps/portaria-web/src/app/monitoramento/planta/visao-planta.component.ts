import { AfterViewInit, Component, ElementRef, OnDestroy, computed, effect, input, output, signal, untracked, viewChild } from '@angular/core';
import { RitmoDoDesenho } from '../ritmo-desenho';
import { PessoaNaCamera } from '../quem-ve';
import { Cor3 } from '../luz';
import { Desenho, Retangulo } from './desenho';
import { Mancha } from './movimento';
import { AchadoNaPlanta, CameraNoPalco, PalcoPlanta } from './palco-planta';

/** O condomínio em 3D, montado a partir da planta. */
@Component({
  selector: 'app-visao-planta',
  standalone: true,
  template: `
    <div class="relative aspect-[4/3] min-[760px]:aspect-[21/9] overflow-hidden" [class.bg-black]="!limpo()" [class.bg-[#ecedef]]="limpo()">
      <canvas #tela class="absolute inset-0 w-full h-full touch-none" [class.cursor-pointer]="sobre()" aria-label="Visão 3D do condomínio com as câmeras na planta" (pointerdown)="aperto = { x: $event.clientX, y: $event.clientY }" (pointerup)="soltou($event)" (pointermove)="passou($event)" (pointerleave)="saiu()"></canvas>
      @if (erro()) { <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Este navegador não conseguiu abrir a visão 3D. As câmeras continuam funcionando no botão Câmeras.</p> }
    </div>
    <div class="flex items-center justify-between gap-3 px-5 py-3 flex-wrap">
      <span class="text-sm text-[var(--ink-muted)]">{{ pontosCegos() ? 'Laranja: nenhuma câmera ligada mostra este lugar.' : 'Clique em uma pessoa, carro ou moto para abrir a câmera que mostra, ou no ponto ' + (limpo() ? 'azul' : 'amarelo') + ' de uma câmera. Ponto cinza: câmera sem imagem.' }}</span>
      <div class="flex items-center gap-2 flex-wrap">
        @if (desenho().andares.length > 1) {
          @for (a of desenho().andares; track $index) {
            <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="andar() !== $index" [attr.aria-pressed]="andar() === $index" (click)="andar.set($index)">{{ a.nome }}</button>
          }
        }
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="limpo()" [attr.aria-pressed]="!limpo()" data-teste="imagem-no-chao" (click)="trocarChao()">Imagem das câmeras</button>
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!pontosCegos()" [attr.aria-pressed]="pontosCegos()" (click)="pontosCegos.set(!pontosCegos())">Pontos cegos</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="palco?.olhar('geral')">Geral</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="palco?.olhar('alto')">Do alto</button>
      </div>
    </div>
  `,
})
export class VisaoPlantaComponent implements AfterViewInit, OnDestroy {
  readonly desenho = input.required<Desenho>();
  /** Endereço da imagem de cada planta. */
  readonly plantas = input<Record<string, string>>({});
  /** Lido a cada quadro: a imagem de cada câmera agora. */
  readonly cameras = input.required<() => Record<string, CameraNoPalco>>();
  readonly camera = output<string>();
  /** Clicaram numa pessoa ou num veículo. */
  readonly pessoa = output<number>();

  readonly andar = signal(0);
  readonly pontosCegos = signal(false);
  /** O mapa claro, só com o que está nele; senão, a imagem das câmeras deitada no chão. */
  readonly mapaLimpo = signal(true);
  readonly limpo = computed(() => this.mapaLimpo() && !this.pontosCegos());
  readonly erro = signal(false);
  readonly sobre = signal(false);
  aperto: { x: number; y: number } | null = null;
  palco: PalcoPlanta | null = null;
  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');
  private readonly pronto = signal(false);
  private readonly ritmo = new RitmoDoDesenho();
  private pedido = 0;

  constructor() {
    effect(() => {
      const [d, n] = [this.desenho(), this.andar()];
      const planta = this.plantas()[d.andares[n]?.planta?.id ?? ''] ?? null;
      if (this.pronto()) untracked(() => this.palco?.mostrar(d, n, planta));
    });
  }

  trocarChao(): void {
    this.mapaLimpo.set(!this.limpo());
    this.pontosCegos.set(false);
  }

  ngAfterViewInit(): void {
    try {
      this.palco = new PalcoPlanta(this.tela().nativeElement);
    } catch {
      this.erro.set(true);
      return;
    }
    // Abre no primeiro andar que tem câmera.
    const andares = Object.values(this.desenho().encaixes).map((e) => e.andar);
    if (andares.length) this.andar.set(Math.min(...andares));
    this.pronto.set(true);
    this.pedido = requestAnimationFrame(this.quadro);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.pedido);
    this.palco?.fechar();
  }

  ler(andar: number, camera: string, achados: AchadoNaPlanta[]): void {
    if (andar === this.andar()) this.palco?.ler(camera, achados, performance.now());
  }

  lerVeiculos(andar: number, camera: string, chao: Retangulo[], manchas: Mancha[], corDe: (m: Mancha) => Cor3 | undefined): { deles: Set<Mancha>; estacionados: Mancha[] } {
    return (andar === this.andar() && this.palco?.lerVeiculos(camera, chao, manchas, performance.now(), corDe)) || { deles: new Set(), estacionados: [] };
  }

  /** A câmera que está vendo a pessoa ou o veículo agora. */
  quemVe(id: number, atual?: string): PessoaNaCamera | null {
    return this.palco?.pessoa(id, atual) ?? null;
  }

  /** A pessoa vem antes: ela passa na frente da marca da câmera. */
  private em(e: PointerEvent): { pessoa: number | null; camera: string | null } {
    const r = this.tela().nativeElement.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    return { pessoa: this.palco?.apontar(x, y) ?? null, camera: this.palco?.cameraEm(x, y) ?? null };
  }

  soltou(e: PointerEvent): void {
    const parado = this.aperto && Math.hypot(e.clientX - this.aperto.x, e.clientY - this.aperto.y) < 6;
    this.aperto = null;
    if (!parado) return;
    const { pessoa, camera } = this.em(e);
    if (pessoa !== null) this.pessoa.emit(pessoa);
    else if (camera) this.camera.emit(camera);
  }

  passou(e: PointerEvent): void {
    if (e.buttons) return;
    const { pessoa, camera } = this.em(e);
    this.sobre.set(pessoa !== null || !!camera);
  }

  saiu(): void {
    this.sobre.set(false);
    this.palco?.largar();
  }

  private readonly quadro = (agora: number): void => {
    this.pedido = requestAnimationFrame(this.quadro);
    if (this.ritmo.desenhar(agora, !!this.palco?.temGente)) this.palco?.desenhar(this.cameras()(), this.pontosCegos(), this.mapaLimpo(), agora);
  };
}
