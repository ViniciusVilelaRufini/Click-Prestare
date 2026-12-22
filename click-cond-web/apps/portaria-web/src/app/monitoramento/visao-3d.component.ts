import { AfterViewInit, Component, ElementRef, OnDestroy, input, signal, viewChild } from '@angular/core';
import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { CameraCalibrada, Cena, IdCamera, Ponto, baseDaCamera, pessoasNaCena } from './cena';

const IDS: IdCamera[] = ['facial', 'webcam'];
const INTERVALO_QUADRO_MS = 50;
/** Campo do mapa de profundidade: maior que o de qualquer das câmeras, para cobrir a distorção da borda. */
const CAMPO_PROFUNDIDADE = 100;

const VERTICE = `
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vNor = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;

const VERTICE_PROFUNDIDADE = `
varying float vZ;
void main() { vec4 v = viewMatrix * modelMatrix * vec4(position, 1.0); vZ = -v.z; gl_Position = projectionMatrix * v; }`;

/**
 * Cada ponto do molde pega a cor da câmera que o enxerga. Onde nenhuma enxerga, entra a foto do local (construído, um
 * pouco apagado para não passar por imagem ao vivo) ou, em "só ao vivo", o listrado de ponto cego.
 */
const FRAGMENTO = `
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv;
uniform vec3 cor; uniform sampler2D foto; uniform float temFoto; uniform float soAoVivo; uniform float lado;
uniform sampler2D video[2]; uniform sampler2D prof[2];
uniform vec3 pos[2]; uniform vec3 frente[2]; uniform vec3 direita[2]; uniform vec3 cima[2];
uniform float foco[2]; uniform float dist[2]; uniform float ligada[2];

vec4 ver(sampler2D v, sampler2D p, int i) {
  vec3 d = vPos - pos[i];
  float z = dot(d, frente[i]);
  if (ligada[i] < 0.5 || z < 0.08 || dot(d, vNor) * lado > 0.0) return vec4(0.0); // de costas para a câmera
  vec2 n = vec2(dot(d, direita[i]), dot(d, cima[i])) / z;
  float r2 = dot(n, n);
  if (dist[i] < 0.0 && r2 > -1.0 / (3.0 * dist[i])) return vec4(0.0);
  vec2 uv = 0.5 + foco[i] * n * (1.0 + dist[i] * r2) / vec2(1280.0, 720.0);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  float t = ${Math.tan((CAMPO_PROFUNDIDADE * Math.PI) / 360).toFixed(5)};
  float perto = texture2D(p, 0.5 + 0.5 * n / t).r;
  if (z > perto + 0.04 + 0.03 * z) return vec4(0.0);
  vec2 b = min(uv, 1.0 - uv);
  return vec4(texture2D(v, uv).rgb, 0.001 + smoothstep(0.0, 0.08, min(b.x, b.y)));
}
void main() {
  vec4 a = ver(video[0], prof[0], 0);
  vec4 b = ver(video[1], prof[1], 1);
  float s = a.a + b.a;
  float luz = 0.72 + 0.28 * abs(dot(normalize(vNor), normalize(vec3(0.5, 0.8, 0.35))));
  float lista = step(0.5, fract((vPos.x + vPos.y + vPos.z) * 6.0));
  vec3 cego = mix(vec3(0.34), cor, 0.6) * luz * (0.60 + 0.05 * lista);
  vec3 f = texture2D(foto, vUv).rgb;
  vec3 construido = temFoto > 0.5 ? mix(vec3(dot(f, vec3(0.3, 0.59, 0.11))), f, 0.85) * 0.86 : cor * luz * 0.86;
  vec3 fundo = mix(construido, cego, soAoVivo);
  vec3 vivo = s > 0.0 ? (a.rgb * a.a + b.rgb * b.a) / s : fundo;
  gl_FragColor = vec4(mix(fundo, vivo, clamp(s, 0.0, 1.0)), 1.0);
}`;

/** Molde 3D do local com o vídeo das câmeras projetado nas superfícies e as pessoas marcadas. */
@Component({
  selector: 'app-visao-3d',
  standalone: true,
  template: `
    <div class="relative aspect-[4/3] min-[760px]:aspect-[21/9] bg-black overflow-hidden">
      <canvas #tela class="absolute inset-0 w-full h-full touch-none" aria-label="Visão 3D do local com as câmeras unidas"></canvas>
      @if (erro()) {
        <p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white">Este navegador não conseguiu abrir a visão 3D. As câmeras continuam funcionando abaixo.</p>
      }
    </div>
    <div class="flex items-center justify-between gap-3 px-5 py-3 flex-wrap">
      <span class="text-sm text-[var(--ink-muted)]">{{ soAoVivo() ? 'Listrado: nenhuma câmera enxerga agora.' : 'Partes mais apagadas: reconstruídas por foto e escaneamento, não são ao vivo.' }}</span>
      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" class="ps-btn ps-btn-sm" [class.ps-btn-sec]="!soAoVivo()" [attr.aria-pressed]="soAoVivo()" (click)="soAoVivo.set(!soAoVivo())">Só o ao vivo</button>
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

  readonly erro = signal(false);
  readonly soAoVivo = signal(false);
  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');

  private render: THREE.WebGLRenderer | null = null;
  private readonly mundo = new THREE.Scene();
  /** Só os volumes: é o que decide o que cada câmera enxerga. */
  private readonly volumes = new THREE.Scene();
  private scan: SplatMesh | null = null;
  private readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 60);
  private controles: OrbitControls | null = null;
  private readonly descartar: { dispose(): void }[] = [];
  private readonly texturas: THREE.Texture[] = [];
  private readonly pessoas: THREE.Group[] = [];
  private uniformes: Record<string, THREE.IUniform> = {};
  private pedido = 0;
  private ultimo = 0;

  ngAfterViewInit(): void {
    try {
      this.render = new THREE.WebGLRenderer({ canvas: this.tela().nativeElement, antialias: true });
    } catch {
      this.erro.set(true);
      return;
    }
    this.montar();
    this.olhar('geral');
    this.pedido = requestAnimationFrame(this.quadro);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.pedido);
    this.controles?.dispose();
    this.descartar.forEach((d) => d.dispose());
    this.render?.dispose();
    this.render?.forceContextLoss();
  }

  olhar(de: 'geral' | 'alto' | 'dentro' | 'volta'): void {
    if (!this.controles) return;
    const { min, max } = this.cena().sala;
    const centro = new THREE.Vector3((min[0] + max[0]) / 2, 0.8, (min[2] + max[2]) / 2);
    const lado = Math.max(max[0] - min[0], max[2] - min[2]);
    if (de === 'dentro') {
      this.camera.position.set(min[0] + 0.5, 1.6, centro.z);
      centro.set(max[0], 1.1, centro.z);
    } else if (de === 'volta') {
      this.camera.position.set(max[0] - 1.1, 1.6, centro.z - lado * 0.2);
      centro.set(min[0], 1, centro.z - lado * 0.28);
    } else if (de === 'alto') this.camera.position.set(centro.x - 0.01, lado * 1.75, centro.z);
    else this.camera.position.set(centro.x - lado * 0.62, lado * 0.85, centro.z - lado * 0.72);
    this.controles.target.copy(centro);
    this.controles.update();
  }

  private guardar<T extends { dispose(): void }>(d: T): T {
    this.descartar.push(d);
    return d;
  }

  private montar(): void {
    const cena = this.cena();
    this.mundo.background = new THREE.Color('#0b0b0c');
    this.controles = new OrbitControls(this.camera, this.tela().nativeElement);
    this.controles.maxPolarAngle = Math.PI * 0.6;
    this.controles.maxDistance = 20;

    const facial = this.guardar(new THREE.CanvasTexture(this.telaFacial()));
    const webcam = this.guardar(new THREE.VideoTexture(this.telaWebcam()));
    for (const t of [facial, webcam]) {
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      this.texturas.push(t);
    }
    const cams = IDS.map((id) => cena.cameras[id]);
    const bases = cams.map(baseDaCamera);
    const vetor = (p: Ponto) => new THREE.Vector3(...p);
    const alvos = cams.map(() =>
      this.guardar(new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })),
    );
    this.uniformes = {
      video: { value: this.texturas },
      prof: { value: alvos.map((a) => a.texture) },
      pos: { value: cams.map((c) => vetor(c.posicao)) },
      frente: { value: bases.map((b) => vetor(b.frente)) },
      direita: { value: bases.map((b) => vetor(b.direita)) },
      cima: { value: bases.map((b) => vetor(b.cima)) },
      foco: { value: cams.map((c) => c.foco) },
      dist: { value: cams.map((c) => c.distorcao) },
      ligada: { value: [0, 0] },
      soAoVivo: { value: 0 },
    };

    const { min, max } = cena.sala;
    // Por dentro (BackSide): a parede entre a vista e o cômodo some, como numa casa de bonecas.
    this.caixa(min, max, '#cfc9bf', THREE.BackSide, !cena.faces);
    for (const c of cena.caixas) this.caixa(c.min, c.max, c.cor, THREE.FrontSide, !cena.faces || (!!c.do_scan && !cena.scan));
    for (const p of cena.paineis) this.painel(p.de, p.ate, p.altura, p.cor, !cena.faces);
    for (const f of cena.faces ?? []) this.face(f);
    if (cena.scan) this.carregarScan(cena.scan);
    cams.forEach((c, i) => this.profundidade(c, alvos[i]));
    cams.forEach((c) => this.marcaDaCamera(c));
  }

  private material(cor: string, lado: THREE.Side, foto: THREE.Texture | null = null): THREE.ShaderMaterial {
    return this.guardar(
      new THREE.ShaderMaterial({
        vertexShader: VERTICE,
        // GLSL ES não indexa amostrador por variável: a função recebe os dois pelo nome.
        fragmentShader: FRAGMENTO,
        uniforms: { ...this.uniformes, lado: { value: lado === THREE.BackSide ? -1 : 1 }, foto: { value: foto }, temFoto: { value: foto ? 1 : 0 }, cor: { value: new THREE.Color().setStyle(cor, THREE.LinearSRGBColorSpace) } },
        side: lado,
      }),
    );
  }

  private caixa(min: Ponto, max: Ponto, cor: string, lado: THREE.Side, visivel: boolean): void {
    const g = this.guardar(new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
    const m = new THREE.Mesh(g, this.material(cor, lado));
    m.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    this.volumes.add(m.clone());
    if (visivel) this.mundo.add(m);
  }

  private painel(de: [number, number], ate: [number, number], altura: number, cor: string, visivel: boolean): void {
    const [dx, dz] = [ate[0] - de[0], ate[1] - de[1]];
    const g = this.guardar(new THREE.BoxGeometry(Math.hypot(dx, dz), altura, 0.03));
    const m = new THREE.Mesh(g, this.material(cor, THREE.FrontSide));
    m.position.set((de[0] + ate[0]) / 2, altura / 2, (de[1] + ate[1]) / 2);
    m.rotation.y = -Math.atan2(dz, dx);
    this.volumes.add(m.clone());
    if (visivel) this.mundo.add(m);
  }

  private face(f: NonNullable<Cena['faces']>[number]): void {
    const [o, u, v] = [f.o, f.u, f.v].map((p) => new THREE.Vector3(...p));
    const cantos = [o, o.clone().add(u), o.clone().add(u).add(v), o.clone().add(v)];
    const n = u.clone().cross(v).normalize();
    const g = this.guardar(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(cantos.flatMap((c) => c.toArray()), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(cantos.flatMap(() => n.toArray()), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mat = this.material('#8a857d', THREE.FrontSide);
    const foto = this.guardar(
      new THREE.TextureLoader().load(f.img, () => {
        mat.uniforms['temFoto'].value = 1;
      }),
    );
    foto.anisotropy = 8;
    mat.uniforms['foto'].value = foto;
    this.mundo.add(new THREE.Mesh(g, mat));
  }

  private carregarScan(s: NonNullable<Cena['scan']>): void {
    this.mundo.add(this.guardar(new SparkRenderer({ renderer: this.render! }) as unknown as THREE.Object3D & { dispose(): void }));
    const m = this.guardar(new SplatMesh({ url: s.url }));
    new THREE.Matrix4().fromArray(s.matriz).decompose(m.position, m.quaternion, m.scale);
    m.opacity = 0.97;
    this.scan = m;
    this.mundo.add(m);
  }

  /** O que cada câmera tem na frente: o vídeo não pode atravessar o móvel e pintar a parede de trás. Molde parado: uma vez basta. */
  private profundidade(c: CameraCalibrada, alvo: THREE.WebGLRenderTarget): void {
    const b = baseDaCamera(c);
    const olho = new THREE.PerspectiveCamera(CAMPO_PROFUNDIDADE, 1, 0.05, 40);
    const base = new THREE.Matrix4().makeBasis(new THREE.Vector3(...b.direita), new THREE.Vector3(...b.cima), new THREE.Vector3(...b.frente).negate());
    olho.quaternion.setFromRotationMatrix(base);
    olho.position.set(...c.posicao);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERTICE_PROFUNDIDADE,
      fragmentShader: 'varying float vZ; void main() { gl_FragColor = vec4(vZ, 0.0, 0.0, 1.0); }',
      side: THREE.DoubleSide,
    });
    const r = this.render!;
    this.volumes.overrideMaterial = mat;
    r.setRenderTarget(alvo);
    r.setClearColor(new THREE.Color(1000, 0, 0), 1);
    r.clear();
    r.render(this.volumes, olho);
    r.setRenderTarget(null);
    mat.dispose();
  }

  private marcaDaCamera(c: CameraCalibrada): void {
    const m = new THREE.Mesh(
      this.guardar(new THREE.SphereGeometry(0.05, 16, 12)),
      this.guardar(new THREE.MeshBasicMaterial({ color: '#ffc83d' })),
    );
    m.position.set(...c.posicao);
    this.mundo.add(m);
  }

  private novaPessoa(): THREE.Group {
    const mat = this.guardar(new THREE.MeshBasicMaterial({ color: '#ffc83d', transparent: true, opacity: 0.85 }));
    const cabeca = new THREE.Mesh(this.guardar(new THREE.SphereGeometry(0.11, 20, 14)), mat);
    const corpo = new THREE.Mesh(this.guardar(new THREE.CylinderGeometry(0.03, 0.16, 1, 20)), mat);
    corpo.name = 'corpo';
    const g = new THREE.Group();
    g.add(cabeca, corpo);
    this.mundo.add(g);
    this.pessoas.push(g);
    return g;
  }

  private marcarPessoas(): void {
    const pontos = pessoasNaCena(this.rostos(), this.cena());
    pontos.forEach((p, i) => {
      const g = this.pessoas[i] ?? this.novaPessoa();
      const alvo = new THREE.Vector3(...p);
      if (g.visible) g.position.lerp(alvo, 0.15); // suaviza a tremida do detector
      else g.position.copy(alvo);
      g.visible = true;
      const altura = Math.max(0.2, g.position.y - 0.12);
      const corpo = g.getObjectByName('corpo')!;
      corpo.scale.y = altura;
      corpo.position.y = -0.12 - altura / 2;
    });
    this.pessoas.slice(pontos.length).forEach((g) => (g.visible = false));
  }

  private readonly quadro = (agora: number): void => {
    this.pedido = requestAnimationFrame(this.quadro);
    if (agora - this.ultimo < INTERVALO_QUADRO_MS) return;
    this.ultimo = agora;
    const r = this.render!;
    const { clientWidth: w, clientHeight: h } = this.tela().nativeElement;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (r.getPixelRatio() !== dpr || this.tela().nativeElement.width !== Math.floor(w * dpr) || this.tela().nativeElement.height !== Math.floor(h * dpr)) {
      r.setPixelRatio(dpr);
      r.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    const noAr = this.noAr();
    this.uniformes['ligada'].value = IDS.map((id) => (noAr[id] ? 1 : 0));
    this.texturas[0].needsUpdate = noAr.facial;
    this.uniformes['soAoVivo'].value = this.soAoVivo() ? 1 : 0;
    if (this.scan) this.scan.visible = !this.soAoVivo();
    this.marcarPessoas();
    r.render(this.mundo, this.camera);
  };
}
