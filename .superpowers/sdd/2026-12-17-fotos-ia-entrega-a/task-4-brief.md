### Task 4: FacialService — terminal lê o cache; avaliação ao salvar fora do caminho do terminal

**Files:**
- Modify: `apps/api/src/app/facial/facial.module.ts`, que passa a importar `FotoQualidadeModule`.
- Modify: `apps/api/src/app/facial/facial.service.ts`:
  - construtor (~973): novo parâmetro **no fim**, `@Optional() private readonly fotoQualidade?: FotoQualidadeService`, para não quebrar os specs que constroem a classe por posição;
  - `fetchPhotoAsBase64` (~10763);
  - métodos novos ao lado de `moradorAindaPodeTerRosto` (~3483).
- Test: `apps/api/src/app/facial/facial-foto-recorte.spec.ts` (novo)

**Interfaces:**
- Consumes:
  - `FotoQualidadeService.recorteDoCache(bytes)` e `FotoQualidadeService.avaliar(foto, { origem: 'salvar', idCondominio })` (Task 3);
  - `normalizarFotoParaTerminal(base64, rosto)` (Task 2).
- Produces:
  - `export type TipoFotoFacial = 'morador' | 'visitante' | 'pessoa' | 'prestador'`
  - `async avaliarFotoAoSalvar(tipo: TipoFotoFacial, id: number): Promise<'avaliada' | 'sem_base' | 'sem_foto' | 'falhou'>`. Nunca lança. Base de cada tipo:
    - **morador:** foto, `id_condominio`, sem `REVOGADO_PELO_OPERADOR`, ≥ 18 ou `temTermoResponsavel(extra2)`, e `consentimentos.autorizouBiometria(id_user)`.
    - **visitante** (tabela `Visitantes`): `consentimentosTerceiros.autorizouBiometria({ idCondominio, tipoPessoa: is_prestador ? 'prestador' : 'visitante', idPessoa: id, doc })`. **Sem** a janela da visita.
    - **pessoa:** `temFotoDeRosto(p)` (foto de registro não conta), `bloqueado !== 1` e a declaração.
    - **prestador** (`Prestadores_servico`): foto e a declaração `('prestador', doc null)`.
  - `async syncDepoisDeFotoNova(tipo: TipoFotoFacial, id: number): Promise<unknown>`:
    - espera `avaliarFotoAoSalvar`, com teto de `ESPERA_AVALIACAO_SYNC_MS (3000)` ms (corrida com relógio);
    - depois chama `syncMorador`, `syncVisitante`, `syncPessoa` ou `syncPrestadorServico(id)`;
    - quem chama usa sem `await`, como o `fireFacialSync` de hoje.
  - `fetchPhotoAsBase64(foto)`: depois de `fetchPhotoBrutaAsBase64`, chama `rosto = await this.fotoQualidade?.recorteDoCache(Buffer.from(bruta, 'base64')).catch(() => null) ?? null` e então `normalizarFotoParaTerminal(bruta, rosto)`. **Nunca** chama `avaliar`.

- [ ] **Step 1: Escrever os testes que falham**

```ts
describe('foto ao terminal só lê o cache', () => {
  it('recorteDoCache recebe os bytes exatos da foto (data URL) e o rosto chega ao normalizar', async () => {
    // fotoQualidade fake: recorteDoCache = jest.fn(async () => ({ esq: .4, topo: .3, larg: .2, alt: .2, brilho: 60 })), avaliar = jest.fn()
    // (svc as any).fetchPhotoAsBase64('data:image/jpeg;base64,<1200x1600>') → saída ≤ 600x800
    expect(fotoQualidade.recorteDoCache.mock.calls[0][0].equals(bytesOriginais)).toBe(true);
    expect(fotoQualidade.avaliar).not.toHaveBeenCalled();
  });
  it('cache sem recorte (null) ou recorteDoCache lançando → mesma saída de hoje');
  it('sem FotoQualidadeService injetado (specs antigos) → como hoje');
});
describe('avaliarFotoAoSalvar', () => {
  it('morador sem aceite → sem_base, avaliar não chamado');
  it('morador revogado pelo operador → sem_base');
  it('menor sem termo → sem_base; menor com termo e aceite → avaliar(foto, { origem: "salvar", idCondominio })');
  it('pessoa com foto só de registro → sem_base');
  it('visitante com declaração fora da janela da visita → avaliada');
  it('avaliar lançando → falhou (não propaga)');
  it('sem foto → sem_foto');
});
describe('syncDepoisDeFotoNova', () => {
  it('avalia antes de sincronizar', async () => {
    await svc.syncDepoisDeFotoNova('morador', 5);
    expect(avaliarSpy.mock.invocationCallOrder[0]).toBeLessThan(syncMoradorSpy.mock.invocationCallOrder[0]);
  });
  it('avaliação que nunca termina não segura o sync além de ESPERA_AVALIACAO_SYNC_MS (3 s)', async () => {
    jest.useFakeTimers(); // avaliar → new Promise(() => {})
    const p = svc.syncDepoisDeFotoNova('prestador', 9);
    await jest.advanceTimersByTimeAsync(ESPERA_AVALIACAO_SYNC_MS);
    await p;
    expect(syncPrestadorSpy).toHaveBeenCalledWith(9);
  });
  it.each([['visitante', 'syncVisitante'], ['pessoa', 'syncPessoa']])('%s → %s');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/facial-foto-recorte.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces. Os helpers de base devem reaproveitar os critérios de `*AindaPodeTerRosto`. Nas checagens de consentimento, extrair um helper privado em vez de copiar, sem a janela da visita e sem o dia do prestador.

- [ ] **Step 4: Rodar e ver passar**

Run: o spec novo, mais `facial/facial-pessoas-sync.spec.ts`, `facial/foto-terminal.util.spec.ts`, `facial/reserva-area-janela-unica.spec.ts`, `facial/carga-terminal-pendente.spec.ts` e o tsc.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/facial/facial.module.ts apps/api/src/app/facial/facial.service.ts apps/api/src/app/facial/facial-foto-recorte.spec.ts
git commit -m "feat(facial): foto ao terminal usa só a caixa do cache; avaliação ao salvar antes do sync, sem esperar no envio"
```

---

