# Onda final de correções — relatório

Branch `feat/pin-qr-no-facial` (worktree C:/w/ia-d-int). Nada foi enviado (sem push).

## Commits

| Commit | Escopo |
|---|---|
| `3c56908d` | agente: C1 (capacidade), C2a (3 drivers), I1 (3 drivers), I2 (Hikvision minor + harness), M6, M9 |
| `79f20a34` | nuvem: C1 (ponte/poll/sync/console API), C2b, I1 nuvem, M1, M5 |
| `29b1b105` | nuvem: I3 + C1 na instrução e no QR do passe, M2 |
| `8210dbdd` | console: aviso de C1 no bloco "Credencial no facial" |

## Por item

### C1 — Nuvem nova + agente antigo
- **Agente**: `agent/src/core/capacidades.js` declara `credencial_facial` (poll e telemetria).
- **Ponte** (`agent-bridge.service.ts`): `marcarCapacidadeCredencial(idCond, declara)` grava no estado compartilhado (`facial:agente-credencial:<id>`, TTL 15 min, 1 escrita/min/valor por instância); `agenteFalaCredencial(idCond)` → `true | false | null` (null = não se sabe).
- **Poll** (`agent.controller.ts` condoPoll): marca a capacidade pelo `?capacidades=`; falha não derruba o poll.
- **Sync** (`facial.service.ts`): `false` → terminal "só rosto" (`SEM_CREDENCIAL`: pessoa_N, nenhum comando com `credencial`, nenhum ID = PIN; PIN nosso existente sai). `null` → mesmo caminho do "agente fora" (nada de credencial gravado/removido; com credencial existente fica pendente).
- **Instrução** (`instrucao-pin.util.ts`): `devicesParaInstrucao` anexa `agente_credencial`; só `true` deixa citar facial/QR.
- **Passe** (`credenciais.service.ts` `facialLeQr`): QR do facial só com o agente declarando.
- **Console**: API `credencialDoTerminal` devolve `agente_credencial` e `aviso_agente` = "Atualize o Agente Local para usar PIN/QR no facial"; o bloco do console mostra o aviso (`[data-aviso-agente]`).
- Testes: `agent/test/core-capacidades.test.js` (novo), `linear-driver.test.js` (lista); API `credencial-capacidade-agente.spec.ts` (novo: ponte, poll com/sem, console), `facial.credencial-pin.spec.ts` (contrato: sem capacidade → enroll só pessoa_N sem credencial; com → fluxo novo; desconhecido → como fora; desconhecido com PIN gravado → nada escrito/removido), `instrucao-pin.util.spec.ts`, `credenciais.spec.ts`, `visitantes.pin-morador.spec.ts`, `cadastro-morador.spec.ts`, console `terminais-faciais-page.credencial.spec.ts`.
- RED: agente 1 falha (`C1: declara credencial_facial`); API 5/5 falhas no spec novo, 4 falhas no contrato do sync, 1 no passe, 2 na instrução C1, 1 no console. GREEN: todos passando.

### C2 — Recusa da credencial não tira o rosto
- **(a) drivers**:
  - Dahua: `AccessCard insertMulti` recusado (limpeza dos antigos já confirmada) → mantém usuário+senha+rosto, `{ok:true, cartao:'nao_gravado'}`, memória `CADASTRO_PARCIAL`.
  - Hikvision: cartão novo recusado (Record e Modify) → `{ok:true, cartao:'nao_gravado'}` (e `'gravado'` quando grava); sem `cartao` pedido, `CardInfo/Search` sem resposta não bloqueia o PIN (tenta `CardInfo/Delete` por employeeNo, melhor esforço); `usuarioExiste` sem resposta com `nova=true` continua fail-closed.
  - Control iD: `create_objects cards` recusado → `{...r, cartao:'nao_gravado'}` sem desfazer; card gravado → `cartao:'gravado'`.
- **(b) nuvem**: falha **não transitória** (não conflito) na 1ª gravação com credencial (`!pinJaGravado`), com rosto → `enrollPerson` pessoa_N só com rosto naquele aparelho, linha fica `'erro'`, pessoa pendente; o próximo sync tira o pessoa_N e tenta a credencial. Transitória (`ehFalhaTransitoria`: tempo esgotado/timeout/ECONNRESET/agente desconectado...) não cai no fallback.
- Testes: Dahua "C2 cartão recusado mantém PIN e rosto" (+ variante nova=true), Hikvision "C2 cartão recusado mantém PIN e rosto", "C2 cartão gravado", "C2 sem cartão pedido…", "C2 … usuarioExiste sem resposta continua fail-closed", Control iD "C2 cartão recusado mantém PIN e rosto"; nuvem "credencial recusada mantém o rosto como pessoa_N" (+ transitória sem fallback, sem rosto).
- RED: Dahua 2, Hikvision 3 (cartão recusado, gravado, Search sem resposta), Control iD 1 (+2 testes antigos com o novo `cartao:'gravado'`), nuvem 1. GREEN: todos.

### I1 — Timeout no próprio insert do usuário
- Dahua: `idConfirmadoLivre` (leitura lida e sem usuário) → `CADASTRO_PARCIAL` antes do insert; exceção no insert → `desfazerUsuario` + `ok:false` sem conflito (se o desfazer falha, a marca fica e o reenvio `nova=true` substitui); insert recusado (HTTP) → esquece a marca.
- Hikvision: exceção no `UserInfo/Record` com `nova=true` (ID confirmado livre) → remove o employeeNo (melhor esforço), `ok:false` sem conflito, sem PIN no erro.
- Control iD: exceção no `create_objects users` com matrícula confirmada livre → apaga quem tiver a matrícula (ou o `ctx.criado`), `ok:false` sem conflito.
- Nuvem: `CredencialAtiva` ganhou `erro`; se a linha anterior (nunca gravada) do mesmo PIN/aparelho/pessoa é `'erro'` de transporte (`ehErroDeTransporte`) e o reenvio dá conflito → não vai para `ids_alheios` nem vira `'conflito'`: fica `'erro'` com `MARCA_TALVEZ_NOSSO`, pessoa pendente, sem pessoa_N ao lado; o próximo envio sai com `nova=false`.
- Testes: Dahua 3 (timeout → desfaz; desfazer falha → reenvio não é conflito; insert recusado não marca), Hikvision 1, Control iD 1, nuvem 2 (transporte+conflito → nosso e próximo envio `nova=false` grava; recusa+conflito → continua alheio).
- RED: Dahua 2 (o teste "insert recusado" é guarda e já passava), Hikvision 1, Control iD 1, nuvem 1. GREEN: todos.

### I2 — Hikvision metodo pelo minor
- `metodoDoMinor(major, minor)`: major 5; 75 (0x4b FACE_VERIFY_PASS) e 77 (0x4d EMPLOYEENO_AND_FACE) → `'face'`, 1 (0x01 LEGAL_CARD_PASS) → `'cartao'`, 101 (0x65 EMPLOYEENO_AND_PW_PASS) → `'senha'`; qualquer outro/ausente → sem `metodo`. Stream usa `subEventType`/`majorEventType`, replay usa `minor`/`major`. Fonte documentada no código (HCNetSDK do demo oficial, reproduzido em blog.terrynow.com). `currentVerifyMode` não é mais usado.
- Harness: `eventoSenhaHik` agora emite `currentVerifyMode:'cardOrfaceOrPw'` + `majorEventType:5, subEventType:101`; AcsEvent com `major:5, minor:75`.
- Testes: 3 novos (JSON, XML, replay) no lugar dos de `currentVerifyMode`.
- RED: 3 falhas; harness com o driver antigo + mock novo: `FALHA credencial hik: abertura por senha … "metodo":"face"` (128/3). GREEN: 32/32 e harness 129/2.

### I3 — Instrução só com portão gravado
- `instrucaoPin(devices, pin, temPasse, estado?, categoria='visitante')`: com linhas vivas da visita → só portões com `status:'gravada'` (QR só onde gravado); sem linhas → portões facial com senha, sentido ≠ `saida`, regra ativa permitindo a categoria. `estadoCredencialDasVisitas` agora traz `status`. `devicesParaInstrucao` lê `sentido` e as categorias das regras ativas (`regras_Acesso` + `dispositivos`); falha na leitura das regras = `[]` (nenhum citado). `instrucaoPinDoCondominio` lê `is_prestador` da visita; a lista de visitas passa a categoria.
- Testes: 7 novos em `instrucao-pin.util.spec.ts` + 1 em `visitantes.pin-morador.spec.ts`; fixtures antigos atualizados para o novo contrato (status nas linhas, agente declarado).
- RED: 7 falhas (+1 do `estadoCredencialDasVisitas` com status). GREEN: todos.

### M1 — `criado_em` explícito
- `registrar` cria com `criado_em: new Date()`. Teste no repo spec. RED 1 → GREEN.

### M2 — Control iD `qr:false`
- `fabricantes.ts` família `control_id` `qr:false` (comentado); fixtures de testes que esperavam QR no Control iD agora usam `qr_no_facial:'le'`. RED: matriz por fabricante → GREEN.

### M5 — PATCH qr_no_facial e `marcarQrNaoLe`
- Controller: 400 se o corpo não traz a chave `qr_no_facial` (null explícito continua valendo "padrão").
- `marcarQrNaoLe`: `updateMany where {id, qr_no_facial: null}` — o valor do síndico ('le' forçado) não é sobrescrito; quando grava, auditoria `usuario_nome:'sistema'`, `DEVICE_CHANGE`. Com o valor do síndico mantido, conta como resolvido (a pessoa para de ficar pendente; a linha segue com `qr_nao_gravado`, a instrução não cita o QR dali).
- Testes: controller sem chave → 400; Ruling 14 atualizado (updateMany + auditoria sistema); "síndico forçou lê" → sem sobrescrita/auditoria. RED 3 → GREEN.

### M6 — Control iD `recusa()` mascarada
- `recusa()` passa o corpo cru por `mascararTexto`. Teste "M6 recusa…" RED → GREEN.

### M9 — fantasmas.js
- Comentário corrigido (só Dahua lista numéricos; Ruling 12) e removida a exportação `NOSSO_ID_NA_LISTAGEM` (só o próprio teste a usava). Teste trocado por "o módulo comum não exporta padrão com ID numérico". RED 1 → GREEN.

## Comandos e saídas finais

```
cd click-cond-web
npx jest -c apps/api/jest.config.cts apps/api/src/app/facial apps/api/src/app/interfone apps/api/src/app/visitantes apps/api/src/app/credenciais
  Test Suites: 232 passed, 232 total
  Tests:       3761 passed, 3761 total          (base: 231 / 3731)
npx jest -c apps/api/jest.config.cts apps/api/src/app/guarita apps/api/src/app/common apps/api/src/app/dashboard
  Test Suites: 97 passed, 97 total / Tests: 1304 passed
npx tsc -p apps/api/tsconfig.app.json --noEmit      → sem erros
npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/terminais-faciais
  Test Suites: 14 passed / Tests: 215 passed
cd agent && npm test                               → tests 755, pass 755, fail 0   (base: 744)
node harness/run.js                                → 129 passaram, 2 falharam (as 2 de guarita conhecidas:
                                                      "todo poll declara capacidades=guarita" e "telemetria declara capacidades")
```

## Decisões tomadas (a lista não fechava) e riscos

1. **C1 por condomínio, último poll vale**: um agente antigo via token de dispositivo convivendo com um agente novo do condomínio pode alternar o estado. Sem DB (modo offline de dev) a marca da ponte fica só na memória e a instrução/passe (que leem pelo Prisma) não a veem.
2. **C1 desconhecido (sem poll em 15 min) = agente fora**: nada de credencial é gravado/removido e a instrução/passe deixam de citar o facial enquanto o agente estiver sem falar com a nuvem (falha fechado; volta sozinho no 1º poll).
3. **C2b só na 1ª gravação** (`!pinJaGravado`): falha num update de usuário de PIN já nosso segue o comportamento de antes (pendente/retry) para não criar pessoa_N ao lado de um usuário de PIN que pode continuar lá.
4. **C2a só cobre recusa**: exceção/timeout na gravação do cartão continua desfazendo o usuário (estado incerto); a nuvem trata como transitória.
5. **Hikvision com cartão pedido e `CardInfo/Search` sem resposta** continua fail-closed (usuário desfeito) — a nuvem cai no C2b (pessoa_N com rosto).
6. **I1 nuvem**: a linha `'erro'` marcada `talvez_nosso` nunca é `gravada`; se a visita acabar antes do reenvio, pela Ruling 7 o ID não é apagado do aparelho (fica até a validade). Classificação de "transporte" é por texto do erro (`ehErroDeTransporte`).
7. **I2**: tabela de minor vem do HCNetSDK (via blog que reproduz o demo oficial — a doc ISAPI completa é sob NDA). Terminal em modo só-senha pode emitir outro minor; aí o evento sobe sem `metodo` (a nuvem trata como hoje). Conferir na bancada.
8. **I3**: visita cujas linhas estão todas `'removida'` é tratada como "sem linhas" (portões onde será enviada de novo).
9. **M2**: só o padrão da nuvem mudou; o driver Control iD do agente segue declarando `qr:true` localmente (ele sabe gravar o cartão; quem decide mandar é a nuvem).
10. **M5**: com 'le' forçado pelo síndico, o 3º `nao_gravado` não sobrescreve e conta como resolvido (a pessoa não fica pendente por isso).

## Ruling 16 (correção pedida depois da onda) — "talvez nosso" só com falha do próprio agente

- Problema: `ehErroDeTransporte` aceitava o tempo esgotado da NUVEM ("Tempo esgotado: o agente local não respondeu.") e a marca pré-envio 'gravação não confirmada'. Nenhum dos dois prova que o agente executou e confirmou o ID livre. Sequência ruim: 1º envio expira na nuvem → reenvio: o agente lê o usuário do instalador → conflito → nuvem marcava talvez_nosso → `nova=false` substituía o usuário do instalador → 'gravada' → apagado no fim da visita.
- Correção (`credenciais-facial.repo.ts`): `ehErroDeTransporte` foi substituída por `ehFalhaDoAgenteComIdLivre`, que aceita só as mensagens que os drivers devolvem depois do I1, com o ID confirmado livre ou o insert aceito nesta chamada:
  - Dahua: `falha ao gravar o usuário:` e `falha depois de gravar o usuário:`;
  - Hikvision: `falha ao gravar o usuário:` e `cadastro interrompido:`;
  - Control iD: `Control iD: falha ao gravar o usuário:`;
  - além da própria `MARCA_TALVEZ_NOSSO`.

  O tempo esgotado da nuvem e 'gravação não confirmada' agora levam o conflito seguinte para alheio (status 'conflito' + `ids_alheios`, como antes do I1). `ehFalhaTransitoria` (usada só no C2b, para não gravar pessoa_N ao lado) continua ampla, com timeouts.
- `facial.service.ts`: o ramo I1 usa `ehFalhaDoAgenteComIdLivre`.
- Testes (`facial.credencial-pin.spec.ts`):
  - tempo esgotado da nuvem + conflito → alheio, e o sync seguinte não manda credencial;
  - 'gravação não confirmada' + conflito → alheio, mesma checagem;
  - "falha ao gravar o usuário: socket hang up" + conflito → talvez nosso, e o próximo envio vai com `nova=false` e grava;
  - "falha depois de gravar o usuário: ECONNRESET" + conflito → talvez nosso.
- RED: os 2 casos novos de alheio falharam antes da correção (2 failed). GREEN: pasta facial com 102 suítes e 1468 testes passando; tsc sem erros.
