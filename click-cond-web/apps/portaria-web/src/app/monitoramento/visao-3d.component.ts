import { AfterViewInit, Component, ElementRef, OnDestroy, Signal, input, output, signal, viewChild } from '@angular/core';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Cena, IdCamera, Ponto } from './cena';
import { LeituraCorpos } from './corpo';
import { Palco3d } from './palco-3d';
import { RitmoDoDesenho } from './ritmo-desenho';

/** Molde 3D do local com o vídeo das câmeras projetado nas superfícies e um manequim no lugar de cada pessoa. */
@Component({
  selector: 'app-visao-3d',
  standalone: true,
  template: `
    <div class="relative aspect-[4/3] min-[760px]:aspect-[21/9] bg-black overflow-hidden">
      <canvas #tela class="absolute inset-0 w-full h-full touch-none" [class.cursor-pointer]="sobrePessoa()" aria-label="Visão 3D do local com as câmeras unidas" (pointerdown)="apertou($event)" (pointerup)="soltou($event)" (pointermove)="passou($event)" (pointerleave)="saiu()"></canvas>
      @if (estado() === 'carregando') {
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Montando o ambiente…</p>
      } @else if (estado() === 'erro') {
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Este navegador não conseguiu abrir a visão 3D. As câmeras continuam funcionando abaixo.</p>
      }
    </div>
    <div class="flex items-center justify-between gap-3 px-5 py-3 flex-wrap">
      <span class="text-sm text-[var(--ink-muted)]">{{ soAoVivo() ? 'Em cinza: nenhuma câmera enxerga agora.' : 'Cada manequim repete os movimentos de uma pessoa. Clique nele para abrir a câmera que a vê.' }}</span>
      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!soAoVivo()" [attr.aria-pressed]="soAoVivo()" (click)="soAoVivo.set(!soAoVivo())">Só o ao vivo</button>
        @if (podeEspelhar) {
          <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!espelhando()" [attr.aria-pressed]="espelhando()" (click)="alternarTela()">Minha tela no monitor</button>
        }
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="olhar('geral')">Geral</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="olhar('alto')">Do alto</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="olhar('dentro')">De dentro</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="olhar('volta')">Olhar para trás</button>
      </div>
    </div>
  `,
})
export class Visao3dComponent implements AfterViewInit, OnDestroy {
  readonly cena = input.required<Cena>();
  readonly telaFacial = input.required<HTMLCanvasElement>();
  readonly telaWebcam = input.required<HTMLVideoElement>();
  readonly noAr = input.required<Record<IdCamera, boolean>>();
  readonly rostos = input.required<Record<IdCamera, RostoNoQuadro[]>>();
  /** O signal inteiro, lido a cada quadro: muda 30 vezes por segundo e não precisa redesenhar a página. */
  readonly corpos = input.required<Signal<Record<IdCamera, LeituraCorpos | null>>>();

  /** Clicaram numa pessoa: onde está a cabeça dela na cena. */
  readonly pessoa = output<Ponto>();
  readonly sobrePessoa = signal(false);
  private aperto: { x: number; y: number } | null = null;

  readonly estado = signal<'carregando' | 'pronto' | 'erro'>('carregando');
  readonly soAoVivo = signal(false);
  readonly espelhando = signal(false);
  readonly podeEspelhar = !!navigator.mediaDevices?.getDisplayMedia;
  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');

  private palco: Palco3d | null = null;
  private pedido = 0;
  private readonly ritmo = new RitmoDoDesenho();
  private destruida = false;

  async ngAfterViewInit(): Promise<void> {
    try {
      this.palco = new Palco3d(this.tela().nativeElement, this.cena(), { facial: this.telaFacial(), webcam: this.telaWebcam() });
      await this.palco.carregar();
    } catch {
      if (!this.destruida) this.estado.set('erro');
      return;
    }
    if (this.destruida) return;
    this.estado.set('pronto');
    this.pedido = requestAnimationFrame(this.quadro);
  }

  ngOnDestroy(): void {
    this.destruida = true;
    cancelAnimationFrame(this.pedido);
    this.palco?.fechar();
  }

  private em(e: PointerEvent): Ponto | null {
    const r = this.tela().nativeElement.getBoundingClientRect();
    return this.palco?.apontar((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) ?? null;
  }

  apertou(e: PointerEvent): void {
    this.aperto = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  }

  /** Arrastar gira a vista; só o clique parado escolhe a pessoa. */
  soltou(e: PointerEvent): void {
    const parado = this.aperto && Math.hypot(e.clientX - this.aperto.x, e.clientY - this.aperto.y) < 6;
    this.aperto = null;
    const cabeca = parado ? this.em(e) : null;
    if (cabeca) this.pessoa.emit(cabeca);
  }

  passou(e: PointerEvent): void {
    if (!e.buttons) this.sobrePessoa.set(!!this.em(e));
  }

  saiu(): void {
    this.sobrePessoa.set(false);
    this.palco?.largar();
  }

  olhar(de: 'geral' | 'alto' | 'dentro' | 'volta'): void {
    this.palco?.olhar(de);
  }

  async alternarTela(): Promise<void> {
    if (this.espelhando()) {
      this.palco?.pararDeEspelhar();
      this.espelhando.set(false);
      return;
    }
    if (await this.palco?.espelharTela(() => this.espelhando.set(false))) this.espelhando.set(true);
  }

  private readonly quadro = (agora: number): void => {
    this.pedido = requestAnimationFrame(this.quadro);
    const corpos = this.corpos()();
    if (!this.ritmo.desenhar(agora, !!(corpos.facial?.corpos.length || corpos.webcam?.corpos.length))) return;
    this.palco?.desenhar({ noAr: this.noAr(), rostos: this.rostos(), corpos, soAoVivo: this.soAoVivo() }, agora);
  };
}
