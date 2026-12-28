import type { Mudanca } from './mudancas';

/** Uma linha do que mudou no local: como era e como ficou. */
export interface Novidade {
  id: number;
  /** Hora do relógio (ms). */
  em: number;
  texto: string;
  /** Ainda está diferente e ninguém disse que viu. */
  aberta: boolean;
}

const GUARDA = 6;

/** Junta o que as câmeras e as portas contam numa lista só, sem repetir a mesma mudança a cada leitura. */
export class Novidades {
  /** Do mais novo ao mais velho. Outra lista a cada mudança, para a tela saber quando redesenhar. */
  lista: Novidade[] = [];
  private readonly abertas = new Map<number, Mudanca>();
  private proxima = 1;

  porta(nome: string, antes: number, agora: number, em: number): void {
    const [de, para] = [antes > 0.1, agora > 0.1];
    if (de !== para) this.entra(`${nome}: estava ${de ? 'aberta' : 'fechada'}, agora ${para ? 'aberta' : 'fechada'}.`, em, false);
  }

  camera(nome: string, em: number): void {
    this.entra(`${nome}: mudou de posição. O 3D já se ajustou.`, em, false);
  }

  /** Tudo o que a câmera vê de diferente agora. `onde` diz o lugar em palavras. */
  coisas(camera: string, agora: Mudanca[], onde: (m: Mudanca) => string): void {
    const novas = new Set(agora);
    for (const [id, m] of [...this.abertas]) {
      if (m.camera !== camera) continue;
      const segue = agora.find((x) => novas.has(x) && x.celulas.some((c) => m.celulas.includes(c)));
      if (segue) {
        novas.delete(segue);
        this.abertas.set(id, segue);
      } else this.fecha(id, 'Já voltou ao que era.');
    }
    for (const m of novas) this.abertas.set(this.entra(`Algo mudou ${onde(m)}.`, m.desde, true), m);
  }

  /** O porteiro viu. Devolve a mudança, para o jeito de agora virar o normal. */
  viu(id: number): Mudanca | null {
    const m = this.abertas.get(id) ?? null;
    this.fecha(id);
    return m;
  }

  private fecha(id: number, mais?: string): void {
    this.abertas.delete(id);
    this.lista = this.lista.map((n) => (n.id === id ? { ...n, aberta: false, texto: mais ? `${n.texto} ${mais}` : n.texto } : n));
  }

  private entra(texto: string, em: number, aberta: boolean): number {
    const id = this.proxima++;
    this.lista = [{ id, em, texto, aberta }, ...this.lista].slice(0, GUARDA);
    for (const k of [...this.abertas.keys()]) if (!this.lista.some((n) => n.id === k)) this.abertas.delete(k);
    return id;
  }
}
