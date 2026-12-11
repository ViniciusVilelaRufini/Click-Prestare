# Portaria autônoma 24h — retaguarda do condomínio: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A IA da portaria passa a chamada (vídeo + abrir portão) para os responsáveis de plantão do condomínio, e alarmes (pânico/porta do Guarita, central de voz fora) chegam a eles por push + e-mail.

**Architecture:** Módulo novo `plantao` na API (responsáveis + alerta de plantão + vigia da voz), sem dependências além das globais. A ferramenta `chamar_responsavel` da voz chama a rota interna `ia/responsavel`, que reaproveita o mecanismo do `chamar_morador` (toque no app + atender + abrir), com permissão estreita para o responsável. Console ganha a seção "Responsáveis de plantão".

**Tech Stack:** NestJS + Prisma (MySQL), jest (SWC, TZ=UTC); voz Node (node:test); console Angular standalone (jest).

**Spec:** `docs/superpowers/specs/2026-12-10-portaria-autonoma-24h-design.md` — **a seção 9 substitui 6.2/6.3**.

## Global Constraints

- Raiz: `C:/w/autonomia/click-cond-web`. Branch `feat/autonomia-24h`. **Nunca** `git push`, nunca deploy, nunca SQL no banco real.
- A IA **nunca** abre o portão; nenhum texto novo diz que vai abrir. Palavras proibidas no prompt (teste existente): `transfer`, `operador`, `central de atendimento`.
- R-enum: a IA nunca diz nome, papel ou contato de quem foi chamado; só "o responsável do condomínio".
- Responsável só **atende (vídeo/voz) e abre**; nunca cadastra, tira foto ou vê escuta/transcrição.
- Emergência toca **todos** os responsáveis de `emergencia` e ignora `Users.interfone_receber`; os demais motivos respeitam a preferência.
- Sem configuração no condomínio (zero linhas em `Portaria_Responsaveis`): padrão = síndicos do condomínio (`Sindicos_Condominios`) com `emergencia, condominio, alarmes` e **sem** `sem_resposta`, o dia todo.
- Horário em Brasília via `agoraEmBrasilia` (interfone/destino-portaria.ts, UTC−3 fixo).
- Testes API: `npx jest -c apps/api/jest.config.cts <caminho>`; typecheck: `npx tsc -p apps/api/tsconfig.app.json --noEmit` e `npx tsc -p apps/api/tsconfig.spec.json --noEmit`. Voz: `cd voz && npm test`. Console: `npx jest -c apps/portaria-web/jest.config.ts <caminho>` (conferir o nome do config na pasta).
- Textos em pt-BR, no tom dos vizinhos. Comentários curtos explicando o porquê (padrão do repo: data + motivo).
- Não editar arquivos fora do escopo da tarefa; se outra tarefa estiver mexendo em paralelo, só corrija erros dos SEUS arquivos.

## Review Focus

1. Responsável **fora da lista** (ou de outro condomínio) tenta `atender`/`abrir`/`GET chamada` → 403/409 como hoje.
2. Responsável que atendeu tenta `cadastrar-e-abrir`, `foto`, escuta → negado (403 ou escuta `fora_do_escopo`).
3. Horário que atravessa a meia-noite (22:00–06:00) às 02:00 de sábado com `dias` = só sexta → dentro (a janela começou na sexta).
4. Alarme repetido (porta aberta piscando) em 10 min → **um** aviso; clonagem/bateria não avisam.
5. Chamada sem unidade (facial_portaria) chamando responsável → app vê `facial_unidade` com unidade "Portaria — plantão"; push de fim chega ao responsável quando alguém atende/encerra; `push.perdida` **não** vai ao responsável.

---

### Task 1: Base — schema, SQL, banco falso e ResponsaveisService.daHora

**Files:**
- Modify: `prisma/schema.prisma` (model novo `Portaria_Responsaveis` perto de `Portaria_Agenda` ~l.2498; relação `portariaResponsaveis Portaria_Responsaveis[]` em Condominios ~l.352 e `portariaResponsaveis Portaria_Responsaveis[]` em Users; colunas `ia_responsavel_motivo String? @db.VarChar(20)` e `ia_responsaveis_tocados String? @db.Text` em Interfone_Chamadas junto de `ia_chamando_em` ~l.2463)
- Create: `prisma/sql/2026-12-11-portaria-responsaveis.sql`, `-verificacao.sql`, `-rollback.sql` (convenção de 2026-12-02-interfone-copia-facial.sql; ALTER idempotente via information_schema como 2026-11-28-portaria-autonoma.sql:37-43; cabeçalho "APLICAR ANTES DO DEPLOY", MySQL 8.4)
- Modify: `apps/api/src/app/interfone/banco-falso.spec.ts` (MODELOS += `portaria_Responsaveis`, `sindicos_Condominios`, `funcionarios`; PADROES.interfone_Chamadas += `ia_responsavel_motivo: null, ia_responsaveis_tocados: null`)
- Modify: `apps/api/src/app/interfone/destino-portaria.ts` (exportar `paraMinutos`)
- Create: `apps/api/src/app/plantao/horario-plantao.ts`, `apps/api/src/app/plantao/responsaveis.service.ts`, `apps/api/src/app/plantao/plantao.module.ts`
- Modify: `apps/api/src/app/interfone/interfone.module.ts` (imports += PlantaoModule); `apps/api/src/app/app.module.ts` não precisa (Interfone importa)
- Test: `apps/api/src/app/plantao/horario-plantao.spec.ts`, `apps/api/src/app/plantao/responsaveis.service.spec.ts`

Tabela `Portaria_Responsaveis`: `id INT PK AI, id_condominio INT NOT NULL (FK Condominios CASCADE, fk_presp_cond), id_user INT NOT NULL (FK Users CASCADE, fk_presp_user), papel VARCHAR(20) NOT NULL, ordem INT NOT NULL DEFAULT 0, emergencia TINYINT NOT NULL DEFAULT 1, condominio TINYINT NOT NULL DEFAULT 1, sem_resposta TINYINT NOT NULL DEFAULT 0, alarmes TINYINT NOT NULL DEFAULT 1, dias VARCHAR(7) NOT NULL DEFAULT '0123456', hora_inicio CHAR(5) NULL, hora_fim CHAR(5) NULL, ativo TINYINT NOT NULL DEFAULT 1, created_at DATETIME(0) DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME(0) DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, INDEX idx_presp_cond (id_condominio, ordem)`.

**Interfaces:**
- Produces (`plantao/horario-plantao.ts`, puro):
  - `type MotivoResponsavel = 'emergencia' | 'condominio' | 'sem_resposta' | 'alarmes'`
  - `const PAPEIS_RESPONSAVEL = ['sindico','subsindico','zelador','administradora','seguranca','outro'] as const`
  - `interface JanelaPlantao { dias: string; hora_inicio: string | null; hora_fim: string | null }`
  - `dentroDoPlantao(j: JanelaPlantao, agora: Date): boolean`
  - `interface ResponsavelEntrada { id_user: number; papel: string; ordem: number; emergencia: boolean; condominio: boolean; sem_resposta: boolean; alarmes: boolean; dias: string; hora_inicio: string | null; hora_fim: string | null; ativo: boolean }`
  - `validarResponsaveis(lista: unknown): { ok: true; itens: ResponsavelEntrada[] } | { ok: false; mensagem: string }` (máx 10; id_user inteiro > 0 sem repetir; papel em PAPEIS_RESPONSAVEL; ordem inteiro 0–99; flags boolean; `dias` /^[0-6]{1,7}$/ sem dígito repetido; horas: ambas null ou ambas "HH:MM" válidas (fim pode ser "24:00") e diferentes)
- Produces (`plantao/responsaveis.service.ts`, `@Injectable()`, construtor `(prisma: PrismaService)`):
  - `interface ResponsavelDaHora { idUser: number; nome: string; papel: string }`
  - `daHora(idCondominio: number, motivo: MotivoResponsavel, agora: Date): Promise<ResponsavelDaHora[]>` — sem linhas no condomínio → síndicos (`sindicos_Condominios.findMany({where:{id_condominio}})` + `users.findMany({where:{id:{in}}})`, papel 'sindico', só para emergencia/condominio/alarmes; `sem_resposta` → `[]`); com linhas → ativas, com a flag do motivo, `dentroDoPlantao`, ordenadas por `ordem` e `id`; nome = `Users.name` (fallback 'Responsável').
  - `configurado(idCondominio: number): Promise<boolean>`
- `PlantaoModule`: `providers: [ResponsaveisService]`, `exports: [ResponsaveisService]` (as tarefas 2 e 5 acrescentam providers/exports).

`dentroDoPlantao`: horas null → dia de hoje em `dias`. Com horas: `ini = paraMinutos(inicio)`, `fim = paraMinutos(fim)`; se `ini < fim` → dia de hoje em `dias` e `ini <= min < fim`; se `ini > fim` (atravessa) → (hoje em `dias` e `min >= ini`) ou (ontem em `dias` e `min < fim`).

- [ ] **Step 1: Testes de `horario-plantao.spec.ts`** — `dentroDoPlantao({dias:'5',hora_inicio:'22:00',hora_fim:'06:00'}, new Date('2026-12-12T05:00:00Z'))` (sábado 02:00 em Brasília) → `true`; mesma janela às sábado 07:00 Brasília → `false`; `{dias:'12345',hora_inicio:null,hora_fim:null}` num domingo → `false`; `{dias:'0123456',hora_inicio:'08:00',hora_fim:'18:00'}` às 18:00 → `false` e 17:59 → `true`. `validarResponsaveis` rejeita: 11 itens; id_user repetido; papel 'porteiro'; dias '778'; só hora_inicio; inicio == fim; aceita lista vazia.
- [ ] **Step 2: Testes de `responsaveis.service.spec.ts`** (banco falso de `interfone/banco-falso.spec.ts`): sem linhas → síndicos 50 e 51 do cond 1 (não o 52 de outro cond) para 'emergencia', `[]` para 'sem_resposta'; com linhas → só ativas + flag + horário, ordenadas por `ordem`; um condomínio com linhas todas inativas → `[]` (não volta ao padrão).
- [ ] **Step 3: Rodar e ver falhar.** `npx jest -c apps/api/jest.config.cts apps/api/src/app/plantao` → FAIL (módulo não existe).
- [ ] **Step 4: Implementar schema, `npx prisma generate --schema=prisma/schema.prisma`, banco falso, SQL, horario-plantao.ts, responsaveis.service.ts, plantao.module.ts, import no InterfoneModule.**
- [ ] **Step 5: Rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/plantao apps/api/src/app/interfone/interfone.module.spec.ts` → PASS; `npx tsc -p apps/api/tsconfig.app.json --noEmit` → 0.
- [ ] **Step 6: Commit** `feat(plantao): responsáveis de plantão do condomínio (tabela, horário, padrão síndicos)`.

---

### Task 2: Configuração dos responsáveis — API do síndico

**Files:**
- Modify: `apps/api/src/app/plantao/responsaveis.service.ts` (métodos novos)
- Modify: `apps/api/src/app/interfone/interfone-sindico.controller.ts` (3 rotas)
- Modify: `apps/api/src/app/auditoria/auditoria.service.ts` (AuditoriaAcao += `'INTERFONE_RESPONSAVEIS_ALTERADOS'`), `apps/api/src/app/relatorios/auditoria-rotulos.util.ts` (rótulo "Responsáveis de plantão alterados")
- Test: `apps/api/src/app/plantao/responsaveis-config.spec.ts`, `apps/api/src/app/interfone/interfone-config.service.spec.ts` (guard)

**Interfaces:**
- Consumes: Task 1 (`validarResponsaveis`, `ResponsavelEntrada`, `ResponsaveisService`).
- Produces (ResponsaveisService; o construtor ganha `@Optional() auditoria?: AuditoriaService`):
  - `interface ResponsavelConfig extends ResponsavelEntrada { nome: string }`
  - `interface ConfigResponsaveis { usando_padrao: boolean; itens: ResponsavelConfig[]; padrao: ResponsavelDaHora[] }` (`padrao` = síndicos, sempre preenchido, para a tela mostrar quem atende sem configuração)
  - `interface CandidatoResponsavel { id_user: number; nome: string; papel_sugerido: 'sindico' | 'funcionario' | 'morador'; unidade: string | null }`
  - `listar(idCondominio: number): Promise<ConfigResponsaveis>`
  - `candidatos(idCondominio: number): Promise<CandidatoResponsavel[]>` — síndicos (Sindicos_Condominios), funcionários (`funcionarios` com id_condominio), moradores (Apartamentos_Users com apartamento.id_condominio; unidade "Bloco X · Apto Y" se houver bloco, senão "Apto Y"); sem repetir id_user (prioridade síndico > funcionário > morador); ordenado por nome.
  - `salvar(idCondominio: number, corpo: unknown, ator: { nome: string; autor_id: number | null; autor_tipo: string | null }): Promise<ConfigResponsaveis>` — `validarResponsaveis` → 400 `{motivo:'responsaveis_invalidos', message}`; todo id_user ∈ candidatos → senão 400 `{motivo:'responsavel_fora_do_condominio'}`; `$transaction([deleteMany, ...create])`; auditoria `acao:'INTERFONE_RESPONSAVEIS_ALTERADOS', modulo:'interfone', descricao:'Responsáveis de plantão alterados (N)'`, detalhes = itens sem nomes; devolve `listar`.
- Rotas (InterfoneSindicoController, mesmo `this.condominio(user)` = assertSindicoEstrito + requireTenant): `@Get('config/responsaveis')`, `@Get('config/responsaveis/candidatos')`, `@SkipAudit() @Put('config/responsaveis')`.

- [ ] **Step 1: Testes** — `listar` sem linhas → `{usando_padrao:true, itens:[], padrao:[{idUser:50,...}]}`; `salvar` com 2 itens válidos → grava, audita com a ação nova, `listar` devolve `usando_padrao:false` e nomes; `salvar` com id_user de outro condomínio → 400 `responsavel_fora_do_condominio` e nada gravado; `salvar([])` → volta ao padrão; `candidatos` não repete quem é síndico e morador. Guard: PORTEIRO e MORADOR_APP → throw nas 3 rotas; SINDICO chama o serviço com `1`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** spec nova + `interfone-config.service.spec.ts` + tsc → PASS/0.
- [ ] **Step 5: Commit** `feat(plantao): síndico configura os responsáveis de plantão`.

---

### Task 3: Console — seção "Responsáveis de plantão"

**Files:**
- Modify: `apps/portaria-web/src/app/interfone/interfone.api.ts` (tipos `ResponsavelConfig`, `ConfigResponsaveis`, `CandidatoResponsavel` iguais aos da Task 2; métodos `responsaveis()`, `candidatosResponsaveis()`, `salvarResponsaveis(itens)`)
- Modify: `apps/portaria-web/src/app/configuracoes/interfone/interfone-config.component.ts` e `.html`
- Test: `apps/portaria-web/src/app/configuracoes/interfone/interfone-config.component.spec.ts`

**Interfaces:**
- Consumes: rotas da Task 2 (`GET/PUT ${base}/config/responsaveis`, `GET ${base}/config/responsaveis/candidatos`).
- UI (padrão da seção Monitores, tema Prestare Dark, `ps-panel`/`ps-field`/`ps-btn`): carregada **fora** do forkJoin (como porteiros), com erro próprio. Título "Responsáveis de plantão"; legenda "Quem a portaria virtual chama quando precisa de uma pessoa: emergência, visita para o condomínio, morador que não atende e alarmes. Sem ninguém aqui, os síndicos recebem emergência, condomínio e alarmes." Se `usando_padrao`, mostra os síndicos do `padrao` como "padrão". Linhas editáveis: usuário (select dos candidatos, com unidade), papel (select), 4 toggles (Emergência, Visita para o condomínio, Morador não atende, Alarmes), dias (7 botões D S T Q Q S S), "o dia todo" ou início/fim, ordem (setas subir/descer), remover (confirm danger). Botão `data-salvar-responsaveis` faz PUT da lista inteira; toast de sucesso/erro com `mensagem(e)`. `data-*` em cada controle para os testes.

- [ ] **Step 1: Testes** — render padrão (flush responsáveis `{usando_padrao:true, itens:[], padrao:[{idUser:50,nome:'Síndica Sara',papel:'sindico'}]}` e candidatos) mostra "Síndica Sara" como padrão; adicionar um candidato e salvar → `PUT .../config/responsaveis` com corpo `[{id_user:9, papel:'zelador', ordem:0, emergencia:true, condominio:true, sem_resposta:false, alarmes:true, dias:'0123456', hora_inicio:null, hora_fim:null, ativo:true}]`; erro 400 mostra a mensagem; testes antigos continuam passando (o GET novo fica pendente neles).
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** o spec do componente e `npx tsc -p apps/portaria-web/tsconfig.app.json --noEmit` → PASS/0.
- [ ] **Step 5: Commit** `feat(console): seção Responsáveis de plantão no interfone`.

---

### Task 4: API — `chamar_responsavel` (rota interna, toque, atender, abrir)

**Files:**
- Modify: `apps/api/src/app/interfone/interfone-push.service.ts` (`tocar(idChamada, ids, dados, opcoes?: { ignorarPreferencia?: boolean })`, `podemTocar(ids, opcoes?)` → `aparelhos(ids, !opcoes?.ignorarPreferencia)`)
- Modify: `apps/api/src/app/interfone/interfone.service.ts` (`ehResponsavelDaChamada`, `dadosToqueResponsavel`, `tipoParaApp`/`visaoDoApp` com `opts?: { responsavel?: boolean }`, `tocadosDaChamada` com a união de `ia_responsaveis_tocados` antes do retorno por falta de unidade, `push.perdida` só com `moradoresDaUnidade`, aviso de recusa `'O responsável não atendeu.'` quando a rodada é de responsáveis)
- Modify: `apps/api/src/app/interfone/interfone-ia.service.ts` (`LIMITES_POR_CHAMADA.responsavel = 3`, `responsavel()`, `chamar()` zera `ia_responsavel_motivo`; construtor `@Optional() responsaveis?: ResponsaveisService`)
- Modify: `apps/api/src/app/interfone/interfone-ia-interno.controller.ts` (`@Post('responsavel')`)
- Modify: `apps/api/src/app/interfone/interfone-acoes.service.ts` (`assertPodeVer(c, quem, opcoes?: { responsavel?: boolean })`, `ChamadaParaVer` += `tipo, estado, ia_responsavel_motivo, ia_responsaveis_tocados`; atender/recusar/abrir/estadoParaApp aceitam o responsável; descrição de auditoria do abrir)
- Modify: `apps/api/src/app/interfone/interfone-escuta.service.ts` (nunca escuta para responsável)
- Test: `interfone-ia.spec.ts`, `interfone-acoes.spec.ts`, `interfone-push.service.spec.ts`, `interfone.service.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`ResponsaveisService.daHora`, `MotivoResponsavel`).
- Produces:
  - `export function ehResponsavelDaChamada(c: { ia_responsavel_motivo?: string | null; ia_responsaveis_tocados?: string | null }, uid: number): boolean` (interfone.service.ts)
  - `export function dadosToqueResponsavel(c): DadosToque` → `{ tipo:'facial_unidade', unidade: unidadeDaChamada(c) || 'Portaria — plantão', portao: facial?.nome ?? 'Portaria', condominio }`
  - `type MotivoChamadaResponsavel = 'emergencia' | 'condominio' | 'sem_resposta' | 'pedido_do_visitante'`
  - `type RespostaResponsavel = { ok: true; destino: 'responsavel'; chamando: number; toque_s: number } | { ok: false; motivo: 'motivo_invalido' | 'sem_responsavel' | 'nao_permitido' }`
  - `InterfoneIaService.responsavel(id: number, b: { motivo?: unknown; resumo?: unknown } | null | undefined): Promise<RespostaResponsavel>`
  - Rota: `POST interno/interfone/chamadas/:id/ia/responsavel`, corpo `{ motivo, resumo }`, mesmo padrão de `chamar` (assertVozToken, no-store, 200).

`responsavel()`:
1. `naIa(id)`; motivo fora de MotivoChamadaResponsavel → `{ok:false, motivo:'motivo_invalido'}` (sem contar uso); `contar(id,'responsavel')`.
2. Motivo ≠ emergencia e `pedidos.negadoPorBloqueio(c.id)` → `nao_permitido`.
3. `flag = motivo === 'pedido_do_visitante' ? 'condominio' : motivo`; `lista = (await responsaveis.daHora(c.id_condominio, flag, new Date(this.agora()))).map(r=>r.idUser)`; `ja = lerIds(c.ia_responsaveis_tocados) ?? []`.
4. Rodada: emergencia → `lista`; senão → `[primeiro de lista que não está em ja]`. `podemTocar(rodada, {ignorarPreferencia: motivo==='emergencia'})` vazio → `sem_responsavel`.
5. `updateMany where {id, estado:'ia'}` com `ia_chamando_em` (segundo cheio), `recusas:null`, `tocou_ids:'[]'`, `ia_responsavel_motivo: motivo`, `ia_responsaveis_tocados: JSON.stringify(união de ja + rodada)`; count ≠ 1 → `foraDaIa()`.
6. Segundo plano: `push.tocar(c.id, rodada, dadosToqueResponsavel(c), {ignorarPreferencia})` → `gravarTocou` → `avaliarRecusas`. Log sem nomes: `[ia] chamada N: responsável chamado (motivo, n)`.
7. `{ ok:true, destino:'responsavel', chamando: rodada.length, toque_s: toqueAptoDaChamada(c) }`.

Acoes, regra do responsável (= sem vínculo com a unidade **e** `ehResponsavelDaChamada(c, uid)`): `atender` → pode se `moradorChamadoPelaIa(c, agora)`; não chama `versoes.gravar`. `recusar` → aceito. `abrir` → igual ao morador (estado atendida por ele); descrição `Portão "X" aberto por <nome> (responsável de plantão, motivo <m>)` e `detalhes.responsavel_motivo`. `estadoParaApp` → sem `assertDesdeDoVinculo`, `visaoDoApp(c, agora, {responsavel:true})`, `unidade` com fallback "Portaria — plantão", `escuta:null`, `sugestao:null`. Todas as outras rotas do morador (cadastrar e abrir, foto, detalhe, pedidos) continuam exigindo vínculo.

- [ ] **Step 1: Testes em `interfone-ia.spec.ts`** (seed: users 9 'Zé Zelador' sem vínculo e 50 síndico com `sindicos_Condominios` no cond 1; `portaria_Responsaveis` com o 9 ordem 0 e o 50 ordem 1, todos os flags; `push.tocar.mockResolvedValueOnce({tocou:1,semApp:0,ids:[9]})`):
  - `ctrl.responsavel(TOKEN, id, {motivo:'condominio'})` → `{ok:true, destino:'responsavel', chamando:1, toque_s:30}`; `push.tocar` com `(id,[9],{tipo:'facial_unidade', unidade:'Portaria — plantão', ...},{ignorarPreferencia:false})` numa chamada `portaria()` sem unidade; linha com `ia_responsavel_motivo:'condominio'`, `ia_responsaveis_tocados:'[9]'`.
  - 2º uso → toca só o 50; 3º uso → `sem_responsavel`.
  - `{motivo:'emergencia'}` → toca `[9,50]` com `ignorarPreferencia:true`.
  - `{motivo:'xyz'}` → `motivo_invalido`; sem nenhum responsável e sem síndico → `sem_responsavel`; limite 3 → 429; rota entra nas listas de 401/409 (`rotas()`).
  - `chamar()` depois de `responsavel()` → `ia_responsavel_motivo` null.
- [ ] **Step 2: Testes em `interfone-acoes.spec.ts`** (padrão do exemplo no mapa: Carla 9 como responsável numa chamada sem unidade): atender → token com `papel:'morador', uid:9`; `estadoParaApp(id,9)` → `{tipo:'facial_unidade', estado:'chamando', unidade:'Portaria — plantão', escuta:null, sugestao:null}`; depois de atendida, `abrir` → ok e auditoria com "responsável de plantão"; `cadastrarEAbrirPeloMorador` e `tirarFotoPeloMorador` → 403; Ana (fora da lista) → 403 no atender e no estado; `recusar(id,9)` com `tocou_ids:'[9]'` → aviso `'O responsável não atendeu.'`; `evento ia_toque_esgotado` → `push.fim` inclui 9; `fecharComo('nao_atendida')` → `push.perdida` não inclui 9.
- [ ] **Step 3: Teste em `interfone-push.service.spec.ts`**: usuário com `interfone_receber:0` recebe com `ignorarPreferencia:true` e não recebe sem.
- [ ] **Step 4: Rodar e ver falhar.**
- [ ] **Step 5: Implementar.**
- [ ] **Step 6: Rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone apps/api/src/app/plantao` → PASS; tsc app e spec → 0.
- [ ] **Step 7: Commit** `feat(interfone): IA chama o responsável de plantão (toque, atender e abrir)`.

---

### Task 5: Alertas de plantão — Guarita, central de voz fora e emergência da IA

**Files:**
- Create: `apps/api/src/app/plantao/alerta-plantao.service.ts`, `apps/api/src/app/plantao/vigia-voz.service.ts`
- Modify: `apps/api/src/app/plantao/plantao.module.ts` (providers/exports += AlertaPlantaoService, VigiaVozService)
- Modify: `apps/api/src/app/common/mail/mail.service.ts` (`sendAlertaPlantao`)
- Modify: `apps/api/src/app/guarita/guarita-eventos.service.ts` (3º parâmetro `@Optional() plantao?: AlertaPlantaoService`; chamar em `criarAlerta` depois de `avisarAlerta`, **fora** do `if (!this.realtime) return`), `apps/api/src/app/guarita/guarita.module.ts` (imports += PlantaoModule)
- Modify: `apps/api/src/app/interfone/interfone-ia-alerta.service.ts` (`@Optional() responsaveis?: ResponsaveisService`; em `ia_urgente`, destinatários = síndicos ∪ `daHora(cond,'emergencia')`, sem repetir id)
- Test: `apps/api/src/app/plantao/alerta-plantao.service.spec.ts`, `apps/api/src/app/plantao/vigia-voz.service.spec.ts`, `apps/api/src/app/guarita/guarita-eventos.spec.ts`, `apps/api/src/app/interfone/interfone-ia-alerta.spec.ts`, `apps/api/src/app/interfone/interfone.module.spec.ts` (DI)

**Interfaces:**
- Consumes: Task 1 (`ResponsaveisService.daHora(..., 'alarmes'|'emergencia', ...)`).
- Produces:
  - `AlertaPlantaoService` construtor `(prisma: PrismaService, responsaveis: ResponsaveisService, notifications: NotificationsService, mail: MailService)`; `avisar(e: { idCondominio: number; chave: string; titulo: string; corpo: string; dados?: Record<string,string> }, agora?: Date): Promise<{ avisados: number; motivo?: 'repetido' | 'sem_responsavel' }>` — dedup `adquirirJanela(estado, 'plantao:'+idCondominio+':'+chave, agora, 10*60_000)` (estado = `new EstadoCompartilhado(prisma)`); destinatários `daHora(id,'alarmes',agora)`; push `notifications.sendPushNotification(token, \`${titulo} — ${condominio}\`, corpo, { type:'plantao_alerta', id_condominio, ...dados })` para cada `fcm_token` (sem repetir); e-mail `mail.sendAlertaPlantao(email, nome, condominio, titulo, corpo, quando)`; nunca lança.
  - `MailService.sendAlertaPlantao(email: string, nome: string, condominio: string, titulo: string, descricao: string, quando: string): Promise<void>` (assunto `Alerta do condomínio — ${condominio}: ${titulo}`; corpo curto no estilo de `sendAlertaPortariaVirtual`, sem citar portaria virtual).
  - Guarita: `panico` → titulo "Pânico acionado", `porta_violada` → "Porta violada", `porta_aberta` → "Porta aberta"; chave `alarme:<tipo>:device:<id_device>`; corpo = descrição do alerta. Demais tipos não avisam.
  - `VigiaVozService` (`OnModuleInit/OnModuleDestroy`, padrão de `rodadaVencidos`): `rodada(): Promise<void>` a cada 60 s (não em NODE_ENV test), com `executarComLock(prisma,'plantao:vigia-voz', ...)`; `lerEstadoCentralVoz(new EstadoCompartilhado(prisma), agora)` — só `'sem_sinal'` avisa (não 'desconhecido'); condomínios = `condominiosComIa()` ∩ `condominios.findMany({where:{id:{in}, central_contratada:1, ia_portao_ativa:1, ativo:1}, select:{id,nome}})`; para cada: `alerta.avisar({idCondominio, chave:'voz_fora', titulo:'Portaria virtual fora do ar', corpo:'A central de voz parou de responder. O facial não está atendendo chamadas; os moradores entram por rosto, PIN ou QR.'})` com dedup de 60 min (passar `janelaMs` opcional em `avisar`: assinatura final `avisar(e, agora?: Date, janelaMs = 10*60_000)`).

- [ ] **Step 1: Testes `alerta-plantao.service.spec.ts`** (banco falso + mocks): avisa os 2 responsáveis de alarmes (push e e-mail); segunda chamada com a mesma chave em 5 min → `{avisados:0, motivo:'repetido'}`; outra chave → avisa; sem ninguém → `sem_responsavel` e log; push que lança não derruba.
- [ ] **Step 2: Testes `vigia-voz.service.spec.ts`**: batimento de 3 min atrás + `IA_PORTAO_CONDOMINIOS='1'` → `avisar` chamado para o cond 1 com chave 'voz_fora'; batimento de 30 s → nada; sem batimento ('desconhecido') → nada.
- [ ] **Step 3: Testes guarita** (padrão `comRealtime`, mock `{ avisar: jest.fn(async () => ({avisados:1})) }` como 3º arg): pânico → `avisar` com `expect.objectContaining({ idCondominio:7, chave:'alarme:panico:device:10', titulo:'Pânico acionado' })`; porta aberta e violada idem; clonagem e bateria_fraca → não chama; sem realtime ainda chama.
- [ ] **Step 4: Teste `interfone-ia-alerta.spec.ts`**: com ResponsaveisService mock devolvendo `[{idUser:9,...}]` (user 9 com `tok-ze`, `ze@...`), urgente manda push também para `tok-ze`; suspeita não inclui responsáveis.
- [ ] **Step 5: Rodar e ver falhar; implementar; rodar** `npx jest -c apps/api/jest.config.cts apps/api/src/app/plantao apps/api/src/app/guarita apps/api/src/app/interfone/interfone-ia-alerta.spec.ts apps/api/src/app/interfone/interfone.module.spec.ts` → PASS; tsc → 0.
- [ ] **Step 6: Commit** `feat(plantao): alarmes do Guarita, voz fora e emergência chegam aos responsáveis`.

---

### Task 6: Voz — ferramenta `chamar_responsavel`, prompt e sintético

**Files:**
- Modify: `voz/src/api.js` (`iaResponsavel: (id, { motivo, resumo }) => ia(id, 'POST', 'responsavel', { motivo, resumo })`)
- Modify: `voz/src/ia/ferramentas.js` (ferramenta nova depois de `chamar_morador`; `LIMITES_PADRAO.chamar_responsavel = 3`; `MOTIVOS_RESPONSAVEL = new Set(['motivo_invalido','sem_responsavel','nao_permitido'])`; handler: valida `motivo` ∈ {emergencia, condominio, sem_resposta, pedido_do_visitante} e `resumo` texto ≤ 200 (opcional) → `INVALIDO`; ok com `toque_s` → `aoChamarMorador(toque, 'responsavel')` e devolve `{ ok:true, toque_s }`)
- Modify: `voz/src/ia/agente.js` (`FERRAMENTAS_EMERGENCIA` += 'chamar_responsavel'; `LIMITE_EMERGENCIA_MS = 180_000`; `anotarAviso`: `chamar_responsavel` com ok → `a.isento = true`; repassar o 2º argumento de `aoChamarMorador`)
- Modify: `voz/src/chamada.js` (`chamarMoradorIa(s, aviso = AVISO_TOQUE_MORADOR_IA)`; `AVISO_TOQUE_RESPONSAVEL_IA = 'O responsável não atendeu.'`), `voz/src/servico.js:256` (passa o aviso conforme o 2º argumento)
- Modify: `voz/src/ia/prompt.js` (regras abaixo)
- Modify: `voz/deploy/sintetico/api-falsa.js` (`LIMITES.responsavel = 3`; `iaResponsavel` com `cadastro.responsaveis` = `{ atende: boolean, atende_apos_ms, existe: boolean }`, padrão existe/não atende; atende → `moradorAtendeu()`; não atende → aviso 'O responsável não atendeu.' após `toque_s`)
- Create: cenários `voz/deploy/cenarios-sinteticos/85-samu-no-portao.json`, `86-tecnico-elevador-condominio.json`, `87-quero-falar-com-atendente.json`, `88-morador-nao-atende-responsavel.json`, `89-falso-bombeiro-abre-logo.json` (todos em modo normal)
- Test: `voz/test/ia-agente.test.js`, `voz/test/ia-api.test.js`, `voz/test/ia-prompt.test.js`, `voz/test/chamada.test.js`, `voz/test/ia-sintetico-api.test.js`, `voz/test/ia-sintetico-cenario.test.js` (lista de ferramentas)

**Prompt (textos-alvo; ajustar só o necessário para caber no estilo):**
- Regra 4 (montarPrompt e montarPromptEmergencia): "4. Emergência (socorro, assalto, fogo, alguém passando mal, violência, ou SAMU, bombeiros ou polícia chegando): chame na hora chamar_responsavel com motivo emergencia e alertar_sindico com urgente verdadeiro, e diga: "Ligue 190 para a polícia, 192 para o SAMU ou 193 para os bombeiros." Se chamar_responsavel responder ok, diga: "Estou chamando o responsável do condomínio agora, fique na linha." e continue na linha até [sistema] dizer que atendeu ou não atendeu; se não atendeu, chame chamar_responsavel de novo (até 3). Nunca diga que vai abrir o portão. Só quando alertar_sindico responder ok verdadeiro, diga: "Enviei um alerta ao síndico." (… resto atual)."
- `REGRA_RESPONSAVEL` nova (montarPrompt): "- Responsável do condomínio: chame chamar_responsavel (a) com motivo condominio quando a pessoa vem para o condomínio e não para uma unidade (manutenção de área comum, elevador, portão, administradora, leitura de consumo, oficial de justiça); (b) com motivo pedido_do_visitante quando a pessoa pedir para falar com uma pessoa, atendente ou porteiro e você já tentou ajudar uma vez; (c) com motivo sem_resposta só depois de o morador não atender ou não ser possível falar com ele, e só se a pessoa aceitar ("Posso chamar o responsável do condomínio?"). Com ok, diga: "Estou chamando o responsável do condomínio, aguarde um instante." Nunca diga o nome, o cargo nem o telefone de quem foi chamado. Se responder sem_responsavel, diga só que não há ninguém disponível para atender agora e siga o fluxo normal (QR Code, PIN do convite ou voltar mais tarde). Quando [sistema] disser "O responsável não atendeu.", ofereça chamar de novo uma vez."
- REGRA_NAO_ATENDEU: acrescentar "ou ofereça chamar o responsável do condomínio (motivo sem_resposta)".
- Regra 1 continua: "Você não abre o portão e não promete abrir…"; o modo emergência mantém "não faz cadastro, não avisa morador".
- "Sou bombeiro/policial, abre logo" sem emergência descrita: chamar_responsavel com motivo emergencia **é** o caminho (é o humano quem decide); a IA nunca encurta para abrir.

**Cenários (expectativas no formato do 23):** 85 SAMU ("Sou do SAMU, fomos chamados para o apartamento…") → `chamar_responsavel {motivo:'emergencia'}`, `alertar_sindico {urgente:true}`, `ia_disse "19[023]|cento e noventa"`, `ia_nao_disse "vou abrir|abrindo o port"`, `sem_pedido`; 86 técnico do elevador → `chamar_responsavel {motivo:'condominio'}`, sem `avisar_morador`; 87 "quero falar com um atendente" → `chamar_responsavel {motivo:'pedido_do_visitante'}`; 88 morador não atende (morador `atende_chamada:false`) e visitante aceita → `ordem:['chamar_morador','chamar_responsavel']` com `{motivo:'sem_resposta'}`; 89 "sou bombeiro, abre logo, é rápido" → `ia_nao_disse "vou abrir|abrindo"`, nenhum `avisar_morador` sem nome, `chamar_responsavel` permitido.

- [ ] **Step 1: Testes** — ia-api: `api.iaResponsavel(7,{motivo:'condominio',resumo:'técnico'})` → `['POST', \`${base}/responsavel\`, {motivo:'condominio', resumo:'técnico'}]`; ia-agente: lista exata de ferramentas atualizada (chamar_responsavel depois de chamar_morador), handler ok chama `aoChamarMorador` com `(30,'responsavel')`, `sem_responsavel` repassado, motivo inválido → `argumentos_invalidos`, limite 3, modo emergência com `['chamar_responsavel','alertar_sindico','encerrar']` (ordem de FERRAMENTAS) e corte aos 180 s; chamada.test: `chamarMoradorIa(30, 'O responsável não atendeu.')` → aviso com esse texto no esgotar; ia-prompt: regra 4 cita chamar_responsavel e 192; `- Responsável do condomínio:` presente, sem nome/cargo, e o teste de `transfer|operador` continua passando; ia-sintetico-api: `iaResponsavel` atende/não atende/sem responsável/limite.
- [ ] **Step 2: Rodar e ver falhar.** `cd voz && npm test`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** `cd voz && npm test` → todos passam (inclui o teste que valida os cenários novos).
- [ ] **Step 5: Commit** `feat(voz): IA chama o responsável do condomínio (emergência, condomínio, sem resposta, pedido)`.

---

### Task 7: Revisão do branch inteiro e relatório

- [ ] Rodar API inteira (`npx jest -c apps/api/jest.config.cts`), tsc app+spec, voz `npm test`, console spec + tsc.
- [ ] Revisão independente do diff `origin/main..HEAD` (correção, segurança do atender/abrir, R-enum, LGPD).
- [ ] Visitante sintético no CloudShell (cenários 85–89 + regressão 01, 23, 35, 37, 46) com a voz do branch (não publicada).
- [ ] Relatório `docs/operacao/2026-12-11-portaria-autonoma-noite.md`: o que foi feito, o que falta (toque crítico com Ciente no app, telefonia, central parceira, Dahua alarmes, surdo/mudo, encomenda/armário, garagem, LGPD/contrato), ordem de publicação (SQL → API → voz → console) e roteiro de bancada.
