import { AfterViewInit, Component, ElementRef, OnDestroy, Signal, computed, input, output, signal, viewChild } from '@angular/core';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Cena, IdCamera } from './cena';
import { LeituraCorpos } from './corpo';
import { Palco3d } from './palco-3d';
import { PessoaNaCamera } from './quem-ve';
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
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Este navegador não conseguiu abrir a visão 3D. As câmeras continuam funcionando no botão Câmeras.</p>
      }
    </div>
    <div class="flex items-center justify-between gap-3 px-5 py-3 flex-wrap">
      <span class="text-sm text-[var(--ink-muted)]">{{ legenda() }}</span>
      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!soAoVivo()" [attr.aria-pressed]="soAoVivo()" (click)="soAoVivo.set(!soAoVivo()); pontosCegos.set(false)">Só o ao vivo</button>
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!pontosCegos()" [attr.aria-pressed]="pontosCegos()" (click)="pontosCegos.set(!pontosCegos()); soAoVivo.set(false)">Pontos cegos</button>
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

  /** Clicaram numa pessoa. */
  readonly pessoa = output<number>();
  /** Clicaram na marca de uma câmera. */
  readonly camera = output<IdCamera>();
  readonly sobrePessoa = signal(false);
  private aperto: { x: number; y: number } | null = null;

  readonly estado = signal<'carregando' | 'pronto' | 'erro'>('carregando');
  readonly soAoVivo = signal(false);
  readonly pontosCegos = signal(false);
  /** Segundos desde que cada pessoa sumiu num ponto cego. */
  readonly escondidas = signal<number[]>([], { equal: (a, b) => a.join() === b.join() });
  readonly legenda = computed(() => {
    const s = this.escondidas();
    const sumiu = s.length ? `${s.length === 1 ? 'Uma pessoa entrou' : `${s.length} pessoas entraram`} num ponto cego, vista por último há ${Math.min(...s)} s. O manequim apagado marca o lugar.` : '';
    if (this.pontosCegos()) return `Sem cor: ao vivo. Azul: ponto cego, com a última imagem que uma câmera viu. Laranja: nenhuma câmera viu ainda, é a foto da montagem. ${sumiu}`;
    if (sumiu) return sumiu;
    return this.soAoVivo() ? 'Em cinza: nenhuma câmera enxerga agora.' : 'Cada manequim repete os movimentos de uma pessoa. Clique nele para abrir a câmera que está vendo a pessoa, ou no ponto amarelo de uma câmera.';
  });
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

  /** A câmera que está vendo a pessoa agora. */
  quemVe(id: number, atual?: string): PessoaNaCamera | null {
    return this.palco?.pessoa(id, atual) ?? null;
  }

  private em(e: PointerEvent): number | null {
    const r = this.tela().nativeElement.getBoundingClientRect();
    return this.palco?.apontar((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) ?? null;
  }

  apertou(e: PointerEvent): void {
    this.aperto = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  }

  private cameraEm(e: PointerEvent): IdCamera | null {
    const r = this.tela().nativeElement.getBoundingClientRect();
    return this.palco?.cameraEm((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) ?? null;
  }

  /** Arrastar gira a vista; só o clique parado escolhe a pessoa ou, sem ninguém ali, a câmera. */
  soltou(e: PointerEvent): void {
    const parado = this.aperto && Math.hypot(e.clientX - this.aperto.x, e.clientY - this.aperto.y) < 6;
    this.aperto = null;
    const pessoa = parado ? this.em(e) : null;
    if (pessoa !== null) return this.pessoa.emit(pessoa);
    const camera = parado ? this.cameraEm(e) : null;
    if (camera) this.camera.emit(camera);
  }

  passou(e: PointerEvent): void {
    if (!e.buttons) this.sobrePessoa.set(this.em(e) !== null || !!this.cameraEm(e));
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
    this.palco?.desenhar({ noAr: this.noAr(), rostos: this.rostos(), corpos, soAoVivo: this.soAoVivo(), pontosCegos: this.pontosCegos() }, agora);
    this.escondidas.set(this.palco?.escondidas(agora) ?? []);
  };
}
