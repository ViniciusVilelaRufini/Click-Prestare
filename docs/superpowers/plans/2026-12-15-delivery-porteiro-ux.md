# Delivery no console para o porteiro — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tornar o Delivery do console autoexplicativo para o porteiro: registro guiado com escolha de autorização, busca de unidade, faixa de etapas, cores de status legíveis, aviso fora da aba, aba "Hoje" e atalhos no Dashboard.

**Architecture:** Front Angular standalone (signals, SEM zone.js — todo callback assíncrono grava em signal) em `click-cond-web/apps/portaria-web/src/app/delivery`, com o estado no `DeliveryStore`. API NestJS em `click-cond-web/apps/api/src/app/delivery` e `.../dashboard`. Sem schema novo, sem SQL.

**Tech Stack:** Angular 20 standalone + Tailwind remapeado ao tema Prestare Dark; NestJS + Prisma; Jest.

**Spec:** `docs/superpowers/specs/2026-12-15-delivery-porteiro-ux-design.md`

Worktree: `C:/w/dlv-ux` (branch `feat/delivery-ux-porteiro`, base origin/main 23f5ffb8). Comandos a partir de `C:/w/dlv-ux/click-cond-web`:
- Front: `npx jest -c apps/portaria-web/jest.config.cts <caminho>`
- API: `npx jest -c apps/api/jest.config.cts <caminho>`

## Global Constraints

- Todo texto de tela em pt-BR, sem jargão técnico. Usar os textos exatos do spec: "+ Entregador chegou", "Registrar e pedir autorização", "Registrar e liberar subida", "Registrar e deixar na portaria", "Pedir autorização ao morador", "Liberar subida", "Use quando o morador autorizou por telefone ou interfone", "Encerradas há pouco", "Hoje", "Entregador chegou sem aviso? Clique em + Entregador chegou."
- Cores: só tokens do tema (`slate-*` neutro, `amber-*` = signal-warn, `emerald-*` = signal-ok, `red-*` = signal-danger, `var(--ink)`/`var(--accent)`, `var(--brand)`). Proibido sky/blue/indigo/cyan/violet/purple/fuchsia (o tema os pinta de cinza).
- Nenhuma mudança em `PROXIMOS_STATUS`, permissões ou autoatendimento na API.
- Sem zone.js: setInterval/subscribe/AudioContext só alteram signals.
- Não remover a unidade fantasma da lista.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. POST de registro funciona e o PATCH seguinte falha (409/rede) → a entrega fica na fila como "Chegou", selecionada, com o erro visível; nada é registrado duas vezes (Task 6).
2. Registro com `juntado_ao_aviso` (o morador já tinha aviso) → o status seguinte também é aplicado ao atendimento devolvido (Task 6).
3. Busca de unidade com bloco "Bloco A" ou só "A", apto "01" vs "1", maiúsculas e acento, termo genérico como "1" → no máximo 8 sugestões, sem erro (Task 4).
4. Sinal sonoro: a primeira leitura não toca (é a linha de base); o autoplay bloqueado não lança erro; uma ação do próprio console não toca nos 8 s seguintes (Task 5).
5. Entregador bloqueado continua impedindo "Liberar subida" e "Pedir autorização", mesmo com a nova ordem dos botões (Task 3/8: os specs existentes continuam verdes).

---

### Task 1: API — escopo "hoje" para operadores

**Files:**
- Modify: `apps/api/src/app/delivery/delivery.service.ts` (`listarAtendimentos`, ~linha 366-387)
- Test: `apps/api/src/app/delivery/delivery.hoje.spec.ts` (novo; copiar o arranjo de mocks de `delivery.portaria-registra.spec.ts`)

**Interfaces:**
- Produces: `GET /delivery?id_condominio=N&escopo=hoje` → atendimentos terminais (`TERMINAIS`) com `updated_at >= início do dia em Brasília`, mesmo include/forma da lista de ativos, `take: 200`. Mensagem do BadRequest passa a ser `'escopo deve ser "ativos", "hoje" ou "historico".'`.

- [ ] **Step 1: Write the failing test** — `describe('escopo hoje')`:
  - `porteiro (isOperador, não síndico) recebe só terminais de hoje`: espera `findMany` chamado com `where.AND[0].status.in` = TERMINAIS e `where.updated_at.gte` igual ao início do dia de Brasília. Use o helper de `common/hora-brasilia.util.ts`; confira o nome exportado e congele o relógio com `jest.useFakeTimers().setSystemTime(new Date('2026-12-15T02:30:00Z'))`, quando esperado é `2026-12-14T03:00:00.000Z`.
  - `escopo inválido continua 400` com a mensagem nova.
- [ ] **Step 2: Run** `npx jest -c apps/api/jest.config.cts apps/api/src/app/delivery/delivery.hoje.spec.ts` → FAIL (BadRequest para 'hoje').
- [ ] **Step 3: Implement** — o branch `else if (filtro.escopo === 'hoje')` não tem checagem de síndico (o porteiro vê só o dia, o que já vê na fila). Use `updated_at` se o model tiver o campo. Senão, use `OR` com `concluido_em/recusado_em/cancelado_em >= início`. Confira no `prisma/schema.prisma`, model `DeliveryAtendimentos`.
- [ ] **Step 4: Run** a pasta `apps/api/src/app/delivery` → todos PASS.
- [ ] **Step 5: Commit** `feat(delivery-api): escopo hoje para a portaria ver as encerradas do dia`

### Task 2: API — eventos de delivery em "Últimos eventos" do Dashboard

**Files:**
- Modify: `apps/api/src/app/dashboard/dashboard.service.ts` (consulta junto de `ultEncomendas` ~linha 249; laço ao lado do de encomendas ~709)
- Test: `apps/api/src/app/dashboard/dashboard.delivery-eventos.spec.ts` (novo; arranjo como os specs existentes do dashboard)

**Interfaces:**
- Produces: itens em `ultimosEventos` com `tipo: 'Delivery'`, `descricao: '<estabelecimento ou "Entrega"> — <rótulo do status novo> — <bloco·apto>'`, `quando: evento.created_at ISO`, `detalhes: { id: id_atendimento, nome: estabelecimento ?? 'Entrega', blocoApto, status: status_novo, autorizadoPor: autor_nome ?? undefined }`. Fonte: os 15 `deliveryEventos` mais recentes do condomínio. Use o nome do model que está no schema e inclua o atendimento com o apartamento. Rótulos dos status: CHEGOU "Chegou", AGUARDANDO_AUTORIZACAO "Aguardando morador", AUTORIZADA "Liberada", RETIRADA_NA_PORTARIA "Na portaria", CONCLUIDA "Concluída", RECUSADA "Recusada", CANCELADA "Cancelada", AGENDADA "Agendada".

- [ ] **Step 1: Write the failing test** — com 1 evento CHEGOU de "iFood" para Bloco A/106, o retorno tem um item `tipo === 'Delivery'` com `descricao === 'iFood — Chegou — ' + formatarApto('106','Bloco A')`. Um condomínio sem eventos não quebra.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — acrescente a consulta ao `Promise.all` existente (`take: 15`, `orderBy created_at desc`, `where: { atendimento: { id_condominio } }`) e o laço.
- [ ] **Step 4: Run** a pasta `apps/api/src/app/dashboard` → PASS.
- [ ] **Step 5: Commit** `feat(dashboard-api): eventos de delivery em Últimos eventos`

### Task 3: Status — cores, rótulos e ordem das ações

**Files:**
- Modify: `apps/portaria-web/src/app/delivery/shared/delivery-status.ts`, `shared/delivery-status-badge.component.ts`
- Test: `apps/portaria-web/src/app/delivery/shared/delivery-status.spec.ts`

**Interfaces:**
- Produces:
  - `rotuloCurto(s): string` (faixa e badge): AGENDADA "Agendada", CHEGOU "Chegou", AGUARDANDO_AUTORIZACAO "Aguardando morador", AUTORIZADA "Liberada", RETIRADA_NA_PORTARIA "Na portaria", CONCLUIDA "Concluída", CANCELADA "Cancelada", RECUSADA "Recusada".
  - `rotuloStatus` passa a devolver o mesmo que `rotuloCurto` (um único vocabulário).
  - `verboAcao('AUTORIZADA') === 'Liberar subida'`.
  - `organizarAcoes(proximos, modo, status?)`: com modo UNIDADE e status CHEGOU, e AGUARDANDO_AUTORIZACAO entre os próximos, a primária é AGUARDANDO_AUTORIZACAO e AUTORIZADA vai para as secundárias. Com modo PORTARIA, a primária continua RETIRADA_NA_PORTARIA. Com status AGUARDANDO_AUTORIZACAO, a primária é AUTORIZADA.
  - `TomStatus = 'neutro' | 'warn' | 'ink' | 'ok' | 'ok-anel' | 'danger'`. Mapa: AGENDADA/CANCELADA neutro, CHEGOU warn, AGUARDANDO_AUTORIZACAO ink, AUTORIZADA/CONCLUIDA ok, RETIRADA_NA_PORTARIA ok-anel, RECUSADA danger.
  - `CLASSES_TOM[tom].ponto`:
    - `ink` = `'bg-[var(--ink)] animate-pulse'`;
    - `ok-anel` = `'bg-transparent ring-2 ring-inset ring-emerald-500'`;
    - os demais só com classes de neutro/amber/emerald/red.
- [ ] **Step 1: Write the failing tests**:
  - `organizarAcoes(['AGUARDANDO_AUTORIZACAO','AUTORIZADA','RETIRADA_NA_PORTARIA','RECUSADA'],'UNIDADE','CHEGOU')` → `{primaria:'AGUARDANDO_AUTORIZACAO', secundarias:['AUTORIZADA','RETIRADA_NA_PORTARIA'], recusar:true, cancelar:false}`;
  - mesmo `proximos` com `'PORTARIA'` → primária `'RETIRADA_NA_PORTARIA'`;
  - `organizarAcoes(['AUTORIZADA','RETIRADA_NA_PORTARIA','RECUSADA'],'UNIDADE','AGUARDANDO_AUTORIZACAO').primaria === 'AUTORIZADA'`;
  - `verboAcao('AUTORIZADA') === 'Liberar subida'`;
  - nenhuma string de `CLASSES_TOM` casa `/sky|blue|indigo|cyan|violet|purple|fuchsia/`;
  - os 6 tons têm `ponto` distintos.
- [ ] **Step 2: Run** `.../delivery/shared/delivery-status.spec.ts` → FAIL.
- [ ] **Step 3: Implement.** Atualize a chamada em `fila/delivery-detalhe.component.ts`: `organizarAcoes(this.store.proximosStatus(a), a.modo_entrega, a.status)`.
- [ ] **Step 4: Run** a pasta `apps/portaria-web/src/app/delivery`. Specs que verificavam "Autorizar subida" ou a primária antiga são atualizados para o comportamento novo; os que verificam o bloqueio de entregador continuam iguais e verdes.
- [ ] **Step 5: Commit** `feat(delivery): ação principal pede autorização; cores de status do tema`

### Task 4: Busca de unidade (função pura)

**Files:**
- Create: `apps/portaria-web/src/app/delivery/shared/unidade-busca.ts`
- Test: `apps/portaria-web/src/app/delivery/shared/unidade-busca.spec.ts`

**Interfaces:**
- Produces: `buscarUnidades(texto: string, unidades: UnidadeDelivery[], limite = 8): UnidadeDelivery[]`.
  - Normalização: minúsculas, sem acento, sem a palavra "bloco"/"apto"/"apt", sem pontuação.
  - Separa a letra/nome do bloco e o número em qualquer ordem: "a106", "106a", "a 106", "bloco a 106".
  - Número com zeros à esquerda equivalente ("01" = "1").
  - Ordenação: igualdade exata de bloco+apto primeiro, depois o apto começando pelo número digitado, na ordem original.
  - Texto vazio → `[]`.
- [ ] **Step 1: Write the failing tests** (unidades: `{1,'Bloco A','106'}`, `{2,'Bloco B','106'}`, `{3,'Bloco B','101'}`, `{4,'Bloco Condominio','01'}`, `{5,null,'7'}`):
  - `'a106'`, `'106a'`, `'A 106'` e `'bloco a 106'` → `[1]`;
  - `'106'` → ids `[1,2]`;
  - `'b10'` → `[2,3]` (prefixo);
  - `'condominio 1'` → `[4]`;
  - `'7'` → `[5]`;
  - `''` → `[]`;
  - com 20 unidades no Bloco C ("101" a "120"), `'1'` → 8 itens.
- [ ] **Step 2: Run** → FAIL (módulo inexistente).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(delivery): busca de unidade por bloco e número`

### Task 5: Aviso fora da aba — contador no menu e sinal sonoro

**Files:**
- Create: `apps/portaria-web/src/app/delivery/delivery-alertas.service.ts`
- Modify: `apps/portaria-web/src/app/shell/sidebar.component.ts` e `sidebar.component.html` (badge no item `/delivery`)
- Test: `apps/portaria-web/src/app/delivery/delivery-alertas.service.spec.ts`, `apps/portaria-web/src/app/shell/sidebar.delivery-badge.spec.ts`

**Interfaces:**
- Consumes: `DeliveryService.resumo(de: string, ate: string)` (existente; use `de = ate = hoje` em AAAA-MM-DD de Brasília; só `ativos` importa).
- Produces: `@Injectable({providedIn:'root'}) DeliveryAlertasService`:
  - `readonly pendentes: Signal<number>` = CHEGOU + AGUARDANDO_AUTORIZACAO + AUTORIZADA + RETIRADA_NA_PORTARIA;
  - `iniciar(): void` (idempotente; consulta já e a cada 20 000 ms enquanto `document.visibilityState !== 'hidden'`; só com sessão de console: `auth.porteiroInfo()` não nulo);
  - `parar(): void`;
  - `marcarAcaoLocal(): void` (silencia por 8 000 ms);
  - `aplicarResumo(ativos: Partial<Record<DeliveryStatus, number>>): void`, público para teste. Toca `SinalDelivery.tocar()` quando CHEGOU ou AUTORIZADA sobe em relação à leitura anterior, nunca na primeira leitura e nunca dentro do silêncio.
  - `@Injectable({providedIn:'root'}) SinalDelivery` no mesmo arquivo, com `tocar(): void`: Web Audio, dois bipes curtos (880 Hz e 660 Hz, 120 ms cada, 80 ms de pausa, ganho 0.15). Qualquer exceção ou contexto suspenso é engolido.
- [ ] **Step 1: Write the failing tests** (SinalDelivery falso injetado):
  - primeira `aplicarResumo({CHEGOU:1})` → `tocar` 0 vezes e `pendentes() === 1`;
  - depois `{CHEGOU:2}` → 1 vez;
  - depois `{CHEGOU:2, AUTORIZADA:1}` → 2 vezes;
  - `marcarAcaoLocal()` seguido de `{CHEGOU:3}` → continua 2 (fake timers; após 8 001 ms, `{CHEGOU:4}` → 3);
  - `{AGENDADA:5}` não conta em `pendentes`.
  - Sidebar: com `pendentes` = 3, o link Delivery mostra o texto "3" com `aria-label` "3 entregas pedindo ação"; com 0 não mostra badge.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** O SidebarComponent chama `iniciar()` no construtor. O badge usa a classe `ps-tag` com fundo `var(--brand)` e texto `var(--on-brand)`, alinhado à direita do item.
- [ ] **Step 4: Run** as pastas `delivery` e `shell` → PASS.
- [ ] **Step 5: Commit** `feat(delivery): contador no menu e sinal quando chega ou é liberada`

### Task 6: Store — registro com autorização, filas, Hoje, observação da portaria

**Files:**
- Modify: `apps/portaria-web/src/app/delivery/delivery.store.ts`, `delivery.service.ts`, `delivery.testing.ts`
- Test: `apps/portaria-web/src/app/delivery/delivery.store.registro.spec.ts` (novo), `delivery.store.spec.ts`

**Interfaces:**
- Consumes: `DeliveryAlertasService.marcarAcaoLocal()` (Task 5); `buscarUnidades` (Task 4).
- Produces (no `DeliveryStore`):
  - `registro.autorizacao: 'PEDIR' | 'JA_AUTORIZOU'` (padrão `'PEDIR'`).
  - `statusSeguinteDoRegistro(): 'AGUARDANDO_AUTORIZACAO' | 'AUTORIZADA' | 'RETIRADA_NA_PORTARIA'` (PORTARIA → RETIRADA_NA_PORTARIA; UNIDADE+PEDIR → AGUARDANDO_AUTORIZACAO; UNIDADE+JA_AUTORIZOU → AUTORIZADA).
  - `textoBotaoRegistro(): string` com os 3 textos do spec.
  - `registrarEntrega()`: POST e depois `api.atualizarStatus(criado.id, statusSeguinte, ...)`.
    - Use as mesmas opções que `atualizarStatus` já passa para esse status. Para AUTORIZADA, `id_entregador`.
    - Leia `atualizarStatus` ~linha 444-520 e reaproveite a montagem do corpo extraindo um método privado `corpoDoStatus(a, status)`.
    - Só faz o PATCH se o status estiver em `proximosStatus(criado)`.
    - Mensagens: sucesso "Entrega registrada para X e pedido enviado ao morador." / "… e subida liberada." / "… e deixada na portaria.". Falha no PATCH: `erro` = "Entrega registrada para X, mas não foi possível <pedir a autorização|liberar a subida|deixar na portaria>: <mensagem>. Use os botões do atendimento." e seleciona o atendimento.
    - Chama `alertas.marcarAcaoLocal()` no POST e em todo `atualizarStatus`.
  - `buscaUnidade = signal('')`, `sugestoesUnidade = computed(() => buscarUnidades(buscaUnidade(), unidadesRegistro()))`, `escolherUnidade(id: number | null)`, `unidadeDoRegistro(): UnidadeDelivery | null`.
  - `filaAtiva = computed(...)` (não terminais, na ordem de `fila()`), `encerradasRecentes = computed(...)` (terminais).
  - `AbaDelivery = 'fila' | 'hoje' | 'entregadores' | 'historico'`; `hoje = signal<DeliveryAtendimento[]>([])`, `carregarHoje()`, que usa o novo `DeliveryService.listHoje()` (`escopo=hoje`). `trocarAba('hoje')` carrega.
  - `observacaoPortaria(a): string | null`: o texto após `'Registrada na portaria (sem aviso do morador): '` no primeiro evento com `status_novo === 'CHEGOU'` e `autor_papel === 'portaria'`. Senão, `null`.
  - `abrirRegistroPorLink()`: igual a `abrirRegistro()`; a página chama quando a URL tem `registrar=1`.
- [ ] **Step 1: Write the failing tests** (`delivery.store.registro.spec.ts`, com DeliveryApiStub e alertas falso):
  - UNIDADE+PEDIR → `atualizarStatus` chamado com `(99,'AGUARDANDO_AUTORIZACAO', …)` após o POST, que devolve `{id:99,status:'CHEGOU',modo_entrega:'UNIDADE',…}`;
  - JA_AUTORIZOU → `'AUTORIZADA'`;
  - PORTARIA → `'RETIRADA_NA_PORTARIA'`;
  - PATCH com erro 409 → `erro()` contém "Entrega registrada para" e "Use os botões do atendimento", `registrando() === false`, POST chamado 1 vez;
  - `juntado_ao_aviso: true` com status CHEGOU → PATCH ainda é feito;
  - `marcarAcaoLocal` chamado;
  - `textoBotaoRegistro()` nos 3 casos;
  - `observacaoPortaria` para evento com o prefixo → "Teste"; sem prefixo → null;
  - `filaAtiva`/`encerradasRecentes` separam RECUSADA;
  - `trocarAba('hoje')` → `listHoje` chamado e `hoje()` preenchido.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** (o `delivery.testing.ts` ganha `listHoje = jest.fn(() => of([]))`).
- [ ] **Step 4: Run** a pasta `delivery` → PASS.
- [ ] **Step 5: Commit** `feat(delivery): registrar já pede autorização, libera ou deixa na portaria`

### Task 7: Formulário de registro (componente próprio)

**Files:**
- Create: `apps/portaria-web/src/app/delivery/fila/delivery-registro.component.ts` + `.html`
- Modify: `apps/portaria-web/src/app/delivery/fila/delivery-fila.component.html` (troca o `<form>` inline por `<app-delivery-registro />`), `delivery-fila.component.ts`
- Test: `apps/portaria-web/src/app/delivery/fila/delivery-registro.component.spec.ts`

**Interfaces:**
- Consumes: os membros do store da Task 6.
- Produces: `<app-delivery-registro />` com `data-testid="delivery-registrar"` e a mesma ordem de campos:
  1. **Unidade:** input `aria-label="Unidade"`, placeholder "Digite bloco e número — ex.: A106". Lista `role="listbox"` com até 8 `role="option"`; ↑/↓ movem `aria-activedescendant`; Enter escolhe a destacada (ou a única). Com unidade escolhida, mostra o cartão "Bloco A · Apto 106" e o botão "Trocar".
  2. **Entregador:** o bloco atual, sem mudança.
  3. **Plataforma:** `role="radiogroup"` com botões iFood, Rappi, 99Food, Mercado Livre, Shopee, Amazon, Outra (`aria-pressed`). "Outra" mostra um input `name="registroPlataformaOutra"`.
  4. **Entrega:** radiogroup "Entregador sobe" / "Morador busca na portaria".
  5. **Autorização** (só com UNIDADE): radiogroup "Pedir ao morador pelo app" / "Morador já autorizou (ligação/interfone)".
  6. **Observação.**
  7. Botão de envio com `store.textoBotaoRegistro()`.
- Texto de ajuda do topo: "Preencha e o sistema já pede a autorização ao morador, libera a subida ou deixa na portaria, conforme a escolha."
- [ ] **Step 1: Write the failing tests**:
  - digitar "a106" mostra a opção "Bloco A · Apto 106" e Enter escolhe (`store.registro.id_apartamento === 1`);
  - clicar "Rappi" grava `registro.plataforma === 'Rappi'`;
  - "Outra" mostra o input;
  - escolher "Morador busca na portaria" esconde o grupo Autorização e o botão diz "Registrar e deixar na portaria";
  - "Morador já autorizou" → o botão diz "Registrar e liberar subida".
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Os botões de opção usam a classe `ps-btn ps-btn-sec ps-btn-sm`; o selecionado recebe `outline outline-2 [outline-color:var(--ink)]`.
- [ ] **Step 4: Run** a pasta `delivery` → PASS. Os specs antigos que buscavam o `<select aria-label="Unidade">` são migrados para o input.
- [ ] **Step 5: Commit** `feat(delivery): formulário de registro com busca de unidade e escolhas de um clique`

### Task 8: Fila, detalhe, página, Hoje e Entregadores

**Files:**
- Modify: `fila/delivery-fila.component.html/.ts`, `fila/delivery-detalhe.component.html/.ts`, `delivery-page.component.html/.ts`, `entregadores/delivery-entregadores.component.html`
- Create: `apps/portaria-web/src/app/delivery/hoje/delivery-hoje.component.ts` + `.html`
- Test: `fila/delivery-fila.component.spec.ts`, `delivery-page.component.spec.ts`, `hoje/delivery-hoje.component.spec.ts` (novo), spec do detalhe existente (`delivery-shared.components.spec.ts` ou onde o detalhe for testado)

**Interfaces:**
- Consumes: Tasks 3 e 6.
- Produces:
  - **Faixa de etapas**:
    - `<nav aria-label="Etapas do delivery">` com 5 botões (`aria-pressed`): rótulo curto, contagem e legenda.
    - Legendas: Agendada "morador avisou"; Chegou "falta pedir ou liberar"; Aguardando morador "esperando o app"; Liberada "entregador subindo"; Na portaria "morador vai buscar".
    - Setas "→" entre Chegou, Aguardando morador, Liberada e Na portaria. Altura ≤ 72 px a partir de 1181 px; abaixo disso, grade de 2 ou 3 colunas.
  - **Cabeçalho da fila**:
    - "Fila ativa", com a contagem de `filaAtiva().length`;
    - input de busca (placeholder igual ao atual);
    - botão "+ Entregador chegou".
    - O painel separado de busca e status sai.
  - **Lista**: `filaAtiva()`, depois o subtítulo "Encerradas há pouco" com `encerradasRecentes()` (só se houver). Estado vazio: "Nenhuma entrega na fila" + "Entregador chegou sem aviso? Clique em + Entregador chegou."
  - **Detalhe**:
    - observação da portaria num quadro igual ao do morador, com o título "Observação da portaria";
    - com entregador identificado (`a.entregador` ou `entregadorSelecionadoId()`), o select some e aparece o link "Trocar entregador", que mostra o select;
    - abaixo de "Liberar subida" (primária ou secundária), a dica "Use quando o morador autorizou por telefone ou interfone";
    - "+ Cadastrar novo entregador" só aparece junto do select.
  - **Página**:
    - abas Fila · Hoje · Entregadores (+ "Histórico e relatório" para o síndico);
    - `ngOnInit` lê `ActivatedRoute.snapshot.queryParamMap.get('registrar') === '1'`, chama `store.abrirRegistroPorLink()` e limpa o parâmetro com `router.navigate([], {queryParams:{registrar:null}, queryParamsHandling:'merge', replaceUrl:true})`.
  - **Hoje** (`<app-delivery-hoje />`):
    - lista de `store.hoje()`: estabelecimento, unidade, entregador, badge, hora do desfecho;
    - clicar mostra o detalhe somente leitura (desfecho, linha do tempo);
    - vazio: "Nenhuma entrega encerrada hoje.".
  - **Entregadores**: a linha de detalhes acrescenta `· <plataforma>` quando houver.
- [ ] **Step 1: Write the failing tests**:
  - fila: há `nav[aria-label="Etapas do delivery"]` com 5 botões; o botão "+ Entregador chegou" abre o registro; o select de status não existe mais; uma RECUSADA aparece abaixo de "Encerradas há pouco" e a contagem mostra 1 com 1 CHEGOU + 1 RECUSADA;
  - detalhe: com entregador identificado não existe `select` até clicar "Trocar entregador"; o quadro "Observação da portaria" mostra o texto;
  - página: rota com `?registrar=1` → `store.registrando() === true`; a aba "Hoje" existe para o porteiro;
  - hoje: renderiza 1 item e o vazio.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** a pasta `delivery` → PASS.
- [ ] **Step 5: Commit** `feat(delivery): faixa de etapas, fila separada, aba Hoje e detalhe mais limpo`

### Task 9: Dashboard — atalho e aba Delivery

**Files:**
- Modify: `apps/portaria-web/src/app/dashboard/dashboard-page.component.html` (`.ps-qbar` ~linha 100; abas de eventos ~297), `dashboard-page.component.ts` (rótulos e cor por tipo ~1193-1213), `apps/portaria-web/src/styles.css` (`.ps-qbar` passa de 4 para 5 colunas acima do breakpoint atual)
- Test: `apps/portaria-web/src/app/dashboard/dashboard-page.delivery.spec.ts` (novo)

**Interfaces:**
- Consumes: eventos `tipo: 'Delivery'` (Task 2); rota `/delivery?registrar=1` (Task 8).
- Produces:
  - atalho `<a routerLink="/delivery" [queryParams]="{registrar: '1'}" class="ps-qb">` com o título "Entregador chegou" e o subtítulo "Registrar delivery sem aviso", depois de "Receber encomenda";
  - aba "Delivery" (`escolherFiltroEvento('Delivery')`) depois de "Encomendas";
  - `tipoRotulo` 'Delivery' → "Delivery";
  - clicar num evento Delivery navega para `/delivery`, sem modal.
- [ ] **Step 1: Write the failing tests**: o atalho existe com o href contendo `registrar=1`; com um evento `tipo:'Delivery'`, a aba "Delivery" filtra e mostra a descrição.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** a pasta `dashboard` → PASS.
- [ ] **Step 5: Commit** `feat(dashboard): atalho Entregador chegou e aba Delivery nos eventos`

### Task 10: Verificação do branch

- [ ] **Step 1:** `npx jest -c apps/portaria-web/jest.config.cts` (suíte inteira). Esperado: só as falhas pré-existentes conhecidas (`landing-pedido-orcamento.spec.ts`). Comparar com o origin/main se aparecer algo além disso.
- [ ] **Step 2:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/delivery apps/api/src/app/dashboard` → PASS.
- [ ] **Step 3:** `npx nx build portaria-web --configuration=production` e `npx nx build api` → sem erro.
- [ ] **Step 4:** `npx tsc -p apps/api/tsconfig.app.json --noEmit` → sem erro.
