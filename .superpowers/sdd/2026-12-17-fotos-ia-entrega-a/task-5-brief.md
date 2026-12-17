### Task 5: Pontos que salvam foto nova e o Resolver da Saúde

**Files:**
- Modify: `apps/api/src/app/moradores/moradores.service.ts`:
  - `fireFacialSync` (~271);
  - `create` (~1457);
  - `update` (~1802), onde `fotoPessoaUrl` já é `undefined` quando a foto não mudou (~1515).
- Modify: `apps/api/src/app/prestadores/prestadores.service.ts`:
  - `fireFacialSync` (~95);
  - `create` (~806) e `update` (~1058). `fotoPes` vem de `resolveFoto`, comparar com `existing.foto_pessoa`.
- Modify: `apps/api/src/app/visitantes/visitantes.service.ts`:
  - `fireFacialSync` (~740) e `fireFacialSyncPessoa` (~3297);
  - chamadas em `atualizarPessoa` (~2663), `create` (~2872 e ~2950), `createViaPessoasVisitas` (~3158), `updateViaPessoasVisitas` (~3685), `atualizarPessoaViaPessoasVisitas` (~4015), `update` (~5375) e `novaVisitaParaPessoaViaPessoasVisitas` (~2289), esta última só se gravar foto nova;
  - check-in, check-out, liberar, autorizar, negar e remover **não** mudam.
- Modify: `apps/api/src/app/auth/mobile-auth.service.ts`:
  - `saveMorador`, sync da foto trocada (~5523);
  - syncs de visitante pelo app (~7505 e ~7568), só onde a foto do pedido é nova.
- Modify: `apps/api/src/app/diagnostico/fichas/ficha-pessoa.ts`, em `regravar` (~1027) e na oferta (~950).
- Test:
  - `moradores/moradores-foto-nova-recorte.spec.ts` (novo)
  - `prestadores/prestador-fotos.spec.ts`
  - `visitantes/visitantes-foto-nova-recorte.spec.ts` (novo)
  - `auth/edicao-morador-conta-compartilhada.spec.ts`, ou um novo `auth/morador-foto-nova-recorte.spec.ts`
  - `diagnostico/fichas/ficha-pessoa.spec.ts`

**Interfaces:**
- Consumes: `FacialService.syncDepoisDeFotoNova(tipo, id)` e `FacialService.avaliarFotoAoSalvar(tipo, id)` (Task 4).
- Produces:
  - `private fireFacialSync(id: number, fotoNova = false)` em moradores, prestadores e visitantes, e `fireFacialSyncPessoa(idPessoa: number, fotoNova = false)`. Com `fotoNova`, chamam `facial.syncDepoisDeFotoNova('<tipo>', id)`; sem ela, o sync de hoje. O mesmo `.catch` de log.
  - Regra de `fotoNova`: `true` só quando **este pedido gravou** um `foto_pessoa` não vazio e diferente do anterior. No create, basta ter foto.
  - `FichaPessoa.regravar(tipo: TipoFotoFacial, id: number, nome: string, sincronizar: () => Promise<any>, quem: QuemAge)`: faz `await this.facial.avaliarFotoAoSalvar(tipo, id)` antes de `sincronizar()`. Libera o recorte da foto atual para o Resolver de `rosto_erro`/`rosto_pendente`. A oferta passa o tipo do alvo.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('morador: editar telefone sem trocar a foto → syncMorador direto, sem syncDepoisDeFotoNova', async () => {
  await svc.update(id, { telefone: '17999990000' }, operador);
  expect(facial.syncMorador).toHaveBeenCalledWith(id);
  expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
});
it('morador: reenviar a mesma URL de foto → sem syncDepoisDeFotoNova');
it('morador: trocar a foto → syncDepoisDeFotoNova("morador", id) e não syncMorador direto');
it('morador: criar com foto → syncDepoisDeFotoNova; criar sem foto → sync de hoje');
it('prestador: update com foto nova → syncDepoisDeFotoNova("prestador", id); sem foto → syncPrestadorServico');
it('visitante (legado) update com foto nova → "visitante"; atualizarPessoaViaPessoasVisitas com foto nova → "pessoa"');
it('visitante: check-in não passa pela avaliação');
it('app (saveMorador): autoedição com foto nova → syncDepoisDeFotoNova("morador"); mesma URL → nenhum sync (como hoje)');
it('ficha: regravar avalia a foto antes de sincronizar', async () => {
  await correcao.executar(quem);
  expect(facial.avaliarFotoAoSalvar).toHaveBeenCalledWith('morador', idMorador);
  expect(facial.avaliarFotoAoSalvar.mock.invocationCallOrder[0]).toBeLessThan(facial.syncMorador.mock.invocationCallOrder[0]);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/moradores/moradores-foto-nova-recorte.spec.ts apps/api/src/app/visitantes/visitantes-foto-nova-recorte.spec.ts apps/api/src/app/prestadores/prestador-fotos.spec.ts apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts` (e o spec do app)
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces. Os mocks de `FacialService` nos specs existentes que quebrarem ganham `syncDepoisDeFotoNova` e `avaliarFotoAoSalvar: jest.fn()`.

- [ ] **Step 4: Rodar e ver passar**

Run:
- os specs acima;
- `moradores/*.spec.ts`, `prestadores/*.spec.ts`, `visitantes/*.spec.ts`, `auth/cadastro-morador-*.spec.ts`, `diagnostico/saude.resolver.spec.ts`;
- o tsc.

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/moradores apps/api/src/app/prestadores apps/api/src/app/visitantes apps/api/src/app/auth apps/api/src/app/diagnostico/fichas
git commit -m "feat(fotos-ia): foto nova ou trocada é avaliada ao salvar; Resolver de rosto com erro libera o recorte"
```

---

