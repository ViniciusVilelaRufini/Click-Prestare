### Task 6: Console — detector no navegador e regra das dicas

**Files:**
- Modify: `package.json`, adicionando `"@mediapipe/tasks-vision": "1.2.3"` (exata, sem `^`), mais `npm install`.
- Modify: `apps/portaria-web/project.json`. Em `build.options.assets`, adicionar `{ "glob": "vision_wasm*", "input": "node_modules/@mediapipe/tasks-vision/wasm", "output": "mediapipe/wasm" }`.
- Create: `apps/portaria-web/public/mediapipe/blaze_face_short_range.tflite`. Baixar uma vez de `https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite` e versionar no repositório. Em tempo de execução nada vem de fora.
- Create: `apps/portaria-web/src/app/shared/rosto-guia/dica-rosto.ts` e `apps/portaria-web/src/app/shared/rosto-guia/detector-rosto.ts`
- Test: `apps/portaria-web/src/app/shared/rosto-guia/dica-rosto.spec.ts` e `apps/portaria-web/src/app/shared/rosto-guia/detector-rosto.spec.ts`

**Interfaces:**
- Produces, em `dica-rosto.ts` (puro, sem Angular):
  - `export type DicaRosto = 'sem_rosto' | 'mais_de_um' | 'chegue_mais_perto' | 'centralize' | 'olhe_para_camera' | 'falta_luz' | 'tremida' | 'boa'`
  - `export const TEXTO_DICA: Record<DicaRosto, string>`, com os textos das Global Constraints.
  - `export const TEXTO_CONFIRMAR_FOTO = 'A foto pode não funcionar no facial. Usar mesmo assim?'`
  - `export interface RostoNoQuadro { esq: number; topo: number; larg: number; alt: number; confianca: number; giro: number | null }`. São frações do quadro; `giro` é o desvio do nariz em relação ao meio dos olhos, dividido pela distância entre os olhos.
  - `export interface QuadroAnalisado { rostos: RostoNoQuadro[]; brilho: number | null; nitidez: number | null }`
  - `export const LIMITES_GUIA = { confiancaMin: 0.6, areaOutroRosto: 0.02, larguraMin: 0.15, centroX: [0.3, 0.7], centroY: [0.2, 0.75], giroMax: 0.35, brilhoMin: 70, nitidezMin: 40 } as const`
    - `larguraMin` 0,15 porque as fotos boas do facial do Boa Vista ficam entre 0,157 e 0,195.
    - `brilhoMin` usa a escala 0–255. `nitidezMin` é a variância do Laplaciano.
  - `export function dicaDoQuadro(q: QuadroAnalisado): DicaRosto`. Segue a ordem das Global Constraints. Brilho ou nitidez nulos não geram dica.
  - `export function brilhoMedio(cinza: ArrayLike<number>): number`
  - `export function nitidezLaplaciano(cinza: ArrayLike<number>, largura: number, altura: number): number`
  - `export function giroPelosPontos(olhoDir: { x: number }, olhoEsq: { x: number }, nariz: { x: number }): number | null`
- Produces, em `detector-rosto.ts`:
  - `export interface DetectorRostoNavegador { analisarVideo(fonte: HTMLVideoElement | HTMLImageElement, agoraMs: number): QuadroAnalisado; analisarImagem(fonte: HTMLImageElement | HTMLCanvasElement): QuadroAnalisado; fechar(): void }`. Brilho e nitidez saem do recorte do rosto desenhado num canvas de 64 px de largura. Se `getImageData` lançar (canvas contaminado), brilho e nitidez ficam null.
  - `export function carregarDetectorRosto(importar?: () => Promise<typeof import('@mediapipe/tasks-vision')>): Promise<DetectorRostoNavegador | null>`
    - memoizado na sessão, inclusive a falha;
    - `FilesetResolver.forVisionTasks('/mediapipe/wasm')` e `FaceDetector.createFromOptions` com `modelAssetPath: '/mediapipe/blaze_face_short_range.tflite'`, `runningMode: 'VIDEO'` e `minDetectionConfidence: 0.5`;
    - `analisarImagem` troca para `'IMAGE'` com `setOptions` e volta;
    - qualquer erro resulta em null.
  - `export const DETECTOR_ROSTO = new InjectionToken<() => Promise<DetectorRostoNavegador | null>>('DETECTOR_ROSTO', { providedIn: 'root', factory: () => () => carregarDetectorRosto() })`
  - `export async function dicaDaImagem(dataUrl: string, carregar?: () => Promise<DetectorRostoNavegador | null>): Promise<DicaRosto | null>`. Detector nulo ou imagem que não abre resultam em null.

- [ ] **Step 1: Escrever os testes que falham**

```ts
const r = (o: Partial<RostoNoQuadro> = {}): RostoNoQuadro => ({ esq: 0.35, topo: 0.25, larg: 0.3, alt: 0.35, confianca: 0.9, giro: 0, ...o });
const q = (rostos: RostoNoQuadro[], brilho: number | null = 120, nitidez: number | null = 100) => ({ rostos, brilho, nitidez });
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
it('textos', () => expect(TEXTO_DICA.chegue_mais_perto).toBe('Chegue mais perto'));
it('brilhoMedio e nitidez', () => {
  expect(brilhoMedio(new Uint8Array(64).fill(100))).toBe(100);
  expect(nitidezLaplaciano(new Uint8Array(64 * 64).fill(100), 64, 64)).toBe(0);
  expect(nitidezLaplaciano(tabuleiro(64, 64), 64, 64)).toBeGreaterThan(40);
});
it('giroPelosPontos', () => {
  expect(giroPelosPontos({ x: 0.4 }, { x: 0.6 }, { x: 0.5 })).toBeCloseTo(0);
  expect(giroPelosPontos({ x: 0.5 }, { x: 0.5 }, { x: 0.5 })).toBeNull();
});
// detector-rosto.spec.ts
it('import do MediaPipe falha → null, e a segunda chamada não tenta de novo', async () => {
  const importar = jest.fn(async () => { throw new Error('rede'); });
  expect(await carregarDetectorRosto(importar)).toBeNull();
  expect(await carregarDetectorRosto(importar)).toBeNull();
  expect(importar).toHaveBeenCalledTimes(1);
});
it('createFromOptions rejeita → null');
it('dicaDaImagem com detector null → null');
```

Os testes do memo zeram o cache entre casos por um `__zerarDetectorRostoParaTeste()` exportado.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared/rosto-guia`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces. O `@mediapipe/tasks-vision` só entra por `import()` dinâmico, para cair num chunk lazy, fora do bundle inicial.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, depois `npx nx build portaria-web --skip-nx-cache`.
Expected:
- PASS;
- o build verde;
- `dist/apps/portaria-web/browser/mediapipe/wasm/vision_wasm_internal.wasm` e `dist/apps/portaria-web/browser/mediapipe/blaze_face_short_range.tflite` existem;
- o bundle inicial não cresce mais de 5 KB (comparar com o build de antes).

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json apps/portaria-web/project.json apps/portaria-web/public/mediapipe apps/portaria-web/src/app/shared/rosto-guia
git commit -m "feat(console): detector de rosto no navegador (MediaPipe servido pelo console) e regra das dicas"
```

---

