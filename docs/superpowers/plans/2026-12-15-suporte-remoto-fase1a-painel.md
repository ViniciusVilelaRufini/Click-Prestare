# Suporte remoto — Fase 1A: painel de suporte do agente e dos aparelhos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aba "Suporte" na ficha do condomínio no CRM que mostra o estado do agente e dos aparelhos e executa ações de suporte de um catálogo (registros do agente, reiniciar, atualizar, ver fila, procurar aparelhos, ping, foto, abrir porta de teste), tudo registrado.

**Architecture:** Catálogo declarativo na API; cada pedido vira uma linha em `suporte_pedidos`. Três executores: `nuvem` (resolvido na API), `fila_aparelho` (fila de comandos existente) e `agente` (campo novo `suporte` na resposta do poll do condomínio, entregue só a agente que declara a capacidade `suporte`; resultado volta por rota nova). O CRM cria o pedido e consulta o status a cada 2 s.

**Tech Stack:** Agente Node (CommonJS, sem deps em runtime, `node --test`); API NestJS + Prisma (MySQL 8.4), jest; CRM Angular standalone (signals), jest.

**Spec:** `docs/superpowers/specs/2026-12-15-suporte-remoto-agente-design.md` (seções 1–3, 6–8). A Fase 1B (chat "Pedir ajuda", seção 9) tem plano próprio: `docs/superpowers/plans/2026-12-15-suporte-remoto-fase1b-pedir-ajuda.md`.

**Raiz de trabalho:** worktree `C:/w/suporte-remoto` (branch `feat/suporte-remoto`, de `origin/main`). Caminhos abaixo são relativos a `click-cond-web/` salvo indicação.

## Global Constraints

- Nada no caminho do portão: a fila de suporte do agente roda **fora** do despachante de aparelhos e **sem `await` no laço do poll**.
- Ações `age` exigem `confirmado: true` na API; `aparelho.abrir_porta_teste` exige confirmação `digitar_nome`.
- Registros do agente saem saneados: sem token do agente (atual e anterior), `api_password`, `Authorization`/`Digest`, base64 > 200 caracteres (`[base64 omitido]`), CPF (`***`); teto 512 KB após saneamento (corta as linhas mais antigas e marca `cortado: true`); padrão 500 linhas, máximo 5000.
- Retenção: `suporte_pedidos` 90 dias; `resultado` de `agente.registros` vira `null` com `erro = 'descartado'` depois de 7 dias.
- Condomínio desativado (decisão do dono): **nenhuma ação desce**; só `agente.estado`. Todo `POST pedidos` → 403 "condomínio desativado". `pollCondominioInativo` não muda.
- No máximo **1 pedido não concluído** por (condomínio, ação, aparelho): repetir devolve o pedido em curso.
- Expiração: `pendente` não entregue em 2 min → `expirado` (erro "agente offline"); `entregue` sem resultado no prazo da ação (registros 60 s, reiniciar 6 min, fila_ver 60 s) → `expirado`.
- Auditoria: ação nova `SUPORTE_REMOTO`, `modulo: 'suporte-remoto'`, descrição legível ("Suporte Prestare reiniciou o agente"); para `age` registra na criação e na conclusão; para `le` só na conclusão.
- Gate do canal de agente: capacidade `suporte` no poll (`?capacidades=...,suporte`), não versão. Agente sem a capacidade: ações `agente` aparecem desabilitadas com "atualize o agente".
- Migração SQL aplicada no RDS (CloudShell + túnel SSM) **antes** do push; push em `master` e `main`; agente = release `agent-v<versão>`.

## Review Focus

1. **Duas instâncias da API no poll ao mesmo tempo** — o mesmo pedido não pode ir a dois polls. `pegarParaAgente` usa `updateMany` condicional por id (`pendente`→`entregue`) e só devolve os que ele mesmo virou. Teste na Task 2.
2. **Resultado de um pedido de outro condomínio, ou de um pedido já expirado** — a rota de resultado responde 404 e não grava nada. Teste na Task 3.
3. **Log com o token no meio de uma URL** (`/condo/<token>/poll`) e com a senha do aparelho num erro do driver — tem que sair mascarado. Teste na Task 5.
4. **Agente reinicia no meio de um cadastro** — "reiniciar" só sai com `despachante.ocioso()`; com a fila ocupada, espera (teto de 5 min). Teste na Task 6.
5. **Operador clica duas vezes em "Abrir porta"** — o segundo POST devolve o pedido em curso, não abre de novo. Teste na Task 4.

---

### Task 1: Tabela `suporte_pedidos`, modelo Prisma e catálogo

**Files:**
- Create: `prisma/sql/2026-12-15-suporte-pedidos.sql`
- Modify: `prisma/schema.prisma` (modelo `Suporte_Pedidos` + relações em `Condominios` e `Facial_Devices`)
- Create: `apps/api/src/app/suporte/suporte-catalogo.ts`
- Test: `apps/api/src/app/suporte/suporte-catalogo.spec.ts`

**Interfaces:**
- Produces: `AcaoSuporte` (campos exatamente como na seção 1 do spec), `CATALOGO_SUPORTE: readonly AcaoSuporte[]`, `acaoDoCatalogo(id: string): AcaoSuporte | null`, `PRAZO_EXECUCAO_MS: Record<string, number>` (`agente.registros` 60 000, `agente.reiniciar` 360 000, `agente.fila_ver` 60 000), `PRAZO_ENTREGA_MS = 120_000`. Modelo Prisma `suporte_Pedidos` com as colunas da seção 2 do spec.

- [ ] **Step 0: Preparar o worktree** — `cd C:/w/suporte-remoto/click-cond-web && npm ci` (gera o Prisma client pelo `postinstall`). Esperado: termina sem erro.
- [ ] **Step 1: Escrever o SQL** no padrão de `prisma/sql/2026-12-14-interfone-pedido-assumido.sql` (comentário de cabeçalho com "APLICAR ANTES DO DEPLOY", idempotente com `information_schema`, `SET SESSION lock_wait_timeout = 10`). `CREATE TABLE IF NOT EXISTS suporte_pedidos` com as colunas, FKs (`id_condominio` → `Condominios.id` ON DELETE CASCADE; `id_device` → `Facial_Devices.id` ON DELETE SET NULL) e índices `(id_condominio, criado_em)` e `(id_condominio, status)`; `SELECT` de conferência no fim.
- [ ] **Step 2: Modelo Prisma** `Suporte_Pedidos` com `@@map("suporte_pedidos")`, nomes de índice/FK iguais ao SQL. Rodar `npx prisma validate --schema=prisma/schema.prisma && npx prisma generate --schema=prisma/schema.prisma`. Esperado: válido.
- [ ] **Step 3: Teste do catálogo (falha)**

```ts
describe('CATALOGO_SUPORTE', () => {
  it('ids únicos', () => expect(new Set(CATALOGO_SUPORTE.map(a => a.id)).size).toBe(CATALOGO_SUPORTE.length));
  it('fase 1 tem exatamente estas ações', () => expect(CATALOGO_SUPORTE.map(a => a.id).sort()).toEqual([
    'agente.atualizar','agente.estado','agente.fila_ver','agente.registros','agente.reiniciar',
    'aparelho.abrir_porta_teste','aparelho.foto','aparelho.ping','rede.procurar'].sort()));
  it('toda ação "age" pede confirmação', () =>
    CATALOGO_SUPORTE.filter(a => a.natureza === 'age').forEach(a => expect(a.confirmacao).not.toBe('nenhuma')));
  it('abrir porta pede digitar o nome', () => expect(acaoDoCatalogo('aparelho.abrir_porta_teste')!.confirmacao).toBe('digitar_nome'));
  it('fase 1: só a operadora pode pedir', () => CATALOGO_SUPORTE.forEach(a => expect(a.quemPode).toEqual(['operadora'])));
  it('executores', () => {
    expect(acaoDoCatalogo('agente.registros')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.reiniciar')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.fila_ver')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.estado')!.executor).toBe('nuvem');
    expect(acaoDoCatalogo('aparelho.ping')!.executor).toBe('fila_aparelho');
  });
  it('id desconhecido → null', () => expect(acaoDoCatalogo('x.y')).toBeNull());
});
```

- [ ] **Step 4: Rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/suporte/suporte-catalogo.spec.ts` → FAIL (módulo não existe).
- [ ] **Step 5: Implementar `suporte-catalogo.ts`** com as 9 ações da Fase 1 (natureza/confirmação/executor da tabela da seção 1 do spec; `descricao` em uma frase, pensada para virar descrição de ferramenta da IA). `alvo: 'aparelho'` para as `aparelho.*`.
- [ ] **Step 6: Rodar o teste** → PASS.
- [ ] **Step 7: Commit** — `git add prisma/ apps/api/src/app/suporte/ && git commit -m "feat(suporte): tabela suporte_pedidos e catálogo de ações"`

---

### Task 2: `SuportePedidosService` — criar, entregar ao agente, resultado, expirar, limpar

**Files:**
- Create: `apps/api/src/app/suporte/suporte-pedidos.service.ts`, `apps/api/src/app/suporte/suporte-pedidos.module.ts` (só Prisma; exporta o serviço — importado pelo `FacialModule` e pelo `SuporteModule`, sem ciclo)
- Test: `apps/api/src/app/suporte/suporte-pedidos.service.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`acaoDoCatalogo`, `PRAZO_*`, `prisma.suporte_Pedidos`).
- Produces:
  - `criar(entrada: { idCondominio: number; acao: string; idDevice?: number | null; args?: object | null; solicitante: { tipo: 'operadora'; id: number; nome: string }; canal: 'crm' }): Promise<{ pedido: PedidoSuporte; reaproveitado: boolean }>` — só grava; **não** valida permissão (Task 4 valida). Se já existe pedido com o mesmo (condomínio, ação, aparelho) em `pendente|entregue`, devolve esse com `reaproveitado: true`.
  - `pegarParaAgente(idCondominio: number, max = 3): Promise<Array<{ id: string; acao: string; args: object | null; ttl_ms: number }>>` — só ações com executor `agente`.
  - `registrarResultado(idCondominio: number, id: string, r: { ok: boolean; erro?: string; dados?: unknown }): Promise<boolean>` — `false` se não existe, é de outro condomínio ou não está `entregue`.
  - `concluir(id: string, r: { ok: boolean; erro?: string; dados?: unknown }): Promise<void>` — usado pelos executores `nuvem`/`fila_aparelho`.
  - `obter(idCondominio: number, id: string): Promise<PedidoSuporte | null>`, `listar(idCondominio: number, limite = 50): Promise<PedidoSuporte[]>`.
  - `expirarVencidos(agora = new Date()): Promise<number>` (a cada 60 s) e `limpar(agora = new Date()): Promise<void>` (a cada 6 h) — agendados em `onModuleInit` com `setInterval(...).unref?.()` dentro de `executarComLock(this.prisma, 'suporte:expirar' | 'suporte:limpar', ...)`, padrão de `areas-sociais.service.ts:175`.
  - `PedidoSuporte` = linha com `args`/`resultado` já parseados.

- [ ] **Step 1: Testes (falham)** com prisma em objeto de `jest.fn()` (padrão dos specs da API):
  - `criar` grava `status 'pendente'`, `expira_em = criado_em + 120 s`, `id` hex de 32.
  - `criar` com pedido em curso igual → devolve o mesmo id, `reaproveitado: true`, nenhum `create`.
  - `pegarParaAgente`: chama `updateMany({ where: { id, status: 'pendente' }, data: { status: 'entregue', entregue_em, expira_em: agora + PRAZO_EXECUCAO_MS[acao] } })` por pedido e **só devolve os com `count === 1`** (simular `count: 0` para um deles → fora da lista); `ttl_ms` = prazo − 3000.
  - `pegarParaAgente` não devolve ações de executor `nuvem`/`fila_aparelho`.
  - `registrarResultado` de outro condomínio → `false`, sem `update`; de pedido `expirado` → `false`; ok → `status 'concluido'`, falha → `'falhou'` com `erro` cortado em 500.
  - `expirarVencidos`: `pendente` vencido → `expirado` com erro `'agente offline'`; `entregue` vencido → `expirado` com erro `'sem resposta do agente'`.
  - `limpar`: apaga `criado_em < agora − 90 d`; zera `resultado` de `agente.registros` com `criado_em < agora − 7 d` e grava `erro: 'descartado'`.
- [ ] **Step 2: Rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/suporte/suporte-pedidos.service.spec.ts` → FAIL.
- [ ] **Step 3: Implementar** o serviço (`randomBytes(16).toString('hex')` para o id; `resultado` gravado com `JSON.stringify`).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(suporte): serviço de pedidos com entrega única e expiração`

---

### Task 3: Canal de agente na API — poll e rota de resultado

**Files:**
- Modify: `apps/api/src/app/facial/agent.controller.ts` (`condoPoll`, nova rota)
- Modify: `apps/api/src/app/facial/agent-bridge.service.ts` (capacidade `suporte`, no padrão de `marcarCapacidadeCredencial`/`agenteFalaCredencial`)
- Modify: `apps/api/src/app/common/limite-corpo.ts` (`ROTAS_HARDWARE`)
- Modify: `apps/api/src/app/facial/facial.module.ts` (importar `SuportePedidosModule`)
- Test: `apps/api/src/app/facial/agent.controller.suporte.spec.ts`

**Interfaces:**
- Consumes: Task 2 (`pegarParaAgente`, `registrarResultado`).
- Produces: `AgentBridgeService.marcarCapacidadeSuporte(idCondominio: number, declara: boolean): Promise<void>` e `agenteFalaSuporte(idCondominio: number): Promise<boolean | null>` (chave `agente:cap-suporte:{id}`, TTL e memo de 60 s iguais aos da credencial). Resposta do poll ganha `suporte?: Array<{ id; acao; args; ttl_ms }>`. Rota `POST /api/facial/agent/condo/:token/suporte/:id/resultado` com corpo `{ ok: boolean; erro?: string; dados?: unknown }` → `{ ok: true }` ou 404.

- [ ] **Step 1: Testes (falham)**:
  - poll com `capacidades=...,suporte` e token do condomínio → corpo tem `suporte` com o que `pegarParaAgente` devolveu.
  - poll **sem** `suporte` → sem o campo e `pegarParaAgente` não é chamado.
  - poll com token de dispositivo (`soDispositivo != null`) → sem o campo.
  - condomínio inativo → caminho `pollCondominioInativo` inalterado (sem `suporte`).
  - rota de resultado: `registrarResultado` devolve `false` → `NotFoundException`; `true` → `{ ok: true }`; o `idCondominio` passado é o do token (`escopo`), nunca do corpo.
- [ ] **Step 2: Rodar** → FAIL.
- [ ] **Step 3: Implementar.** No `condoPoll`, depois de `marcarCapacidadeCredencial`: `marcarCapacidadeSuporte(idCondominio, listaCapacidades.includes('suporte'))` (falha não derruba o poll) e, se declara e `soDispositivo == null`, `suporte: await this.pedidos.pegarParaAgente(idCondominio).catch(() => [])`. Rota nova `@Public()` + `@TokenAgente()` igual às vizinhas, escopo do condomínio inteiro. Em `ROTAS_HARDWARE` trocar `(result|event)` por `(result|event|suporte\/[0-9a-f]{32}\/resultado)` (limite de hardware = 10 MB; o agente já corta em 512 KB).
- [ ] **Step 4: Rodar** → PASS. Rodar também `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial` → sem regressão.
- [ ] **Step 5: Commit** — `feat(suporte): canal de nível de agente no poll do condomínio`

---

### Task 4: Executores e auditoria — `SuporteService.pedir`

**Files:**
- Create: `apps/api/src/app/suporte/suporte.service.ts`, `apps/api/src/app/suporte/suporte.module.ts`
- Modify: `apps/api/src/app/auditoria/auditoria.service.ts` (`'SUPORTE_REMOTO'` em `AuditoriaAcao`)
- Modify: `apps/api/src/app/facial/facial.service.ts` (`abrirDispositivoInterno`: `ctx.origem` aceita `'suporte_remoto'`)
- Test: `apps/api/src/app/suporte/suporte.service.spec.ts`

**Interfaces:**
- Consumes: Task 1, Task 2, Task 3 (`agenteFalaSuporte`), `AgentBridgeService.getTelemetria/isOnline/isDeviceOnline/pedirVerificacaoDeAtualizacao`, `DescobertaService.pedirProcura/listar`, `FacialDeviceClientService` (ping, snapshot), `FacialService.abrirDispositivoInterno`, `AuditoriaService.registrar`. `SuporteModule` importa `FacialModule` e `SuportePedidosModule` e **não** importa o `CrmModule` (a lista de aparelhos é lida direto de `facial_Devices`, como `CrmService.terminaisFaciais` faz).
- Produces:
  - `estado(idCondominio: number): Promise<EstadoSuporte>` — `{ condominioAtivo, agente: { online, ultimoPollEm, versao, so, iniciadoEm, eventosPendentes, atualizacao, falaSuporte }, aparelhos: Array<terminal + { ouvinteAtivo, ultimoErro, relogioDesvioS } & { acoes: Array<{ id; disponivel: boolean; motivo?: string }> }>, acoesAgente: Array<{ id; disponivel; motivo? }> }`.
  - `pedir(idCondominio: number, entrada: { acao: string; idDevice?: number; args?: object; confirmado?: boolean }, operador: { id: number; nome: string }): Promise<PedidoSuporte>`.
  - Motivos de indisponibilidade (texto exato): `'condomínio desativado'`, `'agente offline'`, `'atualize o agente'`, `'aparelho desativado'`.

- [ ] **Step 1: Testes (falham)**:
  - ação inexistente → `BadRequestException`; `idDevice` de outro condomínio → `NotFoundException`.
  - ação `age` sem `confirmado` → `BadRequestException('confirmação obrigatória')`.
  - condomínio inativo → `ForbiddenException('condomínio desativado')` para **qualquer** ação (inclusive `le`).
  - ação `agente` com `agenteFalaSuporte` false/null → `BadRequestException('atualize o agente')`, nada gravado.
  - `aparelho.abrir_porta_teste` → chama `abrirDispositivoInterno(id, { origem: 'suporte_remoto', tipoPessoa: 'suporte', nomePessoa: 'Suporte Prestare (Fulano)' })` e conclui o pedido com `{ ok, erro, incerto }`.
  - dois `pedir` iguais seguidos → o segundo devolve o mesmo pedido e **não** chama `abrirDispositivoInterno` de novo.
  - `agente.atualizar` → `pedirVerificacaoDeAtualizacao` e conclui `ok`.
  - `rede.procurar` → `pedirProcura`; o pedido fica `entregue` e conclui (em `obter`, Task 5) quando `descoberta.listar().recebido_em > criado_em`, com `dados: { achados, avisos }`.
  - auditoria: `age` registra 2× (criação + conclusão), `le` 1× (conclusão), sempre `acao: 'SUPORTE_REMOTO'`, `modulo: 'suporte-remoto'`, `autor_tipo: 'crm_admin'`, `autor_id` do operador explícitos (a conclusão roda fora da requisição).
  - `estado` com condomínio inativo → todas as ações `disponivel: false, motivo: 'condomínio desativado'`.
- [ ] **Step 2: Rodar** → FAIL.
- [ ] **Step 3: Implementar.** Executores `fila_aparelho`/`nuvem` rodam soltos (`void this.executar(pedido)`) e terminam em `pedidos.concluir`. `ping` → `FacialDeviceClientService` com o mesmo método que a rota de ping do portal usa; `foto` → idem para snapshot (devolve `dados: { imagemBase64 }`).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(suporte): executores, regras de pedido e auditoria SUPORTE_REMOTO`

---

### Task 5: API do CRM

**Files:**
- Create: `apps/api/src/app/crm/crm-suporte.controller.ts`
- Modify: `apps/api/src/app/crm/crm.module.ts` (controller na lista; importar `SuporteModule`)
- Test: `apps/api/src/app/crm/crm-suporte.controller.spec.ts`

**Interfaces:**
- Consumes: Task 4 (`estado`, `pedir`), Task 2 (`obter`, `listar`).
- Produces (todas com `@UseGuards(CrmAdminGuard)` na classe): `GET /crm/suporte/catalogo` (catálogo sem `executor`), `GET /crm/clientes/:id/suporte/estado`, `POST /crm/clientes/:id/suporte/pedidos` (corpo `{ acao, id_device?, args?, confirmado? }` → `PedidoSuporte`), `GET /crm/clientes/:id/suporte/pedidos/:pid`, `GET /crm/clientes/:id/suporte/pedidos?limite=50` (máx. 200). `@SkipAudit()` (a auditoria é explícita).

- [ ] **Step 1: Testes (falham)**: guard aplicado na classe (metadado); `POST` repassa `{ id: user.sub, nome: user.nome }` como operador; `GET pedido` de outro condomínio → 404; `limite=999` → 200.
- [ ] **Step 2: Rodar** → FAIL. **Step 3: Implementar.** **Step 4: Rodar** → PASS; `npx nx test api` inteiro → verde.
- [ ] **Step 5: Commit** — `feat(crm): rotas da aba Suporte`

---

### Task 6: Agente — registros (buffer, leitura do log, saneador)

**Files:**
- Create: `agent/src/core/registros.js`
- Modify: `agent/src/index.js` (instalar o buffer no topo, antes do primeiro `console.*`)
- Test: `agent/test/core-registros.test.js`

**Interfaces:**
- Produces: `instalarBuffer(consoleAlvo = console, max = 5000): { linhas(): string[] }` (envolve `log/warn/error`, prefixa `[ISO] [nível]`); `lerFimDoLog(dir: string, n: number): string[] | null` (lê `agent-service.log` e completa com `agent-service.1.log`; `null` se nenhum existe); `sanear(linhas: string[], segredos: string[]): string[]`; `montarRegistros({ dir, buffer, n, nivel: 'erro'|'aviso'|'tudo', texto?, segredos }): { linhas: string[]; fonte: 'arquivo'|'memoria'; cortado: boolean }`.

- [ ] **Step 1: Testes (falham)** (`node:test` + `assert`, arquivos em `fs.mkdtempSync`):
  - buffer guarda no máximo `max` linhas e mantém a ordem.
  - `lerFimDoLog` com 300 linhas no `.log` e 400 no `.1.log`, pedindo 500 → 200 do `.1.log` seguidas das 300 do `.log`.
  - `sanear`: `GET /api/facial/agent/condo/abc123token/poll` com segredo `abc123token` → `.../condo/***/poll`; `"api_password":"s3nha"` → `"api_password":"***"`; `Authorization: Digest username="admin", response="ff.."` → `Authorization: ***`; base64 de 300 caracteres → `[base64 omitido]`; `123.456.789-09` e `12345678909` → `***`.
  - `montarRegistros` com `nivel: 'erro'` só devolve linhas de `console.error`/`[erro]`; com resultado > 512 KB corta as mais antigas e `cortado: true`.
- [ ] **Step 2: Rodar** `cd agent && node --test test/core-registros.test.js` → FAIL.
- [ ] **Step 3: Implementar.** **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(agente): leitura saneada dos registros para o suporte`

---

### Task 7: Agente — fila de suporte, reiniciar, ver fila, capacidade

**Files:**
- Create: `agent/src/core/suporte.js`
- Modify: `agent/src/core/capacidades.js` (`'suporte'` em `CAPACIDADES`)
- Modify: `agent/src/core/fila-offline.js` (exportar `estadoDaFila()`; guardar o último erro do flush)
- Modify: `agent/src/index.js` (ler `body.suporte` no laço; saída do reinício no fim da iteração)
- Test: `agent/test/core-suporte.test.js`, ajustar `agent/test/core-fila-offline.test.js`

**Interfaces:**
- Consumes: Task 6 (`montarRegistros`), `despachante.ocioso()`.
- Produces: `criarSuporte({ executores: Record<string, (args) => Promise<{ ok: boolean; erro?: string; dados?: unknown }>>, postarResultado: (id, resultado) => Promise<void>, log }): { receber(lista: unknown): void; reinicioPendente(): boolean; sairSeReinicioPendente(ocioso: boolean, sair: (code: number) => void): boolean }`. `estadoDaFila(): { pendentes: number; mais_antigo_em: string | null; primeiro_tipo: string | null; ultimo_erro: string | null }`.

- [ ] **Step 1: Testes (falham)**:
  - `receber` é síncrono e não espera execução (executor que demora 1 s; `receber` volta em < 50 ms).
  - pedidos rodam um por vez, na ordem; o mesmo `id` recebido duas vezes executa uma vez.
  - entrada torta (`null`, sem `id`, `acao` desconhecida) → desconhecida devolve `{ ok: false, erro: 'ação desconhecida: x' }`, tortas são ignoradas.
  - `agente.reiniciar`: posta `{ ok: true }` **antes** de marcar o reinício; `sairSeReinicioPendente(false, sair)` não chama `sair`; `(true, sair)` chama `sair(0)` uma vez; teto de 5 min chama `sair(0)` mesmo ocupado (relógio injetável).
  - `estadoDaFila` com 3 linhas na fila e flush que recebeu HTTP 503 → `{ pendentes: 3, primeiro_tipo: <tipo da 1ª linha>, ultimo_erro: 'HTTP 503' }`.
- [ ] **Step 2: Rodar** `node --test test/core-suporte.test.js test/core-fila-offline.test.js` → FAIL.
- [ ] **Step 3: Implementar.** No `index.js`, logo depois de `verificacaoForcada.pedir`: `suporte.receber(body.suporte)`; no fim da iteração, ao lado de `atualizador.sairSeReinicioPendente()`: `suporte.sairSeReinicioPendente(despachante.ocioso(), process.exit)`. `postarResultado` = `cloudRequest('POST', \`/api/facial/agent/condo/${token}/suporte/${id}/resultado\`, r)`. Executores: `agente.registros` → `montarRegistros` com `segredos = [token, tokenAnterior, ...senhas dos devices atuais]`; `agente.fila_ver` → `estadoDaFila()`.
- [ ] **Step 4: Rodar** `npm test` (todos os testes do agente) → PASS. Rodar o harness (`agent/harness/README.md`) e conferir que o poll segue a cada ~2 s com um pedido `agente.registros` em curso.
- [ ] **Step 5: Commit** — `feat(agente): pedidos de suporte fora do caminho do portão`

---

### Task 8: CRM — aba Suporte

**Files:**
- Modify: `apps/crm-web/src/app/crm/crm.service.ts` (`CrmApi`), `crm.models.ts`
- Create: `apps/crm-web/src/app/crm/cliente/suporte/suporte-aba.component.ts` (+ `.html`), `suporte-registros.component.ts`
- Modify: `apps/crm-web/src/app/crm/cliente/cliente-drawer.component.ts` (`SubAba` + `'suporte'`), `.html` (botão da aba e `@if` do painel)
- Test: `apps/crm-web/src/app/crm/cliente/suporte/suporte-aba.component.spec.ts`

**Interfaces:**
- Consumes: Task 5 (rotas e formas).
- Produces: `CrmApi.suporteEstado(id)`, `suportePedir(id, corpo)`, `suportePedido(id, pid)`, `suporteHistorico(id, limite?)`.

- [ ] **Step 1: Testes (falham)** com `HttpTestingController`:
  - ação indisponível renderiza `disabled` com o `motivo` visível ("atualize o agente").
  - clicar em "Reiniciar agente" abre confirmação; só depois do "Confirmar" faz `POST` com `confirmado: true`.
  - "Abrir porta" só habilita o Confirmar quando o texto digitado é igual ao nome do aparelho.
  - após o `POST`, consulta `GET pedidos/:pid` a cada 2 s (`fakeAsync` + `tick(2000)`) até `concluido|falhou|expirado` e para; ao destruir o componente, para.
  - condomínio desativado → só o bloco de estado, sem botões.
- [ ] **Step 2: Rodar** `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/cliente/suporte` → FAIL.
- [ ] **Step 3: Implementar** com o layout da seção 7 do spec e os componentes de UI do CRM (`modal-shell`, `toast`). Registros: filtro de texto e nível, botão copiar, aviso "cortado".
- [ ] **Step 4: Rodar** → PASS; `npx nx test crm-web` → verde; `npx nx build crm-web` → sem erro.
- [ ] **Step 5: Commit** — `feat(crm): aba Suporte na ficha do condomínio`

---

### Task 9: Publicar (com confirmação do dono antes de cada passo externo)

- [ ] **Step 1:** Subir `AGENT_VERSION` em `agent/src/versao.js` (`AAAA.MM.DD`), `npm run build:exe` em `agent/`. Esperado: `click-agent.exe` + `.sha256`.
- [ ] **Step 2:** Revisão do branch inteiro (superpowers:requesting-code-review).
- [ ] **Step 3:** Aplicar `prisma/sql/2026-12-15-suporte-pedidos.sql` no RDS pelo CloudShell + `tunel-rds.sh` (conta 850401152034, sa-east-1) e rodar o `SELECT` de conferência. Esperado: tabela com as colunas e índices.
- [ ] **Step 4:** Push em `master` e `main`; acompanhar o `deploy-api.yml` até o passo "Verify deployed version" verde.
- [ ] **Step 5:** `gh release create agent-v<versão> click-agent.exe click-agent.exe.sha256 --latest`; no CRM, "Atualizar" no Boa Vista e conferir na aba Suporte que `falaSuporte` virou true.
- [ ] **Step 6:** Teste em produção só de leitura: `agente.estado`, `agente.registros` (conferir que não há token/senha), `agente.fila_ver`, `aparelho.ping`. Ações `age` só com o dono acompanhando.
