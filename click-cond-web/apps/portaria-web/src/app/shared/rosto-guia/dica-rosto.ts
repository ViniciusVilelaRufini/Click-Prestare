/**
 * Regra das dicas da foto de rosto (puro, sem Angular).
 *
 * O detector do navegador (detector-rosto.ts) mede o quadro e esta regra
 * escolhe UMA dica por vez, na ordem: sem rosto → mais de um → chegue mais
 * perto → centralize → olhe para a câmera → falta luz → imagem tremida.
 * O app (Flutter) segue a mesma regra e os mesmos textos.
 */

export type DicaRosto =
  | 'sem_rosto'
  | 'mais_de_um'
  | 'chegue_mais_perto'
  | 'centralize'
  | 'olhe_para_camera'
  | 'falta_luz'
  | 'tremida'
  | 'boa';

export const TEXTO_DICA: Record<DicaRosto, string> = {
  sem_rosto: 'Não achei um rosto',
  mais_de_um: 'Só uma pessoa na foto',
  chegue_mais_perto: 'Chegue mais perto',
  centralize: 'Centralize o rosto',
  olhe_para_camera: 'Olhe para a câmera',
  falta_luz: 'Falta luz',
  tremida: 'Fique parado: imagem tremida',
  boa: 'Foto boa',
};

export const TEXTO_CONFIRMAR_FOTO = 'A foto pode não funcionar no facial. Usar mesmo assim?';

/**
 * Um rosto achado no quadro. Posição e tamanho são frações do quadro (0–1).
 * `giro` é o desvio do nariz em relação ao meio dos olhos, dividido pela
 * distância entre os olhos (0 = de frente); null quando não dá para medir.
 */
export interface RostoNoQuadro {
  esq: number;
  topo: number;
  larg: number;
  alt: number;
  confianca: number;
  giro: number | null;
}

/** Brilho 0–255 e nitidez (variância do Laplaciano) do rosto; null = não medido. */
export interface QuadroAnalisado {
  rostos: RostoNoQuadro[];
  brilho: number | null;
  nitidez: number | null;
}

/**
 * Limites da regra. `larguraMin` 0,15 porque as fotos boas do facial do Boa
 * Vista ficam entre 0,157 e 0,195 da largura. `brilhoMin` na escala 0–255;
 * `nitidezMin` é a variância do Laplaciano.
 */
export const LIMITES_GUIA = {
  confiancaMin: 0.6,
  areaOutroRosto: 0.02,
  larguraMin: 0.15,
  centroX: [0.3, 0.7],
  centroY: [0.2, 0.75],
  giroMax: 0.35,
  brilhoMin: 70,
  nitidezMin: 40,
} as const;

const area = (r: RostoNoQuadro) => r.larg * r.alt;

export function dicaDoQuadro(q: QuadroAnalisado): DicaRosto {
  const L = LIMITES_GUIA;
  const validos = q.rostos.filter((r) => r.confianca >= L.confiancaMin);
  if (!validos.length) return 'sem_rosto';

  const principal = validos.reduce((a, b) => (area(b) > area(a) ? b : a));
  // Rosto pequeno no fundo (área < 2 % do quadro) não conta como "outra pessoa".
  if (validos.some((r) => r !== principal && area(r) >= L.areaOutroRosto)) return 'mais_de_um';

  if (principal.larg < L.larguraMin) return 'chegue_mais_perto';

  const cx = principal.esq + principal.larg / 2;
  const cy = principal.topo + principal.alt / 2;
  if (cx < L.centroX[0] || cx > L.centroX[1] || cy < L.centroY[0] || cy > L.centroY[1]) return 'centralize';

  if (principal.giro !== null && Math.abs(principal.giro) > L.giroMax) return 'olhe_para_camera';
  if (q.brilho !== null && q.brilho < L.brilhoMin) return 'falta_luz';
  if (q.nitidez !== null && q.nitidez < L.nitidezMin) return 'tremida';
  return 'boa';
}

/** Média dos tons de cinza (0–255). */
export function brilhoMedio(cinza: ArrayLike<number>): number {
  const n = cinza.length;
  if (!n) return 0;
  let soma = 0;
  for (let i = 0; i < n; i++) soma += cinza[i];
  return soma / n;
}

/** Variância do Laplaciano de 4 vizinhos sobre os pixels internos. */
export function nitidezLaplaciano(cinza: ArrayLike<number>, largura: number, altura: number): number {
  if (largura < 3 || altura < 3) return 0;
  let soma = 0;
  let somaQ = 0;
  let n = 0;
  for (let y = 1; y < altura - 1; y++) {
    for (let x = 1; x < largura - 1; x++) {
      const i = y * largura + x;
      const lap = 4 * cinza[i] - cinza[i - 1] - cinza[i + 1] - cinza[i - largura] - cinza[i + largura];
      soma += lap;
      somaQ += lap * lap;
      n++;
    }
  }
  const media = soma / n;
  return somaQ / n - media * media;
}

/** Desvio do nariz em relação ao meio dos olhos, sobre a distância entre os olhos. */
export function giroPelosPontos(
  olhoDir: { x: number },
  olhoEsq: { x: number },
  nariz: { x: number },
): number | null {
  const distancia = Math.abs(olhoEsq.x - olhoDir.x);
  if (distancia < 1e-6) return null;
  const meio = (olhoDir.x + olhoEsq.x) / 2;
  return (nariz.x - meio) / distancia;
}
