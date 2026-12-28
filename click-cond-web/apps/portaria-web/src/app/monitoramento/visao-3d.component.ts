import { DatePipe } from '@angular/common';
import { AfterViewInit, Component, ElementRef, OnDestroy, Signal, computed, input, output, signal, viewChild } from '@angular/core';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { CameraCalibrada, Cena, IdCamera } from './cena';
import { LeituraCorpos } from './corpo';
import { EstadoDoLugar } from './lugar-da-camera';
import { Novidade } from './novidades';
import { Palco3d } from './palco-3d';
import { PessoaNaCamera } from './quem-ve';
import { RitmoDoDesenho } from './ritmo-desenho';

/** Molde 3D do local com o vídeo das câmeras projetado nas superfícies e um manequim no lugar de cada pessoa. */
/** Depois deste tempo sem conseguir conferir uma câmera, a tela diz. */
const DEMOROU_MS = 8_000;

@Component({
  selector: 'app-visao-3d',
  standalone: true,
  imports: [DatePipe],
  template: `
    <div class="relative aspect-[4/3] min-[760px]:aspect-[21/9] bg-black overflow-hidden">
      <canvas #tela class="absolute inset-0 w-full h-full touch-none" [class.cursor-pointer]="sobrePessoa()" aria-label="Visão 3D do local com as câmeras unidas" (pointerdown)="apertou($event)" (pointerup)="soltou($event)" (pointermove)="passou($event)" (pointerleave)="saiu()"></canvas>
      @if (estado() === 'carregando') {
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Montando o ambiente…</p>
      } @else if (estado() === 'erro') {
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Este navegador não conseguiu abrir a visão 3D. As câmeras continuam funcionando no botão Câmeras.</p>
      }
    </div>
    @for (c of foraDoLugar(); track c) {
      <p class="px-5 py-3 text-sm border-b border-[var(--line-100)]" role="status" data-teste="fora-do-lugar"><strong>{{ c }} parece ter mudado de posição.</strong> Procurando a posição nova. Enquanto isso, a imagem fica fora do 3D e o vídeo continua no botão Câmeras. Se este aviso não sumir, confira se a câmera foi virada demais ou tampada.</p>
    }
    @for (c of semConferir(); track c) {
      <p class="px-5 py-3 text-sm border-b border-[var(--line-100)]" role="status" data-teste="sem-conferir"><strong>Ainda não deu para conferir a posição: {{ c }}.</strong> Pode haver alguém muito perto ou pouca luz. Quem essa câmera vê aparece na lista, mas não no 3D.</p>
    }
    @if (novidades().length) {
      <section class="px-5 py-3 border-b border-[var(--line-100)]" aria-label="O que mudou no local" data-teste="novidades">
        <h3 class="text-sm font-semibold">O que mudou no local</h3>
        <ul class="mt-1 text-sm">
          @for (n of novidades(); track n.id) {
            <li class="flex items-center justify-between gap-3 py-1" [class.text-[var(--ink-muted)]]="!n.aberta">
              <span>{{ n.em | date: 'HH:mm' : '-0300' }} · {{ n.texto }}</span>
              @if (n.aberta) { <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="viu(n.id)">Já vi</button> }
            </li>
          }
        </ul>
      </section>
    }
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

  /** O que o local ensina fica guardado neste navegador, separado por condomínio. */
  readonly condominio = input<number | string | null>(null);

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
  private readonly estados = signal<Record<IdCamera, EstadoDoLugar>>({ facial: 'conferindo', webcam: 'conferindo' }, { equal: (a, b) => a.facial === b.facial && a.webcam === b.webcam });
  private readonly demorou = signal<IdCamera[]>([], { equal: (a, b) => a.join() === b.join() });
  private readonly conferindoDesde: Record<IdCamera, number | null> = { facial: null, webcam: null };
  readonly semConferir = computed(() => this.demorou().map((id) => (id === 'facial' ? 'terminal facial' : 'webcam')));
  readonly foraDoLugar = computed(() => (['facial', 'webcam'] as const).filter((id) => this.noAr()[id] && this.estados()[id] === 'fora').map((id) => (id === 'facial' ? 'O terminal facial' : 'A webcam')));
  readonly novidades = signal<Novidade[]>([]);
  readonly espelhando = signal(false);
  readonly podeEspelhar = !!navigator.mediaDevices?.getDisplayMedia;
  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');

  private palco: Palco3d | null = null;
  private pedido = 0;
  private readonly ritmo = new RitmoDoDesenho();
  private destruida = false;

  async ngAfterViewInit(): Promise<void> {
    try {
      this.palco = new Palco3d(this.tela().nativeElement, this.cena(), { facial: this.telaFacial(), webcam: this.telaWebcam() }, this.condominio());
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

  /** Só as câmeras cujo lugar foi conferido com o molde. */
  mesmoCorpo(naFacial: { x: number; y: number }, naWebcam: { x: number; y: number }): 'juntos' | 'separados' | null {
    return this.palco?.mesmoCorpo(naFacial, naWebcam) ?? null;
  }

  noLugar(): Partial<Record<IdCamera, CameraCalibrada>> {
    const onde = this.palco?.ondeEstao(performance.now());
    return Object.fromEntries(Object.entries(onde ?? {}).filter(([, l]) => l.estado === 'no_lugar').map(([id, l]) => [id, l.camera]));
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

  viu(id: number): void {
    this.palco?.viuNovidade(id);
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
    const onde = this.palco?.ondeEstao(performance.now());
    if (onde) {
      this.estados.set({ facial: onde.facial.estado, webcam: onde.webcam.estado });
      this.demorou.set((['facial', 'webcam'] as const).filter((id) => {
        const esperando = this.noAr()[id] && onde[id].estado === 'conferindo';
        const desde = (this.conferindoDesde[id] = esperando ? (this.conferindoDesde[id] ?? agora) : null);
        return desde !== null && agora - desde > DEMOROU_MS;
      }));
    }
    this.novidades.set(this.palco?.novidades() ?? []);
    this.escondidas.set(this.palco?.escondidas(agora) ?? []);
  };
}
