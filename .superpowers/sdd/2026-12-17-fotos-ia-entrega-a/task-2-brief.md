### Task 2: Recorte e luz na cópia que vai ao terminal

**Files:**
- Modify: `apps/api/src/app/interfone/foto-rosto.ts`. As funções novas ficam junto de `avaliarRosto` e `caixaDoRecorte`.
- Modify: `apps/api/src/app/facial/foto-terminal.util.ts`
- Test: `apps/api/src/app/interfone/foto-rosto.spec.ts` e `apps/api/src/app/facial/foto-terminal.util.spec.ts`

**Interfaces:**
- Produces, em `foto-rosto.ts`:
  - `export interface RostoParaRecorte { esq: number; topo: number; larg: number; alt: number; brilho: number | null }`. São frações da imagem endireitada, já limitadas a [0, 1] (parte visível da caixa).
  - `export function rostoParaRecorte(faces: readonly RostoDetectado[] | null | undefined): RostoParaRecorte | null`. Segue os critérios de `avaliarRosto` para "um rosto só": confiança ≥ `CONFIANCA_MIN` e, se houver mais de um rosto com área ≥ `AREA_MIN_OUTRO_ROSTO`, devolve null. Pega o maior rosto. Devolve a caixa **mesmo se o veredito for ruim** (pequeno, escuro, de lado). O brilho é `Quality.Brightness`, ou null.
  - `export function caixaDeFracao(r: RostoParaRecorte, largura: number, altura: number): CaixaRosto`, com pixels arredondados e mínimo 1.
- Produces, em `foto-terminal.util.ts`:
  - `export const LIMITE_RECORTE_TERMINAL = { largura: 600, altura: LADO_MAX_RECORTE }`, ou seja, 600 × 800.
  - `export const RECORTE_PULA_SE_COBRE = 0.9`
  - `export async function normalizarFotoParaTerminal(base64: string, rosto?: RostoParaRecorte | null): Promise<string>`

- [ ] **Step 1: Escrever os testes que falham**

Em `foto-rosto.spec.ts`:

```ts
describe('rostoParaRecorte', () => {
  const f = (o: any = {}) => ({ Confidence: 99, BoundingBox: { Left: 0.4, Top: 0.3, Width: 0.2, Height: 0.25 }, Quality: { Brightness: 22 }, ...o });
  it('sem rosto confiável → null', () => {
    expect(rostoParaRecorte([])).toBeNull();
    expect(rostoParaRecorte([f({ Confidence: 50 })])).toBeNull();
  });
  it('dois rostos grandes → null', () => expect(rostoParaRecorte([f(), f({ BoundingBox: { Left: 0, Top: 0, Width: 0.2, Height: 0.2 } })])).toBeNull());
  it('um rosto → frações e brilho', () => expect(rostoParaRecorte([f()])).toEqual({ esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.25, brilho: 22 }));
  it('caixa saindo da imagem é cortada na borda', () => expect(rostoParaRecorte([f({ BoundingBox: { Left: -0.05, Top: 0.1, Width: 0.3, Height: 0.3 } })])).toMatchObject({ esq: 0, larg: 0.25 }));
  it('rosto pequeno (veredito ruim) ainda dá caixa', () => expect(rostoParaRecorte([f({ BoundingBox: { Left: 0.45, Top: 0.4, Width: 0.05, Height: 0.06 } })])).not.toBeNull());
  it('sem Quality → brilho null', () => expect(rostoParaRecorte([f({ Quality: undefined })])!.brilho).toBeNull());
});
```

Em `foto-terminal.util.spec.ts`, usar imagens geradas com sharp (`create`), JPEG:

```ts
it('sem rosto: igual ao de hoje (os testes existentes continuam passando)');
it('com rosto: recorta e cabe em 600x800 e 95 KB', async () => {
  // 1200x1600, rosto em { esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.2, brilho: 60 }
  const meta = await sharp(Buffer.from(await normalizarFotoParaTerminal(b64, rosto), 'base64')).metadata();
  expect(meta.width).toBeLessThanOrEqual(600);
  expect(meta.height).toBeLessThanOrEqual(800);
  expect(meta.width! / meta.height!).toBeCloseTo(528 / 832, 1);
  expect(Buffer.from(saida, 'base64').length).toBeLessThanOrEqual(95 * 1024);
});
it('EXIF orientação 6: a caixa vale na imagem endireitada', async () => {
  // bruta 1600x1200 com withMetadata({ orientation: 6 }) → endireitada 1200x1600;
  // metade de cima da endireitada é branca, a de baixo preta; rosto em { esq: 0.4, topo: 0.05, larg: 0.2, alt: 0.15 }
  // → a saída é retrato e a média de luminância (sharp.stats) > 200 (pegou a parte de cima, branca)
});
it('foto do interfone (rosto já ocupa o quadro) que cabe volta intacta', async () => {
  // 500x600 JPEG ≤ 95 KB, rosto { esq: 0.27, topo: 0.25, larg: 0.46, alt: 0.4, brilho: 60 } → o recorte cobre ≥ 90% → mesmo base64
});
it('foto escura: clareia (média sobe), sem passar dos limites', async () => {
  // brilho 20 → fatorClarear = 1.4; média da saída > média da entrada × 1.2
});
it('rosto inválido (NaN, larg 0) ou imagem que o sharp não abre → como hoje, nunca lança');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/foto-rosto.spec.ts apps/api/src/app/facial/foto-terminal.util.spec.ts`
Expected: FAIL (`rostoParaRecorte is not a function`).

- [ ] **Step 3: Implementar**

`normalizarFotoParaTerminal`:
1. Com `rosto` válido, ler a metadata. A largura e a altura endireitadas trocam quando `orientation ≥ 5`.
2. `região = caixaDoRecorte(caixaDeFracao(rosto, W, H), W, H)`.
3. `pula = região.width ≥ 0,9·W && região.height ≥ 0,9·H`.
4. `fator = fatorClarear(rosto.brilho)`.
5. Se `pula && fator === 1`, seguir o caminho de hoje (inclusive o "cabe → intacta").
6. Senão, encadear `rotate()` → `extract(região)` (só se não pular) → `modulate({ brightness: fator })` (só se fator > 1) → `resize` inside `LIMITE_RECORTE_TERMINAL`, sem ampliar → o mesmo laço de qualidade JPEG de hoje até ≤ 95 KB.
7. Qualquer erro cai no caminho de hoje.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, e depois `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
Expected: PASS, e o tsc sem erros.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/interfone/foto-rosto.ts apps/api/src/app/interfone/foto-rosto.spec.ts apps/api/src/app/facial/foto-terminal.util.ts apps/api/src/app/facial/foto-terminal.util.spec.ts
git commit -m "feat(facial): recorte no rosto e luz corrigida na cópia da foto que vai ao terminal"
```

---

