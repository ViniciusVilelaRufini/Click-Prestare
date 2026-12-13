# PIN digitado e QR do passe no terminal facial — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O visitante com visita válida entra num portão que só tem o terminal facial digitando o PIN ou mostrando o QR do passe, em Intelbras/Dahua, Hikvision e Control iD, inclusive sem internet.

**Architecture:** A nuvem grava no aparelho UM usuário por visitante com PIN (ID no aparelho = PIN, senha = PIN, cartão = número do QR do facial derivado por HMAC), com a mesma janela/usos do rosto; o aparelho decide sozinho. O agente passa a ler aberturas por senha/cartão/QR e repassa o método; a nuvem resolve o ID numérico pela tabela `Facial_Credenciais` e segue o caminho de entrada já existente. Capacidades por fabricante (`fabricantes.ts`) dizem o que gravar e montam a instrução ao visitante.

**Tech Stack:** NestJS + Prisma (MySQL/RDS) em `click-cond-web/apps/api`; agente Node em `click-cond-web/agent` (testes `node --test`, harness `agent/harness`); console Angular `click-cond-web/apps/portaria-web`; app Flutter `click-cond-app/click-cond-app`.

**Spec:** `docs/superpowers/specs/2026-12-13-pin-e-qr-no-facial-design.md`

## Global Constraints
- PIN: 6 dígitos, `100000–999999`, único no banco (`gerarPinUnicoVisita`). ID no aparelho = PIN; senha = PIN.
- Número do QR do facial: 12 dígitos numéricos, primeiro dígito ≠ 0, `numeroQrFacial(idVisita, pin)` = HMAC-SHA256 com o segredo `FACIAL_QR_SEGREDO` (fallback: o segredo de credenciais já usado em `credenciais.service.ts`), nunca gravado em log.
- Um usuário só por visitante no aparelho (rosto + senha + cartão); usos do aparelho = os mesmos `userTimes` do rosto.
- Nunca sobrescrever nem apagar no aparelho um ID numérico que não esteja em `Facial_Credenciais` daquele device.
- Nada é ligado/desligado por fabricante: tudo vale ao publicar (decisão do dono, jeito B). QR por família: dahua(intelbras)=true, control_id=true, hikvision=false; o device pode sobrescrever (`Facial_Devices.qr_no_facial`: 'le' | 'nao_le' | null).
- Modo de verificação do terminal e bloqueio por tentativas do aparelho: só por ação do administrador no console.
- PIN e número do QR: nunca em log (usar `cred:<id>`/mascarado como hoje).
- App novo só no emulador; nada vai às lojas.
- Textos ao visitante (exatos):
  - id_e_senha: `No facial do {portão}, toque em Senha, digite {PIN} no ID e de novo {PIN} na senha.`
  - so_pin: `No facial do {portão}, toque no teclado e digite {PIN}.`
  - leitor (qrcode_reader): `Digite no leitor do portão.` (o de hoje)
  - com QR do facial: acrescentar ` Ou mostre o QR do passe para a câmera do facial.`

## Review Focus
1. Visitante que entra pelo rosto e repassa o PIN, sem internet: o mesmo usuário/contador tem de barrar a 2ª passagem (Dahua `UseTime`) — teste no Task 4.
2. PIN que coincide com um ID numérico cadastrado à mão no aparelho: não sobrescrever, marcar `conflito`, instrução volta ao texto padrão para aquele portão — teste no Task 4 e Task 9.
3. Evento de senha que chega em replay depois do PIN zerado (saída): resolver pela `Facial_Credenciais`, não por `Visitas.codigo_acesso` — teste no Task 5.
4. Visita encerrada/bloqueada/vencida: a credencial sai do aparelho em todos os caminhos em que o rosto sai hoje (remoção usa o ID que está em `Facial_Credenciais`, não `pessoa_N`) — teste no Task 4.
5. Visitante sem foto/sem consentimento com PIN válido: hoje `syncPessoa` retorna `no_photo`; passa a gravar usuário sem rosto com senha/cartão — teste no Task 4.

---

### Task 1: Banco — tabela de credenciais e colunas do device

**Files:**
- Create: `click-cond-web/prisma/manual_2026_12_13_pin_qr_facial.sql`
- Modify: `click-cond-web/prisma/schema.prisma` (+ `apps/api/src/app/prisma/generated` via `npx prisma generate`)

**Interfaces — Produces:**
- Model `Facial_Credenciais { id Int @id @default(autoincrement()); id_condominio Int; id_device Int; id_pessoa Int; id_visita Int; id_no_aparelho String @db.VarChar(20); status String @db.VarChar(12) /* 'gravada'|'removida'|'conflito'|'erro' */; erro String? @db.VarChar(255); criado_em DateTime @default(now()); atualizado_em DateTime @updatedAt; removido_em DateTime? }` com `@@index([id_device, id_no_aparelho])`, `@@index([id_visita])`, `@@index([id_pessoa])`.
- `Facial_Devices.qr_no_facial String? @db.VarChar(8)` ('le'|'nao_le'|null) e `Facial_Devices.ids_alheios String? @db.Text` (JSON array de IDs numéricos de 6 dígitos que existem no aparelho e não são nossos).

- [ ] Step 1: SQL idempotente (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN` protegido por checagem em `information_schema`), FK lógica só por índice (sem FK física, padrão dos eventos).
- [ ] Step 2: schema.prisma + `npx prisma generate`; `npx tsc -p apps/api/tsconfig.app.json --noEmit` → exit 0.
- [ ] Step 3: Commit `feat(db): Facial_Credenciais e colunas qr_no_facial/ids_alheios`.

### Task 2: Capacidades de credencial por fabricante + número do QR

**Files:**
- Modify: `click-cond-web/apps/api/src/app/facial/fabricantes.ts`
- Create: `click-cond-web/apps/api/src/app/facial/credencial-facial.util.ts`
- Test: `click-cond-web/apps/api/src/app/facial/credencial-facial.util.spec.ts`

**Interfaces — Produces:**
- `CapacidadesFabricante` ganha `senha: 'id_e_senha' | 'so_pin' | null` e `qr: boolean` (dahua/intelbras: `'id_e_senha'`, true; hikvision: `'so_pin'`, false; control_id: `'so_pin'`, true; demais: null, false).
- `capacidadeCredencial(device: { fabricante: string|null; tipo: string|null; qr_no_facial?: string|null }): { senha: 'id_e_senha'|'so_pin'|null; qr: boolean }` (tipo ≠ 'facial' → `{senha:null, qr:false}`; `qr_no_facial` 'le'/'nao_le' sobrescreve).
- `numeroQrFacial(idVisita: number, pin: string, segredo?: string): string` — 12 dígitos, 1º ≠ 0, determinístico.
- `ehIdDeCredencial(id: string): boolean` — `/^[1-9]\d{5}$/`.

- [ ] Step 1: testes: matriz por fabricante; override `qr_no_facial`; `numeroQrFacial(42,'123456')` tem 12 dígitos, `/^[1-9]\d{11}$/`, é estável, muda com o PIN e com a visita; `ehIdDeCredencial('123456')` true, `('012345'|'12345'|'pessoa_1')` false.
- [ ] Step 2: rodar `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial/credencial-facial.util.spec.ts` → FAIL; implementar; PASS.
- [ ] Step 3: Commit.

### Task 3: Comando do agente aceita credencial (contrato nuvem→agente)

**Files:**
- Modify: `click-cond-web/apps/api/src/app/facial/agent-bridge.service.ts` (`AgentCommandInput`), `click-cond-web/apps/api/src/app/facial/facial-device-client.service.ts` (`EnrollPayload`, `enrollPerson`, `updatePerson`)
- Test: spec existente do device-client (estender) ou `facial-device-client.credencial.spec.ts`

**Interfaces — Produces:**
- `EnrollPayload.credencial?: { senha: string; cartao?: string; modo: 'id_e_senha'|'so_pin' }` — repassado intacto em `AgentCommandInput.credencial`. `fotoBase64` passa a ser opcional no enroll quando há `credencial`.
- [ ] Step 1: teste: `enrollPerson(cfg, {externalId:'123456', nome:'X', credencial:{senha:'123456', cartao:'987654321012', modo:'id_e_senha'}})` enfileira comando com `credencial` igual e sem `fotoBase64`; sem `credencial` e sem foto continua recusado como hoje.
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 4: Sincronização grava/remove a credencial (núcleo)

**Files:**
- Modify: `click-cond-web/apps/api/src/app/facial/facial.service.ts` (`syncPessoaComLock` ~4512, `pushPessoaToDevices` ~4670, `unsyncPessoa` ~4450)
- Create: `click-cond-web/apps/api/src/app/facial/credenciais-facial.repo.ts` (acesso a `Facial_Credenciais`)
- Test: `click-cond-web/apps/api/src/app/facial/facial.credencial-pin.spec.ts`

**Interfaces:**
- Consumes: Task 1 model, Task 2 `capacidadeCredencial`/`numeroQrFacial`, Task 3 `credencial`.
- Produces: `CredenciaisFacialRepo` com `registrar(d: {idCondominio,idDevice,idPessoa,idVisita,idNoAparelho,status,erro?})`, `ativasDaPessoa(idPessoa): Promise<{idDevice,idNoAparelho,idVisita}[]>`, `marcarRemovida(idDevice, idNoAparelho)`, `resolver(idDevice, idNoAparelho): Promise<{idPessoa,idVisita}|null>` (a mais recente, inclusive removida).

Regras (spec 5.1):
- `syncPessoaComLock`: `podeRosto = temFotoDeRosto && consentimento && autorizado`; `temCredencial = visitaAtiva escolhida tem codigo_acesso && liberado===1 && autorizado`. Sem nenhum dos dois: comportamento de hoje. Só credencial: segue para `pushPessoaToDevices` sem foto.
- `pushPessoaToDevices`, por device: `cap = capacidadeCredencial(device)`; se `temCredencial && cap.senha` → `externalId = pin`, `credencial = {senha: pin, cartao: cap.qr ? numeroQrFacial(visita.id,pin) : undefined, modo: cap.senha}`; senão `externalId = pessoa_${id}` e, sem rosto, remove/pula o device.
  - Antes de gravar PIN: se `pin` está em `ids_alheios` do device → `registrar(status:'conflito')`, não grava credencial nesse device (rosto segue como `pessoa_N` se houver).
  - Troca de ID (pessoa_N ↔ PIN, ou PIN antigo → novo): remove o ID anterior (de `ativasDaPessoa`/`pessoa.face_id`) antes do enroll; `marcarRemovida`.
  - Resultado ok → `registrar(status:'gravada')`.
- `unsyncPessoa` e todo caminho que remove o rosto removem também os IDs de `ativasDaPessoa` e marcam removidos.

- [ ] Step 1: testes (mocks do client/prisma no estilo de `facial.sync-pessoas.spec.ts`):
  - `visitante sem foto com PIN válido grava usuário id=PIN com senha e cartão (dahua)` → `enrollPerson` chamado com `externalId:'123456'`, `credencial.modo:'id_e_senha'`, `credencial.cartao` = `numeroQrFacial(visita.id,'123456')`, sem `fotoBase64`; `Facial_Credenciais` `gravada`.
  - `com rosto e PIN: um enroll só, id=PIN, com foto e credencial, userTimes do rosto` (Review Focus 1).
  - `hikvision: credencial modo so_pin e sem cartão`.
  - `PIN em ids_alheios do device: status conflito, nenhum enroll com id=PIN nesse device` (Review Focus 2).
  - `visita encerrada (codigo_acesso null): remove o id=PIN do aparelho e marca removida` (Review Focus 4).
  - `PIN trocado: remove o id antigo antes de gravar o novo`.
  - `sem PIN e sem foto: retorno no_photo como hoje`.
- [ ] Step 2: FAIL → implementar → PASS; rodar `npx jest -c apps/api/jest.config.cts apps/api/src/app/facial` → tudo verde.
- [ ] Step 3: Commit.

### Task 5: Evento de senha/cartão/QR resolve a visita

**Files:**
- Modify: `click-cond-web/apps/api/src/app/facial/facial.service.ts` (`processAgentEvent` ~6646, `runWebhook` ~6995/~7311, `WebhookEventDto` ~545), rótulos em `apps/api/src/app/dashboard/evento-facial.util.ts` e `common/evento-acesso.util.ts`
- Test: `click-cond-web/apps/api/src/app/facial/facial.evento-credencial.spec.ts`

**Interfaces:**
- Consumes: `CredenciaisFacialRepo.resolver`, `ehIdDeCredencial`.
- Produces: `WebhookEventDto.metodo?: 'face'|'senha'|'cartao'|'qr'`; evento com `external_id` que `ehIdDeCredencial` e `resolver(idDevice, id)` acha → tratado como `pessoa_${idPessoa}` presa à `idVisita` (mesmo caminho do rosto/visita, com janela, dias, bloqueio, liberado, baixa, saída, apagar PIN na saída). Origem gravada: `'pin_facial'` (senha) ou `'qr_facial'` (qr/cartao); rótulos "PIN no facial" / "QR no facial".
- Recusa pela regra da nuvem com o aparelho já tendo aberto: grava o evento com motivo, remove a credencial (`unsyncPessoa`) e avisa a portaria pelo mesmo canal de alerta já usado para negação.

- [ ] Step 1: testes: `senha do PIN 123456 resolve a visita e registra entrada com origem pin_facial`; `replay (backlog) depois do PIN zerado resolve pela Facial_Credenciais` (Review Focus 3); `id numérico sem credencial é ignorado (não é nosso)`; `qr do facial grava origem qr_facial`; `visita bloqueada: evento negado + credencial removida`.
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 6: Agente — contrato, Dahua/Intelbras (gravar e ler)

**Files:**
- Modify: `click-cond-web/agent/src/drivers/dahua-facial.js` (`dahuaEnroll` ~206, `consumeDahuaEvents` ~773, `buscarDesde` ~939), `click-cond-web/agent/src/index.js` (`forwardAccessEvent` ~1032), `click-cond-web/agent/src/drivers/comum/fantasmas.js`, `click-cond-web/agent/src/drivers/registro.js` (capacidades)
- Test: `click-cond-web/agent/test/drivers-dahua-facial.test.js`, `click-cond-web/agent/test/index-forward-metodo.test.js`

**Interfaces — Produces:**
- `cmd.credencial` (Task 3) → Dahua: `UserList[0].Password = credencial.senha`; se `credencial.cartao`: `POST /cgi-bin/AccessCard.cgi?action=insertMulti` `{CardList:[{CardNo: cartao, UserID: userId, CardType: 0, CardStatus: 0}]}` depois do usuário (o removeMulti do usuário já leva o cartão). Sem `fotoBase64` não sobe rosto. Impressão do cadastro (A10) inclui `senha`/`cartao`.
- Eventos ao vivo: `consumeDahuaEvents` também processa `Code=AccessControl` com `Status=1`, `UserID` preenchido, `ErrorCode=0`; `metodo` por `Method` (0/21/26 → 'senha'; 1/4/14/43 → 'qr' quando Method∈{14,43} senão 'cartao'; 15 → 'face'). Não duplicar o `_DoorFace_` (o `AccessControl` com Method 15 é ignorado).
- Replay: cada registro leva `metodo` pelo `Method` do `AccessControlCardRec` (campo `Method` do INI), default 'face'.
- `forwardAccessEvent` envia `metodo` quando presente.
- `driver.capacidades = { senha: 'id_e_senha', qr: true }` exportado; `NOSSO_EXTERNAL_ID` ganha a alternativa `^[1-9]\d{5}$` **apenas na listagem para a nuvem** (a nuvem decide pela `Facial_Credenciais`; o agente nunca remove sozinho numérico).
- [ ] Step 1: testes: enroll com credencial manda `Password` e chama `AccessCard insertMulti` com o `CardNo`; sem foto não chama `AccessFace`; parser de `AccessControl` Method 21 → `{UserID:'123456', metodo:'senha'}`; Method 14 → 'qr'; Method 15 ignorado; replay com `Method=21` → 'senha'; forward inclui `metodo`.
- [ ] Step 2: FAIL → implementar → PASS (`cd agent && npm test`). Commit.

### Task 7: Agente — Hikvision

**Files:** Modify `click-cond-web/agent/src/drivers/hikvision-facial.js`; Test `agent/test/drivers-hikvision-facial.test.js`
**Interfaces — Produces:** `credencial` → `UserInfo.password = senha`, `userVerifyMode: 'cardOrfaceOrPw'`, `maxOpenDoorTime` = `userTimes` quando > 0 (0 = sem limite); cartão em `POST /ISAPI/AccessControl/CardInfo/Record?format=json` `{CardInfo:{employeeNo, cardNo, cardType:'normalCard'}}` (fallback `CardInfo/Modify`). Eventos: `parseEventoHikvision` lê `currentVerifyMode` → 'senha' (contém `Pw` sem `face`), 'cartao' (`card`), 'qr' (`qr`), senão 'face'; replay idem. `capacidades = { senha: 'so_pin', qr: false }`.
- [ ] Step 1: testes de enroll (password, userVerifyMode, maxOpenDoorTime, CardInfo) e de parser por `currentVerifyMode`.
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 8: Agente — Control iD

**Files:** Modify `click-cond-web/agent/src/drivers/controlid-facial.js`; Test `agent/test/drivers-controlid-facial.test.js`
**Interfaces — Produces:** `credencial` → após criar/achar o usuário: `create_objects` `pins` `{value: senha, user_id}` (substitui o existente do usuário: `destroy_objects pins where user_id`) e, se `cartao`, `cards` `{value: Number(cartao), user_id}` (idem). Eventos: `access_logs` com `pin_value` → 'senha'; `qrcode_value` → 'qr'; `card_value` → 'cartao'; só `event == 7` (liberado). `capacidades = { senha: 'so_pin', qr: true }`.
- [ ] Step 1: testes de enroll (pins/cards recriados) e parser (`event 7` + `pin_value` → senha; `event 6` ignorado).
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 9: Harness — simulador com senha/cartão e fantasmas numéricos

**Files:** Modify `click-cond-web/agent/harness/mock-device.js`, `click-cond-web/agent/harness/run.js`; API: `facial.service.ts` `tickFantasmas` (~6242) e o recebimento do `list_users`
**Interfaces — Produces:**
- Mocks: Dahua guarda `Password` e `AccessCard`; Hik `CardInfo/Record`, `password`; Control iD `pins`/`cards`; cada um emite um evento de abertura por senha.
- Nuvem: ao receber a listagem, IDs `ehIdDeCredencial` que não estão em `Facial_Credenciais` daquele device vão para `Facial_Devices.ids_alheios` (JSON) e **nunca** para remoção; os que estão e não deveriam mais existir são removidos.
- `gerarPinUnicoVisita(prisma, { idCondominio? })` evita PINs presentes em `ids_alheios` de qualquer device do condomínio.
- [ ] Step 1: harness: por marca, enroll com credencial e evento de senha chegando à nuvem falsa com `metodo:'senha'` e `external_id` = PIN.
- [ ] Step 2: specs API: `id numérico alheio vai para ids_alheios e não é removido`; `PIN gerado evita ids_alheios`.
- [ ] Step 3: `cd agent && npm test && node harness/run.js` verde; jest facial verde. Commit.

### Task 10: Instrução ao visitante (API) e app

**Files:**
- Create: `click-cond-web/apps/api/src/app/facial/instrucao-pin.util.ts` (+ spec)
- Modify: pontos que devolvem PIN ao morador/app: `interfone/interfone-acoes.service.ts` (~1001–1124), `interfone/interfone-cadastro.service.ts` (~716/769/852), `visitantes/visitantes.service.ts` `findAllMobile` (~5200)
- Modify app: `click-cond-app/click-cond-app/lib/pages/shared/interfone/controles_chamada.dart` (`textoDoPin` aceita `instrucao`), `tela_chamada.dart` repassa; teste `test/interfone/...` existente
**Interfaces — Produces:** `instrucaoPin(devices: {nome, tipo, fabricante, qr_no_facial}[], pin: string, temPasse: boolean): string` com os textos exatos das Global Constraints (um trecho por portão facial com capacidade; leitor → texto de hoje; nenhum → texto de hoje). Respostas da API ganham `instrucao_pin`. `textoDoPin(..., instrucao)` usa `Seu código de acesso ao {cond} é {pin}. Vale {vale}. {instrucao}` quando vier.
- [ ] Step 1: specs dos textos (id_e_senha, so_pin, leitor, com QR, dois portões); teste Dart do `textoDoPin` com e sem instrução.
- [ ] Step 2: FAIL → implementar → PASS (jest; `flutter test` no arquivo). Commit.

### Task 11: QR do facial no passe

**Files:** Modify `click-cond-web/apps/api/src/app/credenciais/credenciais.service.ts` (`linkVisita` ~146, `lerPassePublico` ~203), `click-cond-web/apps/portaria-web/src/app/passe/passe-page.component.ts` (+ html/spec)
**Interfaces — Produces:** `lerPassePublico` devolve `qr_facial?: string` (= `numeroQrFacial`) quando algum device facial do condomínio tem `capacidadeCredencial(...).qr`, independente de `qr_app_habilitado`; `linkVisita` permitido quando `qr_app_habilitado` OU há facial com QR. A página mostra "Mostre este QR para a câmera do facial" com o QR do número; o P1 continua quando `qr_app_habilitado`.
- [ ] Step 1: specs: passe com facial QR e flag desligada → 200 com `qr_facial` e sem `codigo`; com flag → os dois; sem facial QR e sem flag → 404 de hoje. Teste do componente renderizando o QR do facial.
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 12: Console — capacidade por terminal, QR lê/não lê, modo de verificação

**Files:** API `facial.controller.ts`/`facial.service.ts` (PATCH `qr_no_facial`, comando `modo_verificacao` ler/ajustar), agente (comando `modo_verificacao` em Dahua: `configManager.cgi?action=getConfig&name=AccessControl` / `setConfig&AccessControl[0].Method=35`; Hik/Control iD: responde `{ok:true, porUsuario:true}`), console `portaria-web/.../terminais-faciais-page.component.*`
**Interfaces — Produces:** no detalhe do terminal: "PIN no facial: ID + senha / só o PIN / não suportado", "QR no facial: lê / não lê" (alternável), "Modo do terminal aceita senha/cartão: sim/não" com botão "Ajustar o modo do terminal", e a lista de conflitos (`Facial_Credenciais.status='conflito'`).
- [ ] Step 1: specs API do PATCH (só síndico/admin como os demais PATCH de device) e do comando; teste do agente para `modo_verificacao` Dahua (lê `Method`, ajusta para 35); spec do componente.
- [ ] Step 2: FAIL → implementar → PASS. Commit.

### Task 13: Verificação completa, SQL no RDS e publicação
- [ ] `cd click-cond-web && npx tsc -p apps/api/tsconfig.app.json --noEmit` → 0; `npx jest -c apps/api/jest.config.cts` → só a suíte pré-existente `relatorios.exportacao-rastro` falhando; `cd agent && npm test && node harness/run.js`; testes do portaria-web afetados; `flutter test` dos arquivos tocados.
- [ ] Revisão do branch inteiro por um revisor novo.
- [ ] SQL `manual_2026_12_13_pin_qr_facial.sql` no RDS pelo CloudShell (túnel), conferir colunas/tabela.
- [ ] Push master → main; conferir Deploy API (EB, passo de versão), Amplify do console, saúde.
- [ ] Agente: release pelo fluxo de sempre (tag `agent-vYYYY.MM.DD`), auto-atualização.
- [ ] Memória e relatório em `docs/operacao`.
