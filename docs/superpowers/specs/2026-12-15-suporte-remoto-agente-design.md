# Suporte remoto — Projeto 1: painel de suporte do agente e dos aparelhos

- **Data:** 15/12/2026
- **Status:** aprovado pelo dono em 15/12/2026 (chat "Pedir ajuda" incluído na Fase 1)
- **Série:** este é o 1º de 4 projetos de suporte remoto próprio (ver "Contexto da série")

## Intenção e porquê

A Prestare vai atender muitos condomínios. Quando o suporte de primeiro nível não resolve um problema da
portaria, hoje a única saída é ir ao local. O dono quer resolver **daqui**, com uma ferramenta **própria**
(recusou RustDesk, AnyDesk, TeamViewer, Chrome Remote Desktop e TailRemote: "algo meu", sem depender de
terceiro).

O histórico do projeto mostra que a maior parte dos problemas de portaria está no **agente local** e nos
**aparelhos** (facial offline, senha do aparelho, relógio adiantado, rosto que não subiu, agente
desatualizado). Por isso o primeiro projeto é um painel, no CRM, que enxerga e age no agente e nos aparelhos de
cada condomínio, pelo canal que o agente já usa.

## Contexto da série (decidido com o dono em 15/12)

1. **Este projeto** — painel de suporte do agente e dos aparelhos, no CRM, pelo poll HTTP existente.
2. Controlar o console do porteiro de verdade (clicar e digitar, ações registradas no nome do suporte).
3. Abrir a página web do facial/controladora pela ponte do agente (conexão permanente agente↔nuvem).
4. IA de suporte, em **qualquer canal** (porteiro, síndico ou canal de suporte da Prestare), que usa **o mesmo
   catálogo de ações deste projeto** e age só com as permissões de quem está conversando com ela. Começa lendo
   e diagnosticando; ações com confirmação. **Com RAG** (pedido do dono, 15/12) sobre uma base de conhecimento
   de suporte **da Prestare**, separada do RAG por condomínio que já existe (`Rag_Embeddings`, atas e
   documentos): guias do porteiro e do síndico, manuais dos aparelhos, procedimentos de suporte revisados e
   chamados resolvidos que viraram artigo depois de revisão humana. Material interno de infraestrutura e
   segredos não entram na base. **Guia de navegação** (pedido do dono, 15/12): quando o porteiro tem dúvida de
   como fazer algo (ex.: cadastrar visitante), a IA o conduz passo a passo **destacando na tela** o próximo
   botão/campo e avançando quando ele faz o passo. Proposta: âncoras estáveis nos elementos do console
   (`data-guia="..."`), roteiros por processo versionados junto do código (com teste que falha se uma âncora
   sumir), a IA escolhe e adapta o roteiro e sabe em que tela o porteiro está. A IA **não clica por ele** —
   quem executa é o porteiro. **Modelo**: Amazon Bedrock, como a PRESTARE IA já faz (`IaClient` /
   `bedrock.client.ts`, `IA_PROVEDOR=bedrock`), com embeddings Titan Text Embeddings V2 já usados no RAG atual.

**Entrada pelo console (decisão do dono, 15/12: entra neste projeto, Fase 1):** botão **"Pedir ajuda"** com
chat no console da portaria, atendido pela operadora no CRM (seção 9). É nesse mesmo chat que depois entram a
IA com RAG e guia de navegação (projeto 4) e o "deixar o suporte controlar minha tela" (projeto 2).

Consequência para este projeto: as ações de suporte são um **catálogo** declarado em um lugar só, cada item
dizendo se **lê** ou **age**, quem pode pedir e se exige confirmação. Neste projeto só a operadora (CRM) usa o
catálogo, mas os campos existem desde já para o projeto 4 não precisar refazer nada.

## Objetivos

- Na ficha do condomínio no CRM, uma aba **Suporte** com: estado do agente, estado de cada aparelho, botões
  de ação, visualizador de registros do agente e histórico das ações de suporte daquele condomínio.
- Ver os **registros do agente** (o que ele escreveu nas últimas horas) sem ir ao local.
- **Reiniciar o agente**, pedir **atualização**, **ver o que trava a fila de eventos** e **procurar aparelhos na
  rede**.
- No **console da portaria**, um botão **"Pedir ajuda"** que abre um chat com o suporte da Prestare, atendido
  no CRM, já levando o contexto da tela do porteiro (seção 9).
- Nos aparelhos: **ping**, **foto**, **abrir a porta para teste**, **ver informações** (modelo, firmware, nº
  de série), **ler e acertar o relógio**, **reiniciar o aparelho**.
- **Conferir** quem está cadastrado no facial contra quem deveria estar (nuvem) e **corrigir** as diferenças
  (é a etapa 2 já especificada, ver Fase 3).
- Toda ação de suporte fica **registrada** (quem, quando, condomínio, aparelho, resultado) e aparece no log de
  auditoria do condomínio, visível ao síndico.

## Não objetivos

- Controlar a tela/console do porteiro (projeto 2).
- Proxy para a página web dos aparelhos (projeto 3).
- A IA de suporte (projeto 4) — aqui só o catálogo fica pronto para ela.
- Perfis/níveis dentro do CRM: `crm_admins` não tem papéis hoje; todo admin ativo do CRM pode tudo do catálogo.
- Tempo real (socket) no CRM: o CRM não conecta no socket hoje; o painel consulta por REST.
- Conexão permanente agente↔nuvem (fica para o projeto 3).
- Executar comando arbitrário (shell) no PC do condomínio. **Nunca**: só ações do catálogo.

## Anti-objetivos (falharia mesmo "funcionando")

- Qualquer coisa que **atrase ou trave a abertura do portão**. O laço de poll e a fila por aparelho são o
  caminho do "abrir porta"; ações de suporte do agente rodam **fora** desse caminho.
- Registros enviados à nuvem com **token do agente, senha de aparelho, foto em base64, CPF** ou outro segredo.
- Ação de suporte **silenciosa**: o condomínio precisa conseguir ver que a Prestare agiu (auditoria).
- Abrir porta "por engano" a partir do painel (precisa confirmação explícita).
- Quebrar agentes antigos: agente sem a versão nova continua funcionando igual; o painel só esconde o que ele
  não sabe fazer.

## Restrições do sistema (do código atual, origin/main ea8569ca)

- **Canal agente→nuvem**: o agente em modo condomínio faz `GET /api/facial/agent/condo/{token}/poll` a cada
  ~2 s (`agent/src/index.js:606-715`). A resposta tem `devices[{device, commands[]}]` e sinalizadores de nível
  de agente (`verificar_atualizacao`, `descobrir`, `novo_token`), lidos uma vez via `Estado_Compartilhado`
  (`consumirUmaVez`). **Não existe comando de nível de agente** hoje; todo resultado volta por
  `POST .../result` amarrado a um comando de aparelho (`Agente_Comandos.id_device` é NOT NULL).
- **Fila por aparelho** (`agent/src/core/despacho.js`): paralela entre aparelhos, em ordem dentro do aparelho;
  prazos de 10 s / 20 s no agente, 15 s / 25 s na nuvem (`FATOR_TIMEOUT_POR_TIPO`,
  `agent-bridge.service.ts:922-936`). Teto de 25 s por causa do timeout de 30 s do CloudFront. Tipo novo
  precisa entrar em `AgentCommandType` (API) **e** em `PRAZO_POR_TIPO` (agente).
- **Registros do agente** só vão para `agent-service.log` (stdout redirecionado pelo `run-agent-service.cmd`,
  gira em 5 MB para `agent-service.1.log`). Não há buffer em memória.
- **Reinício** já existe de fato: qualquer `process.exit` é religado pelo laço do `.cmd` (~5 s); o atualizador
  já tem saída "quando ocioso" (`atualizador.sairSeReinicioPendente`, `despachante.ocioso()`).
- **Relógio**: só Dahua tem ler/acertar (`dahua-facial.js:1756-1814`, automático, não é comando). Hikvision e
  Control iD não têm. **Reboot e info do aparelho não existem** em nenhum driver.
- **Marcas validadas em campo**: só Intelbras/Dahua (SS 3530). Hikvision e Control iD foram validados só
  contra documentação.
- **CRM**: app `apps/crm-web` (Angular, Vercel, `/api` reescrito para `api.prestarecondominios.com.br`). Token
  `crm_admin` não tem `id_condominio`: as rotas `/facial/*` o recusam; tudo novo vai em `/crm/...` com
  `CrmAdminGuard`. `CrmModule` já importa `FacialModule` (`AgentBridgeService`, `FacialDeviceClientService`).
  A ficha do condomínio é o drawer `src/app/crm/cliente/cliente-drawer.component.*` com `SubAba`.
- **Auditoria**: `AuditoriaService.registrar` (global). `AuditoriaAcao` é união fechada — ação nova precisa
  entrar lá. O interceptor global **não** audita rotas do CRM: registrar explicitamente.
- **Telemetria** já chega a cada 60 s em `Estado_Compartilhado` (`agente:telemetria:{cond}`, 24 h):
  versão, SO, início, eventos pendentes, por aparelho (ouvinte, último evento, último erro, desvio de
  relógio Dahua, online) e estado de atualização. O saneador da API descarta campos desconhecidos
  (`agent-bridge.service.ts:1188-1206`).
- **Condomínio inativo**: o agente só recebe remove/list/ping (`agente-condominio-inativo.util.ts`).
- **Deploy**: migração SQL aplicada à mão no RDS (CloudShell + túnel SSM) **antes** do push; push em master e
  main; agente novo = release `agent-v<versão>` no GitHub com `click-agent.exe` + `.sha256`, e os agentes se
  atualizam sozinhos (6 h ou "Atualizar agora").

## Abordagens consideradas

| | Como | Troca |
|---|---|---|
| **A. Poll existente (escolhida)** | Novos pedidos de suporte descem na resposta do poll de 2 s; resultado sobe por uma rota nova. | Usa o canal que já funciona em todos os condomínios; 2 s de atraso não importa para suporte; não toca no caminho do portão. Não serve para o projeto 3 (proxy de página web), que precisará de conexão permanente própria. |
| B. Conexão permanente (WebSocket) já agora | Agente abre WebSocket de saída; serviria também ao projeto 3. | Antecipa o projeto 3, mas traz agora riscos que este projeto não precisa (reconexão, ALB/EB, várias instâncias) e o agente teria de continuar funcionando sem ela. |
| C. Programa de terceiros (RustDesk/AnyDesk/Chrome Remote) | Acesso à tela do PC. | Recusado pelo dono (dependência de terceiro) e não vira produto nem catálogo para a IA. |

O dono escolheu **A** em 15/12.

## Desenho

### 1. Catálogo de ações de suporte (API, um arquivo só)

`apps/api/src/app/suporte/suporte-catalogo.ts` declara cada ação:

```ts
interface AcaoSuporte {
  id: string;                    // ex.: 'aparelho.reiniciar'
  titulo: string;                // 'Reiniciar aparelho'
  descricao: string;             // uma frase, serve de descrição de ferramenta para a IA no projeto 4
  alvo: 'agente' | 'aparelho' | 'condominio';
  natureza: 'le' | 'age';
  quemPode: Array<'operadora' | 'sindico' | 'porteiro'>;   // neste projeto só 'operadora' é usado
  confirmacao: 'nenhuma' | 'simples' | 'digitar_nome';     // UI; a API exige `confirmado: true` quando != 'nenhuma'
  versaoMinimaAgente?: string;   // gate por telemetria.versao
  marcas?: Array<'dahua' | 'hikvision' | 'control_id'>;    // aparelho: marcas suportadas
  args?: /* esquema simples dos argumentos aceitos */;
  executor: 'agente' | 'fila_aparelho' | 'nuvem';
}
```

Executores:
- **`nuvem`** — resolvido só na API, sem ir ao agente (ex.: estado do agente pela telemetria; conferência
  que lê a lista do aparelho pelos comandos existentes).
- **`fila_aparelho`** — vira comando de aparelho na fila existente (`AgentBridgeService.enqueue`), com tipo
  novo quando preciso. Usa os prazos e a entrega exatamente-uma-vez que já existem.
- **`agente`** — pedido de nível de agente pelo canal novo (seção 3).

Catálogo inicial:

| id | natureza | executor | confirmação | Fase |
|---|---|---|---|---|
| `agente.estado` — online, último poll, versão, SO, desde quando ligado, fila offline, estado de atualização, por aparelho (ouvinte, último evento, último erro, desvio de relógio) | le | nuvem | — | 1 |
| `agente.registros` — últimas N linhas (padrão 500, máx. 5000), filtro por texto e por nível (erro/aviso/tudo) | le | agente | — | 1 |
| `agente.reiniciar` — sai quando ocioso; o laço do serviço religa | age | agente | simples | 1 |
| `agente.atualizar` — o "Atualizar agora" existente | age | nuvem (flag atual) | simples | 1 |
| `agente.fila_ver` — eventos guardados offline: quantos, o mais antigo e o erro que está travando o primeiro da fila | le | agente | — | 1 |
| `rede.procurar` — varredura completa da rede (descoberta existente) e mostra o resultado | le | nuvem (flag `descobrir` atual) | — | 1 |
| `aparelho.ping` | le | fila_aparelho (`ping`) | — | 1 |
| `aparelho.foto` | le | fila_aparelho (`snapshot`) | — | 1 |
| `aparelho.abrir_porta_teste` | age | fila_aparelho (`open_door`) | digitar_nome | 1 |
| `aparelho.info` — modelo, firmware, nº de série, hora do aparelho | le | fila_aparelho (`info`, novo) | — | 2 |
| `aparelho.relogio_acertar` — acerta pela hora do servidor | age | fila_aparelho (`relogio_acertar`, novo) | simples | 2 |
| `aparelho.reiniciar` | age | fila_aparelho (`reiniciar`, novo) | digitar_nome | 2 |
| `conferencia.ver` — por aparelho: faltando, sobrando, em ordem | le | nuvem | — | 3 |
| `conferencia.corrigir` — regrava os que faltam e remove os que sobram | age | nuvem | simples | 3 |

`aparelho.abrir_porta_teste` e `aparelho.reiniciar` pedem que se digite o nome do aparelho: abrir a porta ou
derrubar o facial na hora errada tem efeito físico.

**Abrir porta de teste** não cria caminho novo: reusa as regras e o registro do caminho de abertura que o
console já usa (`FacialService.triggerDevice` / `abrirDispositivoInterno`, `facial.service.ts`), inclusive
quais tipos de aparelho podem ser acionados (botoeira, catraca, relé da Guarita, facial que comanda o portão —
conferir as regras atuais na implementação). A abertura **gera evento de acesso** no feed e no histórico do
console com autor "Suporte Prestare (nome do operador)", para o porteiro ver por que o portão abriu, além da
auditoria.

### 2. Registro de cada pedido: tabela `Suporte_Pedidos`

Todo pedido, de qualquer executor, vira uma linha. Serve de fila do executor `agente`, de histórico na tela,
de prova para auditoria e, no projeto 4, de memória da IA.

```
suporte_pedidos
  id              varchar(32) PK         -- hex aleatório
  id_condominio   int  (FK Condominios, ON DELETE CASCADE)
  id_device       int  NULL (FK Facial_Devices, ON DELETE SET NULL)
  acao            varchar(64)            -- id do catálogo
  args            text NULL              -- JSON
  status          varchar(16)            -- pendente | entregue | concluido | falhou | expirado
  resultado       longtext NULL          -- JSON (registros podem ser grandes; teto abaixo)
  erro            varchar(500) NULL
  solicitante_tipo varchar(16)           -- 'operadora' (futuro: sindico, porteiro, ia)
  solicitante_id  int NULL
  solicitante_nome varchar(120)
  canal           varchar(16)            -- 'crm' (futuro: 'ia_whatsapp', 'ia_console'...)
  criado_em       datetime(3)
  entregue_em     datetime(3) NULL
  concluido_em    datetime(3) NULL
  expira_em       datetime(3)
  INDEX (id_condominio, criado_em)
  INDEX (id_condominio, status)
```

Retenção: 90 dias (limpeza diária). `resultado` de `agente.registros` é apagado (vira `null` com marca
"descartado") após 7 dias — registro de agente pode conter nomes de pessoas.

SQL novo em `prisma/sql/2026-12-15-suporte-pedidos.sql` + modelo no `schema.prisma`; aplicado no RDS antes do
push.

### 3. Canal de nível de agente (executor `agente`)

**Descida.** No `condoPoll` (`agent.controller.ts`), se a versão do agente (telemetria) ≥
`VERSAO_AGENTE_COM_SUPORTE`, a API busca até 3 pedidos `pendente` daquele condomínio com executor `agente`,
marca como `entregue` com `updateMany` condicional (`pendente`→`entregue`, igual ao `Agente_Comandos`, para
entrega única com 2 instâncias) e devolve um campo novo:

```json
"suporte": [ { "id": "a1b2…", "acao": "agente.registros", "args": { "linhas": 500, "nivel": "erro" }, "ttl_ms": 55000 } ]
```

Agente antigo ignora o campo (o validador `entrada-nuvem.js` hoje ignora campos desconhecidos — **conferir**
na implementação; se não ignorar, o gate de versão já impede o envio).

**Execução.** No agente, um módulo novo `src/core/suporte.js`, **fora** do despachante de aparelhos: uma fila
própria, um pedido por vez, sem `await` no laço do poll (o poll segue a cada 2 s). Ações:

- `agente.registros`: lê o fim de `agent-service.log` (e de `agent-service.1.log` se faltar linha) na pasta do
  exe; se o arquivo não existir (rodando fora do serviço), usa um **buffer em memória** novo (últimas 5000
  linhas, preenchido envolvendo `console.log/warn/error` no início do `index.js`). Antes de enviar, passa por
  um **saneador**: remove o token do agente (e o anterior) onde aparecer, `api_password`, qualquer
  `Authorization`/`Digest`, sequências base64 longas (> 200 caracteres → `[base64 omitido]`), CPF (11 dígitos
  com ou sem máscara → `***`). Teto do resultado: 512 KB depois do saneamento (corta pelas linhas mais
  antigas e avisa "cortado").
- `agente.reiniciar`: responde `ok` primeiro e, em seguida, marca "reinício pendente" e sai com `0` quando
  `despachante.ocioso()` (mesmo mecanismo do atualizador, com o mesmo teto de 5 min). Não usa
  `atualizacao.json` (para não disparar a lógica de reversão de versão).
- `agente.fila_ver`: o agente já reenvia a fila offline depois de todo poll bem-sucedido
  (`flushOfflineEvents`, ~2 s) e para no primeiro erro (`fila-offline.js:101`); um botão "reenviar" não faria
  nada novo. Por isso a ação só **mostra**: quantos pendentes, horário do mais antigo, tipo do primeiro e o
  último erro ao tentar enviá-lo. Pular ou pôr de lado o evento travado (perde registro de acesso) fica fora
  deste projeto.

**Subida.** `POST /api/facial/agent/condo/{token}/suporte/{id}/resultado` com
`{ ok, erro?, dados? }`. A API confere que o pedido é daquele condomínio e está `entregue`, grava `resultado`,
`status` (`concluido`/`falhou`) e `concluido_em`. Limite de corpo desta rota: 1 MB (incluir em
`common/limite-corpo.ts`).

**Expiração.** Pedido `pendente` que não foi entregue em 2 min → `expirado` ("agente offline"). Pedido
`entregue` sem resultado no prazo do tipo (registros 60 s, reiniciar 6 min, reenviar 60 s) → `expirado`.

### 4. Executor `fila_aparelho` — tipos novos (Fase 2)

Tipos novos: `info`, `relogio_acertar`, `reiniciar`. Entram em `AgentCommandType` e
`FATOR_TIMEOUT_POR_TIPO` (×1, 15 s) na API e em `PRAZO_POR_TIPO` (10 s) no agente.

| Tipo | Dahua/Intelbras | Hikvision | Control iD |
|---|---|---|---|
| `info` | `magicBox.cgi?action=getDeviceType`, `getSoftwareVersion`, `getSerialNo`, `global.cgi?action=getCurrentTime` | `GET /ISAPI/System/deviceInfo`, `GET /ISAPI/System/time` | `POST /system_information.fcgi` |
| `relogio_acertar` | reaproveita `acertarRelogio` (já existe) com `forcar: true` | `PUT /ISAPI/System/time` | `POST /set_system_time.fcgi` |
| `reiniciar` | `magicBox.cgi?action=reboot` | `PUT /ISAPI/System/reboot` | `POST /reboot.fcgi` |

Só Dahua entra marcada como suportada no catálogo (`marcas`) até passar por bancada. As outras marcas ficam
implementadas e testadas contra o `harness/mock-device.js`, mas o catálogo só as libera depois de validadas em
aparelho real (escolha minha, ver "Decidido pelo builder"). O endpoint exato de cada marca deve ser conferido contra a
documentação/firmware na implementação.

`reiniciar` devolve `ok` assim que o aparelho aceita o pedido; o painel mostra "reiniciando" e acompanha pelo
status online/offline que já chega a cada 5 s.

### 5. Executor `nuvem` — conferência (Fase 3)

Implementa a extração `conferirDispositivo(device)` especificada em
`docs/superpowers/specs/2026-09-24-agente-etapa2-conferencia-facial-design.md`, mas **só sob pedido** neste
projeto: `conferencia.ver` lista faltando/sobrando sem mudar nada; `conferencia.corrigir` executa a correção
(até 100 por rodada, como no spec). Os gatilhos automáticos daquele spec (tick de hora, offline→online)
**não** entram aqui — continuam adiados.

### 6. API do CRM

Controller novo `apps/api/src/app/crm/crm-suporte.controller.ts`, `@UseGuards(CrmAdminGuard)` na classe:

- `GET  /crm/suporte/catalogo` — catálogo (sem `executor`).
- `GET  /crm/clientes/:id/suporte/estado` — `agente.estado` + lista de aparelhos (reaproveita
  `CrmService.terminaisFaciais`) + quais ações estão disponíveis para cada aparelho (versão e marca).
- `POST /crm/clientes/:id/suporte/pedidos` — `{ acao, id_device?, args?, confirmado? }` → `{ id, status }`.
  Valida: ação existe, `operadora` em `quemPode`, aparelho é do condomínio, marca e versão suportam,
  `confirmado` quando exigido, **no máximo 1 pedido não concluído por (condomínio, ação, aparelho)** (repetir
  devolve o pedido em curso). Grava `Suporte_Pedidos` e a auditoria. Executores `fila_aparelho` e `nuvem`
  rodam em segundo plano (a requisição não espera) e gravam o resultado na mesma linha.
- `GET  /crm/clientes/:id/suporte/pedidos/:pid` — status e resultado (o painel consulta a cada 2 s enquanto
  não conclui).
- `GET  /crm/clientes/:id/suporte/pedidos?limite=50` — histórico.

Condomínio inativo (decisão do dono, 15/12): **nenhuma ação desce para o condomínio**. A aba mostra só `agente.estado`, que vem da telemetria; todo `POST pedidos` é recusado com "condomínio desativado". O tratamento atual do poll de condomínio inativo (`pollCondominioInativo`) não muda e não recebe o campo `suporte`.

**Auditoria**: nova ação `SUPORTE_REMOTO` na união `AuditoriaAcao`; `modulo: 'suporte-remoto'`;
`id_condominio`; autor do token `crm_admin`; `descricao` legível ("Suporte Prestare reiniciou o aparelho
Portão Social"); `detalhes` com `{ pedido, acao, id_device, resultado_resumido }`. Registrada na criação de
ações `age` e na conclusão de todas (para leitura, só na conclusão). Aparece no log de auditoria do
condomínio que o síndico já vê.

### 7. Tela no CRM

No drawer do condomínio (`cliente-drawer.component.*`), nova `SubAba = 'suporte'`, componente próprio
`src/app/crm/cliente/suporte/suporte-aba.component.*`:

```
┌ Suporte — Residencial Boa Vista ─────────────────────────────────────┐
│ Agente ● online · v2026.12.20 · ligado há 3 d · fila offline: 0      │
│ [Ver registros] [Reiniciar agente] [Atualizar] [Reenviar fila]       │
│ [Procurar aparelhos na rede]                                         │
├──────────────────────────────────────────────────────────────────────┤
│ Aparelhos                                                            │
│ Portão Social  Intelbras SS 3530 ● online  relógio +2 s              │
│   [Ping] [Foto] [Info] [Acertar relógio] [Reiniciar] [Abrir porta]  │
│ Garagem        Intelbras SS 3530 ○ offline (senha recusada)          │
│   …                                                                  │
├──────────────────────────────────────────────────────────────────────┤
│ Histórico   15/12 14:02  Vinicius  Reiniciar aparelho Garagem  ✔     │
└──────────────────────────────────────────────────────────────────────┘
```

- Ações indisponíveis aparecem desabilitadas com o motivo ("agente desatualizado — atualize",
  "marca não validada", "condomínio inativo").
- "Ver registros" abre um painel com filtro (texto, nível), botão copiar e aviso de corte.
- Pedido em curso mostra um indicador no botão e o resultado ao concluir; erro em texto claro.
- Estilo segue o CRM atual.

### 8. Versão do agente

> Ajuste do plano (15/12): o canal de agente é liberado pela **capacidade `suporte`** declarada no poll
> (mesmo padrão de `credencial_facial`), não pela versão da telemetria — vale no primeiro poll e não depende da
> telemetria de 60 s. O texto abaixo continua valendo para o que o CRM mostra.

`VERSAO_AGENTE_COM_SUPORTE` = a versão publicada com este projeto. Ações `agente` e os tipos novos de
`fila_aparelho` só aparecem com agente ≥ essa versão; as demais (`agente.estado`, `agente.atualizar`,
`rede.procurar`, ping, foto, abrir porta, conferência) funcionam com qualquer agente atual.

### 9. "Pedir ajuda": chat do console com o suporte (Fase 1)

**Por que conversa própria e não ocorrência.** As ocorrências são o canal do condomínio (morador ↔ síndico,
com Pública/Privada), e a aba Chamados do CRM separa as técnicas procurando palavras na descrição
(`crm-chamados.component.ts`, `TECH_KEYWORDS`) — frágil. O chat de suporte é entre a portaria e a Prestare,
e no projeto 4 terá mensagens da IA, passos de guia e pedido de controle de tela. Por isso ganha tabelas
próprias, com campos para isso desde já.

**Tabelas** (`prisma/sql/2026-12-15-suporte-conversas.sql`):

```
suporte_conversas
  id               int PK auto
  id_condominio    int (FK Condominios, CASCADE)
  aberta_por_tipo  varchar(24)     -- 'funcionario_portaria' | 'sindico' (quem usa o console)
  aberta_por_id    int NULL
  aberta_por_nome  varchar(120)
  status           varchar(16)     -- aberta | em_atendimento | resolvida
  atendente_id     int NULL        -- crm_admins.id
  atendente_nome   varchar(120) NULL
  contexto         text NULL       -- JSON da abertura (abaixo)
  criada_em, atualizada_em, resolvida_em datetime(3)
  INDEX (status, atualizada_em), INDEX (id_condominio, criada_em)

suporte_mensagens
  id            int PK auto
  id_conversa   int (FK suporte_conversas, CASCADE)
  autor_tipo    varchar(16)        -- porteiro | sindico | operadora | sistema  (futuro: ia)
  autor_id      int NULL
  autor_nome    varchar(120)
  tipo          varchar(16)        -- 'texto' | 'sistema'  (futuro: 'guia', 'pedido_controle')
  texto         text
  dados         text NULL          -- JSON reservado (passos de guia, ações) — não usado na Fase 1
  criada_em     datetime(3)
  lida_em       datetime(3) NULL   -- lida pelo outro lado
  INDEX (id_conversa, id)
```

Uma conversa **aberta ou em atendimento** por (condomínio, quem abriu): clicar de novo em "Pedir ajuda" volta
para ela. Resolvida, a próxima mensagem abre outra.

**Console (`apps/portaria-web`).** Botão flutuante "Ajuda" no shell, visível em todas as telas do console
(porteiro e síndico). Abre um painel lateral de chat sem sair da tela atual; contador de não lidas no botão.
Ao abrir a conversa, o console envia o **contexto**: tela atual (rota), versão do console, navegador, as
últimas 20 mensagens de erro capturadas no console (coletor pequeno de `window.onerror`/erros HTTP, sem corpo
de requisição) e se o agente está online. Respostas chegam em tempo real pelo socket que o console já usa
(evento novo `suporte:mensagem` na sala `porteiro:{id}` ou `condominio:{id}` para síndico); se o socket
cair, consulta a cada 5 s com o painel aberto. Sem promessa de prazo: "Mensagem enviada — o suporte da
Prestare vai responder aqui".

Rotas (token do console, `assertTenantStrict`): `POST /suporte/conversas` (abre ou devolve a atual, com
contexto e primeira mensagem), `GET /suporte/conversas/atual`, `GET /suporte/conversas/:id/mensagens?depois=`,
`POST /suporte/conversas/:id/mensagens`, `POST /suporte/conversas/:id/lidas`. Limite: 2000 caracteres por
mensagem, 20 mensagens/min por conversa. Só texto na Fase 1 (sem anexo).

**CRM.** Nova aba do painel **"Atendimento"** (rota `painel/atendimento`): lista de conversas de todos os
condomínios, abertas primeiro, com condomínio, quem abriu, tela em que estava, tempo esperando e não lidas;
contador no menu. Ao abrir uma conversa: chat, o contexto da abertura, botões **"Assumir"** (vira
`em_atendimento` com o nome da operadora), **"Resolver"** e **"Abrir Suporte do condomínio"** (abre o
drawer do condomínio na aba Suporte da seção 7). Consulta a cada 3 s (o CRM não usa socket). Rotas em
`/crm/suporte/conversas...` com `CrmAdminGuard`.

**Resolver pede causa e como foi resolvido** (decisão do dono, 15/12): lista curta de causas + texto curto,
gravados na conversa (`causa`, `como_resolveu`). É a base da retroalimentação dos roteiros de diagnóstico
(`2026-12-15-roteiros-diagnostico-ideias.md`).

**Privacidade.** O conteúdo da conversa é entre quem abriu e a Prestare: não aparece nas ocorrências nem para
moradores. Abertura e resolução vão para a auditoria do condomínio (sem o texto). Retenção: 180 dias após
resolvida, depois apaga.

**Fora da Fase 1:** IA respondendo, guia de navegação, anexo/print, pedido de controle de tela, avaliação do
atendimento, aviso por WhatsApp/e-mail à operadora.

## Fases de entrega

1. **Fase 1 — base**: tabela, catálogo, canal de agente, `agente.*`, `rede.procurar`, ping/foto/abrir porta,
   API do CRM, aba Suporte, auditoria, **"Pedir ajuda" (chat do console + aba Atendimento do CRM)**. Release
   do agente.
2. **Fase 2 — aparelhos**: `info`, `relogio_acertar`, `reiniciar` (Dahua liberado; demais marcas atrás de
   bancada). Release do agente.
3. **Fase 3 — conferência**: `conferencia.ver` e `conferencia.corrigir`.

Cada fase é publicável sozinha.

## Testes

- Agente: `node --test` (padrão de `agent/test/*.test.js`): saneador de registros (token, senha, base64, CPF),
  leitura do fim do log com rotação, buffer em memória, fila de suporte não bloqueia o poll, reinício só
  quando ocioso, drivers novos contra `harness/mock-device.js`.
- API (jest, padrão `*.spec.ts`): entrega única com 2 instâncias, expiração, gate de versão/marca,
  `quemPode`, confirmação obrigatória, condomínio inativo, um pedido em curso por ação, auditoria gravada,
  rota de resultado recusa pedido de outro condomínio.
- CRM: spec do componente (ações desabilitadas com motivo, consulta a cada 2 s até concluir).
- Chat: API — uma conversa aberta por (condomínio, quem abriu), porteiro só vê a própria conversa e só do seu
  condomínio, limite de tamanho e de ritmo, evento de socket emitido na resposta da operadora, auditoria sem
  texto; console — botão em todas as telas, contexto enviado na abertura, não lidas; CRM — assumir/resolver.
- Bancada (fora do CI): reiniciar e acertar relógio no SS 3530 real antes de liberar no catálogo.

## Decidido pelo builder (escolhas minhas, corrigíveis)

- Painel no CRM (não no console do síndico).
- Consulta por REST a cada 2 s em vez de socket no CRM.
- Registros: arquivo de log com buffer em memória como reserva; teto 512 KB; descarte do conteúdo em 7 dias.
- Retenção do histórico de pedidos: 90 dias.
- Confirmação por digitar o nome para abrir porta e reiniciar aparelho.
- (Condomínio inativo saiu daqui: virou decisão do dono, ver seção 6.)
- "Reenviar fila" virou `agente.fila_ver` (só mostra o que trava), porque o agente já reenvia sozinho a cada poll.
- Abrir porta de teste reusa o caminho de abertura do console e gera evento de acesso visível ao porteiro.
- Marcas de aparelho: só Dahua/Intelbras liberada para `info`/`relogio_acertar`/`reiniciar` até bancada.
- "Pedir ajuda" com tabelas próprias (não ocorrência); conteúdo do chat não visível ao síndico/moradores;
  retenção 180 dias; aba nova "Atendimento" no CRM; só texto na Fase 1; contexto automático da tela e erros.

## Em aberto (para o builder resolver sem voltar ao dono)

- Nome exato de arquivos/métodos, organização do módulo `suporte` na API.
- Formato visual fino da aba.
- Endpoints exatos por marca/firmware (conferir na documentação durante a implementação).
