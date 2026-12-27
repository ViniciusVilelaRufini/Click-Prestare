import { Component, ElementRef, computed, effect, input, output, signal, untracked, viewChild } from '@angular/core';
import { Area, Desenho, MENOR_LADO_M, NoChao, Retangulo, grudar, limites, retangulo } from './desenho';

export type Ferramenta = 'mover' | 'area' | 'ponto';
export interface Marca {
  p: NoChao;
  texto: string;
}
type Gesto =
  | { tipo: 'vista'; x: number; y: number; de: { x: number; z: number } }
  | { tipo: 'area'; a: NoChao; b: NoChao }
  | { tipo: 'arrastar'; area: Area; a: NoChao }
  | { tipo: 'canto'; area: Area; fixo: NoChao };

const PROPORCAO = 3 / 4;
/** Quanto o dedo pode andar e ainda ser um toque. */
const TOQUE_PX = 6;
const GRUDA_PX = 10;

/** A planta de um andar vista de cima: desenhar áreas, marcar pontos, arrastar e aproximar. */
@Component({
  selector: 'app-editor-planta',
  standalone: true,
  host: { class: 'block' },
  template: `
    <div class="relative">
      <svg #folha class="block w-full aspect-[4/3] bg-[var(--surface-sunken,#f4f4f2)] touch-none select-none" [attr.viewBox]="caixa()" [style.cursor]="ferramenta() === 'mover' ? 'grab' : 'crosshair'"
        role="application" [attr.aria-label]="'Planta do andar ' + desenho().andares[andar()].nome"
        (pointerdown)="apertou($event)" (pointermove)="moveu($event)" (pointerup)="soltou($event)" (pointercancel)="gesto = null; rascunho.set(null)" (wheel)="rodou($event)">
        <defs>
          <pattern id="quadriculado" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#000" stroke-opacity=".09" [attr.stroke-width]="px()" /></pattern>
        </defs>
        @if (vista().larg < 80) { <rect [attr.x]="vista().x" [attr.y]="vista().z" [attr.width]="vista().larg" [attr.height]="vista().larg * 0.75" fill="url(#quadriculado)" /> }
        @if (planta(); as p) {
          <image x="0" y="0" [attr.width]="p.larg" [attr.height]="p.alto" [attr.href]="imagem()" preserveAspectRatio="none" [attr.opacity]="0.85" />
        }
        @for (a of areas(); track a.id) {
          <g [attr.data-area]="a.id">
            <rect [attr.x]="a.x" [attr.y]="a.z" [attr.width]="a.larg" [attr.height]="a.fundo" fill="#f5a400" [attr.fill-opacity]="a.id === selecionada() ? 0.32 : 0.14" stroke="#b36b00" [attr.stroke-width]="px() * (a.id === selecionada() ? 3 : 2)" />
            <text [attr.x]="a.x + a.larg / 2" [attr.y]="a.z + a.fundo / 2" text-anchor="middle" dominant-baseline="middle" [attr.font-size]="letra(a)" fill="#1a1a1a" stroke="#fff" [attr.stroke-width]="letra(a) / 5" paint-order="stroke" pointer-events="none">{{ a.nome }}</text>
          </g>
        }
        @for (c of cameras(); track c.id) {
          <g pointer-events="none">
            <path [attr.d]="c.leque" fill="#1677ff" fill-opacity=".14" />
            <circle [attr.cx]="c.x" [attr.cy]="c.z" [attr.r]="px() * 7" fill="#1677ff" stroke="#fff" [attr.stroke-width]="px() * 2" />
          </g>
        }
        @if (alca(); as a) {
          @for (c of a; track $index) { <rect [attr.data-canto]="$index" [attr.x]="c[0] - px() * 7" [attr.y]="c[1] - px() * 7" [attr.width]="px() * 14" [attr.height]="px() * 14" fill="#fff" stroke="#b36b00" [attr.stroke-width]="px() * 2" style="cursor: nwse-resize" /> }
        }
        @if (rascunho(); as r) { <rect [attr.x]="r.x" [attr.y]="r.z" [attr.width]="r.larg" [attr.height]="r.fundo" fill="#f5a400" fill-opacity=".3" stroke="#b36b00" [attr.stroke-width]="px() * 2" pointer-events="none" /> }
        @if (marcas().length === 2 && ligar()) { <line [attr.x1]="marcas()[0].p[0]" [attr.y1]="marcas()[0].p[1]" [attr.x2]="marcas()[1].p[0]" [attr.y2]="marcas()[1].p[1]" stroke="#d11" [attr.stroke-width]="px() * 3" /> }
        @for (m of marcas(); track $index) {
          <g pointer-events="none" data-marca>
            <circle [attr.cx]="m.p[0]" [attr.cy]="m.p[1]" [attr.r]="px() * 10" fill="#d11" stroke="#fff" [attr.stroke-width]="px() * 2" />
            <text [attr.x]="m.p[0]" [attr.y]="m.p[1]" text-anchor="middle" dominant-baseline="central" [attr.font-size]="px() * 12" font-weight="700" fill="#fff">{{ m.texto }}</text>
          </g>
        }
        @if (mira(); as m) { <circle [attr.cx]="m[0]" [attr.cy]="m[1]" [attr.r]="px() * 9" fill="none" stroke="#0a7a2f" [attr.stroke-width]="px() * 4" pointer-events="none" /> }
      </svg>
      <div class="absolute right-2 bottom-2 flex gap-1">
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" aria-label="Aproximar a planta" (click)="aproximar(0.7)">+</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" aria-label="Afastar a planta" (click)="aproximar(1.43)">−</button>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="enquadrar()">Ver tudo</button>
      </div>
    </div>
  `,
})
export class EditorPlantaComponent {
  readonly desenho = input.required<Desenho>();
  readonly andar = input.required<number>();
  readonly imagem = input<string | null>(null);
  readonly ferramenta = input<Ferramenta>('mover');
  readonly selecionada = input<string | null>(null);
  readonly marcas = input<Marca[]>([]);
  readonly ligar = input(false);
  /** Onde cai, no chão, o ponto da imagem sob o cursor. */
  readonly mira = input<NoChao | null>(null);
  readonly podeEditar = input(true);

  readonly tocou = output<NoChao>();
  readonly desenhou = output<Retangulo>();
  readonly escolheu = output<string | null>();
  readonly mudou = output<Area>();

  private readonly folha = viewChild.required<ElementRef<SVGSVGElement>>('folha');
  readonly vista = signal({ x: 0, z: 0, larg: 30 });
  readonly rascunho = signal<Retangulo | null>(null);
  /** Tamanho de um pixel da tela, em metros. */
  readonly px = signal(0.05);
  gesto: Gesto | null = null;
  private apertoEm: { x: number; y: number } | null = null;

  readonly planta = computed(() => (this.imagem() ? this.desenho().andares[this.andar()]?.planta : null));
  readonly areas = computed(() => this.desenho().areas.filter((a) => a.andar === this.andar()));
  readonly caixa = computed(() => `${this.vista().x} ${this.vista().z} ${this.vista().larg} ${this.vista().larg * PROPORCAO}`);
  readonly alca = computed<NoChao[] | null>(() => {
    const a = this.podeEditar() && this.ferramenta() === 'mover' ? this.areas().find((x) => x.id === this.selecionada()) : null;
    return a ? [[a.x, a.z], [a.x + a.larg, a.z], [a.x + a.larg, a.z + a.fundo], [a.x, a.z + a.fundo]] : null;
  });
  readonly cameras = computed(() =>
    Object.entries(this.desenho().encaixes)
      .filter(([, e]) => e.andar === this.andar())
      .map(([id, { camera: c }]) => {
        const [x, , z] = c.posicao;
        const [meio, r] = [Math.atan(640 / c.foco), 3];
        const ponta = (g: number) => `${x + r * Math.cos(c.giro + g)} ${z + r * Math.sin(c.giro + g)}`;
        return { id, x, z, leque: `M ${x} ${z} L ${ponta(-meio)} A ${r} ${r} 0 0 1 ${ponta(meio)} Z` };
      }),
  );

  constructor() {
    // Troca de andar ou de planta: mostra tudo de novo. Desenhar uma área não mexe na vista.
    effect(() => {
      this.andar();
      const p = this.desenho().andares[this.andar()]?.planta;
      const chave = `${this.andar()}/${p?.id}/${p?.larg}`;
      untracked(() => {
        if (chave !== this.enquadrada) this.enquadrar();
        this.enquadrada = chave;
      });
    });
  }
  private enquadrada = '';

  enquadrar(): void {
    const l = limites(this.desenho(), this.andar());
    const larg = Math.max(l.larg, l.fundo / PROPORCAO) * 1.08;
    this.ver(l.x + l.larg / 2 - larg / 2, l.z + l.fundo / 2 - (larg * PROPORCAO) / 2, larg);
  }

  letra(a: Area): number {
    return Math.min(this.px() * 15, (a.larg / Math.max(3, a.nome.length)) * 1.6, a.fundo * 0.6);
  }

  aproximar(k: number, em?: NoChao): void {
    const v = this.vista();
    const larg = Math.min(6000, Math.max(1, v.larg * k));
    const [cx, cz] = em ?? [v.x + v.larg / 2, v.z + (v.larg * PROPORCAO) / 2];
    this.ver(cx - ((cx - v.x) * larg) / v.larg, cz - ((cz - v.z) * larg) / v.larg, larg);
  }

  private ver(x: number, z: number, larg: number): void {
    this.vista.set({ x, z, larg });
    this.px.set(larg / (this.folha().nativeElement.getBoundingClientRect().width || 600));
  }

  private em(e: PointerEvent | WheelEvent): NoChao {
    const r = this.folha().nativeElement.getBoundingClientRect();
    const v = this.vista();
    this.px.set(v.larg / (r.width || 600));
    return [v.x + ((e.clientX - r.left) / (r.width || 1)) * v.larg, v.z + ((e.clientY - r.top) / (r.height || 1)) * v.larg * PROPORCAO];
  }

  private grudado(p: NoChao, menos?: string): NoChao {
    return grudar(p, this.areas().filter((a) => a.id !== menos), this.px() * GRUDA_PX);
  }

  rodou(e: WheelEvent): void {
    e.preventDefault();
    this.aproximar(e.deltaY > 0 ? 1.15 : 0.87, this.em(e));
  }

  apertou(e: PointerEvent): void {
    if (e.button !== 0) return;
    const p = this.em(e);
    this.folha().nativeElement.setPointerCapture?.(e.pointerId);
    this.apertoEm = { x: e.clientX, y: e.clientY };
    const alvo = e.target as Element;
    const canto = alvo.getAttribute('data-canto');
    const sel = this.areas().find((a) => a.id === this.selecionada());
    if (this.ferramenta() === 'area') this.gesto = { tipo: 'area', a: this.grudado(p), b: p };
    else if (canto !== null && sel) {
      const alcas = this.alca() as NoChao[];
      this.gesto = { tipo: 'canto', area: sel, fixo: alcas[(Number(canto) + 2) % 4] };
    } else if (this.podeEditar() && this.ferramenta() === 'mover' && sel && alvo.closest('[data-area]')?.getAttribute('data-area') === sel.id) this.gesto = { tipo: 'arrastar', area: sel, a: p };
    else this.gesto = { tipo: 'vista', x: e.clientX, y: e.clientY, de: this.vista() };
  }

  moveu(e: PointerEvent): void {
    const g = this.gesto;
    if (!g) return;
    if (g.tipo === 'vista') {
      if (!this.andou(e)) return;
      return this.vista.update((v) => ({ ...v, x: g.de.x - (e.clientX - g.x) * this.px(), z: g.de.z - (e.clientY - g.y) * this.px() }));
    }
    const p = this.em(e);
    if (g.tipo === 'area') {
      g.b = this.grudado(p);
      this.rascunho.set(retangulo(g.a, g.b));
    } else if (g.tipo === 'canto') {
      const r = retangulo(g.fixo, this.grudado(p, g.area.id));
      if (r.larg >= MENOR_LADO_M && r.fundo >= MENOR_LADO_M) this.mudou.emit({ ...g.area, ...r });
    } else if (this.andou(e)) {
      const novo: NoChao = [g.area.x + p[0] - g.a[0], g.area.z + p[1] - g.a[1]];
      const [x, z] = this.grudado(novo, g.area.id);
      this.mudou.emit({ ...g.area, x, z });
    }
  }

  soltou(e: PointerEvent): void {
    const g = this.gesto;
    this.gesto = null;
    if (!g) return;
    if (g.tipo === 'area') {
      const r = this.rascunho();
      this.rascunho.set(null);
      if (r && r.larg >= MENOR_LADO_M && r.fundo >= MENOR_LADO_M) this.desenhou.emit(r);
      return;
    }
    if (this.andou(e) || g.tipo === 'canto') return;
    if (this.ferramenta() === 'ponto') this.tocou.emit(this.grudado(this.em(e)));
    else this.escolheu.emit(document.elementFromPoint?.(e.clientX, e.clientY)?.closest('[data-area]')?.getAttribute('data-area') ?? null);
  }

  private andou(e: PointerEvent): boolean {
    const a = this.apertoEm;
    return !!a && Math.hypot(e.clientX - a.x, e.clientY - a.y) > TOQUE_PX;
  }
}
