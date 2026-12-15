# Suporte remoto — polimento da Fase 1 + Fase 2 (aparelho) + Fase 3 (conferência) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir os detalhes de tela vistos em produção; acrescentar à aba Suporte as ações de aparelho `aparelho.info`, `aparelho.relogio_acertar`, `aparelho.reiniciar` (Fase 2) e a conferência facial × nuvem `conferencia.ver` / `conferencia.corrigir` (Fase 3).

**Architecture:** Fase 2 = três tipos novos de comando de aparelho pela fila existente (`AgentBridgeService.enqueue`), implementados nos drivers do agente; liberados no catálogo por marca (`dahua`) e por versão mínima do agente (telemetria). Fase 3 = função `conferirDispositivo(device, { corrigir })` na API, extraída de `tickFantasmas` conforme o spec da etapa 2, chamada só sob pedido pelo executor `nuvem`.

**Tech Stack:** igual à Fase 1 (agente Node sem deps, `node --test`; API NestJS/Prisma, jest; CRM e console Angular, jest).

**Spec:** `docs/superpowers/specs/2026-12-15-suporte-remoto-agente-design.md` seções 4 e 5; etapa 2: `click-cond-web/docs/superpowers/specs/2026-09-24-agente-etapa2-conferencia-facial-design.md` (regras de "esperadas", exclusões, limite de 100). Entrega da Fase 1 e polimentos: `docs/operacao/suporte-remoto-fase1-entrega-2026-12-15.md`.

**Raiz:** `C:/w/suporte-remoto` (branch `feat/suporte-remoto`), caminhos relativos a `click-cond-web/`.

## Global Constraints

- Nada no caminho do portão: comandos novos seguem a fila por aparelho com prazo curto (API ×1 = 15 s; agente 10 s).
- `aparelho.reiniciar` e `conferencia.corrigir` são `age`: `reiniciar` com confirmação `digitar_nome`; `corrigir` com `simples`.
- Só `dahua` liberado no catálogo para `info`, `relogio_acertar`, `reiniciar` (as outras marcas ficam implementadas no agente e testadas no mock, mas `marcas: ['dahua']` até bancada).
- Versão mínima do agente para as 3 ações novas: `VERSAO_AGENTE_COM_SUPORTE_APARELHO = '2026.12.15.1'` (comparada com `compararVersoesAgente` sobre `telemetria.versao`); abaixo dela → indisponível com motivo `'atualize o agente'`.
- Conferência só para `tipo === 'facial'` de fabricante em `FABRICANTES_COM_LISTAGEM`; limite de 100 regravações por pedido; nunca remove nem regrava com lista incompleta (falha de listagem → erro no resultado, nada muda).
- Condomínio desativado: nada novo desce (regra da Fase 1 vale para tudo).
- Auditoria: as ações novas usam `descricaoAuditoria` com frases legíveis ("Suporte Prestare reiniciou o aparelho X", "… acertou o relógio do aparelho X", "… consultou as informações do aparelho X", "… conferiu os cadastros do aparelho X", "… corrigiu os cadastros do aparelho X (N regravados, M removidos)").

## Review Focus

1. **Reiniciar um aparelho já offline** — o pedido falha com o motivo claro, sem travar a fila do aparelho.
2. **Resposta do `getSoftwareVersion`/`getSerialNo` em formato inesperado** (linhas `key=value` variam por firmware) — `info` devolve o que conseguir ler, campos ausentes como `null`, nunca erro.
3. **Conferência de facial com milhares de usuários** — a listagem e o cruzamento não podem estourar o prazo do pedido (executor nuvem roda solto; o pedido conclui quando termina; prazo do pedido = 5 min).
4. **Conferência ao mesmo tempo que o `tickFantasmas` horário** — as duas não podem remover/regravar em paralelo o mesmo aparelho (usar o mesmo lock por aparelho, ou `executarComLock` com chave `facial:conferir:{deviceId}` nas duas).
5. **Pessoa em área social que exige reserva** — não conta como esperada no facial da área (exclusão do spec da etapa 2).

---

### Task 1: Polimento da Fase 1 (console + CRM)

**Files:** `apps/portaria-web/src/app/ajuda/ajuda-painel.component.*`; `apps/crm-web/src/app/crm/cliente/suporte/suporte-aba.component.*`; `apps/crm-web/src/app/crm/crm-page.component.ts`; specs ao lado.

- [ ] **Step 1: Testes (falham):**
  - console: depois que chega mensagem da operadora, o aviso "Mensagem enviada — o suporte da Prestare vai responder aqui" não aparece mais (só aparece enquanto a última mensagem é do porteiro).
  - aba Suporte: resultado do Ping mostra **uma** frase ("Aparelho respondeu." ou "Sem resposta: <motivo>"); resultado de `agente.atualizar` mostra "Pedido de atualização enviado ao agente." (nunca `null`); resultado de `rede.procurar` mostra uma lista (IP, fabricante/modelo, nº de série, "já cadastrado" quando `id_dispositivo`), e os `avisos`, nunca JSON cru; resultado sem dados (`null`) não renderiza nada.
  - CRM: o selo do menu Atendimento atualiza a cada 15 s (era 30 s) e logo após o operador abrir/responder/resolver uma conversa.
- [ ] **Step 2:** rodar `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/ajuda` e `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm` → FAIL.
- [ ] **Step 3:** implementar. **Step 4:** testes → PASS; `nx build` dos dois apps ok.
- [ ] **Step 5: Commit** — `fix(suporte): detalhes de tela vistos em produção`

---

### Task 2: Agente — `info`, `relogio_acertar`, `reiniciar` nos drivers

**Files:** `agent/src/drivers/dahua-facial.js`, `hikvision-facial.js`, `controlid-facial.js`; `agent/src/core/despacho.js` (`PRAZO_POR_TIPO`); `agent/harness/mock-device.js` (endpoints para os testes); `agent/src/versao.js` (`'2026.12.15.1'`); testes `agent/test/drivers-*.test.js`.

**Interfaces (resultado de cada tipo, igual nas três marcas):**
- `info` → `{ ok: true, dados: { modelo: string|null, firmware: string|null, numero_serie: string|null, hora_aparelho: string|null /* ISO */, desvio_s: number|null } }`.
- `relogio_acertar` → `{ ok: true, dados: { acertado_para: string /* ISO, hora da nuvem */, desvio_antes_s: number|null } }` (Dahua: reaproveitar `acertarRelogio(device, true)` e `medirDesvioDoRelogio`; devolver erro claro se o `setCurrentTime` não der 2xx).
- `reiniciar` → `{ ok: true, dados: { reiniciando: true } }` assim que o aparelho aceitar o pedido.
- Endpoints: Dahua `magicBox.cgi?action=getDeviceType|getSoftwareVersion|getSerialNo`, `global.cgi?action=getCurrentTime|setCurrentTime`, `magicBox.cgi?action=reboot`; Hikvision `GET /ISAPI/System/deviceInfo`, `GET|PUT /ISAPI/System/time`, `PUT /ISAPI/System/reboot`; Control iD `POST /system_information.fcgi`, `POST /set_system_time.fcgi`, `POST /reboot.fcgi` (conferir payloads na documentação do fabricante; marcar no código o que não foi validado em campo).
- Fallback REST genérico: os três tipos → `{ ok:false, error:'não suportado por este aparelho' }`.

- [ ] **Step 1: Testes (falham)** contra `harness/mock-device.js` (acrescentar as rotas): parse de `getSoftwareVersion` com `version=4.000.0000000.1.R,build:2023-03-01` → firmware `'4.000.0000000.1.R'`; campo ausente → `null` sem erro; `relogio_acertar` devolve `acertado_para` e o mock recebeu `setCurrentTime`; `reiniciar` chama a rota de reboot uma vez; aparelho que responde 401 → `ok:false` com o motivo de credencial; `PRAZO_POR_TIPO` tem os três tipos com 10 s.
- [ ] **Step 2:** `cd agent && node --test test/drivers-dahua-facial.test.js test/drivers-hikvision-facial.test.js test/drivers-controlid-facial.test.js test/core-despacho.test.js` → FAIL.
- [ ] **Step 3:** implementar; subir `AGENT_VERSION` para `'2026.12.15.1'`.
- [ ] **Step 4:** `npm test` e `npm run build` → PASS.
- [ ] **Step 5: Commit** — `feat(agente): info, acertar relógio e reiniciar aparelho`

---

### Task 3: API e CRM — ações de aparelho da Fase 2

**Files:** `apps/api/src/app/facial/agent-bridge.service.ts` (`AgentCommandType` + `FATOR_TIMEOUT_POR_TIPO` ×1), `apps/api/src/app/facial/agent-version.service.ts` ou `agent-bridge.service.ts` (`VERSAO_AGENTE_COM_SUPORTE_APARELHO`), `apps/api/src/app/suporte/suporte-catalogo.ts` (3 ações + `descricaoAuditoria`), `apps/api/src/app/suporte/suporte.service.ts` (executor `fila_aparelho` para os tipos novos, disponibilidade por marca/versão), CRM `suporte-aba.component.*` (botões e renderização dos resultados); specs.

- [ ] **Step 1: Testes (falham):** catálogo tem as 12 ações (Fase 1 + `aparelho.info`, `aparelho.relogio_acertar`, `aparelho.reiniciar`), `reiniciar` com `digitar_nome`, `marcas: ['dahua']` nas três; `estado()` marca `'marca não validada'` para Hikvision/Control iD e `'atualize o agente'` com telemetria `2026.12.15`; `pedir('aparelho.reiniciar')` sem `confirmado` → 400; com tudo certo → `bridge.enqueue(deviceId, { type: 'reiniciar' })` e conclusão com os `dados`; auditoria com as frases do Global Constraints; CRM: `info` mostra modelo/firmware/nº de série/hora e desvio; relógio mostra "Relógio acertado para HH:MM:SS (estava X s fora)"; reiniciar mostra "Reiniciando — o aparelho volta em cerca de 1 minuto".
- [ ] **Step 2:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/suporte apps/api/src/app/facial/agent-bridge` e `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/cliente/suporte` → FAIL.
- [ ] **Step 3:** implementar. **Step 4:** PASS + `tsc` + `nx build crm-web`.
- [ ] **Step 5: Commit** — `feat(suporte): informações, relógio e reinício do aparelho na aba Suporte`

---

### Task 4: Fase 3 — conferência facial × nuvem

**Files:** `apps/api/src/app/facial/facial.service.ts` (extrair `conferirDispositivo`; `tickFantasmas` passa a usá-lo só para a parte de sobras, sem mudar o comportamento atual dele), `apps/api/src/app/suporte/suporte-catalogo.ts` (+ `conferencia.ver` le/nuvem/sem confirmação, `conferencia.corrigir` age/nuvem/simples, alvo `aparelho`; `PRAZO_EXECUCAO_MS` 300 000 para as duas), `apps/api/src/app/suporte/suporte.service.ts` (executor), CRM aba Suporte (botões "Conferir cadastros" / "Corrigir" + resultado); specs.

**Interfaces:**
- `FacialService.conferirDispositivo(deviceId: number, opts: { corrigir: boolean; limite?: number /* 100 */ }): Promise<ResultadoConferencia>`
- `ResultadoConferencia = { noAparelho: number; esperadas: number; faltando: Array<{ face_id: string; nome: string; tipo: string }>; sobrando: string[] /* face_ids */; regravadas: number; removidas: number; recargaCompleta: boolean; erro?: string }` (listas cortadas em 200 itens no resultado).
- Regras de "esperadas", exclusões, aparelho vazio → recarga só daquele facial (`syncAllForCondominio(id, { deviceIds:[id] })`), limite de 100 por rodada: exatamente como o spec da etapa 2. `corrigir: false` não muda nada.
- Lock: `executarComLock`/`comLock` com chave `facial:conferir:{deviceId}` em `conferirDispositivo` **e** na varredura por aparelho do `tickFantasmas`.

- [ ] **Step 1: Testes (falham)** — os casos da seção "Testes" do spec da etapa 2 (aparelho vazio com/sem esperadas, pessoa synced ausente regravada só naquele facial, `face_sync_status='error'` não regravada, categoria negada pela Regra de Acesso não esperada, falha no `listUserIds` → nada muda e `erro` preenchido, limite 100), mais: `corrigir:false` não chama remove nem sync; área social com reserva excluída; catálogo com as 14 ações; executor conclui o pedido com o `ResultadoConferencia`; auditoria "corrigiu os cadastros (N regravados, M removidos)"; CRM mostra "No aparelho: 58 · esperadas: 60 · faltando: 2 · sobrando: 0" e a lista de nomes faltando.
- [ ] **Step 2:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial apps/api/src/app/suporte` → FAIL.
- [ ] **Step 3:** implementar. **Step 4:** PASS + `tsc` + `nx build crm-web` + `nx test api` (ou ao menos facial/suporte/crm).
- [ ] **Step 5: Commit** — `feat(suporte): conferência dos cadastros do facial (ver e corrigir)`

---

### Task 5: Publicar (autorizado pelo dono para esta sessão)

- [ ] Revisão final do branch; juntar `origin/main`; verificação completa (tsc, testes, builds, API subindo localmente).
- [ ] Nenhum SQL novo nesta entrega (conferir: se algum surgir, aplicar no RDS antes).
- [ ] Push `main` + `master`; acompanhar `deploy-api.yml` até "Verify deployed version".
- [ ] `npm run build:exe` e `gh release create agent-v2026.12.15.1 … --latest --target main`.
- [ ] Teste em produção (Playwright, Boa Vista): polimentos visíveis; `aparelho.info` e `conferencia.ver` (só leitura). **Não** testar `reiniciar` nem `conferencia.corrigir` em produção sem o dono.
