### Task 8: Console — webcam e upload dos cadastros

**Files:**
- Modify: `apps/portaria-web/src/app/moradores/moradores-page.component.{ts,html}`:
  - `iniciarCamera` (~778), `capturarFoto` (~809), `onFileSelectedImage` (~835);
  - no html: webcam (~1787) e input de arquivo (~447).
- Modify: `apps/portaria-web/src/app/visitantes/visitantes-page.component.{ts,html}`:
  - ts: ~1502, ~1530, ~1559;
  - html: ~686 e ~2685.
- Modify: `apps/portaria-web/src/app/prestadores/prestadores-page.component.{ts,html}`. É a tela "Cadastro de Funcionários":
  - ts: ~641, ~668, ~697;
  - html: ~848 e ~287.
- Modify: `apps/portaria-web/src/app/dashboard/dashboard-page.component.{ts,html}`. Upload do "Liberar" (~465, html ~1248). A câmera do terminal (~1415) já vem pronta da Task 7.
- Create: `apps/portaria-web/src/app/shared/rosto-guia/aceitar-foto-upload.ts`
- Test:
  - `apps/portaria-web/src/app/shared/rosto-guia/aceitar-foto-upload.spec.ts`
  - `apps/portaria-web/src/app/moradores/moradores-captura-guiada.spec.ts` (novo)

**Interfaces:**
- Consumes: `GuiaRostoComponent`, `confirmarUsoDaFoto` (Task 7) e `dicaDaImagem` (Task 6).
- Produces: `export async function aceitarFotoDeUpload(dataUrl: string, analisar: (d: string) => Promise<DicaRosto | null> = dicaDaImagem, confirmar?: (t: string) => boolean): Promise<boolean>`, que devolve `confirmarUsoDaFoto(await analisar(dataUrl), confirmar)`.

**Regra nas quatro telas, só para a foto de rosto ('pessoa', nunca 'documento'):**
- **Webcam:** `<app-guia-rosto [fonte]="<video do webcam-preview>" [ativo]="activeCamera() === 'pessoa'" (dicaMudou)="dicaWebcam = $event">` dentro do contêiner do vídeo. `capturarFoto()` sai sem capturar e com a câmera aberta se `!confirmarUsoDaFoto(this.dicaWebcam)`.
- **Upload:** depois do `compressImage`, `if (!(await aceitarFotoDeUpload(base64))) { limpa o input; return; }`. Senão, segue como hoje.
- A `app-foto-veredito` continua como está.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('upload: detector indisponível → aceita sem perguntar', async () => {
  const c = jest.fn();
  expect(await aceitarFotoDeUpload('data:image/jpeg;base64,xx', async () => null, c)).toBe(true);
  expect(c).not.toHaveBeenCalled();
});
it('upload: mais_de_um + recusa → false');
it('moradores: captura da webcam com dica "chegue_mais_perto" e recusa → foto não muda e a câmera segue aberta');
it('moradores: foto de documento nunca pergunta');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared/rosto-guia/aceitar-foto-upload.spec.ts apps/portaria-web/src/app/moradores/moradores-captura-guiada.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar nas quatro telas**

Aplicar a regra acima em moradores, visitantes, prestadores e dashboard.

- [ ] **Step 4: Rodar, buildar e conferir no navegador**

Run:
- o mesmo do Step 2, mais os specs existentes de `moradores`, `visitantes`, `prestadores` e `dashboard`;
- `npx nx build portaria-web --skip-nx-cache`;
- `npx nx serve portaria-web`: em Moradores, abrir a webcam e ver as dicas mudarem ao afastar o rosto ou tapar a câmera.

Expected:
- PASS e build verde;
- na conferência manual, as dicas na ordem da regra e a moldura verde com o rosto bem posicionado;
- com `/mediapipe/wasm` bloqueado no DevTools (Network → Block request URL), a webcam funciona como hoje, sem dica e sem confirmação.

- [ ] **Step 5: Commit**

```bash
git add apps/portaria-web/src/app/moradores apps/portaria-web/src/app/visitantes apps/portaria-web/src/app/prestadores apps/portaria-web/src/app/dashboard apps/portaria-web/src/app/shared/rosto-guia
git commit -m "feat(console): dicas na webcam e conferência no upload dos cadastros de moradores, visitantes, funcionários e Liberar"
```

---

