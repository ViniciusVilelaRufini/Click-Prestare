# Alarme de plantão que acorda, com "Ciente" e escalonamento (desenho)

Data: 11/12/2026. Autor: Claude (subagente de desenho). Branch de referência: `feat/autonomia-24h`
(worktree `C:/w/autonomia`). **Nada aqui está implementado nem publicado.** Este documento é para o dono
aprovar e para um construtor implementar. Ele substitui o item 1 da seção 3 de
`docs/operacao/2026-12-11-portaria-autonoma-noite.md` e retoma o que a seção 9.1 de
`docs/superpowers/specs/2026-12-10-portaria-autonoma-24h-design.md` deixou de fora: o toque crítico com
"Ciente", a cascata e a tabela de escalonamento.

Os caminhos citados são relativos a `C:/w/autonomia/`. "API" = `click-cond-web/apps/api/src/app/`,
"app" = `click-cond-app/click-cond-app/`.

---

## 1. Intenção

Hoje um pânico no Guarita às 3h vira **push comum + e-mail** para os responsáveis de alarmes
(`API/plantao/alerta-plantao.service.ts:49-123`). O push sai no canal `high_importance_channel`, com o som
padrão de notificação (`API/notifications/notifications.service.ts:209-240`). Por isso:

- não fura o modo silencioso nem o Não Perturbe do Android, nem o Foco do iPhone;
- toca uma vez e para: ninguém confirma que viu, e nada acontece se a pessoa estiver dormindo;
- o e-mail sai junto com o push e também não acorda ninguém;
- o app nem trata o tipo `plantao_alerta` (não há nenhuma ocorrência de "plantao" em `app/lib`): o aviso
  é só a notificação do sistema.

A intenção é que **um alarme de verdade acorde alguém e alguém assuma**. O celular toca como despertador
até alguém tocar em **"Ciente"**. Se o primeiro responsável não confirmar, toca o próximo. Se ninguém
confirmar, tocam todos e sai e-mail. Os outros ficam sabendo quem assumiu ("Fulano está cuidando"). Um
alarme que pisca não pode virar 50 toques.

## 2. Objetivos e não objetivos

### Objetivos

1. **Tipo de push novo `plantao_alarme`** no app:
   - Android: canal próprio de alarme (som no fluxo de alarme, tela cheia, toque repetido até a pessoa
     agir).
   - iPhone: push **Time Sensitive** com som de alarme de até 30 s, que o servidor repete enquanto for a
     vez da pessoa. Critical Alerts entra como melhoria se a Apple liberar.
2. **Tela de alarme** no app com **Ciente** e **Não posso agora**, em rotas autenticadas
   `POST /plantao/alarmes/:id/ciente` e `POST /plantao/alarmes/:id/nao-posso`.
3. **Escalonamento com estado no banco**: responsável 1 → (60 s) → responsável 2 → (60 s) → responsável 3
   → **todos** por 3 min, com e-mail → **esgotado**. Tudo isso sobrevive a deploy e roda com 2 instâncias.
4. **"Fulano está cuidando"** para quem já foi tocado. O console também mostra quem confirmou e quando, e o
   `Guarita_Alertas` fica marcado como visto.
5. **Anti-flood**: o mesmo fato vira um alarme só, há teto por condomínio e por pessoa, e o alarme é
   cancelado sozinho quando a causa some (a central de voz voltou, alguém atendeu a emergência).
6. **Compatível com o app antigo**: quem não tem a versão nova continua recebendo exatamente o que recebe
   hoje (push comum + e-mail, na hora).
7. **"Testar alarme"** no app, para o responsável conferir se o celular dele toca de verdade.

### Não objetivos

- Telefonia (ligação/SMS/WhatsApp). É o item 2 do roadmap e entra depois como mais um degrau desta mesma
  cascata (seção 5.8).
- Central humana ou parceira (regulação da PF).
- Alarmes do facial Dahua (item 5 do roadmap). Quando existirem, eles chamam o mesmo `acionar(...)`.
- Configurar os tempos da cascata por condomínio no console. Nesta entrega são constantes no código; o
  item 12 do roadmap (config fora do env) cobre isso.
- Mudar a forma como a emergência da IA toca o responsável. Ela já toca como chamada de interfone pelo
  `chamar_responsavel`. Aqui só se acrescenta o alarme de retaguarda para quem não atender (seção 5.6).

### Antiobjetivos (falha mesmo se "funcionar")

- Usar push VoIP/CallKit para algo que não é ligação (seção 4, abordagem B).
- Alguém silenciar o alarme com o celular de outra pessoa ainda bloqueado: confirmar exige desbloquear
  o aparelho (seção 5.4, decisão D3).
- A tela de alarme do Android ficar por cima da tela de bloqueio depois que o alarme acaba.
- Um alarme novo derrubar uma chamada de interfone em curso.

---

## 3. O que já existe e será reaproveitado (código real)

| Peça | Onde | Uso aqui |
|---|---|---|
| Quem é chamado e em que ordem | `ResponsaveisService.daHora` em `API/plantao/responsaveis.service.ts:172-195`; padrão = síndicos (`:198-204`); vínculo conferido a cada uso (`:222-233`) | A fila da cascata é uma foto do `daHora(cond, 'alarmes' \| 'emergencia', agora)` tirada quando o alarme nasce |
| Dedup entre instâncias | `adquirirJanela` em `API/interfone/estado-interfone.ts:20`, usada em `alerta-plantao.service.ts:74` (janela de 10 min, `:20`) | Continua sendo a 1ª barreira do mesmo fato |
| Rotina com lock distribuído | `executarComLock` (`API/common/lock-distribuido.ts:174`), padrão do `VigiaVozService.rodada` (`API/plantao/vigia-voz.service.ts:42-48`) e dos vencidos (`API/interfone/interfone-pedidos.service.ts:291`, `:300-306`) | Laço da cascata a cada 5 s, um por vez entre as réplicas |
| Seleção de aparelhos por versão | `InterfonePushService.aparelhos` (`API/interfone/interfone-push.service.ts:374-401`), que decide por `plataforma`, `voip_token` e `interfone_versao` (`:132-177`) | Mesmo desenho com um campo novo, `alarme_versao` |
| Push só de dados, alta prioridade | `NotificationsService.enviarDados` (`API/notifications/notifications.service.ts:155-170`, ttl fixo de 5 min) | Toque no Android (ganha parâmetro de ttl) |
| Push de alerta com blocos `apns`/`android` | `enviarParaToken` (`notifications.service.ts:209-240`) | Variante para o alarme do iPhone, com `interruption-level` e `apns-collapse-id` |
| Chaves livres no `aps` do FCM | `firebase-admin` 13.9.0: `Aps` tem `[customData: string]: any` (`click-cond-web/node_modules/firebase-admin/lib/messaging/messaging-api.d.ts:281`) e `CriticalSound { critical, name, volume }` (`:300-316`) | Dá para mandar `interruption-level` e o som crítico pelo FCM, sem ApnsClient próprio |
| Registro do aparelho | `mobile-auth.controller.ts:932-945` → `mobile-auth.service.ts:2936-2947` grava `interfone_versao`; o app manda `kInterfoneVersaoApp = 4` (`app/lib/services/interfone/interfone_api.dart:143`; `app/lib/services/firebase_service.dart:437-438`) | Mesmo caminho para `alarme_versao` e `alarme_pronto` |
| Push de dados com o app fechado (Android) | `_firebaseMessagingBackgroundHandler` (`app/lib/services/firebase_service.dart:516-531`) → `tratarPushDoInterfone` (`:536-555`) | Novo `case 'plantao_alarme'` e `'plantao_alarme_fim'` |
| Vigia de estado enquanto toca | `InterfoneChamadas._vigiar` (consulta a cada 2 s, teto de 70 s: `app/lib/services/interfone/interfone_chamadas.dart:334-358`), `deveFecharTela` (`:15-19`), `_garantirSessao` no isolate (`:363-367`) | Mesmo padrão: a tela de alarme fecha sozinha quando outro assume |
| Tela acima do Navigator | `PainelChamada` / `ChamadaNaTela.mostrar` (`app/lib/pages/shared/interfone/tela_chamada.dart:1465-1530`) | `AlarmeNaTela` no mesmo molde, sem cobrir uma chamada ativa |
| Pedido de tela cheia (Android 14+) | `PermissoesInterfone` com `canUseFullScreenIntent` / `requestFullIntentPermission` (`app/lib/services/interfone/permissoes_interfone.dart:61-106`, `:155-159`); `USE_FULL_SCREEN_INTENT` já está no manifesto (`app/android/app/src/main/AndroidManifest.xml:29`) | Mesmo fluxo, também para quem é responsável |
| Notificação local com ações em 2º plano | `CardAndroid` (flutter_local_notifications 22.3.3, canal `Importance.max`: `app/lib/services/card_ao_vivo/card_android.dart:60-75`; receiver no manifesto `:85-87`) | Canal de alarme + ações Ciente/Abrir |
| Canal nativo no MainActivity | `MainActivity.kt:38-53` (`high_importance_channel`) e MethodChannel `prestare/tela_segura` (`:22-35`) | MethodChannel `prestare/alarme` para ligar e desligar o "mostrar sobre a tela de bloqueio" só enquanto o alarme está na tela |
| Sessão do app no Keychain (iOS) | `CardIntents.swift:24-110` (salvar/ler token e `post(...)` para a API sem o Flutter) | Ação "Ciente" da notificação do iPhone (exige desbloqueio) |
| Toque VoIP/CallKit | `InterfonePushService.tocar` (`interfone-push.service.ts:115-187`, `VOIP_EXPIRACAO_S = 60` em `:33`); `AppDelegate.swift:68-127`; `parametrosDaChamada` (`interfone_chamadas.dart:43-97`) | **Não** é usado para alarme (seção 4). Continua sendo o toque da emergência com chamada (`chamar_responsavel`) |
| Visto do alerta | `GuaritaEventosService.marcarVisto` (`API/guarita/guarita-eventos.service.ts:419-428`); central (`API/central/central.service.ts:531-532`); colunas `visto_em`/`visto_por` (`click-cond-web/prisma/schema.prisma:2353-2368`) | "Ciente" grava o visto; o visto do console encerra a cascata |
| Ganchos atuais | Guarita: `avisarPlantao` (`guarita-eventos.service.ts:334-354`, tipos em `:59-63`, só ao vivo e recente `:68`); voz fora: `VigiaVozService.avisarSeFora` (`vigia-voz.service.ts:50-72`); emergência da IA: `responsaveisDeEmergencia` + `enviarAosSindicos` (`API/interfone/interfone-ia-alerta.service.ts:411-451`) | Passam a chamar `AlarmePlantaoService.acionar(...)` |

---

## 4. Abordagens

### A. Push de alarme nativo + cascata persistida na API — **recomendada**

- **Android**: o FCM manda só dados, em alta prioridade. O app monta a notificação no canal novo
  `plantao_alarme_v1`:
  - `Importance.max` e categoria `alarm`;
  - som próprio com `AudioAttributesUsage.alarm`;
  - `fullScreenIntent: true`;
  - flag `FLAG_INSISTENT` (4), que repete o som até a notificação sair;
  - `ongoing`, sem `autoCancel`.
- **iPhone**: o FCM manda um alerta com `interruption-level: time-sensitive`, som próprio `.caf` de até
  30 s e `apns-collapse-id` por alarme. Enquanto for a vez da pessoa, o servidor repete a cada 30 s.
- Se a Apple liberar Critical Alerts, a mesma carga troca para `critical` com volume 1 nos aparelhos que
  autorizaram.
- A cascata, o "Ciente" e o anti-flood ficam na API.
- **Prós**:
  - É o caminho de cada plataforma para "alarme". Uma notificação de categoria alarme, ou com uso de áudio
    de alarme, passa pelo Não Perturbe do Android quando o perfil permite alarmes (AOSP
    `ZenModeFiltering.isAlarm` e `shouldIntercept`). Time Sensitive fura o Foco e o resumo do iPhone.
  - Funciona com o app fechado.
  - Não depende de contrato.
  - Custo marginal ~zero.
- **Contras**:
  - Sem Critical Alerts, o iPhone com a chave de silêncio ligada **só vibra**. Time Sensitive não ignora
    o silencioso; só o crítico ignora.
  - Android 14+ pode ter a tela cheia negada (aí vira só um aviso que aparece no topo da tela).
  - Fabricantes com economia de bateria agressiva (Xiaomi, Samsung) podem atrasar ou impedir a entrega.
  - Exige versão nova do app nas duas lojas.

### B. Reaproveitar o toque VoIP/CallKit do interfone (alarme vira "ligação")

- O alarme seria uma "chamada" `Interfone_Chamadas` falsa. "Atender" vira Ciente e "Recusar" vira Não
  posso.
- **Prós**: o caminho já funciona com o app fechado nas duas plataformas, mostra tela cheia nativa e o
  toque se repete sozinho.
- **Contras** (decisivos):
  - A Apple descreve o PushKit para apps que "provide Voice-over-IP (VoIP) phone services". Todo push VoIP
    precisa virar uma ligação no CallKit, senão o iOS mata o app e pode parar de entregar VoIP
    (documentação do `pushRegistry(_:didReceiveIncomingPushWith:for:completion:)`). Um alarme sem áudio
    disfarçado de ligação arrisca a revisão e o próprio canal VoIP do interfone, que hoje funciona.
  - A mesma documentação diz que o `reportNewIncomingCall` dá erro com o Não Perturbe ligado. **Não fura
    o silêncio**, que é justamente o objetivo.
  - O toque de chamada usa o fluxo de campainha, que o modo silencioso cala nas duas plataformas.
  - No Android, o serviço em primeiro plano do plugin é do tipo `phoneCall`
    (`AndroidManifest.xml:93-98`). Usá-lo sem uma chamada de verdade é risco de política da Play.
  - Mistura com a preferência `interfone_receber` e com a regra de "uma chamada por vez"
    (`maximumCallGroups: 1`, `interfone_chamadas.dart:88-89`). Um alarme durante uma chamada de interfone
    derrubaria ou bloquearia um dos dois.
- **O que se aproveita de B**: o molde do código (id determinístico, vigia de estado, isolate de 2º plano,
  pedido de tela cheia, painel acima do Navigator) e, **na emergência com chamada real**, o toque que já
  existe. A abordagem A cobre só a retaguarda de quem não atender (seção 5.6).

### C. Serviço de plantão de terceiros ou telefonia

- PagerDuty, Opsgenie ou similar, com ligação ou SMS.
- **Prós**: ligação e SMS acordam qualquer um, inclusive quem não tem o app.
- **Contras**:
  - Cada responsável (síndico, zelador) teria de ter conta e outro app.
  - Preço: PagerDuty Professional custa US$ 21/usuário/mês no plano anual e US$ 25 no mensal
    (https://www.pagerduty.com/pricing/incident-management/), o que dá ≈ R$ 115–135/usuário/mês a
    ~R$ 5,4/US$. Para 15 condomínios × 2 responsáveis, ≈ R$ 3.400–4.000/mês.
  - Dados pessoais saem para outro operador (LGPD).
- A telefonia própria (tronco SIP, item 2 do roadmap, ~R$ 0,18–0,35/min segundo o relatório da noite)
  entra **depois**, como degrau "telefone" desta mesma cascata. O desenho da seção 5.2 já prevê o canal.

### A' (investigação, não bloqueia A): AlarmKit no iOS 26

- A Apple documenta que o alarme do AlarmKit "overrides both a device's focus and silent mode, if
  necessary". Ele exige a chave `NSAlarmKitUsageDescription` e autorização do usuário
  (https://developer.apple.com/documentation/alarmkit/scheduling-an-alarm-with-alarmkit).
- A documentação não diz se dá para agendar um alarme a partir de um push remoto com o app fechado (uma
  Notification Service Extension, por exemplo).
- Proposta: um **spike de 1 dia** depois de A estar no ar. Se funcionar, resolve o "silencioso no iPhone"
  sem depender da aprovação de Critical Alerts.

**Recomendação: A**, com Critical Alerts pedido em paralelo e AlarmKit como spike. B fica restrito ao que
já faz bem (ligação de verdade). C entra mais tarde só como degrau de telefonia.

---

## 5. Desenho (abordagem A)

### 5.1 Dados (SQL manual em `click-cond-web/prisma/sql/`, aplicado no RDS só com o aval)

**Tabela `Plantao_Alarmes`**: um alarme e a sua cascata.

| coluna | tipo | nota |
|---|---|---|
| id | int PK | |
| id_condominio | int | FK Condominios, cascade |
| motivo | varchar(20) | `alarme` (Guarita) \| `voz_fora` \| `emergencia` \| `teste` |
| chave | varchar(120) | a mesma do `AlertaDePlantao.chave` hoje (ex.: `alarme:panico:device:10`) |
| titulo | varchar(120) | |
| corpo | varchar(255) | |
| origem_tipo | varchar(20) null | `guarita_alerta` \| `chamada` |
| origem_id | int null | `Guarita_Alertas.id` ou `Interfone_Chamadas.id` |
| fila | text | JSON `[idUser, ...]`: foto do `daHora` no nascimento (a ordem não muda no meio) |
| passo | int | 0..k = individual; `PASSO_TODOS` = 100; `PASSO_ESPERA` = -1 (emergência esperando a chamada) |
| proximo_em | datetime(3) | quando o laço age de novo (re-toque ou próximo passo) |
| passo_iniciado_em | datetime(3) | |
| repeticoes | int default 0 | eventos iguais absorvidos (anti-flood) |
| ultimo_evento_em | datetime null | |
| ciente_em | datetime null | |
| ciente_por | int null | id_user |
| ciente_nome | varchar(120) null | |
| ciente_origem | varchar(10) null | `app` \| `console` \| `chamada` (quem atendeu a emergência) |
| encerrado_em | datetime null | |
| encerrado_motivo | varchar(12) null | `ciente` \| `esgotado` \| `resolvido` (visto no console) \| `cancelado` (a causa sumiu) |
| created_at, updated_at | datetime | |

Índices:

- `(encerrado_em, proximo_em)`: o laço.
- `(id_condominio, chave, encerrado_em)`: dedup e anti-flood.
- `(origem_tipo, origem_id)`: visto pelo console.

**Tabela `Plantao_Alarmes_Toques`**: quem foi alcançado, por qual canal (auditoria, autorização do
Ciente, "Fulano está cuidando" e teto por pessoa).

| coluna | tipo | nota |
|---|---|---|
| id | int PK | |
| id_alarme | int | FK Plantao_Alarmes, cascade |
| id_user | int | |
| passo | int | |
| canal | varchar(12) | `alarme` (push de alarme) \| `push` (comum/legado) \| `email` \| `fim` |
| resultado | varchar(10) | `ok` \| `falha` \| `sem_app` |
| criado_em | datetime(3) | |

Índices: `(id_alarme, id_user)` e `(id_user, criado_em)`.

**Colunas novas em `Users_Devices`** (`schema.prisma:150-182`, ao lado de `interfone_versao`):

- `alarme_versao int default 0`. 0 = app sem o alarme (recebe o legado); 1 = este desenho.
- `alarme_pronto tinyint default 0`. O app informa no registro se notificações, canal de alarme e (no
  Android 14+) tela cheia estão liberados. Serve para o console avisar o síndico.
- `alarme_critico tinyint default 0`. iPhone que autorizou `.criticalAlert`; só vale depois que a Apple
  liberar o entitlement.

Migração idempotente com `-verificacao.sql` e `-rollback.sql`, como a de `Portaria_Responsaveis`.

### 5.2 Cascata (`AlarmePlantaoService`, novo, em `API/plantao/`)

Constantes em `API/plantao/alarme-regras.ts`, todas com teste:

| nome | valor | por quê |
|---|---|---|
| `PASSO_INDIVIDUAL_MS` | 60 s | dois toques de 30 s no iPhone (o som de push vai até 30 s) |
| `RETOQUE_MS` | 30 s | só iPhone: o som não se repete sozinho com o app fechado |
| `MAX_PASSOS_INDIVIDUAIS` | 3 | igual ao "até 3 degraus" do desenho 24h (seção 9.5) |
| `FASE_TODOS_MS` | 3 min | todos tocam (re-toque de 30 s no iPhone) |
| `TICK_MS` | 5 s | laço com lock |
| `ESPERA_EMERGENCIA_MS` | janela do toque do condomínio + 5 s | a mesma janela da chamada do responsável (desenho 24h, seção 9.5) |

`acionar(e: { idCondominio, motivo, chave, titulo, corpo, origem?, quando? }, agora)` substitui o miolo de
`AlertaPlantaoService.avisar`. O `avisar` vira uma fachada, para os chamadores atuais não mudarem
(`guarita-eventos.service.ts:341`, `vigia-voz.service.ts:61`). Passos:

1. `fila = daHora(cond, motivo === 'emergencia' ? 'emergencia' : 'alarmes', agora)`. Vazia →
   `sem_responsavel` (warn, como hoje em `alerta-plantao.service.ts:68-71`).
2. **Anti-flood** (seção 5.5). Se for o mesmo fato de um alarme aberto: `repeticoes++` e sai, sem tocar.
3. Separa a fila pela capacidade do aparelho, consultando `Users_Devices` como em
   `interfone-push.service.ts:374-401`, mas **sem** o filtro `interfone_receber`. Estar na lista de
   alarmes é a adesão, decisão F4/F14 já registrada em `alerta-plantao.service.ts:58-59`.
   - **legado**: sem nenhum aparelho com `alarme_versao >= 1`. Recebe **na hora** o que recebe hoje
     (`sendPushNotification` + `sendAlertaPlantao`) e fica registrado em `Toques` com `canal = push` e
     `email`. Ninguém perde aviso em relação a hoje.
   - **alarmáveis**: o resto, na ordem da fila.
4. Nenhum alarmável → encerra na hora (`encerrado_motivo = esgotado`, só o legado agiu). Igual a hoje.
5. Cria a linha com:
   - `passo = 0` (ou `PASSO_TODOS` se `motivo = emergencia` sem chamada, ou `PASSO_ESPERA` se for
     emergência com chamada tocando);
   - `proximo_em = agora` (o laço toca no mesmo tick);
   - toque imediato inline, para não esperar até 5 s.

`rodada()` a cada `TICK_MS` com `executarComLock(prisma, 'plantao:alarmes', ...)`:

- Consulta barata: `encerrado_em IS NULL AND ciente_em IS NULL AND proximo_em <= agora LIMIT 50`. Sem
  linha, não faz mais nada.
- Para cada alarme (as escritas são condicionais, `updateMany where passo = X and ciente_em is null`; o
  `count = 1` garante que só uma rodada age):

| situação | ação |
|---|---|
| `PASSO_ESPERA` e a chamada de origem foi atendida por um responsável | ciente automático (`ciente_origem = chamada`, nome de quem atendeu) |
| `PASSO_ESPERA` vencido sem atendimento | `PASSO_TODOS` |
| passo individual `k` e `agora < passo_iniciado_em + PASSO_INDIVIDUAL_MS` | re-toque no iPhone do alvo `k`; `proximo_em += RETOQUE_MS` (o Android segue tocando sozinho com `FLAG_INSISTENT`) |
| passo individual vencido | `k+1` se existir e `k+1 < MAX_PASSOS_INDIVIDUAIS`; senão `PASSO_TODOS` |
| entrada em `PASSO_TODOS` | toque em **todos** os alarmáveis (menos quem disse "Não posso"); **e-mail uma vez** a todos da fila com e-mail (`sendAlertaPlantao`, texto "ninguém confirmou ainda") |
| `PASSO_TODOS` dentro de `FASE_TODOS_MS` | re-toque no iPhone a cada 30 s |
| `PASSO_TODOS` vencido | encerra `esgotado`; push `fim` a todos ("Ninguém confirmou o alarme. Confira o console."); `logger.error` (o mesmo padrão de "não chegou a ninguém" em `alerta-plantao.service.ts:113`) |

Quem é alvo de um passo individual continua tocando nos passos seguintes? **Não.** O Android dele recebe
`plantao_alarme_fim` com `motivo=passou` e a notificação vira um aviso silencioso: "Alarme passou para o
próximo responsável. Toque para ver". Assim um celular esquecido não fica tocando 6 min. No `PASSO_TODOS`
ele volta a tocar.

**Degrau futuro "telefone"**: um `canal = 'telefone'` em `Toques` e um passo entre o último individual e o
`PASSO_TODOS` (ou junto dele), sem mudar o resto.

### 5.3 Push (API)

Função nova `NotificationsService.enviarAlarme(token, plataforma, carga, opcoes)`, irmã de
`enviarParaToken`, com o mesmo tratamento de token morto que hoje (`notifications.service.ts:241-252`).
Ela **não** usa o fan-out de `sendPushNotification`: a seleção de aparelhos já foi feita.

**Android** (`alarme_versao >= 1`): só dados, prioridade alta, com `ttl` igual ao tempo que resta no passo.
Por isso `enviarDados` (`:155-160`) ganha um parâmetro opcional de ttl.

```json
{ "type": "plantao_alarme", "id": "123", "titulo": "Pânico acionado — Res. Boa Vista",
  "corpo": "...", "motivo": "alarme", "criado_em": "2026-12-11T06:02:11Z", "passo": "0" }
```

**iPhone** (`alarme_versao >= 1`): alerta pelo FCM.

```js
apns: {
  headers: { 'apns-priority': '10', 'apns-push-type': 'alert',
             'apns-collapse-id': `plantao-${id}`, 'apns-expiration': String(agoraSeg + 120) },
  payload: { aps: {
    alert: { title, body }, sound: 'alarme_plantao.caf',          // ≤ 30 s
    'interruption-level': 'time-sensitive', 'relevance-score': 1,
    category: 'PLANTAO_ALARME', 'thread-id': `plantao-${id}`,
  }, type: 'plantao_alarme', id: '123' },
}
// alarme_critico = 1 e ALARME_CRITICO_LIBERADO (constante no código, ligada só após o aval da Apple):
//   sound: { critical: true, name: 'alarme_plantao.caf', volume: 1 }, 'interruption-level': 'critical'
```

- As chaves `interruption-level`, `relevance-score` e o dicionário `sound` com `critical`/`volume` são as
  da referência de payload da Apple (Tabelas 1 e 3 de
  https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification).
- O som precisa ter menos de 30 s; acima disso o iOS toca o padrão
  (https://developer.apple.com/documentation/usernotifications/unnotificationsound).

**Fim** (`plantao_alarme_fim`, motivos `ciente | passou | esgotado | resolvido | cancelado`):

- Android: só dados. O app cancela a notificação insistente e põe um aviso silencioso no canal
  `plantao_info`, por exemplo "Fulano está cuidando".
- iPhone: alerta com o **mesmo `apns-collapse-id`**, `interruption-level: passive` e sem som. Ele substitui
  a notificação do alarme na tela de bloqueio.
- Vai a todos que estão em `Toques` com `canal = alarme`, menos quem confirmou.

**Legado**: exatamente o que `alerta-plantao.service.ts:83-109` faz hoje.

### 5.4 Rotas

Controller novo `PlantaoAppController` (`@UseGuards(UsuarioAppGuard)`, `@Controller('plantao')`, molde de
`API/interfone/interfone-app.controller.ts:25-36`):

| rota | quem pode | resposta |
|---|---|---|
| `GET plantao/alarmes/:id` | quem está em `Toques` do alarme, ou síndico atual do condomínio | `{ id, titulo, corpo, condominio, criado_em, estado: 'tocando'\|'ciente'\|'encerrado', ciente_nome, sou_alvo_agora, repeticoes }` |
| `POST plantao/alarmes/:id/ciente` | idem | 200 `{ estado: 'ciente' }`; 409 `{ motivo: 'ja_ciente', ciente_nome }`; 410 `{ motivo: 'encerrado' }`; 403 fora da lista |
| `POST plantao/alarmes/:id/nao-posso` | alvo do passo individual atual | 200: avança o passo já (`proximo_em = agora`) e tira a pessoa dos re-toques de `PASSO_TODOS`; 409 se não for a vez dela |
| `GET plantao/alarmes?abertos=1` | o próprio usuário | alarmes das últimas 24 h em que ele foi alcançado (banner na home do app) |
| `POST plantao/alarmes/teste` | quem está em `Portaria_Responsaveis` ou é síndico | cria `motivo = teste` só para o próprio usuário, sem cascata; teto de 3 por hora |
| `GET plantao/meu-plantao` | o próprio usuário | `{ responsavel: bool, alarmes: bool }`: o app só pede permissões a quem é responsável |

Regras do **Ciente**:

- A escrita é atômica:
  `updateMany({ where: { id, ciente_em: null, encerrado_em: null }, data: {...} })`. Com `count = 0`,
  relê e devolve 409 ou 410. Duas pessoas ao mesmo tempo → uma ganha.
- O mesmo ato:
  - encerra com `encerrado_motivo = ciente`;
  - grava `Guarita_Alertas.visto_em` e `visto_por = 'Plantão: <nome>'` quando
    `origem_tipo = guarita_alerta` (mesmo formato de `central.service.ts:532`);
  - registra auditoria `PLANTAO_ALARME_CIENTE` (molde de `responsaveis.service.ts`, `auditoria.registrar`);
  - manda o fim aos outros.
- **Exige aparelho desbloqueado** (decisão D3):
  - iPhone: ação `CIENTE` com `.authenticationRequired`;
  - Android: ação com `showsUserInterface: true`, que abre o app depois do desbloqueio, como o AUTORIZAR
    do card faz hoje (`firebase_service.dart`, comentário de `_autorizarPelaNotificacao`).

**Console / síndico**:

- `marcarVisto` (`guarita-eventos.service.ts:419-428`) e o visto da central (`central.service.ts:531`)
  passam a chamar `alarmes.resolverPorOrigem('guarita_alerta', id, quem)`: encerra com `resolvido`, manda
  o fim "Visto no console por X".
- A seção "Responsáveis de plantão" do console mostra, por responsável:
  - "Alarme: pronto";
  - "app antigo: só aviso comum";
  - "sem app".

  O estado vem de `Users_Devices.alarme_versao` e `alarme_pronto`.
- Lista dos alarmes do dia com a linha do tempo (de `Toques`).

### 5.5 Anti-flood

1. **Mesmo fato**: alarme aberto com o mesmo `(id_condominio, chave)` → `repeticoes++` e
   `ultimo_evento_em`, sem toque novo. O `adquirirJanela` atual continua como 1ª barreira entre réplicas.
   A criação roda sob `executarComLock('plantao:alarme:<cond>:<chave>')`.
2. **Depois do Ciente**: a mesma chave por 10 min (`JANELA_PADRAO_PLANTAO_MS`,
   `alerta-plantao.service.ts:20`) só registra (console + `repeticoes`), sem tocar. Depois de `esgotado`,
   30 min.
3. **Por condomínio**: no máximo **2 alarmes tocando** ao mesmo tempo. Do 3º em diante, o fato é anexado
   ao alarme aberto mais antigo ("+ Porta aberta — Portão 2"). Teto de **6 cascatas por hora**; acima
   disso, só o legado (push comum + e-mail) e `logger.warn`.
4. **Por pessoa**: no máximo 1 toque a cada 20 s, somando todos os alarmes (coalesce), e teto de 20
   toques/hora. Acima disso, o `Toques` registra `resultado = falha` com motivo `teto`.
5. **A causa sumiu**:
   - `voz_fora`: o vigia (`vigia-voz.service.ts:52-53`) cancela o alarme aberto quando o batimento volta
     (`cancelado`, fim "A portaria virtual voltou ao ar"). Continua no máximo 1/h por condomínio
     (`JANELA_VOZ_FORA_MS`, `:11`).
   - Emergência atendida pela chamada → ciente automático (seção 5.6).
6. **Só eventos ao vivo**: a regra do Guarita (sem `recuperacao`, só < 10 min,
   `guarita-eventos.service.ts:337-338`) continua valendo.
7. **FCM**: todo push só de dados de alarme vira notificação visível. Isso importa porque o FCM pode
   rebaixar a prioridade de quem manda alta prioridade sem notificação visível
   (https://firebase.google.com/docs/cloud-messaging/android/message-priority).

### 5.6 Emergência (motivo `emergencia`)

- **A IA chamou `chamar_responsavel` com motivo emergência** (já toca como chamada; seção 6.3 e 9.5 do
  desenho 24h):
  - `ia_urgente` cria o alarme com `PASSO_ESPERA`, `origem_tipo = chamada` e
    `proximo_em = agora + ESPERA_EMERGENCIA_MS`;
  - se um responsável atender a chamada → ciente automático com o nome dele, e o fim "Fulano atendeu a
    emergência";
  - se ninguém atender → `PASSO_TODOS` direto (sem cascata individual).

  Assim não tocam duas coisas ao mesmo tempo no mesmo celular.
- **`ia_urgente` sem chamada tocando** → `PASSO_TODOS` na hora.
- **O caminho de hoje** (`interfone-ia-alerta.service.ts:426-451`: push comum + e-mail aos síndicos e aos
  responsáveis de emergência) **continua para os aparelhos legado**. Para os alarmáveis, ele é substituído
  pelo alarme.

### 5.7 App (Flutter + nativo)

Versão nova do app (≥ 1.2.59). Hoje a versão é `1.2.58+113` (`app/pubspec.yaml:6`). O app registra
`alarme_versao: 1` e `alarme_pronto` no mesmo POST que já leva `interfone_versao`
(`firebase_service.dart:437-438`).

**Rotear o push** (`firebase_service.dart`):

- `tratarPushDoInterfone` (`:536-555`) ganha `plantao_alarme` → `AlarmePlantao.mostrar(data)` e
  `plantao_alarme_fim` → `AlarmePlantao.aoFim(data)`. Assim vale nos três lugares que já chamam essa
  função:
  - `onMessage` (`:172-176`);
  - o handler de 2º plano (`:530`);
  - o toque na notificação (`handleNotificationNavigation`, `:285-296`).

**Android**:

- **Canais**, criados no `CardAndroid._iniciar`, ou num `AlarmeAndroid` irmão:
  - `plantao_alarme_v1`: "Alarmes do condomínio", `Importance.max`, som `raw/alarme_plantao.ogg`,
    `audioAttributesUsage: AudioAttributesUsage.alarm`, vibração longa.
  - `plantao_info`: "Avisos de plantão", importância padrão, sem som.

  O id leva versão porque som, importância e vibração "só podem ser modificados antes de o canal ser
  criado" (https://developer.android.com/reference/android/app/NotificationChannel, `setSound` e
  `setImportance`).
- **Notificação**: `AndroidNotificationDetails` com
  - `category: AndroidNotificationCategory.alarm`;
  - `fullScreenIntent: true`;
  - `ongoing: true` e `autoCancel: false`;
  - `additionalFlags: Int32List.fromList([4])` (`FLAG_INSISTENT`, som repetido; documentado no
    `additionalFlags` do flutter_local_notifications);
  - `timeoutAfter` igual ao fim do passo;
  - ações **Ciente** (`showsUserInterface: true`) e **Não posso** (`showsUserInterface: false`, POST em
    2º plano com a sessão do isolate, como `_garantirSessao` em `interfone_chamadas.dart:363-367`);
  - id da notificação derivado do id do alarme.
- **Tela de bloqueio**: o README do flutter_local_notifications manda pôr `showWhenLocked` e
  `turnScreenOn` na activity. Fixo no `MainActivity`, isso deixaria **o app inteiro** acima da tela de
  bloqueio sempre que estivesse no topo. Em vez disso, um MethodChannel `prestare/alarme` no
  `MainActivity.kt` (molde de `prestare/tela_segura`, `:22-35`) chama
  `setShowWhenLocked(true)`/`setTurnScreenOn(true)` só enquanto a tela de alarme está aberta e desliga ao
  fechar.
- **Tela cheia no Android 14+**: `NotificationManager.canUseFullScreenIntent()`. Sem a permissão, o aviso
  aparece expandido no topo da tela de bloqueio (https://developer.android.com/reference/android/app/NotificationManager#canUseFullScreenIntent()).
  - O pedido reaproveita `PermissoesInterfone` (`permissoes_interfone.dart:61-106`), com texto próprio
    para o responsável.
  - É disparado quando `GET plantao/meu-plantao` diz `alarmes: true`.
- **Não Perturbe**: o canal com uso de áudio "alarme" passa quando o perfil do Não Perturbe permite
  alarmes (AOSP `ZenModeFiltering.isAlarm`: `CATEGORY_ALARM || USAGE_ALARM`). **Não** pedir acesso à
  política do Não Perturbe (`ACCESS_NOTIFICATION_POLICY`/`setBypassDnd`): é desnecessário e invasivo.
- Em "silêncio total", nada passa; isso é documentado no "Testar alarme".

**iPhone**:

- Capacidade **Time Sensitive Notifications** no App ID e no `Click.entitlements` (hoje só tem
  `aps-environment`, `app/ios/Runner/Click.entitlements`).
- Som `alarme_plantao.caf` (< 30 s) no bundle.
- Categoria `PLANTAO_ALARME` registrada no `AppDelegate`, com:
  - ação `CIENTE` (`.authenticationRequired`, `.foreground` não);
  - ação `NAO_POSSO`.
- O handler nativo (`userNotificationCenter(_:didReceive:)`, repassando ao `super` o que não for desta
  categoria, para não quebrar o firebase_messaging) chama a API com a sessão do Keychain.
- O helper de `CardIntents.swift:24-110` (`ler()`, `post(...)`) hoje vive no alvo do widget. Ele vai para
  um arquivo compartilhado entre os dois alvos.
- Critical Alerts (se aprovado):
  - entitlement `com.apple.developer.usernotifications.critical-alerts`;
  - `requestPermission(criticalAlert: true)`, que o firebase_messaging já expõe;
  - informar `alarme_critico = 1`.

**Tela de alarme `AlarmePlantaoPage`**:

- Desenhada acima do Navigator, no molde de `PainelChamada`/`ChamadaNaTela.mostrar`
  (`tela_chamada.dart:1465-1530`), no tema Prestare Dark (`#0B0B0B` / branco, como em
  `interfone_chamadas.dart:73-75`).
- Mostra:
  - ícone por motivo (pânico, porta, central de voz, emergência);
  - título, condomínio e hora;
  - "repetiu N vezes" quando houver.
- Botões:
  - **"Ciente — vou verificar"** (grande);
  - **"Não posso agora"** (passa adiante; só aparece quando `sou_alvo_agora`).
- Com o app aberto no Android, toca o som em loop pelo próprio canal, que já é insistente. No iPhone, o
  `onMessage` abre a tela e o som vem da apresentação em primeiro plano (`firebase_service.dart:141-145`).
- **Vigia**: `GET plantao/alarmes/:id` a cada 2 s com teto, igual a `InterfoneChamadas._vigiar`
  (`interfone_chamadas.dart:334-358`). Estado diferente de `tocando` → troca a tela por
  "Fulano está cuidando" e cancela a notificação.
- **Chamada de interfone ativa** (`ChamadaNaTela.ativa`) → o alarme não cobre a chamada; aparece como
  faixa no topo com "Ver".
- Respostas:
  - Ciente 409 → mostra "Fulano já está cuidando";
  - 410 → "Alarme encerrado";
  - 401 → "Entre no app para confirmar" (o alarme já tocou; a cascata segue).

**"Testar alarme"**: em Perfil → Notificações, só para responsáveis. Faz `POST plantao/alarmes/teste` e
mostra o que falta ("tela cheia desligada", "canal Alarmes silenciado",
"iPhone: Time Sensitive desligado em Ajustes").

### 5.8 Falhas e como o desenho reage

| falha | efeito | reação |
|---|---|---|
| Firebase desligado ou credencial ausente | `enviarAlarme` devolve `desligado` | `Toques.resultado = falha`; o passo segue o relógio; o e-mail do `PASSO_TODOS` ainda sai; `logger.error` se nada sair (como hoje) |
| Token morto | `messaging/registration-token-not-registered` | mesmo `esquecerToken` de hoje; a pessoa conta como "não alcançada" e a cascata não espera por ela (passo encurtado para 0) |
| Réplica cai no meio | o lock expira | a outra réplica pega no próximo tick; o estado está no banco |
| Duas réplicas no mesmo tick | lock + `updateMany` condicional | só uma avança o passo |
| Deploy no meio do alarme | nada se perde | idem |
| App sem sessão (401) no Ciente | não confirma | tela pede login; a cascata segue; o console ainda pode dar visto |
| Android: tela cheia negada | aviso no topo, sem tela cheia | o som insistente continua; "Testar alarme" e console mostram `alarme_pronto = 0` |
| Android: app parado à força / economia de bateria agressiva | FCM pode não entregar | documentado no teste; o próximo da cascata toca |
| iPhone com a chave de silêncio | Time Sensitive só vibra | Critical Alerts (se aprovado) ou spike do AlarmKit; até lá, avisar no "Testar alarme" |
| iPhone: o usuário desligou Time Sensitive para o app | vira notificação comum | o app detecta (`timeSensitiveSetting` nas configurações de notificação) e informa `alarme_pronto = 0` |
| Banco fora | `acionar` falha | o `avisar` cai no legado (push + e-mail) dentro de try/catch; nunca lança (mesma regra de `alerta-plantao.service.ts:33`) |

---

## 6. Custos

| item | R$/mês | por uso |
|---|---|---|
| FCM (Android e iPhone via APNs) | 0 (o FCM não cobra por mensagem) | 0 |
| APNs / Apple Developer Program | já pago (conta 9FD7V97G5V) | 0 |
| E-mail (SMTP já configurado no EB) | 0 incremental | ~0 (1 e-mail por pessoa por alarme, só no `PASSO_TODOS`) |
| Banco (2 tabelas pequenas, laço a cada 5 s com consulta indexada) | ~0 (dentro do RDS atual) | — |
| Critical Alerts / Time Sensitive | 0 (entitlement) | 0 |
| Desenvolvimento (estimativa) | API 3–4 dias; app 5–7 dias (Android + iOS nativo); bancada 1–2 dias | — |
| Para comparação, C (PagerDuty Professional) | ≈ R$ 115–135 por usuário (US$ 21–25) | ligação/SMS incluídos |
| Degrau telefone futuro (item 2 do roadmap) | conforme contrato do tronco | ~R$ 0,18–0,35/min (relatório da noite) |

## 7. Riscos

1. **iPhone no silencioso não toca** sem Critical Alerts. A Apple concede o entitlement só por formulário
   (https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.usernotifications.critical-alerts)
   e costuma restringir a saúde e segurança pública. Pode ser negado. Mitigação:
   - vibração;
   - re-toque a cada 30 s;
   - cascata para outra pessoa;
   - spike do AlarmKit.
2. **Política da Play para tela cheia**: desde 22/01/2025, só apps cuja função principal é chamada ou
   alarme recebem `USE_FULL_SCREEN_INTENT` por padrão; os outros precisam pedir ao usuário e "gracefully
   degrade" (https://support.google.com/googleplay/android-developer/answer/13392821). O app já declara a
   permissão por causa do interfone; a declaração no Play Console precisa cobrir também o alarme.
3. **Fadiga de alarme**: porta aberta piscando acorda o síndico toda noite e ele silencia o canal (e aí
   perde o pânico). Mitigação:
   - anti-flood;
   - **decisão D5**: "Porta aberta" pode ficar como aviso comum, e só pânico, porta violada e voz fora
     tocam como alarme.
4. **Nome de quem confirmou visível aos outros responsáveis** ("Fulano está cuidando"). Todos são do
   plantão do mesmo condomínio, mas é dado pessoal (decisão D4).
5. **`collapse-id` no iPhone**: não está documentado se a notificação substituída toca o som de novo.
   Precisa de bancada. Se não tocar, cada re-toque usa um identificador novo e o fim apaga os anteriores.
6. **Atraso do FCM** em fabricantes agressivos (Xiaomi, Samsung com otimização). Mitigação:
   - cascata;
   - guia "Sem restrição de bateria" no "Testar alarme".

   **Não** usar `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (permissão restrita na Play).
7. **Regressão no app** (handler de 2º plano compartilhado com o interfone e o card). Mitigação: o
   roteamento fica todo em `tratarPushDoInterfone`, com testes; nada muda nos tipos existentes.
8. **Migração**: 2 tabelas + 3 colunas, SQL manual antes do deploy (fluxo do RDS via CloudShell). Sem
   app novo, a API se comporta como hoje (todos legado).

## 8. Testes

### Unitários (API, jest, Prisma falso e relógio falso, no molde de `alerta-plantao.service.spec.ts` e `vigia-voz.service.spec.ts`)

- **`acionar`**:
  - sem responsável → `sem_responsavel`;
  - todos legado → push comum + e-mail na hora, alarme `esgotado` imediato, igual a hoje;
  - fila mista → legado avisado na hora e alarmáveis em cascata;
  - emergência sem chamada → `PASSO_TODOS`;
  - emergência com chamada → `PASSO_ESPERA`.
- **Laço**:
  - passo avança aos 60 s;
  - re-toque do iPhone aos 30 s (Android não re-toca);
  - `PASSO_TODOS` depois do 3º individual ou do último da fila;
  - e-mail só uma vez;
  - `esgotado` aos 3 min;
  - duas rodadas concorrentes não duplicam toque (lock + `updateMany`);
  - "passou" manda o fim ao alvo anterior.
- **Ciente**:
  - só quem está em `Toques` ou é síndico (403);
  - corrida entre dois → um 200, outro 409 com o nome;
  - depois de encerrado → 410;
  - grava `Guarita_Alertas.visto_*`;
  - auditoria;
  - fim a todos menos quem confirmou.
- **Não posso**: só o alvo atual; avança na hora; a pessoa sai dos re-toques de `PASSO_TODOS`.
- **Anti-flood**:
  - mesma chave aberta → `repeticoes`;
  - 3º alarme do condomínio anexado;
  - teto de 6 por hora → legado;
  - teto por pessoa (20 s / 20 por hora);
  - janela pós-ciente de 10 min.
- **Cargas**:
  - Android só dados, com ttl;
  - iPhone com `interruption-level: time-sensitive`, `apns-collapse-id`, `sound` do arquivo;
  - crítico só com `alarme_critico = 1` e a constante ligada;
  - fim com `passive` e sem som.
- **Ganchos**:
  - Guarita `avisarPlantao` → `acionar`;
  - `marcarVisto` → `resolvido`;
  - vigia da voz: batimento volta → `cancelado`;
  - `ia_urgente` com chamada atendida por responsável → ciente automático.
- **Registro do aparelho**: grava `alarme_versao`, `alarme_pronto` e `alarme_critico`.

### Unitários (app, flutter test)

- `tratarPushDoInterfone` roteia `plantao_alarme`/`plantao_alarme_fim` e não muda os tipos existentes.
- Parâmetros da notificação: canal `plantao_alarme_v1`, uso de áudio alarme, flag 4, tela cheia,
  categoria alarme.
- `deveFecharAlarme(estado)`.
- Tela:
  - Ciente 200/409/410/401;
  - "Não posso" só com `sou_alvo_agora`;
  - não cobre a chamada ativa.
- Textos do pedido de permissão.
- O MethodChannel `prestare/alarme` liga e desliga o "sobre a tela de bloqueio".

### Bancada (depois de publicar; Boa Vista + 2 celulares)

| # | cenário | esperado |
|---|---|---|
| 1 | Android 14/15, tela apagada e bloqueada, campainha no silencioso, pânico no Guarita | toca no volume de alarme, tela cheia, repete até a ação; Ciente pede desbloqueio |
| 2 | Android, Não Perturbe com alarmes permitidos | toca |
| 3 | Android, Não Perturbe em silêncio total | não toca (documentar) |
| 4 | Android, tela cheia negada | aviso no topo, som insistente; console mostra "alarme: falta permissão" |
| 5 | Android, app removido dos recentes; Xiaomi/Samsung com economia de bateria | anotar a latência; se não entregar, o 2º responsável toca em 60 s |
| 6 | iPhone, app fechado, Foco "Dormir" | Time Sensitive fura o Foco, toca e repete a cada 30 s |
| 7 | iPhone, chave de silêncio ligada | só vibra (registrar); com Critical Alerts, toca |
| 8 | iPhone, `collapse-id`: o re-toque toca de novo? | registrar; ajustar conforme o risco 5 |
| 9 | 2 responsáveis: o 1º ignora | o 2º toca em 60 s; o 1º recebe "passou para o próximo" |
| 10 | o 2º dá Ciente | o 1º recebe "Fulano está cuidando"; console mostra o visto |
| 11 | ninguém confirma | todos tocam; e-mail chega; aos ~6 min encerra `esgotado` |
| 12 | "Porta aberta" piscando 20 vezes em 2 min | 1 alarme, `repeticoes = 20` |
| 13 | central de voz parada (janela combinada) e depois religada | alarme "fora do ar" e depois "voltou ao ar" |
| 14 | Tecla 0 "Sou do SAMU", responsável atende a chamada | sem alarme extra; ciente automático com o nome de quem atendeu |
| 15 | Alarme durante uma chamada de interfone em curso | a chamada não cai; faixa "Alarme" no topo |
| 16 | App antigo (1.2.58) num dos responsáveis | recebe push comum + e-mail na hora, como hoje |

Medir a latência entre o evento no Guarita e o som no celular (alvo: p95 < 10 s).

## 9. O que depende do dono

**Conta e loja**

1. Aprovar a **versão nova do app** (≥ 1.2.59) para TestFlight e Play (memória: "Subir app = emulador";
   TestFlight só quando o dono disser TestFlight).
2. **Apple Developer (team 9FD7V97G5V)**: habilitar **Time Sensitive Notifications** no App ID
   `br.com.clickprestare.app` e regenerar os perfis do `fastlane match`.
3. **Pedir Critical Alerts** (formulário da Apple). A justificativa sugerida é "alarme de pânico e
   intrusão do condomínio para o responsável de plantão". Pode levar semanas e ser negado; o desenho
   funciona sem ele.
4. **Play Console**: conferir e atualizar a declaração de `USE_FULL_SCREEN_INTENT` (o app já declara por
   causa do interfone; incluir "alarme de segurança do condomínio").
5. **SQL no RDS** (2 tabelas + 3 colunas), no fluxo de sempre, antes do deploy da API.

**Decisões de produto**

| # | decisão | recomendação |
|---|---|---|
| D1 | Tempos: 60 s por pessoa, até 3 pessoas, 3 min de "todos" | aceitar; rever depois da bancada |
| D2 | E-mail só no "todos" (hoje sai na hora) | aceitar; o legado continua recebendo na hora |
| D3 | Ciente exige desbloquear o celular | sim: quem pegou o celular de outro não silencia o pânico |
| D4 | Mostrar aos outros o nome de quem assumiu | sim (só entre responsáveis do mesmo condomínio) |
| D5 | "Porta aberta" toca como alarme ou fica aviso comum | aviso comum; alarme só pânico, porta violada, voz fora e emergência |
| D6 | Som do alarme (licença livre ou gravado) | escolher um som próprio de ~25 s |
| D7 | Depois de "esgotado", avisar o suporte Prestare | só log de erro por enquanto; o canal que acorda é o item 6 das decisões da noite (SNS/SMS) |
| D8 | Spike do AlarmKit (iOS 26) se a Apple negar o crítico | sim, 1 dia |

**Contrato e jurídico**: nenhum contrato novo. Cabe uma frase no contrato/SLA de que o alarme depende do
celular do responsável (bateria, internet, silencioso no iPhone). A Prestare não opera central (desenho
24h, seção 1).

---

## Fontes oficiais consultadas

- Apple — campos do payload (`interruption-level`, `relevance-score`, `sound.critical/volume`):
  https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification
- Apple — `timeSensitive`: "breaks through system notification controls"; o usuário pode desligar:
  https://developer.apple.com/documentation/usernotifications/unnotificationinterruptionlevel/timesensitive
- Apple — Critical Alerts: entitlement por formulário; "ignore the mute switch and Do Not Disturb":
  https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.usernotifications.critical-alerts
  e https://developer.apple.com/documentation/usernotifications/unauthorizationoptions/criticalalert
- Apple — som de notificação < 30 s:
  https://developer.apple.com/documentation/usernotifications/unnotificationsound
- Apple — PushKit precisa reportar ao CallKit, senão o app é encerrado; o Não Perturbe gera erro no
  `reportNewIncomingCall`:
  https://developer.apple.com/documentation/pushkit/pkpushregistrydelegate/pushregistry(_:didreceiveincomingpushwith:for:completion:)
  e https://developer.apple.com/documentation/pushkit/responding-to-voip-notifications-from-pushkit
- Apple — AlarmKit (iOS 26): "overrides both a device's focus and silent mode":
  https://developer.apple.com/documentation/alarmkit/scheduling-an-alarm-with-alarmkit
- Android — `canUseFullScreenIntent` / `ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT`:
  https://developer.android.com/reference/android/app/NotificationManager#canUseFullScreenIntent()
- Android — canal: som e importância imutáveis depois de criado; `setBypassDnd` só com acesso à política:
  https://developer.android.com/reference/android/app/NotificationChannel
- Android — notificações urgentes e tela cheia:
  https://developer.android.com/develop/ui/views/notifications/time-sensitive
- AOSP — `ZenModeFiltering.isAlarm` (`CATEGORY_ALARM || USAGE_ALARM`):
  https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/services/core/java/com/android/server/notification/ZenModeFiltering.java
- Google Play — política de `USE_FULL_SCREEN_INTENT`:
  https://support.google.com/googleplay/android-developer/answer/13392821
- Firebase — prioridade de mensagem e rebaixamento:
  https://firebase.google.com/docs/cloud-messaging/android/message-priority
- PagerDuty — preços: https://www.pagerduty.com/pricing/incident-management/
