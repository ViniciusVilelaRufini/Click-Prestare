### Task 9: API — marca "sem prova de vida" e detalhe na ficha

**Files:**
- Modify: `apps/api/src/app/auth/mobile-auth.service.ts`. Em `saveMorador`, ramo da autoedição (`autoedicao`, ~5411), na gravação da foto (~5481).
- Modify: `apps/api/src/app/diagnostico/fichas/ficha-pessoa.ts`:
  - carga do morador (~440): selecionar `foto_sem_prova_vida`;
  - verificação `foto` (~778–795).
- Test: `apps/api/src/app/auth/morador-foto-prova-vida.spec.ts` (novo) e `apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts`

**Interfaces:**
- Consumes: `refFoto` de `diagnostico/envios.service.ts` e a coluna `moradores.foto_sem_prova_vida` (Task 1).
- Produces:
  - Corpo de `POST /moradores/update` aceita `morador.prova_vida?: 'feita' | 'sem_prova'`. O campo é opcional: app antigo não manda e nada muda.
  - Só na **autoedição que troca a foto**, grava `foto_sem_prova_vida = prova_vida === 'sem_prova' ? refFoto(photoUrl) : null`. Edição por síndico, porteiro ou console nunca grava. Como a marca guarda o ref da foto, foto trocada por outra via simplesmente deixa de bater.
  - `export const TEXTO_SEM_PROVA_DE_VIDA = 'A foto foi enviada pelo próprio morador sem prova de vida (galeria ou câmera indisponível).'`, em `ficha-pessoa.ts`.
    - Entra no fim do texto da verificação `foto` do morador quando `foto_sem_prova_vida === refFoto(foto_pessoa)`.
    - Não muda o estado, não vira achado e não vira correção. A Saúde não muda.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('autoedição com foto nova e prova_vida sem_prova → grava refFoto(url nova)', async () => {
  expect(prisma.moradores.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ foto_sem_prova_vida: refFoto(urlNova) }) }));
});
it('autoedição com prova_vida feita → grava null');
it('autoedição sem trocar a foto → não grava a coluna');
it('síndico editando outro morador com prova_vida sem_prova → não grava a coluna');
it('corpo sem prova_vida (app antigo) → grava null só se a foto mudou');
// ficha-pessoa.spec.ts
it('marca bate com a foto atual → texto da verificação foto termina com TEXTO_SEM_PROVA_DE_VIDA e o estado é o mesmo de sem a marca');
it('marca de outra foto → texto sem o detalhe');
it('achados e correções iguais com ou sem a marca');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/auth/morador-foto-prova-vida.spec.ts apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `auth/edicao-morador-conta-compartilhada.spec.ts`, `diagnostico/saude.service.spec.ts` e o tsc.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/auth apps/api/src/app/diagnostico/fichas
git commit -m "feat(fotos-ia): selfie do morador sem prova de vida fica marcada e aparece só na ficha"
```

---

