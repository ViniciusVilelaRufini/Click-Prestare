# Delivery: correções do dia a dia — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** corrigir os 13 achados do teste do dia a dia do Delivery (2 bugs, 2 lacunas, 9 ajustes).

**Architecture:** API NestJS em `click-cond-web/apps/api/src/app/{delivery,dashboard}` e console Angular zoneless em `click-cond-web/apps/portaria-web/src/app/{delivery,dashboard}`. Sem schema novo.

**Tech Stack:** Angular 20 (signals, sem zone.js), NestJS + Prisma, Jest.

**Spec:** `docs/superpowers/specs/2026-12-15-delivery-dia-a-dia-design.md` (decisões 1–8 com os textos exatos)

Worktree `C:/w/dlv-ux`, branch `feat/delivery-dia-a-dia` (base 9880802f). Comandos a partir de `C:/w/dlv-ux/click-cond-web`: front `npx jest -c apps/portaria-web/jest.config.cts <caminho>`, API `npx jest -c apps/api/jest.config.cts <caminho>`.

## Global Constraints
- Textos pt-BR exatamente como no spec ("Cancelar registro (engano)", "Ninguém tem o app — interfone", "Entregador saiu", "Liberada há", "Retirada por", "Mais de uma unidade — escolha na lista", "Outra pessoa").
- Cores só com tokens do tema (slate/amber/emerald/red, var(--ink), var(--brand)); proibido sky/blue/indigo/cyan/violet/purple/fuchsia.
- Sem zone.js: callbacks assíncronos só gravam signals.
- Morador continua sem poder cancelar AUTORIZADA/RETIRADA_NA_PORTARIA.
- Commits pt-BR terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. Clique duplo / Enter repetido no envio → um único POST (Task 3).
2. "102" com 102 em vários blocos + Enter → nada escolhido, aviso visível; com seta para baixo + Enter → escolhe o destacado (Task 3).
3. Morador (não operador) tentando PATCH CANCELADA em AUTORIZADA → 403/400 como hoje (Task 1).
4. `sem_app` não pode custar uma consulta por atendimento (Task 1).
5. Dashboard: atendimento com vários eventos aparece uma vez, com o último status (Task 2).

---

### Task 1: API delivery — cancelar engano e `sem_app`
**Files:** `apps/api/src/app/delivery/delivery.service.ts`; testes novos `delivery.cancelar-engano.spec.ts` e `delivery.sem-app.spec.ts` (arranjo como `delivery.portaria-registra.spec.ts`).
**Produces:**
- PATCH `CANCELADA` a partir de AUTORIZADA/RETIRADA_NA_PORTARIA, só para operador e com motivo obrigatório.
- `sem_app?: boolean` nos itens AGUARDANDO_AUTORIZACAO de `listarAtendimentos` para operador (escopos `ativos` e `hoje`).
- [ ] Testes que falham:
  - operador cancela AUTORIZADA com motivo → CANCELADA e evento com o motivo;
  - sem motivo → 400;
  - morador → mesma recusa que hoje;
  - RETIRADA_NA_PORTARIA idem;
  - lista com 2 atendimentos AGUARDANDO em unidades com e sem fcm_token → `sem_app` false/true, `apartamentos_Users.findMany` chamado 1 vez;
  - status ≠ AGUARDANDO → sem a chave.
- [ ] Rodar → FAIL. Implementar: confira onde CHEGOU→RECUSADA e AGENDADA→CANCELADA exigem motivo e quem pode cada transição, e reuse esse caminho. Rodar a pasta `delivery` → PASS. Commit `feat(delivery-api): portaria cancela registro feito por engano; lista diz quando ninguém da unidade tem o app`.

### Task 2: API dashboard — um evento por atendimento
**Files:** `apps/api/src/app/dashboard/dashboard.service.ts` (consulta `deliveryEventos` e laço 'Delivery'); teste `dashboard.delivery-eventos.spec.ts`.
- [ ] Teste: 3 eventos do mesmo atendimento (CHEGOU, AUTORIZADA, CONCLUIDA) e 1 de outro → 2 itens 'Delivery'; o do primeiro com "Concluída" e o `quando` do evento mais recente.
- [ ] Implementar: deduplicar por `id_atendimento` mantendo o mais recente. Para não perder atendimentos, busque até 60 eventos (mantendo o recorte de 7 dias) e corte em 15 atendimentos. Rodar a pasta `dashboard` → PASS. Commit `fix(dashboard-api): delivery em Últimos eventos uma linha por entrega`.

### Task 3: Registro — trava de envio e Enter na unidade
**Files:** `apps/portaria-web/src/app/delivery/delivery.store.ts`, `fila/delivery-registro.component.ts/.html`, specs correspondentes.
- [ ] Testes:
  - duas chamadas seguidas de `registrarEntrega()` antes do POST responder → `registrarNaPortaria` chamado 1 vez;
  - `atualizarStatus` com `carregando()` true → não chama a API;
  - unidades {B/102, C/102, D/102}: digitar "102" + Enter → `registro.id_apartamento` null e o texto "Mais de uma unidade — escolha na lista" visível;
  - ArrowDown + Enter → escolhe B/102;
  - "c102" + Enter → C/102.
- [ ] Implementar (`destaque` começa em -1 e volta a -1 a cada mudança do texto). Rodar a pasta `delivery` → PASS. Commit `fix(delivery): clique duplo não registra duas vezes; Enter só escolhe unidade sem ambiguidade`.

### Task 4: Fila, detalhe e status — engano, sem app, textos, retirada
**Files:** `shared/delivery-status.ts`, `fila/delivery-fila.component.html/.ts`, `fila/delivery-detalhe.component.html/.ts`, `delivery.store.ts`, `delivery.model.ts` (`sem_app?: boolean`), specs.
**Consumes:** Task 1 (`sem_app`, CANCELADA em AUTORIZADA/RETIRADA para operador).
- [ ] Testes:
  - detalhe AUTORIZADA mostra "Cancelar registro (engano)" → formulário de motivo com placeholder "Ex.: registrado em duplicidade" → confirma PATCH CANCELADA;
  - RETIRADA_NA_PORTARIA idem;
  - linha e detalhe com `sem_app: true` mostram "Ninguém tem o app — interfone";
  - linha AUTORIZADA mostra "Liberada …" e nunca "Autorizada";
  - botão principal em AUTORIZADA/UNIDADE diz "Entregador saiu";
  - a dica de liberar é o elemento logo depois do botão "Liberar subida";
  - setas: só 3, depois de Agendada, Chegou e Aguardando morador;
  - desfecho "Retirada por Fulano (Morador)" quando o evento CONCLUIDA tem "Retirado por Fulano (Morador)";
  - Enter no motivo confirma;
  - retirada: com moradores [Ana, Bruno] da unidade aparecem os botões "Ana", "Bruno", "Outra pessoa"; clicar "Ana" → retiradoPor "Ana" e relação "Morador";
  - falha ao carregar moradores → só o campo.
- [ ] Implementar. Para moradores, use `MoradoresApi` como `encomendas-page.component.ts:140-165` (lazy, cache por sessão do store, filtro por apto+bloco). `PROXIMOS_STATUS` do front (`delivery-status.ts`) espelha a API. `organizarAcoes` trata CANCELADA nesses status como `cancelar: true` com o rótulo do botão "Cancelar registro (engano)". Para AGENDADA, mantenha "Cancelar aviso". Rodar a pasta `delivery` e `tsc -p apps/portaria-web/tsconfig.app.json --noEmit` → PASS. Commit `feat(delivery): cancelar engano, aviso de unidade sem app, retirada com morador e textos do teste`.

### Task 5: Aba Hoje com busca e grade de atalhos do Dashboard
**Files:** `hoje/delivery-hoje.component.ts/.html` (+spec), `apps/portaria-web/src/styles.css` (`.ps-qbar`), spec do dashboard que confere o CSS.
- [ ] Testes:
  - Hoje com 3 itens; digitar "b101" → só o do B101; vazio da busca → "Nenhuma entrega encontrada.";
  - CSS: `.ps-qbar` com `repeat(6` acima de 1380 px; `.ps-qb:nth-child(-n+3)` com `span 2`; `:nth-child(n+4)` com `span 3`.
- [ ] Implementar, reaproveitando a função de busca da fila (extraia-a para `shared/` se hoje for privada do store). Rodar as pastas `delivery` e `dashboard` → PASS. Commit `feat(delivery): busca na aba Hoje; atalhos do painel sem buraco`.

### Task 6: Verificação
Suíte inteira do front; pastas delivery/dashboard/ocorrencias da API; builds de produção do portaria-web e da API.
