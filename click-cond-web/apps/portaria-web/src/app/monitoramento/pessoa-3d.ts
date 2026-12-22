import * as THREE from 'three';
import { JUNTA, PessoaAcompanhada, TOTAL_JUNTAS } from './esqueleto';
import { Cor3, vermelhidao } from './luz';
import { MEDIDAS_PADRAO, Medidas } from './medidas';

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

/** Imagem das câmeras e silhueta. A cor é corrigida pelo todo: a luz da parede atrás não é a da pessoa. */
const CAMERAS = `uniform sampler2D quadro[2]; uniform sampler2D gente[2]; uniform float temGente[2]; uniform vec3 corGeral[2];
uniform vec3 pos[2]; uniform vec3 frente[2]; uniform vec3 direita[2]; uniform vec3 cima[2]; uniform float foco[2]; uniform float dist[2];
`;
const FORMAS = `uniform float medidas[5]; // cabeça, braço, antebraço, peito, cintura
float cap(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 d = b - a; float h = clamp(dot(p - a, d) / max(dot(d, d), 1e-5), 0.0, 1.0); return length(p - a - d * h) - mix(ra, rb, h) * e;
}
float uni(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
`;
const CABECA = `float elip(vec3 p, vec3 c, vec3 x, vec3 y, vec3 z, vec3 r) {
  p -= c; vec3 q = vec3(dot(p, x), dot(p, y), dot(p, z)); r *= e; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4);
}
void cabeca(vec3 p, out float cabelo, out float pele) {
  vec3 p0 = p; p = hc + (p - hc) / medidas[0];
  cabelo = elip(p, hc + (hU * 0.041 - hF * 0.013) * e, hL, hU, hF, vec3(0.076, 0.087, 0.095));
  float rosto = elip(p, hc + (hU * 0.022 + hF * 0.004) * e, hL, hU, hF, vec3(0.070, 0.105, 0.090));
  rosto = uni(rosto, elip(p, hc + (hF * 0.030 - hU * 0.066) * e, hL, hU, hF, vec3(0.050, 0.046, 0.058)), 0.05 * e);
  rosto = uni(rosto, cap(p, hc + (hF * 0.088 + hU * 0.018) * e, hc + (hF * 0.104 - hU * 0.012) * e, 0.009, 0.014), 0.018 * e);
  rosto = min(rosto, min(elip(p, hc + hL * 0.076 * e, hL, hU, hF, vec3(0.010, 0.030, 0.018)), elip(p, hc - hL * 0.076 * e, hL, hU, hF, vec3(0.010, 0.030, 0.018))));
  cabelo *= medidas[0]; rosto *= medidas[0]; p = p0;
  pele = uni(rosto, cap(p, om + U * 0.005 * e, hc - hU * 0.05 * e, 0.058 * medidas[0], 0.050 * medidas[0]), 0.04 * e);
}
// Direção a partir do centro da cabeça <-> lugar na memória do rosto.
vec2 naMemoria(vec3 v) { v = normalize(v); return vec2(0.5 + atan(v.x, v.z) / 6.2831853, 0.5 + asin(clamp(v.y, -1.0, 1.0)) / 3.1415927); }
`;
/** Corrige só o que está avermelhado como o rosto: roupa e pele em luz boa ficam como a câmera vê. */
const TOM = `
uniform float vermelho;
vec3 tom(vec3 c) { return c * mix(vec3(1.0), realce, smoothstep(0.30, max(0.45, vermelho), (c.r - c.b) / max(c.r, 0.02))); }`;
const NO_QUADRO = `vec2 noQuadro(int i, vec3 p, out vec2 s) {
  vec3 d = p - pos[i]; float z = dot(d, frente[i]); s = vec2(dot(d, direita[i]), dot(d, cima[i])) / max(z, 0.05); float r2 = dot(s, s);
  if (z < 0.08 || (dist[i] < 0.0 && r2 > -1.0 / (3.0 * dist[i]))) return vec2(-1.0);
  return 0.5 + foco[i] * s * (1.0 + dist[i] * r2) / vec2(1280.0, 720.0);
}
// Só a imagem que cai no ponto, sem conferir se algo tampa: basta para a mão e para o lado espelhado do rosto.
vec4 simples(sampler2D q, sampler2D g, int i, vec3 p, vec3 n, float a0, float a1) {
  if (temGente[i] < 0.5) return vec4(0.0);
  vec2 s; vec2 uv = noQuadro(i, p, s);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  vec2 b = min(uv, 1.0 - uv);
  float peso = smoothstep(a0, a1, dot(n, normalize(pos[i] - p))) * smoothstep(0.6, 0.92, texture2D(g, uv).r) * smoothstep(0.0, 0.03, min(b.x, b.y));
  return vec4(texture2D(q, uv).rgb * corGeral[i], peso);
}
`;

/**
 * Corpo em volume (campo de distância): partes arredondadas que se fundem nas juntas, na pose lida pela câmera. A cor é
 * a imagem real projetada no corpo por qualquer câmera que o veja; no resto, a cor média daquela parte.
 */
const FRAGMENTO = `
precision highp float;
#define N ${TOTAL_JUNTAS}
varying vec3 vPos;
uniform mat4 projecao; uniform float pixel; uniform float presenca; uniform float e; uniform float dentro; uniform float cos_;
uniform sampler2D memoria; uniform vec3 j[N]; uniform float oculto[2]; uniform vec3 cores[8]; uniform vec3 luz; uniform vec3 realce;${TOM}
${CAMERAS}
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
${FORMAS}
${CABECA}
// d[0..7]: distância a cada parte com cor própria.
float corpo(vec3 p, out float d[8]) {
  float t = lo / e; float mb = medidas[1]; float ma = medidas[2];
  cabeca(p, d[0], d[1]);
  float tr = elip(p, mix(om, ba, 0.30) + F * 0.006 * e, L, U, F, vec3(t * 0.50 * medidas[3], 0.205, 0.118 * medidas[3]));
  tr = uni(tr, cap(p, mix(j[2], j[3], 0.10) - U * 0.012 * e, mix(j[3], j[2], 0.10) - U * 0.012 * e, 0.060, 0.060), 0.09 * e);
  tr = uni(tr, elip(p, mix(om, ba, 0.66), L, U, F, vec3(t * 0.43 * medidas[4], 0.22, 0.110 * medidas[4])), 0.10 * e);
  d[2] = uni(tr, elip(p, ba + U * 0.03 * e, L, U, F, vec3(t * 0.43 * medidas[4], 0.14, 0.112 * medidas[4])), 0.12 * e);
  d[3] = min(cap(p, j[2], mix(j[2], j[4], 0.80), 0.060 * mb, 0.052 * mb), cap(p, j[3], mix(j[3], j[5], 0.80), 0.060 * mb, 0.052 * mb));
  float be = uni(min(cap(p, mix(j[2], j[4], 0.75), j[4], 0.042 * mb, 0.039 * mb), cap(p, j[4], j[6], 0.040 * ma, 0.026 * ma)), cap(p, j[6], j[6] + normalize(j[6] - j[4] + 1e-4) * 0.012 * e, 0.026 * medidas[2], 0.024 * medidas[2]), 0.02 * e);
  float bd = uni(min(cap(p, mix(j[3], j[5], 0.75), j[5], 0.042 * mb, 0.039 * mb), cap(p, j[5], j[7], 0.040 * ma, 0.026 * ma)), cap(p, j[7], j[7] + normalize(j[7] - j[5] + 1e-4) * 0.012 * e, 0.026 * medidas[2], 0.024 * medidas[2]), 0.02 * e);
  dOculto = min(oculto[0] > 0.5 ? be : 9.0, oculto[1] > 0.5 ? bd : 9.0);
  d[4] = min(soVistos && oculto[0] > 0.5 ? 9.0 : be, soVistos && oculto[1] > 0.5 ? 9.0 : bd);
  d[5] = min(cap(p, mix(j[10], j[11], 0.06), j[12], 0.084, 0.060), cap(p, mix(j[11], j[10], 0.06), j[13], 0.084, 0.060));
  d[6] = min(cap(p, j[12], j[14], 0.060, 0.042), cap(p, j[13], j[15], 0.060, 0.042));
  d[7] = min(cap(p, j[14] - vec3(0.0, 0.025, 0.0), j[16], 0.043, 0.036), cap(p, j[15] - vec3(0.0, 0.025, 0.0), j[17], 0.043, 0.036));
  float r = uni(d[2], d[3], 0.05 * e); r = uni(r, d[4], 0.02 * e); r = uni(r, d[5], 0.09 * e); r = uni(r, d[6], 0.03 * e); r = uni(r, d[7], 0.02 * e);
  r = uni(r, d[1], 0.03 * e); return uni(r, d[0], 0.012 * e);
}
float so(vec3 p) { float d[8]; return corpo(p, d); }
${NO_QUADRO}

vec4 ver(sampler2D q, sampler2D g, int i, vec3 p, vec3 n, float cabeca) {
  if (temGente[i] < 0.5) return vec4(0.0);
  vec2 s; vec2 uv = noQuadro(i, p, s);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  vec3 o = normalize(pos[i] - p); float vira = dot(n, o); if (vira < 0.05) return vec4(0.0);
  float a = 0.035 * e; float aberto = 1.0; // o braço na frente do peito não pinta o peito
  for (int k = 0; k < 7; k++) { float h = so(p + n * 0.006 + o * a); aberto = min(aberto, (h + 0.004) / a); a += max(h, 0.025); if (a > 0.6) break; }
  if (aberto < 0.005) return vec4(0.0);
  vec2 b = min(uv, 1.0 - uv); float borda = smoothstep(0.0, 0.03, min(b.x, b.y));
  // O corpo é um pouco mais largo que a silhueta aqui e ali: a beirada pega a cor da própria pessoa logo ao lado.
  float m = texture2D(g, uv).r; vec3 dentroDele = n - o * vira;
  for (int k = 1; k <= 4; k++) { if (m > 0.97 || cabeca > 0.5) break; vec2 s2; vec2 u2 = noQuadro(i, p - dentroDele * 0.018 * float(k) * e, s2); if (u2.x < 0.0) break; uv = u2; m = texture2D(g, uv).r; }
  return vec4(texture2D(q, uv).rgb * corGeral[i], smoothstep(0.005, 0.05, aberto) * smoothstep(0.78, 0.98, m) * smoothstep(mix(0.05, 0.22, cabeca), mix(0.36, 0.62, cabeca), vira) * borda);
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
  float acimaDoCos = smoothstep(-0.015, 0.015, dot(p - ba, U) - cos_); // da cintura para baixo é calça, não camiseta
  for (int i = 0; i < 8; i++) { float k = exp(-max(ds[i], 0.0) * 130.0 / e); if (i == 1 && ds[0] < ds[1] + 0.004) k *= 0.15; c += (i == 2 ? mix(cores[5], cores[2], acimaDoCos) : cores[i]) * k; w += k; }
  c /= max(w, 1e-4);
  float naCabeca = 1.0 - smoothstep(0.0, 0.02 * e, min(ds[0], ds[1]) - min(ds[2], ds[3]));
  vec3 v = p - hc; v = vec3(dot(v, hL), dot(v, hU), dot(v, hF)) / (e * medidas[0]);
  // Linha do cabelo: alta na testa, desce pela têmpora e fecha na nuca; orelha é pele.
  float linha = mix(-0.040, 0.078, smoothstep(-0.030, 0.052, v.z)); linha = mix(linha, -0.052, smoothstep(-0.03, -0.08, v.z));
  vec3 daCabeca = mix(cores[1], cores[0], smoothstep(-0.007, 0.007, v.y - linha) * (1.0 - smoothstep(0.0735, 0.0765, abs(v.x))));
  // Rosto que nenhuma câmera viu de frente: traços neutros e suaves, para não ficar liso.
  float inedito = 1.0 - smoothstep(0.05, 0.3, texture2D(memoria, vec2(0.5)).a);
  if (v.z > 0.03 && inedito > 0.0) {
    vec2 o = vec2(abs(v.x) - 0.031, v.y - 0.010); float arco = v.y - 0.032 + 9.0 * (abs(v.x) - 0.030) * (abs(v.x) - 0.030);
    float sobr = smoothstep(0.0055, 0.0015, abs(arco)) * smoothstep(0.024, 0.016, abs(abs(v.x) - 0.031));
    float olho = smoothstep(1.0, 0.55, length(o / vec2(0.0150, 0.0060))); float orbita = smoothstep(1.0, 0.0, length(o / vec2(0.026, 0.022)));
    float boca = smoothstep(1.0, 0.5, length(vec2(v.x, v.y + 0.056) / vec2(0.024, 0.0065)));
    orbita *= inedito; sobr *= inedito; olho *= inedito; boca *= inedito;
    daCabeca *= 1.0 - 0.22 * orbita; daCabeca = mix(daCabeca, cores[0] * 0.8, max(sobr * 0.75, olho * 0.7)); daCabeca = mix(daCabeca, cores[1] * vec3(0.82, 0.58, 0.58), boca * 0.7);
  }
  c = mix(c, daCabeca, naCabeca * smoothstep(-0.10, -0.07, v.y));
  float alheio = smoothstep(0.0, 0.012 * e, dOculto - min(min(min(ds[0], ds[1]), ds[2]), ds[3])); float cabeca = 1.0 - smoothstep(0.0, 0.03 * e, min(ds[0], ds[1]) - ds[2]);
  float claro = 0.78 + 0.18 * n.y + 0.14 * dot(n, normalize(vec3(-0.5, 0.3, -0.6)));
  c *= claro * 1.2;
  soVistos = true;
  vec4 a = ver(quadro[0], gente[0], 0, p, n, cabeca); vec4 b = ver(quadro[1], gente[1], 1, p, n, cabeca);
  // A orelha do modelo não coincide com a de verdade: fica na cor da pele, senão pega o fundo.
  float orelha = smoothstep(0.069, 0.073, abs(v.x)) * naCabeca * smoothstep(-0.07, -0.05, v.y);
  float s = (a.a + b.a) * alheio * (1.0 - orelha);
  // O lado do rosto que as câmeras não veem agora vem da memória; se nunca foi visto, do outro lado, espelhado.
  if (cabeca > 0.0) {
    vec4 m = texture2D(memoria, naMemoria(v)); vec4 me = texture2D(memoria, naMemoria(vec3(-v.x, v.yz)));
    float k = smoothstep(0.15, 0.6, m.a); float ke = smoothstep(0.15, 0.6, me.a) * (1.0 - k); ke *= mix(smoothstep(0.052, 0.066, abs(v.x)), 1.0, inedito); // o olho do outro lado, espelhado, viraria um borrão
    if (k + ke > 0.0) c = mix(c, tom((m.rgb * k + me.rgb * ke) / (k + ke)), clamp(k + ke, 0.0, 1.0) * cabeca * (1.0 - orelha));
  }
  if (s > 0.0) c = mix(c, tom((a.rgb * a.a + b.rgb * b.a) / (a.a + b.a)), clamp(s, 0.0, 1.0));
  gl_FragColor = vec4(c, borda * presenca);
  vec4 f = projecao * viewMatrix * vec4(p, 1.0);
  gl_FragDepth = clamp(0.5 + 0.5 * f.z / f.w, 0.0, 1.0);
}`;

/** A mão fica num objeto só dela: dentro do corpo, os dedos deixariam o programa da placa de vídeo pesado demais. */
const FRAGMENTO_MAO = `
precision highp float;
varying vec3 vPos;
uniform mat4 projecao; uniform float pixel; uniform float presenca; uniform float e; uniform float dir; uniform float vista;
uniform vec3 punho; uniform vec3 base; uniform vec3 polegar; uniform vec3 pele; uniform vec3 realce;${TOM}
${CAMERAS}${FORMAS}
// Mão com palma, quatro dedos e polegar. p5 = punho, m = base dos dedos, t = polegar; dir = 1 na mão direita.
float mao(vec3 p, vec3 p5, vec3 m, vec3 t, float dir) {
  vec3 D = normalize(m - p5 + vec3(1e-4)); vec3 T = t - p5; T -= D * dot(T, D); T = length(T) > 0.004 ? normalize(T) : normalize(cross(D, vec3(0.0, 1.0, 0.0)));
  vec3 P = cross(T, D) * dir; // para onde a palma está virada
  vec3 b = p5 + D * 0.088 * e;
  vec3 q = p - (p5 + D * 0.052 * e); vec3 l = vec3(dot(q, T), dot(q, D), dot(q, P)); vec3 cx = abs(l) - vec3(0.027, 0.036, 0.004) * e;
  float r = length(max(cx, 0.0)) + min(max(cx.x, max(cx.y, cx.z)), 0.0) - 0.0105 * e;
  r = uni(r, cap(p, p5, p5 + D * 0.03 * e, 0.026 * medidas[2], 0.024 * medidas[2]), 0.03 * e);
  for (int i = 0; i < 4; i++) {
    float k = float(i); float c = i == 0 ? 0.94 : i == 1 ? 1.04 : i == 2 ? 0.98 : 0.78;
    vec3 o = b + T * (0.0285 - 0.019 * k) * e - D * (i == 3 ? 0.010 : i == 0 ? 0.002 : 0.0) * e; vec3 abre = D + T * (0.10 - 0.07 * k);
    vec3 n1 = o + (abre * 0.038 + P * 0.011) * c * e; vec3 n2 = n1 + (abre * 0.021 + P * 0.015) * c * e; vec3 n3 = n2 + (abre * 0.013 + P * 0.017) * c * e;
    float g = i == 3 ? 0.86 : 1.0;
    r = uni(r, min(cap(p, o, n1, 0.0092 * g, 0.0084 * g), min(cap(p, n1, n2, 0.0084 * g, 0.0076 * g), cap(p, n2, n3, 0.0076 * g, 0.0066 * g))), 0.006 * e);
  }
  vec3 t0 = p5 + (D * 0.024 + T * 0.022) * e; vec3 t1 = t0 + (D * 0.030 + T * 0.022 + P * 0.008) * e; vec3 t2 = t1 + (D * 0.030 + T * 0.006 + P * 0.008) * e;
  return uni(r, min(cap(p, t0, t1, 0.0135, 0.0105), cap(p, t1, t2, 0.0105, 0.0082)), 0.012 * e);
}
float so(vec3 p) { return mao(p, punho, base, polegar, dir); }
${NO_QUADRO}
void main() {
  vec3 r = normalize(vPos - cameraPosition); float t = max(0.05, length(vPos - cameraPosition) - 0.32 * e); float fim = t + 0.7 * e; float menor = 1e3; float tm = t;
  for (int i = 0; i < 56; i++) {
    float d = so(cameraPosition + r * t);
    if (d / t < menor) { menor = d / t; tm = t; }
    if (d < 0.0006 * t) { menor = 0.0; tm = t; break; }
    if (t > fim) break;
    t += d * 0.9;
  }
  float borda = 1.0 - smoothstep(0.0, 1.4 * pixel, menor);
  if (borda < 0.02) discard;
  vec3 p = cameraPosition + r * tm; vec2 h = vec2(1.0, -1.0) * 0.0012;
  vec3 n = normalize(h.xyy * so(p + h.xyy) + h.yyx * so(p + h.yyx) + h.yxy * so(p + h.yxy) + h.xxx * so(p + h.xxx));
  float vinco = clamp(so(p + n * 0.008 * e) / (0.008 * e), 0.0, 1.0); // sombra entre os dedos
  vec3 c = pele * (0.78 + 0.18 * n.y + 0.14 * dot(n, normalize(vec3(-0.5, 0.3, -0.6)))) * 1.2 * mix(0.5, 1.0, vinco);
  vec4 a = simples(quadro[0], gente[0], 0, p, n, 0.05, 0.36); vec4 b = simples(quadro[1], gente[1], 1, p, n, 0.05, 0.36);
  float s = (a.a + b.a) * vista;
  if (s > 0.0) c = mix(c, tom((a.rgb * a.a + b.rgb * b.a) / (a.a + b.a)), clamp(s, 0.0, 1.0));
  gl_FragColor = vec4(c, borda * presenca);
  vec4 f = projecao * viewMatrix * vec4(p, 1.0);
  gl_FragDepth = clamp(0.5 + 0.5 * f.z / f.w, 0.0, 1.0);
}`;

/** Retrato da cabeça desenrolado: cada ponto guarda a melhor cor que alguma câmera já viu ali. */
const FRAGMENTO_MEMORIA = `
precision highp float;
varying vec2 vUv;
uniform sampler2D antes; uniform float e; uniform vec3 j[${TOTAL_JUNTAS}];
${CAMERAS}
vec3 om, U, hL, hU, hF, hc;
${FORMAS}${CABECA}${NO_QUADRO}
void main() {
  om = 0.5 * (j[2] + j[3]); hc = j[0]; hF = normalize(j[1] - j[0]); U = normalize(om - 0.5 * (j[10] + j[11]));
  hL = normalize(cross(hF, normalize(mix(U, hc - om, 0.5)))); hU = cross(hL, hF);
  float az = (vUv.x - 0.5) * 6.2831853; float el = (vUv.y - 0.5) * 3.1415927;
  vec3 v = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el)); vec3 d = hL * v.x + hU * v.y + hF * v.z;
  float t = 0.16 * e; float a; float b;
  for (int i = 0; i < 12; i++) { cabeca(hc + d * t, a, b); t -= min(a, b) * 0.9; }
  vec3 p = hc + d * t; vec3 q = v / vec3(0.070, 0.105, 0.090); vec3 n0 = normalize(q / vec3(0.070, 0.105, 0.090)); vec3 n = hL * n0.x + hU * n0.y + hF * n0.z;
  vec4 x = simples(quadro[0], gente[0], 0, p, n, 0.35, 0.8); vec4 y = simples(quadro[1], gente[1], 1, p, n, 0.35, 0.8);
  vec4 novo = x.a > y.a ? x : y; vec4 velho = texture2D(antes, vUv);
  float k = novo.a <= 0.02 ? 0.0 : clamp(0.35 * novo.a / max(velho.a, 0.05), 0.0, 1.0);
  if (novo.a < velho.a * 0.7) k *= 0.15;
  gl_FragColor = vec4(mix(velho.rgb, novo.rgb, k), max(velho.a, novo.a * step(0.02, novo.a)));
}`;
const LADO_MEMORIA = 256;
const TELA_CHEIA = new THREE.Camera();

const SOMBRA = `
varying vec2 vUv; uniform float presenca;
void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, 0.42 * presenca * smoothstep(1.0, 0.1, d)); }`;

/** Uma pessoa na cena. Os uniformes `comuns` (câmeras, imagens e luz) são os mesmos do molde. */
export class Pessoa3d {
  readonly grupo = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;
  private readonly sombra: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly corpo: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;

  private readonly maos: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>[];

  private memorias = [0, 1].map(() => new THREE.WebGLRenderTarget(LADO_MEMORIA, LADO_MEMORIA, { depthBuffer: false, wrapS: THREE.RepeatWrapping }));
  private readonly retrato: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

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
        memoria: { value: this.memorias[0].texture },
        realce: { value: new THREE.Vector3(1, 1, 1) },
        vermelho: { value: 1 },
        cos_: { value: 0 },
        medidas: { value: Object.values(MEDIDAS_PADRAO) },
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
    this.retrato = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: FRAGMENTO_MEMORIA,
        depthTest: false,
        uniforms: { ...comuns, antes: { value: null }, e: this.mat.uniforms['e'], medidas: this.mat.uniforms['medidas'], j: this.mat.uniforms['j'] },
      }),
    );
    this.retrato.frustumCulled = false;
    this.maos = [-1, 1].map((dir) => {
      const v = () => ({ value: new THREE.Vector3() });
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERTICE,
        fragmentShader: FRAGMENTO_MAO,
        transparent: true,
        side: THREE.BackSide,
        uniforms: { ...comuns, projecao: this.mat.uniforms['projecao'], pixel: this.mat.uniforms['pixel'], presenca: this.mat.uniforms['presenca'], realce: this.mat.uniforms['realce'], vermelho: this.mat.uniforms['vermelho'], medidas: this.mat.uniforms['medidas'], e: this.mat.uniforms['e'], dir: { value: dir }, vista: { value: 0 }, punho: v(), base: v(), polegar: v(), pele: v() },
      });
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
      m.renderOrder = 3;
      return m;
    });
    this.grupo.add(this.sombra, this.corpo, ...this.maos);
    this.grupo.traverse((o) => (o.frustumCulled = false));
  }

  atualizar(p: PessoaAcompanhada, cores: Record<Parte, Cor3>, realce: Cor3, medidas: Medidas, luz: Cor3, camera: THREE.PerspectiveCamera, alturaPx: number): void {
    const u = this.mat.uniforms;
    const { juntas, escala, visto } = p.esqueleto;
    juntas.forEach((j, i) => (u['j'].value as THREE.Vector3[])[i].set(...j));
    u['oculto'].value = [0, 1].map((s) => (visto[JUNTA.cotovelo + s] < 0.5 && visto[JUNTA.punho + s] < 0.5 ? 1 : 0));
    u['realce'].value.set(...realce);
    u['vermelho'].value = vermelhidao(cores.pele);
    (u['medidas'].value as number[]).splice(0, 5, medidas.cabeca, medidas.braco, medidas.antebraco, medidas.peito, medidas.cintura);
    // A roupa já vem corrigida; pele (e cabelo, se chegou avermelhado) recebe aqui a mesma correção da imagem.
    PARTES.forEach((k, i) => {
      const quanto = k === 'pele' ? 1 : k === 'cabelo' ? Math.min(1, Math.max(0, vermelhidao(cores.cabelo) / 0.5)) : 0;
      const f = realce.map((v) => 1 + (v - 1) * quanto);
      (u['cores'].value as THREE.Vector3[])[i].set(cores[k][0] * luz[0] * f[0], cores[k][1] * luz[1] * f[1], cores[k][2] * luz[2] * f[2]);
    });
    u['e'].value = escala;
    u['cos_'].value = p.esqueleto.cos;
    u['presenca'].value = p.presenca;
    (u['projecao'].value as THREE.Matrix4).copy(camera.projectionMatrix);
    u['pixel'].value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / alturaPx;
    this.maos.forEach((m, s) => {
      const um = m.material.uniforms;
      const [punho, base, polegar] = [JUNTA.punho, JUNTA.mao, JUNTA.polegar].map((k) => juntas[k + s]);
      um['punho'].value.set(...punho);
      um['base'].value.set(...base);
      um['polegar'].value.set(...polegar);
      um['pele'].value.copy((u['cores'].value as THREE.Vector3[])[PARTES.indexOf('antebraco')]);
      um['vista'].value = visto[JUNTA.punho + s] > 0.5 ? 1 : 0;
      m.position.set(...punho).lerp(um['base'].value, 1);
      m.scale.setScalar(0.34 * escala);
    });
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

  /** Junta ao retrato da cabeça o que as câmeras acabaram de ver dela. */
  lembrar(render: THREE.WebGLRenderer): void {
    const [antes, agora] = this.memorias;
    this.retrato.material.uniforms['antes'].value = antes.texture;
    render.setRenderTarget(agora);
    render.render(this.retrato, TELA_CHEIA);
    render.setRenderTarget(null);
    this.memorias = [agora, antes];
    this.mat.uniforms['memoria'].value = agora.texture;
  }

  dispose(): void {
    this.memorias.forEach((m) => m.dispose());
    this.retrato.geometry.dispose();
    this.retrato.material.dispose();
    this.corpo.geometry.dispose();
    this.mat.dispose();
    this.maos.forEach((m) => {
      m.geometry.dispose();
      m.material.dispose();
    });
    this.sombra.geometry.dispose();
    this.sombra.material.dispose();
  }
}
