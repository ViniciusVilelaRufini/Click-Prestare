import { IdCamera } from './cena';
import { Identidade, Identidades, textoDaIdentidade } from './identidades';
import { Certeza } from './mesma-pessoa';
import { Caixa } from './quem-ve';
import { Rastro } from './rastros';
import { deFrente } from './recorte-rosto';

/** Uma linha da lista: uma pessoa, vista por uma ou mais câmeras. */
export interface PessoaNoLocal {
  /** O menor número de rastro dela: não muda enquanto ela for seguida. */
  id: number;
  /** Só os que são dela com certeza. */
  rastros: Rastro[];
  identidade: Identidade | null;
  titulo: string;
  desde: number;
  /** Quem outra câmera vê e talvez seja ela. Fica à parte: sem prova, o nome e o rosto de um não valem para o outro. */
  talvez: PessoaNoLocal[];
}

const FORCA = { certo: 3, provavel: 2, nao_identificado: 1 } as const;
const forca = (i: Identidade | null) => (i ? FORCA[i.nivel] : 0);

/** Uma linha por pessoa. `junta` diz se dois rastros são da mesma (ver `MesmaPessoa`). */
export function agoraNoLocal(rastros: Rastro[], identidades: Identidades, junta: (a: Rastro, b: Rastro) => Certeza | null): PessoaNoLocal[] {
  const grupos: Rastro[][] = [];
  for (const r of [...rastros].sort((a, b) => a.id - b.id)) {
    const g = grupos.find((x) => x.every((o) => junta(o, r) === 'sim'));
    if (g) g.push(r);
    else grupos.push([r]);
  }
  const pessoas = grupos.map((g): PessoaNoLocal => {
    const identidade = g.map((r) => identidades.de(r.id)).reduce((m, i) => (forca(i) > forca(m) ? i : m), null);
    return { id: g[0].id, rastros: g, identidade, titulo: textoDaIdentidade(identidade), desde: Math.min(...g.map((r) => r.desde)), talvez: [] };
  });
  const parceiro = emDuvida(pessoas, (a, b) => a.rastros.every((x) => b.rastros.every((y) => junta(x, y) === 'talvez')));
  // Das duas, dá nome à linha a que se sabe melhor quem é.
  const daLinha = (p: PessoaNoLocal, o: PessoaNoLocal) => forca(p.identidade) > forca(o.identidade) || (forca(p.identidade) === forca(o.identidade) && p.id < o.id);
  return pessoas.flatMap((p) => {
    const o = parceiro.get(p);
    return !o ? [p] : daLinha(p, o) ? [{ ...p, talvez: [o] }] : [];
  });
}

/** Casa o maior número de pessoas que talvez sejam a mesma: é o que dá o menor total possível. */
function emDuvida(pessoas: PessoaNoLocal[], talvez: (a: PessoaNoLocal, b: PessoaNoLocal) => boolean): Map<PessoaNoLocal, PessoaNoLocal> {
  const par = new Map<PessoaNoLocal, PessoaNoLocal>();
  const casar = (p: PessoaNoLocal, vistos: Set<PessoaNoLocal>): boolean =>
    pessoas.some((o) => {
      if (o === p || vistos.has(o) || !talvez(p, o)) return false;
      vistos.add(o);
      const antes = par.get(o);
      if (antes && !casar(antes, vistos)) return false;
      par.set(p, o).set(o, p);
      return true;
    });
  for (const p of pessoas) if (p.rastros[0].camera === 'facial') casar(p, new Set());
  return par;
}

/** Todos os da lista, também os que talvez sejam a pessoa de outra linha. */
export const cadaUm = (l: PessoaNoLocal[]): PessoaNoLocal[] => l.flatMap((p) => [p, ...p.talvez]);

/** "1 pessoa", "3 pessoas" ou, enquanto falta prova de que duas câmeras veem a mesma, "1 a 2 pessoas". */
export function quantasPessoas(l: PessoaNoLocal[]): string {
  const [minimo, maximo] = [l.length, cadaUm(l).length];
  if (maximo > minimo) return `${minimo} a ${maximo} pessoas`;
  return minimo === 1 ? '1 pessoa' : `${minimo} pessoas`;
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

/** De quem é a pessoa que esta câmera vê dentro de `caixa`: quem da lista tem a cabeça ali. */
export function pessoaNaCaixa(lista: PessoaNoLocal[], camera: string, caixa: Caixa): PessoaNoLocal | null {
  const meio = (caixa.esq + caixa.dir) / 2;
  const longe = (p: PessoaNoLocal) =>
    Math.min(...p.rastros.filter((r) => r.camera === camera && r.cabeca.x > caixa.esq - 0.02 && r.cabeca.x < caixa.dir + 0.02 && r.cabeca.y > caixa.topo - 0.05 && r.cabeca.y < caixa.base).map((r) => Math.abs(r.cabeca.x - meio)), Infinity);
  const p = cadaUm(lista).sort((a, b) => longe(a) - longe(b))[0];
  return p && longe(p) < Infinity ? p : null;
}
