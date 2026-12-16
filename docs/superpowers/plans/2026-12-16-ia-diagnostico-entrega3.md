# IA que resolve — Entrega 3 (conta do app, interfone, pedir foto nova, lembrete de biometria, Reconhecimento facial no app) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Duas fichas novas no motor das Entregas 1 e 2, mais duas correções novas na ficha Pessoa:
- `app` (F3): conta do app e avisos do morador ou do funcionário do app.
- `interfone` (F6): interfone e portaria remota de uma unidade.
- Na ficha `pessoa`:
  - pedir foto nova ao morador pelo app, com o estado "foto a refazer";
  - lembrar o morador de responder sobre a biometria.

- No app: opção "Reconhecimento facial" para o próprio titular autorizar ou revogar a biometria a qualquer momento (decisão do dono, 16/12).

Toda correção que chega a uma pessoa de fora é `confirmar`, auditada e tem teto.

**Architecture:**
- Fichas novas em `apps/api/src/app/diagnostico/fichas/`.
- Um serviço novo `EnviosService` (`diagnostico/envios.service.ts`) concentra os envios a pessoas:
  - teto por alvo e por condomínio;
  - lock por alvo;
  - registro em tabela nova `diagnostico_envios`.
- O estado "foto a refazer" não é coluna em `Moradores`. Ele é derivado: existe pedido `foto_nova` enviado cuja `ref` (sha256 do valor de `foto_pessoa` no momento do pedido) é igual à da foto atual.
- A IA ganha os ids novos nos enums e no prompt.
- Console e CRM já mostram qualquer execução com botões, então não mudam.

**Tech Stack:** NestJS + Prisma (MySQL/RDS, SQL manual), Firebase Admin (FCM), jest.

**Spec:** `docs/superpowers/specs/2026-12-15-ia-diagnostico-resolucao-design.md`: 4.2, 4.3 (F1 correções novas, F3, F6), 4.7, 8.1, 8.5 e 6 item 3. Base: planos `2026-12-16-ia-diagnostico-entrega1.md` e `-entrega2.md`.

**Ambiente:**
- Worktree `C:/w/ia-entrega3`, branch `feat/ia-entrega3`, a partir de 64d8f1a7.
- `node_modules` é junção para o do outro worktree: **não** rodar `npm install`.
- `npx prisma generate --schema=prisma/schema.prisma` (dentro de `click-cond-web`) pode e deve rodar. O client sai em `apps/api/src/app/prisma/generated`, dentro do worktree.
- Não mexer em `C:/w/suporte-remoto`.

## Levantamento (o que existe e o que falta)

Caminhos relativos a `click-cond-web/` (API em `apps/api/src/app/`) e a `click-cond-app/click-cond-app/` (app).

| Peça | Onde está | Situação |
|---|---|---|
| "Já usou o app" | `moradores/moradores.service.ts:107` `jaAcessouApp` (senha_alterada_em, fcm_token ou Users_Devices) | existe, reaproveitar |
| Modo do "Enviar acesso" | `moradores.service.ts:138` `modoEnvioAcesso` ('link' ou 'senha'); `sendCredentials` em `:1993`, ramo do link em `:2065-2094` | existe |
| Conferência do link | `moradores.service.ts:2203` `conferirLinkRedefinicao`: login com @, e-mail do cadastro = login, teto de 3 por hora em `Redefinicoes_Senha` | existe, privado |
| Envio do link | `auth/mobile-auth.service.ts:3741` `enviarLinkDefinirSenhaOperador` (token de 30 min, papel morador) | existe |
| Menor sem conta | `moradores.service.ts:1999-2006` (sem data de nascimento ou menor de 18 → recusa) | existe |
| Push de teste | `mobile-auth.service.ts:3147` `diagnosticarPush(idUser)`, só o próprio usuário (`mobile-auth.controller.ts:990`); usa `notifications.service.ts:107` `enviarDiagnostico`, que **não** apaga token morto | **falta a variante do operador** |
| Envio comum | `notifications.service.ts:81` `sendPushNotification(token)` (fan-out pelo dono do token); `:241` `enviarParaToken` apaga token morto (`esquecerToken` `:287`, privado) | não há "enviar para o usuário X" |
| Aparelhos | `prisma/schema.prisma:154-195` `Users_Devices`: plataforma, `interfone_versao` (0 sem interfone, 1, 2 tela do pedido, 3 cadastro), `voip_token`, `card_versao`, `alarme_*`, `updated_at` | não há coluna de versão do app; "app antigo" = `interfone_versao` |
| Preferências | `schema.prisma:101-106` `Users.notif_comunicados/encomendas/ocorrencias/visitantes`, `interfone_receber`; tela do app `lib/pages/settings/notification_settings.dart` ("Notificações", "Receber chamadas do portão") | existe |
| Falhas de login do app | `mobile-auth.service.ts:298` `auditarLoginApp`: `audit_logs` com `autor_tipo='user'`, `autor_id=Users.id`, `modulo='auth'`, descrição fixa `'Tentativa de login com senha incorreta no app'` (`:314`); morador `:1210`, funcionário `:1571`. Conta inexistente só vai ao log do servidor (`:320`) | existe; lacuna: e-mail errado não aparece |
| Redefinições | `schema.prisma:2146` `Redefinicoes_Senha` (papel, id_conta, criado_em, usado_em, expira_em); papéis em `mobile-auth.service.ts:3654-3672` | existe |
| Condomínio ativo/em análise | `schema.prisma:246-250` `Condominios.ativo` + `aprovado_em` (0 + nulo = em análise; 0 + preenchido = desativado) | existe |
| Consentimento | `consentimentos/consentimentos.service.ts:114` `pendentes(user)`: `precisaAceitar` = privacidade ausente ou desatualizada **ou** revogada pelo operador; `:447` `autorizouBiometria` | a regra está presa ao JwtPayload, **falta método por idUser** |
| Onde o morador responde a biometria | app `lib/pages/shared/aceite_privacidade.dart:23-60` (`PortaDeEntrada`): a tela só aparece com `precisaAceitar`. Não há outra tela para mudar a resposta (`apiRegistrarConsentimento`, em `lib/controllers/controller_consentimento.dart:28`, só é chamado ali) | lembrete só funciona quando o app vai perguntar; **falta a tela no app** (Task 9) |
| Rotas do titular | `consentimentos/consentimentos.controller.ts`, com `UsuarioAppGuard`: `GET pendentes` (`:19`; devolve `biometria.{respondida, aceita}`), `POST /consentimentos` (`:24`; grava privacidade **e** biometria juntas), `POST revogar-biometria` (`:39`, titular). `revogarBiometria` (`consentimentos.service.ts:268`) grava a recusa, tira o rosto (`unsyncMorador`) e apaga a foto (banco e storage) | revogar já existe; **falta aceitar só a biometria** sem regravar a privacidade |
| Telas do app | `lib/pages/shared/configuracoes/configuracoes_view.dart` (seções "Notificações" `:299` e "Conta" `:312`; "Testar notificação" `:344`); Perfil do morador = `EditMorador` (aberto por `_editProfile`, `lib/pages/sindico/list_condominiums.dart:494`); teste de tela de consentimento em `test/aceite_privacidade_test.dart` | ponto de entrada da opção nova |
| Foto pelo app | app `lib/pages/shared/morador/edit_morador.dart:102-131` → `updateMoradorApi` (`/moradores/update`) → `MobileAuthService.saveMorador` (`mobile-auth.service.ts:5312`), que grava `foto_pessoa` em `:5476` | **bug:** o update não chama `facial.syncMorador`. O `tickSyncRetry` (`facial/facial.service.ts:1024`) só refaz `onlyPending`, então foto trocada pelo app não chega ao facial de quem já estava `synced` |
| Destino do toque no push | app `lib/services/destino_push.dart` | `type` desconhecido só abre o app, então os pushes novos não exigem versão nova |
| Quem pode tocar | `interfone/interfone-push.service.ts:246` `podemTocar(ids, {ignorarPreferencia})`; `:266` `podemReceberPedido`; versões em `:12,17,23` | existe |
| Moradores da unidade | `interfone/interfone.service.ts:1558` `moradoresDaUnidade(idApto)` (Apartamentos_Users) | existe |
| Porteiro online | `interfone.service.ts:1483` `porteirosOnline(idCond)` (Realtime) | existe |
| Chamadas e pedidos | `schema.prisma:2478` `Interfone_Chamadas` (tipo, resultado, motivo_portaria, atendida_por_tipo, tocou_ids, recusas…); `:2692` `Interfone_Pedidos` (estado, alcance_apps, alcance_antigos…) | existe; `atendida_por_nome`, `nome_falado`, `foto`, `ia_*` nunca vão à ficha |
| Configuração do interfone | `schema.prisma:345-366` `interfone_contratado/ativo/transferir`, `central_contratada`, `ia_portao_ativa` | existe |
| Responsável de plantão | `plantao/responsaveis.service.ts:192` `daHora(idCond, motivo, agora)`; `:230` `sindicosAtuais` (privado) | falta síndicos públicos |
| E-mail | `common/mail/mail.service.ts:335` `sendAlertaPlantao` (o texto fala de alarme) | falta um template de aviso do suporte |
| Ficha Pessoa | `diagnostico/fichas/ficha-pessoa.ts`: morador `:312-414`, foto e correções `:714-867` | sem pedir foto e sem lembrete |
| Motor | `diagnostico/diagnostico.service.ts`: `confirmar` só humano (`:157`), clique duplo (`:167`), auditoria `SUPORTE_IA` (`:187-196`), retenção (`:63`) | reaproveitar |
| Busca | `diagnostico/busca-alvo.service.ts`: morador `:97`, gatilhos `:13-17` | sem unidade e sem funcionário (equipe) |
| IA | `suporte-ia/suporte-ia.service.ts`: enums `:143,155-156`, `ALVOS_POR_FICHA` e `TIPOS_BUSCA` `:182-189`, remapeamento de tipo `:665-671`, prompt `:793-797` | sem as fichas novas |
| Roteiros | `apps/portaria-web/src/app/ajuda/guia/roteiros-gestao.ts`: `enviar-acesso-app-morador` `:206`, `editar-morador` `:139`; `roteiros-portaria.ts`: `ver-chamadas-interfone` `:841` | existem |

## Rulings (decisões técnicas)

- **R1. Tabela nova `diagnostico_envios`, sem coluna em `Moradores`.**
  - O estado "foto a refazer" = último `foto_nova` com `resultado='enviado'` para o morador cuja `ref` é igual a `sha256(String(foto_pessoa).trim())` de agora.
  - Quando a foto muda (app, console, importação), o estado some sozinho. Assim não é preciso mexer em nenhum dos caminhos que gravam foto.
  - A mesma tabela serve ao teto, ao registro e ao painel da Entrega 4.
  - Retenção: 180 dias (`RETENCAO_SUPORTE_DIAS`), na mesma limpeza das execuções.
- **R2. Tetos** (1 envio por janela, por alvo), conferidos duas vezes: na hora de oferecer (não oferece e diz quando libera) e na hora de executar, sob lock.

  | tipo | alvo do teto | janela |
  |---|---|---|
  | `push_teste` | usuário (Users.id) | 10 min |
  | `link_senha` | morador | 15 min (além dos 3 por hora do `conferirLinkRedefinicao`) |
  | `foto_nova` | morador | 24 h |
  | `lembrete_biometria` | morador | 7 dias |
  | `aviso_sindico` | condomínio + motivo + unidade | 6 h |

  - Teto do condomínio: no máximo **30 envios a moradores por hora** somando todos os tipos (fora `aviso_sindico`), contra cliques em série.
  - Contam só linhas com `resultado='enviado'`. Uma falha não bloqueia nova tentativa.
- **R3. Lock** `comLock(prisma, 'diag-envio:<tipo>:<alvo>', …, { esperaSegundos: 0 })` de `common/lock-distribuido.ts:129`. Se não obteve o lock: "Já está sendo enviado."
- **R4. Link de senha só no modo link.** Novo `MoradoresService.enviarLinkAcesso`, que é o `sendCredentials` com `{ somenteLink: true }`.
  - Recusa, sem nenhuma escrita, quando o caminho seria 'senha' ou "conta órfã", quando o cadastro não tem `id_user` (nada de adotar conta pelo e-mail) ou quando o cadastro é de outro condomínio.
  - Conta que nunca entrou no app → guia `enviar-acesso-app-morador`: o humano usa o botão de sempre na tela.
  - Funcionário da equipe: sem link (o reset do operador é papel morador). Fica só a orientação "Esqueci a senha" no app.
- **R5. Push de teste do operador.** Novo `NotificationsService.testarAparelhosDoUsuario(idUser, titulo, corpo)`.
  - Envia aparelho por aparelho, com o mesmo payload de `enviarDiagnostico` mais `data.type='teste_aviso'`, e devolve o resultado de cada um.
  - **Apaga o token morto** (`esquecerToken`), como todo envio normal já faz. Se o token ficasse, o `podemTocar` contaria um celular que não existe e a ficha diria "pode tocar".
  - `diagnosticarPush` (autoatendimento) não muda.
  - O teste usa o alerta comum (FCM). No iPhone ele não testa o VoIP do interfone: a ficha confere `voip_token` à parte e o texto do resultado diz isso.
- **R6. Lembrete de biometria** (aprovado pelo dono em 16/12).
  - Porteiro e síndico podem enviar (e a operadora no CRM, regra 8.2 do spec): correção `confirmar`, **não** `soSindico`, auditada pelo motor (`SUPORTE_IA`) e registrada em `diagnostico_envios`.
  - Só quando o app vai de fato perguntar: `situacaoBiometria(idUser).precisaAceitar && !revogadaPeloOperador && !respondida`, com morador maior de idade, conta com aparelho e consentimento não recusado.
  - Nunca a quem recusou, a quem foi revogado pelo operador ou a menor.
  - No máximo 1 a cada 7 dias.
  - O texto diz que pode recusar e que PIN e portaria continuam.
- **R7. Pedir foto nova.** Só com `podeTerRosto` (cadastro, idade e consentimento ok), foto `ruim`, `sem_foto` ou só de registro, morador maior e conta com aparelho.
  - Texto: "abra o app > Perfil > Editar > foto" (spec 8.5).
  - **Junto, corrigir o bug do levantamento:** `saveMorador` (update) chama `facial.syncMorador` quando `foto_pessoa` mudou. Sem isso a foto nova nunca chega ao facial.
- **R8. Alvos.**
  - F3 atende `morador` (o alvo que já existe; cobre dependente e funcionário-morador) e um alvo novo `funcionario` (tabela `Funcionarios`, equipe do app).
  - F6 atende um alvo novo `unidade` (Apartamentos.id) e `morador`. Com `morador`, a ficha resolve a unidade dele e destaca a linha dele.
  - Na busca, `unidade` aparece com `tipo:'unidade'`, ou sem tipo quando o texto tem palavra de interfone e número de unidade. `funcionario` aparece na busca por nome.
- **R9. Privacidade na F6.**
  - Ao modelo e ao banco vão só contagens e papéis ("2 de 3 moradores atendem pelo app"), nunca nomes de outros moradores.
  - Nunca vão `atendida_por_nome`, `nome_falado`, `foto`, `ia_resumo` ou `ia_transcricao`.
  - Nome só do morador-alvo, quando o alvo é morador.
  - Na F3, e-mail e login nunca vão. No máximo "o login é o e-mail do cadastro: sim/não".
- **R10. Avisar o síndico** (`confirmar`): push e e-mail aos síndicos atuais (`sindicosDoCondominio`, público novo do `ResponsaveisService`), com template novo `MailService.sendAvisoSuporte`. Só em dois casos:
  - (a) a unidade tem moradores e nenhum pode atender o interfone pelo app;
  - (b) o condomínio usa a transferência para a portaria, não há porteiro com o console aberto e não há responsável de plantão `sem_resposta` agora.
- **R11. Módulos.** `DiagnosticoModule` passa a importar `InterfoneModule`, `MoradoresModule` e `PlantaoModule`.
  - Nenhum deles importa `DiagnosticoModule` nem `SuporteIaModule` (conferido em `interfone.module.ts:40`, `moradores.module.ts:18` e `plantao.module.ts`), então não há ciclo.
  - `diagnostico.module.spec.ts` sobrescreve os três com dublês.
- **R12. Painel.** "Foto a refazer" na lista de Moradores do console e no painel "Saúde do condomínio" fica para a Entrega 4. Nesta entrega o estado aparece na ficha e na IA.
- **R13. "Reconhecimento facial" no app** (aprovado pelo dono em 16/12).
  - **Rota nova do titular:** `POST /consentimentos/biometria` `{aceito: boolean}`, no `ConsentimentosController` (`UsuarioAppGuard`, só token de usuário do app).
    - `aceito: true` → `ConsentimentosService.responderBiometria(user, true)`:
      - grava **só** a linha `biometria` (versão atual, aceito=1). Não regrava a privacidade: o titular não deu esse aceite agora;
      - limpa `REVOGADO_PELO_OPERADOR` dos cadastros dele, como o `registrar` já faz (R5b);
      - sobe os rostos (`enviarRostosAposAceite`).
    - `aceito: false` → o `revogarBiometria(user)` de sempre: grava a recusa, tira o rosto dos faciais pelo `unsyncMorador`, como a revogação do operador, e apaga a foto. A rota antiga `revogar-biometria` continua.
  - **Estado:** a tela lê o `GET /consentimentos/pendentes` que já existe (`biometria.aceita` e `respondida`). Não precisa de rota nova de leitura.
  - **Onde fica:**
    - tela nova `ReconhecimentoFacialPage`;
    - entrada em Configurações (seção "Conta");
    - entrada no Perfil do morador (`EditMorador`, perto da foto).
    - Aparece para qualquer conta do app: o consentimento é da pessoa, e vale para os cadastros de morador dela.
  - **Revogar** pede confirmação e diz o efeito: o rosto sai dos faciais e a foto do reconhecimento é apagada. Para voltar, autorize de novo e envie foto nova em Perfil > Editar.
  - **Autorizar** sem foto no cadastro diz para enviar a foto em Perfil > Editar.
  - **Menor:** sem conta no app (Cláusula 8.3); o termo do responsável segue pelo caminho de hoje.
  - **Publicação:** só emulador e `flutter test`. TestFlight e Play Store só quando o dono pedir.
  - Com a tela, quem recusou passa a ter caminho de volta: a ficha Pessoa orienta "em Configurações > Reconhecimento facial (app atualizado)". O lembrete continua sem ir a quem recusou (R6).

## Global Constraints

As das Entregas 1 e 2, e mais:
- **Envio a pessoa** (morador, funcionário, síndico):
  - sempre `confirmar`;
  - sempre por `EnviosService.enviar`, que aplica teto, lock e registro;
  - auditado pelo motor (`SUPORTE_IA`);
  - a IA nunca aplica.
- **O modo que troca a senha nunca roda** por correção.
- **Consentimento manda:** lembrete só pela R6; pedir foto só com `podeTerRosto`.
- **F6 sem dado de terceiros ao modelo** (R9). Na F3, sem e-mail e sem login.
- **Ficha nunca lança**; prazo de 4 s por consulta (`comPrazo` de `ficha-pessoa.ts`).
- **Toda consulta filtra pelo condomínio do contexto.** Morador, unidade e funcionário de outro condomínio → "não achei".
- **Textos dos pushes** (pt-BR, sem dado sensível): título `"<Nome do condomínio>: …"`, `data.type` novo (`teste_aviso`, `foto_refazer`, `biometria_lembrete`, `aviso_suporte`). Esses tipos só abrem o app, sem versão nova.
- **Banco:** `prisma/sql/2026-12-16-diagnostico-envios.sql`, idempotente, aplicado no RDS (conta 850401152034) **antes** do push.

## Review Focus

1. Segundo clique ou segunda execução dentro do teto → "já enviado às HH:MM; dá para mandar de novo às HH:MM", sem segundo push. Porteiro clicando em 31 moradores na mesma hora → o 31º é recusado.
2. `enviar_link_senha` com conta que nunca entrou → recusa sem efeito: nenhum `users.update`, nenhum `sendWelcomeMorador`, nenhuma senha gerada e gravada.
3. Ficha `interfone`: o JSON que vai ao modelo e o gravado em `diagnostico_execucoes` não têm nome de outro morador, nome de visitante nem `atendida_por_nome`.
4. Lembrete de biometria nunca é oferecido a quem recusou, a quem foi revogado pelo operador, a menor ou a quem não tem celular.
5. Push de teste com token morto → o aparelho sai de `Users_Devices` e o `podemTocar` seguinte não conta mais aquele celular. `diagnosticarPush` não muda.
6. Foto trocada pelo app → `syncMorador` chamado uma vez. Mesma foto reenviada (app manda a URL atual) → não chama.
7. `POST /consentimentos/biometria`:
   - token de portaria ou CRM é recusado;
   - aceitar não grava linha de privacidade;
   - revogar tira o rosto (`unsyncMorador`) e apaga a foto, como a rota de revogação de hoje;
   - a tela do app só revoga depois da confirmação.

---

### Task 1: Tabela `diagnostico_envios`

**Files:**
- Create: `click-cond-web/prisma/sql/2026-12-16-diagnostico-envios.sql`
- Modify: `click-cond-web/prisma/schema.prisma` (model `Diagnostico_Envios` ao lado de `Diagnostico_Execucoes`; relação em `Condominios`)
- Test: `apps/api/src/app/diagnostico/diagnostico.schema.spec.ts` (acrescentar)

**Interfaces (Produces):** Prisma `Diagnostico_Envios` (`@@map("diagnostico_envios")`).

| Coluna | Tipo |
|---|---|
| `id` | INT AUTO_INCREMENT PK |
| `id_condominio` | INT NOT NULL, FK `Condominios` ON DELETE CASCADE (`fk_diagenv_cond`) |
| `tipo` | VARCHAR(20) ('push_teste','link_senha','foto_nova','lembrete_biometria','aviso_sindico') |
| `alvo_tipo` | VARCHAR(16) ('morador','funcionario','usuario','unidade','condominio') |
| `alvo_id` | INT NOT NULL |
| `id_user` | INT NULL (conta que recebeu) |
| `ref` | CHAR(64) NULL (foto: sha256 do valor de `foto_pessoa`; aviso: chave do motivo) |
| `motivo` | VARCHAR(20) NULL (`MotivoRosto`, 'sem_foto', 'so_registro'; aviso: 'unidade_sem_app' ou 'portaria_sem_ninguem') |
| `resultado` | VARCHAR(12) ('enviado','sem_aparelho','falhou','recusado') |
| `pedido_por_tipo` | VARCHAR(16) |
| `pedido_por_id` | INT NULL |
| `criado_em` | DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3) |

Índices:
- `idx_diagenv_alvo (alvo_tipo, alvo_id, tipo, criado_em)`;
- `idx_diagenv_cond (id_condominio, tipo, criado_em)`.

Sem nome, e-mail, telefone ou foto. O SQL segue o cabeçalho e o padrão do `2026-12-16-diagnostico.sql`: `SET SESSION lock_wait_timeout`, `CREATE TABLE IF NOT EXISTS`, utf8mb4_unicode_ci.

- [ ] Step 1: o teste lê o schema e o SQL e confere o `@@map`, as colunas, os dois índices, a FK e o `IF NOT EXISTS`.
- [ ] Step 2: `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/diagnostico.schema.spec.ts` → FAIL.
- [ ] Step 3: escrever o SQL e o model; `npx prisma generate --schema=prisma/schema.prisma` (em `click-cond-web`; client em `apps/api/src/app/prisma/generated`).
- [ ] Step 4: PASS; `npx tsc --noEmit -p apps/api/tsconfig.app.json` ok.
- [ ] Step 5: `DiagnosticoService.limparAntigas` também apaga `diagnostico_envios` com mais de 180 dias. Teste `limparAntigas apaga envios antigos` em `diagnostico.service.spec.ts`.
- [ ] Step 6: commit `feat(diagnostico): tabela de envios a pessoas (teto e foto a refazer)`.

### Task 2: Peças de envio nos serviços existentes

**Files:**
- `notifications/notifications.service.ts` (+ `notifications.envio-usuario.spec.ts`)
- `consentimentos/consentimentos.service.ts` (+spec)
- `plantao/responsaveis.service.ts` (+spec)
- `common/mail/mail.service.ts` (+spec, se o arquivo tiver)

**Interfaces (Produces):**
```ts
// NotificationsService
enviarParaUsuario(idUser: number, titulo: string, corpo: string, data?: Record<string, string>): Promise<{ aparelhos: number; entregues: number }>
testarAparelhosDoUsuario(idUser: number, titulo: string, corpo: string):
  Promise<Array<{ plataforma: string | null; resultado: 'ok' | 'morto' | 'falha' | 'desligado' }>>
// ConsentimentosService
situacaoBiometria(idUser: number): Promise<{ precisaAceitar: boolean; respondida: boolean; aceita: boolean; revogadaPeloOperador: boolean }>
// ResponsaveisService
sindicosDoCondominio(idCondominio: number): Promise<Array<{ id: number; name: string | null }>> // = sindicosAtuais, público
// MailService
sendAvisoSuporte(email: string, nome: string, condominio: string, titulo: string, descricao: string, quando: string): Promise<void>
```

Detalhes:
- **`NotificationsService`:**
  - Tokens = `Users_Devices` do usuário ∪ `Users.fcm_token`, sem repetir.
  - `enviarParaUsuario` usa `enviarParaToken`, que já apaga token morto.
  - `testarAparelhosDoUsuario` usa o payload do `enviarDiagnostico` com `data:{type:'teste_aviso'}`. Em `registration-token-not-registered` ou `invalid-registration-token` chama `esquecerToken` e devolve 'morto'.
  - Firebase desligado → `'desligado'` em todos.
- **`ConsentimentosService.pendentes(user)`** passa a usar `situacaoBiometria(this.idDoUsuario(user))`, com a mesma saída de hoje (teste de regressão).
- **`sendAvisoSuporte`:** `layoutEmail` com eyebrow 'Suporte', texto escapado como no `sendAlertaPlantao`, sem a frase "aparece no console".

Testes:
- `enviarParaUsuario junta Users_Devices e fcm_token sem repetir`;
- `testarAparelhosDoUsuario apaga token morto e devolve morto`;
- `testarAparelhosDoUsuario com firebase desligado devolve desligado sem consultar`;
- `situacaoBiometria: privacidade desatualizada → precisaAceitar`;
- `situacaoBiometria: revogada pelo operador → revogadaPeloOperador e respondida=false`;
- `pendentes mantém a saída`;
- `sindicosDoCondominio exige is_sindico=1`.

- [ ] Steps TDD e commit `feat(api): envio por usuário, teste de aparelhos, situação da biometria e síndicos do condomínio`.

### Task 3: Link de senha só no modo link e foto do app indo ao facial

**Files:**
- `moradores/moradores.service.ts` (+ `moradores.link-acesso.spec.ts`)
- `auth/mobile-auth.service.ts` (+ `mobile-auth.foto-facial.spec.ts`)

**Interfaces (Produces):**
```ts
// MoradoresService
sendCredentials(id: number, operador?: JwtPayload, opcoes?: { somenteLink?: boolean; idCondominio?: number })
enviarLinkAcesso(idMorador: number, idCondominio: number, operador: JwtPayload): Promise<{ ok: true; modo: 'link'; message: string }>
// = sendCredentials(id, operador, { somenteLink: true, idCondominio })
```

**`somenteLink`.** Toda recusa abaixo é `BadRequestException` com texto para pessoas, lançada antes de qualquer escrita:
- cadastro de outro condomínio → `NotFoundException`;
- sem `id_user` → "Este morador ainda não tem conta no app: use 'Enviar acesso' na tela Moradores.";
- `contaOrfa` ou `modoEnvioAcesso(...) !== 'link'` → "Este morador ainda não entrou no app: use 'Enviar acesso' na tela Moradores (ele recebe a senha inicial).";
- o resto (data de nascimento, menor, `conferirLinkRedefinicao`, auditoria `STATUS`) segue igual.

O caminho atual, sem a opção, não muda.

**Foto pelo app.** Em `saveMorador`, no ramo de update (`mobile-auth.service.ts:5466-5510`): depois da transação, se `photoUrl !== null && photoUrl !== atual.foto_pessoa`, chamar `this.facial.syncMorador(idMorador).catch(warn)`, sem await, como o `fireFacialSync` de `moradores.service.ts:271`.
- O sync confere consentimento e idade sozinho.
- Confirme que `updateMoradorApi` (app `controller_moradores.dart:114`, `/moradores/update`) cai nesse método.
- Confira também o ramo de criação (`:5765`): se `syncAllForCondominio({onlyPending:true})` não pega `face_sync_status` nulo, aplique a mesma chamada lá.

Testes:
- `enviarLinkAcesso: conta que nunca entrou → recusa sem users.update, sem e-mail e sem moradores.update`;
- `enviarLinkAcesso: conta que já usou o app → enviarLinkDefinirSenhaOperador chamado`;
- `enviarLinkAcesso: cadastro sem id_user → recusa e não procura conta pelo e-mail`;
- `enviarLinkAcesso: outro condomínio → 404`;
- `saveMorador: foto nova pelo app chama syncMorador uma vez`;
- `saveMorador: mesma foto não chama syncMorador`.

- [ ] Steps TDD e commit `fix(app): foto trocada pelo app vai ao facial; feat(moradores): link de acesso só no modo link`.

### Task 4: `EnviosService` (teto, lock, registro, foto a refazer)

**Files:** Create `diagnostico/envios.service.ts` + `envios.service.spec.ts`; registrar e exportar no `DiagnosticoModule`.

**Interfaces (Produces):**
```ts
export type TipoEnvio = 'push_teste' | 'link_senha' | 'foto_nova' | 'lembrete_biometria' | 'aviso_sindico';
export interface AlvoEnvio { tipo: 'morador' | 'funcionario' | 'usuario' | 'unidade' | 'condominio'; id: number }
export const JANELA_ENVIO_MS: Record<TipoEnvio, number>; // R2
export const TETO_CONDOMINIO_POR_HORA = 30;
export const refFoto = (foto: string | null | undefined): string; // sha256 hex de String(foto ?? '').trim()

EnviosService.liberadoEm(tipo, alvo, idCondominio, ref?): Promise<Date | null>      // null = pode agora
EnviosService.fotoPedida(idMorador, idCondominio, fotoAtual): Promise<{ pedidaEm: Date; motivo: string | null } | null>
EnviosService.enviar(
  tipo: TipoEnvio, alvo: AlvoEnvio, ctx: ContextoFicha,
  envio: () => Promise<{ resultado: 'enviado' | 'sem_aparelho' | 'falhou'; texto: string; idUser?: number | null; ref?: string | null; motivo?: string | null }>,
  ref?: string | null,
): Promise<{ ok: boolean; texto: string }>
```

Regras de `enviar`:
1. `comLock` (R3). Sem lock → `{ok:false, texto:'Já está sendo enviado.'}`.
2. Confere de novo o teto do alvo e o do condomínio (este fora de `aviso_sindico`). No `aviso_sindico`, o teto é por `ref` (chave motivo+unidade). Dentro do teto → `{ok:false, texto:'Já enviado às HH:MM; dá para mandar de novo às HH:MM.'}`, sem chamar `envio`.
3. Chama `envio`. Se lançar, vira `falhou`. Grava a linha com `pedido_por_tipo/id` de `ctx.quem` e devolve `ok = resultado==='enviado'`.
4. Nunca lança. Erro ao gravar → warn.

`fotoPedida` = último `foto_nova` `enviado` do morador no condomínio com `ref === refFoto(fotoAtual)`.

Testes (prisma e lock falsos):
- `segundo envio dentro da janela é recusado sem chamar envio`;
- `falha não conta para o teto`;
- `31º envio do condomínio na hora é recusado`;
- `aviso_sindico não conta no teto do condomínio`;
- `fotoPedida some quando a foto muda`;
- `envio que lança grava falhou e devolve ok=false`;
- `lock ocupado → Já está sendo enviado`.

- [ ] Steps TDD e commit `feat(diagnostico): envios a pessoas com teto, lock e registro`.

### Task 5: Alvos novos e busca

**Files:** `diagnostico/diagnostico.tipos.ts`, `busca-alvo.service.ts` (+spec).

- `TipoAlvo` += `'unidade' | 'funcionario'`. `Ficha.id` += `'app' | 'interfone'`.
- **unidade:** `Apartamentos` do condomínio.
  - Casa por `q.apto` e `q.bloco` (`unidadeCasa`).
  - Rótulo `"Unidade A 106"`.
  - Aparece com `tipo:'unidade'` (usa só bloco e apto, ignora palavras), ou sem tipo quando há número de unidade e uma palavra de `GATILHO_INTERFONE = interfone, campainha, chamada, chamadas, toca, tocou, tocar, ligacao, atende, atendeu, autorizacao, portao`. Nesse caso vem antes dos moradores (ordem −1).
  - Acrescentar essas palavras ao `RUIDO`.
- **funcionario:** `Funcionarios` do condomínio por nome (prefixo de palavra).
  - Rótulo `"<nome> — funcionário (<funcao>)"`.
  - Aparece com `tipo:'funcionario'` ou na busca por nome sem tipo (ordem 4, depois de prestador).

Testes:
- `tipo unidade "A 106" acha só a unidade`;
- `"interfone do 106 não toca" sem tipo traz a unidade primeiro`;
- `funcionario pelo nome`;
- `unidade e funcionário de outro condomínio nunca aparecem`;
- `"Ana 204" continua achando só a Ana` (regressão).

- [ ] Steps TDD e commit `feat(diagnostico): busca acha unidade e funcionário do app`.

### Task 6: Ficha `app` (F3)

**Files:** Create `fichas/ficha-app.ts` + `ficha-app.spec.ts`; registrar no módulo, importando `MoradoresModule` (R11); ajustar `diagnostico.module.spec.ts`.

**Interfaces:**
- Consumes: `jaAcessouApp`/`modoEnvioAcesso` (exportados de `moradores.service.ts`), `MoradoresService.enviarLinkAcesso` (T3), `NotificationsService.testarAparelhosDoUsuario` (T2), `EnviosService` (T4), `calcularIdade`.
- Produces: `FichaApp implements Ficha`, `id:'app'`, `alvos:['morador','funcionario']`.

**Verificações** (códigos fixos, nesta ordem):
1. `cadastro` — morador ou funcionário existe no condomínio.
2. `idade` (só morador):
   - sem data de nascimento → problema "sem data de nascimento o acesso ao app não pode ser enviado";
   - menor → `nao_se_aplica` "menor de 18 não tem conta no app; o acesso é pelo responsável (Cláusula 8.3)". Com isso, 3 a 10 viram `nao_se_aplica` e não há correção de envio.
3. `email` (só morador) — tem e-mail no cadastro (sem mostrar).
4. `conta` — `Users.login` com @ e `password`. Sem login → "ainda não tem acesso ao app". Diz também se o login é o e-mail do cadastro (sim/não; nunca o valor).
5. `uso` — `jaAcessouApp` (ok, ou alerta "nunca entrou no app").
6. `condominio` — ativo; em análise; desativado.
7. `login_falhas` — `auditLog.count` de `LOGIN_FALHA` com `autor_tipo='user'`, `autor_id=id_user`, `modulo='auth'`, a descrição do app, no condomínio, nas últimas 24 h; 3 ou mais → alerta. Junto vai o último `LOGIN` do app em 90 dias. Sem falhas, o texto lembra que um e-mail digitado errado não aparece aqui.
8. `redefinicoes` — `Redefinicoes_Senha` da conta (papel 'morador' ou 'funcionario') nas últimas 24 h: quantas, se a última foi usada, se ainda vale.
9. `aparelhos` — quantos celulares, plataforma, `interfone_versao`, iPhone sem `voip_token`, registrado em DD/MM. Nenhum → problema.
10. `avisos` — `notif_*` desligados (lista dos nomes da tela: Encomendas, Comunicados, Ocorrências, Visitantes) e `interfone_receber=0` ("Receber chamadas do portão"): alerta.

**Achados** (ordem): condomínio > idade/conta/e-mail > nunca entrou > falhas e redefinições > sem celular > avisos desligados > app antigo. Orientações fixas:
- sem celular → "peça para abrir o app, entrar na conta e permitir as notificações";
- aviso desligado → "só ele religa: no app, em Notificações";
- `interfone_versao` 0 → "atualize o app na loja".

**Correções:**
- `enviar_link_senha` (`confirmar`), título "Enviar link de nova senha a <Nome>". Só morador maior, com conta e login com @, `jaAcessouApp`, `modoEnvioAcesso` 'link' e fora do teto. Executa `envios.enviar('link_senha', {morador}, …)` → `enviarLinkAcesso`; a recusa vira `{resultado:'falhou', texto: mensagem da exceção}`.
- `enviar_acesso` (`guia`, `enviar-acesso-app-morador`): morador maior com e-mail e conta sem login, ou que nunca entrou.
- `editar_cadastro` (`guia`, `editar-morador`): sem e-mail ou sem data de nascimento.
- `push_teste` (`confirmar`), título "Mandar aviso de teste ao celular de <Nome>": com 1 ou mais aparelhos e fora do teto.
  - Executa `envios.enviar('push_teste', {usuario:id_user}, …)` → `testarAparelhosDoUsuario(id_user, "<Condomínio>: aviso de teste", "Se você recebeu este aviso, seu celular está pronto para os avisos do condomínio. Não precisa responder.")`.
  - Texto do resultado: "Enviado a N celular(es); pergunte se chegou." Mais "Um celular (iPhone) não está mais registrado: peça para abrir o app e entrar de novo." para 'morto'. No iPhone, mais "o toque do interfone no iPhone usa outro caminho; se o aviso chega e a chamada não, chame um atendente."
- `escalar` quando houver problema ou `nao_verificado`.

Dentro do teto, a correção não aparece e a verificação diz "aviso de teste enviado às HH:MM; libera às HH:MM".

Testes:
- `menor → nada de envio e conta nao_se_aplica`;
- `conta que nunca entrou → guia enviar-acesso e sem enviar_link_senha`;
- `conta que já usou → enviar_link_senha confirmar e executar chama enviarLinkAcesso`;
- `sem aparelho → sem push_teste e achado de abrir o app`;
- `push_teste dentro do teto não é oferecido`;
- `token morto no teste → texto pede para entrar de novo`;
- `falhas de login contam só a descrição do app`;
- `notif_encomendas=0 → alerta com o nome da tela`;
- `nenhum texto contém o e-mail ou o login`;
- `funcionario: sem enviar_link_senha, com orientação Esqueci a senha`;
- `outro condomínio → não achei`.

- [ ] Steps TDD e commit `feat(diagnostico): ficha da conta do app e dos avisos`.

### Task 7: Ficha `interfone` (F6)

**Files:** Create `fichas/ficha-interfone.ts` + `ficha-interfone.spec.ts`; registrar no módulo, importando `InterfoneModule` e `PlantaoModule` (R11); ajustar `diagnostico.module.spec.ts`.

**Interfaces:**
- Consumes: `InterfoneService.moradoresDaUnidade` e `porteirosOnline`; `InterfonePushService.podemTocar` (com e sem `ignorarPreferencia`) e `podemReceberPedido`; `ResponsaveisService.daHora(idCond,'sem_resposta',agora)` e `sindicosDoCondominio`; `NotificationsService`; `MailService.sendAvisoSuporte`; `EnviosService`.
- Produces: `FichaInterfone implements Ficha`, `id:'interfone'`, `alvos:['unidade','morador']`.

**Alvo `morador`:** acha a unidade por `Apartamentos` do condomínio com o mesmo bloco e apto do cadastro. Sem unidade → achado "o morador está sem unidade" e escalar. Devolve `alvo: {tipo:'unidade', id}` só se não houver morador-alvo a destacar; senão mantém o morador.

**Verificações** (só contagens — R9):
1. `modulo` — `interfone_contratado` e `interfone_ativo`. Desligado → problema "o interfone pelo app não está ligado neste condomínio"; o resto vira `nao_se_aplica`; só escalar.
2. `moradores` — quantos com conta ligada à unidade (`moradoresDaUnidade`). 0 → problema "ninguém com conta ligado à unidade; ninguém recebe as chamadas".
3. `quem_atende`:
   - `podemTocar(ids)`;
   - desligaram o toque = `podemTocar(ids,{ignorarPreferencia:true})` − `podemTocar(ids)`;
   - app antigo = aparelho com `interfone_versao < 1`;
   - sem celular.

   Texto: "2 de 3 moradores atendem pelo app; 1 desligou o toque". Com morador-alvo, acrescenta a situação dele pelo nome.
4. `pedido` — `podemReceberPedido(ids)`: quantos veem a tela Autorizar/Negar.
5. `iphone_voip` — iPhone com `interfone_versao >= 1` e sem `voip_token` → alerta "recebe a chamada como aviso, não como ligação".
6. `monitores` — `Interfone_Monitores` ativos da unidade (informativo).
7. `chamadas` — `Interfone_Chamadas` da unidade nos últimos 7 dias (até 20): contagem por `resultado` e `motivo_portaria`, mais "última às HH:MM — <resultado em português>". Só `tipo`, `resultado`, `motivo_portaria`, `atendida_por_tipo`, `created_at`, `tocou_ids.length` e `recusas.length`.
8. `pedidos` — `Interfone_Pedidos` da unidade nos últimos 7 dias: contagem por `estado`, mais `alcance_apps`/`alcance_antigos` do último. Nunca `nome_falado` ou `motivo`.
9. `portaria` — `porteirosOnline`. Com `interfone_transferir=1`, sem central e sem porteiro → alerta.
10. `plantao` — só com `ia_portao_ativa=1` ou `central_contratada=1`: `daHora(..., 'sem_resposta')` → quantos de plantão agora. 0 → alerta.

**Correções:**
- `push_teste` (`confirmar`):
  - alvo morador → como a F3;
  - alvo unidade → `push_teste_unidade`, título "Mandar aviso de teste aos celulares da unidade". Um `envios.enviar('push_teste',{usuario})` por morador com aparelho; quem está no teto é pulado e o texto diz quantos foram e quantos ficaram de fora.
- `ver_chamadas` (`guia`, `ver-chamadas-interfone`): quando há chamada não atendida ou com falha.
- `avisar_sindico` (`confirmar`, R10), título "Avisar o síndico":
  - caso (a): `ref = 'unidade_sem_app:<idApto>'`, descrição com só a unidade e as contagens;
  - caso (b): `ref = 'portaria_sem_ninguem'`.
  - Executa `envios.enviar('aviso_sindico', {condominio}, …, ref)` → para cada síndico, `enviarParaUsuario` (`type:'aviso_suporte'`) e `sendAvisoSuporte`. Sem síndico → `sem_aparelho` e "o condomínio não tem síndico cadastrado; chame um atendente".
- Orientações fixas nos achados:
  - "peça ao morador para abrir o app e ligar 'Receber chamadas do portão'";
  - "atualize o app";
  - "console sem som: clique em qualquer lugar da tela do console".
- `escalar`.

Testes:
- `módulo desligado → só escalar`;
- `unidade sem ninguém que atende → avisar_sindico e push só para quem tem celular`;
- `toque desligado conta separado de sem app`;
- `iPhone sem voip_token → alerta`;
- `JSON da execução não contém atendida_por_nome, nome_falado nem nome de outro morador` (fixture com nomes "Fulano Terceiro" e "Visitante X");
- `chamadas resumidas por resultado`;
- `sem porteiro e sem plantão com transferência → alerta e avisar_sindico (portaria_sem_ninguem)`;
- `push_teste_unidade respeita teto por usuário`;
- `alvo morador destaca só o nome dele`;
- `outro condomínio → não achei`.

- [ ] Steps TDD e commit `feat(diagnostico): ficha do interfone e da portaria remota`.

### Task 8: Ficha Pessoa — pedir foto nova e lembrete de biometria

**Files:** Modify `fichas/ficha-pessoa.ts` + `ficha-pessoa.spec.ts`.

**Interfaces:** Consumes `EnviosService` (T4), `ConsentimentosService.situacaoBiometria` (T2), `NotificationsService.enviarParaUsuario` (T2), `TEXTO_MOTIVO_FOTO`.

**Mudanças no perfil morador** (`perfilMorador`, `:312-414`):
- Ler também o alcance do app: `Users_Devices.count({id_user})` mais `Users.fcm_token` presente.
- Guardar no `Perfil` um campo novo opcional `appMorador?: { idUser: number; alcancavel: boolean; maior: boolean; situacao?: SituacaoBiometria }`.

**Foto** (núcleo `concluir`, `:714-736` e `:864-866`). Com `foto` ruim, `sem_foto` ou só de registro, `podeTerRosto`, `appMorador.maior` e `alcancavel`:
- `envios.fotoPedida(id, idCond, pf.foto)`:
  - existe → verificação `foto_pedida` (alerta) "Foto nova pedida pelo app em DD/MM às HH:MM; ainda não chegou." Achado "Já pedimos uma foto nova a <Nome> pelo app; ela ainda não trocou."
  - existe e o teto de 24 h passou → oferece de novo, com título "Pedir de novo a foto nova a <Nome>".
- sem pedido no teto → `pedir_foto_app` (`confirmar`), título "Pedir foto nova a <Nome> pelo app", antes de `foto_no_balcao`.
- Executa `envios.enviar('foto_nova', {morador}, ctx, …, refFoto(pf.foto))` → `enviarParaUsuario(idUser, "<Condomínio>: foto nova para o reconhecimento facial", "A portaria pediu uma foto nova: <motivo>. Abra o app > Perfil > Editar e troque a foto, de frente e com boa luz.", {type:'foto_refazer'})`.
- `motivo` = `TEXTO_MOTIVO_FOTO[motivo]`, ou "o cadastro está sem foto", ou "a foto do cadastro não serve para o facial".
- Grava `motivo` (código) e `ref`. Sem aparelho → `sem_aparelho`.
- Texto: "Pedido enviado ao celular de <Nome>. Quando ela trocar a foto no app, o rosto vai ao facial sozinho."

**Consentimento** (`:362-387`). Pendente (o ramo "Aguardando…") e a R6 satisfeita:
- `lembrar_biometria` (`confirmar`, sem `soSindico`: porteiro, síndico ou operadora confirmam; R6), título "Lembrar <Nome> de responder sobre a biometria no app", fora do teto de 7 dias.
- Executa `envios.enviar('lembrete_biometria', {morador}, …)` → `enviarParaUsuario(idUser, "<Condomínio>: reconhecimento facial", "Abra o app para responder se autoriza o reconhecimento facial na portaria. Você pode aceitar ou recusar; a entrada por PIN e pela portaria continua.", {type:'biometria_lembrete'})`.
- Sem aparelho (nunca entrou) → não oferece; o achado vira "<Nome> ainda não entrou no app; sem isso não responde sobre a biometria" e a F3 cobre o acesso.
- Recusou ou foi revogado → não oferece o lembrete. O texto do achado de recusa (`ficha-pessoa.ts:381`) passa a ser: "<Nome> recusou a biometria no app. Só <Nome> pode mudar isso, em Configurações > Reconhecimento facial (app atualizado)." O caso revogado ganha a mesma orientação.

Testes:
- `foto de lado com app → pedir_foto_app confirmar antes de foto_no_balcao`;
- `executar pedir_foto_app manda push com o motivo e grava ref`;
- `foto pedida e mesma foto → foto_pedida alerta e sem pedir de novo em 24 h`;
- `foto trocada depois do pedido → estado some`;
- `sem consentimento → nem foto, nem pedir_foto_app`;
- `menor com termo → sem pedir_foto_app`;
- `pendente com app → lembrar_biometria`;
- `recusou → sem lembrete e achado aponta Configurações > Reconhecimento facial`;
- `lembrar_biometria não é soSindico (porteiro confirma pelo motor)`;
- `revogado pelo operador → sem lembrete`;
- `sem aparelho → sem lembrete e achado de entrar no app`;
- `lembrete no teto de 7 dias não é oferecido`;
- a IA nunca aplica as duas (pelo motor: `corrigir` com quem age 'ia' em `confirmar` → 403, teste em `diagnostico.service.spec.ts` já cobre; acrescentar um caso com `pedir_foto_app`).

- [ ] Steps TDD e commit `feat(diagnostico): pedir foto nova pelo app e lembrar o aceite da biometria`.

### Task 9: "Reconhecimento facial" no app (titular autoriza ou revoga)

**Files:**
- API: `consentimentos/consentimentos.service.ts`, `consentimentos.controller.ts` (+ `consentimentos.biometria-titular.spec.ts`).
- App (`C:/w/ia-entrega3/click-cond-app/click-cond-app`):
  - `lib/controllers/controller_consentimento.dart`;
  - Create `lib/pages/shared/configuracoes/reconhecimento_facial_page.dart`;
  - `lib/pages/shared/configuracoes/configuracoes_view.dart` (tile na seção "Conta");
  - `lib/pages/shared/morador/edit_morador.dart` (linha "Reconhecimento facial" perto da foto);
  - Create `test/reconhecimento_facial_page_test.dart`.

**Interfaces (Produces):**
```ts
// API (UsuarioAppGuard) — POST /consentimentos/biometria  body { aceito: boolean }  → 200 { ok: true, aceita: boolean }
ConsentimentosService.responderBiometria(user: JwtPayload, aceito: boolean): Promise<{ ok: true; aceita: boolean }>
//  aceito=true : consentimentos.create({tipo:'biometria', versao: POLITICA_VERSAO, aceito:1}),
//                moradores.updateMany(REVOGADO_PELO_OPERADOR → null), void enviarRostosAposAceite(idUser)
//  aceito=false: revogarBiometria(user)  (mesma revogação do titular de hoje)
```
```dart
// controller_consentimento.dart
Future<Map?> apiSituacaoBiometria();              // GET /consentimentos/pendentes → body['biometria'] ({respondida, aceita}); erro → null
Future<bool> apiResponderBiometria(bool aceito);  // POST /consentimentos/biometria
// reconhecimento_facial_page.dart
class ReconhecimentoFacialPage extends StatefulWidget { final Future<Map?> Function()? carregar; final Future<bool> Function(bool)? responder; } // injetáveis para teste
```

**Comportamento da tela** (tema Prestare Dark, componentes do app: `AppSpacing`, `_SettingsTile`, `displayMessage`):
- **Estado** vindo de `apiSituacaoBiometria`:
  - "Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial";
  - "Não autorizado";
  - "Você ainda não respondeu";
  - sem rede → "Não foi possível carregar agora" e "Tentar de novo".
- **Texto fixo** (Art. 9º e 11): finalidade (abrir a portaria pelo rosto), que é opcional, que dá para mudar a qualquer momento e que a entrada por PIN e pela portaria continua. Link para a política de privacidade (mesma URL da Configurações).
- **Botão "Autorizar o reconhecimento facial"** (quando não autorizado) → `apiResponderBiometria(true)`. Ao dar certo: "Autorizado. Se o seu cadastro estiver sem foto, envie uma em Perfil > Editar."
- **Botão "Revogar a autorização"** (quando autorizado) abre a confirmação: "Seu rosto será retirado dos faciais do condomínio e a foto do reconhecimento será apagada. Para voltar a usar, autorize de novo e envie uma foto nova em Perfil > Editar."
  - Botões "Revogar" e "Cancelar".
  - Só depois do "Revogar" chama `apiResponderBiometria(false)`.
- Erro do servidor → mensagem e o estado não muda. Botão desabilitado enquanto envia (sem clique duplo).
- **Entradas:** tile "Reconhecimento facial" (ícone `PhosphorIcons.scan` ou equivalente existente) na seção "Conta" da `ConfiguracoesView`, e linha clicável no `EditMorador`.

**Testes API:**
- `aceitar grava só biometria e não grava privacidade`;
- `aceitar limpa REVOGADO_PELO_OPERADOR e chama enviarRostosAposAceite`;
- `revogar chama revogarBiometria do titular (rosto sai via unsyncMorador, foto apagada)`;
- `token de portaria recusado pelo UsuarioAppGuard`;
- `pendentes depois de aceitar → biometria.aceita=true`.

**Testes do app** (`flutter test`, no padrão de `test/aceite_privacidade_test.dart`):
- `mostra Autorizado / Não autorizado / ainda não respondeu`;
- `revogar pede confirmação e só chama responder(false) depois do Revogar`;
- `Cancelar não chama nada`;
- `autorizar chama responder(true) e mostra o aviso da foto`;
- `erro mantém o estado e mostra mensagem`;
- `botão desabilitado enquanto envia`;
- `ConfiguracoesView tem o tile Reconhecimento facial`.

- [ ] Steps TDD: API primeiro (teste → FAIL → implementar → PASS, `tsc`), depois o app (`flutter test test/reconhecimento_facial_page_test.dart` e a suíte inteira `flutter test`).
- [ ] Emulador (Voltz_35, `-gpu host -cores 4`, APK x86_64 com `install -r`) apontando para a API com a rota nova, com morador de teste:
  - autorizar → rosto volta a `synced`;
  - revogar → `face_sync_status='revoked'`, foto apagada e rosto fora do facial.

  **Sem TestFlight e sem Play Store:** só quando o dono pedir.
- [ ] Commits:
  - `feat(consentimentos): titular aceita ou revoga a biometria pelo app`;
  - `feat(app): tela Reconhecimento facial no Perfil e nas Configurações`.

### Task 10: IA usa as fichas novas

**Files:** `suporte-ia/suporte-ia.service.ts` (+spec).

- Enums:
  - `buscar.tipo` += `unidade, funcionario`;
  - `diagnosticar.ficha` += `app, interfone`;
  - `alvo_tipo` += `unidade, funcionario`;
  - `ALVOS_POR_FICHA` += `app: ['morador','funcionario']`, `interfone: ['unidade','morador']`;
  - `TIPOS_BUSCA` += os dois.
- Descrição de `diagnosticar`: acrescentar as duas fichas.
- O remapeamento de tipo (`:665-671`) continua valendo. Testar candidato `morador` usado com a ficha `interfone`, e candidato `unidade` com id igual ao de um morador.
- Prompt (acrescentar à linha da escolha da ficha):
  - morador que não consegue entrar no app, esqueceu a senha do app ou não recebe notificação → buscar (tipo morador) → ficha `app`;
  - funcionário da equipe com problema no app → tipo funcionario → ficha `app`;
  - interfone que não toca, morador que não atende ou autorização que não chega no celular → buscar tipo unidade com só a unidade (ou o morador) → ficha `interfone`;
  - foto ruim: a ficha pessoa oferece pedir foto nova pelo app (botão) ou tirar no balcão (passo a passo);
  - correções que mandam aviso, e-mail ou link a alguém são sempre botão: nunca diga que enviou antes do botão;
  - nunca cite nome de outros moradores da unidade nem de visitantes;
  - morador que quer autorizar ou revogar a biometria faz isso no app, em Configurações > Reconhecimento facial (só ele; a portaria não muda isso).

Testes:
- `"o morador Ana do 204 não recebe notificação" → buscar → diagnosticar app`;
- `"o interfone do A 106 não toca" → buscar tipo unidade → diagnosticar interfone`;
- `enums e ALVOS_POR_FICHA contêm as fichas e alvos novos`;
- `corrigir de push_teste pela IA → precisa do botão`;
- `remapeamento morador→interfone`.

- [ ] Steps TDD e commit `feat(suporte-ia): IA usa as fichas do app e do interfone`.

### Task 11: Verificação, SQL no RDS, publicação e teste em produção

- [ ] `scratchpad/verifica.sh` (o da Entrega 1) verde, com a falha conhecida de relatórios: tsc, jest de api, crm e console, build dos três, boot da API.
- [ ] Revisão final do branch com o Review Focus acima.
- [ ] Aplicar `2026-12-16-diagnostico-envios.sql` no RDS pelo CloudShell + `tunel.sh`, conferindo a conta 850401152034; conferir com `SHOW CREATE TABLE diagnostico_envios`.
- [ ] Push em main e master; acompanhar o `deploy-api.yml` até "Verify deployed version" verde.
- [ ] Teste no Boa Vista, só leitura:
  - "a Amanda não recebe notificação" (ficha app);
  - "o interfone do <unidade de teste> não toca" (ficha interfone);
  - ficha pessoa de alguém com foto ruim, para ver o botão "Pedir foto nova".
  - **Não clicar** em push de teste, pedir foto, lembrete, link ou avisar síndico sem o dono (chegam a pessoas reais).
- [ ] Teste do bug da foto pelo app no emulador (Voltz_35) com morador de teste: trocar a foto em Perfil > Editar e conferir `face_sync_status` voltando a `synced` com a foto nova.
- [ ] App: `flutter test` verde. Teste da tela "Reconhecimento facial" no emulador contra a API publicada, com morador de teste (autorizar e revogar). **App novo só no emulador:** TestFlight e Play Store só quando o dono pedir.
- [ ] Relatório `docs/operacao/ia-diagnostico-entrega3-2026-12-16.md` e memória.

## Lacunas conhecidas (não entram nesta entrega)

- **Push não registrado:** registro de envio de push e e-mail do sistema continua fora (spec 4.7). Só os envios desta entrega ficam em `diagnostico_envios`.
- **Login com e-mail errado:** tentativa com e-mail que não é de nenhuma conta não vai ao `audit_logs`; a ficha avisa isso no texto.
- **Badge "foto a refazer"** na lista de Moradores e no painel: Entrega 4 (R12).
- **App antigo:** até a versão com a tela "Reconhecimento facial" chegar às lojas (só quando o dono pedir), quem recusou continua sem caminho de volta nos aparelhos com o app antigo.

## Decisões do dono (16/12)

1. **Lembrete de biometria:** porteiro e síndico podem enviar (`confirmar`, não `soSindico`), auditado, com os limites da R6:
   - só quando o app vai perguntar;
   - nunca depois de recusa ou de revogação;
   - 1 a cada 7 dias;
   - texto dizendo que pode recusar e que PIN e portaria continuam.

   Aplicado na R6 e na Task 8.
2. **Opção "Reconhecimento facial" no app:** o próprio titular aceita ou revoga a biometria a qualquer momento. Aplicado na R13 e na Task 9. Teste em `flutter test` e no emulador; TestFlight e Play Store só quando o dono pedir.

Sem perguntas em aberto.
