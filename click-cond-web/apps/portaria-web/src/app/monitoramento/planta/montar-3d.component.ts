import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnDestroy, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfirmService } from '../../shared/confirm.service';
import { ToastService } from '../../shared/toast.service';
import { noQuadroDaCamera } from '../cena';
import { ParDePontos, chaoNoPonto, encaixarCamera } from '../encaixe';
import { FonteDeQuadro, medidasDaFonte } from '../recorte-rosto';
import { Area, Desenho, LARGURA_SEM_MEDIDA_M, NoChao, Retangulo, chaoDaCamera, desenhoVazio, idNovo, medir, semAndar } from './desenho';
import { EditorPlantaComponent, Ferramenta, Marca } from './editor-planta.component';
import { Plantas } from './plantas';

export interface CameraParaMontar {
  id: string;
  nome: string;
}
const MEDIDAS = [
  { nome: 'Uma porta comum (0,80 m)', metros: 0.8 },
  { nome: 'A largura de uma vaga (2,50 m)', metros: 2.5 },
  { nome: 'Um portão de carro (3,00 m)', metros: 3 },
];
const PONTOS = 4;
const MAX_PONTOS = 8;

/**
 * O passo a passo de quem instala: o lugar (planta e áreas) e as câmeras (4 pontos do chão em cada uma). A posição, a
 * altura e a lente da câmera saem dos pontos; ninguém digita ângulo.
 */
@Component({
  selector: 'app-montar-3d',
  standalone: true,
  imports: [EditorPlantaComponent],
  template: `
    <section class="ps-panel" aria-label="Montar o 3D">
      <div class="ps-panel-head">
        <h2 class="ps-h2">Montar o 3D</h2>
        <div class="flex gap-2 flex-wrap">
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="sair()">Fechar</button>
          <button type="button" class="ps-btn ps-btn-sm" data-teste="salvar-3d" [disabled]="salvando() || !mudado()" (click)="salvar()">{{ salvando() ? 'Salvando…' : mudado() ? 'Salvar' : 'Salvo' }}</button>
        </div>
      </div>
      <div class="px-5 pt-4 flex gap-2 flex-wrap" role="group" aria-label="Etapa">
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="etapa() !== 'lugar'" [attr.aria-pressed]="etapa() === 'lugar'" (click)="irPara('lugar')">1. O lugar</button>
        <button type="button" class="ps-btn ps-btn-sm" data-teste="etapa-cameras" [class.ps-btn-sec]="etapa() !== 'cameras'" [attr.aria-pressed]="etapa() === 'cameras'" (click)="irPara('cameras')">2. As câmeras ({{ prontas() }} de {{ cameras().length }})</button>
      </div>
      <p class="px-5 pt-3 text-sm font-medium" role="status" data-teste="orientacao">{{ orientacao() }}</p>
      @if (recado()) { <p class="px-5 pt-2 text-sm text-[var(--danger,#b42318)]" role="alert" data-teste="recado">{{ recado() }}</p> }

      <div class="p-5 grid gap-5 items-start" [class]="etapa() === 'cameras' && camera() ? 'grid-cols-1 min-[1000px]:grid-cols-2' : 'grid-cols-1 min-[1000px]:grid-cols-[minmax(0,1fr)_300px]'">
        @if (etapa() === 'cameras' && camera(); as c) {
          <div>
            <div class="relative bg-black overflow-hidden cursor-crosshair touch-none" [style.aspect-ratio]="1280 / alto()" data-teste="imagem" (pointerdown)="tocouImagem($event)" (pointermove)="passouImagem($event)" (pointerleave)="mira.set(null)">
              <canvas #foto class="absolute inset-0 w-full h-full"></canvas>
              <svg class="absolute inset-0 w-full h-full pointer-events-none" [attr.viewBox]="'0 0 1280 ' + alto()" aria-hidden="true">
                @for (l of contornos(); track $index) { <polyline [attr.points]="l" fill="none" stroke="#ffc83d" stroke-width="4" /> }
                @for (m of naImagem(); track $index) {
                  <circle [attr.cx]="m.x" [attr.cy]="m.y" r="17" fill="#d11" stroke="#fff" stroke-width="3" />
                  <text [attr.x]="m.x" [attr.y]="m.y" text-anchor="middle" dominant-baseline="central" font-size="20" font-weight="700" fill="#fff">{{ $index + 1 }}</text>
                }
              </svg>
              @if (!temFoto()) {
                <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white" role="status">Esta câmera ainda não mandou imagem. Ligue a câmera e toque em “Outra imagem”.</p>
              }
            </div>
            <div class="flex gap-2 flex-wrap pt-3">
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="congelar()">Outra imagem</button>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" [disabled]="!pares().length && !meio()" (click)="desfazer()">Desfazer ponto</button>
              @if (encaixado()) {
                <button type="button" class="ps-btn ps-btn-sm" data-teste="ficou-certo" (click)="ficouCerto(c)">Ficou certo</button>
              }
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="camera.set(null)">Voltar às câmeras</button>
            </div>
          </div>
        }

        <div>
          <div class="flex gap-2 pb-3 flex-wrap items-end">
            <label class="ps-field"><span class="ps-label">Andar</span>
              <select #a aria-label="Andar" (change)="trocarAndar(+a.value)">
                @for (x of desenho().andares; track $index) { <option [value]="$index" [selected]="$index === andar()">{{ x.nome }}</option> }
              </select>
            </label>
            @if (etapa() === 'lugar') {
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="novoAndar()">Novo andar</button>
            }
          </div>
          <app-editor-planta [desenho]="desenho()" [andar]="andar()" [imagem]="imagemDaPlanta()" [ferramenta]="ferramentaDaVez()" [selecionada]="selecionada()" [marcas]="marcas()" [ligar]="etapa() === 'lugar'" [mira]="mira()" [podeEditar]="etapa() === 'lugar'"
            (tocou)="tocouPlanta($event)" (desenhou)="novaArea($event)" (escolheu)="selecionada.set(etapa() === 'lugar' ? $event : null)" (mudou)="trocarArea($event)" />
        </div>

        @if (etapa() === 'lugar') {
          <div class="space-y-4">
            <div class="flex flex-col gap-2 items-start">
              <label class="ps-btn ps-btn-sec ps-btn-sm cursor-pointer">{{ plantaDoAndar() ? 'Trocar a planta' : 'Colocar a planta (foto ou imagem)' }}
                <input #arq type="file" accept="image/*" class="sr-only" data-teste="planta" (change)="colocarPlanta(arq)" />
              </label>
              @if (enviando()) { <p class="text-sm" role="status">Enviando a planta…</p> }
              <button type="button" class="ps-btn ps-btn-sm" data-teste="nova-area" [class.ps-btn-sec]="ferramenta() !== 'area'" [attr.aria-pressed]="ferramenta() === 'area'" (click)="usar('area')">Desenhar uma área</button>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="medir" [attr.aria-pressed]="ferramenta() === 'ponto'" (click)="usar('ponto')">Acertar o tamanho</button>
            </div>
            @if (medida().length === 2) {
              <div class="space-y-2">
                <label class="ps-field"><span class="ps-label">O que você marcou?</span>
                  <select #m (change)="metros.set(m.value)">
                    @for (x of medidas; track x.metros) { <option [value]="x.metros">{{ x.nome }}</option> }
                    <option value="">Outra medida</option>
                  </select>
                </label>
                @if (!eMedidaPronta()) {
                  <label class="ps-field"><span class="ps-label">Quantos metros?</span><input #o inputmode="decimal" [value]="metros()" (input)="metros.set(o.value)" /></label>
                }
                <button type="button" class="ps-btn ps-btn-sm" data-teste="aplicar-medida" (click)="aplicarMedida()">Usar esta medida</button>
              </div>
            }
            @if (area(); as s) {
              <div class="space-y-2" data-teste="area-aberta">
                <label class="ps-field"><span class="ps-label">Nome da área</span><input #n [value]="s.nome" maxlength="60" list="nomes-de-area" (input)="trocarArea({ id: s.id, nome: n.value })" /></label>
                <datalist id="nomes-de-area">@for (x of nomes(); track x) { <option [value]="x"></option> }</datalist>
                <div class="space-y-2">
                  <label class="ps-field"><span class="ps-label">Largura (m)</span><input #l inputmode="decimal" [value]="texto(s.larg)" (change)="tamanho(s, 'larg', l)" /></label>
                  <label class="ps-field"><span class="ps-label">Comprimento (m)</span><input #f inputmode="decimal" [value]="texto(s.fundo)" (change)="tamanho(s, 'fundo', f)" /></label>
                </div>
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="apagarArea(s.id)">Apagar esta área</button>
              </div>
            }
            <div class="space-y-2 border-t border-[var(--line-100)] pt-4">
              <label class="ps-field"><span class="ps-label">Nome do andar</span><input #na [value]="desenho().andares[andar()].nome" maxlength="60" (input)="nomearAndar(na.value)" /></label>
              @if (desenho().andares.length > 1) { <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="apagarAndar()">Apagar este andar</button> }
            </div>
          </div>
        } @else if (!camera()) {
          <ul data-teste="lista-cameras">
            @for (c of cameras(); track c.id) {
              <li class="flex items-center gap-3 py-3 border-b border-[var(--line-100)] last:border-b-0">
                <span class="ps-dot shrink-0" [class.ps-dot-ok]="desenho().encaixes[c.id]"></span>
                <span class="min-w-0 flex-1"><span class="block text-sm">{{ c.nome }}</span><span class="ps-cap">{{ situacao(c.id) }}</span></span>
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" [attr.aria-label]="(desenho().encaixes[c.id] ? 'Ajustar ' : 'Encaixar ') + c.nome" (click)="abrirCamera(c)">{{ desenho().encaixes[c.id] ? 'Ajustar' : 'Encaixar' }}</button>
              </li>
            }
          </ul>
        }
      </div>
    </section>
  `,
})
export class Montar3dComponent implements OnInit, OnDestroy {
  readonly inicial = input<Desenho | null>(null);
  readonly cameras = input.required<CameraParaMontar[]>();
  /** A imagem da câmera agora; null = sem imagem. */
  readonly fonte = input.required<(id: string) => FonteDeQuadro | null>();
  readonly plantas = input.required<Plantas>();
  readonly rota = input.required<string>();
  readonly nomes = input<string[]>([]);
  readonly fechou = output<void>();
  readonly salvou = output<Desenho>();

  private readonly http = inject(HttpClient);
  private readonly confirmar = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly foto = viewChild<ElementRef<HTMLCanvasElement>>('foto');

  readonly medidas = MEDIDAS;
  readonly desenho = signal<Desenho>(desenhoVazio());
  readonly mudado = signal(false);
  readonly salvando = signal(false);
  readonly enviando = signal(false);
  readonly recado = signal('');
  readonly etapa = signal<'lugar' | 'cameras'>('lugar');
  readonly andar = signal(0);
  readonly ferramenta = signal<Ferramenta>('mover');
  readonly selecionada = signal<string | null>(null);
  readonly medida = signal<NoChao[]>([]);
  readonly metros = signal(String(MEDIDAS[0].metros));

  readonly camera = signal<CameraParaMontar | null>(null);
  readonly temFoto = signal(false);
  readonly alto = signal(720);
  readonly pares = signal<ParDePontos[]>([]);
  /** Ponto já tocado na imagem, à espera do mesmo ponto na planta. */
  readonly meio = signal<[number, number] | null>(null);
  readonly mira = signal<NoChao | null>(null);

  readonly prontas = computed(() => this.cameras().filter((c) => this.desenho().encaixes[c.id]).length);
  readonly plantaDoAndar = computed(() => this.desenho().andares[this.andar()].planta);
  readonly imagemDaPlanta = computed(() => this.plantas().enderecos()[this.plantaDoAndar()?.id ?? ''] ?? null);
  readonly area = computed(() => this.desenho().areas.find((a) => a.id === this.selecionada()) ?? null);
  readonly eMedidaPronta = computed(() => MEDIDAS.some((m) => String(m.metros) === this.metros()));
  readonly encaixe = computed(() => (this.pares().length >= PONTOS ? encaixarCamera(this.pares(), this.alto()) : null));
  readonly encaixado = computed(() => {
    const e = this.encaixe();
    return e?.ok ? e.camera : null;
  });
  readonly naImagem = computed(() => [...this.pares().map((p) => p.naImagem), ...(this.meio() ? [this.meio() as [number, number]] : [])].map(([u, v]) => ({ x: u * 1280, y: v * this.alto() })));
  readonly marcas = computed<Marca[]>(() => (this.etapa() === 'lugar' ? this.medida().map((p) => ({ p, texto: '' })) : this.camera() ? this.pares().map((p, i) => ({ p: p.noChao, texto: String(i + 1) })) : []));
  readonly ferramentaDaVez = computed<Ferramenta>(() => (this.etapa() === 'lugar' ? this.ferramenta() : this.meio() ? 'ponto' : 'mover'));

  /** As áreas da planta desenhadas sobre a imagem: se as linhas caem nas paredes, ficou certo. */
  readonly contornos = computed(() => {
    const camera = this.encaixado();
    if (!camera) return [];
    return chaoDaCamera(this.desenho(), { andar: this.andar(), pontos: this.pares(), camera }).flatMap((r) => {
      const cantos: NoChao[] = [[r.x, r.z], [r.x + r.larg, r.z], [r.x + r.larg, r.z + r.fundo], [r.x, r.z + r.fundo]];
      return cantos.flatMap((a, i) => {
        const b = cantos[(i + 1) % 4];
        const pedacos: string[] = [];
        let atual: string[] = [];
        for (let k = 0; k <= 30; k++) {
          const q = noQuadroDaCamera([a[0] + ((b[0] - a[0]) * k) / 30, 0, a[1] + ((b[1] - a[1]) * k) / 30], camera);
          if (q && Math.abs(q[0] - 0.5) < 3 && Math.abs(q[1] - 0.5) < 3) atual.push(`${(q[0] * 1280).toFixed(1)},${(q[1] * this.alto()).toFixed(1)}`);
          else {
            if (atual.length > 1) pedacos.push(atual.join(' '));
            atual = [];
          }
        }
        if (atual.length > 1) pedacos.push(atual.join(' '));
        return pedacos;
      });
    });
  });

  readonly orientacao = computed(() => {
    if (this.etapa() === 'lugar') {
      if (this.ferramenta() === 'area') return 'Arraste na planta de um canto da área até o canto oposto.';
      if (this.ferramenta() === 'ponto') return this.medida().length < 2 ? 'Toque nas duas pontas de algo que você sabe o tamanho: uma porta, uma vaga.' : 'Diga o que você marcou, e a planta inteira se acerta.';
      if (!this.desenho().areas.length) return this.plantaDoAndar() ? 'Acerte o tamanho da planta e desenhe as áreas que as câmeras mostram.' : 'Coloque a planta, se tiver, ou já desenhe as áreas que as câmeras mostram.';
      return 'Toque numa área para dar nome, mudar o tamanho ou apagar. Terminou? Passe para as câmeras.';
    }
    if (!this.camera()) return this.cameras().length ? 'Escolha uma câmera para encaixar na planta.' : 'Cadastre as câmeras IP em “Câmeras e avisos” e volte aqui.';
    const n = this.pares().length;
    if (this.meio()) return `Agora toque no mesmo lugar na planta (ponto ${n + 1}).`;
    if (n < PONTOS) return `Toque num ponto do chão na imagem (ponto ${n + 1} de ${PONTOS}). Bons pontos: o canto de uma parede, o pé de uma porta, a ponta de uma vaga.`;
    if (!this.encaixado()) return 'Ainda não encaixou. Desfaça os pontos errados e marque de novo.';
    return 'Passe o mouse na imagem: o círculo verde na planta deve andar junto, e as linhas amarelas devem cair nas paredes. Ficou certo? Se não, marque mais um ponto.';
  });

  ngOnInit(): void {
    const d = this.inicial();
    if (d) this.desenho.set(d);
    if (d?.areas.length) this.etapa.set('cameras');
    void this.plantas().buscar(this.desenho().andares.flatMap((a) => a.planta?.id ?? []));
    window.addEventListener('beforeunload', this.segurar);
  }

  ngOnDestroy(): void {
    window.removeEventListener('beforeunload', this.segurar);
  }

  private readonly segurar = (e: BeforeUnloadEvent) => {
    if (this.mudado()) e.preventDefault();
  };

  private trocar(d: Desenho): void {
    this.desenho.set(d);
    this.mudado.set(true);
    this.recado.set('');
  }

  irPara(e: 'lugar' | 'cameras'): void {
    this.etapa.set(e);
    this.camera.set(null);
    this.usar('mover');
  }

  usar(f: Ferramenta): void {
    this.ferramenta.set(f === this.ferramenta() ? 'mover' : f);
    this.medida.set([]);
    this.selecionada.set(null);
    this.recado.set('');
  }

  // ───────────── o lugar

  async colocarPlanta(entrada: HTMLInputElement): Promise<void> {
    const arquivo = entrada.files?.[0];
    entrada.value = '';
    if (!arquivo || this.enviando()) return;
    this.enviando.set(true);
    const andar = this.andar();
    try {
      const { id, larg, alto } = await this.plantas().enviar(arquivo);
      // Trocar a imagem mantém a largura: o que já foi desenhado continua no lugar.
      const w = this.desenho().andares[andar]?.planta?.larg ?? LARGURA_SEM_MEDIDA_M;
      this.trocar({ ...this.desenho(), andares: this.desenho().andares.map((a, i) => (i === andar ? { ...a, planta: { id, larg: w, alto: (w * alto) / larg } } : a)) });
      this.ferramenta.set('ponto');
      this.medida.set([]);
    } catch {
      this.recado.set('Não consegui usar esse arquivo. Envie a planta como foto ou imagem (JPG ou PNG); se for PDF, tire um print dela.');
    } finally {
      this.enviando.set(false);
    }
  }

  trocarAndar(n: number): void {
    this.andar.set(n);
    this.selecionada.set(null);
    this.medida.set([]);
    if (this.camera()) this.limparPontos();
  }

  novoAndar(): void {
    const n = this.desenho().andares.length;
    this.trocar({ ...this.desenho(), andares: [...this.desenho().andares, { nome: `${n}º andar`, planta: null }] });
    this.trocarAndar(n);
  }

  nomearAndar(nome: string): void {
    this.trocar({ ...this.desenho(), andares: this.desenho().andares.map((a, i) => (i === this.andar() ? { ...a, nome } : a)) });
  }

  async apagarAndar(): Promise<void> {
    const n = this.andar();
    if (!(await this.confirmar.ask({ title: 'Apagar este andar?', message: `As áreas e as câmeras de "${this.desenho().andares[n].nome}" saem do 3D.`, confirmLabel: 'Apagar' }))) return;
    this.trocarAndar(0);
    this.trocar(semAndar(this.desenho(), n));
  }

  novaArea(r: Retangulo): void {
    const areas = this.desenho().areas;
    const id = idNovo(areas);
    this.trocar({ ...this.desenho(), areas: [...areas, { id, nome: `Área ${areas.length + 1}`, andar: this.andar(), ...r }] });
    this.ferramenta.set('mover');
    this.selecionada.set(id);
  }

  trocarArea(a: Partial<Area> & { id: string }): void {
    this.trocar({ ...this.desenho(), areas: this.desenho().areas.map((x) => (x.id === a.id ? { ...x, ...a } : x)) });
  }

  tamanho(a: Area, lado: 'larg' | 'fundo', campo: HTMLInputElement): void {
    const v = numero(campo.value);
    if (v !== null && v >= 0.3 && v <= 2000) this.trocarArea({ id: a.id, [lado]: v });
    else campo.value = this.texto(a[lado]);
  }

  apagarArea(id: string): void {
    this.selecionada.set(null);
    this.trocar({ ...this.desenho(), areas: this.desenho().areas.filter((a) => a.id !== id) });
  }

  aplicarMedida(): void {
    const [a, b] = this.medida();
    const m = numero(this.metros());
    const d = m !== null && m > 0 && b ? medir(this.desenho(), this.andar(), a, b, m) : null;
    if (!d) return this.recado.set('Não deu para usar essa medida. Marque as duas pontas de novo e confira os metros.');
    this.trocar(d);
    this.usar('mover');
  }

  texto(v: number): string {
    return v.toFixed(2).replace('.', ',');
  }

  // ───────────── as câmeras

  situacao(id: string): string {
    const e = this.desenho().encaixes[id];
    if (!e) return 'Falta encaixar';
    const areas = chaoDaCamera(this.desenho(), e).flatMap((r) => ('nome' in r ? [(r as Area).nome] : []));
    return `Encaixada: ${areas.join(', ') || this.desenho().andares[e.andar].nome}, a ${this.texto(e.camera.posicao[1])} m do chão`;
  }

  abrirCamera(c: CameraParaMontar): void {
    const e = this.desenho().encaixes[c.id];
    if (e) this.andar.set(e.andar);
    this.camera.set(c);
    this.limparPontos();
    if (e) this.pares.set(e.pontos);
    this.alto.set(e?.camera.alto ?? 720);
    setTimeout(() => this.congelar());
  }

  private limparPontos(): void {
    this.pares.set([]);
    this.meio.set(null);
    this.mira.set(null);
  }

  /** Marca numa imagem parada: ninguém acerta um ponto com gente passando na frente. */
  congelar(): void {
    const c = this.camera();
    const canvas = this.foto()?.nativeElement;
    const fonte = c && this.fonte()(c.id);
    this.temFoto.set(!!fonte);
    if (!fonte || !canvas) return;
    const { w, h } = medidasDaFonte(fonte);
    Object.assign(canvas, { width: w, height: h });
    canvas.getContext('2d')?.drawImage(fonte, 0, 0, w, h);
    const alto = Math.round((1280 * h) / w);
    // A câmera mudou de formato: os pontos marcados na imagem antiga não valem.
    if (this.pares().length && Math.abs(alto - this.alto()) > 8) this.limparPontos();
    this.alto.set(alto);
  }

  private pontoDaImagem(e: PointerEvent): [number, number] {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const v = (n: number) => Math.min(1, Math.max(0, n));
    return [v((e.clientX - r.left) / r.width), v((e.clientY - r.top) / r.height)];
  }

  tocouImagem(e: PointerEvent): void {
    if (e.button !== 0 || !this.temFoto()) return;
    if (this.pares().length >= MAX_PONTOS && !this.meio()) return this.recado.set(`São no máximo ${MAX_PONTOS} pontos. Desfaça algum para marcar outro.`);
    this.recado.set('');
    this.meio.set(this.pontoDaImagem(e)); // tocar de novo na imagem corrige o ponto
  }

  passouImagem(e: PointerEvent): void {
    const c = this.encaixado();
    this.mira.set(c && !this.meio() ? chaoNoPonto(this.pontoDaImagem(e), c) : null);
  }

  tocouPlanta(p: NoChao): void {
    if (this.etapa() === 'lugar') {
      if (this.ferramenta() === 'ponto') this.medida.update((m) => (m.length === 2 ? [p] : [...m, p]));
      return;
    }
    const naImagem = this.meio();
    if (!naImagem) return;
    this.pares.update((l) => [...l, { naImagem, noChao: p }]);
    this.meio.set(null);
    const e = this.encaixe();
    this.recado.set(e && !e.ok ? e.motivo : '');
  }

  desfazer(): void {
    if (this.meio()) this.meio.set(null);
    else this.pares.update((l) => l.slice(0, -1));
    const e = this.encaixe();
    this.recado.set(e && !e.ok ? e.motivo : '');
  }

  ficouCerto(c: CameraParaMontar): void {
    const camera = this.encaixado();
    if (!camera) return;
    this.trocar({ ...this.desenho(), encaixes: { ...this.desenho().encaixes, [c.id]: { andar: this.andar(), pontos: this.pares(), camera } } });
    this.camera.set(null);
    this.limparPontos();
    void this.salvar();
  }

  // ───────────── guardar

  async salvar(): Promise<void> {
    if (this.salvando()) return;
    const semNome = this.desenho().areas.find((a) => !a.nome.trim());
    if (semNome || this.desenho().andares.some((a) => !a.nome.trim())) return this.recado.set('Dê um nome a todas as áreas e andares antes de salvar.');
    this.salvando.set(true);
    const enviado = this.desenho();
    try {
      const d = await firstValueFrom(this.http.put<Desenho>(`${this.rota()}/desenho`, enviado));
      const igual = this.desenho() === enviado;
      this.desenho.set(igual ? d : { ...this.desenho(), revisao: d.revisao }); // mexeu enquanto salvava: fica o mais novo
      this.mudado.set(!igual);
      this.recado.set('');
      this.toast.success('3D salvo.');
      this.salvou.emit(d);
    } catch (e) {
      this.recado.set((e as HttpErrorResponse)?.error?.message ?? 'Não consegui salvar agora. Confira a internet e tente de novo.');
    } finally {
      this.salvando.set(false);
    }
  }

  async sair(): Promise<void> {
    if (this.mudado() && !(await this.confirmar.ask({ title: 'Sair sem salvar?', message: 'O que você mudou no 3D desde a última vez que salvou se perde.', confirmLabel: 'Sair sem salvar' }))) return;
    this.fechou.emit();
  }
}

function numero(t: string): number | null {
  const v = Number(t.trim().replace(',', '.'));
  return t.trim() && Number.isFinite(v) ? v : null;
}
