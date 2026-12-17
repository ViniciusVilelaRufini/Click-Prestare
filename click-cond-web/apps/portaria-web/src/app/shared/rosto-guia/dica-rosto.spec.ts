import {
  LIMITES_GUIA,
  RostoNoQuadro,
  TEXTO_CONFIRMAR_FOTO,
  TEXTO_DICA,
  brilhoMedio,
  dicaDoQuadro,
  giroPelosPontos,
  nitidezLaplaciano,
} from './dica-rosto';

const r = (o: Partial<RostoNoQuadro> = {}): RostoNoQuadro => ({
  esq: 0.35,
  topo: 0.25,
  larg: 0.3,
  alt: 0.35,
  confianca: 0.9,
  giro: 0,
  ...o,
});
const q = (rostos: RostoNoQuadro[], brilho: number | null = 120, nitidez: number | null = 100) => ({
  rostos,
  brilho,
  nitidez,
});

/** Tabuleiro de 1 px alternando 0 e 255: bordas em todo lugar. */
function tabuleiro(largura: number, altura: number): Uint8Array {
  const px = new Uint8Array(largura * altura);
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) px[y * largura + x] = (x + y) % 2 ? 255 : 0;
  }
  return px;
}

describe('dicaDoQuadro', () => {
  it.each([
    [q([]), 'sem_rosto'],
    [q([r({ confianca: 0.4 })]), 'sem_rosto'],
    [q([r(), r({ esq: 0, larg: 0.2, alt: 0.2 })]), 'mais_de_um'],
    [q([r(), r({ esq: 0, larg: 0.1, alt: 0.1 })]), 'boa'], // outro rosto com área 0,01 não conta
    [q([r({ larg: 0.1 })]), 'chegue_mais_perto'],
    [q([r({ esq: 0.65 })]), 'centralize'],
    [q([r({ giro: 0.5 })]), 'olhe_para_camera'],
    [q([r()], 50), 'falta_luz'],
    [q([r()], 120, 10), 'tremida'],
    [q([r()]), 'boa'],
    [q([r()], null, null), 'boa'],
    [q([r({ larg: 0.1 })], 30, 5), 'chegue_mais_perto'], // prioridade
  ])('dicaDoQuadro %#', (quadro, esperada) => expect(dicaDoQuadro(quadro)).toBe(esperada));

  it('giro para o outro lado também pede olhar para a câmera; giro nulo não gera dica', () => {
    expect(dicaDoQuadro(q([r({ giro: -0.5 })]))).toBe('olhe_para_camera');
    expect(dicaDoQuadro(q([r({ giro: null })]))).toBe('boa');
  });

  it('rosto alto ou baixo demais pede para centralizar', () => {
    expect(dicaDoQuadro(q([r({ topo: 0, alt: 0.3 })]))).toBe('centralize'); // centro y 0,15
    expect(dicaDoQuadro(q([r({ topo: 0.6, alt: 0.35 })]))).toBe('centralize'); // centro y 0,775
  });

  it('limites do brief', () => {
    expect(LIMITES_GUIA).toEqual({
      confiancaMin: 0.6,
      areaOutroRosto: 0.02,
      larguraMin: 0.15,
      centroX: [0.3, 0.7],
      centroY: [0.2, 0.75],
      giroMax: 0.35,
      brilhoMin: 70,
      nitidezMin: 40,
    });
  });
});

describe('textos', () => {
  it('textos', () => expect(TEXTO_DICA.chegue_mais_perto).toBe('Chegue mais perto'));

  it('todos os textos das Global Constraints', () => {
    expect(TEXTO_DICA).toEqual({
      sem_rosto: 'Não achei um rosto',
      mais_de_um: 'Só uma pessoa na foto',
      chegue_mais_perto: 'Chegue mais perto',
      centralize: 'Centralize o rosto',
      olhe_para_camera: 'Olhe para a câmera',
      falta_luz: 'Falta luz',
      tremida: 'Fique parado: imagem tremida',
      boa: 'Foto boa',
    });
    expect(TEXTO_CONFIRMAR_FOTO).toBe('A foto pode não funcionar no facial. Usar mesmo assim?');
  });
});

describe('medidas', () => {
  it('brilhoMedio e nitidez', () => {
    expect(brilhoMedio(new Uint8Array(64).fill(100))).toBe(100);
    expect(nitidezLaplaciano(new Uint8Array(64 * 64).fill(100), 64, 64)).toBe(0);
    expect(nitidezLaplaciano(tabuleiro(64, 64), 64, 64)).toBeGreaterThan(40);
  });

  it('entradas vazias ou pequenas demais dão 0', () => {
    expect(brilhoMedio(new Uint8Array(0))).toBe(0);
    expect(nitidezLaplaciano(new Uint8Array(4), 2, 2)).toBe(0);
  });

  it('giroPelosPontos', () => {
    expect(giroPelosPontos({ x: 0.4 }, { x: 0.6 }, { x: 0.5 })).toBeCloseTo(0);
    expect(giroPelosPontos({ x: 0.5 }, { x: 0.5 }, { x: 0.5 })).toBeNull();
    expect(Math.abs(giroPelosPontos({ x: 0.4 }, { x: 0.6 }, { x: 0.6 }) ?? 0)).toBeCloseTo(0.5);
  });
});
