### Task 7: Console — sobreposição de dicas e captura pelo terminal

**Files:**
- Create: `apps/portaria-web/src/app/shared/rosto-guia/guia-rosto.component.ts`
- Create: `apps/portaria-web/src/app/shared/rosto-guia/confirmar-foto.ts`
- Modify: `apps/portaria-web/src/app/shared/facial-capture.component.ts`
- Test:
  - `apps/portaria-web/src/app/shared/rosto-guia/guia-rosto.component.spec.ts`
  - `apps/portaria-web/src/app/shared/rosto-guia/confirmar-foto.spec.ts`
  - `apps/portaria-web/src/app/shared/facial-capture.component.spec.ts` (novo)

**Interfaces:**
- Consumes: `DETECTOR_ROSTO`, `DicaRosto`, `TEXTO_DICA`, `dicaDoQuadro` e `TEXTO_CONFIRMAR_FOTO` (Task 6).
- Produces:
  - `export const INTERVALO_GUIA_MS = 200`
  - `GuiaRostoComponent`, standalone, `selector: 'app-guia-rosto'`:
    - `@Input() fonte: HTMLVideoElement | HTMLImageElement | null`;
    - `@Input() ativo: boolean`;
    - `readonly dica = signal<DicaRosto | null>(null)`;
    - `@Output() dicaMudou = new EventEmitter<DicaRosto | null>()`;
    - com `ativo`, carrega o detector e roda `setInterval(INTERVALO_GUIA_MS)` → `analisarVideo(fonte, performance.now())` → `dica.set(dicaDoQuadro(...))`;
    - sem `ativo`, ou no destroy, faz `clearInterval`;
    - renderiza uma pílula com `TEXTO_DICA[dica]` e uma moldura (`data-guia-rosto="boa"` com borda esmeralda quando boa);
    - detector null ou `analisarVideo` lançando: não renderiza nada e para o intervalo.
  - `export function confirmarUsoDaFoto(dica: DicaRosto | null, confirmar: (t: string) => boolean = (t) => window.confirm(t)): boolean`. Devolve true sem perguntar quando a dica é null ou 'boa'. Nos outros casos, devolve `confirmar(TEXTO_CONFIRMAR_FOTO)`.
  - `FacialCaptureComponent`:
    - o `<img>` local ganha `crossorigin="anonymous"` (signal `comCors`, começa true) e `<app-guia-rosto [fonte]="live" [ativo]="comCors()">`. No fallback pela nuvem, a fonte é o `<img>` da prévia (data URL);
    - `onLiveErro()`: no primeiro erro com `comCors()`, faz `comCors.set(false)` e recarrega a mesma URL sem crossorigin, sem dica. Só um erro sem CORS cai para a nuvem, como hoje;
    - `capturar()`: se `!confirmarUsoDaFoto(this.dicaAtual)`, para ali: não emite e mantém o modal aberto. O texto do botão não muda.

- [ ] **Step 1: Escrever os testes que falham**

```ts
// confirmar-foto.spec.ts
it('null e boa não perguntam', () => {
  const c = jest.fn();
  expect(confirmarUsoDaFoto(null, c)).toBe(true);
  expect(confirmarUsoDaFoto('boa', c)).toBe(true);
  expect(c).not.toHaveBeenCalled();
});
it('dica ruim pergunta o texto exato e respeita a resposta', () => {
  expect(confirmarUsoDaFoto('falta_luz', () => false)).toBe(false);
  const c = jest.fn(() => true);
  expect(confirmarUsoDaFoto('centralize', c)).toBe(true);
  expect(c).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
});
// guia-rosto.component.spec.ts (provider DETECTOR_ROSTO com fake; jest.useFakeTimers)
it('ativo → depois de 200 ms mostra "Não achei um rosto"');
it('quadro bom → moldura data-guia-rosto="boa" e texto "Foto boa"');
it('ativo=false → analisarVideo não é mais chamado');
it('detector null → nada renderizado, sem erro');
// facial-capture.component.spec.ts
it('dica falta_luz + confirm false → captured não emitido e modal aberto');
it('dica falta_luz + confirm true → captured emitido');
it('sem detector (dica null) → captured emitido sem perguntar');
it('1º erro do <img> local → mesma URL sem crossorigin, liveFalhou continua false; 2º erro → nuvem (liveFalhou true)');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared/rosto-guia apps/portaria-web/src/app/shared/facial-capture.component.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces. Todo estado fica em signal gravado dentro do callback do intervalo ou do evento, porque o console roda sem zone.js.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `apps/portaria-web/src/app/shared/foto-veredito.component.spec.ts`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/portaria-web/src/app/shared/rosto-guia apps/portaria-web/src/app/shared/facial-capture.component*
git commit -m "feat(console): dicas ao vivo na captura pelo facial, com confirmação para foto não-boa"
```

---

