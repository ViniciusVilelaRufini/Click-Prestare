# Fotos de rosto melhores — Entrega A (foto boa na origem) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Toda foto de rosto nova sai recortada no rosto e com a luz corrigida quando vai ao terminal, e quem a tira recebe dicas ao vivo no console e no app. No app, a selfie do titular passa por uma prova de vida simples.

**Architecture:**
- **A1 (API).** A foto é avaliada pelo Rekognition **quando é salva** (origem nova `salvar`). A avaliação grava no cache `fotos_avaliacao` a caixa do rosto, o brilho e a marca `recortar = 1`. `normalizarFotoParaTerminal` recebe essa caixa, que vem só do cache, e recorta e clareia a cópia que vai ao terminal, com as constantes do `foto-rosto.ts`.
- **A2 (console).** Detector MediaPipe (WASM servido pelo próprio console) num componente de sobreposição `app-guia-rosto`. Ele é usado na captura pelo terminal, na webcam e no upload dos cadastros.
- **A3 (app).** Tela de câmera própria com `camera` + ML Kit, as mesmas dicas e a prova de vida na selfie do titular. A API grava a marca "sem prova de vida", que só a ficha mostra.

**Tech Stack:** NestJS + Prisma (MySQL 8.4), sharp, AWS Rekognition (sa-east-1), Angular 21 sem zone.js, `@mediapipe/tasks-vision` 1.2.3, Flutter (Dart ≥ 3.4), `camera`, `google_mlkit_face_detection`, Jest, flutter_test.

**Spec:** `docs/superpowers/specs/2026-12-16-fotos-ia-design.md` (seção "Entrega A", "Restrições" e as "chamadas do Claude").

**Raízes dos caminhos:**
- API, console e CRM: relativos a `click-cond-web/`. API em `apps/api/src/app/`, console em `apps/portaria-web/src/app/`.
- App: relativo a `click-cond-app/click-cond-app/`.

**Comandos de teste:**
- **Preparo, uma vez por sessão:** em `click-cond-web/`, rodar `npx prisma generate --schema=prisma/schema.prisma`.
- **API:** `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts <caminhos>` e `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
- **Console:** `npx jest -c apps/portaria-web/jest.config.cts <caminhos>` e `npx nx build portaria-web --skip-nx-cache`.
- **CRM:** `npx jest -c apps/crm-web/jest.config.cts <caminhos>`.
- **App:** `flutter test <arquivos>` e `flutter analyze`, rodados na pasta do app.

## Global Constraints

- **Região.** O Rekognition roda só em sa-east-1 (`REKOGNITION_REGIAO_PADRAO`). Nenhum rosto sai de São Paulo. O detector do console e o do app rodam no aparelho: o quadro não vai à Amazon.
- **Sem IA generativa no rosto.** Recorte e luz valem só na cópia que vai ao terminal. A original em `foto_pessoa` não muda.
- **Recorte.** Escala 2,2 × 2,6, deslocamento 0,1 e lado máximo 800.
- **Luz.** Clarear abaixo de brilho 35, com fator ≤ 1,4. Recorte e luz importam `RECORTE_ESCALA_LARGURA`, `RECORTE_ESCALA_ALTURA`, `RECORTE_DESLOCAMENTO_Y`, `LADO_MAX_RECORTE`, `caixaDoRecorte` e `fatorClarear` de `interfone/foto-rosto.ts`. Nada é copiado.
- **Limite do terminal.** Continua em ≤ 600 × 1200 e ≤ 95 KB (`LIMITE_FOTO_TERMINAL`).
- **Envio ao terminal.** Inclui a sincronização em lote. O envio **só lê o cache**: nunca chama o Rekognition nem espera por ele. Sem caixa no cache, a foto vai como hoje.
- **Sem reenvio em massa.** Só se recorta foto com `recortar = 1` no cache. Essa marca só é gravada por duas vias: a origem `salvar` (foto nova ou trocada) e o Resolver de "rosto com erro"/"rosto pendente" da Saúde. A varredura, a ficha e a "foto na hora" nunca a gravam.
- **Foto já recortada** (do interfone) não é recortada de novo. Se o recorte cobre ≥ 90 % da largura e da altura, ele é pulado.
- **Consentimento.** A avaliação ao salvar só roda com base:
  - morador: aceite vigente, sem a marca `REVOGADO_PELO_OPERADOR`, e ≥ 18 anos ou termo do responsável;
  - visitante, prestador ou pessoa: declaração (`ConsentimentosTerceirosService.autorizouBiometria`).
  - `Funcionarios` não entram.
- **Tetos.** A origem `salvar` tem teto próprio por condomínio por dia: `REKOGNITION_TETO_SALVAR`, padrão **300**. Ela também conta no global `REKOGNITION_TETO_DIA` (3000).
- **Console sem zone.js.** Todo estado que a tela mostra é signal gravado dentro do callback (`setInterval`, `onload`, `subscribe`).
- **Detector do navegador.**
  - Servido pelo próprio console, em `/mediapipe/wasm/` e `/mediapipe/blaze_face_short_range.tflite`, sem CDN.
  - Carregado só quando a câmera abre ou chega um upload.
  - Se falhar, tudo funciona como hoje, sem dica e sem confirmação.
- **Dicas no console e no app.**
  - Uma por vez, nesta ordem: sem rosto → mais de um → chegue mais perto → centralize → olhe para a câmera → falta luz → imagem tremida.
  - Moldura verde quando a foto está boa.
  - Textos: `Não achei um rosto`, `Só uma pessoa na foto`, `Chegue mais perto`, `Centralize o rosto`, `Olhe para a câmera`, `Falta luz`, `Fique parado: imagem tremida`, `Foto boa`.
- **Confirmação.** O botão de capturar ou usar a foto nunca fica desabilitado por causa da dica. Com foto não-boa, ele pergunta exatamente: `A foto pode não funcionar no facial. Usar mesmo assim?`. A "foto na hora" (Rekognition) continua depois da escolha.
- **Prova de vida.**
  - Só na selfie do próprio titular: Perfil > Editar do morador (`edit_morador`) e do síndico (`edit_sindico`).
  - O desafio é sorteado entre "piscar" (olhos fechados → abertos) e "virar" (yaw muda > 15°).
  - A captura é automática no primeiro quadro bom depois do desafio.
- **Foto sem prova de vida** (galeria ou câmera indisponível na selfie do titular): fica marcada em `moradores.foto_sem_prova_vida` e aparece **só** como detalhe na ficha. Não bloqueia e não vira item da Saúde.
- **Produção.**
  - SQL no RDS antes do push.
  - Rotas existentes não mudam de formato; só ganham campos opcionais.
  - O app vai só para o emulador, nada de TestFlight ou Play.
  - O backend Express de dev não muda.
- **Commits.** Mensagem em português, terminando com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **`<img crossorigin>` recusado pelo agente local** (agente antigo ou bloqueio de rede privada do Chrome). O preview ao vivo não pode sumir nem cair para a nuvem por isso. Ele tenta de novo sem `crossorigin` e segue sem dica. Teste na Task 7.
2. **Foto de celular com EXIF orientação 6.** A caixa do cache foi medida na imagem endireitada, e o recorte tem de pegar o rosto, não a parede ao lado. Teste na Task 2.
3. **Editar o cadastro sem trocar a foto** (telefone, unidade, ou reenviar a mesma URL). Nada é marcado para recorte, e o rosto que já está no terminal não muda. Teste na Task 5.
4. **Rekognition lento ou fora do ar, ou teto `salvar` estourado, no momento de salvar.** A resposta HTTP não espera. O rosto vai ao terminal mesmo assim (sem recorte), no máximo depois do prazo. Teste na Task 4.
5. **Celular sem câmera frontal, permissão negada ou ML Kit indisponível.** O app cai no `image_picker` de hoje. Na selfie do titular, a foto vai marcada "sem prova de vida". Teste na Task 11.

---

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
  it('avaliação que nunca termina não segura o sync além de ESPERA_AVALIACAO_SYNC_MS (3000)', async () => {
    jest.useFakeTimers(); // avaliar → new Promise(() => {})
    const p = svc.syncDepoisDeFotoNova('prestador', 9);
    await jest.advanceTimersByTimeAsync(ESPERA_AVALIACAO_SYNC_MS (3000));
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

### Task 10: App — regra das dicas, luz, nitidez e prova de vida (Dart puro)

**Files:**
- Create: `lib/utils/rosto/dica_rosto.dart`
- Create: `lib/utils/rosto/luz_nitidez.dart`
- Create: `lib/utils/rosto/prova_de_vida.dart`
- Test: `test/rosto_dica_test.dart`, `test/rosto_luz_nitidez_test.dart` e `test/rosto_prova_de_vida_test.dart`

**Interfaces:**
- Produces, em `dica_rosto.dart`:
  - `enum DicaRosto { semRosto, maisDeUm, chegueMaisPerto, centralize, olheParaCamera, faltaLuz, tremida, boa }`
  - `const Map<DicaRosto, String> textoDica`, com os mesmos textos do console.
  - `const textoConfirmarFoto = 'A foto pode não funcionar no facial. Usar mesmo assim?'`
  - `class RostoNoQuadro { final double esq, topo, larg, alt; final double? yaw, pitch, olhoEsq, olhoDir; const RostoNoQuadro({...}); }`. São frações do quadro; olhos são a probabilidade de estarem abertos.
  - `class QuadroRosto { final List<RostoNoQuadro> rostos; final double? brilho; final double? nitidez; }`
  - `class LimitesGuiaApp`:
    - `static const areaOutroRosto = 0.02, larguraMin = 0.30, centroXMin = 0.3, centroXMax = 0.7, centroYMin = 0.2, centroYMax = 0.75, poseMaxGraus = 20.0, brilhoMin = 70.0, nitidezMin = 40.0`;
    - `larguraMin` é 0,30 porque na selfie o rosto ocupa mais o quadro que no terminal.
  - `DicaRosto dicaDoQuadro(QuadroRosto q)`, na mesma ordem do console; a pose usa `|yaw|` e `|pitch|`.
- Produces, em `luz_nitidez.dart`: `double brilhoMedio(Uint8List y, int largura, int altura, {int passo = 4})` e `double nitidezLaplaciano(Uint8List y, int largura, int altura, {int passo = 4})`. Recebem o plano Y, ou a luminância do BGRA.
- Produces, em `prova_de_vida.dart`:
  - `enum Desafio { piscar, virar }`
  - `enum EstadoProva { esperandoRosto, emAndamento, cumprida, expirou }`
  - `const olhoFechadoMax = 0.2, olhoAbertoMin = 0.8, viradaMinGraus = 15.0`
  - `const Map<Desafio, String> textoDesafio = { Desafio.piscar: 'Pisque os olhos', Desafio.virar: 'Vire o rosto devagar para o lado' }`
  - `class ProvaDeVida { ProvaDeVida(this.desafio, {this.prazo = const Duration(seconds: 20)}); static Desafio sortear(Random r); EstadoProva alimentar(RostoNoQuadro? rosto, Duration desdeInicio); }`
    - **piscar:** cumpre quando vê um quadro com os dois olhos < 0,2 e depois um com os dois > 0,8;
    - **virar:** o yaw base é o do primeiro quadro com rosto; cumpre quando `|yaw − base| > 15`;
    - depois de `prazo` sem cumprir, `expirou`;
    - uma vez `cumprida`, fica `cumprida`.

- [ ] **Step 1: Escrever os testes que falham**

```dart
test('ordem das dicas', () {
  expect(dicaDoQuadro(QuadroRosto(rostos: [], brilho: 120, nitidez: 100)), DicaRosto.semRosto);
  expect(dicaDoQuadro(q([r(larg: 0.2)])), DicaRosto.chegueMaisPerto);
  expect(dicaDoQuadro(q([r(esq: 0.6)])), DicaRosto.centralize);
  expect(dicaDoQuadro(q([r(yaw: 30)])), DicaRosto.olheParaCamera);
  expect(dicaDoQuadro(q([r()], brilho: 50)), DicaRosto.faltaLuz);
  expect(dicaDoQuadro(q([r()], nitidez: 10)), DicaRosto.tremida);
  expect(dicaDoQuadro(q([r()])), DicaRosto.boa);
  expect(dicaDoQuadro(q([r(larg: 0.2)], brilho: 30)), DicaRosto.chegueMaisPerto);
});
test('textos iguais aos do console', () => expect(textoDica[DicaRosto.faltaLuz], 'Falta luz'));
test('brilho e nitidez', () {
  expect(brilhoMedio(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64), 100);
  expect(nitidezLaplaciano(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64), 0);
  expect(nitidezLaplaciano(tabuleiro(64, 64), 64, 64), greaterThan(40));
});
test('piscar: fechado depois aberto cumpre; só aberto não', () {
  final p = ProvaDeVida(Desafio.piscar);
  expect(p.alimentar(r(olhos: 0.9), ms(0)), EstadoProva.emAndamento);
  expect(p.alimentar(r(olhos: 0.1), ms(300)), EstadoProva.emAndamento);
  expect(p.alimentar(r(olhos: 0.95), ms(600)), EstadoProva.cumprida);
});
test('virar: 10° não cumpre, 16° cumpre');
test('sem rosto → esperandoRosto; 20 s sem cumprir → expirou');
test('sortear usa o Random dado (Random(1) e Random(2) dão desafios definidos)');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `flutter test test/rosto_dica_test.dart test/rosto_luz_nitidez_test.dart test/rosto_prova_de_vida_test.dart`
Expected: FAIL (arquivos ausentes).

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `flutter analyze lib/utils/rosto`.
Expected: PASS, e "No issues found".

- [ ] **Step 5: Commit**

```bash
git add lib/utils/rosto test/rosto_*_test.dart
git commit -m "feat(app): regra das dicas do rosto, luz, nitidez e prova de vida"
```

---

### Task 11: App — tela de câmera do rosto e troca do `getPhoto` nas telas de rosto

**Files:**
- Modify: `pubspec.yaml`. Adicionar `camera` e `google_mlkit_face_detection` com versão **exata** (sem `^`): a estável mais recente compatível com Dart ≥ 3.4, Android `flutter.minSdkVersion` e iOS 16. Conferir no `pubspec.lock`.
- Modify: `android/app/src/main/AndroidManifest.xml`, adicionando `<uses-permission android:name="android.permission.CAMERA"/>`. O `NSCameraUsageDescription` do iOS já existe.
- Create:
  - `lib/utils/rosto/fonte_camera_rosto.dart`, com a interface e a implementação real `FonteCameraMlKit`;
  - `lib/pages/shared/camera_rosto/camera_rosto_page.dart`;
  - `lib/utils/foto_rosto.dart`.
- Modify: `lib/utils/utils.dart`. Extrair o diálogo de `getPhoto` para `Future<String?> escolherOrigemFoto(BuildContext context)`, que devolve 'camera', 'galeria' ou null. `getPhoto` passa a usá-la e não muda de comportamento.
- Modify, telas de rosto:
  - `lib/pages/shared/morador/edit_morador.dart:149` (titular)
  - `lib/pages/sindico/edit_sindico.dart:103` (titular)
  - `lib/pages/shared/morador/new_morador.dart:213` (inclui dependentes)
  - `lib/pages/shared/visitantes/new_visitante.dart:181`
  - `lib/pages/shared/prestador de servico/new_prestador.dart:134`
  - `lib/pages/shared/funcionarios/new_funcionario_1.dart:98`
  - `lib/pages/shared/funcionarios/edit_funcionario.dart:134`
  - `reconhecimento_facial_page.dart` não tira foto: manda para Perfil > Editar, que é o `edit_morador`.
  - Áreas sociais, encomendas, condomínio e signup **não** mudam.
- Modify: `MoradorModel` em `lib/pages/shared/morador/new_morador.dart:671`. Campo `String? provaVida`; o `toJson` só inclui `'prova_vida'` quando não é nulo.
- Test: `test/camera_rosto_page_test.dart`, `test/foto_rosto_test.dart` e `test/morador_model_prova_vida_test.dart`

**Interfaces:**
- Consumes: Task 10 inteira.
- Produces:
  - `abstract class FonteCameraRosto { Future<void> iniciar({required bool frontal}); Stream<QuadroRosto> get quadros; Widget preview(); Future<XFile> capturar(); Future<void> parar(); }`. `iniciar` lança quando não há câmera, permissão ou ML Kit.
  - `FonteCameraMlKit`:
    - `ResolutionPreset.high`; `ImageFormatGroup.nv21` no Android e `bgra8888` no iOS;
    - `FaceDetector` com `enableClassification: true` e `performanceMode: fast`;
    - analisa no máximo 5 quadros por segundo, descartando quadros enquanto o anterior ainda roda;
    - brilho e nitidez saem do plano Y no recorte do rosto, com `luz_nitidez.dart`.
  - `sealed class SaidaCameraRosto`, com `class FotoCapturada extends SaidaCameraRosto { final XFile arquivo; final bool provaDeVidaFeita; }` e `class CameraIndisponivel extends SaidaCameraRosto {}`.
  - `class CameraRostoPage extends StatefulWidget { const CameraRostoPage({super.key, required this.provaDeVida, this.fonte, this.sorteio}); }`. Faz `Navigator.pop` com `SaidaCameraRosto?`, e null quando cancela.
    - A câmera abre na frontal, com botão "Virar câmera".
    - Mostra a dica, a moldura verde quando boa e, com `provaDeVida`, o texto do desafio sorteado.
    - **Com `provaDeVida`:** o botão fica escondido até o desafio ser cumprido. Depois, captura sozinho no primeiro quadro `boa`; se em 5 s nenhum quadro for bom, aparece "Usar esta foto" com `textoConfirmarFoto`. Se o desafio expirar, sorteia outro.
    - **Sem `provaDeVida`:** "Usar esta foto" fica sempre habilitado e confirma quando a dica não é `boa`.
    - Se `iniciar` lançar, faz `pop(CameraIndisponivel())`.
  - `class FotoRosto { final XFile arquivo; final bool provaDeVidaFeita; }`
  - `Future<FotoRosto?> getFotoRosto(BuildContext context, {bool titular = false, Future<String?> Function(BuildContext)? escolher, Future<XFile?> Function(ImageSource)? picker})`. Os dois últimos parâmetros existem para teste.
    - **Galeria:** `pickImage(gallery)` → `FotoRosto(x, provaDeVidaFeita: false)`.
    - **Câmera:** abre `CameraRostoPage(provaDeVida: titular)`.
      - `FotoCapturada` → `FotoRosto`.
      - `CameraIndisponivel` → `pickImage(ImageSource.camera)` (o fallback de hoje) → `FotoRosto(x, provaDeVidaFeita: false)`.
    - Fechar ou cancelar devolve null.
  - **`edit_morador`:** usa `getFotoRosto(context, titular: true)` e passa a mandar `MoradorModel(provaVida: r.provaDeVidaFeita ? 'feita' : 'sem_prova', ...)` **só quando a foto mudou**.
  - **`edit_sindico`:** usa `titular: true` e não manda o campo. A foto do síndico não vai ao facial.
  - **Demais telas:** `titular: false`, usando `.arquivo` no lugar do `XFile` de antes.

- [ ] **Step 1: Escrever os testes que falham**

```dart
// camera_rosto_page_test.dart — FonteFalsa com StreamController<QuadroRosto>, capturar() devolve XFile('x.jpg')
testWidgets('mostra a dica do quadro', (t) async { /* quadro sem rosto → find.text('Não achei um rosto') */ });
testWidgets('titular: botão escondido; desafio cumprido + quadro bom → pop(FotoCapturada(provaDeVidaFeita: true))', (t) async {});
testWidgets('titular: desafio cumprido e 5 s sem quadro bom → "Usar esta foto" pede confirmação');
testWidgets('terceiro: "Usar esta foto" com dica ruim pede textoConfirmarFoto; "Cancelar" não captura');
testWidgets('iniciar lança → pop(CameraIndisponivel)');
// foto_rosto_test.dart
testWidgets('galeria → FotoRosto(provaDeVidaFeita: false)');
testWidgets('câmera indisponível → cai no picker da câmera e provaDeVidaFeita false');
testWidgets('fechar o diálogo → null, sem abrir câmera nem picker');
// morador_model_prova_vida_test.dart
test('toJson só leva prova_vida quando definido', () {
  expect(MoradorModel(nome: 'A').toJson().containsKey('prova_vida'), isFalse);
  expect(MoradorModel(nome: 'A', provaVida: 'sem_prova').toJson()['prova_vida'], 'sem_prova');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `flutter test test/camera_rosto_page_test.dart test/foto_rosto_test.dart test/morador_model_prova_vida_test.dart`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Fazer o `flutter pub add` com as versões exatas e implementar conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: `flutter test` (suíte toda) e `flutter analyze`.
Expected:
- os testes novos PASS;
- nenhuma falha nova (anotar as que já falhavam antes, como `assembleias_list_test.dart`);
- `flutter analyze` sem issues novas.

- [ ] **Step 5: Commit**

```bash
git add pubspec.yaml pubspec.lock android/app/src/main/AndroidManifest.xml lib test
git commit -m "feat(app): câmera do rosto com dicas ao vivo e prova de vida na selfie do titular"
```

---

### Task 12: Verificação, SQL no RDS, publicação e conferência

**Files:** nenhum código novo. Relatório em `docs/operacao/fotos-ia-entrega-a-2026-12-17.md` e memória.

- [ ] **Step 1: Verificação completa no branch `feat/fotos-ia`**

Run, em `click-cond-web/`:
1. `npx prisma generate --schema=prisma/schema.prisma`.
2. `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts apps/api/src/app/facial apps/api/src/app/diagnostico apps/api/src/app/interfone apps/api/src/app/moradores apps/api/src/app/visitantes apps/api/src/app/prestadores apps/api/src/app/auth`.
3. `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
4. `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared apps/portaria-web/src/app/moradores apps/portaria-web/src/app/visitantes apps/portaria-web/src/app/prestadores apps/portaria-web/src/app/dashboard`.
5. `npx nx build portaria-web --skip-nx-cache`.
6. `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/tabs`.

No app: `flutter test` e `flutter analyze`.

Expected: tudo verde, salvo as falhas que já existiam antes. Cada uma é conferida com `git stash` ou no `origin/master` e listada no relatório.

- [ ] **Step 2: Revisão final do branch inteiro** (superpowers:requesting-code-review). Corrigir o que for real antes de publicar.

- [ ] **Step 3: SQL no RDS antes do push**
  1. Abrir o CloudShell no Chrome compartilhado e conferir que a conta é **850401152034** (Prestare, não Volti) antes de qualquer comando.
  2. Subir `prisma/sql/2026-12-17-fotos-ia-entrega-a.sql`.
  3. Rodar `source scripts/ops/tunel-rds.sh` e aplicar o arquivo pelo túnel.
  4. Conferir com o `SELECT` do fim do arquivo: as 8 colunas existem (7 em `fotos_avaliacao` e 1 em `moradores`) com os tipos da Task 1.
  5. Rodar o arquivo uma segunda vez: não dá erro, porque é idempotente.

- [ ] **Step 4: Publicar**
  1. Fazer merge de `feat/fotos-ia` em `master`.
  2. `git push origin master` e, 5 s depois, `git push origin master:main`.
  3. Conferir que o run do `deploy-api.yml` **deste commit** terminou `success` (Verify, health e CORS). Se a fila cancelar, rodar `gh workflow run deploy-api.yml --ref main`.
  4. Esperar o front da `main` ficar verde.

- [ ] **Step 5: Conferência em produção**
  - `GET https://www.prestarecondominios.com.br/mediapipe/blaze_face_short_range.tflite` → 200. O `.wasm` em `/mediapipe/wasm/` também → 200.
  - O chunk do console com "Chegue mais perto" está no ar. Procurar com acento escapado (`\xFA` etc.).
  - No Boa Vista, com morador de teste com aceite:
    1. Trocar a foto no console pela webcam e ver as dicas.
    2. No RDS, a linha de `fotos_avaliacao` desse hash tem `caixa_lida = 1` e `recortar = 1`.
    3. O rosto ficou `synced` no facial.
  - Editar só o telefone de outro morador e conferir que nada mudou no cache (`recortar` igual).
  - Ver o CRM com a origem "Foto salva" no custo do Rekognition.
  - Não reenviar rostos em massa e não mexer em cadastro real.

- [ ] **Step 6: App no emulador (sem lojas)**
  1. Usar o `Voltz_35` com `-gpu host -cores 4` e câmera frontal `webcam0`.
  2. Instalar o APK de debug.
  3. **Em Perfil > Editar:** tirar a selfie. A dica aparece, o desafio aparece e a captura é automática depois do desafio. Salvar. No RDS, `foto_sem_prova_vida` fica NULL.
  4. Repetir pela galeria: `foto_sem_prova_vida` fica igual ao `refFoto` da foto nova. A ficha do morador no console mostra o detalhe, e a Saúde não ganha item.
  5. **Em Novo visitante:** a câmera não pede desafio e "Usar esta foto" confirma quando a dica é ruim.
  6. Negar a permissão de câmera: cai no picker de hoje.

- [ ] **Step 7: Relatório e memória**

Relatório `docs/operacao/fotos-ia-entrega-a-2026-12-17.md` com os commits, o que foi conferido, o que ficou pendente e os limiares a calibrar com fotos reais (`LIMITES_GUIA` e `LimitesGuiaApp`). Atualizar a memória do projeto.

---

## Auto-revisão (feita)

**Cobertura do spec:**

| Requisito | Onde |
|---|---|
| A1: recorte e luz em `normalizarFotoParaTerminal` | Task 2 |
| A1: caixa e brilho no cache | Tasks 1 e 3 |
| A1: origem `salvar` com teto próprio | Task 3 |
| A1: envio só lê o cache | Task 4 |
| A1: avaliação quando a foto é salva | Tasks 4 e 5 |
| A1: sem reenvio em massa | marca `recortar`, Tasks 3 e 5, e Review Focus 3 |
| A1: Resolver de rosto com erro | Task 5 |
| A1: foto de interfone não é recortada de novo | Task 2 |
| A1: original intacta | Task 2, recorte só na cópia |
| A1: consentimento | Task 4 |
| A2: detector servido pelo console, sem CDN, sob demanda e com falha segura | Task 6 |
| A2: dicas em ordem e moldura | Tasks 6 e 7 |
| A2: confirmação | Tasks 7 e 8 |
| A2: `facial-capture` | Task 7 |
| A2: webcam e upload de Moradores, Visitantes/Prestadores, Funcionários (`prestadores-page`) e Liberar | Task 8 |
| A3: tela de câmera com ML Kit | Task 11 |
| A3: mesmas dicas e ordem | Task 10 |
| A3: prova de vida só do titular, piscar ou virar > 15°, ao acaso, captura automática | Tasks 10 e 11 |
| A3: todas as telas de `getPhoto` de rosto | Task 11 |
| A3: galeria marcada em coluna nova, só na ficha | Tasks 1, 9 e 11 |
| A3: emulador | Task 12 |
| Produção: SQL antes do push, main e master, conferência | Task 12 |

O placar do CRM foi incluído porque o spec pede que o custo apareça. Ele entra na Task 3.

**Decisões do Claude neste plano** (o "como", delegado):
- **Marca `recortar` no cache.** É o que separa foto nova de rosto já gravado, porque a varredura e a ficha também passam a guardar a caixa.
- **Avaliação ao salvar antes do sync.** A cadeia em segundo plano do salvamento espera a avaliação, com teto de 3 s (`ESPERA_AVALIACAO_SYNC_MS = 3000`, exportada de facial.service.ts; ruling do controlador: visitante liberado no portão não pode esperar 8 s), e só então dispara o sync. O sync e o envio ao terminal não chamam nem esperam o Rekognition. Sem isso, a primeira gravação sairia sem recorte.
- **`FotoQualidadeModule` próprio,** para o `FacialModule` usar o serviço sem ciclo com o `DiagnosticoModule`.
- **Marca da selfie como `refFoto`.** Fica sem resíduo quando a foto é trocada por outra via.
- **Câmera frontal com botão de virar** nos cadastros de terceiros.
- **Limiares de largura:** 0,15 no console e 0,30 no app.

**Tipos conferidos entre tarefas:**
- `RostoParaRecorte` aparece nas Tasks 2, 3 e 4.
- `TipoFotoFacial`, `avaliarFotoAoSalvar` e `syncDepoisDeFotoNova` aparecem nas Tasks 4 e 5.
- `DicaRosto`, `TEXTO_CONFIRMAR_FOTO`, `confirmarUsoDaFoto`, `dicaDaImagem` e `DETECTOR_ROSTO` aparecem nas Tasks 6, 7 e 8.
- `QuadroRosto`, `RostoNoQuadro` e `textoConfirmarFoto` aparecem nas Tasks 10 e 11.
- `prova_vida` e `foto_sem_prova_vida` aparecem nas Tasks 1, 9 e 11.
