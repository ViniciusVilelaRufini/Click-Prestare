# Visitante: cadastro no painel Liberar e detalhe clicável — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cadastrar visitante/prestador novo direto no painel "Liberar acesso" do Dashboard e tornar cada bloco do detalhe do visitante clicável, abrindo uma sub-tela com o detalhe daquela área.

**Architecture:** Só front Angular (standalone, zoneless, signals). Parte 2 = util puro + componente de sub-tela novo + ligação no `VisitantesPageComponent` (serve `/visitantes` e `/prestadores`). Parte 1 = lógica nova no `DashboardPageComponent` + template do drawer com abas. Mesmos serviços e endpoints de hoje.

**Tech Stack:** Angular (signals, `@if/@for`), Tailwind + classes `ps-*` do Prestare Dark, Jest (`@swc/jest`).

**Spec:** `docs/superpowers/specs/2026-12-11-visitante-cadastro-e-detalhe-design.md`

Raiz do app: `click-cond-web/apps/portaria-web/src/app` (abaixo, caminhos relativos a ela).
Rodar testes (de `click-cond-web/`): `npx jest -c apps/portaria-web/jest.config.cts <caminho>`. Base: 52 suítes / 297 testes verdes em `dashboard` + `visitantes`.

## Global Constraints

- Sem mudança de API, banco ou `visitantes.service.ts` (só consumir).
- Não alterar o fluxo da aba "Já cadastrado" do drawer (`confirmarLiberacao`, `selecionarPessoa`) nem o formulário da página Visitantes.
- Console é zoneless: todo estado de tela em `signal`; callbacks fora de evento gravam em signal.
- Visual Prestare Dark: só classes/variáveis já usadas (`ps-btn`, `ps-tag`, `ps-label`, `ps-pessoa-kpi`, `var(--line-200)`, `var(--signal-ok|warn|danger)`, `var(--ink|--ink-muted)`). Sem cores novas.
- Textos em pt-BR. PIN nunca exibido em lugar novo (só "PIN ativo"/"sem PIN").
- Specs no estilo do repo: lógica testada com `Object.create(X.prototype)` + signals (ver `dashboard/dashboard-page.liberar.spec.ts`); componente com TestBed (ver `dashboard/movimento-expandido.component.spec.ts`).
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Esc com sub-tela aberta deve voltar à visão geral, não fechar o modal (camada 6 > 5 do `fecharComEsc`) — teste na Task 3.
2. Abrir outro visitante depois de ter entrado numa sub-tela deve abrir na visão geral (foco zerado em `abrirDetalhes`/`fecharDetalhes`) — teste na Task 3.
3. Câmera do drawer do Dashboard: `app-facial-capture` é `z-[60]` e o drawer `z-[90]`; precisa ficar por cima (wrapper `relative z-[100]`) — verificação visual na Task 6.
4. Duplo clique em "Cadastrar e liberar" não pode criar duas pessoas (guard `salvandoNovo()`) — teste na Task 4.
5. Termo de busca só com dígitos/pontuação (ex.: `123.456.789-09`) vai para Documento, não para Nome — teste na Task 4.

---

### Task 1: Util puro do detalhe (`detalhe-visitante.util.ts`)

**Files:**
- Create: `visitantes/detalhe-visitante.util.ts`
- Test: `visitantes/detalhe-visitante.util.spec.ts`

**Interfaces:**
- Consumes: `VisitanteTimelineEntry`, `VisitanteDetalhes` de `visitantes/visitantes.service.ts`.
- Produces:
  ```ts
  export type DetalheFoco =
    | { tipo: 'entradas' } | { tipo: 'saidas' } | { tipo: 'recusas' }
    | { tipo: 'permanencia' } | { tipo: 'metodo' }
    | { tipo: 'apartamento'; idApartamento: number }
    | { tipo: 'unidade' } | { tipo: 'autorizacao' } | { tipo: 'janela' };
  export function eventosDoTipo(t: VisitanteTimelineEntry[], ev: 'entrada'|'saida'|'negado'): VisitanteTimelineEntry[]; // mais recente primeiro
  export function eventosDaUnidade(t: VisitanteTimelineEntry[], idApartamento: number): VisitanteTimelineEntry[]; // mais recente primeiro
  export interface ParPermanencia { entrada: VisitanteTimelineEntry; saida: VisitanteTimelineEntry | null; duracaoMs: number | null; }
  export function parearPermanencias(t: VisitanteTimelineEntry[]): ParPermanencia[]; // mais recente primeiro
  export function resumoMetodo(t: VisitanteTimelineEntry[]): { facial: VisitanteTimelineEntry[]; pin: VisitanteTimelineEntry[] }; // só entrada/saida
  export function tituloFoco(f: DetalheFoco, prestador: boolean): string;
  ```

- [ ] **Step 1: Escrever os testes**, com uma fábrica `ev(evento, iso, extra?)`:
  - `eventosDoTipo` devolve só o tipo pedido, ordenado por `timestamp` decrescente.
  - `eventosDaUnidade(t, 106)` ignora eventos com `idApartamento` diferente ou ausente.
  - `parearPermanencias`: [entrada 10:00, saida 11:30, entrada 12:00] → 2 pares; o de 10:00 com `duracaoMs === 90*60_000`; o de 12:00 com `saida: null, duracaoMs: null`; ordem: 12:00 primeiro. Duas entradas seguidas: a primeira fica sem saída. Saída sem entrada antes é ignorada. `negado` é ignorado.
  - `resumoMetodo` separa por `metodo`, sem `negado`.
  - `tituloFoco({tipo:'entradas'}, false) === 'Entradas'`; `tituloFoco({tipo:'autorizacao'}, true) === 'Autorizado por'`; `tituloFoco({tipo:'apartamento', idApartamento: 1}, false) === 'Apartamento visitado'`; `unidade` → `'Unidade de destino'`; `janela` → `'Janela de acesso'`; `recusas` → `'Recusas'`; `permanencia` → `'Permanência'`; `metodo` → `'Método de acesso'`; `saidas` → `'Saídas'`. (`prestador` só muda textos que citem o tipo; hoje nenhum título cita, mas o parâmetro fica para a sub-tela.)
- [ ] **Step 2: Rodar** `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/visitantes/detalhe-visitante.util.spec.ts` → FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** as funções. Pareamento: ordenar crescente, varrer; `entrada` abre par (se já havia par aberto, ele fica sem saída); `saida` fecha o par aberto; devolver invertido.
- [ ] **Step 4: Rodar** de novo → PASS.
- [ ] **Step 5: Commit** `feat(visitantes): util do detalhe clicável (eventos, permanência, método)`.

### Task 2: Componente da sub-tela (`DetalheVisitanteFocoComponent`)

**Files:**
- Create: `visitantes/detalhe-visitante-foco.component.ts` (template inline ou `.html` ao lado)
- Test: `visitantes/detalhe-visitante-foco.component.spec.ts`

**Interfaces:**
- Consumes: Task 1 inteira; `VisitanteDetalhes`.
- Produces: `selector: 'app-detalhe-visitante-foco'`, standalone. Inputs (signal inputs): `dados = input.required<VisitanteDetalhes>()`, `foco = input.required<DetalheFoco>()`, `prestador = input(false)`. Output: `voltar = output<void>()`.

Conteúdo por `foco.tipo` (só dados de `dados()`):
- Cabeçalho: botão `← Voltar` (`aria-label="Voltar para o resumo"`, emite `voltar`) + trilha `{{ dados().visitante.nome }} › {{ tituloFoco(...) }}`.
- `entradas` / `saidas` / `recusas`: lista de `eventosDoTipo`: data/hora `dd/MM/yyyy HH:mm`, `metodoLabel`, `terminalNome`, confiança `%` quando houver, `blocoApto`, `observacao` (recusas). Vazio: "Nenhum registro."
- `permanencia`: card com média (`formatarPermanencia` equivalente: reimplementar local `formatarDuracao(ms)` → `"1 h 30 min"`, `"45 min"`) + lista de `parearPermanencias`: entrada → saída e duração; sem saída: tag "Em aberto".
- `metodo`: dois blocos "Facial (n)" e "PIN (n)" com a lista de cada um.
- `apartamento`: pega o item de `stats.apartamentosVisitados` com aquele id: unidade, morador (`autorizadoPor`), primeira/última visita, nº de registros; abaixo, `eventosDaUnidade`.
- `unidade`: `visitante.blocoAptoAtual`, `criadoPor`, e `eventosDaUnidade(timeline, visitante.id_apartamento)`.
- `autorizacao`: `criadoPor || 'Portaria / Condomínio'`, unidade, janela (início/término), dias permitidos (`dias_semana`), "PIN ativo" se `temPinAtivo` senão "Sem PIN ativo" — nunca `codigo_acesso`.
- `janela`: início/término `dd/MM/yyyy HH:mm` (término nulo: "Sem horário limite"), `dias_semana`, entrada/saída registradas (`data_entrada`/`data_saida`), vaga (`vaga.placa`, `vaga.morador`, período) se houver.
- Rótulos que citam o tipo usam "prestador"/"visitante" conforme `prestador()` (ex.: "Este prestador não tem recusas.").

- [ ] **Step 1: Escrever os testes** com TestBed (`setInput('dados', D)`, `setInput('foco', ...)`, `fixture.detectChanges()`), fixture `D` com timeline de 2 entradas, 1 saída, 1 negado, 2 apartamentos e `codigo_acesso: '482913'`, `temPinAtivo: true`:
  - `entradas` → 2 itens com `[data-evento]`; texto contém o terminal.
  - `permanencia` → um item com "Em aberto".
  - `apartamento` (id do 2º apto) → mostra só eventos daquele apto.
  - `autorizacao` → texto contém "PIN ativo" e **não** contém `482913`.
  - Clique no Voltar emite `voltar` (spy via `fixture.componentInstance.voltar.subscribe`).
  - `prestador=true` com `recusas` vazio → texto contém "prestador".
- [ ] **Step 2: Rodar** o spec → FAIL.
- [ ] **Step 3: Implementar** o componente (imports: `CommonModule`/`DatePipe`).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** `feat(visitantes): sub-tela de detalhe do visitante por área`.

### Task 3: Cards clicáveis no modal de detalhes (`visitantes-page`)

**Files:**
- Modify: `visitantes/visitantes-page.component.ts` (estado + `abrirDetalhes` ~l.503, `fecharDetalhes` ~l.522, registro de Esc ~l.117-118, `imports`)
- Modify: `visitantes/visitantes-page.component.html` (modal de detalhes ~l.2719-3600)
- Test: `visitantes/visitantes-page.detalhe-foco.spec.ts`

**Interfaces:**
- Consumes: `DetalheFoco` (Task 1), `DetalheVisitanteFocoComponent` (Task 2).
- Produces no componente: `readonly detalheFoco = signal<DetalheFoco | null>(null)`, `abrirFoco(f: DetalheFoco): void`, `voltarFoco(): void`.

- [ ] **Step 1: Escrever os testes** (estilo `Object.create(VisitantesPageComponent.prototype)` com os signals necessários):
  - `abrirFoco({tipo:'entradas'})` → `detalheFoco()` igual; `voltarFoco()` → `null`.
  - `fecharDetalhes()` zera `detalheFoco`; `abrirDetalhes(p)` também (mockar `service.detalhes` com `of(...)`; ver `visitantes-page.ficha-param.spec.ts` para os signals que `abrirDetalhes` usa).
  - Esc: registro com camada 6 — teste que, com foco aberto e modal aberto, disparar `keydown` Escape no `document` chama `voltarFoco` e mantém `detalhesData()` (ver como `dashboard-page.esc.spec.ts` / `visitantes-page.camera-camada.spec.ts` exercitam `fecharComEsc`; se exigir injeção, testar via TestBed mínimo do mesmo jeito que esses specs).
- [ ] **Step 2: Rodar** → FAIL.
- [ ] **Step 3: Implementar** no `.ts`: signal, métodos, zerar em `abrirDetalhes`/`fecharDetalhes`, `fecharComEsc(() => !!this.detalheFoco(), () => this.voltarFoco(), 6)` ao lado do registro da l.118; adicionar o componente aos `imports`.
- [ ] **Step 4: Implementar no `.html`**: dentro de `@if (detalhesData(); as d)`, no "Conteúdo scrollável": `@if (detalheFoco(); as f) { <app-detalhe-visitante-foco [dados]="d" [foco]="f" [prestador]="isPrestadorModo()" (voltar)="voltarFoco()" /> } @else { ...conteúdo atual... }`. Tornar clicáveis (`role="button" tabindex="0" (click) (keydown.enter) (keydown.space)` com `preventDefault`, `cursor-pointer`, hover `hover:border-[var(--ink-muted)]`, `aria-label="Ver detalhes: <área>"`): KPI Entradas, Saídas, Permanência média, Método; cada linha de Apartamentos visitados (`{tipo:'apartamento', idApartamento: a.id}`); card Unidade de destino; card Autorizado por; bloco Janela de acesso; e o título do Histórico quando `d.stats.totalNegados > 0` ganha um botão "Ver recusas" → `{tipo:'recusas'}`. Um ícone `›` discreto à direita de cada card clicável.
- [ ] **Step 5: Rodar** todos os specs de `visitantes` → PASS (os 30+ existentes continuam verdes).
- [ ] **Step 6: Commit** `feat(visitantes): cards do detalhe abrem sub-tela (vale para prestadores)`.

### Task 4: Lógica de cadastro novo no Dashboard

**Files:**
- Modify: `dashboard/dashboard-page.component.ts`
- Test: `dashboard/dashboard-page.cadastro-novo.spec.ts`

**Interfaces:**
- Consumes: `VisitantesService.create(dto: CreateVisitante)`, `VisitantesService.listarPessoas(termo)`, `erroDocumento` (`shared/documento.util`), `documentoParaEnvio` (`shared/mask-doc.pipe`), `normalizarBusca` (`shared/busca-unidade`), `ConfirmService.ask`, `ToastService.warning`, existentes `selecionarPessoa`, `load`, `fecharModalLiberar`, `liberarInicio/liberarTermino` (mesmo padrão da aba cadastrado).
- Produces (signals/métodos novos no componente):
  ```ts
  readonly abaLiberar = signal<'cadastrado' | 'novo'>('cadastrado');
  readonly novoNome = signal(''); readonly novoDoc = signal('');
  readonly novoPrestador = signal(false);
  readonly novoFoto = signal<string | null>(null);
  readonly novoConsentimento = signal(false); readonly novoConsentimentoTocado = signal(false);
  readonly novoIdApto = signal<number | null>(null);
  readonly novoInicio = signal(''); readonly novoTermino = signal('');
  readonly salvandoNovo = signal(false);
  readonly cameraNovoAberta = signal(false);
  irParaNovo(): void;          // aba 'novo', zera campos, janela padrão (localDateTime(0) / (4)), pré-preenche a partir de buscaPessoa()
  irParaCadastrado(): void;
  aoCapturarFotoNovo(foto: string): void; // fecha câmera, grava novoFoto
  async aoEscolherArquivoNovo(ev: Event): Promise<void>; // compressImage
  cadastrarNovo(modo: 'liberar' | 'pedir'): void;
  ```

Regras de `cadastrarNovo`, em ordem (erros em `erroLiberar`):
1. `salvandoNovo()` → retorna (sem segunda chamada).
2. Nome vazio → `'Informe o nome completo.'`; sem apto → `'Selecione o apartamento de destino.'`; `erroDocumento(novoDoc())` → essa mensagem; término ≤ início (ambos preenchidos) → `'"Liberado até" precisa ser depois de "Liberado a partir de".'`
3. Duplicado: `listarPessoas(nome)`; se algum `normalizarBusca(p.nome) === normalizarBusca(nome)` e ainda não ignorado para esse nome → `confirm.ask({ title: 'Possível duplicado', message: \`Já existe ${p.nome} cadastrado. Usar o cadastro existente?\`, confirmLabel: 'Usar o cadastro existente', cancelLabel: 'Não, é outra pessoa', variant: 'primary' })`. Sim → `abaLiberar('cadastrado')`, `selecionarPessoa(p)`, e se `novoIdApto()` mantém em `idApartamentoSelecionado`, copia janela para `liberarInicio/liberarTermino`; para. Não → guarda nome normalizado como ignorado e segue. Falha do `listarPessoas` não bloqueia (segue).
4. `modo === 'liberar'` e término vazio → `confirm.ask({ title: 'Acesso sem prazo', message: 'O campo "Liberado até" está em branco: o acesso ficará permanente (sem prazo) até alguém revogar. Deseja continuar?', confirmLabel: 'Liberar sem prazo' })`; não → para.
5. `create({ nome: trim, doc_identificacao: documentoParaEnvio(novoDoc()), id_apartamento, is_visitante: prest?0:1, is_prestador: prest?1:0, foto_pessoa: novoFoto() ?? undefined, data_hora_inicio, data_hora_termino: novoTermino() || undefined, ...(modo==='pedir' && { pedir_autorizacao: true }), ...(novoFoto() && novoConsentimentoTocado() && { consentimento_biometria: novoConsentimento() }) })`.
6. Sucesso: `aviso_bloqueio` → `toast.warning(...)`; `reaproveitado` → `toast.warning('Já havia um agendamento sem entrada com este nome e unidade: ele foi religado com a nova janela (nenhum cadastro novo foi criado).')`; `sucessoLiberar` = liberar: `` `${nome} cadastrado e liberado.` `` / pedir: `` `${nome} cadastrado. Pedido de autorização enviado ao morador.` ``; `load(true)`; `setTimeout(fecharModalLiberar, 2000)`. Erro: `erroLiberar(network.getFriendlyErrorMessage(e, 'Falha ao cadastrar o visitante'))`. `salvandoNovo(false)` nos dois.

Pré-preenchimento de `irParaNovo`: se `buscaPessoa().trim()` só tem dígitos e `.-/ ` e ≥ 5 dígitos → `novoDoc`; senão → `novoNome`. `abrirModalLiberar` e `fecharModalLiberar` voltam `abaLiberar` a `'cadastrado'` e zeram os campos novos.

- [ ] **Step 1: Escrever os testes** (`Object.create(DashboardPageComponent.prototype)`, signals reais, `visitantesService` / `confirm` / `toast` / `network` mockados, `jest.useFakeTimers()` onde houver `setTimeout`):
  - `irParaNovo` com busca `'Lucas Vil'` → `novoNome() === 'Lucas Vil'`, `novoDoc() === ''`; com `'123.456.789-09'` → vai para `novoDoc`.
  - Sem nome → `erroLiberar() === 'Informe o nome completo.'`, `create` não chamado.
  - Liberar com término preenchido, sem duplicado → `create` chamado uma vez com `is_visitante: 1`, sem `pedir_autorizacao`; `sucessoLiberar()` contém "cadastrado e liberado".
  - Pedir → `create` com `pedir_autorizacao: true`, sem `ask` de prazo mesmo com término vazio.
  - Prestador → `is_prestador: 1, is_visitante: 0`.
  - Foto sem tocar no consentimento → corpo sem `consentimento_biometria`; tocado e marcado → `consentimento_biometria: true`.
  - Duplicado + "Usar o cadastro existente" → `create` não chamado, `abaLiberar() === 'cadastrado'`, `pessoaSelecionada()` é a encontrada.
  - Duplicado + "Não" → `create` chamado.
  - Liberar sem término + confirmação negada → `create` não chamado.
  - Duplo clique: `salvandoNovo` true → segunda chamada não chama `create`.
  - `reaproveitado: true` → `toast.warning` chamado.
- [ ] **Step 2: Rodar** `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/dashboard/dashboard-page.cadastro-novo.spec.ts` → FAIL.
- [ ] **Step 3: Implementar** (injetar `ConfirmService` e `ToastService` com `inject`).
- [ ] **Step 4: Rodar** todos os specs de `dashboard` → PASS.
- [ ] **Step 5: Commit** `feat(dashboard): cadastro de visitante novo no painel Liberar (lógica)`.

### Task 5: Template do drawer com abas (Dashboard)

**Files:**
- Modify: `dashboard/dashboard-page.component.html` (drawer ~l.954-1170)
- Modify: `dashboard/dashboard-page.component.ts` (`imports`: `FacialCaptureComponent` de `../shared/facial-capture.component`)

**Interfaces:**
- Consumes: tudo da Task 4.

- [ ] **Step 1: Abas** no topo do `ps-drawer-body`, antes dos alertas: dois botões segmentados "Já cadastrado" / "Novo visitante" (`role="tab"`, `[attr.aria-selected]`), ativo com borda inferior `var(--ink)`. Ocultar as abas quando `pessoaSelecionada()` (etapa 2 do fluxo atual).
- [ ] **Step 2: Aba cadastrado** = conteúdo atual. O link "Cadastrar Novo Visitante" da busca vazia vira `<button type="button" (click)="irParaNovo()">` (mesmo texto). Abaixo da lista de busca (sempre visível quando sem pessoa selecionada), botão secundário "+ Cadastrar visitante novo" → `irParaNovo()`.
- [ ] **Step 3: Aba novo**: campos com o mesmo estilo dos inputs atuais do drawer (`h-10 ... bg-[var(--bg-200)] border-[var(--line-200)]`), cada um com `<label for>`:
  - Tipo: dois botões segmentados Visitante/Prestador → `novoPrestador`.
  - Nome (`data-campo="nome"`), Documento (CPF/RG, `data-campo="doc"`).
  - Foto do rosto: miniatura 64px se `novoFoto()`; botões "Tirar foto" (`cameraNovoAberta.set(true)`) e "Enviar arquivo" (`<input type="file" accept="image/*" (change)="aoEscolherArquivoNovo($event)">` oculto + label); "Remover" quando há foto. Com foto: checkbox "O visitante autorizou o uso da biometria facial (LGPD)" → `novoConsentimento` + `novoConsentimentoTocado.set(true)`.
  - Apartamento de destino: mesmo `<select>` da aba cadastrado, ligado a `novoIdApto`.
  - Janela: dois `datetime-local` (`novoInicio`/`novoTermino`) com o mesmo aviso vermelho de término vazio.
  - Rodapé de texto pequeno: link `routerLink="/visitantes" [queryParams]="{novo:'true'}"` "Cadastro completo (documento, tag, dias da semana)" que fecha o drawer.
- [ ] **Step 4: Rodapé do drawer** na aba novo: Cancelar + "Pedir autorização ao morador" (`ps-btn ps-btn-sec ps-btn-sm`, `cadastrarNovo('pedir')`) + "Cadastrar e liberar" (`ps-btn ps-btn-sm`, `cadastrarNovo('liberar')`), ambos `[disabled]="salvandoNovo()"` com spinner no clicado.
- [ ] **Step 5: Câmera**: fora do `ps-drawer`, dentro do bloco do modal: `<div class="relative z-[100]"><app-facial-capture [open]="cameraNovoAberta()" (captured)="aoCapturarFotoNovo($event)" (cancelled)="cameraNovoAberta.set(false)" /></div>`.
- [ ] **Step 6: Verificar build e testes**: `npx nx build portaria-web --configuration=development` (de `click-cond-web/`) → sem erros; `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/dashboard apps/portaria-web/src/app/visitantes` → tudo verde.
- [ ] **Step 7: Commit** `feat(dashboard): abas Já cadastrado / Novo visitante no painel Liberar`.

### Task 6: Verificação final

- [ ] **Step 1:** Suíte inteira do portaria-web: `npx jest -c apps/portaria-web/jest.config.cts` → sem falhas novas em relação ao `origin/main`.
- [ ] **Step 2:** Build de produção: `npx nx build portaria-web` → OK (sem estourar budget de erro).
- [ ] **Step 3:** Teste no navegador (Playwright MCP) contra o console servido localmente apontando para a API de produção: abrir drawer, trocar de aba, ver formulário, câmera por cima do drawer, abrir detalhe de visitante e prestador, entrar e voltar em cada card, Esc volta. Não criar cadastros reais sem necessidade (só dados de teste — ver memória "sem dados reais ainda").

### Task 7: "Ligar para o facial" no painel Liberar (adendo do spec)

**Files:**
- Modify: `interfone/interfone.store.ts` (pré-preenchimento + abrir cadastro ao conectar a ligação pedida pelo painel)
- Modify: `interfone/cadastro-chamada.component.ts` (aplicar o pré-preenchimento como valor digitado)
- Modify: `dashboard/dashboard-page.component.ts/.html` (bloco na aba Novo)
- Test: `interfone/interfone.store.spec.ts` (ou spec novo `interfone.store.ligar-com-cadastro.spec.ts`), `interfone/cadastro-chamada.component.spec.ts`, `dashboard/dashboard-page.cadastro-novo.spec.ts`

**Interfaces:**
- Produces no store: `ligarFacialComCadastro(idFacial: number, nome: string, pre: PreCadastroChamada): Promise<void>` com
  `export interface PreCadastroChamada { nome: string; cpf: string | null; id_apartamento: number | null; tipo: 'visita' | 'servico' }`;
  `readonly preCadastro = signal<{ idChamada: number; dados: PreCadastroChamada } | null>(null)`.
- Regras: ao a chamada pedida entrar em `em_chamada`, chama o mesmo caminho de `iniciarCadastro()`; não conectou/encerrou antes → `preCadastro` null. O formulário, ao abrir o cadastro da chamada com `preCadastro.idChamada === chamada.id`, preenche nome/CPF/apartamento/tipo como se digitados (campo marcado como editado pelo porteiro → sugestão da IA não sobrescreve) e consome o `preCadastro`.
- Dashboard: `faciaisLigar = signal<FacialParaLigar[]>([])` carregado ao abrir a aba Novo; `ligarFacialDoPainel(f: FacialParaLigar): void` → monta `PreCadastroChamada` de `novoNome/novoDoc/novoIdApto/novoPrestador`, chama o store e `fecharModalLiberar()`; desabilitado se `!f.registrado` ou store ocupado (mesma regra `ocupado` do `LigarFacialComponent`).

- [ ] Testes primeiro (store: abre cadastro ao conectar com pré; não abre se falhar; formulário: pré vira valor digitado e a sugestão da IA não sobrescreve; dashboard: monta o pré e fecha a gaveta; facial desconectado não liga).
- [ ] Implementar; specs de `interfone` + `dashboard` + `visitantes` verdes; build dev OK.
- [ ] Commit `feat(dashboard): ligar para o facial no painel Liberar, cadastro da chamada já preenchido`.
