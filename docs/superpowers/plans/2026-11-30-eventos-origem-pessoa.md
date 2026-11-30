# Eventos de acesso: origem e pessoa tipadas — plano de implementação

> Para quem executa: superpowers:subagent-driven-development (ou executing-plans). TDD em toda tarefa: teste que
> falha → código mínimo → verde → regressão da pasta. Commit local na branch da tarefa, sem push (o push para
> master + main é do dono, depois do SQL no RDS).

**Objetivo:** gravar a origem do evento (`origem`, `id_chamada`, `id_pedido`) e a pessoa em colunas tipadas com FK
(`id_morador`, `id_pessoa_ref`, `id_visita`, `id_visitante`, `id_prestador`, `id_operador_user`,
`id_operador_portaria`) em `Acessos_Facial`, com backfill, e migrar os leitores — sem mudar contrato do app/console
e sem mexer no agente.

**Design:** `docs/superpowers/specs/2026-11-30-eventos-origem-pessoa-design.md`. **Mapa** (linhas de cada
escritor/leitor): `.superpowers/sdd/eventos-mapa.md`.

**Comandos** (de `C:/w/<worktree>/click-cond-web`):
- API: `npx jest -c apps/api/jest.config.cts <pastas ou arquivos>` e `npx tsc --noEmit -p apps/api/tsconfig.app.json`
- Prisma: `npx prisma generate --schema=prisma/schema.prisma` (a fonte é `click-cond-web/prisma/schema.prisma`;
  `apps/api/src/app/prisma/generated/` é saída — nunca editar à mão)
- Console (só se a tarefa opcional T12 for feita): `npx jest -c apps/portaria-web/jest.config.cts <arquivos>`
- App: nada a mudar (contrato mantido); `C:\flutter\bin\flutter test` só se alguém tocar no app.

Caminhos abaixo relativos a `click-cond-web/apps/api/src/app/` salvo indicação.

## Grupos paralelos

| grupo | tarefas (cada uma numa worktree) | depende de | arquivos (sem sobreposição dentro do grupo) |
|---|---|---|---|
| **G0** | T0 · T1 | — | T0: `prisma/schema.prisma`, `prisma/sql/2026-11-30-*.sql` · T1: `common/evento-acesso.util.ts`(+spec), `common/origem-acesso.util.ts`, `common/entrada-interfone.util.ts` (só `eventoDaLinhaDoTempo`) |
| **G1** | T2 · T3 · T4 | G0 mesclado | T2: `facial/facial.service.ts` (escritores) · T3: `interfone/interfone-acoes.service.ts`, `interfone/interfone-cadastro.service.ts` · T4: `guarita/guarita-eventos.service.ts`, `delivery/portao/delivery-portao.service.ts` |
| **G2** | T5 (após T2, mesma worktree/arquivo) · T6 · T7 · T8 · T9 · T10 | G0 mesclado (T6–T10 não dependem de G1: todo leitor aceita coluna NULL) | T5: `facial/facial.service.ts` (leitores) · T6: `dashboard/*` · T7: `relatorios/*` · T8: `visitantes/visitantes.service.ts`, `moradores/moradores.service.ts` · T9: `auth/mobile-auth.service.ts` · T10: `common/entrada-interfone.util.ts` (`fotosDaEntradaPeloInterfone`), `interfone/interfone-foto.service.ts`, `areas-sociais/areas-sociais.service.ts` |
| **G3** | T11 | tudo | integração, verificação, SQL no RDS, deploy, backfill 2 |

G1 e G2 (exceto T5) podem rodar ao mesmo tempo: não compartilham arquivo. T5 vem depois de T2 porque os dois
mexem em `facial.service.ts` (8,5 mil linhas) — mesma worktree, em sequência.

---

## G0

### T0 — schema Prisma + SQL (aditivo, verificação, backfill, rollback)

**Arquivos**
- Modificar: `click-cond-web/prisma/schema.prisma` — model `Acessos_Facial` (~1676) e back-relations em
  `Moradores`, `Pessoas`, `Visitas`, `Visitantes`, `Prestadores_servico`, `Users`, `Funcionarios_Portaria`,
  `Interfone_Chamadas`, `Interfone_Pedidos`.
- Criar em `click-cond-web/prisma/sql/`: `2026-11-30-eventos-origem-pessoa.sql`, `…-verificacao.sql`,
  `…-backfill.sql`, `…-backfill-verificacao.sql`, `…-rollback.sql`.

**Passos**
1. Schema: 10 campos (`origem String? @db.VarChar(30)` + 9 `Int?`), 9 relações `onDelete: SetNull` com os `map:`
   e nomes de relação do design, 9 `@@index` com os nomes `idx_acfac_*`. Comentário `///` em `origem` apontando
   para `ORIGENS_EVENTO`.
2. `npx prisma validate --schema=prisma/schema.prisma` → ok. `npx prisma generate --schema=prisma/schema.prisma`.
3. `npx tsc --noEmit -p apps/api/tsconfig.app.json` → 0 erros (só tipos novos opcionais; nada deve quebrar).
4. SQL aditivo no formato de `2026-11-27-interfone.sql`: cabeçalho (o que faz, "APLICAR ANTES DO DEPLOY", porque o
   Prisma novo pede as colunas em todo SELECT), `SET SESSION lock_wait_timeout = 10`, um passo idempotente
   (`information_schema.COLUMNS/STATISTICS/TABLE_CONSTRAINTS` + `PREPARE`) por coluna, índice e FK — núcleo no
   design. Índices com `ALGORITHM=INPLACE, LOCK=NONE`.
5. `-verificacao.sql`: uma linha `item/status` por coluna (10), índice (9) e FK (9) — `OK`/`FALTA`.
6. `-backfill.sql`: pré-checagem de faixas (para se FALHA), blocos de origem e de pessoa do design, todos com
   `... IS NULL` (rodável 2x). Comentário listando o que fica NULL.
7. `-backfill-verificacao.sql`: contagens informativas — `origem IS NULL` por `tipo_dispositivo`; por `tipo_pessoa`,
   linhas com `id_pessoa IS NOT NULL` e todas as colunas de pessoa NULL; eventos `interfone:*` sem `id_chamada`.
8. `-rollback.sql`: DROP FK → DROP INDEX → DROP COLUMN, idempotente; cabeçalho "só depois de a API antiga voltar".
9. Teste de sanidade do SQL (sem MySQL): `prisma/sql` não tem runner; revisar à mão contra o design e, se houver
   MySQL local descartável, NÃO usar (regra: sem banco local). A prova real é a verificação no RDS (T11).

**Commit:** `feat(db): colunas tipadas de origem e pessoa em Acessos_Facial (SQL aditivo + backfill + rollback)`

### T1 — utilitário de refs/origem (puro)

**Arquivos**
- Criar: `common/evento-acesso.util.ts`, `common/evento-acesso.util.spec.ts`
- Modificar: `common/origem-acesso.util.ts` (`{ tipo: 'interfone'; idChamada?: number }`),
  `common/entrada-interfone.util.ts` (`eventoDaLinhaDoTempo` usa `origemEfetiva(a)`; tipo do parâmetro ganha
  `origem?`, `id_chamada?`, `id_pedido?`).

**Assinaturas**
```ts
export const ORIGENS_EVENTO = ['facial','qrcode','qrcode_dinamico','pin','tag','placa','guarita','manual',
  'portaria_virtual','portaria_interfone','morador_interfone','interfone_direto','delivery_portao'] as const;
export type OrigemEvento = (typeof ORIGENS_EVENTO)[number];
export type EspacoPessoa = 'morador' | 'prestador' | 'pessoa' | 'visitante_legado';
export interface RefsEvento {
  origem?: OrigemEvento | null; id_chamada?: number | null; id_pedido?: number | null;
  id_morador?: number | null; id_pessoa_ref?: number | null; id_visita?: number | null;
  id_visitante?: number | null; id_prestador?: number | null;
  id_operador_user?: number | null; id_operador_portaria?: number | null;
}
export const COLUNA_DO_ESPACO: Record<EspacoPessoa, 'id_morador' | 'id_prestador' | 'id_pessoa_ref' | 'id_visitante'>;
export function refsDaPessoa(espaco: EspacoPessoa | null | undefined, id: number | null | undefined): RefsEvento;
export function refsDaVisita(v: { id: number; id_pessoa?: number | null } | null | undefined, migrado: boolean): RefsEvento;
export function refsDoOperador(op?: { sub?: number; tipo_sub?: string; papel?: string } | null): RefsEvento;
export function refsDoMarcadorLegado(faceId: string | null | undefined): RefsEvento; // origem + id_chamada/id_pedido do marcador
export function origemDaLeitura(l: { dinamica?: boolean; qr?: string | null; viaPin?: boolean; tag?: string | null;
  placa?: string | null; externalId?: string | null }): OrigemEvento | null;
export function limparRefs(r?: RefsEvento | null): RefsEvento;   // tira undefined, id não inteiro positivo, origem fora da lista
export function soOrigem(r: RefsEvento): RefsEvento;             // para a regravação após P2003
export function origemEfetiva(a: { origem?: string | null; face_id?: string | null;
  id_chamada?: number | null; id_pedido?: number | null }): OrigemAcesso | null;
export function wherePessoaDoEvento(espaco: EspacoPessoa, ids: number | number[], tiposLegado: string[]): object;
  // { OR: [{ <coluna>: {in} }, { <coluna>: null, tipo_pessoa: {in: tiposLegado}, id_pessoa: {in} }] }
export function chavePessoaDoEvento(a: RefsEvento & { tipo_pessoa?: string | null; id_pessoa?: number | null }): string | null;
  // 'mor:12' | 'pre:3' | 'pes:2000001' | 'vis:5' | 'leg:<tipo>:<id>' | null
```

**Testes (`common/evento-acesso.util.spec.ts`)**
- `ORIGENS_EVENTO tem os 13 valores do design e nenhum passa de 30 caracteres`
- `refsDaPessoa põe o id na coluna do espaço e nada nas outras` (4 espaços; null/0/NaN → `{}`)
- `refsDaVisita migrado → id_visita e id_pessoa_ref; legado → id_visitante`
- `refsDoOperador: tipo_sub funcionario_portaria → id_operador_portaria; sem tipo_sub → id_operador_user; papel operador_central → {}`
- `refsDoMarcadorLegado: interfone:pedido:7 → portaria_virtual + id_pedido 7; interfone:portaria:9 → portaria_interfone + id_chamada 9; interfone:morador:9 → morador_interfone; interfone → interfone_direto; cred:3/credencial_qr → qrcode_dinamico; delivery:4/delivery_portao → delivery_portao; trigger_manual → manual; morador_12 → {}`
- `origemDaLeitura: dinâmica > qr (viaPin → pin) > tag > placa > externalId(facial) > null`
- `limparRefs descarta origem fora da lista e id <= 0`
- `origemEfetiva usa as colunas quando há origem (portaria_virtual+id_pedido → pedido_interfone; interfone_direto+id_chamada → {interfone, idChamada}) e cai no face_id quando origem é null`
- `origemEfetiva com origem facial/tag/placa/pin/qrcode/manual/guarita → null (reconhecimento/leitura), qrcode_dinamico → credencial, delivery_portao → delivery`
- `wherePessoaDoEvento monta o OR com fallback legado só para coluna null`
- `chavePessoaDoEvento prefere a coluna tipada e cai em leg:<tipo>:<id>`
- em `common/entrada-interfone.util.spec.ts`: `eventoDaLinhaDoTempo com origem morador_interfone e face_id sem marcador → metodo morador_interfone`
  e o caso antigo (só face_id) continua igual.

**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/common` → verde; tsc → 0.
**Commit:** `feat(api): util de origem e referências tipadas do evento de acesso`

---

## G1 — escritores (gravam colunas + legado igual a hoje)

### T2 — `facial.service.ts`: `registrarEvento` e todos os ramos do webhook

**Arquivos:** modificar `facial/facial.service.ts`; criar `facial/evento-refs.spec.ts` (montagem no padrão de
`facial/tag-leitura.spec.ts` — `jest.isolateModules`, prisma mockado — e de `facial/autorizacao-remota-portao.spec.ts`
para o caminho migrado com `PESSOAS_MIGRATION_ENABLED='true'`).

**Mudanças**
1. `registrarEvento(dispositivo, dados & { refs?: RefsEvento })`: `data: { ...legado, ...limparRefs(dados.refs) }`.
   `catch (e)` com `e.code === 'P2003'` → loga warn e repete o `create` com `soOrigem(refs)`; outro erro propaga como hoje.
2. `resolverVisitantePorCredencial` passa a devolver `espaco: 'pessoa' | 'visitante_legado'`; `resolverTag` e
   `resolverPlaca` devolvem `espaco` (morador/dono de veículo → `'morador'`; visita → o `espaco` do resolver;
   vaga com `visita.pessoa` → `'pessoa'` e `idVisita = vaga.visita.id`; vaga com `visitante` → `'visitante_legado'`).
3. `runWebhook`: `let espacoPessoa: EspacoPessoa | null = null; let viaPin = false;` atribuídos em cada ramo de
   identificação (6600–6830): `moradores` → `'morador'`; `prestadores_servico` → `'prestador'`; `pessoas` →
   `'pessoa'`; `visitantes` → `'visitante_legado'`; QR estático que achou visita → `viaPin = true`; reresolução
   (≈7057) atualiza `espacoPessoa`. `const origemLeitura = origemDaLeitura({ dinamica: leituraDinamica, qr: qrCodeLido,
   viaPin, tag: tagRfidLida, placa: placaLida, externalId })`.
   Função local `refsDaLeitura(): RefsEvento` = `{ origem: origemLeitura, ...refsDaPessoa(espacoPessoa, idPessoa),
   ...(visitaResolvidaPorCredencial ? { id_visita: visitaResolvidaPorCredencial.id } : {}) }`.
4. Negados d/e: `refs: { origem: origemLeitura }` (d: `'qrcode_dinamico'`). Negados f: `refs: refsDaLeitura()`.
   Concorrência h e sucesso i: `refs: { origem: origemLeitura, ...refsDaVisita(v, !!visitaAtivaMigrada) }`.
   Sucesso g: `refs: refsDaLeitura()`. Ponte j: `refs: { ...refsDaLeitura(), ...(visitaAtivaMigrada ? { id_visita: visitaAtivaMigrada.id } : {}) }`.
5. `triggerDevice`: `refs: { origem: 'manual', ...refsDoOperador(operador) }`.
6. `abrirDispositivoInterno` / `registrarAberturaExterna`: `ctx.refs?: RefsEvento`; grava
   `refs: { ...refsDoMarcadorLegado(ctx.credencial || ctx.origem), ...limparRefs(ctx.refs) }` (com
   `ctx.origem === 'delivery_portao'` → origem `delivery_portao`; `'credencial_qr'` → `qrcode_dinamico`).
   Assinatura antiga continua aceita (campo opcional).
7. `id_pessoa`, `tipo_pessoa`, `face_id` gravados exatamente como antes.

**Testes (`facial/evento-refs.spec.ts`)** — asserção principal sempre em `prisma.acessos_Facial.create.mock.calls[i][0].data`:
- `external_id morador_X: origem facial, id_morador X, id_pessoa legado X`
- `external_id prestador_servico_X: tipo_pessoa funcionario com id_prestador X e sem id_morador`
- `morador com tipo funcionario (face_id do Control iD): id_morador`
- `visitante migrado, entrada liberada: id_visita = Visitas.id, id_pessoa_ref = Pessoas.id, id_pessoa legado = Visitas.id`
- `visitante migrado negado sem visita ativa: id_pessoa_ref, id_visita null`
- `flag desligada, visitante_X: id_visitante X`
- `QR dinâmico negado: origem qrcode_dinamico e nenhuma coluna de pessoa`
- `QR estático do morador: origem qrcode; PIN da visita lido como QR: origem pin e id_visita`
- `tag do veículo: origem tag e id_morador do dono` · `LPR: origem placa`
- `ponte: o evento da botoeira herda origem e refs da leitura`
- `triggerDevice: origem manual; tipo_sub funcionario_portaria → id_operador_portaria; sem tipo_sub → id_operador_user`
- `abrirDispositivoInterno sem refs: interfone:pedido:5 vira origem portaria_virtual e id_pedido 5`
- `abrirDispositivoInterno com refs: grava id_chamada, id_visita e id_pessoa_ref do ctx`
- `delivery_portao: origem delivery_portao`
- `registrarEvento: P2003 regrava só com a origem e o webhook não falha`

**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial` (todas as 73+ specs verdes; specs que
conferem `create` com `toHaveBeenCalledWith(expect.objectContaining(...))` não quebram; as com igualdade exata
ganham os campos novos) · tsc → 0.
**Commit:** `feat(facial): evento de acesso grava origem e pessoa tipadas (mantém o legado)`

### T3 — interfone: contexto da abertura e `completarEvento`

**Arquivos:** `interfone/interfone-acoes.service.ts`, `interfone/interfone-cadastro.service.ts`; testes em
`interfone/interfone-acoes.spec.ts`, `interfone/cadastro-portaria.spec.ts`, `interfone/cadastro-morador.spec.ts`,
`interfone/interfone-cadastro.spec.ts`.

**Mudanças**
- `ContextoAbertura` ganha `refs?: RefsEvento` (import de `common/evento-acesso.util`).
- `contextoAberturaDaPortaria(idChamada, p: { tipoPessoa; idPessoa; nome; idVisita?: number | null })` → `refs:
  { origem: 'portaria_interfone', id_chamada: idChamada, id_pessoa_ref: p.idPessoa, id_visita: p.idVisita }`.
  `contextoAberturaDoMorador` → mesma coisa com `morador_interfone`. Chamadores (646, 675, 782) passam `r.idVisita`.
- `contextoAberturaDoPedido(p: {...; id_chamada: number }, pessoa, idVisita?)` → `refs: { origem: 'portaria_virtual',
  id_pedido: p.id, id_chamada: p.id_chamada, id_pessoa_ref: pessoa?.id, id_visita }` (entrega: sem pessoa/visita).
  `visitanteDoPedido` seleciona `id_chamada` e passa `visita?.id`.
- `abrirEntregaDoMorador` → `refs: { origem: 'morador_interfone', id_chamada: c.id }`.
- `abrirPortaoDaChamada`: ctx padrão ganha `refs: { origem: 'interfone_direto', id_chamada: c.id }`; ctx recebido sem
  `refs.id_chamada` recebe `c.id`.
- `completarEvento(p, pessoa, idVisita?)`: `findMany` com `OR: [{ id_pedido: p.id }, { face_id: marcaPedidoInterfone(p.id) }]`,
  `id_pessoa: null`; `updateMany.data` acrescenta `id_pessoa_ref: pessoa.id` e `id_visita: idVisita ?? undefined`.
  Chamador (~768) passa `visita.id`.

**Testes**
- `contextoAberturaDaPortaria leva origem portaria_interfone, id_chamada, id_pessoa_ref e id_visita`
- `contextoAberturaDoMorador leva morador_interfone`
- `contextoAberturaDoPedido: visitante → portaria_virtual com id_pedido, id_chamada, id_visita; entrega → sem pessoa`
- `abrir direto (sem ctx) chama facial.abrirDispositivoInterno com refs interfone_direto e id_chamada da chamada`
- `cadastrar e abrir pela portaria repassa o id da visita criada no refs` (asserção no mock de `abrirDispositivoInterno`)
- `completarEvento acha o evento pelo id_pedido e grava id_pessoa_ref e id_visita sem tocar no face_id`

**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone` · tsc.
**Commit:** `feat(interfone): abertura informa chamada, pedido, visita e Pessoa ao evento de acesso`

### T4 — guarita e passe de entrega

**Arquivos:** `guarita/guarita-eventos.service.ts` (`registrarAcesso`, ~223), `delivery/portao/delivery-portao.service.ts`
(`contextoAbertura`, ~842); testes em `guarita/guarita-eventos.spec.ts` e `delivery/portao/delivery-portao.service.spec.ts`.

**Mudanças:** guarita `data` += `origem: 'guarita', id_morador: morador?.id ?? null`; delivery ctx += `refs: { origem: 'delivery_portao' }`.
**Testes:** `evento da tag do dono grava origem guarita e id_morador` · `tag não identificada grava origem guarita sem id_morador` ·
`abertura do passe envia refs.origem delivery_portao`.
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/guarita apps/api/src/app/delivery` · tsc.
**Commit:** `feat(guarita,delivery): origem tipada nos eventos de acesso`

---

## G2 — leitores (colunas primeiro, legado quando NULL)

### T5 — leitores dentro de `facial.service.ts` (depois de T2, mesma worktree)

**Mudanças**
- Dedup do backlog (≈6900), alternância (≈7001), presença (≈7568): `where` com `id_condominio` +
  `wherePessoaDoEvento(espacoPessoa, idPessoa, [tipoPessoa])` (visitante migrado → `id_pessoa_ref`, que também
  cobre os sucessos gravados com o id da Visita).
- Anti-passback (≈7521): acrescenta `id_condominio: device.id_condominio` e o mesmo filtro tipado.
- `listAcessosPessoa('morador')` (≈8085): `wherePessoaDoEvento('morador', id, ['morador','funcionario'])`.
- `listAcessosPessoa('visitante')` migrado (≈8145): `OR` com `{ id_pessoa_ref: pessoa.id }`, `{ id_visita: { in: todosVisIds } }`
  e o OR legado atual restrito a `id_pessoa_ref: null`. Legado (≈8254): `{ id_visitante: { in } }` + fallback.
  Dedup por `chavePessoaDoEvento`/`id_visita` quando existir.

**Testes (`facial/acessos-colunas-tipadas.spec.ts`)**
- `anti-passback de prestador não vê o último evento do morador-funcionário de mesmo id`
- `anti-passback filtra pelo condomínio do aparelho`
- `alternância do visitante migrado acha a última ENTRADA gravada com o id da Visita (via id_pessoa_ref) e devolve saída`
- `dedup do backlog casa pelo id_pessoa_ref`
- `listAcessosPessoa(morador) traz evento com id_morador e linha antiga só com id_pessoa`
- `listAcessosPessoa(visitante) migrado: where inclui id_pessoa_ref e id_visita`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial` · tsc.
**Commit:** `fix(facial): decisões e históricos leem a pessoa pela coluna tipada`

### T6 — dashboard

**Arquivos:** `dashboard/dashboard.service.ts` (313, 427, 684–900), `dashboard/evento-facial.util.ts`
(`chamadaDaAberturaDireta` só quando `id_chamada` é null); novo `dashboard/dashboard.eventos-colunas.spec.ts`.
**Mudanças:** `origemDoAcesso(a.face_id)` → `origemEfetiva(a)`; ids de pedido/chamada vêm das colunas; pessoa:
`id_morador` → mapa de moradores (inclusive `funcionario`), `id_prestador` → mapa de prestadores, visitante →
chave `id_visita ?? id_pessoa_ref ?? id_pessoa` no `resolverInfoVisitantesPorIdAcessoFacial` (a visita exata dá o
apto certo); histórico (427) com `OR [{ id_pessoa_ref: in }, legado]`, agrupado por `id_pessoa_ref ?? id_pessoa`.
**Testes:**
- `funcionario com id_morador mostra a foto do morador, não a do prestador de mesmo id`
- `abertura interfone_direto com id_chamada usa a foto daquela chamada (sem janela de tempo)`
- `origem portaria_virtual + id_pedido mostra "Liberado por" do pedido mesmo com face_id sem marcador`
- `linha antiga (origem NULL) continua pelo marcador do face_id`
- `visitante com id_visita mostra o apto daquela visita`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/dashboard` · tsc.
**Commit:** `refactor(dashboard): eventos pelas colunas de origem e pessoa`

### T7 — relatórios, espinha e exportação

**Arquivos:** `relatorios/eventos-espinha.ts` (141, 165), `relatorios/relatorios.service.ts` (1370–1490),
`relatorios/condominios-export.service.ts` (`origemDoRegistro`, 36); specs `relatorios/relatorios.eventos-paginacao.spec.ts`
(tabela SQLite `Acessos_Facial` ganha `origem, id_visita, id_pessoa_ref, id_visitante`),
novo `relatorios/relatorios.eventos-colunas.spec.ts`, `relatorios/condominios-export.onda-dados.spec.ts`.
**Mudanças:**
- `semFacialEquivalente`: migrado `(af.id_visita = v.id OR (af.id_visita IS NULL AND af.id_pessoa = v.id AND af.tipo_pessoa = CASE…))`;
  legado `(af.id_visitante = v.id OR (af.id_visitante IS NULL AND <igual a hoje>))`.
- `semAberturaDoInterfone`: `(af.origem IN ('portaria_virtual','portaria_interfone','morador_interfone','interfone_direto') OR (af.origem IS NULL AND SUBSTRING(af.face_id,1,10) = 'interfone:'))`
  e `(af.id_visita = v.id OR af.id_pessoa_ref = v.id_pessoa OR (af.id_pessoa_ref IS NULL AND af.id_pessoa = v.id_pessoa))`.
- Hidratação: mesma resolução de pessoa do T6 (morador/prestador/visitante pelas colunas).
- `origemDoRegistro(a)` usa `origemEfetiva(a)`.
**Testes:**
- `entrada manual some quando há facial com id_visita = v.id (id_pessoa legado diferente)`
- `entrada manual some quando há abertura origem portaria_interfone com id_visita, mesmo com face_id sem marcador`
- `linha antiga sem colunas continua deduplicando pelo id_pessoa`
- `hidratação: funcionario com id_morador sai com o apto do morador`
- `CSV: Origem vem da coluna (interfone_direto → "Interfone", qrcode_dinamico → "QR Code / PIN")`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/relatorios` · tsc.
**Commit:** `refactor(relatorios): log de eventos e exportação pelas colunas tipadas`

### T8 — ficha do visitante e histórico do morador

**Arquivos:** `visitantes/visitantes.service.ts` (4541, 5281), `moradores/moradores.service.ts` (951); novos
`visitantes/ficha-colunas-tipadas.spec.ts`, `moradores/moradores-historico-acessos.spec.ts`.
**Mudanças:** ficha migrada: `id_condominio` + `OR [{ id_pessoa_ref: v.id_pessoa }, { id_visita: { in: ids das visitas } },
{ id_pessoa_ref: null, id_visita: null, tipo_pessoa: { in: [...] }, id_pessoa: v.id_pessoa }]`; `visitaNoHorario`
usa `a.id_visita` quando houver. Ficha legado: `id_visitante` + fallback. Morador: `wherePessoaDoEvento('morador', …)`.
**Testes:**
- `ficha migrada mostra a entrada facial de sucesso gravada com o id da Visita` (regressão do bug do comentário de 4531)
- `evento com id_visita cai naquela visita, não pela janela de horário`
- `ficha legado lê id_visitante`
- `histórico do morador inclui evento com id_morador e tipo funcionario`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/visitantes apps/api/src/app/moradores` · tsc.
**Commit:** `fix(visitantes,moradores): históricos pela pessoa tipada do evento`

### T9 — feed do app (`getMeusEventos`)

**Arquivo:** `auth/mobile-auth.service.ts` (1864, 2190, 2202 e montagem 1977–2070, 2265–2360); novo
`auth/meus-eventos-colunas-tipadas.spec.ts`.
**Mudanças:** morador: `wherePessoaDoEvento('morador', moradorIds, ['morador'])`; visitantes: `id_condominio` +
`OR [{ id_visita: { in } }, { id_pessoa_ref: { in } }, legado]`; `id_visita` do item = `e.id_visita ?? <mapa atual>`;
`jaVeioDoFacial` e `tipoAtualPorId/fotoPorId` pela chave tipada. Formato da resposta idêntico.
**Testes:**
- `id_visita do item vem da coluna do evento`
- `entrada facial com id_visita não duplica a entrada manual da mesma visita`
- `morador vê o evento com id_morador`
- `linha antiga (colunas null) continua no feed como hoje`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/auth` (todas as `meus-eventos-*` verdes) · tsc.
**Commit:** `refactor(app-feed): meus eventos pelas colunas tipadas (contrato igual)`

### T10 — foto da entrada pelo interfone, retenção de fotos, ocupação

**Arquivos:** `common/entrada-interfone.util.ts` (`fotosDaEntradaPeloInterfone`), `interfone/interfone-foto.service.ts`
(`tickFotosSemVisita`, 414), `areas-sociais/areas-sociais.service.ts` (621); testes em
`common/entrada-interfone.util.spec.ts`, `interfone/interfone-foto.retencao-onda-dados.spec.ts`, novo
`areas-sociais/areas-sociais.ocupacao.spec.ts`.
**Mudanças:**
- Fotos: primeiro eventos com `id_visita IN (visitas)` e `id_chamada` não nulo → foto daquela chamada; o casamento
  por Pessoa + janela fica só para as visitas que sobrarem.
- Retenção: `where: { OR: [{ id_chamada: { in: ids } }, { id_pedido: { in: pedidoIds } }, { origem: null, face_id: { in: marcadores } }] }`,
  `select` com `id_chamada, id_pedido, face_id`; vinculadas por coluna, marcador só no fallback.
- Ocupação: chave `COALESCE(CONCAT('mor#',af.id_morador), CONCAT('pre#',af.id_prestador), CONCAT('pes#',af.id_pessoa_ref), CONCAT('vis#',af.id_visitante), CONCAT(af.tipo_pessoa,'#',af.id_pessoa), af.face_id)`.
**Testes:**
- `foto da entrada pela id_chamada do evento com id_visita (sem janela)`
- `retenção mantém a foto da chamada com evento id_chamada mesmo com face_id sem marcador`
- `retenção mantém a foto da chamada cujo pedido tem evento com id_pedido`
- `retenção continua aceitando o marcador em linha antiga (origem null)`
- `ocupação agrupa pela coluna tipada (SQL gerado contém id_pessoa_ref e id_morador no COALESCE)`
**Comandos:** `npx jest -c apps/api/jest.config.cts apps/api/src/app/common apps/api/src/app/interfone apps/api/src/app/areas-sociais` · tsc.
**Commit:** `refactor(interfone,areas): fotos, retenção e ocupação pelas colunas do evento`

---

## G3 — integração e publicação

### T11 — juntar, verificar, aplicar, publicar

1. Mesclar G0 → G1 → G2 na branch de integração (conflitos esperados só em `facial.service.ts`, já sequenciado).
2. `npx prisma generate --schema=prisma/schema.prisma`; `npx tsc --noEmit -p apps/api/tsconfig.app.json` → 0;
   `npx jest -c apps/api/jest.config.cts apps/api/src/app` → verde (mesmo número de specs + as novas).
3. Varredura: `grep -rn "origemDoAcesso(" apps/api/src/app --include=*.ts | grep -v spec` → só
   `common/evento-acesso.util.ts` e `origem-acesso.util.ts`; nenhum leitor de `Acessos_Facial` filtra só por
   `id_pessoa` sem a coluna tipada (conferir a lista R1–R33 do mapa).
4. RDS (CloudShell + túnel, conta 850401152034 conferida): aditivo → verificação (tudo OK) → pré-checagem →
   backfill → backfill-verificação (guardar as contagens).
5. Push master + main (deploy-api.yml do main publica; conferir "Verify deployed version").
6. Backfill de novo (idempotente) e backfill-verificação.
7. Smoke só de leitura em produção: dashboard (últimos eventos), Log de Eventos, ficha de um visitante de teste,
   feed do app no emulador (`/dashboard/meus-eventos`), CSV de acessos. Uma abertura pelo interfone de bancada, se
   houver, e conferir no banco `origem`/`id_chamada`/`id_visita` da linha nova.
8. Atualizar `docs/operacao/runbooks.md` (como ler a origem/pessoa do evento; rollback) e a nota do vault se o dono pedir.

### T12 (opcional) — console
Acrescentar `origem?`, `id_chamada?`, `id_visita?`, `id_pessoa_ref?`, `id_morador?` à interface `AcessoFacial` em
`apps/portaria-web/src/app/terminais-faciais/terminais-faciais.service.ts`. Sem uso vivo hoje; só tipo.
`npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/terminais-faciais`.

## Fora deste plano (fase C, depois)
Parar de gravar marcadores em `face_id`; remover os fallbacks legados; aposentar `id_visitante` com `Visitantes`;
`id_credencial`/`id_atendimento_delivery` se algum leitor precisar; expurgo/retensão de `Acessos_Facial` (LGPD).
