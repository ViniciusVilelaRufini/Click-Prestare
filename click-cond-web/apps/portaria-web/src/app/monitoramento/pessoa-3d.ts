import * as THREE from 'three';
import { JUNTA, PessoaAcompanhada, TOTAL_JUNTAS } from './esqueleto';
import { Cor3 } from './luz';
import { escalaDoManequim, posar } from './manequim';
import { Passada } from './passada';
import { ROUPA_NEUTRA } from './roupa';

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

/** Luz de estúdio: tecido fosco, pele com um leve brilho. `so` é a distância até a superfície. */
const ACABAMENTO = `
uniform vec3 corDaPele;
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
vec3 acabar(vec3 p, vec3 n, vec3 r, vec3 base, float pele) {
  vec3 l = normalize(vec3(-0.55, 0.75, -0.40)); vec3 l2 = normalize(vec3(0.70, 0.25, 0.55));
  float ao = escondido(p, n); float so1 = sombra(p + n * 0.003, l);
  float d1 = clamp((dot(n, l) + 0.25) / 1.25, 0.0, 1.0) * mix(0.35, 1.0, so1); float d2 = clamp(dot(n, l2), 0.0, 1.0);
  vec3 c = base * (0.62 * d1 * vec3(1.0, 0.97, 0.92) + 0.14 * d2 * vec3(0.86, 0.93, 1.0) + mix(0.12, 0.30, 0.5 + 0.5 * n.y) * ao);
  float f = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 4.0);
  float brilho = pow(max(dot(n, normalize(l - r)), 0.0), 30.0) * mix(0.015, 0.07, pele) * so1;
  c += brilho + f * mix(0.05 + 0.25 * base, vec3(0.09), pele) * ao;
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
 * Pessoa vestida (campo de distância): pele, cabelo, camiseta, calça e tênis, nas cores que a câmera viu. Os volumes se
 * fundem nas juntas, então dobrar o braço ou sentar não abre vão. Rosto sem traço de ninguém.
 */
const FRAGMENTO = `${FORMAS}
uniform float dentro; uniform vec3 j[${TOTAL_JUNTAS}]; uniform vec3 camisa; uniform vec3 calca; uniform float manga; uniform float perna; uniform vec3 corDoCabelo;
vec3 L, U, F, H, hL, hU, hF, om, ba;
void eixos() {
  om = 0.5 * (j[2] + j[3]); ba = 0.5 * (j[10] + j[11]);
  U = normalize(om - ba); L = j[3] - j[2]; L = normalize(L - U * dot(L, U)); F = cross(U, L);
  H = j[11] - j[10]; H = normalize(H - U * dot(H, U));
  hF = normalize(j[1] - j[0]); hL = normalize(cross(hF, j[20] - j[0])); hU = cross(hL, hF);
}
// Membro que engorda perto de a (músculo) e pode acabar reto a "corte" (0 a 1) do caminho, como a barra de uma manga.
float membro(vec3 p, vec3 a, vec3 b, float ra, float rb, float cheio, float corte) {
  vec3 d = b - a; float t = length(d); d /= t; float x = dot(p - a, d); float h = clamp(x / t, 0.0, 1.0); float m = 1.0 - h;
  float r = length(p - a - d * h * t) - (mix(ra, rb, h) + cheio * 6.75 * h * m * m) * e;
  return corte < 1.0 ? corta(r, x - t * corte, 0.008 * e) : r;
}
// Cabelo curto: a touca da cabeça, um pouco maior, que acaba na testa, em volta da orelha e na nuca.
float cabelo(vec3 p) {
  vec3 q = p - j[0]; q = vec3(dot(q, hL), dot(q, hU), dot(q, hF)) / e; float x = abs(q.x);
  float r = uni(ovo(q, vec3(0.0, 0.043, -0.009), vec3(0.0790, 0.0900, 0.1000)), ovo(q, vec3(0.0, 0.006, -0.040), vec3(0.0720, 0.066, 0.062)), 0.030);
  float linha = 0.074 - 0.30 * x - smoothstep(0.052, 0.020, q.z) * 0.052 - smoothstep(-0.012, -0.045, q.z) * 0.058; // altura da borda, da testa para trás
  return corta(r, linha - q.y, 0.007) * e;
}
float cabeca(vec3 p) {
  vec3 q = p - j[0]; q = vec3(dot(q, hL), dot(q, hU), dot(q, hF)) / e; vec3 s = vec3(sqrt(q.x * q.x + 0.00012), q.yz); // espelha sem deixar vinco no meio
  float r = ovo(q, vec3(0.0, 0.040, -0.006), vec3(0.0745, 0.084, 0.096));
  r = uni(r, ovo(q, vec3(0.0, -0.010, 0.030), vec3(0.0600, 0.082, 0.062)), 0.030);
  r = uni(r, ovo(s, vec3(0.014, -0.058, 0.046), vec3(0.030, 0.030, 0.040)), 0.034);
  r = uni(r, ovo(s, vec3(0.0745, 0.004, -0.004), vec3(0.0090, 0.030, 0.019)), 0.010); // orelha
  // Só os planos do rosto: testa, nariz, boca e a cova dos olhos.
  if (q.z > 0.0 && r < 0.05) {
    vec2 o = (s.xy - vec2(0.030, 0.020)) / vec2(0.022, 0.015);
    r += 0.0080 * exp(-dot(o, o)) * smoothstep(0.02, 0.06, q.z);
    vec3 a = vec3(0.0, 0.032, 0.084); vec3 d = vec3(0.0, -0.040, 0.021); float h = clamp(dot(q - a, d) / dot(d, d), 0.0, 1.0);
    r = uni(r, length(q - a - d * h) - mix(0.0055, 0.0110, h), 0.018);
    vec2 b = (q.xy - vec2(0.0, -0.043)) / vec2(0.024, 0.0032);
    r += 0.0022 * exp(-dot(b, b)) * smoothstep(0.04, 0.07, q.z);
  }
  return r * e;
}
// x = pele, y = camiseta, z = calça, w = tênis.
vec4 corpo(vec3 p) {
  vec4 r = vec4(9.0);
  vec3 q = vec3(dot(p - om, L), dot(p - om, U), dot(p - om, F)) / e;
  vec3 b = vec3(dot(p - ba, H), dot(p - ba, U), dot(p - ba, F)) / e;
  // Tronco inteiro, do ombro à barra da camiseta.
  float t = elip(p, om - U * 0.135 * e + F * 0.002 * e, L, U, F, vec3(0.158, 0.205, 0.112));
  t = uni(t, min(cap(p, om + U * 0.024 * e - F * 0.010 * e, mix(om, j[2], 0.92) - U * 0.006 * e, 0.056, 0.050), cap(p, om + U * 0.024 * e - F * 0.010 * e, mix(om, j[3], 0.92) - U * 0.006 * e, 0.056, 0.050)), 0.070 * e);
  t = uni(t, elip(p, mix(om, ba, 0.62), L, U, F, vec3(0.134, 0.170, 0.096)), 0.100 * e);
  t = uni(t, elip(p, ba + U * 0.020 * e, H, U, F, vec3(0.172, 0.140, 0.128)), 0.090 * e);
  float gola = length(vec3(q.x, (q.y - 0.070) * 1.0, q.z - 0.004)) - 0.073;
  float tenis = 9.0; float pele = 9.0; float mg = 9.0;
  float pano = elip(p, ba - U * 0.004 * e, H, U, F, vec3(0.146, 0.100, 0.100)); // quadril da calça
  for (int s = 0; s < 2; s++) {
    vec3 o = s == 0 ? j[2] : j[3]; vec3 k = s == 0 ? j[4] : j[5]; vec3 m = s == 0 ? j[6] : j[7];
    pele = min(pele, uni(membro(p, o, k, 0.0440, 0.0365, 0.0040, 1.0), membro(p, k, m, 0.0370, 0.0215, 0.0075, 1.0), 0.020 * e));
    mg = min(mg, membro(p, o - U * 0.004 * e, k, 0.0545, 0.0520, 0.0040, manga > 0.5 ? 1.0 : 0.66));
    if (manga > 0.5) mg = uni(mg, membro(p, k, m, 0.0490, 0.0360, 0.0040, 0.95), 0.024 * e);
    vec3 a = s == 0 ? j[10] : j[11]; vec3 c = s == 0 ? j[12] : j[13]; vec3 z0 = s == 0 ? j[14] : j[15]; vec3 d = s == 0 ? j[16] : j[17];
    float tecido;
    if (perna > 0.5) tecido = uni(membro(p, a, c, 0.0800, 0.0630, 0.0075, 1.0), membro(p, c, z0, 0.0620, 0.0520, 0.0035, 0.97), 0.030 * e);
    else {
      tecido = membro(p, a, c, 0.0800, 0.0730, 0.0075, 0.93); // bermuda, até acima do joelho
      pele = min(pele, uni(membro(p, mix(a, c, 0.6), c, 0.0600, 0.0520, 0.0, 1.0), membro(p, c, z0, 0.0520, 0.0340, 0.0140, 1.0), 0.024 * e));
    }
    // As coxas se encostam sem virar uma só: junta forte com o quadril, fraca entre si.
    pano = uni(pano, tecido, s == 0 ? 0.040 * e : 0.030 * e);
    // Tênis: calcanhar, peito do pé e ponta, com a sola reta.
    vec3 cn = normalize(z0 - c); vec3 fr = d - z0; fr.y = min(fr.y, 0.0); vec3 z = normalize(fr); vec3 lz = normalize(cross(cn, z) + vec3(1e-4)); vec3 up = cross(z, lz); if (dot(up, cn) > 0.0) up = -up;
    vec3 so0 = z0 - up * 0.040 * e;
    float pe = uni(elip(p, so0 - z * 0.018 * e, lz, up, z, vec3(0.040, 0.046, 0.050)), elip(p, so0 + z * 0.092 * e - up * 0.006 * e, lz, up, z, vec3(0.048, 0.036, 0.092)), 0.040 * e);
    pe = uni(pe, elip(p, so0 + z * 0.030 * e + up * 0.014 * e, lz, up, z, vec3(0.037, 0.042, 0.058)), 0.030 * e);
    tenis = min(tenis, corta(pe, -dot(p - so0, up) - 0.030 * e, 0.008 * e));
  }
  t = uni(t, mg, 0.045 * e);
  t = corta(t, -(b.y + 0.045) * e, 0.012 * e); // barra
  t = corta(t, -gola * e, 0.008 * e);
  pele = min(pele, uni(cap(p, om + U * 0.004 * e - F * 0.012 * e, j[0] - (hU * 0.046 + hF * 0.014) * e, 0.060, 0.050), cabeca(p), 0.022 * e));
  return vec4(pele, t, pano, tenis);
}
float so(vec3 p) { vec4 d = corpo(p); return min(min(min(d.x, d.y), min(d.z, d.w)), cabelo(p)); }
// Dobras do tecido: mexem só com a luz, onde o corpo dobra (cintura, axila, joelho).
float prega(vec3 p, bool cima) {
  vec3 q = (p - ba) / e; float a = dot(q, L); float y = dot(q, U); float f = dot(q, F);
  if (cima) return 0.0016 * sin(y * 74.0 + 5.0 * a + 2.2 * sin(a * 21.0 + f * 9.0)) * (exp(-pow((y - 0.07) / 0.09, 2.0)) + 0.35 * exp(-pow((abs(a) - 0.15) / 0.05, 2.0)));
  float k = min(length(p - j[12]), length(p - j[13])) / e; float c = min(length(p - j[14]), length(p - j[15])) / e;
  return 0.0017 * sin(dot(p / e, normalize(j[12] - j[10])) * 66.0 + 2.0 * sin(dot(p / e, L) * 27.0)) * (exp(-k * k / 0.012) + exp(-c * c / 0.008) + 0.6 * exp(-dot(q, q) / 0.02));
}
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
  vec4 d = corpo(p); float suave = max(0.0005, pixel * tm); float pano = min(d.y, d.z);
  if (pano < min(d.x, d.w)) {
    bool cima = d.y < d.z; vec2 g = vec2(0.002, 0.0); float o = prega(p, cima);
    vec3 v = vec3(prega(p + g.xyy, cima) - o, prega(p + g.yxy, cima) - o, prega(p + g.yyx, cima) - o) / g.x; n = normalize(n - (v - n * dot(v, n)));
  }
  vec3 roupa = mix(calca, camisa, smoothstep(-suave, suave, d.z - d.y));
  roupa = mix(roupa, vec3(0.62, 0.62, 0.60), smoothstep(-suave, suave, pano - d.w));
  float pele = smoothstep(-suave, suave, min(pano, d.w) - d.x);
  float fio = smoothstep(-suave, suave, min(min(pano, d.w), d.x) - cabelo(p));
  pintar(acabar(p, n, r, mix(mix(roupa, corDaPele, pele), corDoCabelo, fio), pele * (1.0 - fio)), borda, p);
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
  r = uni(r, cap(p, punho + D * 0.012 * e, punho + D * 0.040 * e, 0.0185, 0.0210), 0.022 * e);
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
  pintar(acabar(p, n, r, corDaPele, 1.0), borda, p);
}`;

const SOMBRA = `
varying vec2 vUv; uniform float presenca;
void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, 0.42 * presenca * smoothstep(1.0, 0.1, d)); }`;

type Volume = THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;

/** Uma pessoa na cena, que repete os movimentos dela. Da câmera vêm só as cores dela: nenhuma imagem da pessoa é usada. */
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
    corDaPele: { value: new THREE.Vector3() },
  };
  private readonly passada = new Passada();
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
    this.corpo = volume(FRAGMENTO, { dentro: { value: 0 }, camisa: v(), calca: v(), corDoCabelo: v(), manga: { value: 0 }, perna: { value: 1 }, j: { value: Array.from({ length: TOTAL_JUNTAS }, () => new THREE.Vector3()) } }, 2, THREE.FrontSide);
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
    const juntas = (this.juntas = posar(this.passada.mexer(p.esqueleto, performance.now())));
    const escala = escalaDoManequim(p.esqueleto);
    const c = this.comuns;
    c.projecao.value.copy(camera.projectionMatrix);
    c.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / alturaPx;
    c.presenca.value = p.presenca;
    c.e.value = escala;
    c.luz.value.set(...luz);
    c.destaque.value += ((destacada ? 1 : 0) - c.destaque.value) * 0.3;

    const u = this.corpo.material.uniforms;
    const roupa = p.roupa ?? ROUPA_NEUTRA;
    u['camisa'].value.set(...roupa.camisa);
    u['calca'].value.set(...roupa.calca);
    u['manga'].value = roupa.manga;
    u['perna'].value = roupa.perna;
    u['corDoCabelo'].value.set(...roupa.cabelo);
    c.corDaPele.value.set(...roupa.pele);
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

  /**
   * A placa de vídeo leva segundos para montar o desenho do boneco. Feito aqui, em segundo plano, ao abrir o 3D: senão a
   * tela inteira para quando a primeira pessoa aparece. Quem chama guarda as amostras; sem elas a placa joga tudo fora.
   */
  static async aquecer(render: THREE.WebGLRenderer, camera: THREE.Camera, cena: THREE.Scene, amostras: Pessoa3d[]): Promise<void> {
    const [fora, dentro] = [new Pessoa3d(), new Pessoa3d()];
    dentro.corpo.material.side = THREE.BackSide;
    amostras.push(fora, dentro);
    await Promise.all(amostras.map((p) => render.compileAsync(p.grupo, camera, cena)));
  }

  dispose(): void {
    for (const m of [this.corpo, ...this.maos, this.sombra]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
