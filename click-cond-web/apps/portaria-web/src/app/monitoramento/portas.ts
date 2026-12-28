import type { Malha } from './cena';

/** Peça do local que abre girando: porta ou portão. */
export interface Porta {
  nome: string;
  /** Triângulos dela no molde fechado (posição de cada um em `Malha.idx`, contando de 3 em 3). */
  partes: number[];
  /** Eixo vertical em que gira (x, z). */
  dobradica: [number, number];
  /** Giro com ela toda aberta, em radianos. O sinal diz para que lado abre. 0 na que corre. */
  abre: number;
  /** Janela ou porta de correr: quanto a folha anda, em metros (x, z), com ela toda aberta. */
  corre?: [number, number];
}

export interface PecaDaPorta {
  porta: Porta;
  pos: number[];
  nor: number[];
  uv: number[];
  dono: number[];
}

const ESPESSURA_M = 0.035;

/** Tira as portas do molde, para girarem sozinhas, e faz as costas de cada folha (fechada, ninguém as fotografou). */
export function separarPortas(m: Malha): { idx: number[]; cadeiraDe: number | null; pecas: PecaDaPorta[] } {
  const portas = m.portas ?? [];
  const delas = new Set(portas.flatMap((p) => p.partes));
  const idx = m.idx.filter((_, i) => !delas.has(Math.floor(i / 3)));
  const antes = m.cadeira ? [...delas].filter((t) => t * 3 < m.cadeira!.de).length : 0;
  const pecas = portas.map((porta) => {
    const p: PecaDaPorta = { porta, pos: [], nor: [], uv: [], dono: [] };
    for (const t of porta.partes) for (let k = 0; k < 3; k++) copiar(m, m.idx[t * 3 + k], p);
    if (!porta.corre) costas(p); // a de correr nunca mostra as costas para dentro
    return p;
  });
  return { idx, cadeiraDe: m.cadeira ? m.cadeira.de - antes * 3 : null, pecas };
}

function copiar(m: Malha, v: number, p: PecaDaPorta): void {
  p.pos.push(...m.pos.slice(v * 3, v * 3 + 3));
  p.nor.push(...m.nor.slice(v * 3, v * 3 + 3));
  p.uv.push(...m.uv.slice(v * 2, v * 2 + 2));
  // A que gira se solta da parede; a que corre continua dentro dela e some junto quando se olha por trás.
  p.dono.push(...(p.porta.corre ? m.dono.slice(v * 4, v * 4 + 4) : [0, 0, 0, 0]));
}

/** A face maior, virada para trás. A cor sai de um canto liso da folha: maçaneta e cabide não aparecem ao contrário. */
function costas(p: PecaDaPorta): void {
  const n = p.pos.length / 9;
  const area = (t: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => p.pos.slice((t * 3 + k) * 3, (t * 3 + k) * 3 + 3));
    const [u, v] = [b, c].map((x) => x.map((w, i) => w - a[i]));
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  };
  const areas = Array.from({ length: n }, (_, t) => area(t));
  const maior = areas.indexOf(Math.max(...areas));
  const nf = p.nor.slice(maior * 9, maior * 9 + 3);
  const frente = areas.map((_, t) => t).filter((t) => p.nor.slice(t * 9, t * 9 + 3).reduce((s, v, i) => s + v * nf[i], 0) > 0.98);
  const cantos = frente.flatMap((t) => [0, 1, 2].map((k) => p.uv.slice((t * 3 + k) * 2, (t * 3 + k) * 2 + 2)));
  const min = [0, 1].map((e) => Math.min(...cantos.map((c) => c[e])));
  const tam = [0, 1].map((e) => Math.max(...cantos.map((c) => c[e])) - min[e]);
  for (const t of frente) for (const k of [0, 2, 1]) {
    const v = t * 3 + k;
    p.pos.push(...p.pos.slice(v * 3, v * 3 + 3).map((x, i) => x - nf[i] * ESPESSURA_M));
    p.nor.push(...nf.map((x) => -x));
    p.uv.push(...p.uv.slice(v * 2, v * 2 + 2).map((x, e) => min[e] + tam[e] * 0.1 + (x - min[e]) * 0.15));
    p.dono.push(...p.dono.slice(v * 4, v * 4 + 4));
  }
}

/** Quanto cada porta pode estar aberta, para comparar com a câmera. */
export const ABERTURAS = [0, 0.25, 0.5, 0.65, 0.8, 1];
/** Quanto a nota precisa subir para a porta mudar no 3D. Abaixo disso, fica como estava. */
export const GANHO_DA_PORTA = 0.03;

/** Decide a abertura de uma porta só depois de duas leituras seguidas dizendo o mesmo. */
export class AberturaDaPorta {
  aberta = 0;
  private vista: number | null = null;

  /** `notas`: quanto a imagem combina com o molde em cada abertura. Devolve a nova abertura, ou null se nada mudou. */
  ler(notas: { aberta: number; nota: number }[]): number | null {
    const agora = notas.find((n) => n.aberta === this.aberta)?.nota ?? -1;
    const melhor = notas.reduce((a, b) => (b.nota > a.nota ? b : a), { aberta: this.aberta, nota: agora });
    if (melhor.aberta === this.aberta || melhor.nota - agora < GANHO_DA_PORTA) {
      this.vista = null;
      return null;
    }
    const igual = this.vista !== null && Math.abs(this.vista - melhor.aberta) <= 0.25;
    this.vista = melhor.aberta;
    if (!igual) return null;
    this.vista = null;
    return (this.aberta = melhor.aberta);
  }
}
