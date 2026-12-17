# Fotos de rosto — Entrega C (rosto duplicado ou trocado) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quando o mesmo rosto aparece em dois cadastros sem vínculo entre si, ou quando a foto do cadastro não bate com a foto aprovada da mesma pessoa no interfone, a Saúde do condomínio mostra um aviso. O Resolver abre o chat com o diagnóstico. Nada é bloqueado nem juntado.

**Architecture:**
- **Coleção.** Cada condomínio tem uma coleção Rekognition `prestare-cond-<id>` em sa-east-1. A tabela `rostos_colecao` liga cada FaceId a `(pessoa_tipo, pessoa_id)` e guarda a `ref` (sha256 do valor de `foto_pessoa`) da foto indexada.
- **Serviço.** O `RostosColecaoService` fica em `diagnostico/rostos/`, dentro do `DiagnosticoModule`, e faz quatro coisas:
  - confere a pessoa: se ela não é mais elegível, remove; se a foto mudou, busca e indexa; se a foto é a mesma, não faz nada;
  - registra os achados em `rostos_achados`;
  - apaga a coleção;
  - reconcilia a coleção à noite.
- **Ouvinte no facial.** O `FacialService` ganha o ouvinte `aoMudarPessoa`, no mesmo padrão do `aoChamadoAutomatico`. Os `sync*` e `unsync*` públicos avisam o serviço, e assim a foto nova, a revogação, a exclusão, a foto apagada e o fim da visita chegam todos por um ponto só, sem ciclo de módulos.
- **Varredura noturna.** Para cada candidata com base de consentimento, a varredura chama a conferência. No fim da passada, ela reconcilia a coleção: remove quem não é mais elegível e os FaceIds órfãos.
- **Saúde.** Dois tipos novos: `rosto_duplicado` e `rosto_trocado`. São lidos ao vivo de `rostos_achados` e revalidados na leitura (vínculo, ref, "mesma pessoa"). Entram em "Precisa de ação", porque não estão em `TIPOS_PENDENCIAS`. A ficha `pessoa` mostra o achado e oferece "tirar o aviso" (`confirmar`).

**Tech Stack:** NestJS + Prisma (MySQL 8.4, SQL manual), `@aws-sdk/client-rekognition` (CreateCollection, IndexFaces, SearchFacesByImage, DeleteFaces, DeleteCollection, ListFaces, CompareFaces), Angular 21 sem zone.js (portaria-web e crm-web), Jest.

**Spec:** `docs/superpowers/specs/2026-12-16-fotos-ia-design.md`. Seções usadas: "Entrega C", "Restrições", "Não-objetivos" e as "chamadas do Claude" (quando NÃO é duplicado; funcionários fora).

**Raízes dos caminhos:** relativos a `click-cond-web/`. API em `apps/api/src/app/`, console em `apps/portaria-web/src/app/`, CRM em `apps/crm-web/src/app/`.

**Comandos de teste:**
- **Preparo, uma vez por sessão:** `npx prisma generate --schema=prisma/schema.prisma`.
- **API:** `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts <caminhos>` e `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
- **Console:** `npx jest -c apps/portaria-web/jest.config.cts <caminhos>`.
- **CRM:** `npx jest -c apps/crm-web/jest.config.cts <caminhos>`.

**Ambiente:**
- Worktree `C:/w/fotos-ia`, branch `feat/fotos-ia`. Outros agentes trabalham no mesmo worktree: cada commit leva só os arquivos da própria tarefa (`git add <arquivos>`, nunca `-A`).
- **Independência das Entregas A e B.** Este plano não usa nome nenhum delas.
  - Se a A já tiver entrado: `OrigemAvaliacao`, `ORIGENS` e `ORIGENS_IMAGEM` terão `salvar`, e o `FotoQualidadeService` pode estar num `FotoQualidadeModule`. Acrescente o que este plano pede sem tirar nada. O `RostosColecaoService` só injeta o `FotoQualidadeService`, venha ele de onde vier.

## Levantamento (fontes do "trocado" e ganchos)

| Peça | Onde | Uso aqui |
|---|---|---|
| Foto aprovada do interfone | `Interfone_Pedidos.foto` (recorte em `interfone/rosto/`, `ehFotoDeRosto`), `consentimento_rosto = 1`, ligada à Pessoa por `id_visita → Visitas.id_pessoa`; zerada em 90 dias pelo `tickFotos` | **Única fonte do "trocado" hoje.** Só vale para `pessoa`. |
| Foto de evento de acesso | `Acessos_Facial` não tem coluna de imagem | Não existe. Fica fora. |
| Foto do documento | `foto_documento` (Moradores, Pessoas, Visitantes, Prestadores) | Fica fora: é outro dado sensível. Está nas dúvidas do dono. |
| Moradores, Visitantes legados, Prestadores | sem foto em outro lugar | Sem "trocado". |
| Base de consentimento | `saude-varredura.service.ts` `candidatas()`: morador = aceite + `REVOGADO_PELO_OPERADOR` + idade/termo; terceiros = `ConsentimentosTerceirosService.autorizouBiometria({ idCondominio, tipoPessoa, idPessoa, doc })` | A mesma regra, extraída em `baseDoMorador`. |
| Pontos de mudança | `FacialService.syncMorador/syncVisitante/syncPessoa/syncPrestadorServico`, `unsyncMorador/unsyncMoradorExcluido/unsyncVisitante/unsyncPessoa/unsyncPrestadorServico`. A revogação chama `unsyncMorador` (`consentimentos.service.ts` `revogarBiometria`). | Ouvinte `aoMudarPessoa`. |
| Mesma pessoa | `CompareFaces` em `interfone/foto-rosto.ts` (`ComparadorRekognition`, `SEMELHANCA_MIN_MESMA_PESSOA = 90`) | Comparador do "trocado". |
| Cliente AWS | `opcoesClienteRekognition()` (sa-east-1, role da conta Prestare, prazo 6 s, uma tentativa) | O mesmo nas ações de coleção. |

## Global Constraints

- **Decisões do controlador (17/12):** (1) o texto do cartão da conferência noturna passa a dizer que desligar apaga também os rostos guardados (transparência); (2) a política de privacidade ganha um parágrafo sobre a coleção de rostos na Amazon em São Paulo — redação curta proposta pelo implementador na tarefa da Saúde/console e mostrada ao dono antes de publicar; (3) a foto do documento NÃO é fonte do "trocado" (só a foto aprovada do interfone).

- **Região e conta.** Tudo em sa-east-1 (`regiaoRekognition()` / `opcoesClienteRekognition()`), com a role da conta 850401152034 (`credenciaisContaPrestare`). Nenhum rosto sai de São Paulo.
- **Coleção.** O nome é `prestare-cond-<idCondominio>` e o `ExternalImageId` é `<tipo>:<id>`, com tipo ∈ `morador | pessoa | prestador | visitante`. **Funcionários nunca entram.**
- **Quem entra na coleção.**
  - Base de consentimento igual à da varredura:
    - morador: aceite vigente, sem a marca do operador, maior de idade ou com o termo do responsável;
    - visitante, prestador e pessoa: declaração aceita e maior de idade.
  - Foto que serve de rosto: não vazia e não `ehFotoSoDeRegistro`.
  - Cadastro vigente:
    - morador: sempre;
    - prestador: `bloqueado = 0` e término nulo ou ≥ agora;
    - visitante legado: `bloqueado = 0`, término ≥ agora e `data_saida` nula;
    - pessoa: `bloqueado = 0` e pelo menos uma `Visitas` com `bloqueado = 0`, `data_saida` nula e término nulo ou ≥ agora.
  - Condomínio com `ativo = 1` e `saude_varredura = 1`.
  - Consulta de base que falha ou passa de 4 s: nada muda. Nem indexa nem remove.
- **Limiares.** Duplicado: `SearchFacesByImage` com `FaceMatchThreshold = 95` e `MaxFaces = 5`. Trocado: `CompareFaces` abaixo de `SEMELHANCA_MIN_MESMA_PESSOA` (90). Os dois ficam em constantes, para calibrar com fotos reais do Boa Vista.
- **Nunca bloqueia nem junta.** O achado é só um aviso. Nenhum código desta entrega muda `face_sync_*`, `bloqueado`, foto ou documento de cadastro.
- **Quando NÃO é duplicado** (`saoMesmaPessoa`):
  - mesmo cadastro;
  - mesmo documento (só dígitos, ≥ 5);
  - mesmo `id_user`, que é o morador em duas unidades;
  - mesmo nome normalizado, salvo quando os dois têm data de nascimento e as datas diferem.
- **Custo.**
  - Cada imagem (IndexFaces, SearchFacesByImage, CompareFaces) reserva 1 no teto novo `TETOS_REKOGNITION.colecaoDia` (env `REKOGNITION_TETO_COLECAO`, padrão **1000**, global por dia de Brasília) e 1 no global `REKOGNITION_TETO_DIA`.
  - O uso é contado por origem (`indexar`, `buscar`, `comparar`) em `rekognition:uso:<dia>:<origem>`.
  - ListFaces, DeleteFaces e Create/DeleteCollection não entram no teto.
- **LGPD.**
  - Revogar, excluir, apagar a foto ou terminar a visita tira o rosto da coleção.
  - Desligar a varredura apaga a coleção inteira e os achados do condomínio.
  - Remoção que falha na Amazon fica marcada (`apagar = 1`) e é refeita pelo `tickPendentes`.
  - Nada de imagem nem de FaceId vai a log; o log leva só o `name` do erro.
- **Console sem zone.js.** Estado novo da tela é signal. Esta entrega só muda tipos e textos.
- **Produção.** SQL antes do push. A rota da Saúde sem query continua com o formato de sempre, e console antigo que não conhece o tipo novo ainda mostra o grupo, com título e texto vindos da API.

## Review Focus

1. **Mesma pessoa com dois cadastros legítimos:**
   - morador em duas unidades (mesmo `id_user` ou CPF);
   - visitante legado com uma linha por visita, todas com a mesma foto e sem documento;
   - `Prestadores_servico` mais `Pessoas` tipo prestador com o mesmo nome.

   Nenhum aviso. Testes nas Tasks 3 e 4.
2. **Revogação ou exclusão em corrida.** O `unsync*` avisa antes de o chamador apagar a linha ou zerar a foto. Mesmo assim o rosto sai da coleção: exclusão remove na hora, e o resto é conferido depois do atraso de 5 s. Testes nas Tasks 4 e 5.
3. **Rekognition fora, AccessDenied, prazo ou teto do dia.** Nada vira achado. Nada sai do banco como se tivesse saído da Amazon: a linha fica `apagar = 1` e o `tickPendentes` refaz. Testes na Task 4.
4. **O mesmo par achado duas vezes** (A acha B e, depois, B acha A) gera um item só. O par descartado continua descartado enquanto as duas fotos forem as mesmas. Teste na Task 4.
5. **Foto sem rosto, com dois rostos, ou que acha o próprio rosto antigo da pessoa.** Não vira auto-duplicado nem quebra, e o FaceId antigo da pessoa sai da coleção. Teste na Task 4.

---

### Task 1: Banco — `rostos_colecao` e `rostos_achados`

**Files:**
- Create: `prisma/sql/2026-12-17-rostos-colecao.sql`
- Create: `prisma/sql/2026-12-17-rostos-colecao-verificacao.sql`
- Modify: `prisma/schema.prisma` (models novos; listas `rostosColecao Rostos_Colecao[]` e `rostosAchados Rostos_Achados[]` em `Condominios`, junto de `saudeFotos`)
- Test: `apps/api/src/app/diagnostico/rostos/rostos.schema.spec.ts`

**Interfaces:**
- Produces: tabelas `rostos_colecao` (model `Rostos_Colecao`) e `rostos_achados` (model `Rostos_Achados`), com os nomes de colunas abaixo, usados nas Tasks 4 a 6.

| `rostos_colecao` | tipo |
|---|---|
| `id` | INT AUTO_INCREMENT PK |
| `id_condominio` | INT NOT NULL, FK `fk_rostocol_cond` → `Condominios(id)` ON DELETE CASCADE |
| `pessoa_tipo` | VARCHAR(12) NOT NULL |
| `pessoa_id` | INT NOT NULL |
| `face_id` | CHAR(36) NOT NULL, UNIQUE `uq_rostocol_face` |
| `ref` | CHAR(64) NOT NULL (refFoto do valor indexado) |
| `indexado_em` | DATETIME(3) NOT NULL |
| `apagar` | TINYINT NOT NULL DEFAULT 0 (1 = remoção na Amazon pendente) |
| `comparado_pedido_id` | INT NULL (último `Interfone_Pedidos.id` comparado com esta foto) |
| índices | `idx_rostocol_pessoa (pessoa_tipo, pessoa_id)`, `idx_rostocol_cond (id_condominio, apagar)` |

| `rostos_achados` | tipo |
|---|---|
| `id` | INT AUTO_INCREMENT PK |
| `id_condominio` | INT NOT NULL, FK `fk_rostoach_cond` → `Condominios(id)` ON DELETE CASCADE |
| `tipo` | VARCHAR(10) NOT NULL (`duplicado` \| `trocado`) |
| `par` | VARCHAR(64) NOT NULL (`chavePar`, Task 3) |
| `a_tipo`, `a_id` | VARCHAR(12), INT NOT NULL (quem foi conferido) |
| `b_tipo`, `b_id` | VARCHAR(12), INT NOT NULL (o outro cadastro, ou `pedido` + `Interfone_Pedidos.id`) |
| `semelhanca` | DECIMAL(5,2) NOT NULL |
| `ref_a`, `ref_b` | CHAR(64) NOT NULL, CHAR(64) NULL |
| `estado` | VARCHAR(10) NOT NULL DEFAULT 'aberto' (`aberto` \| `descartado`) |
| `criado_em`, `atualizado_em` | DATETIME(3) NOT NULL |
| `descartado_em` | DATETIME(3) NULL |
| índices | UNIQUE `uq_rostoach_par (id_condominio, tipo, par)`, `idx_rostoach_cond (id_condominio, estado)` |

- [ ] **Step 1: Write the failing test.** Use o mesmo molde de `diagnostico.schema.spec.ts` (funções `bloco_model` e `bloco_create`).

```ts
it('rostos_colecao: colunas, face_id único e FK em cascata no SQL e no schema');
it('rostos_achados: unique (id_condominio, tipo, par) e estado com padrão aberto');
it('SQL idempotente: só CREATE TABLE IF NOT EXISTS, sem DROP/ALTER destrutivo, com lock_wait_timeout');
it('Condominios tem as listas rostosColecao e rostosAchados');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/rostos/rostos.schema.spec.ts`. Expected: FAIL, porque o arquivo SQL não existe.
- [ ] **Step 3: Escrever o SQL e os models.**
  - SQL: cabeçalho no padrão de `2026-12-16-diagnostico-saude-placar.sql` ("APLICAR ANTES DO DEPLOY", MySQL 8.4, idempotente), `SET SESSION lock_wait_timeout = 10`, utf8mb4_unicode_ci.
  - Verificação: `SHOW CREATE TABLE` das duas tabelas e `SELECT COUNT(*)` de cada uma.
  - Models com `@@map` e comentário `///` apontando o arquivo SQL.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando) e rodar `npx prisma generate --schema=prisma/schema.prisma`.
- [ ] **Step 5: Commit**

```bash
git add prisma/sql/2026-12-17-rostos-colecao.sql prisma/sql/2026-12-17-rostos-colecao-verificacao.sql prisma/schema.prisma apps/api/src/app/diagnostico/rostos/rostos.schema.spec.ts
git commit -m "feat(rostos): tabelas da coleção de rostos e dos achados (SQL idempotente)"
```

---

### Task 2: Cliente da coleção, tetos e uso no placar

**Files:**
- Create: `apps/api/src/app/diagnostico/rostos/colecao-rekognition.ts`
- Modify: `apps/api/src/app/diagnostico/foto-qualidade.service.ts`
- Modify: `apps/api/src/app/diagnostico/placar.service.ts` (só o tipo do item de `custo.rekognition`, se precisar)
- Test: `apps/api/src/app/diagnostico/rostos/colecao-rekognition.spec.ts`
- Test: `apps/api/src/app/diagnostico/foto-qualidade.colecao.spec.ts`
- Test: `apps/api/src/app/diagnostico/placar.service.spec.ts` (caso novo)

**Interfaces:**
- Produces, em `colecao-rekognition.ts`:
  - `export type TipoPessoaColecao = 'morador' | 'pessoa' | 'prestador' | 'visitante'`
  - `export const LIMIAR_DUPLICADO = 95`, `export const MAX_ROSTOS_BUSCA = 5`
  - `export function nomeColecao(idCondominio: number): string` devolve `prestare-cond-<id>`.
  - `export function idExterno(tipo: TipoPessoaColecao, id: number): string` devolve `<tipo>:<id>`.
  - `export function lerIdExterno(v: string | null | undefined): { tipo: TipoPessoaColecao; id: number } | null`
  - `export interface AchadoBusca { faceId: string; idExterno: string; semelhanca: number }`
  - `export interface ClienteColecao`, com os métodos:
    - `garantirColecao(nome: string): Promise<void>`
    - `buscar(nome: string, jpeg: Buffer): Promise<AchadoBusca[]>`
    - `indexar(nome: string, jpeg: Buffer, idExterno: string): Promise<string | null>`
    - `apagarRostos(nome: string, faceIds: string[]): Promise<void>`
    - `apagarColecao(nome: string): Promise<void>`
    - `listarRostos(nome: string): Promise<string[]>`
  - `export class ColecaoRekognition implements ClienteColecao`, com o construtor opcional `(cliente?, prazoMs = PRAZO_REKOGNITION_MS)`.
- Produces, em `foto-qualidade.service.ts`:
  - `export type OrigemColecao = 'indexar' | 'buscar' | 'comparar'`
  - `TETOS_REKOGNITION.colecaoDia` (getter do env `REKOGNITION_TETO_COLECAO`, padrão 1000)
  - `reservarColecao(imagens: number): Promise<boolean>`
  - `contarUso(origem: OrigemColecao, imagens: number): Promise<void>`
  - `lerJpeg(urlOuDataUrl: string): Promise<Buffer | null>` (o `bytesDe` e o `paraJpeg` de hoje, em público; nunca lança)
  - `usoPorDia` passa a devolver também as três origens novas.

- [ ] **Step 1: Write the failing tests.** Use um cliente falso que grava os comandos enviados (`constructor.name` e `input`).

```ts
// colecao-rekognition.spec.ts
it('nomeColecao(12) = "prestare-cond-12"; idExterno("pessoa", 7) = "pessoa:7"; lerIdExterno("x:1") = null; lerIdExterno("visitante:9") = { tipo: "visitante", id: 9 }');
it('garantirColecao: CreateCollection; ResourceAlreadyExistsException conta como sucesso');
it('buscar: SearchFacesByImage com FaceMatchThreshold 95 e MaxFaces 5; devolve faceId, ExternalImageId e Similarity');
it('buscar: InvalidParameterException (sem rosto na imagem) → []; outro erro lança');
it('indexar: IndexFaces com MaxFaces 1, QualityFilter "AUTO" e ExternalImageId; sem FaceRecords → null');
it('apagarRostos: DeleteFaces em lotes de até 4096; lista vazia não chama; ResourceNotFoundException conta como sucesso');
it('apagarColecao: DeleteCollection; ResourceNotFoundException conta como sucesso');
it('listarRostos: ListFaces segue o NextToken; coleção inexistente → []');
it('cliente criado com opcoesClienteRekognition() (região sa-east-1 por padrão)');

// foto-qualidade.colecao.spec.ts
it('reservarColecao(2): reserva 2 no teto colecao e 2 no global; sem espaço para a 2ª → devolve a 1ª e responde false');
it('REKOGNITION_TETO_COLECAO=0 → reservarColecao(1) false sem tocar o teto global');
it('contarUso("buscar", 1) soma em rekognition:uso:<dia>:buscar; falha ao somar não lança');
it('usoPorDia inclui indexar, buscar e comparar; origem desconhecida continua fora');
it('lerJpeg: data URL PNG vira JPEG; URL que o storage não abre → null');

// placar.service.spec.ts
it('estimativaUsd soma as imagens de indexar, buscar e comparar a US$ 0,001');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/rostos/colecao-rekognition.spec.ts apps/api/src/app/diagnostico/foto-qualidade.colecao.spec.ts apps/api/src/app/diagnostico/placar.service.spec.ts`. Expected: FAIL, com módulo ausente e métodos inexistentes.
- [ ] **Step 3: Implementar.**
  - `ColecaoRekognition` carrega o SDK sob demanda, como o `DetectorRekognition`: cria o `RekognitionClient(opcoesClienteRekognition())` e faz a corrida do prazo com `AbortController`.
  - Os erros são reconhecidos pelo `name` da exceção.
  - O teto usa a chave `rekognition:teto:<dia>:colecao`.
  - O conjunto de origens aceitas no `usoPorDia` passa a ser `ORIGENS` mais as três novas.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando) e rodar `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/diagnostico/rostos/colecao-rekognition.ts apps/api/src/app/diagnostico/rostos/colecao-rekognition.spec.ts apps/api/src/app/diagnostico/foto-qualidade.service.ts apps/api/src/app/diagnostico/foto-qualidade.colecao.spec.ts apps/api/src/app/diagnostico/placar.service.ts apps/api/src/app/diagnostico/placar.service.spec.ts
git commit -m "feat(rostos): cliente da coleção do Rekognition, teto colecao e uso no placar"
```

---

### Task 3: Quando NÃO é duplicado (regra pura e leitura dos cadastros)

**Files:**
- Create: `apps/api/src/app/diagnostico/rostos/vinculo-cadastros.ts`
- Test: `apps/api/src/app/diagnostico/rostos/vinculo-cadastros.spec.ts`

**Interfaces:**
- Consumes: `TipoPessoaColecao` (Task 2) e `somenteDigitos` (`common/documento.util.ts`).
- Produces:
  - `export interface CadastroRosto`, com os campos:
    - `tipo: TipoPessoaColecao`, `id: number`, `nome: string`
    - `doc: string | null`: só dígitos; `Moradores.documento` ou `doc_identificacao`; `Prestadores_servico` não tem e fica `null`
    - `nascimento: string | null`: `AAAA-MM-DD`, só no morador
    - `idUser: number | null`: só no morador
    - `bloco: string | null`, `apartamento: string | null`: só no morador
    - `tipoTexto: string`: `'morador'`, `'visitante'` ou `'prestador'`. A pessoa usa o `tipo_pessoa`, e o visitante legado usa o `is_prestador`.
  - `export function nomeNormalizado(nome: string | null | undefined): string`: sem acento, minúsculas, espaços colapsados.
  - `export function saoMesmaPessoa(a: CadastroRosto, b: CadastroRosto): boolean`
  - `export function chavePar(a: { tipo: string; id: number }, b: { tipo: string; id: number }): string`: `"<tipo>:<id>|<tipo>:<id>"` com as duas pontas em ordem lexicográfica, para o mesmo par dar sempre a mesma chave.
  - `export async function lerCadastros(prisma: PrismaService, idCondominio: number, chaves: Array<{ tipo: TipoPessoaColecao; id: number }>): Promise<Map<string, CadastroRosto>>`: chave do mapa = `idExterno`; uma consulta por tabela, sempre filtrada pelo condomínio; o que não existe fica fora.

- [ ] **Step 1: Write the failing tests**

```ts
it('mesmo cadastro → true');
it('mesmo CPF com e sem máscara (morador × pessoa) → true; documento com menos de 5 dígitos não conta');
it('moradores com o mesmo id_user em unidades diferentes → true');
it('mesmo nome normalizado ("José  da Silva" × "jose da silva") sem data de nascimento num dos lados → true');
it('mesmo nome e mesma data de nascimento → true; mesmo nome e datas diferentes → false');
it('nomes diferentes, sem documento e sem conta em comum → false (o caso principal do aviso)');
it('chavePar(b, a) === chavePar(a, b)');
it('lerCadastros: filtra por id_condominio; tipoTexto da pessoa vem de tipo_pessoa; prestador sem doc; ausente fica fora do mapa');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/rostos/vinculo-cadastros.spec.ts`. Expected: FAIL, porque o módulo não existe.
- [ ] **Step 3: Implementar.** `lerCadastros` não lê CPF para fora da função: o `doc` só serve para a comparação e nunca entra em texto.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando).
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/diagnostico/rostos/vinculo-cadastros.ts apps/api/src/app/diagnostico/rostos/vinculo-cadastros.spec.ts
git commit -m "feat(rostos): regra de quando dois cadastros são a mesma pessoa"
```

---

### Task 4: `RostosColecaoService` — conferir, buscar, indexar, remover, trocado e reconciliar

**Files:**
- Create: `apps/api/src/app/diagnostico/rostos/rostos-colecao.service.ts`
- Modify: `apps/api/src/app/diagnostico/saude-varredura.service.ts` (só extrair e exportar `baseDoMorador`, usada em `candidatas()`)
- Modify: `apps/api/src/app/diagnostico/diagnostico.module.ts` (provider e export)
- Test: `apps/api/src/app/diagnostico/rostos/rostos-colecao.service.spec.ts`

**Interfaces:**
- Consumes:
  - da Task 2: `ClienteColecao`, `ColecaoRekognition`, `nomeColecao`, `idExterno`, `lerIdExterno`, `LIMIAR_DUPLICADO`, `reservarColecao`, `contarUso`, `lerJpeg`;
  - da Task 3: `CadastroRosto`, `saoMesmaPessoa`, `chavePar`, `lerCadastros`;
  - de fora: `ComparadorRostos`, `ComparadorRekognition`, `SEMELHANCA_MIN_MESMA_PESSOA` e `ehFotoDeRosto` (`interfone/foto-rosto.ts`); `refFoto` (`envios.service.ts`); `lerBiometriaAutorizada` (`consentimentos.service.ts`); `ConsentimentosTerceirosService`; `ehFotoSoDeRegistro`; `comPrazo` (`fichas/ficha-pessoa.ts`).
- Produces, em `saude-varredura.service.ts`:
  - `export function baseDoMorador(m: { data_nascimento: Date | null; extra2: string | null; face_sync_error: string | null }, autorizado: boolean): boolean`.
- Produces, em `rostos-colecao.service.ts`:
  - `export type ResultadoColecao = 'indexada' | 'igual' | 'removida' | 'fora' | 'nao_verificada' | 'teto' | 'sem_rosto' | 'falhou'`. `fora` quer dizer condomínio inativo ou com a varredura desligada.
  - `export interface AchadoValido { id: number; tipo: 'duplicado' | 'trocado'; a: CadastroRosto; b: CadastroRosto | null; semelhanca: number; criadoEm: Date }`. No trocado, `b` é `null`.
  - `export const ATRASO_CONFERIR_MS = 5_000`
  - `@Injectable() export class RostosColecaoService`:
    - Campos injetáveis (testes): `cliente: ClienteColecao` e `comparador: ComparadorRostos`.
    - `constructor(prisma: PrismaService, fotos: FotoQualidadeService, terceiros: ConsentimentosTerceirosService, @Optional() storage?: StorageService)`
    - `conferirPessoa(tipo: TipoPessoaColecao, id: number): Promise<ResultadoColecao>`
    - `aoMudar(e: { tipo: TipoPessoaColecao; id: number; excluido?: boolean }): void`. Nunca lança. Com `excluido`, chama `remover` na hora. Sem ele, agenda `conferirPessoa` para daqui a `ATRASO_CONFERIR_MS`, juntando eventos da mesma pessoa. Os timers usam `unref`.
    - `remover(tipo: TipoPessoaColecao, id: number): Promise<void>`
    - `apagarColecao(idCondominio: number): Promise<boolean>`
    - `reconciliar(idCondominio: number): Promise<{ removidas: number; orfas: number }>`
    - `tickPendentes(): Promise<void>`
    - `achadosValidos(idCondominio: number, alvo?: { tipo: string; id: number }): Promise<AchadoValido[]>`
    - `descartarAchado(idCondominio: number, idAchado: number): Promise<{ ok: boolean; texto: string }>`
- Algoritmo de `conferirPessoa`. A ordem é o que importa: a busca vem antes da indexação, senão a pessoa acha a si mesma.

```
linha ← lê o cadastro (filtrado pelo id; o condomínio vem da linha)
sem linha → remover; 'removida'
condomínio inativo ou varredura desligada → 'fora'
elegível? (Global Constraints; consulta com comPrazo de 4 s) → falhou: 'nao_verificada'; não: remover; 'removida'
ref ← refFoto(foto); atual ← vínculos da pessoa com apagar = 0
atual tem a mesma ref → (pessoa: conferirTrocado) → 'igual'
reservarColecao(2) falso → 'teto'
jpeg ← lerJpeg(foto); nulo → 'falhou'
garantirColecao; achados ← buscar (contarUso buscar 1); faceId ← indexar (contarUso indexar 1)
faceId nulo → remover vínculos antigos; 'sem_rosto'
grava o vínculo novo; marca os antigos apagar = 1 → apagarRostos → apaga as linhas
para cada achado ≥ 95 cujo FaceId está em rostos_colecao (apagar = 0, mesmo condomínio) e é de OUTRA pessoa:
  cadastros ← lerCadastros; saoMesmaPessoa → ignora; senão upsert do achado 'duplicado' (par = chavePar)
achados 'duplicado' abertos desta pessoa cujo outro lado não voltou na busca → apagados
pessoa → conferirTrocado; 'indexada'
erro do Rekognition em qualquer passo → log com o name do erro; 'falhou' (o vínculo antigo continua)
```

- **Upsert do achado:**
  - Cria `aberto`, com `a` = quem foi conferido, `b` = o outro, `semelhanca` e `ref_a`/`ref_b`.
  - Se já existe `descartado` e as duas refs são as mesmas, nos lados certos, continua descartado.
  - Se não, volta a `aberto` com os valores novos.
- **`conferirTrocado`** (só `pessoa`):
  1. Pega o pedido mais recente do condomínio com `consentimento_rosto = 1`, `ehFotoDeRosto(foto, storage)` e `id_visita` numa `Visitas` da pessoa.
  2. Se não há pedido, ou se `comparado_pedido_id` já é esse pedido, sai.
  3. Se o sha256 dos bytes for igual ao da foto do cadastro (a ficha nasceu da foto aprovada), não chama a Amazon.
  4. Se não, `reservarColecao(1)` → `comparador.semelhanca` → `contarUso('comparar', 1)`.
  5. Abaixo de 90: upsert do `trocado` com `par = chavePar({tipo:'pessoa',id},{tipo:'pedido',id:pedido})`. De 90 para cima: apaga o `trocado` aberto da pessoa.
  6. Grava `comparado_pedido_id` no sucesso e também no `InvalidParameterException` (sem rosto). Prazo ou rede: não grava, e tenta de novo depois.
- **`remover`:** marca `apagar = 1` em todas as linhas da pessoa, chama `apagarRostos` e, só se der certo, apaga as linhas. Apaga sempre os achados em que a pessoa é `a` ou `b`.
- **`apagarColecao`:** marca `apagar = 1` em todas as linhas do condomínio e chama `apagarColecao` da Amazon. Se der certo, apaga as linhas e os achados do condomínio e responde `true`.
- **`reconciliar`:**
  - Remove os vínculos cuja pessoa não é mais elegível, pela mesma checagem da conferência (sem buscar nem indexar).
  - Depois chama `listarRostos` e `apagarRostos` para os FaceIds sem linha. Isso conta em `orfas`.
- **`tickPendentes`:**
  - Condomínio com linhas e `saude_varredura = 0`: `apagarColecao`.
  - Linhas `apagar = 1` de condomínio ligado: `apagarRostos` e apaga as linhas.
- **`achadosValidos`:** achados `aberto` cujas duas pontas ainda têm vínculo `apagar = 0` com a mesma `ref`, e que `saoMesmaPessoa` não junta agora. No trocado, vale o vínculo da pessoa com `ref_a`. Com `alvo`, só os achados em que ele é `a` ou `b`.
- **`descartarAchado`:**
  - Muda para `descartado` com `descartado_em` e responde `{ ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' }`.
  - Se o achado não é aberto ou é de outro condomínio, responde `{ ok: false, texto: 'Esse aviso já tinha saído.' }`.
- **`onModuleInit`:**
  - Agenda o `tickPendentes` com `executarComLock(prisma, 'rostos:pendentes', …, { duracaoMaximaMs: 9 min })`: boot em 10 min, ciclo de 10 min, timers com `unref`.
  - `onModuleDestroy` limpa os timers.
  - O registro no `FacialService` fica na Task 5.

- [ ] **Step 1: Write the failing tests.** Use um banco falso e o `ClienteColecao`, o `ComparadorRostos`, o `FotoQualidadeService` (`reservarColecao`, `contarUso`, `lerJpeg`) e os terceiros, todos falsos.

```ts
it('morador com aceite e foto nova: busca ANTES de indexar, grava vínculo com a ref, conta buscar 1 e indexar 1 → "indexada"');
it('mesma ref já indexada → "igual" sem chamar a Amazon nem reservar teto');
it('busca acha o FaceId antigo da própria pessoa → nenhum achado; FaceId antigo apagado na Amazon e no banco');
it('busca acha outro cadastro sem vínculo (nomes diferentes) com 97 → achado duplicado aberto, a = conferido, b = o outro');
it('busca acha FaceId órfão (sem linha) ou com apagar = 1 → ignorado');
it('mesmo par achado de novo pelo outro lado → continua 1 linha (par igual)');
it('par descartado com as mesmas refs continua descartado; foto nova de um dos lados reabre');
it('Review Focus 1: morador em duas unidades (mesmo id_user), visitantes legados com mesmo nome e prestador × pessoa com mesmo nome → nenhum achado');
it('foto sem rosto (indexar → null) → "sem_rosto", vínculo antigo removido, sem achado');
it('menor sem termo, aceite revogado, marca do operador, foto só de registro, visita vencida ou funcionário → nunca indexa; com vínculo → remove');
it('consulta da declaração do terceiro estoura 4 s → "nao_verificada", nada muda');
it('condomínio com saude_varredura = 0 → "fora" sem tocar a Amazon');
it('reservarColecao false → "teto"; sem achados e vínculo antigo intacto');
it('Review Focus 3: buscar lança AccessDeniedException → "falhou", sem achado; log só com o name do erro');
it('Review Focus 3: remover com apagarRostos lançando → linhas ficam apagar = 1; tickPendentes depois apaga');
it('Review Focus 2: aoMudar com excluido remove na hora, sem ler o cadastro; sem excluido confere uma vez depois de 5 s, juntando 3 eventos da mesma pessoa');
it('trocado: foto da pessoa difere da aprovada no pedido e semelhança 40 → achado trocado; 95 → nada; bytes iguais → não chama o comparador');
it('trocado: mesmo comparado_pedido_id → não compara de novo; erro de prazo não grava a marca');
it('apagarColecao: DeleteCollection ok → linhas e achados do condomínio apagados; falha → linhas apagar = 1 e false');
it('reconciliar: vínculo de cadastro apagado sai; FaceId listado sem linha vai para apagarRostos');
it('achadosValidos: some quando um lado perdeu o vínculo, quando a ref mudou ou quando os dois passaram a ter o mesmo CPF');
it('descartarAchado de outro condomínio → ok false');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/rostos/rostos-colecao.service.spec.ts apps/api/src/app/diagnostico/saude-varredura.service.spec.ts`. Expected: FAIL, porque o serviço não existe. A varredura continua verde.
- [ ] **Step 3: Implementar** o serviço, `baseDoMorador` e o registro no módulo (`providers` e `exports` de `DiagnosticoModule`).
- [ ] **Step 4: Rodar e ver passar** (mesmo comando), mais `apps/api/src/app/diagnostico/diagnostico.module.spec.ts` e o `tsc`.
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/diagnostico/rostos/rostos-colecao.service.ts apps/api/src/app/diagnostico/rostos/rostos-colecao.service.spec.ts apps/api/src/app/diagnostico/saude-varredura.service.ts apps/api/src/app/diagnostico/diagnostico.module.ts
git commit -m "feat(rostos): coleção por condomínio — conferir, achar duplicado e trocado, remover e reconciliar"
```

---

### Task 5: Ganchos — facial, varredura noturna e interruptor do síndico

**Files:**
- Modify: `apps/api/src/app/facial/facial.service.ts` (ouvinte e emissões)
- Modify: `apps/api/src/app/diagnostico/rostos/rostos-colecao.service.ts` (`onModuleInit` registra no facial; construtor ganha `@Optional() facial?: FacialService` no fim)
- Modify: `apps/api/src/app/diagnostico/saude-varredura.service.ts`
- Modify: `apps/api/src/app/diagnostico/saude.service.ts` (`definirVarredura`)
- Test: `apps/api/src/app/facial/facial.pessoa-ouvinte.spec.ts`
- Test: `apps/api/src/app/diagnostico/saude-varredura.service.spec.ts` (casos novos)
- Test: `apps/api/src/app/diagnostico/saude.service.spec.ts` (casos novos)
- Test: `apps/api/src/app/diagnostico/diagnostico.module.spec.ts` (caso novo)

**Interfaces:**
- Consumes (Task 4): `aoMudar`, `conferirPessoa`, `reconciliar` e `apagarColecao`.
- Produces, em `facial.service.ts`:
  - `export interface EventoPessoaFacial { tipo: 'morador' | 'pessoa' | 'prestador' | 'visitante'; id: number; excluido?: boolean }`
  - `aoMudarPessoa(fn: (e: EventoPessoaFacial) => void | Promise<void>): void`
  - `emitirPessoa(e: EventoPessoaFacial)`, privado. Roda solto e transforma erro em aviso no log, como o `emitirChamado`.
- Onde emitir. Nunca com `FACIAL_DISABLED` ou `!this.prisma.isConnected`. Em todo outro caminho de retorno, inclusive "pulado", "adiado pelo lock" e "sem consentimento":
  - `syncMorador` → `{ tipo: 'morador', id }`;
  - `syncPessoa` → `{ tipo: 'pessoa', id }`. O `syncVisitante` com a migração de Pessoas já delega para ele e não emite de novo;
  - `syncVisitante`, só no caminho legado → `{ tipo: 'visitante', id }`;
  - `syncPrestadorServico` → `{ tipo: 'prestador', id }`;
  - `unsyncMorador`, `unsyncVisitante`, `unsyncPessoa` e `unsyncPrestadorServico`: só quando `!opts.deviceIds?.length`, com `excluido: !!opts.aposExclusao`;
  - `unsyncMoradorExcluido` → `{ tipo: 'morador', id, excluido: true }`.
- Varredura:
  - Construtor ganha `@Optional() colecao?: RostosColecaoService` no fim. `ResumoPassada` ganha `indexadas: number`, que vai só para o log.
  - Em `uma()`, depois do veredito gravado ou de `iguais`, com base `true`: `colecao.conferirPessoa(c.tipo, c.id)`. Se o resultado for `indexada`, faz `r.indexadas++`.
  - Resultado `teto`: a passada para de chamar a coleção e segue conferindo fotos.
  - Erro: `naoVerificadas` não muda; só aviso no log.
  - Fim de `percorrer` sem `desligada`: `colecao.reconciliar(idCondominio)`.
- `definirVarredura(…, ligada = false)`:
  - A transação ganha `rostos_Achados.deleteMany({ where: { id_condominio } })` e `rostos_Colecao.updateMany({ where: { id_condominio }, data: { apagar: 1 } })`.
  - Depois dela: `await this.colecao?.apagarColecao(id).catch(() => false)`. Se falhar, o `tickPendentes` refaz.
  - O construtor do `SaudeService` ganha `@Optional() colecao?: RostosColecaoService` no fim.

- [ ] **Step 1: Write the failing tests.** No facial, monte o serviço como em `facial.chamado-ouvinte.spec.ts` e espere com `setImmediate`.

```ts
// facial.pessoa-ouvinte.spec.ts
it('syncMorador de menor sem termo (pulado) emite { tipo: "morador", id }');
it('syncVisitante com a migração de Pessoas emite só { tipo: "pessoa", id: <id_pessoa> }');
it('unsyncPessoa sem deviceIds emite; com deviceIds [3] não emite');
it('unsyncVisitante com aposExclusao emite excluido: true; unsyncMoradorExcluido sem face_id emite excluido: true');
it('ouvinte que lança não quebra o sync nem o unsync (vira aviso no log)');

// saude-varredura.service.spec.ts
it('candidata com base e foto boa → conferirPessoa chamado; sem base → não chamado');
it('conferirPessoa "teto" → não é chamado de novo na passada e as fotos seguem avaliadas');
it('fim da passada chama reconciliar; passada desligada não chama');
it('baseDoMorador: mesmas respostas que a regra de antes (maior com aceite, menor com termo, marca do operador)');

// saude.service.spec.ts
it('desligar: transação apaga achados, marca a coleção apagar = 1 e chama apagarColecao; ligar não chama');
it('apagarColecao lançando não derruba o desligar (resposta { ligada: false })');

// diagnostico.module.spec.ts
it('RostosColecaoService resolve e se inscreve em FacialService.aoMudarPessoa');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/facial.pessoa-ouvinte.spec.ts apps/api/src/app/diagnostico/saude-varredura.service.spec.ts apps/api/src/app/diagnostico/saude.service.spec.ts apps/api/src/app/diagnostico/diagnostico.module.spec.ts`. Expected: FAIL nos casos novos.
- [ ] **Step 3: Implementar.** No `facial.service.ts`, mexer só nos wrappers públicos listados, sem tocar nos `*ComLock`. Para cobrir os vários retornos, use `try/finally` dentro do wrapper, depois das checagens de `FACIAL_DISABLED`/`isConnected`.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando). Rodar também a pasta inteira `apps/api/src/app/facial` e `apps/api/src/app/consentimentos`, para nenhuma spec antiga quebrar com a emissão, e o `tsc`.
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/facial/facial.service.ts apps/api/src/app/facial/facial.pessoa-ouvinte.spec.ts apps/api/src/app/diagnostico/rostos/rostos-colecao.service.ts apps/api/src/app/diagnostico/saude-varredura.service.ts apps/api/src/app/diagnostico/saude-varredura.service.spec.ts apps/api/src/app/diagnostico/saude.service.ts apps/api/src/app/diagnostico/saude.service.spec.ts apps/api/src/app/diagnostico/diagnostico.module.spec.ts
git commit -m "feat(rostos): facial avisa quando a pessoa muda; varredura indexa e reconcilia; desligar apaga a coleção"
```

---

### Task 6: Saúde e ficha — itens "duplicado" e "trocado" e o Resolver

**Files:**
- Modify: `apps/api/src/app/diagnostico/saude.service.ts`
- Modify: `apps/api/src/app/diagnostico/fichas/ficha-pessoa.ts` (construtor ganha `@Optional() colecao?: RostosColecaoService` no fim)
- Test: `apps/api/src/app/diagnostico/saude.service.spec.ts`
- Test: `apps/api/src/app/diagnostico/saude.resolver.spec.ts`
- Test: `apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts`

**Interfaces:**
- Consumes (Task 4): `achadosValidos` e `descartarAchado`.
- Produces:
  - `TipoItemSaude` passa a ter também `'rosto_duplicado' | 'rosto_trocado'`.
  - `MAPA_ITEM.rosto_duplicado = { ficha: 'pessoa', codigo: 'rosto_duplicado', voltou: false }` e `MAPA_ITEM.rosto_trocado = { ficha: 'pessoa', codigo: 'rosto_trocado', voltou: false }`. Sem `sozinha`, então `acao: 'conversar'`.
  - `TITULO_GRUPO`:
    - `rosto_duplicado`: `'Possível cadastro duplicado'`;
    - `rosto_trocado`: `'Foto do cadastro pode ser de outra pessoa'`.
  - `ORDEM`: os dois entram logo depois de `foto_a_refazer`.
  - Item `rosto_duplicado`, um por `a`:
    - `alvo` = `a`;
    - `titulo` = rótulo de `a`: nome — unidade no morador, nome nos outros;
    - `texto` = `O rosto parece o de ${rotulo(b)} (${b.tipoTexto}). Confira se é a mesma pessoa com dois cadastros.`. Com mais de um `b`, acrescentar ` E mais ${n}.`;
    - `desde` = `criadoEm` do mais antigo.
  - Item `rosto_trocado`: `alvo` = `a` (pessoa), `titulo` = nome e `texto` = `'A foto do cadastro não parece a pessoa aprovada no interfone. Confira se a foto é dela.'`.
  - Ficha `pessoa`, verificações em estado `'alerta'` e só quando houver achado válido para o alvo:
    - `rosto_duplicado`: `O rosto deste cadastro é ${semelhanca}% parecido com o de ${rotulo(b)} (${b.tipoTexto}). Pode ser a mesma pessoa com dois cadastros ou a foto errada num deles. Compare as duas fichas antes de mudar qualquer coisa; nada foi bloqueado nem juntado.`;
    - `rosto_trocado`: `A foto do cadastro não bate com a foto aprovada no interfone (${semelhanca}% parecida). Pode ser a foto de outra pessoa no cadastro.`.
  - Correções `autonomia: 'confirmar'`, uma por achado:
    - `descartar_duplicado`, título `Não é a mesma pessoa (tirar o aviso)`;
    - `descartar_trocado`, título `A foto está certa (tirar o aviso)`;
    - `executar` → `colecao.descartarAchado(ctx.idCondominio, achado.id)`.
- Leitura no painel: `juntar(['rosto_duplicado', 'rosto_trocado'], …)` só com a varredura ligada (igual ao `foto_ruim`). Sem `colecao` injetado, o grupo não aparece.

- [ ] **Step 1: Write the failing tests**

```ts
// saude.service.spec.ts
it('achado duplicado válido vira item em rosto_duplicado com os dois nomes/unidades no título e no texto, acao "conversar"');
it('dois achados do mesmo a → um item, texto termina com " E mais 1."');
it('achado trocado vira item em rosto_trocado com o texto fixo');
it('varredura desligada → nenhum dos dois grupos; colecao lançando → grupos naoVerificado');
it('busca "nome do b" acha o item duplicado (casaBusca no texto); consultar({ tipo: "rosto_duplicado" }) aceito pelo controller');
it('nunca vai CPF, documento nem semelhança no texto do painel');

// saude.resolver.spec.ts
it('Resolver de rosto_duplicado roda a ficha pessoa e responde { acao: "chat" }');

// ficha-pessoa.spec.ts
it('com achado duplicado: verificação rosto_duplicado em "alerta" com o outro nome e a semelhança, e correção descartar_duplicado "confirmar"');
it('executar descartar_duplicado chama descartarAchado(idCondominio, id)');
it('sem achado ou sem colecao: nenhuma verificação rosto_* (ficha igual à de hoje)');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/saude.service.spec.ts apps/api/src/app/diagnostico/saude.resolver.spec.ts apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts`. Expected: FAIL nos casos novos.
- [ ] **Step 3: Implementar.** As verificações `rosto_*` correm em paralelo com as outras da ficha, com `comPrazo(…, PRAZO_CONSULTA_MS)`. Se estourar, vira `nao_verificado`.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando), mais a pasta `apps/api/src/app/diagnostico` inteira e o `tsc`.
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/app/diagnostico/saude.service.ts apps/api/src/app/diagnostico/saude.service.spec.ts apps/api/src/app/diagnostico/saude.resolver.spec.ts apps/api/src/app/diagnostico/fichas/ficha-pessoa.ts apps/api/src/app/diagnostico/fichas/ficha-pessoa.spec.ts
git commit -m "feat(saude): possível cadastro duplicado e foto de outra pessoa, com Resolver pelo chat"
```

---

### Task 7: Console e CRM — tipos, textos e custo

**Files:**
- Modify: `apps/portaria-web/src/app/saude/saude.service.ts` (union `TipoItemSaude`)
- Modify: `apps/portaria-web/src/app/saude/saude-page.component.ts` (`TEXTO_PARA_QUE_SERVE`)
- Modify: `apps/portaria-web/src/app/configuracoes/configuracoes-page.component.ts` (`TEXTO_VARREDURA`)
- Modify: `apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.ts`
- Test: `apps/portaria-web/src/app/saude/saude-page.component.spec.ts`
- Test: `apps/portaria-web/src/app/configuracoes/configuracoes-page.varredura.spec.ts`
- Test: `apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.spec.ts`

**Interfaces:**
- Consumes (Task 6): os nomes `rosto_duplicado` e `rosto_trocado`, e títulos e textos que vêm prontos da API.
- Produces, com o texto exato:
  - `TEXTO_PARA_QUE_SERVE` = `'O que está atrapalhando a portaria agora — rosto que não foi para o facial, foto ruim, possível cadastro duplicado, aparelho fora do ar, PIN ou encomenda presa, morador sem o app ou sem o aceite da biometria — com o botão Resolver ao lado de cada item.'`
  - `TEXTO_VARREDURA`, proposto e sujeito à aprovação do dono (era "sem variação") = `'À noite, a Prestare confere se as fotos novas dos cadastros servem para o reconhecimento facial e se o mesmo rosto aparece em dois cadastros (só de quem autorizou a biometria), e mostra o que achar nesta lista. Desligar apaga essas conferências e os rostos guardados para a comparação. A conferência na hora do cadastro continua.'`
  - CRM, em `ROTULO_ORIGEM_IMAGEM`:
    - `indexar: 'Coleção: guardar rosto'`;
    - `buscar: 'Coleção: procurar duplicado'`;
    - `comparar: 'Foto trocada (comparação)'`.

    `ORIGENS_IMAGEM` ganha as três no fim, sem tirar nenhuma.

- [ ] **Step 1: Write the failing tests**

```ts
// saude-page.component.spec.ts
it('grupos rosto_duplicado e rosto_trocado aparecem em "Precisa de ação" (não em Pendências), com o título vindo da API');
it('Resolver de item rosto_duplicado abre o "Pedir ajuda" com o diagnóstico (resposta chat)');
it('textoParaQue menciona "possível cadastro duplicado"');

// configuracoes-page.varredura.spec.ts
it('cartão mostra TEXTO_VARREDURA com "os rostos guardados para a comparação"');

// crm-diagnostico-ia.component.spec.ts
it('custo do Rekognition mostra as colunas "Coleção: guardar rosto", "Coleção: procurar duplicado" e "Foto trocada (comparação)"');
```

- [ ] **Step 2: Rodar e ver falhar.** Run `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/saude apps/portaria-web/src/app/configuracoes` e `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.spec.ts`. Expected: FAIL nos casos novos.
- [ ] **Step 3: Implementar** (só tipos e textos; nenhum estado novo).
- [ ] **Step 4: Rodar e ver passar** (mesmos comandos) e rodar `npx nx build portaria-web --skip-nx-cache` e `npx nx build crm-web --skip-nx-cache`.
- [ ] **Step 5: Commit**

```bash
git add apps/portaria-web/src/app/saude/saude.service.ts apps/portaria-web/src/app/saude/saude-page.component.ts apps/portaria-web/src/app/saude/saude-page.component.spec.ts apps/portaria-web/src/app/configuracoes/configuracoes-page.component.ts apps/portaria-web/src/app/configuracoes/configuracoes-page.varredura.spec.ts apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.ts apps/crm-web/src/app/crm/tabs/crm-diagnostico-ia.component.spec.ts
git commit -m "feat(console,crm): cadastro duplicado na Saúde, texto da conferência noturna e custo da coleção"
```

---

### Task 8: IAM — permissão da role do EB para a coleção

**Files:** nenhum arquivo no repo. A política vai pelo CloudShell e o resultado entra no relatório da Task 9.

**Interfaces:**
- Consumes: as ações usadas na Task 2.
- Produces: a role `aws-elasticbeanstalk-ec2-role` da conta **850401152034** com permissão para estas ações:
  - `rekognition:CreateCollection`, `DeleteCollection`, `IndexFaces`, `SearchFacesByImage`, `DeleteFaces` e `ListFaces`, no recurso `arn:aws:rekognition:sa-east-1:850401152034:collection/prestare-cond-*`;
  - `DetectFaces` e `CompareFaces`, que já funcionam hoje, com recurso `*`.

- [ ] **Step 1: Conferir a conta.** No CloudShell do Chrome compartilhado, rodar `aws sts get-caller-identity --query Account --output text`. Expected: `850401152034`. Se vier outra conta (Volti), **parar**.
- [ ] **Step 2: Conferir se a região atende coleções.** Rodar `aws rekognition list-collections --region sa-east-1`. Expected: JSON com `CollectionIds` (pode vir vazio). Erro de endpoint ou região: parar e avisar o dono, porque a entrega depende de sa-east-1.
- [ ] **Step 3: Simular a permissão**

```bash
aws iam simulate-principal-policy \
  --policy-source-arn arn:aws:iam::850401152034:role/aws-elasticbeanstalk-ec2-role \
  --action-names rekognition:CreateCollection rekognition:DeleteCollection rekognition:IndexFaces \
    rekognition:SearchFacesByImage rekognition:DeleteFaces rekognition:ListFaces \
  --resource-arns arn:aws:rekognition:sa-east-1:850401152034:collection/prestare-cond-1 \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output table
```

Expected: todas `allowed`. Se todas vierem `allowed`, pule para o Step 5.

- [ ] **Step 4: Aplicar a política inline, só se faltar alguma ação.** Use `aws iam put-role-policy --role-name aws-elasticbeanstalk-ec2-role --policy-name prestare-rekognition-colecao --policy-document file://politica.json`. O `politica.json` vai criado no CloudShell por heredoc, com um `Statement` `Allow` para as seis ações e o recurso `arn:aws:rekognition:sa-east-1:850401152034:collection/prestare-cond-*`. Depois repita o Step 3. Expected: todas `allowed`.
- [ ] **Step 5: Anotar** o resultado (já tinha, ou aplicado) para o relatório da Task 9.

---

### Task 9: Verificação, SQL no RDS, publicação e teste de leitura em produção

**Files:** nenhum código novo. Relatório em `docs/operacao/fotos-ia-entrega-c-2026-12-17.md` e memória.

- [ ] **Step 1: Verificação completa.** Rodar, em `click-cond-web/`:
  1. `npx prisma generate --schema=prisma/schema.prisma`
  2. `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico apps/api/src/app/facial apps/api/src/app/consentimentos apps/api/src/app/interfone`
  3. `npx tsc -p apps/api/tsconfig.app.json --noEmit`
  4. `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/saude apps/portaria-web/src/app/configuracoes`
  5. `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/tabs`
  6. `npx nx build portaria-web --skip-nx-cache` e `npx nx build crm-web --skip-nx-cache`

  Expected: tudo verde, salvo as falhas que já existiam antes. Cada uma é conferida com `git stash` e listada no relatório.
- [ ] **Step 2: Revisão final do branch** (superpowers:requesting-code-review), com o Review Focus acima. Corrigir o que for real.
- [ ] **Step 3: SQL no RDS antes do push.**
  1. Abrir o CloudShell e conferir a conta 850401152034.
  2. Subir `prisma/sql/2026-12-17-rostos-colecao.sql`, rodar `source scripts/ops/tunel-rds.sh` e aplicar pelo túnel.
  3. Rodar `2026-12-17-rostos-colecao-verificacao.sql`. Expected: as duas tabelas com as colunas e os índices da Task 1, e contagem 0.
  4. Aplicar o arquivo de novo. Expected: sem erro.
- [ ] **Step 4: A Task 8 feita** (simulação toda `allowed`) antes de publicar.
- [ ] **Step 5: Publicar.**
  1. Fazer merge em `master`.
  2. `git push origin master` e, 5 s depois, `git push origin master:main`.
  3. Acompanhar o `deploy-api.yml` **deste commit** até `success` (Verify, health e CORS). Se a fila cancelar: `gh workflow run deploy-api.yml --ref main`.
  4. Console e CRM da `main` verdes.
- [ ] **Step 6: Teste de leitura em produção**, só leitura e sem mexer em cadastro real.
  1. `GET condominios/<Boa Vista>/saude` como porteiro: 200, com o formato de sempre. `GET …/saude?tipo=rosto_duplicado`: 200.
  2. Log do EB sem `AccessDenied` de Rekognition depois do boot e do primeiro `tickPendentes`.
  3. Num morador **de teste** com aceite, trocar a foto pelo console. Depois de cerca de 10 s:
     - `SELECT pessoa_tipo, pessoa_id, CHAR_LENGTH(face_id), apagar FROM rostos_colecao WHERE id_condominio = <Boa Vista>` mostra a linha;
     - `aws rekognition describe-collection --collection-id prestare-cond-<Boa Vista> --region sa-east-1` mostra `FaceCount ≥ 1`.
  4. No dia seguinte:
     - log da passada com `indexadas`;
     - `rekognition:uso:<dia>:indexar|buscar` nos contadores;
     - o CRM mostra as colunas novas;
     - a Saúde do Boa Vista lista os achados, se houver. **Não descartar** achado sem o dono.
  5. Não desligar a varredura do Boa Vista. O teste de "desligar apaga a coleção" fica para um condomínio de teste, com o dono.
- [ ] **Step 7: Relatório e memória.**
  - Relatório com:
    - commits;
    - resultado do IAM;
    - o que foi conferido;
    - limiares a calibrar com fotos reais (`LIMIAR_DUPLICADO` 95 e `SEMELHANCA_MIN_MESMA_PESSOA` 90);
    - lacunas.
  - Memória do projeto atualizada.

---

## Lacunas conhecidas (não entram agora)

- **"Trocado" só para `pessoa`.** A única fonte é a foto aprovada do interfone, que vale 90 dias. Morador, visitante legado e prestador não têm segunda foto no sistema. A foto do documento fica para o dono decidir.
- **Condomínio excluído.** As linhas somem em cascata, mas a coleção na Amazon fica. A exclusão de condomínio é rara e manual: incluir `DeleteCollection` no roteiro dela.
- **Primeira carga.** No primeiro dia, a coleção nasce até o teto (`REKOGNITION_TETO_COLECAO` = 1000 imagens, cerca de 500 pessoas por noite). O resto entra nas noites seguintes.
- **Evento perdido num reinício da API** (o atraso de 5 s é em memória). A reconciliação da noite corrige. A exclusão remove na hora, sem atraso.

## Auto-revisão (feita)

| Spec | Tarefa |
|---|---|
| Coleção por condomínio `prestare-cond-<id>`, sa-east-1, `ExternalImageId = <tipo>:<id>` | Tasks 2 e 4 |
| Só quem tem base (mesma regra da varredura; menor com termo; terceiros com declaração) | Task 4 (`baseDoMorador` extraída, elegibilidade) |
| Funcionários fora | Global Constraints; teste da Task 4 |
| Indexar na varredura e quando a foto muda | Task 5 (varredura e ouvinte) e Task 4 (`conferirPessoa`) |
| Remover na revogação, exclusão, foto apagada, fim da visita | Task 5 (emissões de `unsync*` e `sync*`) e Task 4 (`remover`, elegibilidade) |
| Desligar a varredura apaga a coleção | Task 5 (`definirVarredura`) e Task 4 (`apagarColecao`, `tickPendentes`) |
| Quando NÃO é duplicado | Task 3; Review Focus 1 |
| `SearchFacesByImage` a 95% → "Possível cadastro duplicado" em "Precisa de ação", Resolver abre chat | Tasks 4, 6 e 7 |
| Nunca bloqueia, nunca junta | Global Constraints; a correção só tira o aviso |
| "Trocado" com `CompareFaces` e fontes definidas | Levantamento; Task 4 (`conferirTrocado`); Task 6 |
| Placar do CRM conta indexações e buscas | Tasks 2 e 7 |
| Tetos | Task 2 (`colecaoDia`) |
| SQL idempotente | Task 1 |
| IAM | Task 8 |
| SQL antes do push, main e master, teste de leitura | Task 9 |

**Decisões do Claude neste plano** (o "como", delegado):
- **Um ponto de entrada.** O ouvinte do `FacialService` recebe todas as mudanças e o serviço relê a verdade no banco. Por isso não há gancho em cada tela que salva foto.
- **Atraso de 5 s** antes de conferir, contra a corrida com o chamador. A exclusão remove na hora.
- **Buscar antes de indexar.** O FaceId antigo da própria pessoa e os órfãos são ignorados na busca.
- **Mesmo nome sem data de nascimento conta como vínculo.** Cobre os visitantes legados (uma linha por visita) e o prestador × pessoa. Com as duas datas presentes e diferentes, o aviso sai.
- **"Tirar o aviso" vale para o par enquanto as duas fotos forem as mesmas.**
- **O serviço fica no `DiagnosticoModule`.** Usa o `FotoQualidadeService` e a Saúde sem criar módulo novo, e não depende do `FotoQualidadeModule` da Entrega A.

**Nomes conferidos entre tarefas:**
- `TipoPessoaColecao`, `LIMIAR_DUPLICADO`, `ClienteColecao`, `reservarColecao`, `contarUso` e `lerJpeg`: Tasks 2 e 4.
- `CadastroRosto`, `saoMesmaPessoa`, `chavePar` e `lerCadastros`: Tasks 3, 4 e 6.
- `conferirPessoa`, `aoMudar`, `reconciliar` e `apagarColecao`: Tasks 4 e 5.
- `achadosValidos` e `descartarAchado`: Tasks 4 e 6.
- `EventoPessoaFacial` e `aoMudarPessoa`: Task 5.
- `rosto_duplicado` e `rosto_trocado`: Tasks 6 e 7.
- `indexar`, `buscar` e `comparar`: Tasks 2 e 7.

## Dúvidas para o dono

1. **Texto do cartão em Configurações** (`TEXTO_VARREDURA`, que era "sem variação"): aprova o texto novo da Task 7, que avisa que desligar apaga também os rostos guardados para a comparação?
2. **Política de privacidade:** ela precisa citar que o rosto vira uma "assinatura" guardada na Amazon (São Paulo) para achar cadastro duplicado?
3. **"Trocado" pela foto do documento:** comparar também com o rosto do RG/CNH (`foto_documento`)? Isso estende o "trocado" a moradores, mas é outro dado sensível. Hoje o plano usa só a foto aprovada do interfone.
