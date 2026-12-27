import { CameraCalibrada } from '../cena';
import { ParDePontos } from '../encaixe';

/** x para a direita e z para baixo na planta, em metros. */
export type NoChao = [number, number];

export interface Area {
  id: string;
  nome: string;
  andar: number;
  x: number;
  z: number;
  larg: number;
  fundo: number;
}
export interface Andar {
  nome: string;
  planta: { id: string; larg: number; alto: number } | null;
}
export interface CameraNaPlanta {
  andar: number;
  pontos: ParDePontos[];
  camera: CameraCalibrada;
}
/** O condomínio como o implementador desenhou. As câmeras usam o id do cadastro, ou 'facial' e 'webcam'. */
export interface Desenho {
  revisao: number;
  andares: Andar[];
  areas: Area[];
  encaixes: Record<string, CameraNaPlanta>;
}
export type Retangulo = Pick<Area, 'x' | 'z' | 'larg' | 'fundo'>;

export const MENOR_LADO_M = 0.3;
const MAIOR_M = 5000;
/** Largura de partida da planta, até alguém medir uma porta ou uma vaga nela. */
export const LARGURA_SEM_MEDIDA_M = 30;

export const desenhoVazio = (): Desenho => ({ revisao: 0, andares: [{ nome: 'Térreo', planta: null }], areas: [], encaixes: {} });

const cm = (v: number) => Math.round(v * 100) / 100;

export function retangulo(a: NoChao, b: NoChao): Retangulo {
  return { x: cm(Math.min(a[0], b[0])), z: cm(Math.min(a[1], b[1])), larg: cm(Math.abs(a[0] - b[0])), fundo: cm(Math.abs(a[1] - b[1])) };
}

export function idNovo(areas: Area[]): string {
  let n = areas.length + 1;
  while (areas.some((a) => a.id === `a${n}`)) n++;
  return `a${n}`;
}

const dentro = (r: Retangulo, [x, z]: NoChao, folga: number) => x > r.x + folga && x < r.x + r.larg - folga && z > r.z + folga && z < r.z + r.fundo - folga;

/** Tudo o que há no andar, com uma margem. Andar vazio: um chão de 30 × 20 m para começar. */
export function limites(d: Desenho, andar: number): Retangulo {
  const p = d.andares[andar]?.planta;
  const rs: Retangulo[] = d.areas.filter((a) => a.andar === andar);
  if (p) rs.push({ x: 0, z: 0, larg: p.larg, fundo: p.alto });
  if (!rs.length) return { x: 0, z: 0, larg: 30, fundo: 20 };
  const [x, z] = [Math.min(...rs.map((r) => r.x)), Math.min(...rs.map((r) => r.z))];
  return { x, z, larg: Math.max(...rs.map((r) => r.x + r.larg)) - x, fundo: Math.max(...rs.map((r) => r.z + r.fundo)) - z };
}

/**
 * O chão que a câmera mostra: as áreas em que os pontos dela caem. Um canto na parede pertence às duas áreas vizinhas, por
 * isso só conta a que tem um ponto bem dentro ou o meio dos pontos. Fora de qualquer área, o chão em volta dos pontos.
 */
export function chaoDaCamera(d: Desenho, c: CameraNaPlanta): Retangulo[] {
  const ps = c.pontos.map((p) => p.noChao);
  const meio: NoChao = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
  const achadas = d.areas.filter((a) => a.andar === c.andar && (dentro(a, meio, 0) || ps.some((p) => dentro(a, p, 0.25))));
  if (achadas.length) return achadas;
  const [xs, zs] = [ps.map((p) => p[0]), ps.map((p) => p[1])];
  return [{ x: Math.min(...xs) - 1, z: Math.min(...zs) - 1, larg: Math.max(...xs) - Math.min(...xs) + 2, fundo: Math.max(...zs) - Math.min(...zs) + 2 }];
}

export function areaEm(d: Desenho, andar: number, p: NoChao): Area | null {
  return d.areas.filter((a) => a.andar === andar && dentro(a, p, 0)).sort((a, b) => a.larg * a.fundo - b.larg * b.fundo)[0] ?? null;
}

/** Diz quanto mede, de verdade, a distância entre dois pontos: o andar inteiro acompanha, com as câmeras já montadas. */
export function medir(d: Desenho, andar: number, a: NoChao, b: NoChao, metros: number): Desenho | null {
  const k = metros / Math.hypot(a[0] - b[0], a[1] - b[1]);
  const l = limites(d, andar);
  if (!Number.isFinite(k) || !(k > 0) || Math.max(l.larg, l.fundo, Math.abs(l.x), Math.abs(l.z)) * k > MAIOR_M / 2) return null;
  const v = (n: number) => n * k;
  return {
    ...d,
    andares: d.andares.map((x, i) => (i === andar && x.planta ? { ...x, planta: { ...x.planta, larg: v(x.planta.larg), alto: v(x.planta.alto) } } : x)),
    areas: d.areas.map((r) => (r.andar === andar ? { ...r, x: v(r.x), z: v(r.z), larg: Math.max(MENOR_LADO_M, v(r.larg)), fundo: Math.max(MENOR_LADO_M, v(r.fundo)) } : r)),
    encaixes: Object.fromEntries(
      Object.entries(d.encaixes).map(([id, e]) => [
        id,
        e.andar !== andar
          ? e
          : {
              ...e,
              pontos: e.pontos.map((p) => ({ ...p, noChao: [v(p.noChao[0]), v(p.noChao[1])] as NoChao })),
              camera: { ...e.camera, posicao: [v(e.camera.posicao[0]), v(e.camera.posicao[1]), v(e.camera.posicao[2])] as [number, number, number] },
            },
      ]),
    ),
  };
}

/** Perto de um canto ou de uma parede já desenhada, o toque vai para ela. */
export function grudar(p: NoChao, areas: Retangulo[], folga: number): NoChao {
  const cantos = areas.flatMap((a) => [a.x, a.x + a.larg].flatMap((x) => [a.z, a.z + a.fundo].map((z): NoChao => [x, z])));
  const canto = cantos.map((c) => ({ c, d: Math.hypot(c[0] - p[0], c[1] - p[1]) })).sort((a, b) => a.d - b.d)[0];
  if (canto && canto.d < folga * 1.4) return canto.c;
  const linha = (v: number, ls: number[]) => ls.map((l) => ({ l, d: Math.abs(l - v) })).sort((a, b) => a.d - b.d).find((x) => x.d < folga)?.l ?? v;
  return [linha(p[0], areas.flatMap((a) => [a.x, a.x + a.larg])), linha(p[1], areas.flatMap((a) => [a.z, a.z + a.fundo]))];
}

/** Tira o andar com o que há nele; os de cima descem um. */
export function semAndar(d: Desenho, andar: number): Desenho {
  const desce = (n: number) => (n > andar ? n - 1 : n);
  return {
    ...d,
    andares: d.andares.filter((_, i) => i !== andar),
    areas: d.areas.filter((a) => a.andar !== andar).map((a) => ({ ...a, andar: desce(a.andar) })),
    encaixes: Object.fromEntries(Object.entries(d.encaixes).filter(([, e]) => e.andar !== andar).map(([k, e]) => [k, { ...e, andar: desce(e.andar) }])),
  };
}
