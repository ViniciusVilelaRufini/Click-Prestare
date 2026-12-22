/**
 * Separa os JPEGs de um fluxo `multipart/x-mixed-replace` (o /liveview do agente local).
 *
 * O agente manda `--boundary`, `Content-Type`, `Content-Length` e os bytes do quadro. Ler o fluxo por aqui, em vez de
 * usar <img>, é o que permite saber se o vídeo está chegando de verdade: o <img> congela no último quadro sem avisar.
 */
const FIM_CABECALHO = [13, 10, 13, 10];
/** Quadro do facial tem ~50 KB. Acima disto o fluxo está corrompido: descarta em vez de encher a memória. */
const TETO_BYTES = 8 * 1024 * 1024;

export class SeparadorMjpeg {
  private resto: Uint8Array<ArrayBuffer> = new Uint8Array(0);

  /** Recebe um pedaço do fluxo e devolve os quadros que ficaram completos com ele. */
  receber(pedaco: Uint8Array): Uint8Array<ArrayBuffer>[] {
    const junto = new Uint8Array(this.resto.length + pedaco.length);
    junto.set(this.resto);
    junto.set(pedaco, this.resto.length);

    const quadros: Uint8Array<ArrayBuffer>[] = [];
    let pos = 0;
    for (;;) {
      const fim = acharFimDoCabecalho(junto, pos);
      if (fim < 0) break;
      const cabecalho = new TextDecoder().decode(junto.subarray(pos, fim));
      const tamanho = Number(/content-length:\s*(\d+)/i.exec(cabecalho)?.[1] ?? 0);
      const inicio = fim + FIM_CABECALHO.length;
      if (tamanho > TETO_BYTES) throw new Error('quadro maior que o permitido');
      if (junto.length < inicio + tamanho) break;
      if (tamanho > 0) quadros.push(junto.slice(inicio, inicio + tamanho));
      pos = inicio + tamanho;
    }
    this.resto = junto.slice(pos);
    if (this.resto.length > TETO_BYTES + 1024) throw new Error('fluxo sem separador de quadros');
    return quadros;
  }
}

function acharFimDoCabecalho(b: Uint8Array, de: number): number {
  for (let i = de; i + 3 < b.length; i++) {
    if (FIM_CABECALHO.every((v, k) => b[i + k] === v)) return i;
  }
  return -1;
}
