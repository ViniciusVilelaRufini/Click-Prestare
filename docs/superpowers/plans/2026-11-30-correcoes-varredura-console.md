# Correções da varredura do console (30/11) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir os achados de segurança, LGPD, bugs e UX da varredura do console web de 30/11, na API NestJS e no console Angular.

**Architecture:** As correções de autorização ficam no controller, com os helpers de `auth/tenant.util.ts`. A máscara de documento passa a ser feita no servidor, e a revelação vira rota própria auditada. A busca por unidade ganha um util compartilhado (API e front). As correções de tela são locais a cada componente. Não há migração SQL: a revogação de sessão usa Redis, com fallback em memória.

**Tech Stack:** NestJS + Prisma (MySQL) em `click-cond-web/apps/api`; Angular 20 standalone, zoneless e signals em `click-cond-web/apps/portaria-web`; Jest nos dois projetos.

**Spec:** `docs/operacao/varredura-2026-11-30-console-web-agente.md` (seções 1–6). Os números de linha da spec são de `origin/main` 96c6e205.

## Global Constraints

- **Diretórios:** trabalhar só em `click-cond-web/apps/api` e `click-cond-web/apps/portaria-web`. Não tocar no app Flutter.
- **Testes:**
  - API: `cd click-cond-web && npx jest -c apps/api/jest.config.cts <caminho-do-spec>`
  - Console: `cd click-cond-web && npx jest -c apps/portaria-web/jest.config.cts <caminho-do-spec>`
  - Typecheck antes de cada commit: `npx tsc -p apps/api/tsconfig.app.json --noEmit` e `npx tsc -p apps/portaria-web/tsconfig.app.json --noEmit`
- **Idioma e padrões:** texto de interface e mensagens de erro em pt-BR, no tom do console (curto e direto). Comentários em pt-BR explicando o *porquê*, como no resto do código.
- **Papéis:**
  - "Síndico" = `isSindicoEstrito(user)` / `assertSindicoEstrito` (`api/src/app/auth/tenant.util.ts:170-175`).
  - "Operador" = `isOperador` / `assertOperador`.
  - No front, o papel vem de `portaria-web/src/app/auth/papel.ts`. Nunca usar `turno` como prova de papel.
- **Máscara de documento:** sempre `mascararDocumento` de `api/src/app/common/auditoria-redacao.util.ts:53`. CPF vira `***.***.*88-52`. Não criar outra.
- **Fora de escopo:** sem migração de banco, sem dependência nova de npm e nenhuma mudança de comportamento no app mobile (rotas `/moradores/*` e mobile-auth).
- **Commits:** um por task, no padrão do repo (`fix(area): …` / `feat(area): …`), terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push: quem publica é o controlador, no fim, com autorização do usuário.

## Review Focus

1. **Morador ou visitante editado depois da máscara:** um PUT que reenvia o documento mascarado (`***.***.*88-52`) não pode gravar a máscara no banco. Teste na Task 3: `update` com documento contendo `*` mantém o valor antigo.
2. **Busca por CPF depois da máscara:** quem digita um CPF inteiro, ou os 3 primeiros dígitos, na tela de Visitantes, Moradores ou no painel "Liberar visitante" continua achando a pessoa. Teste na Task 4: um termo com ≥3 dígitos vai para a busca no servidor.
3. **Síndico no console:** depois das travas, o síndico (`typeAccess: 'Sindico'`) continua conseguindo tudo o que o porteiro perdeu. Cada spec da Task 2 tem o caso "síndico passa".
4. **Visitante recorrente com o PIN mantido (regra de 078286f3/6bbc242d):** a reentrada na mesma visita conta no Movimento de hoje e não gera entrada duplicada. Testes na Task 8.
5. **Sessão revogada em várias abas:** depois do Sair numa aba, a outra aba com o mesmo token recebe 401 e cai no login com "Sua sessão foi encerrada". Testes nas Tasks 5 e 17.

---

## Fase A — Segurança e LGPD (API + ajustes mínimos no front)

### Task 1: A senha SIP e os segredos do dispositivo saem da listagem

**Files:**
- Modify: `click-cond-web/apps/api/src/app/facial/facial.controller.ts:67-71` (`semSegredosSeNaoSindico`)
- Test: `click-cond-web/apps/api/src/app/facial/facial.controller.segredos.spec.ts` (novo)

**Interfaces:** Produces `semSegredosDoDispositivo<T>(d: T, user: JwtPayload): T`, que substitui `semSegredosSeNaoSindico`. Para qualquer papel, remove `interfone_senha` e `token_entrega` e devolve `tem_interfone_senha: boolean`. Para quem não é síndico, também remove `webhook_token`, `api_password` e `api_user`. Mantém `semPalavraDoGuarita`.

- [ ] Step 1: Spec com quatro casos:
  - porteiro (`tipo_sub:'funcionario_portaria'`) → `expect(r.interfone_senha).toBeUndefined(); expect(r.token_entrega).toBeUndefined(); expect(r.tem_interfone_senha).toBe(true)`;
  - porteiro → `expect(r.api_password).toBeUndefined()`;
  - síndico (`typeAccess:'Sindico'`) → `expect(r.interfone_senha).toBeUndefined()` e `expect(r.api_password).toBe('x')`;
  - guarita continua com `tem_palavra`.
- [ ] Step 2: Rodar o spec e ver falhar.
- [ ] Step 3: Implementar e trocar todos os usos no controller (`grep -n semSegredosSeNaoSindico`).
- [ ] Step 4: Rodar o spec e os demais `facial/*.spec.ts`, que devem passar, e conferir com `grep -rn "interfone_senha" apps/portaria-web/src` que nenhuma tela lê o campo.
- [ ] Step 5: Commit `fix(facial): senha SIP e token de entrega nunca saem na listagem de dispositivos`.

### Task 2: Rotas de síndico deixam de aceitar o porteiro

**Files (Modify), uma linha de guarda cada:**
- `api/src/app/regras-acesso/regras-acesso.controller.ts:52-82`: POST, PUT e DELETE → `assertSindicoEstrito`.
- `api/src/app/caminhos-acesso/caminhos-acesso.controller.ts:54-84`: POST, PUT e DELETE → `assertSindicoEstrito`.
- `api/src/app/moradores/moradores.controller.ts:141-154` (`link-user`) → `assertSindicoEstrito`.
- `api/src/app/guarita/guarita.controller.ts:343-351`: listar e baixar backups → `assertSindicoEstrito`.
- `api/src/app/facial/facial.controller.ts`: `POST devices/:id/test` e `POST sync/all` → `assertSindicoEstrito`. `snapshot` e `enroll/start` ficam como estão (o cadastro da portaria usa a câmera facial).
- `api/src/app/veiculos/tags.controller.ts:48-56` + `tags.service.ts:112`: passar de inativa para ativa (PATCH `{ativo:true}` ou upsert de código inativo) exige síndico. Bloquear continua aberto ao operador.
- `api/src/app/encomendas/encomendas.controller.ts:125-130` (DELETE) → `assertSindicoEstrito`.
- `api/src/app/financeiro/financeiro.service.ts:932`: `isOperador` → `isSindicoEstrito`.
- `api/src/app/delivery/delivery.controller.ts`/`.service.ts`:
  - `escopo=historico` exige síndico;
  - `assertGestorEntregadores` (`delivery.service.ts:1395`) passa a decidir só pelo papel do token (`isSindicoEstrito(user)` ou typeAccess admin/superadmin/crm_admin), nunca pelo `turno`.
- `api/src/app/relatorios/relatorios.service.ts:312,345`: o documento do relatório de visitantes sai com `mascararDocumento` quando quem pede não é síndico. Receber o `payload` do controller (`relatorios.controller.ts:85-95`) na assinatura de `generate(...)` como `opts.mascararDocumento: boolean`.
- Front: esconder para quem não é síndico (via `papel.ts`):
  - o botão "Vincular síndico" (moradores);
  - a lixeira de encomenda;
  - o "reativar" de tag;
  - o formulário "Novo entregador" (delivery-entregadores, que ganha a mensagem "Cadastro de entregadores é feito pelo síndico.").
  - O front de delivery (`delivery.store.ts:245 podeGerenciarEntregadores`) usa o papel e não o turno.

**Tests:** um spec por controller tocado, no padrão dos `*.tenant.spec.ts` existentes:
- caso "porteiro → ForbiddenException";
- caso "síndico → chama o service".
- Para relatórios: `generate` com `mascararDocumento:true` produz o cabeçalho `Documento` com `***`.
- Para delivery: o token de porteiro com `turno:'Admin'` → Forbidden.

- [ ] Step 1: Escrever os specs (falham).
- [ ] Step 2: Aplicar as guardas.
- [ ] Step 3: Rodar os specs novos e todos os specs existentes dos módulos tocados (`apps/api/src/app/{regras-acesso,caminhos-acesso,moradores,guarita,facial,veiculos,encomendas,financeiro,delivery,relatorios}`). Ajustar apenas os specs antigos que fixavam o porteiro como permitido nessas rotas, citando a spec.
- [ ] Step 4: Ajustar o front (esconder ações) e rodar os specs dos componentes tocados.
- [ ] Step 5: tsc nos dois apps; commit `fix(permissoes): rotas de síndico deixam de aceitar o porteiro`.

### Task 3: Documento mascarado nas listas, com revelação auditada

**Files:**
- Modify: `api/src/app/moradores/moradores.service.ts:654` (`findAll`: `documento` mascarado) e `update` (ignorar `documento` com `*`).
- Modify: `api/src/app/visitantes/visitantes.service.ts:1092` (`listarPessoas`: `doc_identificacao` mascarado) e o update de pessoa (ignorar valor com `*`).
- Modify: `api/src/app/moradores/moradores.controller.ts` → novo `@Get(':id/documento')`.
- Modify: `api/src/app/visitantes/visitantes.controller.ts` → novo `@Get('pessoas/:idPessoa/documento')`.
- Front:
  - `moradores-page.component.ts:63` (`toggleDoc`) e `visitantes-page.component.ts:1477` (`toggleDoc`) passam a chamar a rota nova e guardam o valor revelado num `Map<number,string>` em signal;
  - `dashboard-page.component.html:998` usa o documento mascarado vindo da API.
- Test: `api/src/app/moradores/moradores.documento.spec.ts`, `api/src/app/visitantes/pessoas.documento.spec.ts`, e um spec de front para `toggleDoc` em cada página.

**Interfaces:**
- Produces: `GET /condominios/:id/moradores/:idMorador/documento` → `{ documento: string | null }` e `GET /condominios/:id/visitantes/pessoas/:idPessoa/documento` → `{ documento: string | null }`. Ambas com `assertOperador` + checagem de tenant da entidade + `auditoria.registrar({ acao: 'DOCUMENTO_REVELADO', modulo, entidade, id, ... })` no padrão do `AuditoriaService`.
- Front service: `revelarDocumento(id: number): Observable<{documento: string|null}>` em `moradores.service.ts` e em `visitantes.service.ts` do portaria-web.

- [ ] Step 1: Specs da API:
  - `findAll` devolve `documento: '***.***.*88-52'` para `'45346648852'`;
  - o GET `/documento` devolve o valor cheio e chama `auditoria.registrar` uma vez;
  - um morador de outro condomínio → 404/403;
  - `update` com `documento:'***.***.*88-52'` não altera o documento.
- [ ] Step 2: Implementar a API; rodar os specs e os `moradores/*.spec.ts` e `visitantes/listar-pessoas*.spec.ts` existentes. Ajustar só as asserções que esperavam o CPF cheio na lista.
- [ ] Step 3: Front:
  - o olho chama `revelarDocumento` e o segundo clique esconde;
  - o formulário de edição não reenvia documento com `*` (manda `undefined`);
  - o modal de exportação mostra "Para seu perfil a planilha sai com CPF mascarado" e desabilita o checkbox quando o usuário não é síndico.
- [ ] Step 4: Specs de front passando; tsc; commit `fix(lgpd): documento mascarado nas listas e revelação auditada`.

### Task 4: Busca por documento continua funcionando com a máscara

**Files:**
- `portaria-web/src/app/visitantes/visitantes-page.component.ts` (filtro da busca)
- `portaria-web/src/app/moradores/moradores-page.component.ts` (filtro)
- `portaria-web/src/app/dashboard/dashboard-page.component.ts:254` (`onPesquisarPessoa`)
- `api/src/app/visitantes/visitantes.service.ts:1092` (`listarPessoas(idCondominio, search)`)
- `api/src/app/moradores/moradores.service.ts` (`findAll` com `search`)

**Interfaces:** Consumes Task 3. Regra: termo com ≥3 dígitos (sem contar a pontuação) é procurado no servidor por `contains` nos dígitos do documento; o front mescla o resultado com o filtro local de nome.

- [ ] Step 1: Specs:
  - API `listarPessoas(1,'453')` acha a pessoa de doc `45346648852`, e `listarPessoas(1,'453.466')` também;
  - front: digitar `453` em Visitantes dispara `listarPessoas('453')` (debounce de 300 ms) e mostra a pessoa;
  - painel do Dashboard: `onPesquisarPessoa` com `'453'` mostra a pessoa.
- [ ] Step 2: Implementar normalizando os dígitos nos dois lados.
- [ ] Step 3: Testes verdes, tsc, commit `fix(busca): documento procurado no servidor depois da máscara`.

### Task 5: O "Sair" do console revoga a sessão

**Files:**
- Create: `api/src/app/auth/sessoes-revogadas.service.ts`. Usa o Redis do realtime (ver `realtime/redis-adapter.ts` para as envs e o cliente). Sem Redis, cai para um `Map` em memória.
- Modify: `api/src/app/auth/auth.service.ts:262-270` (`montarSessaoPortaria` inclui `sid: randomUUID()`).
- Modify: `api/src/app/auth/jwt.strategy.ts:~96` (token com `sid` revogado → `UnauthorizedException('Sessão encerrada.')`).
- Modify: o controller de auth do console → `@Post('logout-portaria')`.
- Front: `portaria-web/src/app/auth/auth.service.ts:194` (`logout()` chama a rota antes de limpar o storage, sem bloquear a saída se a rede falhar).
- Test: `api/src/app/auth/sessoes-revogadas.spec.ts`, `api/src/app/auth/logout-portaria.spec.ts` e o spec de `logout()` no front.

**Interfaces:** Produces `SessoesRevogadasService.revogar(sid: string, expiraEmSeg: number): Promise<void>` e `estaRevogada(sid: string): Promise<boolean>`. A chave no Redis é `sessao:revogada:<sid>`, com TTL = `exp - agora`. Token sem `sid` (emitido antes do deploy) continua válido até expirar.

- [ ] Step 1: Specs:
  - `revogar` + `estaRevogada` → true, e o TTL vem calculado de `exp`;
  - a strategy recusa um token com `sid` revogado e aceita um token sem `sid`;
  - `POST logout-portaria` revoga o `sid` do token atual.
- [ ] Step 2: Implementar; specs verdes; specs `auth/*.spec.ts` existentes verdes.
- [ ] Step 3: Front: `logout()` faz `POST` (timeout de 3 s, ignora erro) e limpa o storage. Spec verde. Commit `fix(auth): sair do console revoga a sessão no servidor`.

### Task 6: Login sem enumeração por tempo, senha mínima de 8 e parâmetros validados

**Files:**
- `api/src/app/auth/auth.service.ts:299-442` (`loginPortaria`): quando a conta não existe, roda `bcrypt.compare(senha, HASH_FICTICIO)`, com uma constante bcrypt de custo 12 gerada uma vez no módulo, antes de lançar o 401.
- `api/src/app/auth/auth.service.ts` (troca de senha do console, ~linha 743-800) e `portaria-web/src/app/configuracoes`: mínimo de **8** caracteres, recusando senhas óbvias (`admin123`, `12345678`, `senha123`, `password`, `prestare123` e a senha igual ao login). Mensagem: "A senha precisa ter pelo menos 8 caracteres e não pode ser uma senha comum."
- `api/src/app/apartamentos/apartamentos.service.ts:72-81`: escapar `%` e `_`, e limitar o termo a 100 caracteres (a busca por palavras vem na Task 7).
- `api/src/app/interfone/*` (rota `portaria/hoje`): `data` inválida → 400 "Data inválida. Use AAAA-MM-DD.".
- `api/src/app/encomendas/encomendas.controller.ts` (`retiradas_dias`): limitar a 0..365 (fora disso → 400).
- Test: specs nos respectivos módulos (o spec do login verifica que `bcrypt.compare` é chamado também para usuário inexistente).

- [ ] Steps: spec que falha → implementar → specs do módulo verdes → tsc → commit `fix(api): login sem enumeração por tempo, senha mínima 8 e parâmetros validados`.

## Fase B — Bugs funcionais

### Task 7: Busca por bloco + apartamento em todas as telas

**Files:**
- Create: `api/src/app/common/busca-unidade.util.ts` e `portaria-web/src/app/shared/busca-unidade.ts`, com a mesma função nos dois.
- Modify: `apartamentos.service.ts:72-81` (filtra em memória por `casaUnidade`, depois do `findMany` por condomínio; poucas centenas de linhas por condomínio).
- Front: os filtros de `moradores-page`, `veiculos-page`, `encomendas-page` e `visitantes-page`; a mensagem de vazio de `apartamentos-page` com termo ("Nenhum resultado para "{termo}"").
- Tests: `busca-unidade.util.spec.ts` (API) e `busca-unidade.spec.ts` (front).

**Interfaces:** Produces `palavrasDaBusca(termo: string): string[]` (normaliza acento e caixa, separa letras de dígitos: `"b104"` → `['b','104']`, remove a palavra "bloco"/"apto"/"apartamento") e `casaUnidade(termo: string, bloco: string|null, apto: string|null): boolean` (toda palavra precisa casar com o bloco sem o prefixo "Bloco " ou com o apto). Em Veículos, `normalizarPlaca(p: string): string` (só A-Z0-9 maiúsculo) para comparar placas.

- [ ] Step 1: Specs:
  - `casaUnidade('b 104','Bloco B','104')`, `('b104',…)` e `('Bloco B 104',…)` → true;
  - `('b 104','Bloco C','104')` → false;
  - `('a 106','Bloco A','106')` → true;
  - `normalizarPlaca('abc-123') === 'ABC123'`.
- [ ] Step 2: Implementar e aplicar nas telas; specs das telas tocadas verdes (incluir um caso "b 104" em cada).
- [ ] Step 3: tsc; commit `fix(busca): bloco + apartamento em todas as buscas de unidade`.

### Task 8: Facial sem entrada duplicada e Movimento de hoje contando cada passagem

**REQUIRED SUB-SKILL:** superpowers:systematic-debugging antes de mexer.

**Files:**
- Investigar e corrigir `api/src/app/facial/facial.service.ts:6920-7015`. Hipótese da spec: o `dentroAgora` lê `visitantes.data_entrada/data_saida` (`:6978-6982`), e a visita aberta está em `Visitas`. Confirmar com um teste que reproduz o cenário.
- Deduplicar as entradas da mesma visita (facial + PIN/interfone) em menos de 120 s: a segunda é ignorada no registro de entrada, mas o acesso continua liberado.
- `api/src/app/dashboard/dashboard.service.ts:918`: `movimentoHoje` e `tendencia7d.visitantes` passam a contar as passagens de entrada da mesma fonte que alimenta o "Histórico de entradas, saídas e recusas" do detalhe do visitante (achar essa fonte no service do detalhe). Assim a reentrada na mesma visita conta.
- A marca "Suspeita de anti-passback" não deve aparecer na saída quando a entrada anterior foi uma duplicata descartada.
- Tests: `facial/entrada-duplicada.spec.ts` e `dashboard/movimento-hoje.spec.ts`, com estes cenários:
  - visitante com visita aberta passa no facial `auto` → evento `saida`;
  - interfone marca a entrada e o facial reconhece 20 s depois → uma entrada só;
  - visita que saiu e reentra com o PIN mantido → o movimento conta 2 entradas.

- [ ] Steps: reproduzir em spec → corrigir a causa raiz → specs `facial/*` e `dashboard/*` verdes → tsc → commit `fix(acesso): facial alterna pela visita aberta, sem entrada duplicada, e o movimento conta reentradas`.

### Task 9: Formulário de morador

**Files:** `portaria-web/src/app/moradores/moradores-page.component.ts` e `.html`.
- Data de nascimento: recusar data inexistente (31/02) e futura, com "Data de nascimento inválida." no campo, sem acionar a regra de menor.
- O erro de validação aparece dentro do drawer (bloco de erro do formulário), não na página.
- E-mail inválido (sem domínio) e telefone com menos de 10 dígitos ganham mensagem no campo e bloqueiam o salvar.
- Detalhe (`.html:1412`): cada option com `[selected]="a.id === selectedMorador()!.id_apartamento"`.
- Test: `moradores-page.formulario.spec.ts` com os 4 casos + o select pré-selecionado.
- [ ] Steps: spec que falha → implementar → verde → tsc → commit `fix(moradores): validação de data, e-mail e telefone no drawer e unidade atual no detalhe`.

### Task 10: Telas que falham e se recuperam

**Files:**
- `assembleias-page.component.ts:24`: a mensagem de erro amigável vem de `network-status`/`getFriendlyErrorMessage`, como nas outras telas. O estado vazio não aparece junto do erro. Recarrega quando a conexão volta (observar o `NetworkStatusService`) e ganha o botão "Atualizar".
- O mesmo para `documentos-page`, `comunicados-page` e `moradores-page` (o `Uncaught [object Object]` vem de um `throw` ou `subscribe` sem `error`; localizar e tratar).
- Com a API fora, os contadores de Moradores mostram "—" e não "00".
- Estados vazios por papel: Documentos ("Nenhum documento publicado nesta categoria." sem citar botão para quem não é síndico) e Assembleias (idem). O subtítulo de Documentos lista só as abas existentes.
- Test: spec por página, cobrindo erro → mensagem pt-BR, sem estado vazio, e reconexão → nova carga.
- [ ] Steps: spec → implementar → verde → tsc → commit `fix(console): erro amigável, reconexão e estados vazios por perfil`.

### Task 11: Layout — menu lateral, tabelas e celular

**Files:**
- `shell/sidebar.component.html:3`: logo e seletor de condomínio fora do `overflow-y-auto`.
- Tabelas de `visitantes-page`, `encomendas-page` e `prestadores-page`: a coluna de ações fica `position: sticky; right: 0`, com fundo do tema, e o layout em cards passa a valer abaixo de **1280 px** (hoje 900).
- `veiculos-page`: layout em cards no celular, como as outras telas.
- Login (`auth/login-page.component.ts`): abaixo de 1024 px, o formulário vem antes do texto institucional; o placeholder da senha vira "Sua senha".
- Test: specs de template checando as classes e breakpoints usados (padrão dos specs de sidebar existentes).
- [ ] Steps: spec → implementar → verde → tsc → commit `fix(layout): ações visíveis em telas menores, logo fixo e veículos no celular`.

### Task 12: Chamadas duplicadas

**Files:**
- `visitantes-page.component.ts:653-727`: `carregar()` passa por um `Subject<void>` com `debounceTime(300)` + `switchMap` e mantém o callback `depois`.
- Dashboard: achar por que o `dashboard` e o `interfone/portaria/hoje` saem 2–5 vezes na carga (provavelmente o init mais o timer mais o socket), com a mesma solução.
- Test: spec com fake timers: três gatilhos em 100 ms → uma chamada a `listarPessoas`.
- [ ] Steps: spec → implementar → verde → commit `perf(console): recargas coalescidas em Visitantes e Dashboard`.

## Fase C — Melhorias de UX

### Task 13: Dashboard e painel de eventos
- `dashboard.service.ts` (API, `ultimosEventos`): eventos offline/online do mesmo dispositivo com menos de 60 s entre si viram um evento "oscilou (Ns)", e tentativas negadas seguidas da mesma pessoa em até 5 min viram "N tentativas negadas".
- Front: filtro "Dispositivos" no painel; busca do painel expandido sem diferenciar acento; botão "Carregar mais" no painel expandido (pede mais à API, ou mostra o resto já carregado); a aba "Todos" com o mesmo limite das outras.
- O selo "urgente" do card de ocorrências vira "N atrasadas" quando o motivo é o prazo, e "crítica" quando é prioridade 1. A API passa a mandar `ocorrenciasAtrasadas` e `ocorrenciasCriticas`.
- Painel "Liberar visitante": documento mascarado (já da Task 3).
- Tests nos specs do dashboard (API e front).
- Commit `feat(dashboard): eventos agrupados, filtro de dispositivos e selo com motivo`.

### Task 14: Ocorrências
- O formulário novo abre com "Selecione a categoria" (inválido até escolher).
- "Conversar" escondido quando o autor é o sistema ou a ocorrência está concluída.
- O ícone do botão "Categorias / SLA" vira informação (não lápis).
- Rótulos de status iguais na aba e no selo ("Em andamento").
- Os cartões de contador filtram a lista como as abas.
- A resposta mostra o autor ("por João Junior porteiro · 30/11 09:28"). A API grava e devolve `resposta_autor_nome` se já existir campo equivalente; se não houver coluna, usar a auditoria da ocorrência para obter o último editor.
- "Editar resposta pública" vira "Editar resposta" quando a ocorrência é privada.
- Category Dispositivos ganha SLA de 4 h, onde as categorias padrão são definidas (seed ou const).
- Tests nos specs da página.
- Commit `feat(ocorrencias): categoria obrigatória, conversa só com morador e autor da resposta`.

### Task 15: Visitantes, Prestadores, Funcionários e Encomendas
- **Validação no cadastro de visita:** os erros na ordem dos campos (nome, apto, CPF), com o campo destacado.
- **Seletor de apartamento:** com busca (reaproveitar o componente de busca de apto de Áreas sociais).
- **Possível duplicado:** aviso "Já existe Rafael Costa - Teste cadastrado. Usar o cadastro existente?" quando o nome normalizado já existe.
- **Foto na linha:** igual ao avatar redondo.
- **Status do recorrente que veio hoje:** mostra "Saiu hoje às HH:MM".
- **Prestador "Janela encerrada":** mostra o motivo ("visita venceu em dd/mm").
- **Chips de dias:** um só padrão (selecionado = preenchido, sem "•" no não selecionado) em Prestador e Funcionário.
- **Editar funcionário:** sem "Foto do prestador" e sem categorias de serviço (rótulos próprios de funcionário).
- **Selo do PIN expirado:** "PIN expirado" quando o término da visita já passou (`core/status-visitante.util.ts`).
- **Encomendas, retirada:**
  - "Quem está retirando" sugere os moradores da unidade (datalist);
  - o placeholder do rastreio vira "Código de rastreio (opcional)".
- **Teclado:** Esc fecha qualquer drawer ou modal do console. Um utilitário compartilhado (`shared/fechar-com-esc.ts`) aplicado em visitantes, moradores, encomendas, prestadores, veículos, ocorrências, PIN e Categorias/SLA.
- Tests nos specs das páginas.
- Commit `feat(console): validação, duplicados, status e Esc nos cadastros`.

### Task 16: Interfone, Áreas sociais, Veículos e Apartamentos
- **Interfone:**
  - a lista mostra o resumo da IA com a unidade formatada: trocar "unidade A cento e seis" pelo rótulo `Bloco A · Apto 106` no servidor (`interfone-acoes.service.ts:1091`), ou montar o texto exibido a partir dos campos estruturados quando existirem;
  - unidade sem morador com app mostra "sem morador com app" e o LIGAR desabilitado com tooltip;
  - o selo desalinhado da linha "Portaria" (sem ícone) fica alinhado.
- **Áreas sociais:** convidados acima da capacidade dão erro no campo e desabilitam "Confirmar reserva".
- **Veículos:** a placa vira maiúscula ao digitar, com `maxlength=8`.
- **Apartamentos:** aviso "As frações ideais somam 85% (deveriam somar 100%)" quando a soma ≠ 1 ± 0,001.
- **Moradores:** o botão "Vincular síndico" vira "Síndico como morador" (o botão em si fica só para o síndico, Task 2); a busca de Moradores aceita telefone (só dígitos).
- **Contadores:** todos sem zero à esquerda (padrão de Visitantes).
- Tests nos specs.
- Commit `feat(console): interfone legível, capacidade, placa, frações e contadores`.

### Task 17: Login, sessão, navegação e marca
- **Login:**
  - formulário vazio → "Informe o usuário e a senha." (console e `/central/login`);
  - "Sair" pede confirmação ("Encerrar o turno neste computador?") pelo `confirm-host` existente.
- **Marca:**
  - o texto do QR vira "aplicativo **Prestare**" (`login-page.component.ts:311`);
  - o nome reserva do condomínio vira "Condomínio" (`auth.service.ts:91`).
- **Navegação:**
  - `document.title` por rota ("Visitantes · Prestare"), com título de "Prestare Central" na central, pelo `TitleStrategy` do Angular;
  - rota inexistente → página "Página não encontrada" com link para o Dashboard (rota `**`);
  - redirecionamento por falta de permissão → toast "Seu perfil não tem acesso a esta tela.";
  - 401 com sessão encerrada/expirada → login com o aviso "Sua sessão foi encerrada. Entre novamente." (interceptor existente).
- **Duas abas:** com outra aba do console aberta na mesma sessão, aviso "O console está aberto em outra aba". Detectar por `BroadcastChannel('prestare-console')`.
- **Versão nova:** a cada 5 min, buscar `/index.html` com `cache:'no-store'` e comparar o `main-*.js`. Se mudou, mostrar a faixa "Nova versão disponível — Recarregar". Complementa `core/recarga-apos-publicacao.ts`.
- **Token na URL:** `/entrega/:token` e `/convite/:token` tiram o token da URL depois de ler (como o `/passe`, com `history.replaceState`).
- **Configurações:** mínimo de 8 caracteres no front (casa com a Task 6).
- Tests nos specs de auth, app e páginas.
- Commit `feat(console): títulos, 404, avisos de sessão e versão, marca Prestare`.

### Task 18: Revisão final do branch
- [ ] Rodar as suítes completas: `npx nx test api` e `npx nx test portaria-web`. Linha de base em 96c6e205 (30/11): API com 668 suítes e 7729 testes, todos verdes; console com 159 suítes e 2090 testes, todos verdes. Esperado: zero falhas.
- [ ] Rodar o tsc nos dois apps.
- [ ] Atualizar a spec (`docs/operacao/varredura-…md`) com uma seção "Status das correções", que diz o que foi feito em cada item e o que ficou fora.
- [ ] Revisão do branch inteiro por um reviewer novo (requesting-code-review).

---

### Task 19: Modal da câmera abre atrás do drawer (relatado pelo usuário em 30/11)

**Causa:** o modal da webcam (`visitantes-page.component.html` ~2568, `@if (activeCamera())`) fica dentro de `<div class="ps-scrim on">`, com `z-index: 50` (`styles.css:635`). O drawer `.ps-drawer` usa `z-index: 51` (`styles.css:656`), então a câmera aparece por baixo de "Registrar nova visita". Os outros modais dessa tela já usam `ps-scrim on !z-[60]`.

**Files:**
- `portaria-web/src/app/visitantes/visitantes-page.component.html`: modal da webcam.
- Os modais de câmera e captura abertos de dentro de drawer em `moradores-page`, `prestadores-page` e `encomendas-page`: conferir cada um com `grep -n "getUserMedia\|webcam\|activeCamera"` e corrigir os que estiverem no mesmo z-index.
- A correção usa `!z-[60]` no scrim do modal da câmera (padrão local). Avaliar também uma camada `.ps-scrim.ps-camada-modal { z-index: 60 }` em `styles.css` só se ela eliminar a repetição.
- Test: spec de template em cada página corrigida verificando que o scrim do modal da câmera tem a classe de camada acima do drawer (ex.: `expect(scrim.className).toContain('z-[60]')`).

- [ ] Steps: spec que falha → corrigir → specs verdes → tsc → commit `fix(console): câmera abre por cima do drawer de cadastro`.

### Task 20: Histórico do visitante com id de pessoa consistente (achado da Task 8)

**Contexto:** a Task 8 descobriu que `Acessos_Facial.id_pessoa` mistura o id da **Visita** (o que o facial grava no caminho migrado, `facial.service.ts` ~7984-7988 com `v.id`) e o id da **Pessoa** (o que outros caminhos gravam, como o interfone/PIN). Consequências vistas em produção:
- o "Histórico de entradas, saídas e recusas" do detalhe do visitante mostra passagens do facial como "PIN / Manual";
- o histórico pode trazer eventos de **outra pessoa** cujo id de Visita coincide com o id da Pessoa consultada (privacidade);
- a deduplicação do histórico (`isDup`) não junta `acionado_auto` com a `data_entrada` da visita, o que gera o par duplicado das 10:52.

O relatório da Task 8 (`task-8-report.md`) tem os detalhes e os pontos de código.

**Files:**
- O service que monta o histórico do detalhe do visitante (achar a partir da rota `GET /condominios/:id/visitantes/:id/detalhes` ou do histórico da Pessoa).
- `facial.service.ts` (ponto em que grava `id_pessoa` no caminho migrado).
- Os specs correspondentes.

**Requisitos:**
- **Ao ler**, o histórico de uma Pessoa busca as passagens pelos dois espaços de id sem misturar pessoas: id da Pessoa **ou** ids das Visitas *dessa* Pessoa (`visitas.id where id_pessoa = X`). Nunca por um id solto que possa ser de outra entidade.
- **O método exibido** vem do evento: facial (`face_id`/`device` de terminal) → "Terminal Facial", interfone/PIN → o rótulo atual.
- **`isDup`:** une `acionado_auto` do interfone com a `data_entrada` da mesma visita (até 120 s) e mostra uma linha só.
- **Gravação:** sem migração de dados (constraint global). O que já está gravado é tratado na leitura.
- **Teste:** visitante A com Pessoa id=64 e visitante B com Visita id=64 → o histórico de A não mostra eventos de B. Facial + interfone no mesmo segundo → uma linha só, com o método certo.

- [ ] Steps: spec que falha → corrigir → specs de visitantes/facial verdes → tsc → commit `fix(historico): passagens do visitante pelo id certo, sem eventos de terceiros e sem par duplicado`.

## Fora deste plano (decisão ou ação manual, listar para o usuário)

- **Trocar a senha SIP do facial do Boa Vista** depois do deploy da Task 1 (regerar pela tela de interfone do síndico ou por SQL no RDS).
- **Contas com senha MD5:** contagem no RDS (`password NOT LIKE '$2%'`) e redefinição forçada.
- **Deploy sem queda:** EB com 2 instâncias e rolling/immutable (infra).
- **CSP em modo bloqueante:** exige um inventário de domínios. Fica em report-only até lá.
- **Correções de dados de teste:**
  - encomenda #13;
  - unidade fantasma "Condominio 01" e sua fração;
  - fotos das áreas sociais e o acento de "Salão";
  - placa ABC123;
  - comunicado vencido;
  - e-mail `@clickprestare` do síndico;
  - duplicata "Rafael Costa - Teste".
- **Decisões de produto:**
  - o porteiro continuar podendo excluir, importar e exportar morador;
  - o Delivery permitir atendimento sem aviso do morador;
  - validade em comunicados;
  - numeração de ocorrência por condomínio (mudança de schema);
  - o porteiro editar a resposta "da administração".
- **Oscilação do facial (3–4 s):** é do aparelho ou da rede (agente local), não do console. A Task 13 só agrupa no painel.
