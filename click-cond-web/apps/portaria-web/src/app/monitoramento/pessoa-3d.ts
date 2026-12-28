import * as THREE from 'three';
import { JUNTA, PessoaAcompanhada, TOTAL_JUNTAS } from './esqueleto';
import { Cor3 } from './luz';
import { escalaDoManequim, posar } from './manequim';
import { MAO_RELAXADA } from './maos';
import { Passada } from './passada';
import { PORTE_MEDIO } from './porte';
import { FOLHA_DO_ROSTO, RostoVivo } from './rosto-vivo';
import { ROUPA_NEUTRA } from './roupa';
import { Vida } from './vida';

const VERTICE = `
varying vec3 vPos;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const FORMAS = `
precision highp float;
varying vec3 vPos;
uniform mat4 projecao; uniform float pixel; uniform float presenca; uniform float e; uniform vec3 luz; uniform float destaque; uniform vec3 corDaPele;
uniform vec3 caixaMin; uniform vec3 caixaMax; uniform int passos; uniform int lados;
float daFace = 0.0; // 1 = imagem do rosto, que já vem com a luz do local
float uni(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float corta(float a, float b, float k) { return -uni(-a, -b, k); }
float cap(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 d = b - a; float h = clamp(dot(p - a, d) / max(dot(d, d), 1e-5), 0.0, 1.0); return length(p - a - d * h) - mix(ra, rb, h) * e;
}
float elip(vec3 p, vec3 c, vec3 x, vec3 y, vec3 z, vec3 r) {
  p -= c; vec3 q = vec3(dot(p, x), dot(p, y), dot(p, z)); r *= e; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4);
}
float ovo(vec3 q, vec3 c, vec3 r) { q -= c; float a = length(q / r); return a * (a - 1.0) / max(length(q / (r * r)), 1e-4); }
// O quanto o raio passa perto do osso.
float passa(vec3 o, vec3 r, vec3 a, vec3 b) {
  vec3 d = b - a; vec3 w = o - a; float dr = dot(d, r); float wr = dot(r, w); float s = clamp((dot(d, w) - dr * wr) / max(dot(d, d) - dr * dr, 1e-6), 0.0, 1.0);
  return length(w + r * max(dr * s - wr, 0.0) - d * s);
}
`;

/**
 * Luz de estúdio: tecido fosco, pele com um leve brilho. `so` é a distância até a superfície.
 *
 * Um laço só faz tudo (achar a superfície, a direção dela, os cantos escuros e a sombra): a placa copia o corpo inteiro
 * em cada lugar que chama `so`, e com sete chamadas ela levava mais de dez segundos para montar o programa. Pelo mesmo
 * motivo os limites dos laços vêm de fora (`passos`, `lados`): com número fixo ela copiaria cada volta.
 */
const ACABAMENTO = `
void main() {
  eixos();
  vec3 o = cameraPosition; vec3 r = normalize(vPos - o); float fim = length(vPos - o);
  vec3 ia = (caixaMin - o) / r; vec3 ib = (caixaMax - o) / r; vec3 lo = min(ia, ib); float t = max(0.05, max(lo.x, max(lo.y, lo.z)));
  if (!alcanca(o, r, (0.03 + 2.0 * pixel * fim))) discard;
  vec3 l = normalize(vec3(-0.55, 0.75, -0.40)); vec3 l2 = normalize(vec3(0.70, 0.25, 0.55));
  float menor = 1e3; float tm = t; float borda = 0.0; float cantos = 0.0; float peso = 1.0; float so1 = 1.0; int fase = 0; vec3 p = o; vec3 n = vec3(0.0);
  for (int i = 0; i < passos; i++) {
    int c = fase - 1; vec3 canto = vec3(c == 0 || c == 3 ? 1.0 : -1.0, c == 2 || c == 3 ? 1.0 : -1.0, c == 1 || c == 3 ? 1.0 : -1.0);
    float h = 0.016 * float(fase - 5) * e;
    vec3 x = fase == 0 ? o + r * t : fase < 5 ? p + canto * 0.0016 : fase == 5 ? p : fase < 10 ? p + n * h : p + n * 0.003 + l * t;
    float d = so(x);
    if (fase == 0) {
      if (d / t < menor) { menor = d / t; tm = t; }
      t += d * 0.9;
      if (d < 0.0005 * t || t > fim || i > 76) {
        borda = 1.0 - smoothstep(0.0, 1.4 * pixel, d < 0.0005 * t ? 0.0 : menor); // contorno suave, sem serrilhado
        if (borda < 0.02) discard;
        p = o + r * tm; fase = 1;
      }
    } else if (fase < 5) { n += canto * d; if (fase == 4) n = normalize(n); fase++; }
    else if (fase == 5) { guardar(); inteiro(); fase++; }
    else if (fase < 10) { cantos += (h - d) * peso; peso *= 0.72; fase++; t = 0.018 * e; if (fase == 10 && dot(n, l) < -0.25) break; }
    else { so1 = min(so1, 9.0 * d / t); t += clamp(d, 0.014, 0.07); if (so1 < 0.02 || t > 0.5) break; }
  }
  float pele = 0.0; vec3 base = cor(p, n, max(0.0005, pixel * tm), pele);
  so1 = smoothstep(0.0, 1.0, clamp(so1, 0.0, 1.0)); float ao = clamp(1.0 - 7.0 * cantos / e, 0.0, 1.0);
  float d1 = clamp((dot(n, l) + 0.25) / 1.25, 0.0, 1.0) * mix(0.35, 1.0, so1); float d2 = clamp(dot(n, l2), 0.0, 1.0);
  vec3 clara = 0.62 * d1 * vec3(1.0, 0.97, 0.92) + 0.14 * d2 * vec3(0.86, 0.93, 1.0) + mix(0.12, 0.30, 0.5 + 0.5 * n.y) * ao;
  vec3 c = base * mix(clara, vec3(0.74), 0.72 * daFace); pele *= 1.0 - 0.8 * daFace;
  float f = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 4.0);
  c += pow(max(dot(n, normalize(l - r)), 0.0), 30.0) * mix(0.015, 0.07, pele) * so1 + f * mix(0.05 + 0.25 * base, vec3(0.09), pele) * ao;
  c *= luz;
  // Sob o cursor: contorno no âmbar da Prestare, para se ver que dá para clicar.
  float beira = pow(1.0 - clamp(-dot(n, r), 0.0, 1.0), 1.8);
  c = mix(c, vec3(1.0, 0.56, 0.05), destaque * clamp(0.10 + 0.95 * beira, 0.0, 0.92));
  gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), borda * presenca);
  vec4 z = projecao * viewMatrix * vec4(p, 1.0);
  gl_FragDepth = clamp(0.5 + 0.5 * z.z / z.w, 0.0, 1.0);
}`;

/**
 * Pessoa vestida (campo de distância): pele, cabelo, camiseta, calça e tênis, nas cores que a câmera viu. Os volumes se
 * fundem nas juntas, então dobrar o braço ou sentar não abre vão. O rosto é o da pessoa, ao vivo, quando uma câmera o vê.
 */
const FRAGMENTO = `${FORMAS}
uniform vec3 j[${TOTAL_JUNTAS}]; uniform vec3 camisa; uniform vec3 calca; uniform float manga; uniform float perna; uniform vec3 corDoCabelo;
uniform vec2 porte; uniform float peito; uniform sampler2D rostoVivo; uniform float temRosto;
vec3 L, U, F, H, hL, hU, hF, om, ba;
// Partes por onde este raio passa: braços (xy), pernas (zw), tronco e cabeça. As outras nem entram na conta.
vec4 membros = vec4(1.0); bool tronco = true; bool rosto = true;
vec4 partes, pronto; float fio, fioPronto;
void eixos() {
  om = 0.5 * (j[2] + j[3]); ba = 0.5 * (j[10] + j[11]);
  U = normalize(om - ba); L = j[3] - j[2]; L = normalize(L - U * dot(L, U)); F = cross(U, L);
  H = j[11] - j[10]; H = normalize(H - U * dot(H, U));
  hF = normalize(j[1] - j[0]); hL = normalize(cross(hF, j[20] - j[0])); hU = cross(hL, hF);
}
void inteiro() { membros = vec4(1.0); tronco = true; rosto = true; }
void guardar() { pronto = partes; fioPronto = fio; }
bool alcanca(vec3 o, vec3 r, float folga) {
  vec4 d;
  d.x = min(passa(o, r, j[2], j[4]), passa(o, r, j[4], j[6])) - 0.066 * e; d.y = min(passa(o, r, j[3], j[5]), passa(o, r, j[5], j[7])) - 0.066 * e;
  d.z = min(min(passa(o, r, j[10], j[12]), passa(o, r, j[12], j[14])), passa(o, r, j[14], j[16]) - 0.02 * e) - 0.095 * e;
  d.w = min(min(passa(o, r, j[11], j[13]), passa(o, r, j[13], j[15])), passa(o, r, j[15], j[17]) - 0.02 * e) - 0.095 * e;
  membros = step(d, vec4(folga));
  tronco = passa(o, r, om, ba - U * 0.05 * e) < 0.205 * e + folga; rosto = passa(o, r, om, j[0] + hU * 0.05 * e) < 0.135 * e + folga;
  return tronco || rosto || dot(membros, vec4(1.0)) > 0.5;
}
// Membro que engorda (o músculo) em "onde" (0 a 1) e pode acabar reto a "corte" do caminho, como a barra de uma manga.
float membro(vec3 p, vec3 a, vec3 b, float ra, float rb, float cheio, float onde, float corte) {
  vec3 d = b - a; float t = length(d); d /= t; float x = dot(p - a, d); float h = clamp(x / t, 0.0, 1.0); float m = (h - onde) / 0.27;
  float r = length(p - a - d * h * t) - (mix(ra, rb, h) + cheio * exp(-m * m)) * e;
  return corte < 1.0 ? corta(r, x - t * corte, 0.008 * e) : r;
}
// Cabelo curto: a touca da cabeça, um pouco maior, que acaba na testa, em volta da orelha e na nuca.
// Altura da borda do cabelo, da testa para trás.
float linhaDoCabelo(vec3 q) { return 0.097 - 0.46 * sqrt(q.x * q.x + 0.0009) - smoothstep(0.052, 0.020, q.z) * 0.052 - smoothstep(-0.012, -0.045, q.z) * 0.058; }
float cabelo(vec3 q) {
  float r = uni(ovo(q, vec3(0.0, 0.043, -0.009), vec3(0.0790, 0.0900, 0.1000)), ovo(q, vec3(0.0, 0.006, -0.040), vec3(0.0720, 0.066, 0.062)), 0.030);
  return corta(r, linhaDoCabelo(q) - q.y, 0.007) * e;
}
float cabeca(vec3 q) {
  vec3 s = vec3(sqrt(q.x * q.x + 0.00012), q.yz); // espelha sem deixar vinco no meio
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
float gola(vec3 p) { p = (p - om) / e; return length(vec3(dot(p, L), dot(p, U) - 0.066, (dot(p, F) - 0.004) * 1.05)) - 0.071; }
float so(vec3 p) {
  float t = 9.0; float tenis = 9.0; float pele = 9.0; float mg = 9.0; float pano = 9.0; fio = 9.0;
  // Tronco, do ombro à barra da camiseta: trapézio que desce do pescoço, peito, cintura e quadril.
  if (tronco) {
    float cx = 0.5 * (porte.x + porte.y);
    t = elip(p, om - U * 0.150 * e + F * 0.006 * e, L, U, F, vec3(0.156 * porte.x, 0.200, 0.108 + 0.0035 * peito));
    vec3 q = p - om; float x = dot(q, L); q += L * (abs(x) - x); // espelha: os dois ombros de uma vez
    t = uni(t, cap(q, U * 0.050 * e - F * 0.016 * e, 0.5 * L * length(j[3] - j[2]) * 0.86 - U * 0.006 * e - F * 0.004 * e, 0.048, 0.049), 0.075 * e);
    t = uni(t, elip(p, mix(om, ba, 0.62), L, U, F, vec3(0.146 * cx, 0.180, 0.100)), 0.100 * e);
    t = uni(t, elip(p, ba - U * 0.010 * e, H, U, F, vec3(0.163 * porte.y, 0.155, 0.124)), 0.090 * e);
    pano = elip(p, ba - U * 0.004 * e, H, U, F, vec3(0.142 * porte.y, 0.100, 0.098)); // quadril da calça
    pano = uni(pano, elip(p, ba - U * 0.050 * e - F * 0.036 * e, H, U, F, vec3(0.128 * porte.y, 0.078, 0.078)), 0.050 * e);
  }
  for (int s = 0; s < lados; s++) {
    if ((s == 0 ? membros.x : membros.y) > 0.5) {
      vec3 o = j[2 + s]; vec3 k = j[4 + s]; vec3 m = j[6 + s];
      pele = min(pele, uni(membro(p, o, k, 0.0440, 0.0350, 0.0045, 0.5, 1.0), membro(p, k, m, 0.0350, 0.0205, 0.0085, 0.25, 1.0), 0.020 * e));
      float g = membro(p, o - U * 0.010 * e, k, 0.0550, 0.0500, 0.0030, 0.35, manga > 0.5 ? 1.0 : 0.62);
      if (manga > 0.5) g = uni(g, membro(p, k, m, 0.0480, 0.0345, 0.0040, 0.2, 0.95), 0.024 * e);
      mg = min(mg, g);
    }
    if ((s == 0 ? membros.z : membros.w) > 0.5) {
      vec3 a = j[10 + s]; vec3 c = j[12 + s]; vec3 z0 = j[14 + s];
      t = uni(t, cap(p, a, mix(a, c, 0.12), 0.089, 0.088), 0.035 * e); // a camiseta cai por cima da calça
      float tecido;
      if (perna > 0.5) tecido = uni(membro(p, a, c, 0.0830, 0.0590, 0.0060, 0.3, 1.0), membro(p, c, z0, 0.0580, 0.0490, 0.0060, 0.3, 0.97), 0.030 * e);
      else {
        tecido = membro(p, a, c, 0.0830, 0.0720, 0.0060, 0.3, 0.93); // bermuda, até acima do joelho
        pele = min(pele, uni(membro(p, mix(a, c, 0.6), c, 0.0600, 0.0490, 0.0, 0.3, 1.0), membro(p, c, z0, 0.0470, 0.0320, 0.0150, 0.3, 1.0), 0.024 * e));
      }
      // As coxas se encostam sem virar uma só: junta forte com o quadril, fraca entre si.
      pano = uni(pano, tecido, 0.034 * e);
      // Tênis: calcanhar, peito do pé e ponta mais larga, com a sola reta. A junta da ponta fica mais baixa que o tornozelo.
      vec3 cn = normalize(z0 - c); vec3 z = normalize(j[16 + s] - z0); vec3 lz = normalize(cross(cn, z) + vec3(1e-4)); vec3 up = cross(z, lz); if (dot(up, cn) > 0.0) up = -up;
      z = z * 0.955 + up * 0.296; up = normalize(up - z * dot(up, z));
      vec3 so0 = z0 - up * 0.036 * e;
      float pe = uni(elip(p, so0 - z * 0.022 * e, lz, up, z, vec3(0.036, 0.048, 0.046)), elip(p, so0 + z * 0.100 * e - up * 0.010 * e, lz, up, z, vec3(0.046, 0.034, 0.088)), 0.045 * e);
      pe = uni(pe, elip(p, so0 + z * 0.032 * e + up * 0.012 * e, lz, up, z, vec3(0.036, 0.040, 0.060)), 0.035 * e);
      tenis = min(tenis, corta(pe, -dot(p - so0, up) - 0.034 * e, 0.006 * e));
    }
  }
  t = uni(t, mg, 0.045 * e);
  if (tronco) {
    t = corta(t, -dot(p - ba, U) - 0.045 * e, 0.012 * e); // barra
    t = corta(t, -gola(p) * e, 0.008 * e);
  }
  if (rosto) {
    vec3 q = p - j[0]; float longe = length(q) - 0.21 * e;
    pele = min(pele, cap(p, om + U * 0.004 * e - F * 0.014 * e, j[0] - (hU * 0.046 + hF * 0.014) * e, 0.058, 0.049));
    if (longe > 0.04 * e) pele = min(pele, longe);
    else { q = vec3(dot(q, hL), dot(q, hU), dot(q, hF)) / e; pele = uni(pele, cabeca(q), 0.022 * e); fio = cabelo(q); }
  }
  partes = vec4(pele, t, pano, tenis);
  return min(min(min(pele, t), min(pano, tenis)), fio);
}
// Dobras do tecido: mexem só com a luz, onde o corpo dobra (cintura, axila, joelho).
float prega(vec3 p, bool cima) {
  vec3 q = (p - ba) / e; float a = dot(q, L); float y = dot(q, U); float f = dot(q, F);
  if (cima) return 0.0016 * sin(y * 74.0 + 5.0 * a + 2.2 * sin(a * 21.0 + f * 9.0)) * (exp(-pow((y - 0.07) / 0.09, 2.0)) + 0.35 * exp(-pow((abs(a) - 0.15) / 0.05, 2.0)));
  float k = min(length(p - j[12]), length(p - j[13])) / e; float c = min(length(p - j[14]), length(p - j[15])) / e;
  return 0.0017 * sin(dot(p / e, normalize(j[12] - j[10])) * 66.0 + 2.0 * sin(dot(p / e, L) * 27.0)) * (exp(-k * k / 0.012) + exp(-c * c / 0.008) + 0.6 * exp(-dot(q, q) / 0.02));
}
vec3 cor(vec3 p, inout vec3 n, float suave, out float pele) {
  vec4 d = pronto; float pano = min(d.y, d.z);
  if (pano < min(d.x, d.w)) {
    bool cima = d.y < d.z; vec2 g = vec2(0.002, 0.0); float o = prega(p, cima);
    vec3 v = vec3(prega(p + g.xyy, cima) - o, prega(p + g.yxy, cima) - o, prega(p + g.yyx, cima) - o) / g.x; n = normalize(n - (v - n * dot(v, n)));
  }
  // Costura da gola e da barra, um tom abaixo do tecido.
  float costura = max(smoothstep(0.014, 0.011, gola(p)), smoothstep(-0.030, -0.033, dot(p - ba, U) / e));
  vec3 roupa = mix(calca, camisa * (1.0 - 0.16 * costura), smoothstep(-suave, suave, d.z - d.y));
  // Tênis cinza de sola branca.
  float sola = min(length(p - j[14]), length(p - j[15])); float alto = p.y - (sola == length(p - j[14]) ? j[14].y : j[15].y);
  roupa = mix(roupa, mix(vec3(0.74, 0.74, 0.71), vec3(0.21, 0.215, 0.23), smoothstep(-0.056, -0.053, alto / e)), smoothstep(-suave, suave, pano - d.w));
  pele = smoothstep(-suave, suave, min(pano, d.w) - d.x);
  float f = smoothstep(-suave, suave, min(min(pano, d.w), d.x) - fioPronto);
  vec3 q = p - j[0]; vec3 k = vec3(dot(q, hL), dot(q, hU), dot(q, hF)) / e;
  // Fios de verdade: grossos e finos, e a borda se desfaz neles em vez de acabar como a de uma touca.
  float volta = atan(k.x, k.y + 0.02); float mecha = 0.5 * sin(volta * 46.0 + 3.0 * sin(k.z * 60.0)) + 0.3 * sin(volta * 113.0 + k.z * 90.0) + 0.2 * sin(volta * 271.0 - k.z * 150.0);
  float onda = k.x * 300.0 + k.z * 170.0; float irregular = sin(onda + 2.3 * sin(onda * 0.37)) * (0.5 + 0.5 * sin(onda * 0.23 + 1.0)) + 0.5 * sin(onda * 2.7 + 1.7 * sin(onda * 0.61));
  f *= smoothstep(-0.004, 0.006, k.y - linhaDoCabelo(k) - 0.0015 + 0.0028 * irregular);
  vec3 tez = corDaPele;
  if (temRosto > 0.01 && pele > 0.0) {
    vec2 m = abs(k.xy - vec2(0.0, -0.014)) / vec2(0.069, 0.104);
    vec2 onde = 0.5 + (k.xy - vec2(0.0, ${FOLHA_DO_ROSTO.meio.toFixed(4)})) / vec2(${FOLHA_DO_ROSTO.larg.toFixed(3)}, ${FOLHA_DO_ROSTO.alt.toFixed(3)});
    vec4 foto = textureLod(rostoVivo, onde, 0.0); vec4 media = textureLod(rostoVivo, vec2(0.34, 0.50), 4.0) + textureLod(rostoVivo, vec2(0.66, 0.50), 4.0) + textureLod(rostoVivo, vec2(0.5, 0.74), 4.0);
    // Só a parte da frente, até a linha do cabelo e da orelha; a borda se perde na pele.
    daFace = temRosto * step(0.0, k.z) * (1.0 - smoothstep(0.62, 1.0, pow(pow(m.x, 2.6) + pow(m.y, 2.6), 1.0 / 2.6))) * smoothstep(0.10, 0.45, dot(n, hF)) * smoothstep(0.25, 0.8, foto.a);
    vec3 lida = pow(foto.rgb / max(foto.a, 0.05), vec3(2.2)); vec3 tom = pow(max(media.rgb / max(media.a, 0.05), vec3(0.03)), vec3(2.2));
    // A pele da imagem vira a pele do boneco; do rosto ficam os traços. Reflexo e sombra fortes da câmera são amaciados.
    // A cor vem de uma área maior e mais fraca que o claro-escuro: ruído de cor da câmera vira mancha de machucado na pele.
    const vec3 LUZ = vec3(0.3, 0.59, 0.11); vec4 manso = textureLod(rostoVivo, onde, 3.0); vec3 cor = pow(max(manso.rgb / max(manso.a, 0.05), vec3(0.02)), vec3(2.2)) / tom;
    float forte = max(dot(lida / tom, LUZ), 0.02); vec3 traco = mix(vec3(1.0), clamp(cor / max(dot(cor, LUZ), 0.02), 0.5, 2.0), 0.4);
    traco *= forte < 1.0 ? pow(forte, 0.85) : 1.0 + 0.45 * (1.0 - exp(1.0 - forte));
    tez = mix(corDaPele, min(corDaPele * traco, vec3(1.0)), daFace);
  }
  daFace *= pele * (1.0 - f);
  vec3 c = mix(mix(roupa, tez, pele), corDoCabelo * (1.0 + 0.24 * mecha), f); pele *= 1.0 - f;
  return c;
}
${ACABAMENTO}`;

/** A mão fica num objeto só dela: dentro do corpo, os dedos deixariam o programa da placa de vídeo pesado demais. */
const FRAGMENTO_MAO = `${FORMAS}
uniform float dir; uniform vec3 punho; uniform vec3 base; uniform vec3 polegar; uniform vec2 gesto;
vec3 D, T, P, t0, t1, t2; vec3 curva[2]; vec3 desce[2];
void eixos() {
  D = normalize(base - punho + vec3(1e-4)); T = polegar - punho; T -= D * dot(T, D); T = length(T) > 0.004 ? normalize(T) : normalize(cross(D, vec3(0.0, 1.0, 0.0)));
  P = cross(T, D) * dir; // para onde a palma está virada
  // Quanto cada falange desce para a palma: a do indicador à parte, para apontar.
  for (int i = 0; i < 2; i++) {
    float d = i == 0 ? mix(gesto.x, 0.02, gesto.y) : gesto.x;
    vec3 a = vec3(0.10 + 1.25 * d, 0.16 + 2.75 * d, 0.20 + 3.70 * d); curva[i] = cos(a); desce[i] = sin(a);
  }
  // O polegar abre com a mão e, no punho fechado, deita sobre os dedos.
  float f = smoothstep(0.45, 0.95, gesto.x); float a = smoothstep(0.34, 0.05, gesto.x);
  t0 = punho + (D * 0.028 + T * 0.020) * e; t1 = t0 + (D * 0.028 + T * (0.022 + 0.008 * a) + P * (0.008 + 0.016 * f)) * e;
  t2 = t1 + (D * mix(0.030, 0.016, f) + T * mix(0.006 + 0.012 * a, -0.022, f) + P * (0.008 + 0.010 * f)) * e;
}
void inteiro() {}
void guardar() {}
bool alcanca(vec3 o, vec3 r, float folga) { return passa(o, r, punho, punho + D * 0.150 * e) < 0.075 * e + folga; }
// Palma, quatro dedos e polegar.
float so(vec3 p) {
  vec3 b = punho + D * 0.088 * e;
  vec3 q = p - (punho + D * 0.054 * e); vec3 l = vec3(dot(q, T), dot(q, D), dot(q, P)); l.x /= 0.92 + 1.6 * clamp(l.y / e, -0.03, 0.03); vec3 cx = abs(l) - vec3(0.027, 0.031, 0.003) * e;
  float r = length(max(cx, 0.0)) + min(max(cx.x, max(cx.y, cx.z)), 0.0) - 0.0110 * e;
  r = uni(r, cap(p, punho - D * 0.010 * e, punho + D * 0.040 * e, 0.0190, 0.0205), 0.022 * e);
  for (int i = 0; i < 2 * lados; i++) {
    float k = float(i); float c = i == 0 ? 0.94 : i == 1 ? 1.04 : i == 2 ? 0.98 : 0.78; int g = i == 0 ? 0 : 1;
    vec3 o = b + T * (0.0285 - 0.019 * k) * e - D * (i == 3 ? 0.010 : i == 0 ? 0.002 : 0.0) * e; vec3 abre = D + T * (0.10 - 0.07 * k) * (1.5 - gesto.x);
    vec3 n1 = o + (abre * curva[g].x + P * desce[g].x) * 0.039 * c * e; vec3 n2 = n1 + (abre * curva[g].y + P * desce[g].y) * 0.025 * c * e; vec3 n3 = n2 + (abre * curva[g].z + P * desce[g].z) * 0.019 * c * e;
    float x = i == 3 ? 0.88 : 1.0;
    r = uni(r, min(cap(p, o, n1, 0.0092 * x, 0.0085 * x), min(cap(p, n1, n2, 0.0085 * x, 0.0078 * x), cap(p, n2, n3, 0.0078 * x, 0.0068 * x))), 0.005 * e);
  }
  return uni(r, min(cap(p, t0, t1, 0.0130, 0.0105), cap(p, t1, t2, 0.0105, 0.0084)), 0.012 * e);
}
vec3 cor(vec3 p, inout vec3 n, float suave, out float pele) { pele = 1.0; return corDaPele; }
${ACABAMENTO}`;

const SOMBRA = `
varying vec2 vUv; uniform float presenca;
void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.0, 0.0, 0.0, 0.42 * presenca * smoothstep(1.0, 0.1, d)); }`;

type Volume = THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;

/** Só os pontos da tela cobertos por esta caixa fazem conta. */
function encaixotar(m: Volume, caixa: THREE.Box3): void {
  caixa.getCenter(m.position);
  caixa.getSize(m.scale);
  m.material.uniforms['caixaMin'].value.copy(caixa.min);
  m.material.uniforms['caixaMax'].value.copy(caixa.max);
}

/** Uma pessoa na cena, que repete os movimentos dela. Da câmera vêm as cores dela e o rosto ao vivo, que não sai da placa de vídeo. */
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
    passos: { value: 110 },
    lados: { value: 2 },
  };
  readonly rosto = new RostoVivo();
  private antes = 0;
  private readonly passada = new Passada();
  private readonly vida = new Vida();
  private readonly corpo: Volume;
  private readonly maos: Volume[];
  private readonly sombra: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor() {
    const v = () => ({ value: new THREE.Vector3() });
    const volume = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, ordem: number): Volume => {
      // Desenha a face de trás da caixa: aparece também com a câmera dentro dela, sem precisar de outro programa.
      const caixa = { caixaMin: v(), caixaMax: v() };
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader, transparent: true, side: THREE.BackSide, uniforms: { ...this.comuns, ...caixa, ...uniforms } }));
      m.renderOrder = ordem;
      return m;
    };
    this.corpo = volume(FRAGMENTO, { rostoVivo: { value: this.rosto.folha.texture }, temRosto: { value: 0 }, porte: { value: new THREE.Vector2(1, 1) }, peito: { value: 0 }, camisa: v(), calca: v(), corDoCabelo: v(), manga: { value: 0 }, perna: { value: 1 }, j: { value: Array.from({ length: TOTAL_JUNTAS }, () => new THREE.Vector3()) } }, 2);
    this.maos = [-1, 1].map((dir) => volume(FRAGMENTO_MAO, { dir: { value: dir }, punho: v(), base: v(), polegar: v(), gesto: { value: new THREE.Vector2() } }, 3));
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
    const agora = performance.now();
    const escala = escalaDoManequim(p.esqueleto);
    const juntas = (this.juntas = this.vida.viver(posar(this.passada.mexer(p.esqueleto, agora)), escala, agora));
    const c = this.comuns;
    c.projecao.value.copy(camera.projectionMatrix);
    c.pixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / alturaPx;
    c.presenca.value = p.presenca;
    c.e.value = escala;
    c.luz.value.set(...luz);
    c.destaque.value += ((destacada ? 1 : 0) - c.destaque.value) * 0.3;

    const u = this.corpo.material.uniforms;
    const roupa = p.roupa ?? ROUPA_NEUTRA;
    const { ombros, quadris } = p.esqueleto.porte ?? PORTE_MEDIO;
    this.rosto.andar(Math.min(0.2, (agora - this.antes) / 1000));
    this.antes = agora;
    u['temRosto'].value = this.rosto.forca;
    u['porte'].value.set(ombros, quadris);
    u['peito'].value = this.vida.peito;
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
      const { dobra, aponta } = p.esqueleto.maos?.[s] ?? MAO_RELAXADA;
      um['gesto'].value.set(dobra, aponta);
      encaixotar(m, new THREE.Box3().setFromPoints([vetores[JUNTA.punho + s]]).expandByScalar(0.21 * escala));
    });
    encaixotar(this.corpo, new THREE.Box3().setFromPoints(vetores).expandByScalar(0.17 * escala));
    const [qe, qd, pe, pd] = [JUNTA.quadril, JUNTA.quadril + 1, JUNTA.tornozelo, JUNTA.tornozelo + 1].map((i) => juntas[i]);
    this.sombra.position.set((qe[0] + qd[0] + pe[0] + pd[0]) / 4, 0.006, (qe[2] + qd[2] + pe[2] + pd[2]) / 4);
    this.sombra.scale.setScalar(1.0 + 0.6 * Math.hypot(pe[0] - qe[0], pe[2] - qe[2]));
  }

  /**
   * A placa de vídeo demora para montar o desenho do boneco (segundos, nas mais fracas). Feito aqui, em segundo plano, ao abrir o 3D: senão a
   * tela inteira para quando a primeira pessoa aparece. Quem chama guarda as amostras; sem elas a placa joga tudo fora.
   */
  static async aquecer(render: THREE.WebGLRenderer, camera: THREE.Camera, cena: THREE.Scene, amostras: Pessoa3d[]): Promise<void> {
    amostras.push(new Pessoa3d());
    await Promise.all(amostras.map((p) => render.compileAsync(p.grupo, camera, cena)));
  }

  dispose(): void {
    this.rosto.dispose();
    for (const m of [this.corpo, ...this.maos, this.sombra]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
