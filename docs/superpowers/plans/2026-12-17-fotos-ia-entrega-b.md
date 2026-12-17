# Fotos de rosto melhores — Entrega B (leitura de documento no cadastro) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O porteiro aperta "Ler documento" ao lado da foto do documento que já tirou, e a IA de visão da etiqueta preenche nome, CPF e nascimento nos campos vazios do cadastro. O mesmo vale para o cadastro de dependente no app.

**Architecture:**
- **API.** Rota nova `POST condominios/:idCondominio/documento/ler` num módulo próprio, `leitura-documento/`. Ela recebe a imagem e devolve só campos validados, com a confiança de cada um. Não grava nada além de uma linha de auditoria sem dados. O caminho até a IA é o mesmo da etiqueta: `IaClient.gerarComFerramentas` com imagem inline, Bedrock sa-east-1 e cota diária em `common/cota-ia.ts`.
- **Console.** Três peças em `shared/`: um serviço HTTP, uma regra pura de "preencher só o vazio" e o botão `app-ler-documento`. Elas são ligadas nas três telas que têm o campo "Foto do Documento": Visitantes/Prestadores (`visitantes-page`, que serve as duas rotas), Moradores e Funcionários (`prestadores-page`, rota `/prestadores/cadastro`).
- **App.** No cadastro de dependente (`NewMorador` com `tipo == 'Membro'`), um botão tira a foto do documento pelo `getPhoto` de hoje, manda à mesma rota e preenche os campos vazios. A foto é descartada depois da leitura.

**Tech Stack:** NestJS + Prisma (MySQL 8.4), Bedrock (Anthropic Messages API) via `IaClient`, Angular 21 sem zone.js, Flutter (Dart ≥ 3.4), Jest, flutter_test.

**Spec:** `docs/superpowers/specs/2026-12-16-fotos-ia-design.md`. Ler a seção "Entrega B" com a decisão do dono de 16/12, os anti-objetivos e as restrições.

**Raízes dos caminhos:**
- API e console: relativos a `click-cond-web/`. API em `apps/api/src/app/`, console em `apps/portaria-web/src/app/`.
- App: relativo a `click-cond-app/click-cond-app/`.

**Comandos de teste:**
- **API:** `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts <caminhos>` e `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
- **Console:** `npx jest -c apps/portaria-web/jest.config.cts <caminhos>` e `npx nx build portaria-web --skip-nx-cache`.
- **App:** `flutter test <arquivos>` e `flutter analyze`, rodados na pasta do app.

**Dependência da Entrega A:**
- Esta entrega começa depois que a A estiver no `feat/fotos-ia`. A Task 8 da A mexe no upload e na webcam das mesmas três telas do console, e a Task 11 troca o `getPhoto` das fotos de **rosto** do `new_morador.dart`.
- Fazer rebase antes de começar. Nenhum nome da A é usado aqui.
- A foto do **documento** no app continua no `getPhoto` (image_picker) de hoje, e não na câmera de rosto da A: documento não passa pelo guia de rosto.

## Global Constraints

- **Região do documento (ruling do controlador, 17/12):** a leitura de documento NÃO usa o perfil `global.` do Bedrock. Usa um modelo de visão com inferência **só em sa-east-1** (on-demand regional), escolhido pelo controlador em 17/12 depois de conferir `aws bedrock list-foundation-models --region sa-east-1 --by-inference-type ON_DEMAND` na conta 850401152034: **`qwen.qwen3-vl-235b-a22b`** (padrão de `DOCUMENTO_MODELO_ID`; alternativas regionais com imagem: google.gemma-3-27b-it, mistral.mistral-large-3-675b-instruct, nvidia.nemotron-nano-12b-v2). Chamada pela Converse API (formato neutro de modelo), não pelo formato Anthropic Messages. O `BedrockClient` ganha opção de modelo por chamada (env `DOCUMENTO_MODELO_ID`); sem modelo regional configurado, a rota responde 503 "Leitura de documento indisponível" e o cadastro segue manual.
- **Decisões do controlador (17/12):** app só lê e descarta a foto do documento do dependente; Funcionários mantém o botão (só nome); inquilino não lê documento de dependente (só proprietário cadastra).

- **A imagem lida** é a foto do documento que a tela já tem: o signal `fotoDocumentoBase64()` no console, ou a foto tirada na hora no app. A leitura não grava cópia nova, não muda `foto_documento` e não muda o armazenamento.
- **Formatos aceitos pela rota:**
  - **(a)** data URL `image/jpeg|jpg|png|webp` em base64, com no máximo 5 MB decodificados, para qualquer papel;
  - **(b)** só para operador, uma URL do nosso bucket (canônica ou assinada) ou uma chave crua que seja o `foto_documento` de um cadastro **do mesmo condomínio** em `moradores`, `pessoas`, `visitantes` ou `prestadores_servico`. O tipo é detectado pelos bytes (jpeg, png ou webp) e o limite é 5 MB.
  - Qualquer outro valor → 400 `Envie a foto do documento como imagem (jpeg, png ou webp).` Acima de 5 MB → 400 `A foto passa de 5 MB.`
- **Papéis:**
  - `isOperador(user)` (porteiro, funcionário ou síndico, no console ou no app) pode;
  - o morador só pode com `id_apartamento` de uma unidade **deste** condomínio em que é **proprietário** em `apartamentos_Users`. A regra é a mesma do `insertFamiliar`: o tipo é normalizado sem acento e em minúsculas para `proprietario`. Fora disso → 403 `Leitura de documento só no cadastro de dependente da sua unidade.`
  - O morador manda só data URL.
- **Região e provedor:**
  - O documento só vai ao Bedrock (`BEDROCK_REGIAO`, padrão sa-east-1).
  - Com `IA_PROVEDOR=gemini` (contingência), ou com a IA não configurada, a rota devolve leitura vazia **sem** chamar a IA e sem consumir cota.
- **Chamada à IA:** `gerarComFerramentas(conteúdo, [], INSTRUCAO_DOCUMENTO, { semThinking: true, maxTokens: 500, signal: AbortSignal.timeout(PRAZO_LEITURA_DOCUMENTO_MS) })`, com `PRAZO_LEITURA_DOCUMENTO_MS = 20000`. Qualquer erro dela → leitura vazia.
- **Teto:**
  - `COTA_DOCUMENTO_CONDOMINIO_DIA = 200` por condomínio por dia, com sobrescrita por `DOCUMENTO_IA_COTA_CONDOMINIO_DIA` e prefixo `documento-ia:cota:condominio:<id>`.
  - A cota é consumida só imediatamente antes de chamar a IA. Estourou → 429 com `MSG_COTA_IA`.
- **Validação dos campos:**
  - CPF: 11 dígitos e `cpfValido` de `common/documento.util.ts`.
  - Nascimento: data real do calendário, anterior a hoje (fuso -03:00) e com idade ≤ 120.
  - Campo inválido vira `null` e some da confiança.
- **Logs e auditoria:**
  - A imagem e os campos lidos nunca vão a log, nem ao `audit_logs`. A rota leva `@SkipAudit()`.
  - Uma linha própria é gravada **depois** de cada chamada à IA, com `acao: 'DOCUMENTO_LIDO'`, `modulo: 'leitura_documento'`, `descricao: 'Leu documento (<RG|CNH|CIN|outro|não legível>)'` e `detalhes: { tipo }`, nada além.
  - Se a auditoria falhar, a resposta não é derrubada.
- **Console, "preencher só o vazio":**
  - Só preenche o campo que está vazio (sem letra nem dígito) e nunca sobrescreve o que o porteiro digitou.
  - Valor diferente do digitado ganha só o aviso de divergência.
  - Todo estado mostrado é signal gravado no callback, porque não há zone.js. O `novo` de cada tela não é signal, então a tela chama `cdr.markForCheck()`.
- **Textos exatos** (console e app):
  - botão: `Ler documento`;
  - enquanto lê: `Lendo documento…`;
  - destaque: `lido do documento — confira`;
  - destaque com confiança baixa: `lido do documento — confira com atenção`;
  - divergência: `o documento diz outro valor — confira`;
  - resumo: `Preenchido do documento: <campos> — confira.`, com os campos nesta ordem e nomes: `nome`, `CPF` (no app, `documento`) e `data de nascimento`;
  - nada a preencher: `Nada a preencher: os campos já estavam preenchidos.`;
  - leitura vazia: `Não consegui ler o documento. Tente outra foto ou preencha à mão.`;
  - 429: `Limite diário de leituras atingido. Preencha à mão.`;
  - outro erro: `Não deu para ler o documento. Preencha à mão.`
- **Produção:**
  - Não há tabela nem coluna nova, e `audit_logs.acao` é VARCHAR(50): **sem SQL**.
  - Push em `master` e `main`.
  - Rotas existentes não mudam.
  - O app vai só para o emulador, nada de TestFlight ou Play.

## Review Focus

1. **O porteiro já digitou um valor diferente do lido** (ex.: CPF com dígito trocado). O campo fica como ele digitou e mostra `o documento diz outro valor — confira`. Testes nas Tasks 4 e 5.
2. **Foto trocada ou removida enquanto a leitura está em andamento.** A resposta velha é descartada e não preenche nada. Teste na Task 4.
3. **Edição de um cadastro existente.** A foto do documento chega como URL assinada do bucket, não como data URL. Ela é lida se for de um cadastro do mesmo condomínio. URL de outro condomínio, ou de outro campo como `foto_pessoa`, dá 400 sem chamar a IA. Teste na Task 2.
4. **Documento de menor no app** (RG sem CPF). O campo "Documento" recebe o RG, e o nascimento preenchido roda a regra de menor (`_isMenor`, termo de biometria). Testes na Task 6.
5. **CPF lido em Visitantes de alguém já cadastrado.** Depois de preencher, a tela roda a mesma conferência do `blur` (`verificarPessoaExistente()`), e o card "já cadastrado" aparece. Teste na Task 5.

---

### Task 1: API — interpretar e validar a resposta da IA (funções puras)

**Files:**
- Create: `apps/api/src/app/leitura-documento/ler-documento.ts`
- Test: `apps/api/src/app/leitura-documento/ler-documento.spec.ts`

**Interfaces:**
- Consumes: `cpfValido(valor: string): boolean` de `common/documento.util.ts`.
- Produces:

```ts
export type TipoDocumento = 'rg' | 'cnh' | 'cin' | 'outro';
export type CampoDocumento = 'nome' | 'cpf' | 'nascimento' | 'rg' | 'orgao_emissor';
export type Confianca = 'alta' | 'baixa';
export interface LeituraDocumento {
  tipo: TipoDocumento | null;
  nome: string | null;
  cpf: string | null;           // 11 dígitos, sem pontuação
  nascimento: string | null;    // AAAA-MM-DD
  rg: string | null;
  orgao_emissor: string | null;
}
export interface RespostaLeituraDocumento {
  leitura: LeituraDocumento;
  confianca: Partial<Record<CampoDocumento, Confianca>>;
}
export const INSTRUCAO_DOCUMENTO: string;
export const PROMPT_DOCUMENTO: string;
export function respostaDocumentoVazia(): RespostaLeituraDocumento;
export function extrairLeituraDocumento(texto: string, hoje?: Date): RespostaLeituraDocumento;
export function normalizarCpfLido(valor: unknown): string | null;
export function normalizarNascimentoLido(valor: unknown, hoje: Date): string | null;
export function normalizarNomeLido(valor: unknown): string | null;
```

- [ ] **Step 1: Escrever os testes que falham**

```ts
const HOJE = new Date('2026-12-17T12:00:00-03:00');
it('JSON puro ou dentro de cerca ``` e lixo vira vazio', () => {
  expect(extrairLeituraDocumento('```json\n{"tipo":"CNH","nome":"Ana Souza"}\n```', HOJE).leitura.tipo).toBe('cnh');
  expect(extrairLeituraDocumento('não sei', HOJE)).toEqual(respostaDocumentoVazia());
});
it('CPF: só dígitos com DV certo', () => {
  expect(normalizarCpfLido('529.982.247-25')).toBe('52998224725');
  expect(normalizarCpfLido('529.982.247-24')).toBeNull();
  expect(normalizarCpfLido('111.111.111-11')).toBeNull();
  expect(normalizarCpfLido(52998224725)).toBe('52998224725');
});
it('nascimento: DD/MM/AAAA ou AAAA-MM-DD, real, passado, idade ≤ 120', () => {
  expect(normalizarNascimentoLido('19/04/1980', HOJE)).toBe('1980-04-19');
  expect(normalizarNascimentoLido('1980-04-19', HOJE)).toBe('1980-04-19');
  expect(normalizarNascimentoLido('31/02/1980', HOJE)).toBeNull();
  expect(normalizarNascimentoLido('18/12/2026', HOJE)).toBeNull();
  expect(normalizarNascimentoLido('01/01/1900', HOJE)).toBeNull();
});
it('nome: CAIXA ALTA vira nome normal com partículas minúsculas; placeholder vira null', () => {
  expect(normalizarNomeLido('MARIA DA SILVA  DOS SANTOS')).toBe('Maria da Silva dos Santos');
  expect(normalizarNomeLido('João de Souza')).toBe('João de Souza');
  expect(normalizarNomeLido('ilegível')).toBeNull();
  expect(normalizarNomeLido('12345')).toBeNull();
});
it('rg e órgão emissor saneados; tipo fora da lista vira outro', () => {
  const r = extrairLeituraDocumento('{"tipo":"passaporte","rg":"12.345.678-9","orgao_emissor":"ssp/sp"}', HOJE);
  expect(r.leitura).toMatchObject({ tipo: 'outro', rg: '12.345.678-9', orgao_emissor: 'SSP/SP' });
});
it('confiança: alta por padrão, baixa nas chaves de "duvidas", e só para campos válidos', () => {
  const r = extrairLeituraDocumento('{"nome":"Ana Souza","cpf":"52998224725","nascimento":"31/02/1990","duvidas":["cpf","nascimento"]}', HOJE);
  expect(r.confianca).toEqual({ nome: 'alta', cpf: 'baixa' });
  expect(r.leitura.nascimento).toBeNull();
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/leitura-documento/ler-documento.spec.ts`
Expected: FAIL (módulo `./ler-documento` não existe).

- [ ] **Step 3: Implementar `ler-documento.ts`**

O parse do JSON segue o `extrairLeitura` de `encomendas/ler-etiqueta.ts`: tenta a cerca, depois o `JSON.parse` e por último o trecho entre `{` e `}`. Ele trata como ausentes os mesmos valores de placeholder.

Regras de cada campo:
- `rg`: `[0-9A-Za-z./ -]`, no máximo 20 caracteres e com pelo menos um dígito.
- `orgao_emissor`: em maiúsculas, no máximo 15 caracteres, com letras, `/` e `-`.
- `nome`: espaços colapsados, de 3 a 120 caracteres e com pelo menos duas letras. Só quando o nome vem todo em maiúsculas, ele é convertido para nome normal, com `da`, `das`, `de`, `do`, `dos` e `e` em minúsculas.
- `tipo`: `null` se nenhum outro campo foi lido.

Texto fixo dos prompts:

```ts
export const INSTRUCAO_DOCUMENTO =
  'Você lê documentos de identidade brasileiros (RG, CNH, CIN) para o cadastro da portaria de um condomínio. ' +
  'Responda somente com JSON. Nunca invente: campo que não dá para ler com certeza vai como null.';
export const PROMPT_DOCUMENTO =
  'Leia o documento de identidade na foto. Responda APENAS um JSON com as chaves: ' +
  'tipo ("RG", "CNH", "CIN" ou "outro"), nome (nome completo do titular, nunca o da mãe ou do pai), ' +
  'cpf (só os 11 dígitos), nascimento (DD/MM/AAAA), rg (número do registro geral), ' +
  'orgao_emissor (ex.: "SSP/SP"), duvidas (lista das chaves que você leu com dúvida). Campo ausente ou ilegível: null.';
```

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/leitura-documento/ler-documento.ts apps/api/src/app/leitura-documento/ler-documento.spec.ts
git commit -m "feat(leitura-documento): interpreta e valida a leitura do RG/CNH/CIN"
```

---

### Task 2: API — serviço da leitura (papéis, imagem, cota, IA, auditoria)

**Files:**
- Create: `apps/api/src/app/leitura-documento/leitura-documento.service.ts`
- Modify: `apps/api/src/app/common/cota-ia.ts`, para a constante nova
- Modify: `apps/api/src/app/chat-ia/ia.client.ts`, para o getter `provedorAtual`
- Modify: `apps/api/src/app/auditoria/auditoria.service.ts`, para incluir `'DOCUMENTO_LIDO'` em `AuditoriaAcao`
- Test: `apps/api/src/app/leitura-documento/leitura-documento.service.spec.ts`

**Interfaces:**
- Consumes:
  - da Task 1: `extrairLeituraDocumento`, `respostaDocumentoVazia`, `INSTRUCAO_DOCUMENTO`, `PROMPT_DOCUMENTO` e `RespostaLeituraDocumento`;
  - `consumirCotaDiaria` e `limiteCota` de `common/cota-ia.ts`;
  - `isOperador` de `auth/tenant.util.ts`;
  - `idUsuarioDoToken` e `autorDoToken` de `auth/usuario-do-token.util.ts`;
  - `StorageService.isDataUrl`, `chaveDoArquivo`, `normalizarUrl` e `lerArquivoBytes`.
- Produces:

```ts
// common/cota-ia.ts
/** Leituras de documento por condomínio por dia. Sobrescreve: DOCUMENTO_IA_COTA_CONDOMINIO_DIA. */
export const COTA_DOCUMENTO_CONDOMINIO_DIA = 200;
// chat-ia/ia.client.ts
get provedorAtual(): 'bedrock' | 'gemini';
// leitura-documento.service.ts
export const PRAZO_LEITURA_DOCUMENTO_MS = 20000;
export const LIMITE_IMAGEM_DOCUMENTO = 5 * 1024 * 1024;
@Injectable()
export class LeituraDocumentoService {
  constructor(prisma: PrismaService, storage: StorageService, auditoria: AuditoriaService,
              tenant: TenantAccessService, @Optional() ia?: IaClient);
  ler(idCondominio: number, user: JwtPayload,
      body: { imagem?: unknown; id_apartamento?: unknown }): Promise<RespostaLeituraDocumento>;
  /** true se `chave` é o foto_documento de algum cadastro deste condomínio (4 tabelas). */
  fotoDocumentoDoCondominio(idCondominio: number, chave: string): Promise<boolean>;
}
```

A ordem dentro de `ler` é fixa:
1. `tenant.assertCondominio`;
2. papel (operador, ou morador proprietário de `id_apartamento` neste condomínio);
3. imagem (data URL, ou URL/chave do bucket só para operador, com `fotoDocumentoDoCondominio` e depois `lerArquivoBytes(valor, LIMITE_IMAGEM_DOCUMENTO)`);
4. sem IA, ou `provedorAtual === 'gemini'` → `respostaDocumentoVazia()`;
5. `consumirCotaDiaria`;
6. IA dentro de `try`, com `catch` → vazia e log só de `e?.name`;
7. auditoria com `.catch(() => undefined)`.

- [ ] **Step 1: Escrever os testes que falham**

Montar com o padrão de `encomendas/ler-etiqueta.spec.ts` (fakes de `prisma`, `tenant`, `ia` e `storage`; o bloco de cota copia o `describe('… cota diária por condomínio')` de lá).

```ts
const img = 'data:image/jpeg;base64,/9j/AAAA';
const operador: any = { sub: 1, id_condominio: 1, typeAccess: 'portaria' };
const morador: any = { sub: 7, user: { id: 7, typeAccess: 'morador' } };
const ok = '{"tipo":"RG","nome":"ANA SOUZA","cpf":"52998224725","nascimento":"19/04/1980"}';

it('operador com data URL: chama a IA uma vez, sem thinking e com prazo, e devolve campos validados', async () => {
  const r = await svc.ler(1, operador, { imagem: img });
  expect(r.leitura).toMatchObject({ tipo: 'rg', nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' });
  const [conteudo, ferramentas, instrucao, opcoes] = ia.gerarComFerramentas.mock.calls[0];
  expect(conteudo[0].parts[1].inlineData).toEqual({ mimeType: 'image/jpeg', data: '/9j/AAAA' });
  expect(ferramentas).toEqual([]);
  expect(instrucao).toBe(INSTRUCAO_DOCUMENTO);
  expect(opcoes).toMatchObject({ semThinking: true, maxTokens: 500 });
  expect(opcoes.signal).toBeInstanceOf(AbortSignal);
});
it('morador proprietário da unidade deste condomínio: pode; sem id_apartamento, inquilino ou unidade de outro condomínio: 403 sem IA', async () => { /* 4 casos */ });
it('morador mandando URL do bucket: 400 sem IA', async () => { /* … */ });
it('operador com URL assinada do foto_documento de um cadastro deste condomínio: lê do bucket', async () => {
  storage.lerArquivoBytes.mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  await svc.ler(1, operador, { imagem: 'https://bucket.s3.sa-east-1.amazonaws.com/visitantes/a.jpg?X-Amz-Signature=x' });
  expect(storage.lerArquivoBytes).toHaveBeenCalledWith(expect.any(String), LIMITE_IMAGEM_DOCUMENTO);
  expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
});
it('URL do bucket que não é foto_documento deste condomínio (outro condomínio, foto_pessoa): 400 sem ler o bucket', async () => { /* … */ });
it('data URL de text/plain, ou acima de 5 MB: 400', async () => { /* … */ });
it('IA_PROVEDOR=gemini ou IA não configurada: vazia, sem cota e sem IA', async () => { /* … */ });
it('cota estourada: 429 e a IA não é chamada', async () => { /* DOCUMENTO_IA_COTA_CONDOMINIO_DIA=1, segunda leitura */ });
it('erro da IA: vazia; o log não contém a imagem nem o nome lido', async () => {
  const warn = jest.spyOn(Logger.prototype, 'warn');
  // IA lança Error(`falhou ${img} ANA SOUZA`)
  expect(await svc.ler(1, operador, { imagem: img })).toEqual(respostaDocumentoVazia());
  for (const c of warn.mock.calls) expect(String(c[0])).not.toMatch(/9j\/AAAA|ANA SOUZA/);
});
it('auditoria: DOCUMENTO_LIDO com detalhes só { tipo }, sem nome nem CPF; falha da auditoria não derruba', async () => {
  await svc.ler(1, operador, { imagem: img });
  const reg = auditoria.registrar.mock.calls[0][0];
  expect(reg).toMatchObject({ acao: 'DOCUMENTO_LIDO', modulo: 'leitura_documento', descricao: 'Leu documento (RG)', detalhes: { tipo: 'rg' } });
  expect(JSON.stringify(reg)).not.toMatch(/Ana|52998224725|1980/);
});
it('tenant proibido propaga antes de tudo', async () => { /* ForbiddenException, IA e prisma não chamados */ });
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/leitura-documento/leitura-documento.service.spec.ts`
Expected: FAIL (`LeituraDocumentoService` não existe).

- [ ] **Step 3: Implementar**

- **Serviço.** Seguir a ordem descrita em Interfaces. O `EstadoCompartilhado` é criado no construtor, como no `EncomendasService`.
- **`fotoDocumentoDoCondominio`.** Faz `count` em `moradores`, `pessoas`, `visitantes` e `prestadores_servico`, com `where: { id_condominio, foto_documento: { in: [storage.normalizarUrl(valor), chave] } }`.
- **A chave** é `storage.chaveDoArquivo(valor)` ou, para um valor sem esquema (`/^[\w./-]+$/`, sem `data:`), o próprio valor. O resto dá 400.
- **`provedorAtual`.** Lê `IA_PROVEDOR` exatamente como o getter privado `provedor`.
- **Descrição da auditoria.** O tipo `null` vira `não legível`.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `apps/api/src/app/common/cota-ia.spec.ts` e `apps/api/src/app/encomendas/ler-etiqueta.spec.ts`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/leitura-documento/leitura-documento.service.ts apps/api/src/app/leitura-documento/leitura-documento.service.spec.ts apps/api/src/app/common/cota-ia.ts apps/api/src/app/chat-ia/ia.client.ts apps/api/src/app/auditoria/auditoria.service.ts
git commit -m "feat(leitura-documento): serviço com papéis, cota de 200/dia e auditoria sem dados"
```

---

### Task 3: API — rota, módulo, corpo grande e rótulos da auditoria

**Files:**
- Create: `apps/api/src/app/leitura-documento/leitura-documento.controller.ts` e `apps/api/src/app/leitura-documento/leitura-documento.module.ts`
- Modify: `apps/api/src/app/app.module.ts`, para importar `LeituraDocumentoModule`
- Modify: `apps/api/src/app/common/limite-corpo.ts`, para incluir `documento` na segunda regex de `ROTAS_UPLOAD`
- Modify: `apps/api/src/app/relatorios/auditoria-rotulos.util.ts`, com `DOCUMENTO_LIDO: 'Documento lido pela IA'` e `leitura_documento: 'Leitura de documento'`
- Test: `apps/api/src/app/leitura-documento/leitura-documento.controller.spec.ts`. Modify: `apps/api/src/app/common/limite-corpo.spec.ts` e `apps/api/src/app/relatorios/auditoria-rotulos.util.spec.ts`

**Interfaces:**
- Consumes: `LeituraDocumentoService.ler` (Task 2).
- Produces: `POST /api/condominios/:idCondominio/documento/ler`.
  - Corpo: `{ imagem: string; id_apartamento?: number }`.
  - 200 → `RespostaLeituraDocumento`.
  - Controller `@Controller('condominios/:idCondominio/documento')`, método `ler(@Param('idCondominio', ParseIntPipe) id, @Body() body, @ReqUser() user)` com `@SkipAudit()`, `@Post('ler')` e `@HttpCode(200)`.
  - O módulo provê `LeituraDocumentoService`, `IaClient`, `BedrockClient` e `GeminiClient`, como o `EncomendasModule`.

- [ ] **Step 1: Escrever os testes que falham**

```ts
it('POST ler está marcado com @SkipAudit (o corpo traz a imagem)', () => {
  expect(Reflect.getMetadata(SKIP_AUDIT_KEY, LeituraDocumentoController.prototype.ler)).toBe(true);
});
it('repassa id, corpo e usuário ao serviço', async () => { /* fake do serviço */ });
// limite-corpo.spec.ts
it('leitura de documento com token válido cai na faixa de upload', () => {
  expect(faixaDoCorpo(req('POST', '/api/condominios/12/documento/ler', tokenValido), SEGREDO)).toBe(LIMITE_UPLOAD);
});
// auditoria-rotulos.util.spec.ts
it('DOCUMENTO_LIDO e leitura_documento têm rótulo', () => {
  expect(rotuloAcaoAuditoria('DOCUMENTO_LIDO')).toBe('Documento lido pela IA');
  expect(rotuloModuloAuditoria('leitura_documento')).toBe('Leitura de documento');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/leitura-documento apps/api/src/app/common/limite-corpo.spec.ts apps/api/src/app/relatorios/auditoria-rotulos.util.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar o controller, o módulo, o `app.module`, a regex e os rótulos.**

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
Expected: PASS e tsc sem erros.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/leitura-documento apps/api/src/app/app.module.ts apps/api/src/app/common/limite-corpo.ts apps/api/src/app/common/limite-corpo.spec.ts apps/api/src/app/relatorios/auditoria-rotulos.util.ts apps/api/src/app/relatorios/auditoria-rotulos.util.spec.ts
git commit -m "feat(leitura-documento): rota POST condominios/:id/documento/ler fora do log automático"
```

---

### Task 4: Console — serviço, regra "preencher só o vazio" e botão `app-ler-documento`

**Files:**
- Create: `apps/portaria-web/src/app/shared/leitura-documento.util.ts`, `apps/portaria-web/src/app/shared/ler-documento.service.ts` e `apps/portaria-web/src/app/shared/ler-documento.component.ts`
- Test: `apps/portaria-web/src/app/shared/leitura-documento.util.spec.ts` e `apps/portaria-web/src/app/shared/ler-documento.component.spec.ts`

**Interfaces:**
- Consumes: o formato `RespostaLeituraDocumento` da Task 3, espelhado como tipo no console.
- Produces:

```ts
// leitura-documento.util.ts
export type CampoForm = 'nome' | 'documento' | 'nascimento';
export interface RespostaLeituraDocumento { leitura: { tipo: string | null; nome: string | null; cpf: string | null;
  nascimento: string | null; rg: string | null; orgao_emissor: string | null }; confianca: Partial<Record<string, 'alta' | 'baixa'>>; }
export interface ResultadoLeitura {
  valores: Partial<Record<CampoForm, string>>;  // documento = '000.000.000-00'; nascimento = 'DD/MM/AAAA'
  preenchidos: CampoForm[]; divergentes: CampoForm[]; baixaConfianca: CampoForm[];
}
export function leituraVazia(r: RespostaLeituraDocumento): boolean;
export function aplicarLeituraDocumento(atuais: Partial<Record<CampoForm, string | null | undefined>>,
  campos: readonly CampoForm[], r: RespostaLeituraDocumento): ResultadoLeitura;
export function resumoLeitura(res: ResultadoLeitura): string;
// ler-documento.service.ts
export const LER_DOCUMENTO_TIMEOUT_MS = 25000;
@Injectable({ providedIn: 'root' }) export class LerDocumentoApi {
  ler(imagem: string): Observable<RespostaLeituraDocumento>; // POST `${API_BASE}/condominios/${cid}/documento/ler`
}
// ler-documento.component.ts — standalone, selector 'app-ler-documento'
readonly imagem = input<string | null>(null);
readonly lido = output<RespostaLeituraDocumento>();
readonly lendo = signal(false);
readonly aviso = signal<string | null>(null);
```

- **`documento` ← `cpf`.** Os campos do console aceitam só CPF/CNPJ (`appMask`). O RG não entra.
- **Campo vazio** é o que não tem letra nem dígito.
- **Divergência.** O documento é comparado pelos dígitos, o nome sem acento e sem diferença de caixa, e a data pelo valor.
- **Botão.** `[data-testid="btn-ler-documento"]` só aparece com `imagem()` preenchida.
- **Mensagens.** Ficam em `[data-testid="aviso-ler-documento"]`. O componente não emite `lido` quando a leitura vem vazia.

- [ ] **Step 1: Escrever os testes que falham**

```ts
const r = (l: object, c = {}) => ({ leitura: { tipo: 'rg', nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null, ...l }, confianca: c });
it('preenche só o vazio e formata', () => {
  const res = aplicarLeituraDocumento({ nome: '', documento: '___.___.___-__', nascimento: '' }, ['nome', 'documento', 'nascimento'],
    r({ nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' }, { nome: 'alta', cpf: 'baixa', nascimento: 'alta' }));
  expect(res.valores).toEqual({ nome: 'Ana Souza', documento: '529.982.247-25', nascimento: '19/04/1980' });
  expect(res.preenchidos).toEqual(['nome', 'documento', 'nascimento']);
  expect(res.baixaConfianca).toEqual(['documento']);
});
it('nunca sobrescreve; valor diferente vira divergente; igual não', () => {
  const res = aplicarLeituraDocumento({ nome: 'ANA souza', documento: '529.982.247-26' }, ['nome', 'documento'], r({ nome: 'Ana Souza', cpf: '52998224725' }));
  expect(res.valores).toEqual({});
  expect(res.divergentes).toEqual(['documento']);
});
it('só os campos pedidos pela tela', () => {
  expect(aplicarLeituraDocumento({}, ['nome'], r({ nome: 'Ana', cpf: '52998224725' })).valores).toEqual({ nome: 'Ana' });
});
it('resumo', () => {
  expect(resumoLeitura({ valores: {}, preenchidos: ['nome', 'documento'], divergentes: [], baixaConfianca: [] }))
    .toBe('Preenchido do documento: nome, CPF — confira.');
  expect(resumoLeitura({ valores: {}, preenchidos: [], divergentes: [], baixaConfianca: [] }))
    .toBe('Nada a preencher: os campos já estavam preenchidos.');
});
// componente, zoneless (provideZonelessChangeDetection) + HttpTestingController
it('sem imagem não mostra o botão; com imagem mostra "Ler documento"', …);
it('clicar: "Lendo documento…" e botão desabilitado; resposta emite lido', …);
it('imagem trocada durante a leitura: resposta velha não emite nem mexe em lendo da nova', …);
it('429 → "Limite diário de leituras atingido. Preencha à mão."; 500/timeout → "Não deu para ler o documento. Preencha à mão."', …);
it('leitura vazia → não emite e mostra "Não consegui ler o documento. Tente outra foto ou preencha à mão."', …);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared/leitura-documento.util.spec.ts apps/portaria-web/src/app/shared/ler-documento.component.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar as três peças**

- **Base do serviço.** Segue o `EncomendasApi`, com `auth.porteiroInfo()?.id_condominio` e `timeout(LER_DOCUMENTO_TIMEOUT_MS)`.
- **Componente.** Guarda a imagem do clique e compara com `imagem()` no `next` e no `error`. Grava os signals dentro do `subscribe`.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/portaria-web/src/app/shared/leitura-documento.util.ts apps/portaria-web/src/app/shared/leitura-documento.util.spec.ts apps/portaria-web/src/app/shared/ler-documento.service.ts apps/portaria-web/src/app/shared/ler-documento.component.ts apps/portaria-web/src/app/shared/ler-documento.component.spec.ts
git commit -m "feat(console): botão Ler documento e regra de preencher só o vazio"
```

---

### Task 5: Console — botão nas telas de Visitantes/Prestadores, Moradores e Funcionários

**Files:**
- Modify: `apps/portaria-web/src/app/visitantes/visitantes-page.component.ts` e `.html` (bloco "Foto do Documento (RG / CPF)", ~723; campo doc, ~360)
- Modify: `apps/portaria-web/src/app/moradores/moradores-page.component.ts` e `.html` (bloco ~464; documento ~171; nascimento ~267)
- Modify: `apps/portaria-web/src/app/prestadores/prestadores-page.component.ts` e `.html` (bloco ~321; nome ~100)
- Modify: `apps/portaria-web/src/app/relatorios/relatorios-page.component.ts`, com `DOCUMENTO_LIDO` nos mapas de cor (~532) e de rótulo (~577) como `'Documento lido pela IA'`
- Test: `apps/portaria-web/src/app/visitantes/visitantes-page.ler-documento.spec.ts`, `apps/portaria-web/src/app/moradores/moradores-page.ler-documento.spec.ts` e `apps/portaria-web/src/app/prestadores/prestadores-page.ler-documento.spec.ts`

**Interfaces:**
- Consumes (da Task 4): `LerDocumentoComponent` (`[imagem]`, `(lido)`), `aplicarLeituraDocumento`, `resumoLeitura` e `CampoForm`.
- Produces, em cada tela:
  - `readonly camposLidos = signal<ReadonlySet<CampoForm>>(new Set())`;
  - `readonly camposBaixa = signal<ReadonlySet<CampoForm>>(new Set())`;
  - `readonly camposDivergentes = signal<ReadonlySet<CampoForm>>(new Set())`;
  - `readonly resumoDocumento = signal<string | null>(null)`;
  - `aoLerDocumento(r: RespostaLeituraDocumento): void`.
  - Abaixo de cada campo:
    - `[data-testid="lido-doc-<campo>"]` com o texto de destaque (ou o de confiança baixa);
    - `[data-testid="diverge-doc-<campo>"]` com o texto de divergência;
    - o resumo em `[data-testid="resumo-ler-documento"]`.
  - Campo preenchido recebe a borda `var(--signal-warning)`.
  - Os sets e o resumo são zerados no reset do formulário. Cada campo sai do set quando é editado (`ngModelChange`).

| Tela | `campos` | Particularidade |
|---|---|---|
| Visitantes/Prestadores | `['nome', 'documento']` (documento → `novo.doc_identificacao`) | Botão escondido no modo "nova visita" (`novaVisitaPara()`), em que o doc é somente leitura. Se preencheu documento, chamar `verificarPessoaExistente()`. |
| Moradores | `['nome', 'documento', 'nascimento']` | O nascimento é gravado em `dataNascimentoMasked` e passa por `onDataNascimentoMaskedChange(valor)`, que roda a regra de menor. |
| Funcionários (`prestadores-page`) | `['nome']` | A tela não tem CPF nem nascimento. |

- [ ] **Step 1: Escrever os testes que falham** (zoneless, como `moradores-page.zoneless-editar.spec.ts`; o `lido` é disparado via `By.directive(LerDocumentoComponent)`)

```ts
// visitantes
it('preenche nome e CPF vazios, destaca e roda a conferência de pessoa existente', async () => {
  const spy = jest.spyOn(comp, 'verificarPessoaExistente');
  emitirLido(r({ nome: 'Ana Souza', cpf: '52998224725' }));
  fixture.detectChanges(); await fixture.whenStable();
  expect(input('[data-campo="doc"]').value).toBe('529.982.247-25');
  expect(el.querySelector('[data-testid="lido-doc-documento"]')?.textContent?.trim()).toBe('lido do documento — confira');
  expect(spy).toHaveBeenCalled();
});
it('nome digitado diferente: mantém o digitado e mostra a divergência', …);
it('modo nova visita: sem botão', …);
it('rota de Prestadores (data.modo = prestador): mesmo botão', …);
// moradores
it('nascimento lido de menor passa pela regra de menor', async () => {
  const spy = jest.spyOn(comp, 'onDataNascimentoMaskedChange');
  emitirLido(r({ nascimento: '2015-03-10' }));
  expect(spy).toHaveBeenCalledWith('10/03/2015');
});
it('editar morador com tudo preenchido: resumo "Nada a preencher…", nada muda', …);
// prestadores (Funcionários)
it('preenche só o nome', …);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/visitantes/visitantes-page.ler-documento.spec.ts apps/portaria-web/src/app/moradores/moradores-page.ler-documento.spec.ts apps/portaria-web/src/app/prestadores/prestadores-page.ler-documento.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar nas três telas e nos mapas do relatório**

O `<app-ler-documento [imagem]="fotoDocumentoBase64()" (lido)="aoLerDocumento($event)">` entra junto dos botões "Tirar Foto"/"Upload" do bloco da foto do documento. O `aoLerDocumento` grava os valores em `novo`, os signals e o resumo, e então chama `cdr.markForCheck()`.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais as specs existentes das três pastas (`visitantes`, `moradores`, `prestadores`) e `relatorios`. Depois, `npx nx build portaria-web --skip-nx-cache`.
Expected: PASS e build ok.

- [ ] **Step 5: Commit**

```bash
git add apps/portaria-web/src/app/visitantes apps/portaria-web/src/app/moradores apps/portaria-web/src/app/prestadores apps/portaria-web/src/app/relatorios/relatorios-page.component.ts
git commit -m "feat(console): Ler documento em Visitantes, Prestadores, Moradores e Funcionários"
```

---

### Task 6: App — Ler documento no cadastro de dependente

**Files:**
- Create: `lib/utils/leitura_documento.dart`, `lib/controllers/controller_documento.dart` e `lib/widgets/ler_documento_botao.dart`
- Modify: `lib/pages/shared/morador/new_morador.dart`, com o botão acima de "Nome" quando `widget.tipo == 'Membro'` e as linhas de destaque abaixo dos campos
- Test: `test/leitura_documento_test.dart`, `test/controller_documento_test.dart` e `test/ler_documento_botao_test.dart`

**Interfaces:**
- Consumes: a rota da Task 3, com corpo `{ "imagem": <data URL>, "id_apartamento": <int de widget.id_apto> }`; `getPhoto(context)` e `convertToBase64(file, 'image/jpeg')` de `lib/utils/utils.dart`; `ApiClient.post` e `ApiConfig.buildUri`.
- Produces:

```dart
// leitura_documento.dart
class LeituraDocumento {
  final String? tipo, nome, cpf, nascimento, rg, orgaoEmissor; // nascimento AAAA-MM-DD
  final Map<String, String> confianca;
  factory LeituraDocumento.fromJson(Map<String, dynamic> j); // lê {leitura, confianca}
  bool get vazia;
}
class PreenchimentoDocumento {
  final String? nome, documento, nascimento; // nascimento dd/MM/yyyy
  final Set<String> preenchidos, divergentes, baixaConfianca; // 'nome' | 'documento' | 'nascimento'
}
PreenchimentoDocumento aplicarLeituraDocumento({required String nomeAtual, required String documentoAtual,
  required String nascimentoAtual, required LeituraDocumento leitura});
String resumoLeituraDocumento(PreenchimentoDocumento p);
// controller_documento.dart
Future<({LeituraDocumento? leitura, String? erro})> apiLerDocumento({required String imagemDataUrl, required String idApto});
// ler_documento_botao.dart
class LerDocumentoBotao extends StatefulWidget {
  const LerDocumentoBotao({super.key, required this.escolherFoto, required this.ler, required this.aoLer});
  final Future<String?> Function() escolherFoto;  // devolve data URL ou null (cancelou)
  final Future<({LeituraDocumento? leitura, String? erro})> Function(String dataUrl) ler;
  final void Function(LeituraDocumento) aoLer;
}
```

- **Documento.** `documento` ← `cpf`, ou, sem CPF, ← `rg` só com letras e dígitos. O campo do app aceita `[a-zA-Z0-9]` (RG, CPF ou Certidão).
- **Resumo.** Usa `documento` no lugar de `CPF`.
- **Erros.** 429 → o texto de 429; outros → o texto de erro genérico.
- **Botão.** `Key('btn-ler-documento')`, com textos e mensagens iguais aos do console. Não chama `aoLer` com leitura vazia.
- **Na página:**
  - o nascimento preenchido passa por `_onDataNascimentoChanged(texto)`;
  - os destaques usam `Key('lido-doc-<campo>')` e `Key('diverge-doc-<campo>')`;
  - a foto do documento nunca vai para `imageFile`, que é a foto de rosto, e é descartada depois da leitura.

- [ ] **Step 1: Escrever os testes que falham**

```dart
test('preenche só o vazio; RG quando não há CPF; data em dd/MM/yyyy', () {
  final l = LeituraDocumento.fromJson({'leitura': {'tipo': 'rg', 'nome': 'Lia Souza', 'cpf': null, 'nascimento': '2015-03-10',
    'rg': '12.345.678-9', 'orgao_emissor': 'SSP/SP'}, 'confianca': {'nome': 'alta', 'rg': 'baixa'}});
  final p = aplicarLeituraDocumento(nomeAtual: '', documentoAtual: '', nascimentoAtual: '', leitura: l);
  expect(p.documento, '123456789');
  expect(p.nascimento, '10/03/2015');
  expect(p.preenchidos, {'nome', 'documento', 'nascimento'});
});
test('nunca sobrescreve; diferente vira divergente', () { /* nomeAtual: 'Outra Pessoa' → nome null, divergentes {'nome'} */ });
test('resumo', () { expect(resumoLeituraDocumento(p), 'Preenchido do documento: nome, documento, data de nascimento — confira.'); });
test('apiLerDocumento: manda imagem e id_apartamento; 429 vira a mensagem do limite', () async {
  ApiClient.client = MockClient((req) async {
    expect(jsonDecode(req.body), {'imagem': 'data:image/jpeg;base64,AA', 'id_apartamento': 12});
    expect(req.url.path, endsWith('/documento/ler'));
    return http.Response('{"message":"x"}', 429);
  });
  expect((await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '12')).erro,
      'Limite diário de leituras atingido. Preencha à mão.');
});
testWidgets('botão: Lendo documento… enquanto espera; leitura vazia mostra aviso e não chama aoLer', …);
testWidgets('cancelar a foto não chama ler', …);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `flutter test test/leitura_documento_test.dart test/controller_documento_test.dart test/ler_documento_botao_test.dart`
Expected: FAIL.

- [ ] **Step 3: Implementar as três peças e ligar no `new_morador.dart`**

O `escolherFoto` da página é `getPhoto(context)` seguido de `convertToBase64(file, 'image/jpeg')`. O `id_condominio` da URL vem de `Singleton.instance.id_condominio`.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `flutter test test/foto_cadastro_morador_test.dart` e `flutter analyze`.
Expected: PASS e analyze sem problemas novos.

- [ ] **Step 5: Commit** (no repositório do app)

```bash
git add lib/utils/leitura_documento.dart lib/controllers/controller_documento.dart lib/widgets/ler_documento_botao.dart lib/pages/shared/morador/new_morador.dart test/leitura_documento_test.dart test/controller_documento_test.dart test/ler_documento_botao_test.dart
git commit -m "feat(app): Ler documento no cadastro de dependente"
```

---

### Task 7: Verificação, publicação e conferência em produção (só leitura)

**Files:** nenhum código novo.

- [ ] **Step 1: Verificação completa no `feat/fotos-ia`**

Run, em `click-cond-web/`:
1. `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts apps/api/src/app/leitura-documento apps/api/src/app/common apps/api/src/app/chat-ia apps/api/src/app/encomendas apps/api/src/app/relatorios apps/api/src/app/auditoria`.
2. `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
3. `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared apps/portaria-web/src/app/visitantes apps/portaria-web/src/app/moradores apps/portaria-web/src/app/prestadores apps/portaria-web/src/app/relatorios`.
4. `npx nx build portaria-web --skip-nx-cache`.

No app: `flutter test` e `flutter analyze`.

Expected: tudo verde, salvo falhas que já existiam. Cada uma é conferida com `git stash` ou no `origin/master` e listada na resposta final.

- [ ] **Step 2: Revisão final do branch inteiro** (superpowers:requesting-code-review). Corrigir o que for real antes de publicar.

- [ ] **Step 3: Publicar (sem SQL)**
  1. Fazer merge de `feat/fotos-ia` em `master`.
  2. `git push origin master` e, 5 s depois, `git push origin master:main`.
  3. Conferir que o run do `deploy-api.yml` **deste commit** terminou `success` (Verify, health e CORS). Se a fila cancelar, rodar `gh workflow run deploy-api.yml --ref main`.
  4. Esperar o front da `main` ficar verde.

- [ ] **Step 4: Conferência em produção no Chrome, sem gravar cadastro**
  1. **Rota viva sem sessão.** `POST https://api.prestarecondominios.com.br/api/condominios/1/documento/ler` sem token → 401, e não 404.
  2. **Botão no ar.** O chunk do console com `Ler documento` está publicado. Procurar com acento escapado, se for o caso.
  3. **Leitura no Boa Vista.**
     - Abrir Visitantes > novo cadastro e fazer upload de uma **imagem-modelo** de RG/CNH (espécime de divulgação, sem pessoa real) no campo "Foto do Documento".
     - Clicar `Ler documento`.
     - Conferir o preenchimento, o destaque e o resumo.
     - **Cancelar sem salvar.**
  4. **Auditoria.** No Relatório de auditoria, a linha "Documento lido pela IA" mostra só o tipo, sem nome nem CPF. É a única escrita do teste.
  5. **O que não fazer.** Não ler documento de pessoa real e não salvar nenhum cadastro.

- [ ] **Step 5: App no emulador (sem lojas)**
  - Usar `Voltz_35` com `-gpu host -cores 4` e o APK de debug, entrando como morador proprietário de teste.
  - Em Minha unidade > adicionar dependente: `Ler documento` com a imagem-modelo pela galeria.
  - Conferir que os campos foram preenchidos e que o nascimento de menor liga "Menor de idade".
  - Não salvar.

- [ ] **Step 6: Memória.** Gravar em uma nota curta: o que foi publicado (commit), a cota de 200/dia e as dúvidas em aberto com o dono.

---

## Auto-revisão (feita)

**Cobertura do spec (Entrega B):**

| Requisito | Onde |
|---|---|
| Lê a `foto_documento` que o console já tira; sem cópia nova; armazenamento igual | Global Constraints; Tasks 2 e 5 |
| Botão em Visitantes, Prestadores, Moradores e Funcionários (as 4 têm o campo; Prestadores usa a tela de Visitantes) | Task 5 |
| Cadastro de dependente no app | Task 6 (leitura sem guardar) |
| `POST condominios/:id/documento/ler`; porteiro/síndico; morador só dependente da própria unidade | Tasks 2 e 3 |
| IA de visão da etiqueta, Bedrock sa-east-1, JSON `{tipo,nome,cpf,nascimento,rg,orgao_emissor}` | Tasks 1 e 2 |
| CPF por dígitos; data passada e idade ≤ 120; só campos válidos com confiança | Task 1 |
| Imagem não guardada nem logada | Task 2 (teste do log) e Task 3 (`@SkipAudit`) |
| Preenche vazios, destaca, nunca sobrescreve | Tasks 4 e 5; Review Focus 1 |
| Teto 200 por condomínio/dia | Task 2 |
| Auditoria sem os dados (só "leu documento" e tipo) | Tasks 2, 3 e 5 |
| Nada fora de sa-east-1 | Task 2 (`provedorAtual === 'gemini'` → vazio). Ver a dúvida 1 abaixo. |
| Publicação, sem SQL, master+main, teste em produção só de leitura | Task 7 |

**Decisões do Claude neste plano** (o "como", delegado):
- **Edição de cadastro.** A rota aceita a URL do bucket, só de operador e só se for `foto_documento` do mesmo condomínio. Assim, editar um cadastro antigo também lê, sem baixar a foto no navegador.
- **Confiança.** Vem da lista `duvidas` que o modelo devolve. Campo inválido some em vez de ir com confiança baixa.
- **Nome em CAIXA ALTA** (como vem no RG/CNH) vira nome normal.
- **No console, o RG não entra.** Os campos de documento têm máscara de CPF/CNPJ.
- **No app,** o "Documento" recebe o CPF ou, sem ele, o RG.
- **Funcionários** preenche só o nome: a tela não tem CPF nem nascimento.
- **Rota nova em `ROTAS_UPLOAD`.** Sem isso, a foto passaria de 2 MB e daria 413.

**Tipos conferidos entre tarefas:**
- `RespostaLeituraDocumento` é o mesmo nas Tasks 1, 2 e 3, espelhado nas Tasks 4 e 6.
- `CampoForm` vale para as Tasks 4 e 5.
- `LeituraDocumento.fromJson` lê `{leitura, confianca}`, como a Task 3 responde.
- `provedorAtual` é definido e usado na Task 2.

**Dúvidas para o dono** (o plano segue a opção indicada até ele dizer outra coisa):
1. **Região.** A etiqueta usa o perfil `global.` do Bedrock. A requisição entra em São Paulo, mas a AWS pode processar fora, o que contraria "nenhum documento sai de sa-east-1". Opções: aceitar como está (o plano segue assim), ou trocar por um modelo só regional, o que pede uma opção de modelo no `BedrockClient`.
2. **App.** Guardar a foto do documento do dependente em `moradores.foto_documento`, como o console faz? O plano só lê e descarta, para não mudar o armazenamento nem a rota `insert-familiar`.
3. **Funcionários.** Manter o botão se ele só preenche o nome? O plano mantém.
4. **Inquilino** cadastrando dependente: hoje só o proprietário pode (`insertFamiliar`), e a leitura segue essa regra.
