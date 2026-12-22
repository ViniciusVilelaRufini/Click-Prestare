import { SeparadorMjpeg } from './separador-mjpeg';

const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'latin1'));
const parte = (corpo: string) => `--liveviewframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${corpo.length}\r\n\r\n${corpo}\r\n`;
const textos = (q: Uint8Array[]) => q.map((b) => Buffer.from(b).toString('latin1'));

describe('SeparadorMjpeg', () => {
  it('separa vários quadros num pedaço só, mesmo com linha em branco dentro do JPEG', () => {
    expect(textos(new SeparadorMjpeg().receber(bytes(parte('aa\r\n\r\nbb') + parte('cc'))))).toEqual(['aa\r\n\r\nbb', 'cc']);
  });

  it('junta um quadro que chegou byte a byte', () => {
    const s = new SeparadorMjpeg();
    const saida: string[] = [];
    for (const b of bytes(parte('primeiro') + parte('segundo'))) saida.push(...textos(s.receber(Uint8Array.of(b))));
    expect(saida).toEqual(['primeiro', 'segundo']);
  });

  it('recusa quadro absurdo em vez de encher a memória', () => {
    expect(() => new SeparadorMjpeg().receber(bytes('Content-Length: 99999999\r\n\r\n'))).toThrow();
  });
});
