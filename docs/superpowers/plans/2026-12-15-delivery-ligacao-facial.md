# Entrega no Interfone + ligação ao facial no Delivery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** no Interfone, o porteiro escolhe Delivery ou Encomenda para uma entrega; no Delivery, liga para o facial dentro do formulário "Entregador chegou" (abordagem B).

**Architecture:** API NestJS (`apps/api/src/app/{interfone,delivery}`), console Angular zoneless (`apps/portaria-web/src/app/{interfone,delivery}`). Reaproveita a hospedagem da ligação do painel Liberar (`InterfoneStore`: `chamadaNoPainelLiberar`, `idChamadaNoPainelLiberar`, `chamadaHospedada`, `cadastroHospedado`, `espelharVideo`, `devolverAoPainelGlobal`). Sem schema novo.

**Spec:** `docs/superpowers/specs/2026-12-15-delivery-ligacao-facial-design.md`

Worktree `C:/w/dlv-ux`, branch `feat/delivery-ligacao-facial` (base efa093bb). Comandos a partir de `C:/w/dlv-ux/click-cond-web`: front `npx jest -c apps/portaria-web/jest.config.cts <caminho>`, API `npx jest -c apps/api/jest.config.cts <caminho>`.

## Global Constraints
- Textos exatos: "Delivery (comida)", "Encomenda (pacote)", "Escolha Delivery ou Encomenda.", "Ligar para o facial", "Abrir portão", "Mudo", "Tirar mudo", "Encerrar", "Atendido pelo interfone".
- Cores só com tokens do tema; sem zone.js (estado em signals).
- O comportamento do painel Liberar e do painel global do interfone não muda (os specs existentes de interfone/dashboard continuam verdes).
- Sem `destino_entrega`, a API decide como hoje (app, central, portaria virtual).
- Commits pt-BR terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. Ligação hospedada no Delivery + outra chamada tocando/atendida pelo painel global → o Delivery só mostra a SUA ligação (Task 3).
2. Fechar o formulário (Cancelar) com a ligação viva → a ligação vai para o painel global, sem encerrar (Task 3/4).
3. `id_chamada_interfone` de outro condomínio, de chamada velha ou já ligada a outra entrega → 400 e nada gravado (Task 1).
4. Nome da IA chegando depois de o porteiro escolher o entregador → não troca nada (Task 4).
5. Portão: "Abrir portão" no Delivery usa o mesmo caminho do painel (`interfone.abrir()`), sem abrir sozinho (Task 4).

---

### Task 1: API — destino da entrega e vínculo com a chamada
**Files:** a rota do cadastro da chamada no interfone (procure o DTO/serviço que recebe `tipo: 'entrega'` e chega a `registrarEntregaLiberada` em `interfone-acoes.service.ts` ~587); `apps/api/src/app/delivery/delivery.service.ts` (`registrarNaPortaria`) e o DTO de `POST /delivery/portaria`; specs novos.
**Produces:**
- o corpo do cadastro da chamada aceita `destino_entrega?: 'delivery' | 'encomenda'` (outro valor → 400);
- `EntregaDoInterfone` ganha `destino?: 'delivery' | 'encomenda'`, e `registrarEntregaLiberada` usa `destino` quando vier, senão `categoriaDaEntrega`;
- `POST /delivery/portaria` aceita `id_chamada_interfone?: number`.
  - Validação: a chamada existe, é do mesmo condomínio do atendimento, é de facial (confira os tipos: `portaria_facial`/`facial_*`), tem `created_at` ≥ agora − 2 h, e nenhum `deliveryAtendimentos` tem esse id.
  - Se falhar → 400 "Chamada do interfone inválida para esta entrega." e nada gravado.
  - Se passar → grava `id_chamada_interfone` no atendimento.
- [ ] Testes que falham:
  - `destino 'encomenda'` com empresa "iFood" → Encomendas;
  - `destino 'delivery'` com "Mercado Livre" → Delivery;
  - sem destino, o automático continua;
  - registro com chamada válida grava o id;
  - outro condomínio, chamada de 3 h ou id já usado → 400 sem create.
- [ ] Implementar, rodar as pastas `interfone` e `delivery` da API → PASS. Commit `feat(api): porteiro escolhe Delivery ou Encomenda na chamada; entrega da portaria ligada à chamada do facial`.

### Task 2: Interfone — escolha Delivery/Encomenda no cadastro da chamada
**Files:** `apps/portaria-web/src/app/interfone/cadastro-chamada.component.ts` (template inline), `interfone.store.ts` (tipo do payload de `cadastrar`), `interfone.api.ts`, specs.
**Consumes:** Task 1 (`destino_entrega`).
- [ ] Testes:
  - com tipo Entrega aparecem os botões "Delivery (comida)" e "Encomenda (pacote)" (`aria-pressed`), nenhum marcado;
  - "Cadastrar e abrir portão" sem escolha → "Escolha Delivery ou Encomenda." e `store.cadastrar` não é chamado;
  - escolhendo Encomenda → payload com `destino_entrega: 'encomenda'`;
  - trocar para Visita esconde a escolha e não manda `destino_entrega`;
  - outra chamada zera a escolha;
  - o texto de ajuda novo do spec.
- [ ] Implementar, rodar a pasta `interfone` → PASS. Commit `feat(interfone): entrega escolhe Delivery ou Encomenda`.

### Task 3: InterfoneStore — hospedagem genérica (Liberar ou Delivery)
**Files:** `apps/portaria-web/src/app/interfone/interfone.store.ts`, painel global (`painel-chamada.component.ts`) só se precisar ler o dono, specs.
**Produces:**
- `donoDaHospedagem: Signal<'liberar' | 'delivery' | null>`. `chamadaNoPainelLiberar` continua existindo com o significado de hoje (`donoDaHospedagem() === 'liberar'`) para não quebrar o Dashboard; a hospedagem em si (o que o painel global esconde) vale para os dois donos. Os computed `chamadaHospedada` e `cadastroHospedado` passam a valer para qualquer dono.
- `ligarFacialNoDelivery(idFacial: number, nome: string): Promise<void>`: hospeda desde a discagem com dono 'delivery'. Quando conecta, abre o cadastro da chamada só para receber a escuta da IA, sem pré-cadastro e com tipo 'entrega'. Esse cadastro hospedado nunca é renderizado pelo painel global.
- `nomeOuvidoHospedado = computed<string | null>` (o `sugestao.nome` do `cadastroHospedado`).
- `idChamadaHospedadaParaVinculo = computed<number | null>`: o id da ligação hospedada com dono 'delivery', viva ou terminada mas ainda com cadastro aberto.
- `devolverAoPainelGlobal(null)` funciona para o dono 'delivery'. A ligação viva volta ao painel global, e o cadastro escondido do Delivery é zerado (não aparece no painel global).
- `concluirHospedagemDelivery(): void`: depois de registrar, zera o cadastro escondido da ligação do Delivery, sem encerrar a ligação.
- [ ] Testes:
  - `ligarFacialNoDelivery` → `donoDaHospedagem()` 'delivery' e `chamadaNoPainelLiberar()` false;
  - ao conectar, `cadastroHospedado()` existe e `nomeOuvidoHospedado()` reflete a sugestão;
  - outra chamada atendida pelo painel global não vira a hospedada;
  - devolver com a ligação viva → dono null e a chamada continua;
  - todos os specs existentes de interfone e dashboard verdes.
- [ ] Implementar, rodar as pastas `interfone`, `dashboard` e `shell` → PASS. Commit `feat(interfone): ligação ao facial hospedada também pelo Delivery`.

### Task 4: Delivery — modo ligação no "Entregador chegou"
**Files:** `apps/portaria-web/src/app/delivery/fila/delivery-registro.component.ts/.html`, `delivery.store.ts`, `delivery.service.ts` (`registrarNaPortaria` com `id_chamada_interfone`), `delivery.model.ts`, `fila/delivery-detalhe.component.html`, specs.
**Consumes:** Task 1 (`id_chamada_interfone`), Task 3 (`ligarFacialNoDelivery`, `donoDaHospedagem`, `chamadaHospedada`, `nomeOuvidoHospedado`, `idChamadaHospedadaParaVinculo`, `devolverAoPainelGlobal`, `concluirHospedagemDelivery`, `espelharVideo`, `abrir`, `alternarMudo`, `encerrar`, `podeAbrir`, `abrindo`, `mudo`, `estado`, `ativo`).
- [ ] Testes:
  - com `interfone.ativo()` e faciais [{id:1,nome:'facial principal',registrado:true}], o formulário mostra "Ligar para o facial · facial principal"; sem módulo, não mostra;
  - clicar → `ligarFacialNoDelivery(1,'facial principal')`;
  - com `donoDaHospedagem()==='delivery'` e chamada hospedada, aparecem o vídeo e os botões "Abrir portão", "Mudo" e "Encerrar" (cada um chama o método do store);
  - `nomeOuvidoHospedado` "Carlos" sem entregador escolhido → `buscaEntregadorRegistro` = "Carlos"; com entregador escolhido → não muda;
  - registrar com `idChamadaHospedadaParaVinculo()` = 77 → `registrarNaPortaria` com `id_chamada_interfone: 77` e depois `concluirHospedagemDelivery()`;
  - Cancelar com a ligação viva → `devolverAoPainelGlobal(null)`;
  - detalhe de atendimento com origem da portaria e `entrada_interfone` → "Atendido pelo interfone: <portão>"; origem 'interfone' mantém o texto atual.
- [ ] Implementar. Faciais via `InterfoneApi.faciaisParaLigar()`, como `dashboard-page.component.ts:404`. Vídeo como `dashboard-page.component.html:982-1000` (`viewChild` + `espelharVideo`). Rodar as pastas `delivery`, `interfone` e `dashboard` e o `tsc` do portaria-web → PASS. Commit `feat(delivery): ligar para o facial no Entregador chegou`.

### Task 5: Verificação
Suíte inteira do front; pastas interfone/delivery/dashboard/encomendas da API; builds de produção do portaria-web e da API.
