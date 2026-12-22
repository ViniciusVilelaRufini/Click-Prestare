# Conferência automática dos faciais na nuvem (etapa 2 do agente): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** um facial trocado, resetado ou que perdeu rostos volta sozinho com todo mundo que as Regras de Acesso permitem, sem ninguém clicar em nada. O console mostra em cada facial se ele está completo e oferece "Refazer carga".

**Arquitetura:** tudo na API NestJS. O agente não muda. A varredura horária (`tickFantasmas`) passa a regravar quem falta e a recarregar aparelho vazio, reaproveitando as peças que a conferência do suporte remoto (Fase 3) já criou. A volta de um facial (offline → online) agenda uma conferência só dele. O resultado de cada conferência fica no estado compartilhado (vale entre as réplicas) e alimenta um endpoint novo, lido pela tela Terminais do console.

**Tech stack:** NestJS + Prisma (MySQL 8.4 no RDS), jest; Angular 20 sem zone.js (signals) no console; `EstadoCompartilhado` e `comLock` (lock MySQL) já existentes.

**Spec:** `click-cond-web/docs/superpowers/specs/2026-09-24-agente-etapa2-conferencia-facial-design.md` (aprovado em 24/09/2026; ver "O que mudou desde o spec" abaixo, que prevalece onde diverge).

---

## Perguntas que só o dono responde (antes de executar)

1. **Correção automática de hora em hora: ainda quer?** Em 24/09 você aprovou que a nuvem regrave sozinha. Desde 15/12 o suporte já faz isso **sob comando** pelo CRM ("Conferir" / "Corrigir"). A proposta é ligar o modo automático. Responda **sim** (automático) ou **só manual** (aí o plano encolhe para as Tasks 4 e 5).
2. **Quem aperta "Refazer carga" no console:** só o síndico (como "Testar conexão") ou também o porteiro? Recomendação: síndico e porteiro, porque o porteiro é quem vê o facial "esquecendo" gente.
3. **Ritmo:** no máximo 100 regravações por facial por hora, e uma conferência 60 s depois de um facial voltar a ficar online. Esses números servem?
4. **Só em produção:** a correção automática roda só na API do Elastic Beanstalk, com a mesma trava da coleção de rostos (`--xray` ou `PRESTARE_AMBIENTE=producao`). Uma API local nunca regrava aparelho de verdade. Concorda? (Recomendado.)
5. **Teste no Boa Vista:** para provar o item 1 de verdade é preciso apagar todos os usuários de um facial do Boa Vista pela página do aparelho e esperar a nuvem recarregar. Você topa fazer isso na bancada (cerca de 20 min no local), ou prefere testar só desligando o facial da tomada por 15 min?

---

## O que mudou desde o spec (conferido no código em 21/12/2026, branch `feat/pendencias-dez` = `origin/main` + 2 commits)

| Item do spec | Situação no código hoje | Efeito no plano |
|---|---|---|
| Extrair `conferirDispositivo(device)` | **Já existe** (`facial.service.ts` ~7692, commits 12317842, a9f3d58f, ec48836d): `conferirDispositivo(deviceId, { corrigir, limite? })` → `ResultadoConferencia`. Usa o lock `facial:conferir:{id}`, `pessoasEsperadasNoDispositivo` (synced + Regras de Acesso; área com reserva não tem esperadas; `'error'` fora), `LIMITE_REGRAVACOES_POR_RODADA = 100`, `PRAZO_REGRAVACOES_CONFERENCIA_MS = 3 min`, listas cortadas em 200 e recarga completa de aparelho vazio. Só o suporte chama (`suporte.service.ts:316`). | Não reescrever. Extrair dela as duas peças de correção e chamá-las da varredura. |
| `tickFantasmas` faz `continue` com aparelho vazio | Continua sem recarregar (só conta como varrido). Ganhou: dois avistamentos com 30 min antes de remover, inventário de `ids_alheios`, revogação de PIN/QR e de rostos sem direito (A6), auditoria de remoção parcial, mesmo lock da conferência. O teste `conferir-dispositivo.spec.ts` "a varredura segue sem regravar quem falta" fixa o comportamento atual. | Esse teste é **invertido de propósito** na Task 2. A remoção de sobras da varredura não muda (dois avistamentos continuam valendo). |
| Gatilho offline → online | `handleDeviceStatusTransition` só audita e fecha chamado. Mas o `agent.controller.ts` já faz carga completa quando o facial reconecta com `ultima_sincr === null` (novo, reativado, reendereçado) e back-fill `onlyPending` nos outros casos. | Falta exatamente o aparelho **resetado com o mesmo id** (`ultima_sincr` preenchido). A Task 3 cobre. |
| Resultado num `Map` em memória | A API roda em até 2 réplicas, com `noCluster` nos ticks: um `Map` local some ou diverge entre réplicas. | Guardar em `EstadoCompartilhado` (`facial:conferencia:{deviceId}`, TTL 3 h), como já é feito com `facial:fantasmas:{id}`. |
| Rotas `/api/condominios/:id/facial/...` | O controller é `@Controller('facial')` com `?id_condominio=`. | Rotas: `GET facial/conferencia?id_condominio=` e `POST facial/devices/:id/recarregar`. |
| Trava de recarga | `syncAllForCondominio` usa `facial:bulk:{id}` no estado compartilhado e devolve `{ alreadyRunning: true }`. | Usar isso para "Recarga em andamento". |
| Coleção de rostos (Entrega C) | Todo sync dispara `aoMudarPessoa` → `RostosColecaoService.aoMudar` → `conferirPessoa` com atraso. A trava `ladoAmazonLiberado()` está em `diagnostico/rostos/ambiente-colecao.ts`. | Regravação em massa gera muitos eventos de coleção: ver Review Focus 3. A trava de ambiente da correção automática reaproveita a mesma regra (pergunta 4). |
| Auditoria | `FANTASMAS_REMOVIDOS` existe no tipo de ação (`auditoria.service.ts:39`); `FACIAL_RECARGA_AUTOMATICA` não. | Acrescentar `FACIAL_RECARGA_AUTOMATICA` e `FACIAL_REGRAVACAO_AUTOMATICA`. |

## Global Constraints

- O agente não muda. Deploy = API (EB pela `master`/`main`) + console (Amplify pela `main`). **Sem SQL.**
- Lista incompleta nunca remove nem regrava: falha em `listUserIds` → só `erro` no resultado.
- `face_sync_status = 'error'` nunca entra nas esperadas. Facial de área com reserva (`gatedAreaDeviceIds`) nunca tem faltantes, nem recarga.
- Regravação **em sequência**, só no facial conferido (`{ deviceIds: [id], cargaRestrita: true }`), até 100 por facial por rodada.
- Teto de tempo das regravações automáticas por facial: `PRAZO_REGRAVACOES_VARREDURA_MS = 2 * 60 * 1000` (20 faciais cabem na hora da varredura).
- Debounce da reconexão: `ESPERA_CONFERENCIA_RECONEXAO_MS = 60 * 1000`, um agendamento por device id.
- Resultado guardado em `facial:conferencia:{deviceId}`, TTL `CONFERENCIA_TTL_MS = 3 * 60 * 60 * 1000`.
- Correção automática só quando `autoCorrecaoFacialLiberada()` (= `ladoAmazonLiberado()`) é verdadeira. A remoção de sobras da varredura continua rodando em qualquer ambiente, como hoje.
- Auditoria nunca grava nomes nem face_ids na descrição automática, só contagens e o nome do facial.
- Textos do console: "No aparelho: N · esperadas: N · faltando: N · sobrando: N", "Última conferência: há X", "Conferência pendente", "Refazer carga", "Recarga em andamento".

## Review Focus

1. **Facial lento ou com milhares de pessoas:** a varredura não pode passar de 1 h somando os faciais. Espera-se que cada facial pare no teto de 2 min e o resto fique para a próxima hora. Teste na Task 2.
2. **Recarga do condomínio já em andamento (botão "Sincronizar rostos" ou reconexão com `ultima_sincr` nulo):** a conferência automática não pode disparar outra carga. Espera-se `erro` "recarga já em andamento" no resultado e nova tentativa na hora seguinte. Teste na Task 2.
3. **Muitos eventos para a coleção de rostos:** 100 regravações viram 100 `aoMudarPessoa`. Espera-se que a coleção não chame a Amazon de novo para foto que já está indexada. Teste na Task 2 (o evento sai uma vez por pessoa regravada) e conferência dos contadores `rekognition:uso:<dia>` no dia seguinte (Task 6).
4. **Facial que oscila (cai e volta várias vezes em 1 min):** espera-se uma conferência só. Teste na Task 3.
5. **Operador de outro condomínio chamando o endpoint com id de device alheio:** espera-se 403/404, como os outros endpoints de saúde. Teste na Task 4.

---

## Arquivos

- Modificar: `click-cond-web/apps/api/src/app/facial/facial.service.ts` (extrair correção de `conferirComLock`, guardar resultado, varredura, reconexão, leitura para o endpoint)
- Criar: `click-cond-web/apps/api/src/app/facial/auto-correcao-facial.util.ts` (`autoCorrecaoFacialLiberada`)
- Modificar: `click-cond-web/apps/api/src/app/auditoria/auditoria.service.ts` (duas ações novas)
- Modificar: `click-cond-web/apps/api/src/app/facial/facial.controller.ts` (dois endpoints)
- Testes: `click-cond-web/apps/api/src/app/facial/conferir-dispositivo.spec.ts` (estende), `conferencia-automatica.spec.ts` (novo), `conferencia-reconexao.spec.ts` (novo), `conferencia.controller.spec.ts` (novo)
- Modificar: `click-cond-web/apps/portaria-web/src/app/terminais-faciais/terminais-faciais.service.ts`, `terminais-faciais-page.component.ts`, `.html`
- Teste: `click-cond-web/apps/portaria-web/src/app/terminais-faciais/terminais-faciais-page.conferencia.spec.ts` (novo)

Comandos (a partir de `click-cond-web/`):
- API: `npx jest -c apps/api/jest.config.cts <arquivo>`; tipos: `npx tsc -p apps/api/tsconfig.app.json --noEmit`
- Console: `npx jest -c apps/portaria-web/jest.config.cts <arquivo>`; build: `npm run build`

---

### Task 1: Guardar o resultado de toda conferência e extrair as peças de correção

**Files:**
- Modify: `apps/api/src/app/facial/facial.service.ts` (`conferirComLock`, constantes perto da linha 203)
- Create: `apps/api/src/app/facial/auto-correcao-facial.util.ts`
- Modify: `apps/api/src/app/auditoria/auditoria.service.ts:39`
- Test: `apps/api/src/app/facial/conferir-dispositivo.spec.ts`

**Interfaces:**
- Produces:
  - `export type OrigemConferencia = 'suporte' | 'varredura' | 'reconexao' | 'console'`
  - `export interface ConferenciaGuardada extends ResultadoConferencia { em: string /* ISO */; origem: OrigemConferencia }`
  - `conferirDispositivo(deviceId: number, opts: { corrigir: boolean; limite?: number; origem?: OrigemConferencia /* padrão 'suporte' */; prazoMs?: number })`: mesmo retorno de hoje.
  - `private async guardarConferencia(deviceId: number, r: ResultadoConferencia, origem: OrigemConferencia): Promise<void>`: grava em `facial:conferencia:{id}`; falha só no log.
  - `async conferenciaGuardada(deviceId: number): Promise<ConferenciaGuardada | null>`
  - `private async regravarFaltantes(device: any, faltando: EsperadaNoDispositivo[], limite: number, prazoMs: number): Promise<{ regravadas: number; revogadas: number }>`: o laço que hoje está no fim de `conferirComLock`, sem mudar o comportamento.
  - `private async recarregarAparelhoVazio(device: any, esperadas: number): Promise<{ recargaCompleta: boolean; erro?: string }>`: o bloco `ids.length === 0` de hoje.
  - `export function autoCorrecaoFacialLiberada(argv?: readonly string[], env?: NodeJS.ProcessEnv): boolean` (delega para `ladoAmazonLiberado`)
  - Ações de auditoria `'FACIAL_RECARGA_AUTOMATICA'` e `'FACIAL_REGRAVACAO_AUTOMATICA'`.

- [ ] **Step 1: Testes que falham** em `conferir-dispositivo.spec.ts`:
  - `it('guarda o resultado com origem e horário em facial:conferencia:<id>')`: depois de `conferirDispositivo(7, { corrigir: false })`, `await svc.conferenciaGuardada(7)` tem `origem: 'suporte'`, `noAparelho`, `esperadas` e `em` em ISO.
  - `it('erro de listagem também é guardado (o console mostra o erro)')`: `conferenciaGuardada(7).erro` contém "falha ao listar".
  - `it('falha ao gravar o estado não derruba a conferência')`: `estado.definir` lançando → o retorno continua igual.
  - `it('prazoMs explícito limita as regravações')`: com `prazoMs: 0`, `regravadas === 0`.
  - Em `auto-correcao-facial.util` (no mesmo arquivo ou em spec próprio): `['node','main.js','--xray']` → true; `{ PRESTARE_AMBIENTE: 'producao' }` → true; argv/env vazios → false.
- [ ] **Step 2: Rodar e ver falhar.** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/conferir-dispositivo.spec.ts`. Esperado: FAIL nos casos novos; todos os antigos passam.
- [ ] **Step 3: Implementar.** Extrair `regravarFaltantes` e `recarregarAparelhoVazio` de `conferirComLock` sem mudar o comportamento. `conferirDispositivo` chama `guardarConferencia` com o retorno em todos os caminhos depois de achar o device (inclusive `erro` de lock ocupado; o erro "aparelho não encontrado" não grava). Nomear o tipo do item de `pessoasEsperadasNoDispositivo` como `EsperadaNoDispositivo`.
- [ ] **Step 4: Rodar e ver passar** (mesmo comando + `tick-fantasmas.spec.ts` + `suporte*.spec.ts`). Esperado: PASS.
- [ ] **Step 5: Commit** `feat(facial): conferência guarda o resultado e separa as peças de correção`.

### Task 2: A varredura horária regrava quem falta e recarrega aparelho vazio

**Files:**
- Modify: `apps/api/src/app/facial/facial.service.ts` (`tickFantasmas`)
- Create: `apps/api/src/app/facial/conferencia-automatica.spec.ts`
- Modify: `apps/api/src/app/facial/conferir-dispositivo.spec.ts` (inverte "a varredura segue sem regravar quem falta")

**Interfaces:**
- Consumes: `regravarFaltantes`, `recarregarAparelhoVazio`, `guardarConferencia`, `autoCorrecaoFacialLiberada` (Task 1); `pessoasEsperadasNoDispositivo` (existente).
- Produces: `private async completarNaVarredura(device: any, idsNoAparelho: string[], origem: OrigemConferencia): Promise<ResultadoConferencia>`, chamada **dentro** do lock `facial:conferir:{id}` que a varredura já segura (nunca chamar `conferirDispositivo` lá dentro: o lock é o mesmo).

- [ ] **Step 1: Testes que falham** em `conferencia-automatica.spec.ts` (montar como `conferir-dispositivo.spec.ts`, com `process.argv` contendo `--xray` no `beforeEach` e restaurado no `afterEach`):
  - `aparelho vazio com esperadas → syncAllForCondominio(1, { onlyPending: false, deviceIds: [7] }) e auditoria FACIAL_RECARGA_AUTOMATICA (modulo 'facial-health', descrição com o nome do facial e o número de esperadas)`
  - `aparelho vazio sem esperadas → nada`
  - `aparelho vazio com recarga já em andamento → sem segunda carga; guardado erro com "já em andamento"`
  - `pessoa synced ausente → syncMorador(2, { deviceIds: [7], cargaRestrita: true }); auditoria FACIAL_REGRAVACAO_AUTOMATICA com "1 cadastro(s)" e sem nome nem face_id`
  - `nenhuma regravação → sem auditoria`
  - `'error' e categoria negada não são regravadas` (reaproveita os mocks da spec existente)
  - `facial de área com reserva → nem recarga nem regravação; sobra confirmada sai como hoje`
  - `teto de 2 min por facial: com Date.now avançando 61 s por sync, para no 2º e guarda regravadas = 2`
  - `sem --xray e sem PRESTARE_AMBIENTE → só a remoção de sobras de hoje; nada regravado, nada recarregado`
  - `falha em listUserIds → nada regravado; aparelho entra em terminaisComFalha como hoje`
  - `resultado guardado com origem 'varredura'`
  - Em `conferir-dispositivo.spec.ts`, renomear o teste para `'a varredura regrava quem falta (com trava de ambiente liberada)'` e esperar `sync.morador` chamado com `(2, { deviceIds: [7], cargaRestrita: true })`.
- [ ] **Step 2: Rodar e ver falhar.** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/conferencia-automatica.spec.ts apps/api/src/app/facial/conferir-dispositivo.spec.ts`. Esperado: FAIL nos novos.
- [ ] **Step 3: Implementar.** Em `tickFantasmas`, dentro do corpo do lock, depois da remoção de sobras (e também no caminho `idsNoAparelho.length === 0`, que hoje dá `return`), se `autoCorrecaoFacialLiberada()`, chamar `completarNaVarredura(device, idsNoAparelho, 'varredura')`. Falha dentro dela vai para o log e **não** marca o aparelho como falho (a varredura de sobras já terminou). Auditoria só quando `recargaCompleta` ou `regravadas > 0`.
- [ ] **Step 4: Rodar e ver passar** (os dois arquivos + `tick-fantasmas.spec.ts` + toda a pasta `facial`). Esperado: PASS.
- [ ] **Step 5: Commit** `feat(facial): varredura horária regrava quem falta e recarrega facial zerado`.

### Task 3: Conferência 60 s depois de um facial voltar a ficar online

**Files:**
- Modify: `apps/api/src/app/facial/facial.service.ts` (`handleDeviceStatusTransition`, ramo online)
- Create: `apps/api/src/app/facial/conferencia-reconexao.spec.ts`

**Interfaces:**
- Consumes: `conferirDispositivo(id, { corrigir: true, origem: 'reconexao', prazoMs: PRAZO_REGRAVACOES_VARREDURA_MS })`, `autoCorrecaoFacialLiberada`.
- Produces: `private agendarConferenciaReconexao(deviceId: number): void` com `Map<number, ReturnType<typeof setTimeout>>` no serviço; `onModuleDestroy` limpa os timers.

- [ ] **Step 1: Testes que falham** (fake timers):
  - `transição offline→online de facial agenda conferência 60 s depois` (`conferirDispositivo` chamado com `(7, expect.objectContaining({ corrigir: true, origem: 'reconexao' }))` só após `advanceTimersByTime(60_000)`)
  - `três transições em 30 s → uma conferência`
  - `transição de device que não é facial (guarita, leitor) → nada`
  - `online sem auditoria OFFLINE anterior (não é transição) → nada`
  - `sem trava de ambiente liberada → nada`
  - `conferência que lança → só log, sem exceção não tratada`
- [ ] **Step 2: Rodar e ver falhar.** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/conferencia-reconexao.spec.ts`.
- [ ] **Step 3: Implementar.** Agendar no mesmo `if (lastAudit && lastAudit.acao === 'OFFLINE')` que já audita o ONLINE. O timer usa `.unref?.()`. Se a carga do `agent.controller` (facial com `ultima_sincr` nulo) já estiver rodando, a conferência guarda "já em andamento", e isso basta.
- [ ] **Step 4: Rodar e ver passar** (+ `device-status-auditoria-nome.spec.ts`, `facial.ciclos-jobs.spec.ts`).
- [ ] **Step 5: Commit** `feat(facial): conferência do facial um minuto depois de ele voltar`.

### Task 4: Endpoints para o console

**Files:**
- Modify: `apps/api/src/app/facial/facial.controller.ts`
- Modify: `apps/api/src/app/facial/facial.service.ts`
- Create: `apps/api/src/app/facial/conferencia.controller.spec.ts`

**Interfaces:**
- Produces (service):
  - `async conferenciasDoCondominio(idCondominio: number): Promise<{ recargaEmAndamento: boolean; faciais: Array<{ id_device: number; nome: string; conferencia: ConferenciaGuardada | null }> }>`: faciais ativos com listagem do condomínio; `recargaEmAndamento` vem de `facial:bulk:{id}`.
  - `async recarregarDispositivo(deviceId: number, autor: string): Promise<{ iniciado: true } | { alreadyRunning: true }>`: responde já; em segundo plano chama `syncAllForCondominio(idCond, { onlyPending: false, deviceIds: [id] })` e, ao terminar, `conferirDispositivo(id, { corrigir: false, origem: 'console' })`. Audita `FACIAL_RECARGA_AUTOMATICA` com "pedida por <autor>" (decidir o nome da ação na revisão: pode virar `FACIAL_RECARGA_MANUAL`).
- Produces (HTTP):
  - `GET /api/facial/conferencia?id_condominio=N`: `assertTenantStrict` + `assertOperador`.
  - `POST /api/facial/devices/:id/recarregar`: `getDevice` + `assertTenantStrict(device.id_condominio)` + a regra da pergunta 2 (padrão do plano: `assertOperador`). Device não facial ou sem listagem → 400. `alreadyRunning` → 409 com `{ codigo: 'recarga_em_andamento' }`.

- [ ] **Step 1: Testes que falham:**
  - `GET devolve as conferências guardadas e null para facial sem conferência`
  - `GET de outro condomínio → 403` / `morador → 403`
  - `POST de device de outro condomínio → 403, sem sync`
  - `POST com recarga já rodando → 409 com codigo recarga_em_andamento`
  - `POST inicia em segundo plano e responde { iniciado: true } antes do sync terminar`
  - `POST em guarita → 400`
- [ ] **Step 2: Rodar e ver falhar.** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/conferencia.controller.spec.ts`.
- [ ] **Step 3: Implementar** seguindo o padrão de `agentSaude` e `test` do mesmo controller.
- [ ] **Step 4: Rodar e ver passar** + `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
- [ ] **Step 5: Commit** `feat(facial): endpoints da conferência e do Refazer carga`.

### Task 5: Console: números e "Refazer carga" no card do facial

**Files:**
- Modify: `apps/portaria-web/src/app/terminais-faciais/terminais-faciais.service.ts`
- Modify: `apps/portaria-web/src/app/terminais-faciais/terminais-faciais-page.component.ts`, `.html`
- Create: `apps/portaria-web/src/app/terminais-faciais/terminais-faciais-page.conferencia.spec.ts`

**Interfaces:**
- Consumes: os endpoints da Task 4.
- Produces: `conferencia(idCondominio: number): Observable<{ recargaEmAndamento: boolean; faciais: ConferenciaFacial[] }>`, `recarregar(idDevice: number): Observable<{ iniciado: true }>`; signals `conferencias` (Map por id) e `recarregando` (Set por id).

- [ ] **Step 1: Testes que falham** (no estilo de `terminais-faciais-page.telemetria.spec.ts`):
  - `card mostra "No aparelho: 58 · esperadas: 60 · faltando: 2 · sobrando: 0" e "Última conferência: há 12 min"`
  - `sem conferência → "Conferência pendente", sem zeros`
  - `conferência com erro → mostra o erro no card`
  - `"Refazer carga" chama recarregar(7) e fica desabilitado até a próxima leitura`
  - `recargaEmAndamento → botão desabilitado com "Recarga em andamento"`
  - `409 → "Recarga em andamento" no card (não no topo da página)`
  - `facial de área com reserva → mostra só "No aparelho" e "sobrando"`
- [ ] **Step 2: Rodar e ver falhar.** `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/terminais-faciais/terminais-faciais-page.conferencia.spec.ts`.
- [ ] **Step 3: Implementar.** Ler a conferência junto do ciclo de 15 s que já existe (`statusInterval`). Usar `tempoRelativo` existente. Callback HTTP grava em signal (sem zone.js). O resultado aparece no próprio card, como o Remover/Desativar (beec39c6).
- [ ] **Step 4: Rodar e ver passar** + todos os specs de `terminais-faciais/` + `npm run build`.
- [ ] **Step 5: Commit** `feat(console): conferência e Refazer carga no card do facial`.

### Task 6: Revisão, publicação e observação (só com a AWS ligada)

- [ ] Revisão final do branch com o Review Focus em mãos.
- [ ] Suíte da pasta `facial` + `suporte` + `diagnostico/rostos`, `tsc` da API, specs de `terminais-faciais` e build do console.
- [ ] Publicar: push em `master`, depois em `main` (5 s de intervalo); conferir que o `deploy-api.yml` do **seu** commit terminou `success` com "Verify deployed version". Sem SQL.
- [ ] Na primeira hora cheia: log da instância com `tickFantasmas` sem erro e `facial:conferencia:*` preenchido para os faciais do Boa Vista (pelo endpoint GET com o token do síndico).
- [ ] No dia seguinte: contadores `rekognition:uso:<dia>:indexar|buscar` sem salto em relação ao dia anterior (Review Focus 3); auditoria sem rajada de `FACIAL_REGRAVACAO_AUTOMATICA`.
- [ ] Bancada da pergunta 5 com o dono: (a) desligar um facial da tomada por 15 min e religar: em cerca de 1 min, conferência com origem `reconexao`; (b) se ele topar: apagar os usuários do facial pela página do aparelho, esperar até 2 min depois de ele voltar e ver "No aparelho" subir até as esperadas; anotar o tempo da recarga.
- [ ] Atualizar a memória `agente-etapa2-conferencia-adiada` e a nota do vault correspondente.

---

## Fora do escopo (como no spec)

Horário ou sentido da regra imposto no próprio aparelho; senha dos aparelhos cifrada no PC; "público do facial" (já existe nas Regras de Acesso). Rotina diária que tira da coleção os rostos de condomínio sem facial: já resolvida em `f4878915` (branch `feat/pendencias-dez`).

## Estimativa

Meio dia a 1 dia de implementação e revisão (a base já existe), mais a observação do dia seguinte. Agente sem mudança.
