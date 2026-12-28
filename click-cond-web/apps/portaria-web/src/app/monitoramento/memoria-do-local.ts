import type { CameraCalibrada, IdCamera, Malha } from './cena';

/** O que este condomínio ensinou ao 3D. Só números: nenhuma imagem e nada de pessoas. */
export interface MemoriaDoLocal {
  v: 1;
  /** De outro molde, nada disto vale. */
  molde: string;
  /** Onde cada câmera foi achada pela última vez. */
  cameras: Partial<Record<IdCamera, Pick<CameraCalibrada, 'posicao' | 'giro' | 'inclinacao' | 'rolagem'>>>;
  portas: number[];
  mudancas: unknown;
}

const chave = (condominio: number | string) => `prestare.monitoramento.local.${condominio}`;
const numeros = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(Number.isFinite);

/** Muda se o molde mudar. */
export function versaoDaMalha(m: Pick<Malha, 'pos' | 'idx'>): string {
  let h = 0;
  for (const v of m.pos) h = (Math.imul(h, 31) + Math.round(v * 1000)) | 0;
  return `${m.pos.length}.${m.idx.length}.${h}`;
}

export function lerMemoria(condominio: number | string | null, molde: string, portas: number): MemoriaDoLocal | null {
  if (condominio === null) return null;
  try {
    const m = JSON.parse(localStorage.getItem(chave(condominio)) ?? 'null') as MemoriaDoLocal | null;
    if (m?.v !== 1 || m.molde !== molde || !numeros(m.portas, portas)) return null;
    const certa = (c: MemoriaDoLocal['cameras'][IdCamera]) => !!c && numeros(c.posicao, 3) && [c.giro, c.inclinacao, c.rolagem].every(Number.isFinite);
    return { ...m, cameras: Object.fromEntries(Object.entries(m.cameras ?? {}).filter(([, c]) => certa(c))) };
  } catch {
    return null;
  }
}

export function guardarMemoria(condominio: number | string | null, m: MemoriaDoLocal): void {
  if (condominio === null) return;
  try {
    localStorage.setItem(chave(condominio), JSON.stringify(m));
  } catch {
    /* sem espaço ou sem armazenamento: aprende de novo na próxima vez */
  }
}
