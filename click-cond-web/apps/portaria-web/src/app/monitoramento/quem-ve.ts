/** Retângulo no quadro da câmera, de 0 a 1. */
export interface Caixa {
  esq: number;
  topo: number;
  dir: number;
  base: number;
}
export interface PessoaNaCamera {
  camera: string;
  /** null = a câmera foi a última a vê-la, mas não a vê agora. */
  caixa: Caixa | null;
}

const VALE_MS = 1_000;
const DONA_MS = 700;
const MESMA_M = 1.1;
const HA_POUCO_MS = 4_000;

/** Qual câmera está vendo cada pessoa, e em que parte da imagem. */
export class QuemVe {
  private readonly vistas = new Map<number, Map<string, { caixa: Caixa; em: number }>>();
  private readonly donas = new Map<number, { camera: string; detalhe: number; em: number }>();

  viu(id: number, camera: string, caixa: Caixa, em: number, detalhe = 0): void {
    const v = this.vistas.get(id) ?? new Map<string, { caixa: Caixa; em: number }>();
    v.set(camera, { caixa, em });
    this.vistas.set(id, v);
    this.donas.set(id, { camera, detalhe, em });
  }

  /** A outra câmera que também vê a pessoa: conta para mostrar a imagem, não para dizer onde ela está. */
  viuTambem(id: number, camera: string, caixa: Caixa, em: number): void {
    this.vistas.get(id)?.set(camera, { caixa, em });
  }

  /**
   * Duas câmeras medem o mesmo lugar com alguns centímetros de diferença: se as duas mandassem, a pessoa ficaria indo e
   * voltando. Manda a que já a seguia, ou a que lê o corpo. Devolve o que sobra para esta câmera dizer.
   */
  soDela<T extends { lugar: [number, number]; caixa: Caixa; detalhe: number }>(camera: string, achados: T[], pessoas: { id: number; lugar: [number, number] }[], em: number): T[] {
    const deOutra = pessoas.filter((p) => {
      const d = this.donas.get(p.id);
      return d && d.camera !== camera && em - d.em < DONA_MS;
    });
    return achados.filter((a) => {
      const longe = (p: { lugar: [number, number] }) => Math.hypot(p.lugar[0] - a.lugar[0], p.lugar[1] - a.lugar[1]);
      const p = deOutra.filter((x) => a.detalhe <= (this.donas.get(x.id)?.detalhe ?? 0)).sort((x, y) => longe(x) - longe(y))[0];
      if (!p || longe(p) > MESMA_M) return true;
      deOutra.splice(deOutra.indexOf(p), 1);
      this.viuTambem(p.id, camera, a.caixa, em);
      return false;
    });
  }

  /** `atual`: a câmera já aberta continua enquanto vir a pessoa; senão, a que a mostra maior. */
  de(id: number, agora: number, atual?: string): PessoaNaCamera | null {
    const todas = [...(this.vistas.get(id) ?? [])];
    if (!todas.length) return null;
    const vendo = todas.filter(([, v]) => agora - v.em < VALE_MS);
    if (!vendo.length) return { camera: todas.sort((a, b) => b[1].em - a[1].em)[0][0], caixa: null };
    const area = (c: Caixa) => (c.dir - c.esq) * (c.base - c.topo);
    const [camera, v] = vendo.find(([c]) => c === atual) ?? vendo.sort((a, b) => area(b[1].caixa) - area(a[1].caixa))[0];
    return { camera, caixa: v.caixa };
  }

  /** Quem, há pouco, só esta câmera via. */
  soPor(camera: string, agora: number): number[] {
    const recentes = (v: Map<string, { em: number }>) => [...v].filter(([, x]) => agora - x.em < HA_POUCO_MS).map(([c]) => c);
    return [...this.vistas].filter(([, v]) => recentes(v).join() === camera).map(([id]) => id);
  }

  soVivos(ids: Set<number>): void {
    for (const id of [...this.vistas.keys()]) if (!ids.has(id)) [this.vistas, this.donas].forEach((m) => m.delete(id));
  }
}
