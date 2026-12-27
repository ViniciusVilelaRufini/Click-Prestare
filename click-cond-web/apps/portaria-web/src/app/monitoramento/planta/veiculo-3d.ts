import * as THREE from 'three';
import { Cor3 } from '../luz';
import { Classe, TAMANHO, Veiculo } from './veiculos';

const COR_NEUTRA: Cor3 = [0.32, 0.33, 0.35];
type P = [number, number];

/** Peça cortada de lado (comprimento, altura) e com cantos arredondados na largura. */
function peca(perfil: P[], largura: number, raio: number): THREE.BufferGeometry {
  const f = new THREE.Shape();
  perfil.forEach(([x, y], i) => (i ? f.lineTo(x, y) : f.moveTo(x, y)));
  f.closePath();
  return new THREE.ExtrudeGeometry(f, { depth: largura - 2 * raio, bevelEnabled: true, bevelSize: raio, bevelThickness: raio, bevelOffset: -raio, bevelSegments: 4, steps: 1 }).translate(0, 0, -(largura - 2 * raio) / 2);
}
/** Curva suave que passa pelos pontos do perfil. */
const suavizar = (ps: P[], n = 60): P[] => new THREE.CatmullRomCurve3(ps.map(([x, y]) => new THREE.Vector3(x, y, 0)), true, 'catmullrom', 0.25).getPoints(n).slice(0, n).map((p) => [p.x, p.y]);

/** Uma fatia da carroceria: onde está no comprimento, meia largura, altura de baixo e de cima. */
type Fatia = [x: number, largo: number, baixo: number, alto: number];
/** Pele lisa que passa pelas fatias, de cantos redondos: `quadrado` 2 = oval, 6 = quase caixa. */
function casco(fatias: Fatia[], quadrado: number, aoLongo = 72, emVolta = 48): THREE.BufferGeometry {
  const curva = (k: 1 | 2 | 3) => new THREE.CatmullRomCurve3(fatias.map((f) => new THREE.Vector3(f[0], f[k], 0)), false, 'centripetal');
  const [largo, baixo, alto] = [curva(1), curva(2), curva(3)];
  const redondo = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / quadrado);
  const pontos: number[] = [];
  for (let i = 0; i <= aoLongo; i++) {
    const [l, b, a] = [largo, baixo, alto].map((c) => c.getPoint(i / aoLongo));
    for (let j = 0; j < emVolta; j++) {
      const t = (j / emVolta) * 2 * Math.PI;
      pontos.push(l.x, (a.y + b.y) / 2 + ((a.y - b.y) / 2) * redondo(Math.sin(t)), l.y * redondo(Math.cos(t)));
    }
  }
  const n = pontos.length / 3;
  for (const i of [0, aoLongo]) {
    const [b, a] = [baixo.getPoint(i / aoLongo), alto.getPoint(i / aoLongo)];
    pontos.push(a.x, (a.y + b.y) / 2, 0);
  }
  const faces: number[] = [];
  for (let j = 0; j < emVolta; j++) {
    const k = (j + 1) % emVolta;
    for (let i = 0; i < aoLongo; i++) {
      const [p, q, r, s] = [i * emVolta + j, i * emVolta + k, (i + 1) * emVolta + j, (i + 1) * emVolta + k];
      faces.push(p, r, q, q, r, s);
    }
    faces.push(n, j, k, n + 1, aoLongo * emVolta + k, aoLongo * emVolta + j);
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pontos, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

interface Parte {
  forma: THREE.BufferGeometry;
  de: 'lataria' | 'cabine' | 'vidro' | 'preto' | 'metal' | 'farol' | 'lanterna' | 'roupa';
}
/** Pneu de ombro redondo e aro de cinco raios. */
const roda = (x: number, z: number, raio: number, larg: number): Parte[] => {
  const m = larg / 2;
  const pneu = new THREE.LatheGeometry([[0, -m * 0.8], [raio * 0.7, -m * 0.8], [raio * 0.74, -m], [raio * 0.93, -m], [raio, -m * 0.6], [raio, m * 0.6], [raio * 0.93, m], [raio * 0.74, m], [raio * 0.7, m * 0.8], [0, m * 0.8]].map(([a, b]) => new THREE.Vector2(a, b)), 40);
  const lado = z < 0 ? -1 : 1;
  const raios = (z === 0 ? [-1, 1] : [lado]).flatMap((s) =>
    [0, 1, 2, 3, 4].map((k): Parte => ({ forma: new THREE.BoxGeometry(raio * 0.66, raio * 0.17, 0.02).translate(raio * 0.34, 0, 0).rotateZ((k * 2 * Math.PI) / 5 + 0.3).translate(x, raio, z + s * m * 0.88), de: 'metal' })),
  );
  return [{ forma: pneu.rotateX(Math.PI / 2).translate(x, raio, z), de: 'preto' }, ...raios];
};
const caixa = (x: number, y: number, z: number, c: number, a: number, l: number, de: Parte['de']): Parte => ({ forma: new THREE.BoxGeometry(c, a, l).translate(x, y, z), de });
/** Um tubo entre dois pontos. */
function tubo(a: [number, number, number], b: [number, number, number], raio: number, de: Parte['de']): Parte {
  const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const d = q.clone().sub(p);
  const giro = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  return { forma: new THREE.CapsuleGeometry(raio, d.length(), 6, 14).applyQuaternion(giro).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), de };
}

const MODELO: Record<Classe, () => Parte[]> = {
  carro: () => [
    { forma: casco([[-2.1, 0.5, 0.46, 0.78], [-2.06, 0.7, 0.36, 0.93], [-1.9, 0.82, 0.27, 1.0], [-1.35, 0.875, 0.21, 0.98], [-0.4, 0.875, 0.2, 0.94], [0.5, 0.875, 0.2, 0.92], [1.1, 0.87, 0.2, 0.88], [1.6, 0.84, 0.21, 0.79], [1.92, 0.75, 0.25, 0.69], [2.06, 0.6, 0.32, 0.61], [2.1, 0.42, 0.4, 0.54]], 3.6), de: 'lataria' },
    { forma: casco([[-1.82, 0.52, 0.7, 0.98], [-1.4, 0.68, 0.7, 1.19], [-0.85, 0.75, 0.7, 1.39], [-0.3, 0.77, 0.7, 1.47], [0.1, 0.77, 0.7, 1.45], [0.55, 0.75, 0.7, 1.28], [1.0, 0.7, 0.7, 1.03], [1.25, 0.6, 0.7, 0.86]], 2.7), de: 'cabine' },
    ...[-1.3, 1.32].flatMap((x) => [-0.785, 0.785].flatMap((z) => roda(x, z, 0.33, 0.2))),
  ],
  moto: () => [
    ...roda(-0.68, 0, 0.3, 0.12),
    ...roda(0.7, 0, 0.3, 0.1),
    { forma: peca(suavizar([[-0.3, 0.5], [-0.05, 0.82], [0.32, 0.92], [0.48, 0.72], [0.2, 0.42]], 30), 0.3, 0.07), de: 'lataria' },
    { forma: peca(suavizar([[-0.85, 0.82], [-0.6, 0.72], [0, 0.76], [-0.1, 0.84], [-0.6, 0.84]], 30), 0.26, 0.05), de: 'preto' },
    caixa(0, 0.42, 0, 0.46, 0.26, 0.26, 'metal'),
    tubo([0.7, 0.32, 0.07], [0.42, 0.98, 0.07], 0.022, 'metal'),
    tubo([0.7, 0.32, -0.07], [0.42, 0.98, -0.07], 0.022, 'metal'),
    tubo([0.38, 1.0, -0.33], [0.38, 1.0, 0.33], 0.018, 'preto'),
    tubo([-0.15, 0.32, 0.14], [-0.8, 0.4, 0.14], 0.045, 'metal'),
    caixa(0.55, 0.88, 0, 0.1, 0.14, 0.18, 'farol'),
    caixa(-0.88, 0.76, 0, 0.05, 0.07, 0.14, 'lanterna'),
    // Quem pilota: sem rosto, de capacete.
    tubo([-0.28, 0.95, 0], [-0.08, 1.3, 0], 0.16, 'roupa'),
    { forma: new THREE.SphereGeometry(0.14, 24, 18).translate(0.02, 1.53, 0), de: 'preto' },
    ...[-1, 1].flatMap((s) => [
      tubo([-0.05, 1.32, s * 0.19], [0.1, 1.08, s * 0.28], 0.05, 'roupa'),
      tubo([0.1, 1.08, s * 0.28], [0.36, 1.03, s * 0.28], 0.042, 'roupa'),
      tubo([-0.28, 0.9, s * 0.1], [0.12, 0.74, s * 0.2], 0.075, 'preto'),
      tubo([0.12, 0.74, s * 0.2], [-0.05, 0.36, s * 0.18], 0.055, 'preto'),
    ]),
  ],
  grande: () => [
    { forma: casco([[-3.25, 0.92, 0.55, 2.45], [-3.2, 1.02, 0.42, 2.62], [-3.0, 1.09, 0.36, 2.69], [-1, 1.1, 0.34, 2.7], [1.2, 1.1, 0.34, 2.68], [1.9, 1.09, 0.34, 2.5], [2.45, 1.07, 0.34, 1.86], [2.75, 1.05, 0.35, 1.42], [3.05, 0.98, 0.37, 1.24], [3.2, 0.84, 0.42, 1.08], [3.25, 0.7, 0.5, 0.95]], 6), de: 'lataria' },
    ...[-2, 2.2].flatMap((x) => [-0.96, 0.96].flatMap((z) => roda(x, z, 0.4, 0.24))),
  ],
};
/** Cor, cor no mapa limpo, brilho (0 fosco, 1 vidro) e luz própria de cada material. */
const MATERIAL: Record<Parte['de'], [string, string, number, number]> = {
  lataria: ['#888888', '#c3c7cc', 0.55, 0], cabine: ['#888888', '#c3c7cc', 0.55, 0], vidro: ['#11161c', '#5d646d', 1, 0], preto: ['#17181a', '#4a4e54', 0.1, 0],
  metal: ['#9a9da2', '#a4a9af', 0.5, 0], farol: ['#fff4d8', '#ffffff', 0.6, 0.7], lanterna: ['#b3140f', '#d23a30', 0.5, 0.25], roupa: ['#3a3f47', '#9aa0a7', 0.02, 0],
};
const VIDRO = Object.values(MATERIAL.vidro).slice(0, 2).map((c) => new THREE.Color(c));

const VERTICE = `
varying vec3 vPos; varying vec3 vNor; varying vec3 vL; varying vec3 vLn;
void main() { vL = position; vLn = normal; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vNor = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`;
/** Luz de estúdio, a mesma dos bonecos. O material pronto do three trava a tela por segundos na primeira vez que é usado. */
const FRAGMENTO = `
varying vec3 vPos; varying vec3 vNor; varying vec3 vL; varying vec3 vLn;
/** Que pele é esta: 0 lisa, 0,5 carro, 1 van, 2 cabine do carro. */
uniform float peca; uniform float limpo; uniform vec3 vidro;
float dentro(float a, float b, float v) { float s = fwidth(v) + 0.002; return smoothstep(a - s, a + s, v) * (1.0 - smoothstep(b - s, b + s, v)); }
uniform vec3 cor; uniform float brilho; uniform float acesa; uniform float presenca; uniform float destaque;
void main() {
  vec3 n = normalize(vNor); vec3 r = normalize(vPos - cameraPosition); if (dot(n, r) > 0.0) n = -n;
  vec3 l = normalize(vec3(-0.55, 0.75, -0.40));
  float d = clamp((dot(n, l) + 0.25) / 1.25, 0.0, 1.0); float d2 = clamp(dot(n, normalize(vec3(0.70, 0.25, 0.55))), 0.0, 1.0);
  vec3 k = cor; float bri = brilho; float luz = acesa;
  float lado = abs(vL.z);
  if (peca > 1.5) { // cabine: vidros, colunas e teto numa pele só
    vec3 ln = normalize(vLn);
    float deLado = dentro(0.985, 1.33 - 0.06 * smoothstep(0.2, -1.2, vL.x), vL.y) * dentro(0.52, 2.0, lado) * dentro(-1.32, 0.86, vL.x) * (1.0 - dentro(-0.36, -0.27, vL.x)) * step(0.35, abs(ln.z)) * dentro(-1.0, 1.36, vL.y + max(0.0, vL.x) * 0.52);
    float deFrente = dentro(0.12, 1.16, vL.x) * dentro(-1.0, 0.60 - 0.10 * (vL.y - 0.9), lado);
    float deTras = dentro(-1.62, -0.98, vL.x) * dentro(-1.0, 0.55 - 0.10 * (vL.y - 0.9), lado) * step(0.0, ln.y);
    float g = max(deLado, max(deFrente, deTras)); k = mix(k, vidro, g); bri = mix(bri, 1.0, g);
  } else if (peca > 0.75) { // van: para-brisa, janelas da frente, rodas, faróis e lanternas
    vec3 ln = normalize(vLn);
    float a = min(length(vL.xy - vec2(-2.0, 0.4)), length(vL.xy - vec2(2.2, 0.4)));
    float escuro = max(dentro(-1.0, 0.47, a) * step(0.75, lado), 0.8 * dentro(-1.0, 0.42, vL.y));
    escuro = max(escuro, 0.4 * step(0.8, lado) * dentro(0.5, 2.55, vL.y) * max(dentro(0.95, 0.965, vL.x), dentro(-0.45, -0.435, vL.x)));
    escuro = max(escuro, 0.7 * dentro(0.56, 0.72, vL.y) * step(3.0, vL.x) * dentro(-1.0, 0.5, lado));
    k = mix(k, vec3(0.012), escuro); bri *= 1.0 - escuro;
    float g = dentro(1.50, 2.36, vL.y) * dentro(-1.0, 0.92, lado) * step(1.9, vL.x) * step(0.3, ln.x);
    g = max(g, dentro(1.50, 2.22, vL.y) * dentro(1.08, 5.0, vL.x) * dentro(-1.0, 3.52, vL.x + vL.y * 0.75) * step(0.7, abs(ln.z)));
    k = mix(k, vidro, g); bri = mix(bri, 1.0, g);
    float farol = dentro(0.92, 1.04, vL.y) * step(2.8, vL.x) * dentro(0.52, 2.0, lado);
    float lanterna = dentro(0.95, 1.45, vL.y) * step(vL.x, -3.1) * dentro(0.84, 2.0, lado);
    k = mix(mix(k, vec3(0.95, 0.97, 1.0), farol), vec3(0.62, 0.02, 0.015), lanterna); luz = max(farol * 0.6, lanterna * 0.35);
  } else if (peca > 0.25) { // lataria: caixa das rodas, portas, faróis e lanternas
    float a = min(length(vL.xy - vec2(-1.3, 0.32)), length(vL.xy - vec2(1.32, 0.32)));
    float escuro = dentro(-1.0, 0.385, a) * step(0.6, lado);
    escuro = max(escuro, 0.45 * dentro(0.30, 0.93, vL.y) * step(0.6, lado) * max(max(dentro(-0.323, -0.313, vL.x), dentro(0.78, 0.79, vL.x)), dentro(-1.02, -1.01, vL.x) * step(0.72, vL.y)));
    escuro = max(escuro, 0.8 * dentro(-1.0, 0.27, vL.y));
    escuro = max(escuro, 0.7 * dentro(0.37, 0.45, vL.y) * step(1.95, vL.x) * dentro(-1.0, 0.42, lado));
    k = mix(k, vec3(0.012), escuro); bri *= 1.0 - escuro;
    float farol = dentro(0.625, 0.68, vL.y + (2.0 - vL.x) * -0.10) * step(1.62, vL.x) * dentro(0.40, 2.0, lado);
    float lanterna = dentro(0.80, 0.875, vL.y) * step(vL.x, -1.86) * dentro(0.28, 2.0, lado);
    k = mix(mix(k, vec3(0.95, 0.97, 1.0), farol), vec3(0.62, 0.02, 0.015), lanterna); luz = max(farol * 0.6, lanterna * 0.35);
  }
  vec3 c = k * (0.75 * d * vec3(1.0, 0.97, 0.92) + 0.18 * d2 * vec3(0.86, 0.93, 1.0) + mix(0.10, 0.34, 0.5 + 0.5 * n.y));
  // Reflexo do céu no verniz e no vidro: mais forte de raspão.
  vec3 e = reflect(r, n); float f = 0.05 + 0.95 * pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 5.0);
  // No mapa limpo a luz vem de todo lado: argila clara, sem canto preto.
  c = mix(c, k * (0.62 * d + 0.18 * d2 + mix(0.30, 0.62, 0.5 + 0.5 * n.y)), limpo);
  c += bri * mix(1.0, 0.7, limpo) * f * mix(vec3(0.03), vec3(0.62, 0.68, 0.75), smoothstep(-0.1, 0.6, e.y));
  c += bri * 0.55 * pow(max(dot(e, l), 0.0), 60.0) + k * luz;
  float beira = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 1.5);
  c = mix(c, mix(vec3(1.0, 0.56, 0.05), vec3(0.03, 0.22, 0.95), limpo), destaque * clamp(0.18 + 0.8 * beira, 0.0, 0.9));
  gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), presenca);
}`;

/** Um carro, moto ou caminhão limpo, na cor que a câmera viu. */
export class Veiculo3d {
  readonly grupo = new THREE.Group();
  private readonly corpo = new THREE.Group();
  private readonly presenca = { value: 0 };
  private readonly destaque = { value: 0 };
  private readonly limpo = { value: 0 };
  private readonly vidro = { value: VIDRO[0].clone() };
  private readonly materiais = Object.fromEntries(
    Object.entries(MATERIAL).map(([k, [cor, , brilho, acesa]]) => [
      k,
      new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: FRAGMENTO, transparent: true, uniforms: { cor: { value: new THREE.Color(cor) }, brilho: { value: brilho }, acesa: { value: acesa }, presenca: this.presenca, destaque: this.destaque, limpo: this.limpo, vidro: this.vidro, peca: { value: k === 'cabine' ? 2 : 0 } } }),
    ]),
  ) as unknown as Record<Parte['de'], THREE.ShaderMaterial>;
  private readonly sombra = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { presenca: this.presenca, limpo: this.limpo },
    vertexShader: 'varying vec2 v; void main() { v = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 v; uniform float presenca; uniform float limpo; void main() { vec2 q = smoothstep(vec2(1.0), vec2(0.45), abs(v)); gl_FragColor = vec4(0.0, 0.0, 0.0, (limpo > 0.5 ? 0.42 : 0.6) * presenca * q.x * q.y); }',
  }));
  private classe: Classe | null = null;
  private antes = 0;

  constructor() {
    this.sombra.position.y = 0.015;
    this.sombra.renderOrder = 500;
    this.grupo.add(this.corpo, this.sombra);
  }

  /** `limpo` = mapa claro, com os veículos em cinza; senão, na cor que a câmera viu. */
  atualizar(v: Veiculo, destacado: boolean, agora: number, limpo: boolean): void {
    if (v.classe !== this.classe) this.montar(v.classe);
    if (limpo !== !!this.limpo.value) this.pintar(limpo);
    // Entre uma imagem e outra segue no embalo; a leitura nova corrige sem tranco.
    const idade = v.parado ? 0 : Math.min(0.6, Math.max(0, (agora - v.vistoEm) / 1000));
    const [x, z] = [v.x + v.v[0] * idade, v.z + v.v[1] * idade];
    const dt = Math.min(0.2, Math.max(0, (agora - this.antes) / 1000));
    const g = this.grupo;
    const chega = !this.antes || Math.hypot(x - g.position.x, z - g.position.z) > 6 ? 1 : 1 - Math.exp(-dt / 0.18);
    this.antes = agora;
    g.position.x += (x - g.position.x) * chega;
    g.position.z += (z - g.position.z) * chega;
    const falta = -v.giro - g.rotation.y;
    g.rotation.y += Math.atan2(Math.sin(falta), Math.cos(falta)) * chega;
    g.scale.setScalar(v.escala);
    if (!limpo) {
      const cor = this.materiais.lataria.uniforms['cor'].value as THREE.Color;
      const alvo = v.cor ?? COR_NEUTRA;
      cor.setRGB(cor.r + (alvo[0] - cor.r) * chega, cor.g + (alvo[1] - cor.g) * chega, cor.b + (alvo[2] - cor.b) * chega);
      this.materiais.cabine.uniforms['cor'].value.copy(cor);
    }
    this.presenca.value = v.presenca;
    this.destaque.value += ((destacado ? 1 : 0) - this.destaque.value) * 0.3;
  }

  /** Um de cada material, para a placa de vídeo preparar antes de o primeiro aparecer. */
  static amostra(): Veiculo3d {
    const v = new Veiculo3d();
    v.montar('moto');
    return v;
  }

  private pintar(limpo: boolean): void {
    this.limpo.value = limpo ? 1 : 0;
    this.vidro.value.copy(VIDRO[limpo ? 1 : 0]);
    for (const [k, m] of Object.entries(this.materiais)) m.uniforms['cor'].value.set(MATERIAL[k as Parte['de']][limpo ? 1 : 0]);
  }

  private montar(classe: Classe): void {
    this.materiais.lataria.uniforms['peca'].value = classe === 'carro' ? 0.5 : classe === 'grande' ? 1 : 0;
    this.soltarCorpo();
    this.classe = classe;
    for (const { forma, de } of MODELO[classe]()) {
      const m = new THREE.Mesh(forma, this.materiais[de]);
      m.renderOrder = 501; // depois do chão pintado pelas câmeras e da sombra
      this.corpo.add(m);
    }
    this.sombra.scale.set(TAMANHO[classe][0] * 1.25, 1, TAMANHO[classe][1] * 1.5);
  }

  private soltarCorpo(): void {
    this.corpo.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
    this.corpo.clear();
  }

  dispose(): void {
    this.soltarCorpo();
    this.sombra.geometry.dispose();
    this.sombra.material.dispose();
    Object.values(this.materiais).forEach((m) => m.dispose());
  }
}
