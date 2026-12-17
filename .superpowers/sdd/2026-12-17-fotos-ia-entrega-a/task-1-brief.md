### Task 1: Banco — colunas novas e SQL idempotente

**Files:**
- Create: `prisma/sql/2026-12-17-fotos-ia-entrega-a.sql`
- Modify: `prisma/schema.prisma`, no `model Fotos_Avaliacao` (~3070) e no `model Moradores` (~468)
- Test: `apps/api/src/app/diagnostico/fotos-ia.schema.spec.ts`. Copiar os helpers `bloco_model`, `campo_model` e `coluna_sql` de `diagnostico.schema.spec.ts`.

**Interfaces:**
- Produces: tabela `fotos_avaliacao` com as colunas novas:

| Coluna | Tipo | Prisma |
|---|---|---|
| `rosto_esq`, `rosto_topo`, `rosto_larg`, `rosto_alt` | FLOAT NULL | `Float? @db.Float` |
| `brilho` | FLOAT NULL | `Float? @db.Float` |
| `caixa_lida` | TINYINT NOT NULL DEFAULT 0 | `Int @default(0) @db.TinyInt` |
| `recortar` | TINYINT NOT NULL DEFAULT 0 | `Int @default(0) @db.TinyInt` |

  - `rosto_esq`, `rosto_topo`, `rosto_larg` e `rosto_alt` são frações da imagem endireitada pelo EXIF.
  - `caixa_lida = 1` quer dizer que a linha foi escrita pelo código novo. Nesse caso, caixa nula significa "não há um rosto só".
- Produces: `moradores.foto_sem_prova_vida` CHAR(64) NULL, em Prisma `String? @db.Char(64)`. Guarda o `refFoto(foto_pessoa)` da selfie sem prova de vida.

- [ ] **Step 1: Escrever o teste que falha**

```ts
it.each(['rosto_esq', 'rosto_topo', 'rosto_larg', 'rosto_alt', 'brilho'])('fotos_avaliacao.%s FLOAT NULL no SQL e Float? no model', (c) => {
  expect(SQL).toMatch(new RegExp(`ADD COLUMN \`${c}\` FLOAT NULL`));
  expect(campo_model(bloco_model('Fotos_Avaliacao'), c)).toBe(`${c} Float? @db.Float`);
});
it.each(['caixa_lida', 'recortar'])('fotos_avaliacao.%s TINYINT NOT NULL DEFAULT 0', (c) => {
  expect(SQL).toMatch(new RegExp(`ADD COLUMN \`${c}\` TINYINT NOT NULL DEFAULT 0`));
  expect(campo_model(bloco_model('Fotos_Avaliacao'), c)).toBe(`${c} Int @default(0) @db.TinyInt`);
});
it('moradores.foto_sem_prova_vida CHAR(64) NULL', () => {
  expect(SQL).toMatch(/ADD COLUMN `foto_sem_prova_vida` CHAR\(64\) NULL/);
  expect(campo_model(bloco_model('Moradores'), 'foto_sem_prova_vida')).toBe('foto_sem_prova_vida String? @db.Char(64)');
});
it('idempotente e sem apagar nada', () => {
  expect((SQL.match(/ADD COLUMN/g) ?? []).length).toBe(8);
  expect((SQL.match(/PREPARE stmt FROM @sql/g) ?? []).length).toBe(8); // cada ADD dentro do IF do information_schema
  expect(SQL).toContain('SET SESSION lock_wait_timeout = 10;');
  expect(SQL).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/fotos-ia.schema.spec.ts`
Expected: FAIL (`ENOENT` do arquivo SQL).

- [ ] **Step 3: Escrever o SQL e o schema**

Cada coluna fica num bloco `SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS …) = 0, 'ALTER TABLE … ADD COLUMN …', 'SELECT 1'); PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;`, no padrão de `2026-12-16-diagnostico-saude-placar.sql`. O cabeçalho diz "APLICAR ANTES DO DEPLOY". O arquivo termina com um `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS …` das 8 colunas, para conferência.

- [ ] **Step 4: Rodar e ver passar**

Run: `npx prisma generate --schema=prisma/schema.prisma && npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/fotos-ia.schema.spec.ts apps/api/src/app/diagnostico/diagnostico.schema.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add prisma/sql/2026-12-17-fotos-ia-entrega-a.sql prisma/schema.prisma apps/api/src/app/diagnostico/fotos-ia.schema.spec.ts
git commit -m "feat(fotos-ia): colunas da caixa do rosto no cache e da selfie sem prova de vida"
```

---

