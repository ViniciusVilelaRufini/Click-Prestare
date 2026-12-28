import type { Mudanca } from './mudancas';
import { Novidades } from './novidades';

const mudanca = (celulas: number[], desde = 100, camera = 'webcam'): Mudanca => ({ camera, desde, celulas, centro: { x: 0.5, y: 0.5 } });
const onde = () => 'perto da mesa';

describe('Novidades', () => {
  it('porta: diz como estava e como ficou; mexer sem abrir nem fechar não é novidade', () => {
    const n = new Novidades();
    n.porta('Porta da garagem', 0, 0.65, 10);
    n.porta('Porta da garagem', 0.65, 0.8, 20);
    n.porta('Porta da garagem', 0.8, 0, 30);
    expect(n.lista.map((x) => [x.em, x.texto])).toEqual([[30, 'Porta da garagem: estava aberta, agora fechada.'], [10, 'Porta da garagem: estava fechada, agora aberta.']]);
  });

  it('a mesma mudança, crescendo de uma leitura para a outra, é uma linha só', () => {
    const n = new Novidades();
    n.coisas('webcam', [mudanca([1, 2])], onde);
    n.coisas('webcam', [mudanca([2, 3, 4])], onde);
    expect(n.lista).toHaveLength(1);
    expect(n.lista[0]).toMatchObject({ em: 100, texto: 'Algo mudou perto da mesa.', aberta: true });
  });

  it('voltou ao que era: a linha diz isso e fecha', () => {
    const n = new Novidades();
    n.coisas('webcam', [mudanca([1, 2])], onde);
    n.coisas('webcam', [], onde);
    expect(n.lista[0]).toMatchObject({ aberta: false, texto: 'Algo mudou perto da mesa. Já voltou ao que era.' });
  });

  it('uma câmera não fecha o que a outra viu; "Já vi" devolve a mudança', () => {
    const n = new Novidades();
    const m = mudanca([1, 2]);
    n.coisas('webcam', [m], onde);
    n.coisas('facial', [], onde);
    expect(n.lista[0].aberta).toBe(true);
    expect(n.viu(n.lista[0].id)).toBe(m);
    expect(n.lista[0].aberta).toBe(false);
    expect(n.viu(n.lista[0].id)).toBeNull();
  });
});
