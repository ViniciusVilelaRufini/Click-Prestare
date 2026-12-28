import * as THREE from 'three';
import { CabecaVista, TRACOS, encaixarCabeca } from './cabeca';
import { CameraCalibrada, IdCamera, Ponto, baseDaCamera, noQuadroDaCamera } from './cena';
import { PessoaNaCena } from './corpo';
import { escalar, limitar, mais, rumoA, suave, unidade } from './vetor';

const LADO = 256;
/** Pedaço da cabeça que a folha do rosto cobre, em metros na cabeça média: largura, altura e o meio na vertical. */
export const FOLHA_DO_ROSTO = { larg: 0.18, alt: 0.24, meio: -0.008 };
/** Olhos, nariz e cantos da boca: onde a imagem é presa na cabeça. */
export const PRENDE = [0, 2, 5, 9, 10];
/** Rosto pequeno demais ou de lado não melhora o que já se tem. */
const OLHOS_MIN_PX = 11;
const DE_FRENTE_MIN = 0.35;
/** Tempo de a imagem nova tomar o lugar da anterior: curto, para a boca e os olhos acompanharem a fala. */
const TROCA_S = 0.06;
const OUTRA_CAMERA_S = 0.35;
/** A outra câmera só passa a mostrar o rosto se for bem melhor por este tempo. */
const BEM_MELHOR = 1.4;
const TROCA_CAMERA_MS = 1_000;
const SEM_ROSTO_MS = 700;
const APARECE_S = 0.5;

/** Até onde cada traço puxa a pele em volta. */
const ALCANCE_M = 0.034;

const DESENROLA = `
varying vec2 vUv;
uniform sampler2D video; uniform vec3 pos; uniform vec3 frente; uniform vec3 direita; uniform vec3 cima; uniform float foco; uniform float dist; uniform float alto;
uniform vec3 centro; uniform vec3 cDir; uniform vec3 cCima; uniform vec3 cFrente; uniform float tamanho; uniform float mistura;
uniform vec2 onde[5]; uniform vec2 puxa[5]; uniform vec2 todo;
// O relevo da cabeça média vista de frente: testa, maçãs, queixo e nariz.
float relevo(vec2 p) {
  float t = 1.0 - dot(vec2(p.x / 0.0745, (p.y - 0.040) / 0.084), vec2(p.x / 0.0745, (p.y - 0.040) / 0.084));
  float m = 1.0 - dot(vec2(p.x / 0.062, (p.y + 0.010) / 0.090), vec2(p.x / 0.062, (p.y + 0.010) / 0.090));
  // Raiz suavizada: na beira o relevo cai aos poucos, sem degrau que deixaria um risco sem imagem.
  float a = -0.006 + 0.096 * sqrt(max(t, 0.0) + 0.01); float b = 0.030 + 0.062 * sqrt(max(m, 0.0) + 0.02);
  float h = clamp(0.5 + 0.5 * (a - b) / 0.030, 0.0, 1.0); float z = mix(b, a, h) + 0.030 * h * (1.0 - h);
  float k = clamp((0.032 - p.y) / 0.040, 0.0, 1.0);
  return z + 0.024 * k * exp(-p.x * p.x / 0.00016) * smoothstep(-0.022, -0.010, p.y) * smoothstep(0.045, 0.028, p.y);
}
void main() {
  vec2 p = (vUv - 0.5) * vec2(${FOLHA_DO_ROSTO.larg.toFixed(3)}, ${FOLHA_DO_ROSTO.alt.toFixed(3)}) + vec2(0.0, ${FOLHA_DO_ROSTO.meio.toFixed(4)});
  float z = relevo(p); float g = 0.004;
  vec3 n = normalize(vec3(relevo(p - vec2(g, 0.0)) - relevo(p + vec2(g, 0.0)), relevo(p - vec2(0.0, g)) - relevo(p + vec2(0.0, g)), 2.0 * g));
  vec3 d = centro + tamanho * (cDir * p.x + cCima * p.y + cFrente * z) - pos;
  float vira = -dot(normalize(d), cDir * n.x + cCima * n.y + cFrente * n.z);
  float f = dot(d, frente); if (f < 0.05) discard;
  vec2 q = vec2(dot(d, direita), dot(d, cima)) / f;
  vec2 uv = 0.5 + foco * q * (1.0 + dist * dot(q, q)) / vec2(1280.0, alto);
  // Cada rosto é um: olhos, nariz e boca da imagem vão para os da cabeça, e o resto acompanha.
  uv += todo;
  for (int i = 0; i < 5; i++) { vec2 o = (p - onde[i]) / ${ALCANCE_M.toFixed(3)}; uv += exp(-dot(o, o)) * puxa[i]; }
  vec2 b = min(uv, 1.0 - uv);
  gl_FragColor = vec4(texture2D(video, uv).rgb, mistura * smoothstep(0.02, 0.30, vira) * step(0.0, min(b.x, b.y)));
}`;

/** O que cada câmera mostra do rosto: maior e mais de frente é melhor. 0 = não serve. */
export function notaDoRosto(p: PessoaNaCena, c: CameraCalibrada, cabeca: CabecaVista): number {
  const [a, b] = [p.corpo.pontos[2], p.corpo.pontos[5]];
  const frente = -escalar(cabeca.frente, unidade(mais(cabeca.centro, c.posicao, -1), [0, 0, 1]));
  // Distância entre os olhos se ela estivesse de frente: de lado eles se juntam na imagem.
  const olhos = Math.hypot((a.x - b.x) * 1280, (a.y - b.y) * (c.alto ?? 720)) / Math.max(0.35, frente);
  if (frente < DE_FRENTE_MIN || olhos < OLHOS_MIN_PX) return 0;
  return suave(frente, DE_FRENTE_MIN - 0.1, 0.9) * Math.min(1, olhos / 60);
}

/** Quanto a imagem precisa ser puxada para cada traço cair no lugar dele na cabeça. Em parte do quadro, y para cima. */
export function puxoes(p: PessoaNaCena, c: CameraCalibrada, h: CabecaVista): [number, number][] {
  return PRENDE.map((i) => {
    const [d, u, f] = TRACOS[i];
    const q = noQuadroDaCamera(mais(mais(mais(h.centro, h.direita, d * h.tamanho), h.cima, u * h.tamanho), h.frente, f * h.tamanho), c);
    const visto = p.corpo.pontos[i];
    return q ? [limitar(visto.x - q[0], -0.05, 0.05), limitar(q[1] - visto.y, -0.08, 0.08)] : [0, 0];
  });
}

/**
 * Reparte os puxões para que cada traço caia exatamente no lugar, mesmo com um perto do outro: `todo` anda com o rosto
 * inteiro e `cada` é a força de cada traço. Só com a média em volta, o nariz da imagem ficava ao lado do nariz do boneco.
 */
export function repartir(puxa: [number, number][]): { todo: [number, number]; cada: [number, number][] } {
  const todo = [0, 1].map((k) => puxa.reduce((s, v) => s + v[k], 0) / puxa.length) as [number, number];
  const a = PRENDE.map((i, l) => [...PRENDE.map((j) => influencia(TRACOS[i], TRACOS[j])), puxa[l][0] - todo[0], puxa[l][1] - todo[1]]);
  const n = a.length;
  for (let c = 0; c < n; c++)
    for (let l = 0; l < n; l++) {
      if (l === c) continue;
      const f = a[l][c] / a[c][c];
      for (let k = c; k < n + 2; k++) a[l][k] -= f * a[c][k];
    }
  return { todo, cada: a.map((l, i) => [l[n] / l[i], l[n + 1] / l[i]]) };
}
export const influencia = (a: Ponto, b: Ponto) => Math.exp(-((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) / ALCANCE_M ** 2);

/**
 * O rosto da pessoa, ao vivo, na frente da cabeça do boneco. A imagem é desenrolada da câmera que a vê melhor para uma
 * folha presa à cabeça: girar o 3D ou virar o rosto não a desloca. Vive só na placa de vídeo e some com a pessoa.
 */
export class RostoVivo {
  readonly folha = new THREE.WebGLRenderTarget(LADO, LADO, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false });
  /** 0 a 1: quanto o rosto já aparece no boneco. */
  forca = 0;
  private de: IdCamera | null = null;
  private vistoEm = -Infinity;
  private lidoEm = -Infinity;
  private outraDesde: number | null = null;
  private trocouEm = -Infinity;
  private pintou = false;

  /** `lidas`: as leituras novas desta pessoa, uma por câmera. */
  ler(lidas: { p: PessoaNaCena; c: CameraCalibrada; video: THREE.Texture }[], placa: Desenrolador, agora: number): void {
    const boas = lidas.flatMap((l) => {
      const fundo = Math.max(0.15, escalar(mais(l.p.p, l.c.posicao, -1), baseDaCamera(l.c).frente));
      const cabeca = encaixarCabeca(l.p.corpo.pontos, l.c, fundo, l.p.escala);
      const nota = cabeca ? notaDoRosto(l.p, l.c, cabeca) : 0;
      return cabeca && nota > 0 ? [{ ...l, cabeca, nota }] : [];
    });
    const melhor = boas.sort((a, b) => b.nota - a.nota)[0];
    if (!melhor) return;
    const atual = boas.find((b) => b.p.de === this.de);
    if (this.de === null || (!atual && agora - this.vistoEm > SEM_ROSTO_MS)) this.trocar(melhor.p.de, agora);
    else if (atual && melhor !== atual && melhor.nota > BEM_MELHOR * atual.nota) {
      this.outraDesde ??= agora;
      if (agora - this.outraDesde > TROCA_CAMERA_MS) this.trocar(melhor.p.de, agora);
    } else if (atual) this.outraDesde = null;
    const usa = boas.find((b) => b.p.de === this.de);
    if (!usa) return;
    const dt = Math.min(0.5, (agora - this.lidoEm) / 1000);
    const mistura = this.pintou ? rumoA(dt, agora - this.trocouEm < 1_200 ? OUTRA_CAMERA_S : TROCA_S) : 1;
    placa.pintar(this.folha, usa, mistura, !this.pintou);
    this.pintou = true;
    this.vistoEm = this.lidoEm = agora;
  }

  andar(dt: number): void {
    this.forca += ((this.pintou ? 1 : 0) - this.forca) * rumoA(dt, APARECE_S);
  }

  dispose(): void {
    this.folha.dispose();
  }

  private trocar(de: IdCamera, agora: number): void {
    if (this.de !== null) this.trocouEm = agora;
    this.de = de;
    this.outraDesde = null;
  }
}

/** A conta que desenrola o rosto na placa de vídeo. Uma só para todas as pessoas. */
export class Desenrolador {
  private readonly olho = new THREE.Camera();
  private readonly mundo = new THREE.Scene();
  private readonly material = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: DESENROLA,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      video: { value: null }, foco: { value: 1 }, dist: { value: 0 }, alto: { value: 720 }, tamanho: { value: 1 }, mistura: { value: 1 },
      ...Object.fromEntries(['pos', 'frente', 'direita', 'cima', 'centro', 'cDir', 'cCima', 'cFrente'].map((n) => [n, { value: new THREE.Vector3() }])),
      onde: { value: PRENDE.map((i) => new THREE.Vector2(TRACOS[i][0], TRACOS[i][1])) },
      puxa: { value: PRENDE.map(() => new THREE.Vector2()) },
      todo: { value: new THREE.Vector2() },
    },
  });
  private readonly forma = new THREE.PlaneGeometry(2, 2);

  constructor(private readonly render: THREE.WebGLRenderer) {
    const m = new THREE.Mesh(this.forma, this.material);
    m.frustumCulled = false;
    this.mundo.add(m);
  }

  pintar(alvo: THREE.WebGLRenderTarget, { p, c, video, cabeca }: { p: PessoaNaCena; c: CameraCalibrada; video: THREE.Texture; cabeca: CabecaVista }, mistura: number, limpa: boolean): void {
    const u = this.material.uniforms;
    const b = baseDaCamera(c);
    const poe = (n: string, v: Ponto) => (u[n].value as THREE.Vector3).set(...v);
    poe('pos', c.posicao);
    poe('frente', b.frente);
    poe('direita', b.direita);
    poe('cima', b.cima);
    poe('centro', cabeca.centro);
    poe('cDir', cabeca.direita);
    poe('cCima', cabeca.cima);
    poe('cFrente', cabeca.frente);
    Object.entries({ video, foco: c.foco, dist: c.distorcao, alto: c.alto ?? 720, tamanho: cabeca.tamanho, mistura }).forEach(([n, v]) => (u[n].value = v));
    const { todo, cada } = repartir(puxoes(p, c, cabeca));
    (u['todo'].value as THREE.Vector2).set(...todo);
    cada.forEach((v, i) => (u['puxa'].value as THREE.Vector2[])[i].set(...v));
    const [auto, antes, cor, alfa] = [this.render.autoClear, this.render.getRenderTarget(), this.render.getClearColor(new THREE.Color()), this.render.getClearAlpha()];
    this.render.autoClear = false;
    this.render.setRenderTarget(alvo);
    if (limpa) {
      this.render.setClearColor(0x000000, 0);
      this.render.clear();
    }
    this.render.render(this.mundo, this.olho);
    this.render.setClearColor(cor, alfa);
    this.render.setRenderTarget(antes);
    this.render.autoClear = auto;
  }

  dispose(): void {
    this.material.dispose();
    this.forma.dispose();
  }
}
