import * as THREE from 'three';
import { JUNTA, PessoaAcompanhada, TOTAL_JUNTAS } from './esqueleto';
import { Cor3 } from './luz';
import { escalaDoManequim, posar } from './manequim';

const VERTICE = `
varying vec3 vPos;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const FORMAS = `
precision highp float;
varying vec3 vPos;
uniform mat4 projecao; uniform float pixel; uniform float presenca; uniform float e; uniform vec3 luz; uniform float destaque;
float uni(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float corta(float a, float b, float k) { return -uni(-a, -b, k); }
float cap(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 d = b - a; float h = clamp(dot(p - a, d) / max(dot(d, d), 1e-5), 0.0, 1.0); return length(p - a - d * h) - mix(ra, rb, h) * e;
}
float bola(vec3 p, vec3 c, float r) { return length(p - c) - r * e; }
float elip(vec3 p, vec3 c, vec3 x, vec3 y, vec3 z, vec3 r) {
  p -= c; vec3 q = vec3(dot(p, x), dot(p, y), dot(p, z)); r *= e; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4);
}
float ovo(vec3 q, vec3 c, vec3 r) { q -= c; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4); }
`;

/** Casca clara e fosca, juntas em grafite, luz de estúdio. `so` é a distância até a superfície. */
const ACABAMENTO = `
float escondido(vec3 p, vec3 n) {
  float s = 0.0; float k = 1.0;
  for (int i = 1; i <= 4; i++) { float h = 0.016 * float(i) * e; s += (h - so(p + n * h)) * k; k *= 0.72; }
  return clamp(1.0 - 7.0 * s / e, 0.0, 1.0);
}
float sombra(vec3 p, vec3 l) {
  float s = 1.0; float t = 0.018 * e;
  for (int i = 0; i < 12; i++) { float h = so(p + l * t); s = min(s, 9.0 * h / t); t += clamp(h, 0.012, 0.06); if (s < 0.02 || t > 0.6) break; }
  return smoothstep(0.0, 1.0, clamp(s, 0.0, 1.0));
}
vec3 acabar(vec3 p, vec3 n, vec3 r, float junta) {
  vec3 l = normalize(vec3(-0.55, 0.75, -0.40)); vec3 l2 = normalize(vec3(0.70, 0.25, 0.55));
  vec3 base = mix(vec3(0.80, 0.775, 0.735), vec3(0.030, 0.032, 0.037), junta);
  float ao = escondido(p, n); float so1 = sombra(p + n * 0.003, l);
  float d1 = clamp((dot(n, l) + 0.25) / 1.25, 0.0, 1.0) * mix(0.35, 1.0, so1); float d2 = clamp(dot(n, l2), 0.0, 1.0);
  vec3 c = base * (0.62 * d1 * vec3(1.0, 0.97, 0.92) + 0.14 * d2 * vec3(0.86, 0.93, 1.0) + mix(0.12, 0.30, 0.5 + 0.5 * n.y) * ao);
  float f = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 4.0);
  float brilho = pow(max(dot(n, normalize(l - r)), 0.0), mix(38.0, 70.0, junta)) * mix(0.10, 0.22, junta) * so1;
  c += brilho + f * mix(0.10, 0.06, junta) * ao;
  c *= luz;
  // Sob o cursor: contorno no âmbar da Prestare, para se ver que dá para clicar.
  float beira = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 1.8);
  c = mix(c, vec3(1.0, 0.56, 0.05), destaque * clamp(0.10 + 0.95 * beira, 0.0, 0.92));
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
void pintar(vec3 c, float borda, vec3 p) {
  gl_FragColor = vec4(c, borda * presenca);
  vec4 f = projecao * viewMatrix * vec4(p, 1.0);
  gl_FragDepth = clamp(0.5 + 0.5 * f.z / f.w, 0.0, 1.0);
}`;

/**
 * Manequim articulado (campo de distância): cada parte é uma casca que termina antes da junta, e a junta é uma esfera
 * escura que aparece no vão. Dobrar o braço não deforma nada: as cascas só giram em volta das esferas.
 */
const FRAGMENTO = `${FORMAS}
uniform float dentro; uniform vec3 j[${TOTAL_JUNTAS}];
vec3 L, U, F, H, hL, hU, hF, om, ba;
void eixos() {
  om = 0.5 * (j[2] + j[3]); ba = 0.5 * (j[10] + j[11]);
  U = normalize(om - ba); L = j[3] - j[2]; L = normalize(L - U * dot(L, U)); F = cross(U, L);
  H = j[11] - j[10]; H = normalize(H - U * dot(H, U));
  hF = normalize(j[1] - j[0]); hL = normalize(cross(hF, j[20] - j[0])); hU = cross(hL, hF);
}
// Casca de um membro: engorda no meio (cheio, mais perto de a) e termina reta a ca e cb metros das juntas.
float casca(vec3 p, vec3 a, vec3 b, float ra, float rb, float cheio, float ca, float cb) {
  vec3 d = b - a; float t = length(d); d /= t; float x = dot(p - a, d); float h = clamp(x / t, 0.0, 1.0); float m = 1.0 - h;
  float r = (mix(ra, rb, h) + cheio * 6.75 * h * m * m) * e;
  return corta(length(p - a - d * x) - r, max(ca * e - x, x - t + cb * e), 0.022 * e) * 0.94;
}
float cabeca(vec3 p) {
  vec3 q = p - j[0]; q = vec3(dot(q, hL), dot(q, hU), dot(q, hF)) / e; vec3 s = vec3(sqrt(q.x * q.x + 0.00012), q.yz); // espelha sem deixar vinco no meio
  float r = ovo(q, vec3(0.0, 0.040, -0.006), vec3(0.0745, 0.084, 0.096));
  r = uni(r, ovo(q, vec3(0.0, -0.010, 0.030), vec3(0.0620, 0.082, 0.062)), 0.030);
  r = uni(r, ovo(s, vec3(0.016, -0.056, 0.044), vec3(0.034, 0.032, 0.042)), 0.034);
  // Só os planos do rosto: testa, nariz e a cova dos olhos, sem traço de ninguém.
  if (q.z > 0.0 && r < 0.05) {
    vec2 o = (s.xy - vec2(0.030, 0.020)) / vec2(0.024, 0.018);
    r += 0.0075 * exp(-dot(o, o)) * smoothstep(0.02, 0.06, q.z);
    vec3 a = vec3(0.0, 0.034, 0.084); vec3 d = vec3(0.0, -0.040, 0.023); float h = clamp(dot(q - a, d) / dot(d, d), 0.0, 1.0);
    r = uni(r, length(q - a - d * h) - mix(0.0060, 0.0120, h), 0.020);
  }
  return r * e;
}
// x = casca clara, y = juntas.
vec2 corpo(vec3 p) {
  float c = 9.0; float g = 9.0;
  // Tronco: peito, abdome articulado e bacia.
  float x = dot(p - om, U) / e;
  float peito = elip(p, om - U * 0.125 * e + F * 0.004 * e, L, U, F, vec3(0.148, 0.200, 0.108));
  peito = uni(peito, cap(p, mix(j[2], j[3], 0.16) - U * 0.012 * e, mix(j[3], j[2], 0.16) - U * 0.012 * e, 0.056, 0.056), 0.075 * e);
  vec3 lado = vec3(dot(p - om, L), dot(p - om, U), dot(p - om, F)) / e; lado.x = sqrt(lado.x * lado.x + 0.0003);
  peito = uni(peito, ovo(lado, vec3(0.062, -0.105, 0.058), vec3(0.068, 0.058, 0.048)) * e, 0.045 * e);
  float ombro = min(bola(p, j[2], 0.063), bola(p, j[3], 0.063));
  peito = corta(peito, -ombro, 0.010 * e);
  float curva = (0.268 - 0.55 * lado.x * lado.x) * e; // a barra do peito sobe no meio, como costela
  c = corta(peito, -(x * e + curva), 0.020 * e);
  g = elip(p, mix(om, ba, 0.60), L, U, F, vec3(0.106, 0.150, 0.080));
  float bacia = elip(p, ba + U * 0.022 * e, H, U, F, vec3(0.146, 0.112, 0.100));
  vec3 q = vec3(abs(dot(p - ba, H)), dot(p - ba, U), dot(p - ba, F)) / e;
  bacia = uni(bacia, ovo(q, vec3(0.058, -0.020, -0.050), vec3(0.074, 0.076, 0.066)) * e, 0.040 * e);
  bacia = corta(bacia, (q.y - 0.090 - 0.7 * q.x * q.x) * e, 0.018 * e);
  bacia = corta(bacia, -min(cap(p, j[10], j[12], 0.086, 0.086), cap(p, j[11], j[13], 0.086, 0.086)), 0.010 * e);
  c = min(c, bacia);
  // Pescoço e cabeça.
  g = min(g, cap(p, om + U * 0.010 * e - F * 0.008 * e, j[0] - (hU * 0.050 + hF * 0.010) * e, 0.050, 0.044));
  c = min(c, cabeca(p));
  vec3 atras = -F;
  for (int s = 0; s < 2; s++) {
    vec3 o = s == 0 ? j[2] : j[3]; vec3 k = s == 0 ? j[4] : j[5]; vec3 m = s == 0 ? j[6] : j[7];
    c = min(c, casca(p, o, k, 0.0480, 0.0370, 0.0060, 0.022, 0.026));
    c = min(c, casca(p, k, m, 0.0360, 0.0245, 0.0085, 0.024, 0.018));
    g = min(g, min(bola(p, o, 0.0535), min(bola(p, k, 0.0345), bola(p, m, 0.0225))));
    vec3 a = s == 0 ? j[10] : j[11]; vec3 b = s == 0 ? j[12] : j[13]; vec3 t = s == 0 ? j[14] : j[15]; vec3 d = s == 0 ? j[16] : j[17];
    c = min(c, casca(p, a, b, 0.0780, 0.0510, 0.0060, 0.020, 0.034));
    vec3 cn = normalize(t - b); vec3 pz = atras - cn * dot(atras, cn);
    float canela = casca(p, b, t, 0.0480, 0.0320, 0.0040, 0.032, 0.026);
    canela = uni(canela, elip(p, b + cn * 0.125 * e + pz * 0.016 * e, normalize(cross(cn, pz + vec3(1e-4))), cn, normalize(pz + vec3(1e-4)), vec3(0.046, 0.100, 0.046)), 0.030 * e);
    c = min(c, canela);
    g = min(g, min(bola(p, a, 0.0740), min(bola(p, b, 0.0455), bola(p, t, 0.0310))));
    // Pé: calcanhar, peito do pé e ponta, com a sola reta.
    vec3 fr = d - t; fr.y = min(fr.y, 0.0); vec3 z = normalize(fr); vec3 lz = normalize(cross(cn, z) + vec3(1e-4)); vec3 up = cross(z, lz); if (dot(up, cn) > 0.0) up = -up;
    vec3 so0 = t - up * 0.040 * e;
    float pe = uni(elip(p, so0 - z * 0.018 * e, lz, up, z, vec3(0.034, 0.038, 0.044)), elip(p, so0 + z * 0.092 * e - up * 0.008 * e, lz, up, z, vec3(0.043, 0.030, 0.088)), 0.040 * e);
    pe = uni(pe, elip(p, so0 + z * 0.030 * e + up * 0.012 * e, lz, up, z, vec3(0.031, 0.034, 0.052)), 0.030 * e);
    pe = corta(pe, -dot(p - so0, up) - 0.028 * e, 0.010 * e);
    c = min(c, corta(pe, -bola(p, t, 0.036), 0.008 * e));
  }
  return vec2(c, g);
}
float so(vec3 p) { vec2 d = corpo(p); return min(d.x, d.y); }
${ACABAMENTO}
void main() {
  eixos();
  vec3 r = normalize(vPos - cameraPosition); float t = dentro > 0.5 ? 0.05 : length(vPos - cameraPosition); float fim = t + 4.0; float menor = 1e3; float tm = t;
  for (int i = 0; i < 80; i++) {
    float d = so(cameraPosition + r * t);
    if (d / t < menor) { menor = d / t; tm = t; }
    if (d < 0.0005 * t) { menor = 0.0; tm = t; break; }
    if (t > fim) break;
    t += d * 0.88;
  }
  float borda = 1.0 - smoothstep(0.0, 1.4 * pixel, menor); // contorno suave, sem serrilhado
  if (borda < 0.02) discard;
  vec3 p = cameraPosition + r * tm; vec2 h = vec2(1.0, -1.0) * 0.0016;
  vec3 n = normalize(h.xyy * so(p + h.xyy) + h.yyx * so(p + h.yyx) + h.yxy * so(p + h.yxy) + h.xxx * so(p + h.xxx));
  vec2 d = corpo(p); float suave = max(0.0006, pixel * tm);
  pintar(acabar(p, n, r, smoothstep(-suave, suave, d.x - d.y)), borda, p);
}`;

/** A mão fica num objeto só dela: dentro do corpo, os dedos deixariam o programa da placa de vídeo pesado demais. */
const FRAGMENTO_MAO = `${FORMAS}
uniform float dir; uniform vec3 punho; uniform vec3 base; uniform vec3 polegar;
vec3 D, T, P;
void eixos() {
  D = normalize(base - punho + vec3(1e-4)); T = polegar - punho; T -= D * dot(T, D); T = length(T) > 0.004 ? normalize(T) : normalize(cross(D, vec3(0.0, 1.0, 0.0)));
  P = cross(T, D) * dir; // para onde a palma está virada
}
// Palma, quatro dedos levemente dobrados e polegar.
float so(vec3 p) {
  vec3 b = punho + D * 0.088 * e;
  vec3 q = p - (punho + D * 0.054 * e); vec3 l = vec3(dot(q, T), dot(q, D), dot(q, P)); vec3 cx = abs(l) - vec3(0.026, 0.031, 0.003) * e;
  float r = length(max(cx, 0.0)) + min(max(cx.x, max(cx.y, cx.z)), 0.0) - 0.0110 * e;
  r = uni(r, cap(p, punho + D * 0.018 * e, punho + D * 0.040 * e, 0.0205, 0.0210), 0.022 * e);
  for (int i = 0; i < 4; i++) {
    float k = float(i); float c = i == 0 ? 0.94 : i == 1 ? 1.04 : i == 2 ? 0.98 : 0.78;
    vec3 o = b + T * (0.0285 - 0.019 * k) * e - D * (i == 3 ? 0.010 : i == 0 ? 0.002 : 0.0) * e; vec3 abre = D + T * (0.10 - 0.07 * k);
    vec3 n1 = o + (abre * 0.038 + P * 0.009) * c * e; vec3 n2 = n1 + (abre * 0.022 + P * 0.012) * c * e; vec3 n3 = n2 + (abre * 0.014 + P * 0.013) * c * e;
    float g = i == 3 ? 0.88 : 1.0;
    r = uni(r, min(cap(p, o, n1, 0.0092 * g, 0.0085 * g), min(cap(p, n1, n2, 0.0085 * g, 0.0078 * g), cap(p, n2, n3, 0.0078 * g, 0.0068 * g))), 0.005 * e);
  }
  vec3 t0 = punho + (D * 0.028 + T * 0.020) * e; vec3 t1 = t0 + (D * 0.028 + T * 0.022 + P * 0.008) * e; vec3 t2 = t1 + (D * 0.030 + T * 0.006 + P * 0.008) * e;
  return uni(r, min(cap(p, t0, t1, 0.0130, 0.0105), cap(p, t1, t2, 0.0105, 0.0084)), 0.012 * e);
}
${ACABAMENTO}
void main() {
  eixos();
  vec3 r = normalize(vPos - cameraPosition); float t = max(0.05, length(vPos - cameraPosition) - 0.32 * e); float fim = t + 0.7 * e; float menor = 1e3; float tm = t;
  for (int i = 0; i < 56; i++) {
    float d = so(cameraPosition + r * t);
    if (d / t < menor) { menor = d / t; tm = t; }
    if (d < 0.0005 * t) { menor = 0.0; tm = t; break; }
    if (t > fim) break;
    t += d * 0.9;
  }
  float borda = 1.0 - smoothstep(0.0, 1.4 * pixel, menor);
  if (borda < 0.02) discard;
  vec3 p = cameraPosition + r * tm; vec2 h = vec2(1.0, -1.0) * 0.0010;
  vec3 n = normalize(h.xyy * so(p + h.xyy) + h.yyx * so(p + h.yyx) + h.yxy * so(p + h.yxy) + h.xxx * so(p + h.xxx));
  pintar(acabar(p, n, r, 0.0), borda, p);
}`;

const SOMBRA = `
varying vec2 vUv; uniform float presenca;
void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, 0.42 * presenca * smoothstep(1.0, 0.1, d)); }`;

type Volume = THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;

/** Uma pessoa na cena: um manequim que repete os movimentos dela. Nenhuma imagem da pessoa é usada. */
export class Pessoa3d {
  readonly grupo = new THREE.Group();
  /** Juntas do manequim desenhado, em metros na cena. */
  juntas: [number, number, number][] = [];
  private readonly comuns = {
    projecao: { value: new THREE.Matrix4() },
    pixel: { value: 0.001 },
    presenca: { value: 0 },
    e: { value: 1 },
    luz: { value: new THREE.Vector3(1, 1, 1) },
    destaque: { value: 0 },
  };
  private readonly corpo: Volume;
  private readonly maos: Volume[];
  private readonly sombra: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor() {
    const volume = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, ordem: number, side: THREE.Side): Volume => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader, transparent: true, side, uniforms: { ...this.comuns, ...uniforms } }));
      m.renderOrder = ordem;
      return m;
    };
    const v = () => ({ value: new THREE.Vector3() });
    this.corpo = volume(FRAGMENTO, { dentro: { value: 0 }, j: { value: Array.from({ length: TOTAL_JUNTAS }, () => new THREE.Vector3()) } }, 2, THREE.FrontSide);
    this.maos = [-1, 1].map((dir) => volume(FRAGMENTO_MAO, { dir: { value: dir }, punho: v(), base: v(), polegar: v() }, 3, THREE.BackSide));
    this.sombra = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: SOMBRA, transparent: true, depthWrite: false, uniforms: { presenca: this.comuns.presenca } }),
    );
    this.sombra.rotation.x = -Math.PI / 2;
    this.sombra.renderOrder = 1;
    this.grupo.add(this.sombra, this.corpo, ...this.maos);
    this.grupo.traverse((o) => (o.frustumCulled = false));
  }

  atualizar(p: PessoaAcompanhada, luz: Cor3, destacada: boolean, camera: THREE.PerspectiveCamera, alturaPx: number): void {
    const juntas = (this.juntas = posar(p.esqueleto));
    const escala = escalaDoManequim(p.esqueleto);
    const c = this.comuns;
    c.projecao.value.copy(camera.projectionMatrix);
    c.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / alturaPx;
    c.presenca.value = p.presenca;
    c.e.value = escala;
    c.luz.value.set(...luz);
    c.destaque.value += ((destacada ? 1 : 0) - c.destaque.value) * 0.3;

    const u = this.corpo.material.uniforms;
    const vetores = u['j'].value as THREE.Vector3[];
    juntas.forEach((j, i) => vetores[i].set(...j));
    this.maos.forEach((m, s) => {
      const um = m.material.uniforms;
      um['punho'].value.copy(vetores[JUNTA.punho + s]);
      um['base'].value.copy(vetores[JUNTA.mao + s]);
      um['polegar'].value.copy(vetores[JUNTA.polegar + s]);
      m.position.copy(vetores[JUNTA.mao + s]);
      m.scale.setScalar(0.34 * escala);
    });
    const caixa = new THREE.Box3().setFromPoints(vetores).expandByScalar(0.17 * escala);
    caixa.getCenter(this.corpo.position);
    caixa.getSize(this.corpo.scale);
    // De dentro da caixa a face da frente não aparece: desenha a de trás e o raio sai do olho.
    const dentro = caixa.clone().expandByScalar(0.1).containsPoint(camera.position);
    u['dentro'].value = dentro ? 1 : 0;
    this.corpo.material.side = dentro ? THREE.BackSide : THREE.FrontSide;
    const [qe, qd, pe, pd] = [JUNTA.quadril, JUNTA.quadril + 1, JUNTA.tornozelo, JUNTA.tornozelo + 1].map((i) => juntas[i]);
    this.sombra.position.set((qe[0] + qd[0] + pe[0] + pd[0]) / 4, 0.006, (qe[2] + qd[2] + pe[2] + pd[2]) / 4);
    this.sombra.scale.setScalar(1.0 + 0.6 * Math.hypot(pe[0] - qe[0], pe[2] - qe[2]));
  }

  dispose(): void {
    for (const m of [this.corpo, ...this.maos, this.sombra]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
