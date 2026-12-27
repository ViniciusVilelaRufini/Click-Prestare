import { Cena, IdCamera, posicaoDoRosto } from './cena';
import { Identidade, Identidades, textoDaIdentidade } from './identidades';
import { Caixa } from './quem-ve';
import { Rastro } from './rastros';
import { deFrente } from './recorte-rosto';

/** Uma linha da lista: uma pessoa, vista por uma ou mais câmeras. */
export interface PessoaNoLocal {
  /** O menor número de rastro dela: não muda enquanto ela for seguida. */
  id: number;
  rastros: Rastro[];
  identidade: Identidade | null;
  titulo: string;
  desde: number;
}

/** Duas câmeras veem a mesma pessoa se ela está a menos disto no chão. */
const MESMO_LUGAR_M = 0.7;
const FORCA = { certo: 3, provavel: 2, nao_identificado: 1 } as const;
const forca = (i: Identidade | null) => (i ? FORCA[i.nivel] : 0);

export function agoraNoLocal(rastros: Rastro[], identidades: Identidades, cena: Cena | null): PessoaNoLocal[] {
  const lugar = (r: Rastro) => (cena && r.rosto ? posicaoDoRosto(r.rosto, cena.cameras[r.camera]) : null);
  const mesma = (a: Rastro, b: Rastro) => {
    if (a.camera === b.camera) return false;
    const [ia, ib] = [identidades.de(a.id), identidades.de(b.id)];
    if (ia?.nivel === 'certo' && ib?.nivel === 'certo') return ia.pessoa?.chave === ib.pessoa?.chave;
    const [pa, pb] = [lugar(a), lugar(b)];
    return !!pa && !!pb && Math.hypot(pa[0] - pb[0], pa[2] - pb[2]) < MESMO_LUGAR_M;
  };
  const grupos: Rastro[][] = [];
  for (const r of [...rastros].sort((a, b) => a.id - b.id)) {
    const g = grupos.find((x) => x.every((o) => mesma(o, r)));
    if (g) g.push(r);
    else grupos.push([r]);
  }
  return grupos.map((g) => {
    const identidade = g.map((r) => identidades.de(r.id)).reduce((m, i) => (forca(i) > forca(m) ? i : m), null);
    return { id: g[0].id, rastros: g, identidade, titulo: textoDaIdentidade(identidade), desde: Math.min(...g.map((r) => r.desde)) };
  });
}

/** Outra câmera só assume depois de ver melhor por este tempo: a imagem não fica pulando. */
export const TROCA_MS = 1_500;
const VANTAGEM = 1.15;

/** Escolhe a câmera que mostra melhor o rosto da pessoa em destaque. */
export class MelhorCamera {
  private atual: number | null = null;
  private candidata: { id: number; desde: number } | null = null;

  escolher(rastros: Rastro[], larguras: Record<IdCamera, number>, agora: number): Rastro | null {
    const nota = (r: Rastro) => (r.rosto ? r.rosto.larg * larguras[r.camera] * (0.2 + 0.8 * deFrente(r.rosto)) : 0);
    const agoraNela = rastros.find((r) => r.id === this.atual) ?? null;
    const melhor = [...rastros].sort((a, b) => nota(b) - nota(a))[0] ?? null;
    if (!agoraNela || !melhor) {
      this.atual = melhor?.id ?? null;
      this.candidata = null;
      return melhor;
    }
    if (melhor === agoraNela || nota(melhor) <= nota(agoraNela) * VANTAGEM) {
      this.candidata = null;
      return agoraNela;
    }
    if (this.candidata?.id !== melhor.id) this.candidata = { id: melhor.id, desde: agora };
    if (agora - this.candidata.desde < TROCA_MS) return agoraNela;
    this.atual = melhor.id;
    this.candidata = null;
    return melhor;
  }
}

/** De quem é a pessoa que esta câmera vê dentro de `caixa`: a linha da lista cuja cabeça está ali. */
export function pessoaNaCaixa(lista: PessoaNoLocal[], camera: string, caixa: Caixa): PessoaNoLocal | null {
  const meio = (caixa.esq + caixa.dir) / 2;
  const longe = (p: PessoaNoLocal) =>
    Math.min(...p.rastros.filter((r) => r.camera === camera && r.cabeca.x > caixa.esq - 0.02 && r.cabeca.x < caixa.dir + 0.02 && r.cabeca.y > caixa.topo - 0.05 && r.cabeca.y < caixa.base).map((r) => Math.abs(r.cabeca.x - meio)), Infinity);
  const p = [...lista].sort((a, b) => longe(a) - longe(b))[0];
  return p && longe(p) < Infinity ? p : null;
}
