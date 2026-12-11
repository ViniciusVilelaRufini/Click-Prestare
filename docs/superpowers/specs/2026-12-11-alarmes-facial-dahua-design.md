# Alarmes do facial Dahua/Intelbras (porta forçada, porta aberta, violação, coação) — desenho

Data: 11/12/2026. Autor: Claude. Branch de referência: `feat/autonomia-24h` (worktree `C:/w/autonomia`).
Item 5 da seção 3 de `docs/operacao/2026-12-11-portaria-autonoma-noite.md`. **Nada aqui foi implementado.**
Precisa do aval do dono (seção 10) e de uma **bancada de captura com o SS 3530 antes de escrever código**
(seção 8.1): os nomes de evento abaixo vêm da documentação; o que o firmware Intelbras manda de fato só a
bancada confirma.

---

## 1. Intenção

Hoje o portão social com facial Dahua/Intelbras é **mudo para intrusão**. O agente já assina o stream
de eventos do aparelho com `codes=[All]`, mas joga fora tudo que não é rosto reconhecido:

- `agent/src/drivers/dahua-facial.js:645` — `path = '/cgi-bin/eventManager.cgi?action=attach&codes=[All]'`;
- `agent/src/drivers/dahua-facial.js:711-741` — `consumeDahuaEvents` só procura `Code=_DoorFace_` e, sem
  acesso à vista, descarta o buffer até o último `--myboundary` (linhas 736-739: "o resto é
  heartbeat/evento de outro tipo");
- `agent/src/index.js:1006-1018` — `forwardAccessEvent` ainda descarta qualquer evento sem `UserID`.

Ou seja: porta arrombada, porta esquecida aberta, aparelho arrancado da parede e credencial de coação
**acontecem no aparelho e morrem no agente**. Com a portaria autônoma (sem porteiro físico), ninguém fica
sabendo. O Módulo Guarita já resolve isso para o receptor Linear (pânico, porta violada/aberta →
`Guarita_Alertas` + `AlertaPlantaoService`); este desenho leva o mesmo caminho para o facial.

## 2. Objetivos e não-objetivos

**Objetivos**

1. Os alarmes do facial chegam a gente em segundos: **porta forçada** (`BreakIn`), **porta aberta além do
   tempo** (`DoorNotClosed`), **violação do aparelho** (`ChassisIntruded`), **coação** (`Duress`) e
   **entrada de alarme** (`AlarmLocal`, ex.: botão de pânico ligado no ALM_IN).
2. Cada alarme vira linha em `Guarita_Alertas` (`id_device` = o facial), aparece no console do prédio e na
   central (`alerta:novo`) e, nos tipos que pedem gente, vai aos responsáveis de plantão por
   `AlertaPlantaoService.avisar` (push + e-mail, dedup de 10 min já embutido).
3. **Coação silenciosa:** a credencial de coação abre a porta normalmente, nada muda na tela nem no som do
   aparelho, o morador não recebe nada, e os responsáveis recebem "Coação no portão" na hora.
4. Rota nova no agente→API, **separada da `/event`** (que exige identificador de pessoa e leva ao
   `runWebhook`), com autenticação por token do agente igual às rotas do Guarita.
5. Proteção contra enxurrada: dedup e cota no agente **e** na API (sensor de porta com mau contato não pode
   acordar o síndico 200 vezes).
6. Aprender os códigos reais em campo sem vazar dados: o agente conta os códigos vistos por aparelho na
   telemetria (só o nome do código, nunca o payload).

**Não-objetivos (desta entrega)**

- Toque crítico que fura o silencioso / botão "Ciente" / escalonamento (item 1 do relatório; depende de
  versão nova do app). Aqui o alarme usa o canal que já existe: push comum de alta prioridade + e-mail.
- Cadastro de cartão/tag de coação pelo console ou app (a Prestare hoje só cadastra rosto no aparelho;
  ver 6.5 e seção 10). Na v1 a tag de coação é cadastrada pelo instalador no menu do próprio facial.
- Recuperar alarmes perdidos durante queda do agente (`recordFinder ... name=AccessControlAlarmRecord`):
  fica como v2 só para o histórico — alarme velho **nunca** avisa o plantão (mesma regra F12 do Guarita).
- Alarmes de Hikvision e Control iD (outros drivers; mesmo contrato de rota serve depois).
- Mudar o fluxo de `_DoorFace_` (o caminho de acesso continua byte a byte igual).

## 3. O que a documentação diz (com fonte)

### 3.1 Stream de eventos (Dahua HTTP API)

Fonte: *API of HTTP Protocol Specification* V3.26, 2023-02-28 (Dahua), seção 4.9.17 "Subscribe to Event
Message", p. 171-172 — cópia pública em <https://cdn.shopify.com/s/files/1/0747/5383/5293/files/HTTP_API_3.26.pdf>.

- `GET /cgi-bin/eventManager.cgi?action=attach&codes=[...]` (ou `All`); parâmetro opcional
  `heartbeat=<1..60>` faz o aparelho mandar `Heartbeat` a cada N s.
- Resposta `multipart/x-mixed-replace; boundary=myboundary`; cada parte é
  `Code=<código>;action=<Start|Stop|Pulse>;index=<n>[;data=<json>]`. `data` é **opcional**.
- Atenção: o exemplo oficial traz `Content-Length: 38` numa parte com JSON de várias linhas — **não confiar
  em `Content-Length`** para delimitar a parte.

### 3.2 Códigos de alarme de controle de acesso

Mesma fonte, seção 12.1.8 "Query Access Control Alarm Record", p. 510-511: `EventCode : alarm event code,
the range is { "DoorNotClosed", "BreakIn", "RepeatEnter", "Duress", "AlarmLocal", "ChassisIntruded" }`.
São esses os nomes que o aparelho usa para os alarmes; o stream de eventos usa os mesmos códigos.

| Código | Significado (Dahua) | Pré-requisito no aparelho |
|---|---|---|
| `BreakIn` | porta aberta sem liberação (arrombamento/forçada) | sensor de porta ligado (SEN) + `BreakInAlarmEnable` |
| `DoorNotClosed` | porta ficou aberta além do tempo limite | sensor de porta + `DoorNotClosedAlarmEnable` + "Tempo limite do sensor" |
| `ChassisIntruded` | tamper: aparelho aberto/arrancado da parede | botão tamper traseiro (já existe no SS 3530) |
| `Duress` | acesso com credencial de coação | credencial marcada como coação + `DuressAlarmEnable` |
| `AlarmLocal` | entrada de alarme ALM_IN acionada | algo ligado no ALM_IN (NA/NF) |
| `RepeatEnter` | anti-passback violado | leitor auxiliar (não usamos) |
| `DoorStatus` | mudança de estado da porta, `Status` ∈ {Open, Close, CloseAlways, OpenAlways, Normal}, `action=Pulse` | sensor de porta (12.1.11, p. 517) |
| `AccessControl` | tentativa de abertura; `Method` 13 = "by duress password", 1 = cartão, 15 = face | (12.1.9, p. 512-513) |

Configuração que liga esses alarmes: `configManager.cgi?action=getConfig&name=AccessControl` →
`BreakInAlarmEnable`, `DoorNotClosedAlarmEnable`, `DuressAlarmEnable`, `RepeatEnterAlarm`,
`MaliciousAccessControlEnable` (p. 520-521, exemplo `table.AccessControl[0].DuressAlarmEnable=true`).
Senha de coação global: `AccessControlGeneral.DuressPassword`/`DuressEnable` ("supported by video talk
device", p. 518). Cartão de coação: `AccessCard.cgi?action=insertMulti`, `CardType` 5 = "Duress card"
(12.4.9, p. 560-561). Digital de coação: `DuressIndex` (12.4.17; só modelos com biometria).

Nota de nomenclatura: firmwares de controle de acesso prefixam/sufixam alguns códigos com `_` — o próprio
SS 3530 manda `_DoorFace_` para rosto, e a integração do Home Assistant documenta `_AlarmLocal_` como "an
access controller's alarm input" que só chega com `All` (README de <https://github.com/rroller/dahua>).
**O parser precisa aceitar os dois formatos** (`Duress` e `_Duress_`), e a bancada decide quais chegam.

### 3.3 Intelbras SS 3530 MF FACE (OEM Dahua)

Fonte oficial: Manual do usuário SS 3530 MF FACE W / SS 3530 MF FACE, rev. 02/25,
<https://backend.intelbras.com/sites/default/files/2025-09/Manual_SS3530MF_FACE_bilingue_02-25_site.pdf>
(7.6 "Gerenciamento de acesso" → Alarme, 7.10 "Utilidades → Sensor de porta", 8.3 "Link de alarme"):

- "**Coação:** cartões e tag RFID podem ser cadastrados como credencial de coação. Caso esta opção esteja
  ativa, além de um evento de coação, **também será acionada a saída de alarme** se houver um acesso
  utilizando uma credencial de coação." → no SS 3530 a coação é por **cartão/tag MF**, não por rosto nem
  digital (o modelo não tem leitor biométrico). A saída de alarme tem de ficar **sem sirene** (seção 6.5).
- "Cartão: permite o cadastro de até 5 cartões ou tags RFID por usuário. Nessa opção é permitido habilitar
  um desses cadastros como coação (emite um alerta para o software de monitoramento...)".
- "**Intrusão:** abertura indevida da porta (requer uso do sensor de porta)." "Sensor de porta: necessário
  estar ativado para que o dispositivo detecte abertura indevida da porta ou que a mesma permaneceu
  aberta." → `BreakIn` e `DoorNotClosed` **só existem com sensor magnético ligado no SEN**.
- Tamper físico na traseira (figura "Tamper"); entrada ALM_IN (NA/NF) com "link de incêndio".
- "Suporta chamada por botão físico via ALM-IN. Nesse caso a função inicial de entrada de alarme é
  perdida." → onde o ALM_IN virou botão de interfone, não haverá `AlarmLocal`.
- Perfil "Lista negra: o usuário ... gera um evento de alarme ao efetuar o acesso" (código desconhecido;
  bancada).

A documentação da API Intelbras para controladores (CACO), página "Parâmetros Retornados",
<https://intelbras-caco-api.intelbras.com.br/parametros_retornados>, lista os mesmos `BreakIn`,
`DoorNotClosed`, `Duress` e `ChassisIntruded` na tabela "Tipos de eventos retornados" (o site recusou
conexão daqui em 11/12; o conteúdo foi conferido pelo índice do buscador — reconferir no navegador).

## 4. Abordagens

### A. Agente filtra e normaliza; rota própria na API; a API decide o aviso — **recomendada**

O parser do agente passa a reconhecer qualquer parte `Code=...`; uma tabela fixa de códigos de alarme vira
um objeto normalizado `{ codigo, acao, indice, dados mínimos }` e sobe por
`POST .../condo/:token/facial/:deviceId/alarmes`. A API mapeia para `Guarita_Alertas.tipo`, deduplica,
aplica cota, publica `alerta:novo` e chama `AlertaPlantaoService`.

- Prós: tráfego mínimo (só alarme); `DoorStatus` (toda abertura) não sai da LAN; payload com `UserID`
  só sai quando é coação; a regra de quem avisar fica na API (muda sem atualizar agente); o caminho
  `_DoorFace_` não muda; reaproveita o padrão já revisado do Guarita.
- Contras: código novo que o firmware inventar exige versão nova do agente para virar alarme (mitigado
  pela contagem de códigos vistos na telemetria).

### B. Agente manda tudo cru para a nuvem e a API filtra

- Prós: aprende qualquer código sem atualizar agente.
- Contras: cada abertura de porta, `Heartbeat`, `_DoorFace_` duplicado e eventos de vídeo viram POST
  (dezenas por minuto por aparelho); dados pessoais (`UserID`, `CardNo`) saem sem necessidade (LGPD,
  minimização); parser frágil de multipart na API; mais carga no EB por algo que não pede gente.

### C. Ler o log de alarmes do aparelho (`recordFinder ... name=AccessControlAlarmRecord`) a cada N s

- Prós: não toca no parser do stream; pega alarme que aconteceu com o agente fora.
- Contras: latência de N s (coação precisa ser imediata); o `recordFinder` do SS 3530 já tem pegadinhas
  conhecidas (corta em 1024, ignora `offset`; `dahua-facial.js:765-786`); não se sabe se o firmware expõe
  essa tabela; uma requisição a mais a cada N s por aparelho. **Serve como v2 de recuperação do histórico**,
  não como canal principal.

Descartada também: **reusar a `/event`** com credencial fictícia. Ela exige identificador de pessoa
(`facial.service.ts:6288-6294`) e entrega ao `runWebhook` (`facial.service.ts:6295`), que trata acesso,
cooldown e histórico de passagem — alarme viraria "acesso de desconhecido" e a fila offline do agente
reenviaria para lá (`agent/src/core/fila-offline.js:133-137`).

## 5. Fluxo atual (código real)

```
aparelho --multipart--> dahuaAttachOnce (dahua-facial.js:641-708)
                        └ consumeDahuaEvents (711-741): só _DoorFace_ → JSON.parse(data) → aoEvento
SupervisorDispositivo._receberEvento (core/supervisor.js:98-101)
  → index.js:401 aoEvento → forwardAccessEvent (index.js:1006): ignora sem UserID / FFFFFF,
    debounce 8 s (993-1034), POST /api/facial/agent/condo/:token/event (1054)
API AgentController.condoEvent (agent.controller.ts:207-215) → processAgentEvent (facial.service.ts:6259)
```

Guarita (o padrão a copiar): `GuaritaAgenteController` em `facial/agent/condo/:token/guarita/:deviceId`
(`guarita/guarita-agente.controller.ts:24-71`) → `resolverGuarita` valida token + device do condomínio
(`guarita-agente.service.ts:153-170`) → `criarAlerta` grava `Guarita_Alertas`, publica e avisa o plantão
(`guarita-eventos.service.ts:296-327`), `avisarPlantao` só ao vivo e recente
(`guarita-eventos.service.ts:332-356`, `PLANTAO_EVENTO_RECENTE_MS` na linha 68).

## 6. Desenho

### 6.1 Agente — parser (lib pura e testável)

Novo `agent/src/lib/dahua-eventos.js` (puro, sem rede), usado por `dahua-facial.js`:

```js
// Devolve { eventos: [{ codigo, acao, indice, dados }], restante }
function consumirPartes(buf)
```

Regras:

1. Procura a próxima ocorrência de `Code=` (não mais só `Code=_DoorFace_`).
2. Lê o cabeçalho até `;data=` **ou** até o fim da linha (`\r\n`/`\n`). Se nem um nem outro chegou,
   para e devolve o buffer (chunk incompleto).
3. Com `;data=`: reaproveita `fimDoObjetoJson` (`dahua-facial.js:744-760`, movido para a lib) para achar
   o fim do JSON; JSON incompleto → espera. Sem `data`: o evento termina no fim da linha.
4. `codigo` normalizado: tira `_` das pontas para comparar (`_Duress_` → `Duress`), mas guarda o bruto.
5. `Heartbeat` e partes sem `Code=` são consumidas e ignoradas.
6. Trava de buffer igual à atual (1 MB → mantém 100 KB).

`consumeDahuaEvents` vira um adaptador: para cada evento, se o código normalizado é `DoorFace` chama
`aoEvento(JSON)` exatamente como hoje (mesmo objeto, mesma ordem); se é um código da tabela de alarmes,
chama o novo `opcoes.aoAlarme(normalizado)`; qualquer outro código só incrementa um contador por aparelho.
Contrato `escutar(device, aoEvento, { aoConectar, aoAlarme })` — opcional, drivers que não têm ignoram.

Amostra para os testes (formato do 4.9.17; **os payloads de alarme são ilustrativos até a bancada
substituí-los pela captura real**):

```
HTTP/1.1 200 OK
Content-Type: multipart/x-mixed-replace; boundary=myboundary

--myboundary
Content-Type: text/plain
Content-Length: 9

Heartbeat
--myboundary
Content-Type: text/plain
Content-Length: 120

Code=_DoorFace_;action=Pulse;index=0;data={"UserID":"m_42","Similarity":91,"ErrorCode":0,"Name":"a{b}c"}
--myboundary
Content-Type: text/plain
Content-Length: 41

Code=DoorStatus;action=Pulse;index=0;data={"Status":"Open","UTC":1765440000}
--myboundary
Content-Type: text/plain
Content-Length: 39

Code=BreakIn;action=Pulse;index=0
--myboundary
Content-Type: text/plain
Content-Length: 61

Code=DoorNotClosed;action=Start;index=0;data={"Name":"Door1","UTC":1765440120}
--myboundary
Content-Type: text/plain
Content-Length: 39

Code=ChassisIntruded;action=Start;index=0
--myboundary
Content-Type: text/plain
Content-Length: 88

Code=_Duress_;action=Pulse;index=0;data={"UserID":"m_42","CardNo":"0A1B2C3D","Method":1}
--myboundary
```

### 6.2 Agente — normalização, dedup, cota e envio

Tabela fixa (`agent/src/lib/dahua-eventos.js`), única fonte do que sobe:

| Código (normalizado) | Ações que sobem | Campos que sobem de `data` |
|---|---|---|
| `BreakIn` | Start, Pulse | `UTC` |
| `DoorNotClosed` | Start, **Stop** | `UTC` |
| `ChassisIntruded` | Start, Pulse, Stop | `UTC` |
| `Duress` | Start, Pulse | `UserID`, `CardNo` (só os 4 últimos), `Method`, `UTC` |
| `AlarmLocal` | Start, Stop | `UTC`, índice da entrada |
| `DoorStatus` | **nunca sobe** — fica só no agente (ver abaixo) | — |

- **`DoorStatus` como plano B:** se a bancada mostrar que o firmware não manda `DoorNotClosed`, o agente
  sintetiza um `DoorNotClosed` com `origem:'agente'` quando vê `Open` sem `Close` por
  `PORTA_ABERTA_LIMITE_S` (padrão 120 s, vindo da config do device na nuvem). Sem `DoorStatus` algum →
  nada a fazer (não há sensor).
- **Dedup no agente:** mesma `(device, código, ação)` dentro de 30 s é descartada (rajadas de `Pulse`).
  `Duress` sem dedup de agente além de 5 s (o mesmo cartão lido duas vezes).
- **Cota no agente:** no máximo 20 alarmes por aparelho a cada 10 min; o excedente não sobe e é contado
  em `suprimidos`, enviado junto do próximo alarme que passar e na telemetria. Coação **fura a cota**.
- **Envio:** `cloudRequest('POST', '/api/facial/agent/condo/${token}/facial/${device.id}/alarmes', corpo)`
  (mesmo helper de `core/nuvem.js:54`). Falha transitória (`respostaTransitoria`, `fila-offline.js:56-58`)
  → até 3 novas tentativas em memória (5 s, 30 s, 120 s). **Nunca vai para a fila offline em disco**: ela
  reenvia para a `/event` (`fila-offline.js:133-137`). Esgotou → log local
  `[agente] <device>: alarme <tipo> não chegou à nuvem`.
- **Log:** só código, ação e aparelho. Coação loga `alarme coacao` sem `UserID`/`CardNo` (o log local
  `agent-service.log` é lido por técnico de campo).
- **Telemetria:** `saude()` do Supervisor ganha `alarmes: { codigos_vistos: {Codigo: n}, suprimidos: n,
  porta: 'aberta'|'fechada'|null }`. O `sanitizarTelemetria` da API (`agent-bridge.service.ts`) precisa
  aceitar esse bloco (lista de códigos limitada a 30 chaves de até 40 caracteres).
- Ligação: `index.js` passa `aoAlarme: (device, alarme) => enviarAlarmeFacial(token, device, alarme)` ao
  `Supervisor` (junto do `aoEvento` da linha 401); o Supervisor repassa a `escutar` na linha 85.

Corpo:

```json
{
  "alarmes": [
    { "codigo": "Duress", "codigo_bruto": "_Duress_", "acao": "Pulse", "indice": 0,
      "recebido_em": "2026-12-11T03:12:09.120Z", "ocorrido_em": "2026-12-11T03:12:08.000Z",
      "origem": "aparelho", "user_id": "m_42", "cartao_final": "2C3D", "metodo": 1 }
  ],
  "suprimidos": 0
}
```

`recebido_em` usa `agoraDaNuvem()` (relógio da máquina pode estar errado; `index.js` já faz isso).

### 6.3 API — rota e serviço

**Rota** (novo `apps/api/src/app/facial/facial-alarmes.controller.ts`, mesmo molde de
`guarita-agente.controller.ts:24-71`):

```
@SkipThrottle({ short: true, medium: true })
@Controller('facial/agent/condo/:token/facial/:deviceId')
  @Public() @SkipAudit() @Post('alarmes')  → FacialAlarmesService.registrar(device, body)
```

**Resolução do aparelho** (`resolverFacial`, cópia de `resolverGuarita`, `guarita-agente.service.ts:153-170`):
`FacialService.resolveAgente(token)` (`facial.service.ts:1415`); token de dispositivo só fala pelo próprio
`deviceId`; device `ativo=1`, do condomínio do token, `tipo` `'facial'` (ou nulo). Qualquer outro → 404.
Token inválido → 401 (o mesmo do resto). Sem `api_password` no `select`.

**Validação:** `alarmes` array de 1..20; `codigo` na lista branca; `acao` ∈ {Start, Stop, Pulse};
`user_id` ≤ 64, `cartao_final` 4 caracteres hex; tudo o mais ignorado. Código fora da lista → contado em
`ignorados`, sem linha. Resposta `{ aceitos, novos, ignorados }`.

**Mapeamento** (`TIPOS_ALERTA` ganha os novos; `Guarita_Alertas.tipo` é `varchar(30)`, schema
`prisma/generated/schema.prisma:2349-2364`):

| Código | `tipo` | Título | Plantão | Console |
|---|---|---|---|---|
| `BreakIn` | `porta_forcada` | Porta forçada | sim (alarmes) | alerta (rótulo já existe em `central-alertas.component.ts:13-15`) |
| `DoorNotClosed` Start | `porta_aberta` | Porta aberta | sim (alarmes) | alerta (rótulo existe, linha 11-12) |
| `DoorNotClosed` Stop | — | — | não | encerra o alerta aberto (abaixo) |
| `ChassisIntruded` Start/Pulse | `facial_violado` | Facial violado ou arrancado | sim (alarmes) | alerta |
| `AlarmLocal` Start | `entrada_alarme` | Alarme acionado no facial | sim (alarmes) | alerta |
| `Duress` | `coacao` | Coação no portão | sim (**alarmes + emergência**) | alerta, sem som no console do prédio |

**Gravação** — `Guarita_Alertas.create` com `id_condominio`, `id_device` = o facial, `descricao`
`"<Título> no <nome do device>"` (coação: `"Coação no <device> — <nome>, <bloco/apto>"`, resolvendo o
`user_id` pelo mesmo mapeamento `face_id → pessoa` do `runWebhook`, `facial.service.ts:6601` em diante;
o construtor extrai um helper), `dados` JSON
`{ codigo, codigo_bruto, acao, origem, ocorrido_em, recebido_em, cartao_final?, metodo? }` — **sem
`CardNo` completo**.

**Fim do alarme (Stop):** `DoorNotClosed`/`ChassisIntruded`/`AlarmLocal` com `Stop` faz
`updateMany` no alerta mais novo do mesmo device e tipo com `visto_em` nulo, gravando
`encerrado_em` dentro de `dados` (não mexe em `visto_em`, que é "uma pessoa viu"). Sem aviso.

**Publicação:** `alerta:novo` para o prédio e, com `central_contratada=1`, para a central. Hoje isso é
`GuaritaEventosService.avisarAlerta` privado (`guarita-eventos.service.ts:362-386`): extrair para um
`AlertasPortariaService.publicar(alerta)` usado pelos dois (sem mudar o comportamento do Guarita).

**Plantão:** em segundo plano (padrão F13 do Guarita, `pendentes`), só se `acao` ∈ {Start, Pulse} **e**
`agora - recebido_em < 10 min` **e** `agora - ocorrido_em < 10 min` quando houver (F12):

```ts
this.plantao.avisar({
  idCondominio, chave: `alarme:${tipo}:device:${device.id}`, titulo, corpo: descricao,
  quando: ocorrido ?? recebido, motivos: tipo === 'coacao' ? ['alarmes', 'emergencia'] : ['alarmes'],
});
```

Mudança mínima no `AlertaPlantaoService` (`plantao/alerta-plantao.service.ts:9-18, 57`): campo opcional
`motivos?: MotivoResponsavel[]` (padrão `['alarmes']`, comportamento atual idêntico); com mais de um,
`daHora` para cada e une por `idUser`. O dedup (janela 10 min, `adquirirJanela`, linha 74) continua o mesmo.

### 6.4 Dedup e cota na API

| Camada | Regra | Como |
|---|---|---|
| Linha em `Guarita_Alertas` | mesmo `device + tipo` com Start/Pulse dentro de 2 min = mesma ocorrência (não cria linha; soma `repeticoes` em `dados`) | `EstadoCompartilhado.criarSeAusente('facial-alarme:<dev>:<tipo>', …, 2 min)` — mesmo mecanismo do Guarita (`guarita-eventos.service.ts:192`) |
| Cota diária | no máximo 30 linhas por `device + tipo` por dia (America/Sao_Paulo); acima disso grava **uma** linha `alarmes_em_excesso` por dia e para de gravar o tipo | contador em `EstadoCompartilhado` com TTL até a meia-noite |
| Plantão | 1 aviso por `device + tipo` a cada 10 min | já existe em `AlertaPlantaoService` |
| Coação | não entra na cota diária; janela de linha 30 s (um cartão lido 2×) | regra específica |

Sensor com mau contato fica assim: 1 push a cada 10 min no pior caso, no máximo 30 linhas/dia, e um
alerta "alarmes em excesso" que diz ao síndico para chamar o técnico.

### 6.5 Coação (o caso especial)

Fluxo desejado: morador rendido na porta encosta a **tag de coação** → o facial **abre normalmente**,
mostra a mesma mensagem de sucesso e não toca nada diferente → o agente sobe `Duress` na hora → os
responsáveis de alarme **e** de emergência recebem push + e-mail "Coação no portão — Fulano, Bloco A
apto 12, 03:12, Portão social. Ligue 190. Não ligue nem mande mensagem para o morador." → console da
central mostra em vermelho.

Regras:

1. **Silêncio no aparelho.** O manual diz que a coação "também aciona a saída de alarme". Na implantação,
   a saída de alarme do facial **não** pode estar ligada a sirene/buzzer; "Link de alarme" sem ação local.
   A bancada confere (`configManager.cgi?action=getConfig&name=AccessControl` e `name=Alarm`) e o checklist
   de implantação registra.
2. **Nada para o morador:** nenhum push, nenhum item no histórico do app dele, nenhum card ao vivo.
   (O acesso por cartão nem é registrado hoje: o `forwardAccessEvent` só trata rosto.)
3. **Nada no aparelho nem na voz:** a IA/interfone não recebem esse alerta (o agressor pode estar ouvindo).
4. **Console do prédio sem som** para `coacao` (o console pode estar visível na guarita); a central
   remota mostra com destaque (hoje só `panico` toca a sirene, `central.store.ts:191` — decisão do dono se
   `coacao` também toca lá).
5. **Fura cota e dedup do agente** (só o anti-duplicado de 5 s).
6. **Base legal:** identificar o morador a terceiros nesse alerta se apoia em "proteção da vida ou da
   incolumidade física do titular ou de terceiro" (LGPD, art. 7º, VII e art. 11, II, "e" —
   <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm>). O termo de adesão do
   morador à tag de coação deve dizer quem recebe o alerta.
7. **Cadastro da tag (v1):** o instalador, no menu do facial, edita o usuário que a Prestare já gravou
   (mesmo `UserID`, ex.: `m_42`), adiciona a tag MF e marca "coação". Risco: se a sincronização da
   Prestare apagar e recriar o usuário no aparelho, a tag some — **a bancada testa isso** (8.1, passo 9).
   **v2:** cadastro pelo console com `AccessCard.cgi?action=insertMulti`, `CardType: 5` (Dahua 12.4.9),
   ressincronizado como o rosto.
8. **Senha de coação:** o manual do SS 3530 só fala em cartão/tag. A API Dahua tem `DuressPassword`
   em `AccessControlGeneral` e `Method 13` ("by duress password"); a bancada verifica se o firmware
   aceita. Se aceitar, é opção mais barata (sem tag), mas é **uma senha por aparelho** — todos os
   moradores sabem a mesma, e o alerta não diz quem é.

### 6.6 Console (pequeno)

- `tipoDoAlerta` (`portaria-web/.../central/central-alertas.component.ts:7-19`): rótulos `facial_violado`
  "Facial violado", `entrada_alarme` "Alarme do facial", `coacao` "Coação", `alarmes_em_excesso` "Alarmes
  em excesso".
- O console do prédio que lista `GET condominios/:id/guarita/alertas` (`guarita-eventos.service.ts:391`)
  passa a receber alertas de facial; a tela usa `descricao` (texto pronto) — confirmar que o nome da aba
  "Guarita" não confunde (sugestão: "Alertas da portaria").

### 6.7 Falhas e o que acontece

| Falha | Efeito | Mitigação |
|---|---|---|
| Agente fora do ar / sem internet | alarme não chega | v2 lê `AccessControlAlarmRecord` na volta só para histórico; aviso de agente offline já existe |
| Nuvem devolve 5xx | 3 tentativas em memória | log local; coação também tenta 3× |
| Firmware não manda o código esperado | nada sobe | contagem `codigos_vistos` na telemetria mostra o nome real; ajuste na tabela + versão do agente |
| Sensor de porta ausente | sem `BreakIn`/`DoorNotClosed` | checklist de implantação; tela do device mostra "sem sensor" quando nunca houve `DoorStatus` |
| Sensor com mau contato | enxurrada | dedup/cota (6.4) + `alarmes_em_excesso` |
| ALM_IN usado como botão de interfone | sem `AlarmLocal` | esperado (manual); nada a fazer |
| Dois streams no aparelho (agente + diagnóstico) recusados | bancada falha | parar o serviço do agente durante a captura (8.1) |
| Parser novo quebra o `_DoorFace_` | acesso para de chegar | teste de regressão byte a byte + rollout no Boa Vista primeiro |
| Responsável sem app e sem e-mail | `sem_responsavel` (warn) | o console mostra; já é o comportamento do Guarita |

## 7. Custos

- **Nuvem:** sem recurso novo. Uma requisição + 1-2 linhas no RDS por alarme; FCM é gratuito
  (<https://firebase.google.com/pricing>, Cloud Messaging "no-cost"); e-mail sai pelo SMTP já contratado.
  Estimativa: **R$ 0/mês** a mais; por alarme, custo marginal desprezível (< R$ 0,01).
- **Agente:** nenhum (mesmo stream que já está aberto).
- **Hardware por portão (estimativa de varejo, conferir com o instalador):** sensor magnético de porta
  com fio R$ 20–60 (sem ele não existe "porta forçada" nem "porta aberta"); tag MIFARE 13,56 MHz para
  coação R$ 3–10 por morador que quiser. Mão de obra de passar o fio do sensor até o SEN: visita técnica.
- **Desenvolvimento:** M — agente (parser + envio + testes) ~1,5 dia; API (rota, serviço, dedup, testes)
  ~1,5 dia; console ~0,5 dia; bancada 2 sessões de ~2 h.

## 8. Testes

### 8.1 Bancada de captura — **antes de implementar**

Objetivo: substituir as amostras ilustrativas pelos bytes reais do SS 3530 do Boa Vista (ou de um SS 3530
de bancada com o mesmo firmware) e decidir 3 dúvidas: nomes com ou sem `_`, se há `data`, e se coação e
porta aberta chegam.

Material: notebook na LAN do facial com Node 18+, a pasta `agent/` do repo, IP/porta/usuário/senha do
facial (portal → dispositivo), um sensor magnético ligado no SEN/GND, uma tag MF, chave para abrir a
tampa traseira.

Passos (anotar hora de cada ação):

1. **Parar o agente** do condomínio (tarefa SYSTEM; ver memória "Agente local: instalação e replay") para
   não disputar conexões; avisar que o facial fica sem histórico ao vivo durante a sessão.
2. Ler a configuração (Digest; o `curl` do Windows aceita):
   ```
   curl --digest -u admin:SENHA "http://IP/cgi-bin/magicBox.cgi?action=getSoftwareVersion"
   curl --digest -u admin:SENHA "http://IP/cgi-bin/eventManager.cgi?action=getCaps"
   curl --digest -u admin:SENHA "http://IP/cgi-bin/configManager.cgi?action=getConfig&name=AccessControl"
   curl --digest -u admin:SENHA "http://IP/cgi-bin/configManager.cgi?action=getConfig&name=AccessControlGeneral"
   curl --digest -u admin:SENHA "http://IP/cgi-bin/configManager.cgi?action=getConfig&name=Alarm"
   ```
   Guardar: versão do firmware, `BreakInAlarmEnable`, `DoorNotClosedAlarmEnable`, `DuressAlarmEnable`,
   `CloseTimeout`/tempo do sensor, existência de `DuressPassword`.
3. Capturar o stream cru em arquivo (o script já imprime toda parte com `Code=`,
   `agent/diagnostico-dahua.js:122-185`):
   ```
   cd agent
   node diagnostico-dahua.js IP 80 admin SENHA eventos | tee bancada-alarmes-AAAAMMDD.log
   ```
4. Com a captura rodando, nesta ordem, 3 vezes cada:
   a. passar um rosto cadastrado (controle: deve aparecer `_DoorFace_`);
   b. abrir a porta pelo app (abertura remota) e fechar;
   c. **abrir a porta com a mão sem liberar** (ímã afastado do sensor) → espera-se `BreakIn`;
   d. liberar e **deixar aberta** além do "Tempo limite do sensor" (ajustar para 30 s na bancada) →
      espera-se `DoorNotClosed` Start e, ao fechar, Stop;
   e. **abrir a tampa traseira / soltar o tamper** → espera-se `ChassisIntruded`;
   f. fechar o contato do ALM_IN com GND → espera-se `AlarmLocal` Start/Stop;
   g. cadastrar no menu do aparelho uma tag MF como **coação** num usuário de teste já sincronizado pela
      Prestare, ligar "Coação" em Acesso → Alarme, e encostar a tag → espera-se `Duress` e acesso liberado;
      **observar se o aparelho apita/mostra algo diferente e se a saída de alarme fecha**;
   h. se o passo 2 mostrou `DuressPassword`, testar a senha de coação no teclado;
   i. usuário em "Lista negra" → anotar o código que sair.
5. Ler o log de alarmes do aparelho para comparar nomes:
   `curl --digest -u admin:SENHA "http://IP/cgi-bin/recordFinder.cgi?action=find&name=AccessControlAlarmRecord&count=20"`
6. Copiar o `.log` para `docs/operacao/bancada/` **mascarando** `UserID`, `CardNo` e nomes antes de commitar.
7. Religar o agente e confirmar `_DoorFace_` chegando no console.
8. Registrar a tabela "código esperado × código recebido × tem `data`? × campos" num anexo deste desenho.
9. **Persistência da tag de coação:** no console, editar o morador de teste (troca de foto) e forçar a
   sincronização; repetir 4g. Se a tag sumiu, a v1 de coação (tag pelo menu do aparelho) não serve e a
   coação passa a depender da v2 (`AccessCard insertMulti`).

Critério para começar a implementar: pelo menos `BreakIn` ou `DoorNotClosed`, e `ChassisIntruded`,
capturados com o nome exato; coação capturada **ou** decisão do dono de entregar sem coação.

### 8.2 Unitários — agente (`node --test`)

- `lib/dahua-eventos`: o buffer da amostra 6.1 cortado em **cada posição de byte** dá os mesmos eventos;
  parte sem `data` termina no fim da linha; JSON com `{`/`}` dentro de string; `Heartbeat` ignorado;
  `_Duress_` e `Duress` normalizam igual; código desconhecido só conta; buffer de 1 MB é aparado.
- Regressão `_DoorFace_`: a mesma sequência de chamadas de `aoEvento` que o parser atual produz para os
  fixtures de `test/drivers-dahua-facial.test.js` (exportar o adaptador para teste).
- Normalização/tabela: só os campos da 6.2 sobem; `CardNo` vira 4 últimos; `DoorStatus` nunca sobe.
- Dedup 30 s, cota 20/10 min com relógio falso; coação fura a cota; `suprimidos` vai no próximo.
- Plano B `DoorStatus`: Open sem Close por 120 s → `DoorNotClosed` sintético; Close antes → nada.
- Envio: 503 → 3 tentativas; 400 → desiste; nunca escreve na fila offline.

### 8.3 Unitários — API (jest, banco falso)

- Controller: token inválido 401; device de outro condomínio, inativo ou `tipo` ≠ facial → 404; token de
  dispositivo só no próprio device; corpo inválido/21 alarmes → 400.
- Mapeamento de cada código → `tipo`, título e descrição; código fora da lista → `ignorados`.
- Dedup de linha 2 min (inclusive entre duas instâncias via `EstadoCompartilhado`); cota diária 30 →
  `alarmes_em_excesso` uma vez; coação fora da cota.
- `Stop` grava `encerrado_em` no alerta aberto e não avisa.
- Plantão: ao vivo e recente avisa com a chave `alarme:<tipo>:device:<id>`; `recebido_em` > 10 min não
  avisa mas grava; coação chama com `motivos ['alarmes','emergencia']`.
- `AlertaPlantaoService` com `motivos`: une e deduplica por usuário; sem `motivos` = comportamento atual
  (os testes existentes de `alerta-plantao.service.spec.ts` passam sem mudança).
- Coação: nenhum push ao morador do `user_id`; `dados` sem `CardNo` completo.
- `alerta:novo` emitido (prédio; central quando contratada) — e o Guarita continua igual após a extração.

### 8.4 Console

`tipoDoAlerta` com os rótulos novos; `coacao` sem som no console do prédio.

### 8.5 Bancada de aceite (depois de implementar, Boa Vista)

1. Configurar você como responsável de Alarmes e outra pessoa só de Emergência.
2. Porta forçada → push + e-mail em < 10 s, linha no console "Porta forçada no Portão social".
3. Repetir 5× em 1 min → 1 push só; linhas: 1 (com `repeticoes`).
4. Porta aberta 2 min → "Porta aberta"; fechar → alerta mostra encerrado.
5. Tamper → "Facial violado".
6. Tag de coação → porta abre normal, aparelho sem diferença, **os dois** responsáveis recebem, o morador
   de teste não recebe nada.
7. Desligar a internet do agente, forçar a porta, religar após 15 min → linha aparece (se v2) mas **nenhum
   push**.
8. Rosto cadastrado continua abrindo e aparecendo no histórico (regressão).

## 9. Riscos

- **Firmware Intelbras diferente da doc Dahua** (nomes com `_`, sem `data`, sem `DoorNotClosed`): é o
  motivo da bancada antes do código e da contagem de códigos na telemetria.
- **Parser novo quebrar o acesso por rosto** — o item mais grave. Regressão byte a byte + publicar o
  agente primeiro só no Boa Vista (a auto-atualização do agente depende do repo público; conferir a
  memória "Vistoria faciais e antenas") e observar 48 h antes de liberar para todos.
- **Falso alarme acordando o síndico** (sensor mal instalado): dedup/cota + `alarmes_em_excesso`;
  checklist de instalação do sensor.
- **Coação mal usada** (morador encosta a tag errada): treinamento na entrega da tag; texto do push manda
  "confirme discretamente" antes de acionar polícia? — decisão do dono (seção 10).
- **Tag de coação apagada pela sincronização** (6.5 item 7): bancada passo 9.
- **Saída de alarme do facial ligada a sirene** denunciando a coação: checklist + leitura da config.
- **Push comum não acorda às 3h**: limitação conhecida (item 1 do relatório); coação é o caso que mais
  pede o toque crítico.
- **Regulação:** alerta de coação a vizinho/síndico não é serviço de segurança privada (a Prestare só
  transmite); mas prometer "resposta à coação" em material comercial seria. Texto comercial: "avisa os
  responsáveis do condomínio".

## 10. O que depende do dono

1. **Aprovar a bancada de captura** (8.1) no facial do Boa Vista: janela de ~2 h com o agente parado,
   instalar sensor magnético se a porta não tiver, abrir a tampa traseira (tamper).
2. **Coação entra nesta entrega?** Se sim: comprar tags MF, aceitar a v1 (tag cadastrada no menu do
   aparelho pelo instalador) e o texto de adesão do morador (LGPD, quem recebe). Se a bancada mostrar que
   a sincronização apaga a tag, coação só na v2 (cadastro pelo console).
3. **Quem recebe a coação:** proposta = responsáveis de Alarmes + de Emergência. Alternativa: só
   Emergência.
4. **Texto do push de coação:** "Ligue 190" direto, ou "confirme discretamente antes"? (recomendo "Ligue
   190" + "não contate o morador").
5. **Central toca sirene para coação** como faz para pânico? (recomendo sim na central remota; não no
   console do prédio).
6. **Tempo de "porta aberta"** padrão (proposta 120 s) e se vira campo editável do síndico no console.
7. **Sensor de porta passa a ser item obrigatório** do checklist de implantação (custo baixo, sem ele não
   há porta forçada/aberta)?
8. **Publicação:** versão nova do agente (tag `agent-v...`) + API; não há SQL (usa `Guarita_Alertas`
   existente). Ordem: API primeiro (rota nova não quebra nada), depois agente só no Boa Vista.

## 11. Arquivos que o construtor toca

- Agente: `agent/src/lib/dahua-eventos.js` (novo), `agent/src/drivers/dahua-facial.js` (adaptador do
  parser, `aoAlarme`), `agent/src/core/supervisor.js` (repasse de `aoAlarme`, saúde),
  `agent/src/index.js` (envio), testes em `agent/test/`. Opcional: `diagnostico-dahua.js` ganhar
  `config` (os GETs do passo 2) para não depender do `curl`.
- API: `apps/api/src/app/facial/facial-alarmes.controller.ts` + `facial-alarmes.service.ts` (novos),
  `guarita/guarita-eventos.service.ts` (extrair publicação), `guarita/guarita-eventos.service.ts`
  `TIPOS_ALERTA`, `plantao/alerta-plantao.service.ts` (`motivos`), `facial/agent-bridge.service.ts`
  (telemetria), módulos.
- Console: `apps/portaria-web/src/app/central/central-alertas.component.ts` (rótulos) e a tela de alertas
  do prédio.

## Fontes

- Dahua, *API of HTTP Protocol Specification* V3.26 (2023-02-28): 4.9.17 (attach/multipart), 12.1.8
  (EventCode dos alarmes), 12.1.9 (AccessControl/Method), 12.1.11 (DoorStatus), 12.1.12-13
  (AccessControlGeneral/AccessControl: DuressPassword, BreakInAlarmEnable, DuressAlarmEnable), 12.4.9
  (AccessCard CardType 5) — <https://cdn.shopify.com/s/files/1/0747/5383/5293/files/HTTP_API_3.26.pdf>
- Intelbras, Manual SS 3530 MF FACE W / SS 3530 MF FACE rev. 02/25 —
  <https://backend.intelbras.com/sites/default/files/2025-09/Manual_SS3530MF_FACE_bilingue_02-25_site.pdf>
- Intelbras, API de controladores de acesso, "Parâmetros Retornados" —
  <https://intelbras-caco-api.intelbras.com.br/parametros_retornados>
- rroller/dahua (Home Assistant), README, códigos `_AlarmLocal_` em controladores —
  <https://github.com/rroller/dahua>
- Firebase pricing — <https://firebase.google.com/pricing>
- LGPD, Lei 13.709/2018 — <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm>
