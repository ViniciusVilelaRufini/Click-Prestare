# Suporte remoto — Fase 1B: "Pedir ajuda" (chat do console com o suporte) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Botão "Ajuda" em todas as telas do console da portaria que abre um chat com o suporte da Prestare, atendido numa aba nova "Atendimento" do CRM, levando junto o contexto da tela do porteiro.

**Architecture:** Duas tabelas próprias (`suporte_conversas`, `suporte_mensagens`). O console fala com rotas por condomínio (token do console) e recebe um aviso pelo socket que já usa (evento só com o id, o texto vem por REST autenticado). O CRM lista e responde pelas rotas `/crm/...` e consulta a cada 3 s.

**Tech Stack:** API NestJS + Prisma (MySQL 8.4), jest; console `apps/portaria-web` e CRM `apps/crm-web` (Angular standalone, signals), jest.

**Spec:** `docs/superpowers/specs/2026-12-15-suporte-remoto-agente-design.md`, seção 9. Independente do plano 1A (`2026-12-15-suporte-remoto-fase1a-painel.md`), exceto o botão "Abrir Suporte do condomínio" (Task 4), que só aparece se a aba Suporte do 1A existir.

**Raiz de trabalho:** worktree `C:/w/suporte-remoto`, caminhos relativos a `click-cond-web/`.

## Global Constraints

- Conversa é entre quem abriu e a Prestare: não aparece em ocorrências, nem para moradores, nem para outro porteiro ou o síndico (a não ser que o síndico seja quem abriu).
- Uma conversa `aberta|em_atendimento` por (condomínio, `aberta_por_tipo`, `aberta_por_id`); "Pedir ajuda" de novo volta para ela; resolvida → a próxima mensagem abre outra.
- Mensagem: só texto, 1 a 2000 caracteres (após `trim`); no máximo 20 mensagens por minuto por conversa (contagem no banco, vale com 2 instâncias) → 429.
- Contexto da abertura (JSON, máx. 8 KB): `{ rota, versao_console, navegador, erros: string[] (≤ 20, cada ≤ 300 caracteres, sem corpo de requisição), agente_online: boolean | null }`.
- Socket: evento `suporte:mensagem` com **só** `{ id_conversa }`; porteiro → `emitirPorteiro(idFuncionario, ...)`; síndico → `emitToCondominio(idCondominio, ...)` (o cliente ignora id que não é o seu e busca o texto por REST).
- Sem socket: com o painel aberto, consulta a cada 5 s. CRM consulta a cada 3 s.
- Texto sem promessa de prazo: "Mensagem enviada — o suporte da Prestare vai responder aqui".
- Auditoria do condomínio: abertura e resolução, **sem o texto** (`acao: 'SUPORTE_REMOTO'`, `modulo: 'suporte-conversa'`). A ação `SUPORTE_REMOTO` é criada no plano 1A, Task 4; se o 1B rodar antes, criar aqui.
- Retenção: conversa e mensagens apagadas 180 dias após `resolvida_em`.
- Resolver exige **causa** (uma de `CAUSAS_SUPORTE` = `aparelho_facial`, `agente_local`, `internet_rede`, `cadastro_foto`, `regra_acesso`, `app_conta`, `interfone`, `console`, `duvida_de_uso`, `outro`) e **como foi resolvido** (texto 5–500 caracteres) — base da retroalimentação dos roteiros (decisão do dono, 15/12). Colunas `causa varchar(32) NULL` e `como_resolveu varchar(500) NULL` em `suporte_conversas`.
- Fora: IA, guia de navegação, anexo, pedido de controle de tela, avaliação, aviso por WhatsApp/e-mail.

## Review Focus

1. **Porteiro A lê a conversa do porteiro B** (mesmo condomínio, trocando o id na URL) — 404. Teste na Task 2.
2. **Token de morador do app chamando as rotas do console** — 403 (só `funcionario_portaria` ou síndico). Teste na Task 2.
3. **Duas abas do console abrindo "Pedir ajuda" ao mesmo tempo** — uma conversa só. Teste na Task 2 (segunda criação devolve a existente; corrida resolvida relendo depois do `create`).
4. **Operadora responde enquanto o socket do porteiro está caído** — a mensagem aparece em até 5 s com o painel aberto e o contador de não lidas sobe ao reabrir. Teste na Task 3.
5. **Mensagem com HTML/script** — exibida como texto, nunca interpretada (interpolação Angular, sem `innerHTML`). Teste nas Tasks 3 e 4.

---

### Task 1: Tabelas, modelos e `SuporteConversasService`

**Files:**
- Create: `prisma/sql/2026-12-15-suporte-conversas.sql`
- Modify: `prisma/schema.prisma` (`Suporte_Conversas`, `Suporte_Mensagens`, relação em `Condominios`)
- Create: `apps/api/src/app/suporte-conversas/suporte-conversas.service.ts`, `suporte-conversas.module.ts`
- Test: `apps/api/src/app/suporte-conversas/suporte-conversas.service.spec.ts`

**Interfaces:**
- Produces:
  - `type Abridor = { tipo: 'funcionario_portaria' | 'sindico'; id: number; nome: string }`
  - `abrirOuAtual(idCondominio: number, quem: Abridor, primeira: { texto: string; contexto: object }): Promise<{ conversa: Conversa; nova: boolean }>`
  - `atual(idCondominio: number, quem: Abridor): Promise<Conversa | null>`
  - `mensagens(idConversa: number, depoisDe?: number): Promise<Mensagem[]>` (ordem por `id`, máx. 200)
  - `enviar(idConversa: number, autor: { tipo: 'porteiro' | 'sindico' | 'operadora'; id: number; nome: string }, texto: string): Promise<Mensagem>` — valida tamanho e ritmo; mensagem da operadora em conversa `aberta` não muda o status.
  - `marcarLidas(idConversa: number, lado: 'console' | 'operadora'): Promise<void>` (marca `lida_em` das mensagens do **outro** lado)
  - `assumir(idConversa: number, op: { id: number; nome: string })`, `resolver(idConversa: number, op: { id: number; nome: string }, r: { causa: CausaSuporte; como_resolveu: string })`
  - `CAUSAS_SUPORTE` (readonly, valores da Global Constraints) e `type CausaSuporte`
  - `listarParaCrm(filtro: { status?: 'abertas' | 'resolvidas'; limite?: number }): Promise<ConversaResumo[]>` (abertas primeiro, depois `atualizada_em` desc; resumo com nome do condomínio, quem abriu, `contexto.rota`, esperando desde, não lidas pela operadora)
  - `limparAntigas(agora = new Date()): Promise<number>` (agendado a cada 6 h com `executarComLock`, padrão de `areas-sociais.service.ts:175`)
  - Erros: `BadRequestException('mensagem vazia ou longa demais')`, `HttpException('muitas mensagens, aguarde um minuto', 429)`, `BadRequestException('conversa resolvida')` ao enviar em conversa resolvida.

- [ ] **Step 0:** se o plano 1A não rodou neste worktree, `npm ci` em `click-cond-web/`.
- [ ] **Step 1: SQL** no padrão de `prisma/sql/2026-12-14-interfone-pedido-assumido.sql` (idempotente, "APLICAR ANTES DO DEPLOY"), colunas e índices da seção 9 do spec; FKs `id_condominio` → `Condominios` CASCADE, `id_conversa` → `suporte_conversas` CASCADE. Modelos Prisma com `@@map`. `npx prisma validate` + `generate` → ok.
- [ ] **Step 2: Testes (falham)**:
  - `abrirOuAtual` sem conversa aberta → cria conversa `aberta` + 1ª mensagem do autor; com conversa `aberta` ou `em_atendimento` do mesmo abridor → devolve a existente, `nova: false`, e acrescenta a mensagem.
  - mesma pessoa, outro condomínio → conversas diferentes; outro porteiro, mesmo condomínio → conversas diferentes.
  - corrida: `create` feito e a releitura encontra duas abertas → mantém a de menor id, apaga a outra e devolve a de menor id.
  - `enviar` com `'   '` ou 2001 caracteres → 400; 21ª mensagem em 60 s → 429; em conversa resolvida → 400.
  - `assumir` → `em_atendimento`, `atendente_*` gravados; `resolver` → `resolvida`, `resolvida_em`, `causa`, `como_resolveu`; depois disso, `abrirOuAtual` cria conversa nova.
  - `resolver` sem causa, com causa fora da lista ou com `como_resolveu` < 5 ou > 500 caracteres → 400, nada muda.
  - `contexto` com mais de 8 KB é cortado (erros primeiro) antes de gravar.
  - `limparAntigas` apaga só `resolvida_em < agora − 180 d`.
- [ ] **Step 3: Rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/suporte-conversas` → FAIL. **Step 4: Implementar.** **Step 5: Rodar** → PASS.
- [ ] **Step 6: Commit** — `feat(suporte): conversas de suporte (tabelas e serviço)`

---

### Task 2: Rotas do console e aviso pelo socket

**Files:**
- Create: `apps/api/src/app/suporte-conversas/suporte-conversas.controller.ts` (`@Controller('condominios/:idCondominio/suporte/conversas')`)
- Modify: `apps/api/src/app/app.module.ts` (importar `SuporteConversasModule`); `apps/api/src/app/auditoria/auditoria.service.ts` se `SUPORTE_REMOTO` ainda não existir
- Test: `apps/api/src/app/suporte-conversas/suporte-conversas.controller.spec.ts`

**Interfaces:**
- Consumes: Task 1; `assertTenantStrict`, `isSindicoEstrito`, `idFuncionarioPortariaDoToken`, `idUsuarioDoToken`; `RealtimeGateway.emitirPorteiro/emitToCondominio`.
- Produces: `POST /` (`{ texto, contexto }` → `{ conversa, mensagens }`), `GET /atual` (→ `{ conversa, mensagens, nao_lidas } | null`), `GET /:id/mensagens?depois=`, `POST /:id/mensagens` (`{ texto }`), `POST /:id/lidas`. Abridor: `funcionario_portaria` → `{ tipo: 'funcionario_portaria', id: idFuncionarioPortariaDoToken }`; síndico estrito → `{ tipo: 'sindico', id: idUsuarioDoToken }`; qualquer outro token → 403.
- Produces para a Task 4: `SuporteConversasService.avisarConsole(conversa)` emite `suporte:mensagem` `{ id_conversa }` para o abridor.

- [ ] **Step 1: Testes (falham)**: token de morador → 403; `idCondominio` da URL diferente do token → 403 (`assertTenantStrict`); porteiro pedindo `/:id/mensagens` de conversa de outro porteiro → 404; síndico só vê a conversa que ele abriu; `POST /` grava auditoria `SUPORTE_REMOTO` com descrição "Portaria pediu ajuda ao suporte da Prestare" e `detalhes` **sem** `texto`.
- [ ] **Step 2: Rodar** → FAIL. **Step 3: Implementar.** **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(suporte): rotas do console para pedir ajuda`

---

### Task 3: Console — botão "Ajuda", painel de chat e contexto

**Files:**
- Create: `apps/portaria-web/src/app/ajuda/ajuda.service.ts`, `ajuda-botao.component.ts`, `ajuda-painel.component.ts`, `coletor-erros.ts`
- Modify: `apps/portaria-web/src/app/shell/shell.component.ts` (incluir `<app-ajuda-botao />` no template do shell); `apps/portaria-web/src/app/app.config.ts` (registrar o coletor: `ErrorHandler` que repassa ao padrão + interceptor HTTP que anota `METHOD url → status`)
- Test: `apps/portaria-web/src/app/ajuda/ajuda-painel.component.spec.ts`, `coletor-erros.spec.ts`

**Interfaces:**
- Consumes: Task 2 (rotas e evento), `RealtimeService.on(evento, cb)` (`shared/realtime.service.ts:81`), `RealtimeService.conectado` (signal).
- Produces: `ColetorErros.ultimos(): string[]` (≤ 20, cada ≤ 300 caracteres; só `mensagem` e, para HTTP, `METHOD caminho-sem-query → status`).

- [ ] **Step 1: Testes (falham)**:
  - coletor guarda no máximo 20, corta em 300, remove query string das URLs.
  - painel fechado: botão mostra contador de não lidas vindo de `GET /atual`.
  - primeira mensagem faz `POST /` com `contexto.rota` = rota atual e `contexto.erros` = `ultimos()`; as seguintes, `POST /:id/mensagens`.
  - evento `suporte:mensagem` com o id da conversa atual → busca `GET /:id/mensagens?depois=<último id>`; com outro id → ignora.
  - `conectado()` false com o painel aberto → consulta a cada 5 s (`fakeAsync`); painel fechado → não consulta.
  - mensagem `<img src=x onerror=alert(1)>` aparece como texto literal.
  - conversa resolvida → aviso "Atendimento encerrado" e a próxima mensagem abre conversa nova.
- [ ] **Step 2: Rodar** `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/ajuda` → FAIL.
- [ ] **Step 3: Implementar.** Botão flutuante no canto inferior direito, acima do `<app-painel-chamada />` (não pode cobri-lo); painel lateral de 360 px no desktop, tela cheia abaixo de 900 px; estilo do tema Prestare Dark do console.
- [ ] **Step 4: Rodar** → PASS; `npx nx test portaria-web` → verde; `npx nx build portaria-web` → sem erro.
- [ ] **Step 5: Commit** — `feat(console): botão Ajuda com chat do suporte`

---

### Task 4: API e tela do CRM — aba "Atendimento"

**Files:**
- Create: `apps/api/src/app/crm/crm-atendimento.controller.ts` (`@UseGuards(CrmAdminGuard)` na classe, `@SkipAudit()`); Modify: `apps/api/src/app/crm/crm.module.ts`
- Create: `apps/crm-web/src/app/crm/tabs/crm-atendimento.component.ts` (+ `.html`)
- Modify: `apps/crm-web/src/app/app.routes.ts` (`painel/atendimento`), `apps/crm-web/src/app/crm/crm-page.component.ts` (item de menu "Atendimento" com contador), `crm.service.ts`, `crm.models.ts`
- Test: `apps/api/src/app/crm/crm-atendimento.controller.spec.ts`, `apps/crm-web/src/app/crm/tabs/crm-atendimento.component.spec.ts`

**Interfaces:**
- Consumes: Task 1, Task 2 (`avisarConsole`).
- Produces: `GET /crm/suporte/conversas?status=abertas|resolvidas&limite=`, `GET /crm/suporte/conversas/contagem` (→ `{ abertas, nao_lidas }`), `GET /crm/suporte/conversas/:id` (conversa + contexto + mensagens), `POST /crm/suporte/conversas/:id/mensagens`, `POST /crm/suporte/conversas/:id/assumir`, `POST /crm/suporte/conversas/:id/resolver` (corpo `{ causa, como_resolveu }`), `GET /crm/suporte/causas`, `POST /crm/suporte/conversas/:id/lidas`.

- [ ] **Step 1: Testes da API (falham)**: resposta da operadora chama `avisarConsole`; `resolver` grava auditoria no condomínio da conversa, sem texto; operador sai do token (`sub`, `nome`).
- [ ] **Step 2: Testes da tela (falham)**: lista abertas primeiro com condomínio, quem abriu, tela, tempo esperando; consulta a cada 3 s e para ao destruir; "Assumir" chama a rota; "Resolver" abre um formulário com a lista de causas e o campo "Como foi resolvido" e só envia com os dois preenchidos; "Abrir Suporte do condomínio" só aparece se a aba Suporte existir no drawer (`SubAba` inclui `'suporte'`) e abre o drawer nela; texto com HTML aparece literal.
- [ ] **Step 3: Rodar** os dois specs → FAIL. **Step 4: Implementar.** **Step 5: Rodar** → PASS; `npx nx test api`, `npx nx test crm-web`, `npx nx build crm-web` → verdes.
- [ ] **Step 6: Commit** — `feat(crm): aba Atendimento para o chat de suporte`

---

### Task 5: Publicar (com confirmação do dono antes de cada passo externo)

- [ ] **Step 1:** Revisão do branch inteiro (superpowers:requesting-code-review).
- [ ] **Step 2:** Aplicar `prisma/sql/2026-12-15-suporte-conversas.sql` no RDS (CloudShell + `tunel-rds.sh`, conta 850401152034) e rodar a conferência.
- [ ] **Step 3:** Push em `master` e `main`; `deploy-api.yml` verde até "Verify deployed version"; console (Amplify) e CRM (Vercel) publicados.
- [ ] **Step 4:** Teste em produção no Boa Vista: porteiro de teste abre conversa, operadora responde no CRM, mensagem chega em tempo real, resolver encerra, conversa nova abre.
