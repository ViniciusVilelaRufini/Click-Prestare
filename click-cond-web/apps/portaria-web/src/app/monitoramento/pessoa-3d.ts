import * as THREE from 'three';
import { JUNTA, PessoaAcompanhada, TOTAL_JUNTAS } from './esqueleto';
import { Cor3, MEIO_CAMPO } from './luz';

/** Partes com cor própria, para o que as câmeras não veem agora. */
export const PARTES = ['cabelo', 'pele', 'tronco', 'manga', 'antebraco', 'coxa', 'perna', 'pe'] as const;
export type Parte = (typeof PARTES)[number];
export const COR_PADRAO: Record<Parte, Cor3> = {
  cabelo: [0.17, 0.13, 0.11], pele: [0.74, 0.58, 0.48], tronco: [0.45, 0.47, 0.5], manga: [0.45, 0.47, 0.5],
  antebraco: [0.7, 0.54, 0.45], coxa: [0.2, 0.21, 0.24], perna: [0.2, 0.21, 0.24], pe: [0.13, 0.13, 0.14],
};

const VERTICE = `
varying vec3 vPos;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

/**
 * Corpo em volume (campo de distância): partes arredondadas que se fundem nas juntas, na pose lida pela câmera. A cor é
 * a imagem real projetada no corpo por qualquer câmera que o veja; no resto, a cor média daquela parte.
 */
const FRAGMENTO = `
precision highp float;
#define N ${TOTAL_JUNTAS}
varying vec3 vPos;
uniform mat4 projecao; uniform float pixel; uniform float presenca; uniform float e; uniform float dentro;
uniform vec3 j[N]; uniform float oculto[2]; uniform vec3 cores[8]; uniform vec3 luz;
uniform sampler2D quadro[2]; uniform sampler2D gente[2]; uniform float temGente[2]; uniform sampler2D cor[2];
uniform vec3 pos[2]; uniform vec3 frente[2]; uniform vec3 direita[2]; uniform vec3 cima[2]; uniform float foco[2]; uniform float dist[2];

vec3 L, U, F, om, ba, hL, hU, hF, hc; float lo;
// Braço que a câmera não vê é só completado: não recebe a imagem do que está atrás dele nem tampa a vista.
bool soVistos = false; float dOculto;

void eixos() {
  om = 0.5 * (j[2] + j[3]); ba = 0.5 * (j[10] + j[11]);
  lo = clamp(length(j[3] - j[2]), 0.28 * e, 0.46 * e);
  U = normalize(om - ba); L = j[3] - j[2]; L = normalize(L - U * dot(L, U)); F = cross(U, L);
  hc = j[0]; hF = j[1] - j[0]; hF = length(hF) > 0.02 ? normalize(hF) : F;
  vec3 pe = normalize(mix(U, hc - om, 0.5)); hL = normalize(cross(hF, pe)); hU = cross(hL, hF);
}
float cap(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 d = b - a; float h = clamp(dot(p - a, d) / max(dot(d, d), 1e-5), 0.0, 1.0); return length(p - a - d * h) - mix(ra, rb, h) * e;
}
float elip(vec3 p, vec3 c, vec3 x, vec3 y, vec3 z, vec3 r) {
  p -= c; vec3 q = vec3(dot(p, x), dot(p, y), dot(p, z)); r *= e; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4);
}
float uni(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }

// d[0..7]: distância a cada parte com cor própria.
float corpo(vec3 p, out float d[8]) {
  float t = lo / e;
  d[0] = elip(p, hc + (hU * 0.040 - hF * 0.014) * e, hL, hU, hF, vec3(0.076, 0.086, 0.094));
  float rosto = elip(p, hc + (hU * 0.022 + hF * 0.004) * e, hL, hU, hF, vec3(0.070, 0.105, 0.090));
  rosto = uni(rosto, elip(p, hc + (hF * 0.030 - hU * 0.066) * e, hL, hU, hF, vec3(0.050, 0.046, 0.058)), 0.05 * e);
  rosto = uni(rosto, cap(p, hc + (hF * 0.088 + hU * 0.018) * e, hc + (hF * 0.104 - hU * 0.012) * e, 0.009, 0.014), 0.018 * e);
  rosto = min(rosto, min(elip(p, hc + hL * 0.076 * e, hL, hU, hF, vec3(0.010, 0.030, 0.018)), elip(p, hc - hL * 0.076 * e, hL, hU, hF, vec3(0.010, 0.030, 0.018))));
  d[1] = uni(rosto, cap(p, om + U * 0.005 * e, hc - hU * 0.05 * e, 0.058, 0.050), 0.04 * e);
  float tr = elip(p, mix(om, ba, 0.30) + F * 0.006 * e, L, U, F, vec3(t * 0.50, 0.205, 0.118));
  tr = uni(tr, cap(p, mix(j[2], j[3], 0.10) - U * 0.012 * e, mix(j[3], j[2], 0.10) - U * 0.012 * e, 0.060, 0.060), 0.09 * e);
  tr = uni(tr, elip(p, mix(om, ba, 0.66), L, U, F, vec3(t * 0.43, 0.22, 0.110)), 0.10 * e);
  d[2] = uni(tr, elip(p, ba + U * 0.03 * e, L, U, F, vec3(t * 0.43, 0.14, 0.112)), 0.12 * e);
  d[3] = min(cap(p, j[2], mix(j[2], j[4], 0.80), 0.060, 0.052), cap(p, j[3], mix(j[3], j[5], 0.80), 0.060, 0.052));
  float be = uni(min(cap(p, mix(j[2], j[4], 0.75), j[4], 0.042, 0.039), cap(p, j[4], j[6], 0.040, 0.029)), cap(p, j[6], j[8], 0.028, 0.034), 0.03 * e);
  float bd = uni(min(cap(p, mix(j[3], j[5], 0.75), j[5], 0.042, 0.039), cap(p, j[5], j[7], 0.040, 0.029)), cap(p, j[7], j[9], 0.028, 0.034), 0.03 * e);
  dOculto = min(oculto[0] > 0.5 ? be : 9.0, oculto[1] > 0.5 ? bd : 9.0);
  d[4] = min(soVistos && oculto[0] > 0.5 ? 9.0 : be, soVistos && oculto[1] > 0.5 ? 9.0 : bd);
  d[5] = min(cap(p, mix(j[10], j[11], 0.06), j[12], 0.084, 0.060), cap(p, mix(j[11], j[10], 0.06), j[13], 0.084, 0.060));
  d[6] = min(cap(p, j[12], j[14], 0.060, 0.042), cap(p, j[13], j[15], 0.060, 0.042));
  d[7] = min(cap(p, j[14] - vec3(0.0, 0.025, 0.0), j[16], 0.043, 0.036), cap(p, j[15] - vec3(0.0, 0.025, 0.0), j[17], 0.043, 0.036));
  float r = uni(d[2], d[3], 0.05 * e); r = uni(r, d[4], 0.02 * e); r = uni(r, d[5], 0.09 * e); r = uni(r, d[6], 0.03 * e); r = uni(r, d[7], 0.02 * e);
  r = uni(r, d[1], 0.03 * e); return uni(r, d[0], 0.012 * e);
}
float so(vec3 p) { float d[8]; return corpo(p, d); }

vec2 noQuadro(int i, vec3 p, out vec2 s) {
  vec3 d = p - pos[i]; float z = dot(d, frente[i]); s = vec2(dot(d, direita[i]), dot(d, cima[i])) / max(z, 0.05); float r2 = dot(s, s);
  if (z < 0.08 || (dist[i] < 0.0 && r2 > -1.0 / (3.0 * dist[i]))) return vec2(-1.0);
  return 0.5 + foco[i] * s * (1.0 + dist[i] * r2) / vec2(1280.0, 720.0);
}
vec4 ver(sampler2D q, sampler2D g, sampler2D l, int i, vec3 p, vec3 n, float cabeca) {
  if (temGente[i] < 0.5) return vec4(0.0);
  vec2 s; vec2 uv = noQuadro(i, p, s);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  vec3 o = normalize(pos[i] - p); float vira = dot(n, o); if (vira < 0.05) return vec4(0.0);
  float a = 0.035 * e; float aberto = 1.0; // o braço na frente do peito não pinta o peito
  for (int k = 0; k < 7; k++) { float h = so(p + n * 0.006 + o * a); aberto = min(aberto, (h + 0.004) / a); a += max(h, 0.025); if (a > 0.6) break; }
  if (aberto < 0.005) return vec4(0.0);
  vec2 b = min(uv, 1.0 - uv); float borda = smoothstep(0.0, 0.03, min(b.x, b.y));
  // O corpo é um pouco mais largo que a silhueta aqui e ali: a beirada pega a cor da própria pessoa logo ao lado.
  float m = texture2D(g, uv).r; vec3 dentroDele = n - o * vira; float passo = mix(0.018, 0.008, cabeca);
  for (int k = 1; k <= 4; k++) { if (m > 0.9) break; vec2 s2; vec2 u2 = noQuadro(i, p - dentroDele * passo * float(k) * e, s2); if (u2.x < 0.0) break; uv = u2; m = texture2D(g, uv).r; }
  return vec4(texture2D(q, uv).rgb * texture2D(l, 0.5 + 0.5 * s / ${MEIO_CAMPO.toFixed(5)}).rgb * 3.0, smoothstep(0.005, 0.05, aberto) * smoothstep(0.6, 0.92, m) * smoothstep(mix(0.05, 0.12, cabeca), mix(0.36, 0.5, cabeca), vira) * borda);
}
void main() {
  eixos();
  vec3 r = normalize(vPos - cameraPosition); float t = dentro > 0.5 ? 0.05 : length(vPos - cameraPosition); float d = 1.0; float fim = t + 4.0; float menor = 1e3; float tm = t;
  for (int i = 0; i < 72; i++) {
    d = so(cameraPosition + r * t);
    if (d / t < menor) { menor = d / t; tm = t; }
    if (d < 0.0008 * t) { menor = 0.0; tm = t; break; }
    if (t > fim) break;
    t += d * 0.92;
  }
  float borda = 1.0 - smoothstep(0.0, 1.4 * pixel, menor); // contorno suave, sem serrilhado
  if (borda < 0.02) discard;
  vec3 p = cameraPosition + r * tm; vec2 h = vec2(1.0, -1.0) * 0.004;
  vec3 n = normalize(h.xyy * so(p + h.xyy) + h.yyx * so(p + h.yyx) + h.yxy * so(p + h.yxy) + h.xxx * so(p + h.xxx));
  float ds[8]; corpo(p, ds);
  vec3 c = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 8; i++) { float k = exp(-max(ds[i], 0.0) * 130.0 / e); if (i == 1 && ds[0] < ds[1] + 0.004) k *= 0.15; c += cores[i] * k; w += k; }
  c /= max(w, 1e-4);
  float alheio = smoothstep(0.0, 0.012 * e, dOculto - min(min(min(ds[0], ds[1]), ds[2]), ds[3])); float cabeca = 1.0 - smoothstep(0.0, 0.03 * e, min(ds[0], ds[1]) - ds[2]);
  float claro = 0.78 + 0.18 * n.y + 0.14 * dot(n, normalize(vec3(-0.5, 0.3, -0.6)));
  c *= claro * 1.2;
  soVistos = true;
  vec4 a = ver(quadro[0], gente[0], cor[0], 0, p, n, cabeca); vec4 b = ver(quadro[1], gente[1], cor[1], 1, p, n, cabeca);
  float s = (a.a + b.a) * alheio;
  if (s > 0.0) c = mix(c, (a.rgb * a.a + b.rgb * b.a) / (a.a + b.a), clamp(s, 0.0, 1.0));
  gl_FragColor = vec4(c, borda * presenca);
  vec4 f = projecao * viewMatrix * vec4(p, 1.0);
  gl_FragDepth = clamp(0.5 + 0.5 * f.z / f.w, 0.0, 1.0);
}`;

const SOMBRA = `
varying vec2 vUv; uniform float presenca;
void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, 0.42 * presenca * smoothstep(1.0, 0.1, d)); }`;

/** Uma pessoa na cena. Os uniformes `comuns` (câmeras, imagens e luz) são os mesmos do molde. */
export class Pessoa3d {
  readonly grupo = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;
  private readonly sombra: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly corpo: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;

  constructor(comuns: Record<string, THREE.IUniform>) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERTICE,
      fragmentShader: FRAGMENTO,
      transparent: true,
      uniforms: {
        ...comuns,
        projecao: { value: new THREE.Matrix4() },
        pixel: { value: 0.001 },
        presenca: { value: 0 },
        e: { value: 1 },
        dentro: { value: 0 },
        j: { value: Array.from({ length: TOTAL_JUNTAS }, () => new THREE.Vector3()) },
        oculto: { value: [0, 0] },
        cores: { value: PARTES.map((k) => new THREE.Vector3(...COR_PADRAO[k])) },
      },
    });
    this.corpo = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.mat);
    this.corpo.renderOrder = 2;
    this.sombra = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({ vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: SOMBRA, transparent: true, depthWrite: false, uniforms: { presenca: this.mat.uniforms['presenca'] } }),
    );
    this.sombra.rotation.x = -Math.PI / 2;
    this.sombra.renderOrder = 1;
    this.grupo.add(this.sombra, this.corpo);
    this.grupo.traverse((o) => (o.frustumCulled = false));
  }

  atualizar(p: PessoaAcompanhada, cores: Record<Parte, Cor3>, luz: Cor3, camera: THREE.PerspectiveCamera, alturaPx: number): void {
    const u = this.mat.uniforms;
    const { juntas, escala, visto } = p.esqueleto;
    juntas.forEach((j, i) => (u['j'].value as THREE.Vector3[])[i].set(...j));
    u['oculto'].value = [0, 1].map((s) => (visto[JUNTA.cotovelo + s] < 0.5 && visto[JUNTA.punho + s] < 0.5 ? 1 : 0));
    PARTES.forEach((k, i) => (u['cores'].value as THREE.Vector3[])[i].set(cores[k][0] * luz[0], cores[k][1] * luz[1], cores[k][2] * luz[2]));
    u['e'].value = escala;
    u['presenca'].value = p.presenca;
    (u['projecao'].value as THREE.Matrix4).copy(camera.projectionMatrix);
    u['pixel'].value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / alturaPx;
    const caixa = new THREE.Box3().setFromPoints(u['j'].value as THREE.Vector3[]).expandByScalar(0.2 * escala);
    caixa.getCenter(this.corpo.position);
    caixa.getSize(this.corpo.scale);
    // De dentro da caixa a face da frente não aparece: desenha a de trás e o raio sai do olho.
    const dentro = caixa.clone().expandByScalar(0.1).containsPoint(camera.position);
    u['dentro'].value = dentro ? 1 : 0;
    this.mat.side = dentro ? THREE.BackSide : THREE.FrontSide;
    const [qe, qd, pe, pd] = [JUNTA.quadril, JUNTA.quadril + 1, JUNTA.tornozelo, JUNTA.tornozelo + 1].map((i) => juntas[i]);
    this.sombra.position.set((qe[0] + qd[0] + pe[0] + pd[0]) / 4, 0.006, (qe[2] + qd[2] + pe[2] + pd[2]) / 4);
    this.sombra.scale.setScalar(1.0 + 0.6 * Math.hypot(pe[0] - qe[0], pe[2] - qe[2]));
  }

  dispose(): void {
    this.corpo.geometry.dispose();
    this.mat.dispose();
    this.sombra.geometry.dispose();
    this.sombra.material.dispose();
  }
}
