### Task 3: Cache guarda a caixa; origem `salvar` com teto próprio

**Files:**
- Modify: `apps/api/src/app/diagnostico/foto-qualidade.service.ts`
- Create: `apps/api/src/app/diagnostico/foto-qualidade.module.ts`
- Modify: `apps/api/src/app/diagnostico/diagnostico.module.ts`. Tirar `FotoQualidadeService` de providers e exports, importar e reexportar `FotoQualidadeModule`.
- Modify: `apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.ts`, nas linhas 22 e 36.
- Test:
  - `apps/api/src/app/diagnostico/foto-qualidade.service.spec.ts`
  - `apps/api/src/app/diagnostico/foto-qualidade.teto.spec.ts`
  - `apps/api/src/app/diagnostico/diagnostico.module.spec.ts`
  - `apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.spec.ts`

**Interfaces:**
- Consumes: `RostoParaRecorte` e `rostoParaRecorte` (Task 2). Colunas da Task 1.
- Produces:
  - `export type OrigemAvaliacao = 'ficha' | 'na_hora' | 'varredura' | 'salvar'`
  - `TETOS_REKOGNITION.salvarPorCondominio`, lido do env `REKOGNITION_TETO_SALVAR`, padrão 300. A chave é `rekognition:teto:<dia>:salvar:<idCondominio>`.
  - `FotoQualidadeService.recorteDoCache(bytes: Buffer): Promise<RostoParaRecorte | null>`. Calcula o sha256 dos bytes e procura no cache. Só devolve algo se `recortar === 1 && caixa_lida === 1 && rosto_larg != null`. Nunca lança e nunca chama o detector.
  - `@Module({ providers: [FotoQualidadeService], exports: [FotoQualidadeService] }) export class FotoQualidadeModule {}`. Prisma e Storage são globais.

**Comportamento novo de `avaliar`:**
- O detector embrulhado (o mesmo `detectar` que já conta `chamou`) também guarda os `faces` devolvidos. Depois da avaliação, `rosto = rostoParaRecorte(faces)`.
- O upsert grava `rosto_*`, `brilho` (do rosto) e `caixa_lida: 1`. O `recortar: 1` só entra no create e no update quando `origem === 'salvar'`. Fora disso, a chave `recortar` não aparece no update.
- **Cache com `origem === 'salvar'`:**
  - `caixa_lida === 1`: faz `update({ where: { hash }, data: { recortar: 1 } })` sem detector e devolve o veredito do cache.
  - `caixa_lida` 0 ou ausente (linha antiga): conta como miss. Reserva o teto, chama o detector e grava.
- As outras origens usam o cache como hoje.

- [ ] **Step 1: Escrever os testes que falham**

```ts
// foto-qualidade.service.spec.ts — montar() ganha tabela.update = jest.fn(async () => ({}))
it('salvar com cache novo (caixa_lida 1): marca recortar sem chamar o detector', async () => {
  const { svc, tabela, detectar } = montar({ cache: { ok: 1, motivo: null, caixa_lida: 1, rosto_larg: 0.2 } });
  expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: true });
  expect(detectar).not.toHaveBeenCalled();
  expect(tabela.update).toHaveBeenCalledWith({ where: { hash: expect.any(String) }, data: { recortar: 1 } });
});
it('salvar com cache antigo (sem caixa_lida): chama o detector e grava caixa + recortar', async () => {
  // cache { ok: 1, motivo: null }, detectar → [face Left .3 Top .2 Width .4 Height .5, Brightness 60]
  expect(tabela.upsert).toHaveBeenCalledWith(expect.objectContaining({
    create: expect.objectContaining({ caixa_lida: 1, recortar: 1, rosto_esq: 0.3, rosto_larg: 0.4, brilho: 60 }),
    update: expect.objectContaining({ caixa_lida: 1, recortar: 1 }),
  }));
});
it('varredura grava a caixa mas nunca recortar', async () => {
  // upsert.create.recortar === 0 (ou ausente → default) e 'recortar' não está em upsert.update
});
it('ficha com cache antigo continua usando o cache (sem detector)');
it('foto ruim com um rosto (rosto_pequeno) também guarda a caixa');
it('sem rosto → caixa_lida 1 e rosto_* null');
it('recorteDoCache: recortar 1 + caixa → RostoParaRecorte; recortar 0, caixa null ou findUnique lançando → null; detector nunca chamado', async () => {});
// foto-qualidade.teto.spec.ts
it('salvar conta no teto do condomínio e no global', async () => {
  // incrementarSeAbaixo chamado com 'rekognition:teto:<dia>:salvar:7', 300 e depois 'rekognition:teto:<dia>', 3000
});
it('teto salvar estourado → nao_verificado sem chamar o detector');
it('REKOGNITION_TETO_SALVAR=5 → salvarPorCondominio 5; vazio → 300');
it('usoPorDia aceita a origem salvar');
// diagnostico.module.spec.ts
it('FotoQualidadeService vem do FotoQualidadeModule e continua exportado pelo DiagnosticoModule');
// crm-diagnostico-ia.component.spec.ts
it('origem salvar aparece como "Foto salva" no custo do Rekognition');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/foto-qualidade.service.spec.ts apps/api/src/app/diagnostico/foto-qualidade.teto.spec.ts apps/api/src/app/diagnostico/diagnostico.module.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces e o comportamento acima. No CRM:
- `ORIGENS_IMAGEM = ['ficha', 'na_hora', 'varredura', 'salvar']`;
- rótulo `salvar: 'Foto salva'`.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.spec.ts` e o tsc da API.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/diagnostico/foto-qualidade.* apps/api/src/app/diagnostico/diagnostico.module.* apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.*
git commit -m "feat(fotos-ia): cache guarda a caixa do rosto; origem salvar com teto próprio"
```

---

