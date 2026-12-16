# Ver e controlar a tela inteira do PC da portaria (forma B) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a operadora da Prestare vê e controla, pelo CRM, a tela inteira do computador da portaria onde o agente local está instalado (monitor principal, 2–5 quadros/s). No Windows aparece na hora uma faixa sempre por cima com "Suporte da Prestare (<operadora>) está vendo/controlando esta tela" e o botão **Encerrar**, que sempre vence. Sessão, teto, inatividade, auditoria e chave do síndico são os da forma A.

**Architecture:**
- **API:** a forma B reaproveita `suporte_telas` (`forma='pc'`), o `SuporteTelaService` e a sala `tela:<sid>` do gateway. Entram:
  - token curto do ajudante, guardado só como hash no `estado_compartilhado`;
  - campo `tela` na resposta do poll do agente;
  - lista de PCs, que vem da telemetria;
  - sala `tela-pc:<sid>` para o ajudante;
  - eventos de quadro e de comando de PC;
  - interruptor por condomínio `Condominios.tela_pc_liberada` (padrão 0), que só a operadora da Prestare muda, no CRM, com auditoria.
- **Agente (SYSTEM, sessão 0):** prepara a pasta `tela\` e a tarefa agendada "ao fazer logon de qualquer usuário". Abre um servidor local `127.0.0.1` para os ajudantes e confere pelo sistema operacional quem conectou. Repassa ao ajudante da sessão certa o pedido de início com o token.
- **Ajudante na sessão do usuário:** são dois processos.
  - `click-agent-tela.exe --tela`: o mesmo exe do agente. É Node: fala com o agente e com a API (socket.io-client empacotado) e cuida do protocolo.
  - `prestare-tela.exe`: exe C# pequeno, compilado no build com o `csc.exe` do .NET Framework do Windows e embutido no exe do agente como asset do Node SEA. Lança o Node escondido, desenha a faixa, captura a tela, injeta mouse e teclado e desenha o destaque.
- **CRM:** lista de PCs na aba Suporte e visor em canvas, com a barra da forma A.

**Tech Stack:**
- NestJS, socket.io 4.8 (Redis adapter) e Angular (crm-web e portaria-web);
- agente Node 24 empacotado em **Node SEA** (`build-exe.mjs` + `sea-config.json`; não é `pkg`) e esbuild;
- `socket.io-client` 4.8.3 empacotado no bundle do agente;
- C# 5 (`csc.exe` 4.8 do Windows) com WinForms e System.Drawing.

**Spec:** `docs/superpowers/specs/2026-12-16-controle-remoto-tela-design.md`, seções 2, 3, 5, 6 e 8 (decisões 5, 6 e 7). Base: plano `2026-12-16-controle-remoto-console.md` (forma A, publicado).

**Ambiente:**
- Trabalhar só no worktree `C:/w/tela-pc`, branch `feat/tela-pc`, a partir de `origin/main` 8dd2986d. `node_modules` é junção: **não rodar `npm install`**.
- Antes de `tsc` ou `jest`, em `click-cond-web`: `npx prisma generate --schema=prisma/schema.prisma`.
- Testes do agente: `cd click-cond-web/agent && npm test` (`node --test`).
- O `csc.exe` desta máquina (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`) é **C# 5**. Sem `$"..."`, `?.`, `nameof` e membros com `=>`.

---

## Levantamento: o que o código de hoje impõe

| Fato (arquivo:linha) | Consequência para a forma B |
|---|---|
| A pasta do agente é trancada para SYSTEM e Administradores, sem Usuários (`agent/install-windows.bat:53-61`; `LINHAS_TRANCAR_PASTA_AGENTE` em `apps/api/src/app/facial/facial.service.ts:804-813`). | O usuário logado **não consegue rodar** o `click-agent.exe` dessa pasta, e o `.env` com o `AGENT_TOKEN` tem que continuar ilegível. O ajudante roda de uma **subpasta `tela\`** com leitura e execução para Usuários, sem `.env`. |
| A auto-atualização troca o exe por rename `click-agent.exe` → `click-agent.old.exe` (`agent/src/core/atualizador.js:89-91`, protocolo no cabeçalho). | Se o ajudante rodasse o próprio `click-agent.exe`, a próxima troca bateria no `.old.exe` em uso. O ajudante roda de **cópias próprias** em `tela\`, que o agente troca pelo mesmo rename. |
| A tarefa do agente é `ONSTART` como SYSTEM (`install-windows.bat:140`; portal em `facial.service.ts:881`). Os dois instaladores precisam ficar idênticos (teste em `agent/test/scripts.test.js`). | Quem cria a tarefa de logon é **o próprio agente**, ao subir. Assim vale para instalação nova, reinstalação e auto-atualização, sem mexer nos dois instaladores. Exceção: a linha "Remover". |
| O exe é Node SEA (`agent/build-exe.mjs:205-213`, `sea-config.json`). Bundle esbuild, `bundle: true`, `target node20` (`build-bundle.mjs:250-259`). `configDir()` usa a pasta do exe (`agent/src/core/estado.js:29-35`). | Dá para embutir o `prestare-tela.exe` como **asset do SEA** (`sea.getAsset`). O release continua com **um exe + `.sha256`**, e o hash cobre também o nativo. |
| `index.js` chama `main()` no carregamento (`agent/src/index.js:361`) e lê o `.env` no topo (`:116-122`). | O modo `--tela` precisa de outra entrada (`src/entrada.js`) que desvia **antes** de carregar o `index.js`. |
| O agente já tem servidor local em `127.0.0.1:8788` (`index.js:948-996`). | Já existe precedente de porta local só em loopback. O canal com o ajudante usa outra porta (padrão 8789). |
| `CAPACIDADES` é fixo (`agent/src/core/capacidades.js:18`), vai no poll (`index.js:650-653`) e na telemetria (`core/telemetria.js:53`). A API grava a capacidade `suporte` (`agent-bridge.service.ts:884-892`). | `tela` entra como capacidade **condicional**: só Windows, exe SEA de verdade e asset presente. A API grava `agente:cap-tela:<id>` do mesmo jeito. |
| A fila de suporte guarda `args` em texto no banco (`suporte-pedidos.service.ts:99`). Só entrega ações do `CATALOGO_SUPORTE`, que a IA e o painel do CRM leem (`suporte-catalogo.ts:1-6`, `suporte-pedidos.service.ts:126`). | Pôr o token em `suporte_pedidos.args` deixaria segredo no banco. Pôr `tela.iniciar` no catálogo daria a ação à IA e um botão solto no painel. O início vai num **campo próprio `tela` do poll**, com o token gerado na hora da entrega. Ver D5. |
| A telemetria é guardada no `estado_compartilhado` por 24 h, com `recebido_em` (`agent-bridge.service.ts:793-799`). O sanitizador monta campo a campo (`:1229-1247`). | A lista de PCs vem da telemetria (`tela.ajudantes`), aceita só se `recebido_em` tiver menos de 3 min. A telemetria imediata já existe (`criarEnvioSemRajada`, `index.js:588`). |
| O gateway recusa o handshake sem JWT (`realtime.gateway.ts:393`). O CRM entra só pelo `tela:entrar` (`tela.gateway-parte.ts:394-405`). As transições vão para `alvoSocketId` (`:465-479`). A graça de 30 s só vale para console (`:482-526`). Limite de mensagem de 2 MB (`realtime.gateway.ts:69-70`). | Entram: handshake `auth.tela_pc`, sala `tela-pc:<sid>`, transição da forma `pc` para essa sala e graça também para o socket do ajudante. O limite de 2 MB comporta quadros de até 1 MB. |
| `suporte_telas`: `forma VARCHAR(8)`, `alvo_tipo VARCHAR(24)`, `alvo_socket VARCHAR(64) NOT NULL`, `alvo_id INT NULL` (`prisma/sql/2026-12-16-suporte-tela.sql`). | `forma='pc'`, `alvo_tipo='pc'`, `alvo_id` = número da sessão do Windows, `alvo_socket` = `pc:<maquina>:<sessao>` e `alvo_nome` = `<maquina> (<usuario>)`. **Nenhuma coluna nova em `suporte_telas`.** A única coluna nova é `Condominios.tela_pc_liberada` (D9). |
| `iniciarPelaPrestare` trava por console (`suporte-tela.service.ts:539-543`). A chave desligada encerra as sessões `origem='prestare'` abertas (`:459-491`). O `tick` expira pedida, teto e sinal (`:497-515`). | A chave já cobre a forma B, porque usa a mesma tabela. O `tick` ganha uma regra: PC que **nunca conectou** em 90 s é encerrado. |
| Há uma única tarefa `agent-v*` por release, publicada à mão (`agent/README.md:180-195`). A API lê o último release (`agent-version.service.ts`). | O release novo sai **depois** do deploy da API. O agente antigo ignora o campo `tela` do poll, e a API nova não lista PC sem a capacidade. |

## Decisões (com justificativa)

**D1. Como o ajudante sobe.**
- **Quem cria:** o agente (SYSTEM), em `tela.prepararInstalacao()`, a cada partida e quando o poll diz `tela.habilitada=true`. A operação é idempotente.
- **O que faz:**
  1. cria `<pastaDoAgente>\tela\`, com ACL própria: SYSTEM F, Administradores F, Usuários **RX**;
  2. copia o próprio exe para `tela\click-agent-tela.exe` e o asset para `tela\prestare-tela.exe`, com troca por rename (`.old`) quando o sha256 muda;
  3. grava `tela\porta.txt`;
  4. registra a tarefa `PrestareTela` por XML (`schtasks /Create /XML /F`).
- **A tarefa:**
  - gatilho `LogonTrigger` sem usuário (qualquer um);
  - `GroupId` `S-1-5-32-545` (Usuários);
  - `RunLevel LeastPrivilege`;
  - `MultipleInstancesPolicy Parallel`, porque cada sessão do Windows tem o seu ajudante;
  - sem limite de tempo e sem condição de bateria;
  - ação `"...\tela\prestare-tela.exe" --lancador`.
- **O lançador:** é o exe C# compilado como **WinExe**, então não abre janela. Tem um mutex `Local\PrestareTelaLancador` por sessão. Roda `click-agent-tela.exe --tela` com `CreateNoWindow` e `NODE_USE_SYSTEM_CA=1`, religa em 5 s se ele sair e espera 60 s depois de 5 quedas seguidas.
- **Por que um lançador C#:** o exe SEA é de console. Lançado pela tarefa direto, abriria uma janela preta. Assim não precisa de `.vbs` nem de `.cmd` na sessão do usuário.
- **Ocioso:** só a conexão local com o agente. Não fala com a API nem captura nada até receber `iniciar`.
- **Primeira vez:** logo depois de criar a tarefa, o agente roda `schtasks /Run /TN PrestareTela`. Com principal de grupo, isso deve subir o ajudante nas sessões abertas; **conferir na bancada**. Se não subir, o ajudante aparece no próximo logon, e o CRM diz "peça para sair e entrar de novo no Windows".
- **Atualização:**
  1. o agente novo copia as cópias novas por rename, o que não trava nada;
  2. manda `{"t":"sair"}` ao ajudante, que só sai quando está sem sessão;
  3. o lançador sobe o exe novo em 5 s;
  4. o `prestare-tela.exe --lancador` em execução fica na versão antiga até o próximo logon (ele é estável). O modo `--captura` sempre sobe do arquivo novo.

**D2. Canal agente ⇄ ajudante: TCP em `127.0.0.1`, conferido pelo sistema.**
- **Formato:** o agente escuta em `127.0.0.1:<porta>` (8789, ou `TELA_PORTA` no `.env`). O ajudante lê a porta em `tela\porta.txt`. O protocolo é JSON por linha, com no máximo 64 KB por linha e no máximo 8 ajudantes.
- **Conferência de quem conectou:**
  1. o agente acha o PID dono da porta remota pelo `netstat -ano -p TCP`;
  2. pergunta ao sistema, com uma chamada `powershell -NoProfile` (`Get-CimInstance Win32_Process` + `GetOwner`), o `ExecutablePath`, o `SessionId` e o usuário;
  3. **só aceita** processo cujo caminho é `tela\click-agent-tela.exe` (ou o `.old.exe` durante a troca) e cujo PID bate com o `ola`.
- **Sessão do Windows e usuário:** vêm do sistema, nunca do que o ajudante diz.
- **Navegador:** página web tentando falar com a porta manda HTTP, não um `ola` válido, e o processo dela não é o exe da `tela\`. É fechada na hora.
- **Por que não pipe nomeado:** o libuv cria o pipe com a segurança padrão. Pipe criado pelo SYSTEM fica só leitura para Usuários, e o ajudante não conseguiria escrever. Pipe criado pelo ajudante pode ser ocupado antes por outro processo, e conferir o dono do pipe exige API nativa.
- **Por que não arquivo:** o ajudante só tem RX em `tela\`, então não teria como responder.
- **Por que conferir:** um processo comum que se passasse pelo ajudante receberia o token e, com ele, o que a operadora digitasse (por exemplo uma senha de administrador) e poderia mostrar uma tela falsa a ela. Com a conferência, isso exige ser administrador.

**D3. Captura e controle: exe C# compilado no build, não PowerShell + `Add-Type`.**
- **PowerShell + `Add-Type`:**
  - compila C# a cada sessão (1–3 s);
  - grava `.cs` e `.dll` no `%TEMP%`;
  - é bloqueado pelo Constrained Language Mode (AppLocker/WDAC);
  - "PowerShell + CopyFromScreen + SendInput + Add-Type" é exatamente o padrão que o AMSI e os antivírus marcam como RAT;
  - e não resolve a faixa (precisaria de WinForms no PowerShell, mais um processo).
- **O exe C#:**
  - sai do `csc.exe` do .NET Framework 4.x, que já vem no Windows 10 e 11 e na máquina de build, sem SDK;
  - tem cerca de 30 KB, `/target:winexe /platform:anycpu`, com manifesto `dpiAware`;
  - depende só do .NET Framework 4.8 do Windows;
  - vai embutido no SEA (asset), com o mesmo sha256 do release;
  - concentra no mesmo processo a faixa e a captura. A invariante "**sem faixa, sem captura**" fica no código: a captura só liga depois do `Shown` da faixa, e o processo sai se a faixa fechar.
- **Captura (só o monitor principal):**
  - `SetProcessDPIAware()` + `Graphics.CopyFromScreen(Screen.PrimaryScreen.Bounds)`;
  - escala para largura ≤ 1280;
  - hash por blocos de 64×64 (FNV-1a sobre `LockBits`);
  - manda o **retângulo sujo único** (o envelope dos blocos que mudaram) em JPEG qualidade 55. Se passar de 600 KB, refaz com 40;
  - quadro completo a cada 10 s e quando pedido (operadora entrou ou F5);
  - sem mudança → `igual`, nada vai à rede.
- **Ritmo:** o Node pede quadro, e o C# não empurra (ver D4).
- **Controle:**
  - `SendInput` com mouse absoluto normalizado (0..65535 no monitor principal);
  - teclas por lista fechada de códigos;
  - texto por `KEYEVENTF_UNICODE`.
- **UIPI:** o ajudante roda com `LeastPrivilege` e **não consegue** comandar janelas de administrador. Isso é desejado.
- **Área segura:** se `OpenInputDesktop` + `GetUserObjectInformation` não dão `Default`, ou o `CopyFromScreen` falha, o estado é `bloqueada`. É o caso da tela de bloqueio, do UAC e do Ctrl+Alt+Del. Não sai quadro.

**D4. Transporte: socket.io do ajudante para a API, com token curto.**
- **Conexão:** o ajudante conecta em `<API_URL>` com `path:'/api/socket.io'`, `transports:['websocket']` e `auth:{ tela_pc: <token> }`.
- **Por que socket.io e não um WebSocket novo:** o socket.io já passa pelo ALB/nginx (a forma A está no ar). Com o Redis adapter, `server.to('tela-pc:<sid>')` chega ao ajudante em qualquer réplica. Um `ws` cru precisaria de pub/sub próprio entre réplicas.
- **Dependência:** o `socket.io-client` 4.8.3 já está no `node_modules` do monorepo e entra no bundle, carregado só no modo `--tela`. `bufferutil` e `utf-8-validate` ficam `external`, porque são opcionais do `ws`.
- **URL:** montada pelo **agente** a partir do próprio `API_URL`. Nunca vem do poll, então um poll adulterado não desvia a tela para outro host.
- **Token:**
  - 32 bytes aleatórios em base64url, gerado **na entrega pelo poll**;
  - guardado só como `sha256` em `estado_compartilhado` (`suporte-tela:pc-token:<hash>` → `{sid, idCondominio}`), com validade até o teto mais 5 min;
  - apagado ao encerrar;
  - vale para reconectar durante a sessão, com uma conexão viva por vez (a nova derruba a antiga);
  - nunca vai para log, `suporte_pedidos`, telemetria ou auditoria.
- **Controle de fluxo:**
  - o Node pede o próximo quadro ao C# só quando o anterior teve ack da API (um quadro em voo);
  - meta de 2 quadros/s parado e 5 quadros/s quando há comando nos últimos 3 s;
  - a API repassa à operadora com `volatile`: CRM lento perde quadro, não acumula;
  - o cursor vai à parte (≤ 5/s, `volatile`), com processo e título da janela sob ele.

**D5. Entrega do início ao agente: campo `tela` no poll, não a fila de suporte.**
- **Desvio do spec, que dizia "via a fila de suporte do poll".** A entrega é pelo mesmo poll, mas fora de `suporte_pedidos`, por três motivos:
  1. o token não pode ficar em texto no banco (`args`);
  2. o catálogo é lido pela IA e pelo painel, e a IA não pode ganhar "começar a ver a tela";
  3. a sessão de tela já tem o próprio estado (`suporte_telas`), com expiração.
- **Formato:**
  ```json
  "tela": {
    "habilitada": true,
    "iniciar": [{ "sid": 12, "sessao": 2, "operadora": "Ana", "controle": false, "token": "…" }]
  }
  ```
- **Leitura no poll:** uma chave só (`suporte-tela:pc-pendente:<idCondominio>`), com o mesmo teto de 800 ms do suporte. Fica depois dos comandos dos aparelhos (o portão primeiro) e só para quem declara `tela`.
- **Entrega única:** a chave é consumida sob `comLock`.

**D6. Lista de PCs.**
- O agente manda na telemetria:
  ```
  tela: { ajudantes: [{ sessao, usuario, maquina, livre, bloqueada, desde, versao }] }
  ```
- Ela vai a cada 60 s e na hora, quando um ajudante entra, sai ou muda de estado.
- O CRM lista só se:
  - a capacidade `tela` está gravada;
  - a telemetria tem menos de 3 min;
  - e o condomínio está liberado (`tela_pc_liberada=1`, D9).
- Com um PC só, ele vem selecionado (spec 8.5).

**D7. Faixa no Windows.**
- **Janela:** `TopMost`, `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` (não rouba o foco do porteiro), sem minimizar, no topo ao centro do monitor principal. O `TopMost` é reafirmado a cada 1 s.
- **Texto:** "Suporte da Prestare (Ana) está **vendo** esta tela" ou "…está **controlando** esta tela", conforme o `tela:estado`. Antes de a API aceitar, mostra "Conectando o suporte da Prestare…".
- **Botão Encerrar:**
  - na hora, desliga captura e entrada **no próprio processo**;
  - escreve `encerrar` para o Node, que avisa a API;
  - sai em 2 s mesmo sem resposta.
- **Encerrar vence sem rede.**
- **Fim do C#:** se o processo C# morre por qualquer motivo (Gerenciador de Tarefas, inclusive mexido pela operadora), o Node encerra a sessão.
- **Fim do Node:** se o Node morre, o C# vê o fim do stdin e sai.
- A faixa aparece no próprio quadro. A operadora vê o que o porteiro vê.
- **Destacar:** um círculo pulsando por 3 s numa janela transparente, que deixa o clique passar e fica por cima.

**D8. Segurança e portão (controle total aceito pelo dono em 16/12).**
- **Garantias:**
  - nunca há acesso silencioso: faixa antes do primeiro byte, garantido no C#, no Node e na API, que só repassa de sessão `ativa`;
  - teto de 60 min com "continuar";
  - inatividade de 10 min sem sinal do visor (iguais à forma A);
  - sem transferência de arquivo, sem área de transferência e sem tecla fora da lista;
  - sem tela de bloqueio nem UAC (D3).
- **Portão:** a operadora com "Controlar" ligado clica em **qualquer** programa do PC, inclusive o console aberto no botão de liberar e o software do fabricante do facial. Fora do console não há como bloquear botões. O clique sai como se fosse o usuário logado.
- **Mitigações:**
  - o visor abre já em "Controlar" (mudou em 16/12, ver "Mudanças durante a execução"); "Ver" continua a um clique;
  - a faixa mostra "controlando";
  - cada clique é auditado com a posição e o **programa e título da janela** clicada, que o CRM manda como `rotulo`, como na forma A. **Obrigatório** (decisão do dono): clique sem `rotulo` é auditado com "janela não identificada", nunca sem registro;
  - o síndico pode desligar a entrada direta;
  - Encerrar sempre vence.
- **Decisão do dono (16/12):** controle total do PC aceito. Com "Controlar" ligado a operadora clica em qualquer programa, sem bloqueio técnico por programa; ficam a faixa, a auditoria com programa e janela e a chave do síndico.

**D9. Liberação um a um pelo CRM (decisão do dono, 16/12).**
- Coluna nova `Condominios.tela_pc_liberada TINYINT NOT NULL DEFAULT 0`. SQL idempotente em `prisma/sql/2026-12-16-tela-pc-liberada.sql`, aplicado no RDS **antes** do push (o Prisma novo lê a coluna em todo SELECT de `Condominios` sem `select`).
- Começa desligada em todos. O Boa Vista é ligado pela operadora no dia da bancada.
- **Quem muda:** só a operadora da Prestare (`crm_admin`), pelo interruptor "Tela inteira do computador" na aba Suporte do condomínio no CRM (`PATCH crm/suporte/tela/clientes/:id/pc-liberada {ligado}`). Síndico e porteiro não mudam nem veem esse interruptor; a chave deles continua sendo a `tela_acesso_direto`.
- **Auditoria:** `SUPORTE_REMOTO`, módulo `suporte-tela`, autor `crm_admin`: "Suporte da Prestare (<nome>) liberou/bloqueou a tela inteira do computador neste condomínio". Repetir o mesmo valor não audita.
- **Efeitos:**
  - a API só responde `tela.habilitada=true` no poll e só lista PCs com `tela_pc_liberada=1`;
  - `iniciar-pc` em condomínio não liberado → 403 "tela inteira do computador não liberada neste condomínio";
  - desligar encerra na hora as sessões `pc` abertas do condomínio (`servidor`, "a Prestare bloqueou a tela inteira do computador"), e o ajudante fecha a faixa;
  - o agente só instala a tarefa e a pasta com `habilitada=true`. Remove depois de 3 polls 2xx seguidos com `habilitada=false` explícito.
- Substitui a constante de piloto da versão anterior deste plano. Também não é variável de ambiente, porque o ambiente do EB está no limite de 4096 caracteres.

**D10. Banco.** Um SQL só: a coluna `Condominios.tela_pc_liberada` (D9). A tabela `suporte_telas` e o `estado_compartilhado` comportam o resto. A chave `tela_acesso_direto` já existe e passa a valer também para a forma B.

---

## Global Constraints

- **Regra de acesso (spec 2 e 8.6):** a mesma da forma A.
  - A Prestare entra direto só com `tela_acesso_direto=1`.
  - Com a chave desligada, a sessão de PC só nasce amarrada a um **pedido aberto do porteiro** (sessão de console `pedida` ou `ativa` de `origem='porteiro'` no mesmo condomínio), e herda `origem='porteiro'` e `id_conversa`.
  - Chave desligada no meio encerra as de `origem='prestare'` (comportamento atual).
- **Liberação (D9):** nada da forma B acontece em condomínio com `tela_pc_liberada=0`, nem com pedido do porteiro: sem `tela.habilitada`, sem lista de PCs, `iniciar-pc` 403. Só `crm_admin` muda, com auditoria.
- **Banco:** `prisma/sql/2026-12-16-tela-pc-liberada.sql`, idempotente (`ADD COLUMN` conferido no `information_schema`, como o `2026-12-16-suporte-tela.sql`), aplicado no RDS (conta 850401152034) **antes** do push e conferido.
- **Nunca acesso silencioso:**
  - o C# só captura depois do `Shown` da faixa;
  - o Node só conecta na API depois de `faixa_visivel`;
  - a API só repassa quadro de socket de ajudante cuja sessão é `pc` e está `ativa`.
- **Encerrar vence:** a faixa para captura e entrada no próprio processo, antes de qualquer rede.
- **Ver ≠ controlar:** comando de PC só com `controle=1` (`destacar` vale no modo ver), conferido na API **e** no ajudante.
- **Token:**
  - só o hash no servidor;
  - nunca em log, banco, telemetria, auditoria ou `suporte_pedidos`;
  - o agente o repassa só a ajudante conferido (D2).
- **Agente:**
  - nada da forma B pode atrasar o laço do poll ou o despachante de comandos;
  - entrega ao ajudante, instalação e conferência de PID rodam fora do laço, sem `await` no caminho do portão;
  - falha em qualquer parte da forma B só loga.
- **Privacidade:** nada da tela é gravado, na API nem no agente (só repasse). Auditoria `SUPORTE_REMOTO`, módulo `suporte-tela`, em:
  - início: quem, origem, PC e usuário do Windows;
  - controle ligado e desligado;
  - cada clique, com posição em % e o `rotulo` "programa — título" (até 80);
  - tecla especial pelo nome;
  - texto **só com o número de caracteres**;
  - destacar;
  - fim, com o motivo.
  - Movimento do mouse não é auditado. Rolar: no máximo uma linha a cada 10 s por sessão.
- **Limites:**
  - quadro ≤ 1 MB e ≤ 8 por segundo por socket (o excedente é descartado);
  - texto ≤ 200 caracteres por comando;
  - ≤ 40 comandos/s por operadora;
  - uma sessão aberta por PC e sessão do Windows (lock `suporte-tela:<idCondominio>:pc:<maquina>:<sessao>`).
- **Compatibilidade:** agente antigo ignora `tela` no poll. API nova sem a capacidade `tela` não lista PC. A forma A não muda de comportamento.
- C# 5. Agente sem `npm install`. pt-BR simples, tema Prestare Dark no CRM.

## Review Focus

1. **Faixa antes do primeiro byte.** Ajudante com socket conectado e sem `faixa_visivel` não manda quadro. API recebendo `tela:quadro` de socket cuja sessão não é `pc` e `ativa` descarta.
2. **Encerrar na faixa com a internet caída e o controle ligado.** O próximo `entrada` que chegar ao C# é ignorado e nenhum quadro é capturado depois do clique. A API encerra pela graça de 30 s.
3. **Processo que não é o exe de `tela\` conectando na porta local** (inclusive navegador, com `GET /`): nunca recebe `iniciar` nem token, e é desconectado. O token não aparece em `agent-service.log` nem nos registros do suporte.
4. **Chave desligada:**
   - `iniciar-pc` sem pedido do porteiro → 403;
   - com `idSessaoPedida` válido → aceita;
   - desligar no meio de uma sessão `origem='prestare'` encerra, e o ajudante fecha a faixa.
5. **Comando de PC:**
   - com controle desligado → recusado na API, e o ajudante também ignora;
   - `mover` não gera auditoria;
   - `texto` audita só o tamanho.
6. **Auto-atualização do agente com ajudante ocioso e com ajudante em sessão:** nenhum arquivo travado, a sessão em curso não é cortada e o ajudante novo sobe em ≤ 10 s depois de ficar livre.
7. **Tela bloqueada ou UAC no meio da sessão:** estado `bloqueada` no CRM, nenhum quadro e nenhum `SendInput` com efeito em janela elevada.
8. **Poll com `tela.iniciar`:** os comandos de porta saem antes, a leitura tem teto de 800 ms e o pedido é entregue uma vez só, mesmo com duas réplicas.
9. **Interruptor `tela_pc_liberada`:**
   - token de síndico ou de porteiro no `PATCH pc-liberada` → recusado (a rota é do CRM);
   - desligar com sessão `pc` aberta encerra e o ajudante fecha a faixa;
   - condomínio desligado não recebe `tela.habilitada=true` nem lista PCs, mesmo com pedido do porteiro;
   - cada mudança gera uma linha de auditoria.

---

### Task 1: API — coluna `tela_pc_liberada` e sessão de PC no `SuporteTelaService`

**Files:**
- Create: `click-cond-web/prisma/sql/2026-12-16-tela-pc-liberada.sql`, idempotente, no padrão do `2026-12-16-suporte-tela.sql`:
  - cabeçalho explicando a coluna e "APLICAR ANTES DO DEPLOY";
  - `SET SESSION lock_wait_timeout = 10`;
  - `ALTER TABLE Condominios ADD COLUMN tela_pc_liberada TINYINT NOT NULL DEFAULT 0`, conferido no `information_schema` com `@sql`/`PREPARE`;
  - `SELECT` de conferência da coluna.
  - Nada é apagado e nenhum condomínio é ligado pelo SQL: o Boa Vista é ligado pela operadora no CRM.
- Modify: `click-cond-web/prisma/schema.prisma`, com `tela_pc_liberada Int @default(0) @db.TinyInt` em `Condominios`, ao lado de `tela_acesso_direto`, e comentário `///`. Depois, `npx prisma generate --schema=prisma/schema.prisma`.
- Test: `apps/api/src/app/suporte-tela/tela-pc.schema.spec.ts`, que lê o SQL e o schema e confere a coluna, o `DEFAULT 0`, a conferência no `information_schema` e que não há `UPDATE`.
- Create: `apps/api/src/app/suporte-tela/tela-pc.ts`, com `alvoSocketPc(maquina, sessao)`, `gerarTokenPc()`/`hashTokenPc()`, os textos e motivos (`MOTIVO_PC_NAO_RESPONDEU = 'o computador não respondeu'`, `MOTIVO_PC_ENCERROU = 'encerrada no computador'`, `MOTIVO_PC_CAIU = 'o computador desconectou'`, `MOTIVO_PC_BLOQUEADA = 'a Prestare bloqueou a tela inteira do computador'`, `TEXTO_PC_NAO_LIBERADA = 'tela inteira do computador não liberada neste condomínio'`) e `tela-pc.spec.ts`.
- Modify: `apps/api/src/app/suporte-tela/suporte-tela.service.ts` e `suporte-tela.service.spec.ts`.

**Interfaces (Produces):**
```ts
export interface AlvoPc { sessao: number; maquina: string; usuario: string }
// SuporteTelaService
iniciarPc(idCondominio: number, operador: Operadora, alvo: AlvoPc,
          opts?: { idSessaoPedida?: number | null; idConversa?: number | null }): Promise<SessaoTela>
pegarIniciosPc(idCondominio: number): Promise<Array<{ sid: number; sessao: number; operadora: string; controle: boolean; token: string }>>
conectarAjudante(token: string): Promise<{ sid: number; idCondominio: number } | null>
marcarAjudante(sid: number, conectado: boolean): Promise<void>
encerrarPeloPc(sid: number): Promise<SessaoTela> // por 'porteiro', MOTIVO_PC_ENCERROU
pcLiberada(idCondominio: number): Promise<boolean | null>   // null = condomínio não existe
definirPcLiberada(idCondominio: number, ligado: boolean, operador: Operadora): Promise<{ pc_liberada: boolean }>
// TransicaoTela ganha: forma: 'console' | 'pc'
```

**Regras:**
- **`definirPcLiberada`:**
  - 404 se o condomínio não existe;
  - grava só se mudou e audita com autor `crm_admin` (D9);
  - desligado → encerra todas as sessões `forma='pc'` abertas do condomínio (`servidor`, `MOTIVO_PC_BLOQUEADA`), de qualquer origem.
- **`iniciarPc`:**
  - 404 se o condomínio não existe ou se `alvo.sessao` não é inteiro positivo;
  - 403 `TEXTO_PC_NAO_LIBERADA` se `tela_pc_liberada=0`, relido dentro do lock. Vale também com pedido do porteiro;
  - lock `suporte-tela:<id>:pc:<maquina>:<sessao>`;
  - sessão aberta do mesmo alvo e da mesma operadora → devolve; de outra operadora → 409.
  - **Com `idSessaoPedida`:** precisa ser `forma='console'`, `origem='porteiro'`, `pedida` ou `ativa`, do mesmo condomínio, senão 404. Aceita mesmo com a chave desligada e cria com `origem='porteiro'` e o `id_conversa` dela. Se ela estava `pedida`, é encerrada com o motivo "atendido pela tela inteira do computador", sem o aviso de chat duplicado.
  - **Sem `idSessaoPedida`:** exige `tela_acesso_direto=1`, relido dentro do lock (403 `MOTIVO_CHAVE_DESLIGADA`).
  - Cria `ativa` com `forma='pc'`, `alvo_tipo='pc'`, `alvo_id=sessao`, `alvo_socket=alvoSocketPc`, `alvo_nome='<maquina> (<usuario>)'` (≤ 120), `inicio` e `teto_em`.
  - Põe o sid em `suporte-tela:pc-pendente:<id>` (lista, TTL 2 min). Guarda o sinal e emite, audita "entrou na tela inteira do computador <alvo_nome>" e avisa o chat.
- **`pegarIniciosPc`:**
  - sob `comLock('suporte-tela:pc-pendente:<id>')`, lê e apaga a chave;
  - condomínio com `tela_pc_liberada=0` → `[]`;
  - para cada sid ainda `ativa` e `forma='pc'`, gera o token, grava `suporte-tela:pc-token:<hash>` e `suporte-tela:pc-sid-token:<sid>` (TTL até `teto_em` + 5 min) e devolve;
  - sem lock ou com erro → `[]`.
- **`conectarAjudante`:** hash → entrada → sessão `ativa` e `forma='pc'` → `{sid, idCondominio}`; senão `null`.
- **`marcarAjudante(sid, true)`:** grava `suporte-tela:pc-conectou:<sid>` (TTL igual ao do token).
- **`encerrar`:** para `forma='pc'`, também remove `pc-token` e `pc-sid-token`.
- **`continuar`:** para `pc`, renova o TTL do token.
- **`tick`:** sessão `pc` `ativa` sem `pc-conectou` há mais de 90 s desde `inicio` → `encerrar('servidor', MOTIVO_PC_NAO_RESPONDEU)`. As regras de teto e sinal valem igual.
- **`emitir`:** inclui `forma`.

**Testes (TDD):**
- iniciarPc com chave ligada e desligada (403);
- com pedido do porteiro: aceita com a chave desligada, herda conversa e encerra o pedido;
- pedido de outro condomínio → 404;
- outra operadora → 409;
- token: entregue uma vez, só o hash gravado, conectar com token certo, errado e de sessão encerrada;
- encerrar apaga o token;
- tick encerra o PC que nunca conectou e não encerra o que conectou;
- a chave desligada encerra a sessão PC `origem='prestare'`;
- condomínio não liberado: `iniciarPc` → 403 (com e sem pedido do porteiro) e `pegarIniciosPc` → `[]`;
- `definirPcLiberada`: audita uma vez por mudança, repetir não audita, desligar encerra as sessões `pc` abertas e não mexe nas de console.

- [ ] Step 1: teste do schema e do SQL → FAIL; escrever SQL e model; `npx prisma generate --schema=prisma/schema.prisma`; PASS.
- [ ] Steps TDD do serviço (`npx jest -c apps/api/jest.config.cts apps/api/src/app/suporte-tela`), `npx tsc --noEmit -p apps/api/tsconfig.app.json`.
- [ ] Commit `feat(suporte-tela): liberação por condomínio e sessão de tela inteira do PC (token curto, expiração)`.

### Task 2: API — poll, capacidade, telemetria e REST do CRM

**Files:**
- Modify:
  - `apps/api/src/app/facial/agent.controller.ts` (+spec do poll);
  - `apps/api/src/app/facial/agent-bridge.service.ts`: `marcarCapacidadeTela`/`agenteFalaTela` no padrão de `marcarCapacidadeSuporte` (`:884-902`) e `sanitizarTela` dentro de `sanitizarTelemetria`, com tipos `AgentTelemetriaTela`;
  - `apps/api/src/app/crm/crm-suporte-tela.controller.ts` (+spec);
  - `apps/api/src/app/suporte-tela/suporte-tela.module.ts`, se precisar do bridge (cuidado com ciclo: preferir que o controller do CRM leia a telemetria pelo `AgentBridgeService` já exportado do módulo facial, ou por um provider por token como `SUPORTE_TELA`).

**Interfaces (Produces):**
```ts
// resposta do poll (só agente com capacidade 'tela', token do condomínio):
tela?: { habilitada: boolean; iniciar: Array<{ sid: number; sessao: number; operadora: string; controle: boolean; token: string }> }
// GET crm/suporte/tela/clientes/:id/pcs   (habilitada = tela_pc_liberada)
{ acesso_direto: boolean; habilitada: boolean; agente_com_tela: boolean;
  pcs: Array<{ sessao: number; maquina: string; usuario: string; livre: boolean; bloqueada: boolean; desde: string | null; sessao_aberta: number | null }> }
// POST crm/suporte/tela/clientes/:id/iniciar-pc  { sessao: number; idSessaoPedida?: number; idConversa?: number } → SessaoTela
// PATCH crm/suporte/tela/clientes/:id/pc-liberada  { ligado: boolean } → { pc_liberada: boolean }   (CrmAdminGuard)
```

**Poll:**
- `declaraTela = listaCapacidades.includes('tela')`, só quando `soDispositivo == null`;
- grava a capacidade de forma fire-and-forget;
- `tela` vai **depois** de `pollVarios` (portão primeiro), com teto de 800 ms (reaproveitar o padrão de `pedidosDeSuporteComTeto`);
- `habilitada = await servico.pcLiberada(id) === true`, dentro do mesmo teto de 800 ms (estourou ou falhou → a chave `tela` **não vai** na resposta, para o agente não tomar a falta como `false` e começar a contar para remover); `iniciar` só se habilitada.

**Interruptor:** `PATCH pc-liberada` só sob `CrmAdminGuard`; `ligado` tem que ser booleano (400); chama `definirPcLiberada` com a operadora do token. O console (portaria-web) não tem rota para isso.

**Telemetria:**
- `tela.ajudantes` com no máximo 8 itens;
- `usuario` e `maquina` com até 64 caracteres, sem caracteres de controle;
- `sessao` inteiro de 0 a 65535; booleanos estritos;
- `desde` e `versao` truncados;
- o que vier fora disso é descartado.

**Lista de PCs:** usa a telemetria com `recebido_em` de menos de 3 min. `sessao_aberta` é o sid da sessão `pc` aberta naquele alvo, se houver.

**Testes:**
- poll sem a capacidade não tem `tela`;
- com a capacidade e `tela_pc_liberada=0` → `{habilitada:false, iniciar:[]}`;
- leitura da liberação estourando o teto → resposta sem a chave `tela`;
- `PATCH pc-liberada`: liga, desliga (encerra sessões `pc`), `ligado` inválido (400), condomínio inexistente (404), e a rota não existe para token de console;
- `iniciar` sai depois dos comandos e respeita o teto;
- sanitizador descarta lixo e limita a 8;
- lista vazia com telemetria velha ou sem capacidade;
- `iniciar-pc`: chave, pedido, `sessao` inválida (400) e condomínio inexistente (404).

- [ ] Steps TDD, tsc.
- [ ] Commit `feat(suporte-tela): poll entrega o início ao agente, CRM lista os PCs e liga a liberação`.

### Task 3: Gateway — ajudante no socket, quadros e comandos de PC

**Files:**
- Create: `apps/api/src/app/realtime/tela-pc.gateway-parte.ts`, com a classe `TelaPcNoSocket` no mesmo estilo de `TelaNoSocket`, e `realtime.tela-pc.spec.ts`.
- Modify:
  - `realtime.gateway.ts`: handshake e `@SubscribeMessage`s;
  - `tela.gateway-parte.ts`: `entrar` e `aoTransicionar` cientes da forma `pc`;
  - `realtime.tela.spec.ts`.

**Interfaces (Produces), eventos:**
- **Do ajudante para a API:**
  - `tela:quadro (meta, Buffer)` com ack. `meta = {sid, seq, x, y, w, h, larg, alt, completo}`, inteiros ≥ 0, `larg ≤ 1280`, `alt ≤ 1280`.
  - `tela:cursor {sid, x, y, processo?, titulo?}`, com `x`/`y` de 0 a 1.
  - `tela:pc-estado {sid, bloqueada}`, ou `{sid, local:true, mouse, teclado}` quando o nativo descartou um comando porque o porteiro está usando o mouse ou o teclado (≤ 1/s).
  - `tela:encerrar-pc {sid}`.
- **Da API para o ajudante** (sala `tela-pc:<sid>`): `tela:estado`, `tela:comando-pc`, `tela:quadro-pedido {sid}`.
- **Do CRM para a API:** `tela:comando-pc`, com `tipo` em `'mover'|'clicar'|'rolar'|'tecla'|'texto'|'destacar'` e os campos:
  ```
  {sid, tipo, x?, y?, botao?: 'esquerdo'|'direito'|'meio', duplo?: boolean,
   delta?: number, tecla?: string, mods?: Array<'ctrl'|'alt'|'shift'|'win'>, texto?: string, rotulo?: string}
  ```
- **Da API para o CRM** (sala `tela:<sid>`): `tela:quadro` e `tela:cursor` (`volatile`), `tela:pc-estado` (o `local` vai `volatile` e não mexe no estado nem no marcador), e `tela:estado` com `pc?: 'aguardando'|'conectado'|'bloqueada'`.
- `TECLAS_PC`: lista fechada em `tela-pc.ts` (Task 1), compartilhada com o CRM por cópia, com teste de igualdade. Inclui:
  - letras, dígitos, F1–F12;
  - Enter, Tab, Escape, Backspace, Delete, Insert;
  - setas, Home, End, PageUp, PageDown, Space;
  - os modificadores.

**Regras:**
- **Handshake:** `auth.tela_pc` presente → `servico.conectarAjudante(token)`.
  - `null` → desconecta.
  - Senão, `client.data.pc = {sid, idCondominio}` e join `tela-pc:<sid>`. Socket anterior na mesma sala → `disconnect(true)`.
  - Depois: `marcarAjudante(sid,true)`, `tela:estado` com `pc:'conectado'` para `tela:<sid>` e cancelamento da graça.
  - Esse socket não entra em sala de condomínio e não passa pelo `conferir(JWT)`. O `reconferirConexoes` o ignora, porque ele não tem `data.token`.
- **Quadro:**
  - descarta se `client.data.pc.sid !== meta.sid`, se a sessão (cache de 2 s, como `TelaNoSocket.sessao`) não é `pc`/`ativa`, se o buffer passa de 1 MB ou se é mais de 8 por segundo;
  - repassa com `server.to(salaTela(sid)).volatile.emit('tela:quadro', meta, buf)`;
  - ack `{ok}`.
- **`comando-pc`:** só o `crm_admin` dono da sessão `ativa` e `forma='pc'`, relida a cada comando como na forma A. Fora `destacar`, exige `controle`.
  - Valida: números finitos, `x`/`y` de 0 a 1, `texto` ≤ 200, `tecla` na lista, `mods` na lista, `delta` de −20 a 20.
  - Limite de 40 por segundo por socket.
  - Audita pelas regras das Global Constraints (rótulo validado por `rotuloValido`). Clique sem rótulo válido é auditado com "janela não identificada" (D8), nunca sem registro.
  - `server.to('tela-pc:<sid>').emit('tela:comando-pc', limpo)`.
- **`entrar`:** para `pc`, o pedido de quadro completo vai para `tela-pc:<sid>` (`tela:quadro-pedido`), não para `alvo_socket`.
- **`aoTransicionar`:** para `forma='pc'`, emite para `[tela:<sid>, tela-pc:<sid>]`. Em `encerrada`, além de esvaziar a sala, chama `disconnectSockets(true)` na `tela-pc:<sid>`.
- **Desconexão do ajudante:** `marcarAjudante(sid,false)` e graça de 30 s (`GRACA_CONSOLE_MS`). Se nenhum socket voltar à `tela-pc:<sid>`, `encerrar('servidor', MOTIVO_PC_CAIU)`. A conferência é por `marcarAjudante` e pelo socket local. Com Redis, a sala é consultada pelo adapter com `fetchSockets` com teto de 2 s; se o adapter não responder, usa o marcador `pc-conectou` renovado a cada quadro, no máximo 1 escrita a cada 10 s.
- **`tela:encerrar-pc`:** `servico.encerrarPeloPc(sid)` e ack.

**Testes:**
- token inválido é desconectado;
- conexão nova derruba a anterior;
- quadro de outro sid ou de sessão encerrada é descartado;
- limites de tamanho e de taxa;
- comando sem controle é recusado (`destacar` passa);
- `mover` não audita; `texto` audita só o tamanho; tecla fora da lista é recusada;
- outra operadora é recusada;
- transição `encerrada` derruba o ajudante;
- graça encerra quem não voltou;
- `entrar` em sessão `pc` pede quadro completo à sala certa;
- a forma A segue verde (`realtime.tela.spec.ts`).

- [ ] Steps TDD, tsc.
- [ ] Commit `feat(realtime): ajudante de tela do PC no socket (quadros, cursor, comandos, graça)`.

### Task 4: Nativo — `prestare-tela.exe` (lançador, faixa, captura, entrada) e build

**Files:**
- Create:
  - `click-cond-web/agent/tela-nativa/PrestareTela.cs` (C# 5; pode ser dividido em `Lancador.cs`, `Faixa.cs`, `Captura.cs`, `Entrada.cs` e `Protocolo.cs`);
  - `click-cond-web/agent/tela-nativa/app.manifest` (`dpiAware` true, `asInvoker`);
  - `click-cond-web/agent/test/tela-nativa.test.js`.
- Modify:
  - `agent/build-exe.mjs`: `compilarTelaNativa()` antes do blob, só em `win32`. Erro claro se o `csc.exe` não existir. Gera `sea-config.gerado.json` com `"assets": {"prestare-tela.exe": "dist/prestare-tela.exe"}`;
  - `agent/sea-config.json`, que vira a base;
  - `.gitignore` do agente, para `dist/prestare-tela.exe` e o config gerado.

**Interfaces (Produces):**
- **Linha de comando:** `prestare-tela.exe --lancador | --captura | --autoteste`.
- **stdin do `--captura`:** JSON por linha (`JavaScriptSerializer`, `System.Web.Extensions.dll`):
  - `{"faixa":{"operadora":"Ana","controle":false,"conectando":true}}`;
  - `{"quadro":{"completo":false}}`;
  - `{"entrada":{...comando-pc limpo...}}`;
  - `{"destacar":{"x":0.4,"y":0.6}}`;
  - `{"sair":true}`.
- **stdout do `--captura`:** registros binários `[u32 LE n][cabeçalho JSON UTF-8 de n bytes][u32 LE m][m bytes de JPEG]`, com `m=0` para eventos. Cabeçalhos:
  - `{"t":"faixa_visivel"}`;
  - `{"t":"quadro","seq":..,"x":..,"y":..,"w":..,"h":..,"larg":..,"alt":..,"completo":bool}`;
  - `{"t":"igual"}`;
  - `{"t":"cursor","x":..,"y":..,"processo":"chrome.exe","titulo":"…60"}`;
  - `{"t":"bloqueada","valor":bool}`;
  - `{"t":"encerrar"}`;
  - `{"t":"erro","msg":"…"}`.

**Comportamento** (D1, D3 e D7):
- **`--lancador`:** mutex por sessão; laço do `click-agent-tela.exe --tela` ao lado, com `CreateNoWindow`, `UseShellExecute=false` e `NODE_USE_SYSTEM_CA=1`; espera de 5 s entre execuções; 60 s depois de 5 quedas seguidas em menos de 30 s; sai com `SessionEnding`.
- **`--captura`:**
  - **Faixa:** a faixa nasce antes de tudo e escreve `faixa_visivel` no `Shown`. A flag `podeCapturar` só vira true ali e volta a false no Encerrar e no fechamento.
  - **Leitura do stdin:** thread própria; EOF encerra o processo.
  - **Quadro:** ao pedir, captura, compara blocos e escreve `quadro` ou `igual`.
  - **Entrada:** só com `podeCapturar`; o teclado mapeia o código do `KeyboardEvent.code` para VK por tabela.
  - **Cursor:** ≤ 5 por segundo, só quando muda.
  - **Bloqueio:** `bloqueada` quando a área de trabalho de entrada não é `Default` ou a captura falha.
- **`--autoteste`:** uma captura em memória e uma linha JSON `{"ok":true,"larg":..,"alt":..,"bytes":..}`; sem área de trabalho, `{"ok":false,"motivo":"sem_area_de_trabalho"}`. Sai com 0.

**Testes (`node --test`, pulados fora do Windows ou sem `csc.exe`):**
- compila sem erro (C# 5);
- `--autoteste` devolve JSON válido;
- um protocolo de mentira manda `{"sair":true}` sem `faixa` e o processo sai sem escrever `quadro`;
- `build-exe.mjs` em modo seco gera o config com o asset.
- O teste visual da faixa fica para a bancada (Task 9).

- [ ] Steps; `npm test` em `agent/`.
- [ ] Commit `feat(agente): ajudante nativo de tela (faixa, captura, mouse e teclado) embutido no exe`.

### Task 5: Agente (SYSTEM) — pasta `tela\`, tarefa de logon, canal local e entrega

**Files:**
- Create:
  - `agent/src/core/tela.js`, com instalação, servidor local, conferência do processo, registro de ajudantes e entrega;
  - `agent/src/core/tela-processo.js`, com `identificarProcesso(portaRemota)`: `netstat -ano -p TCP` e `powershell -NoProfile -Command` CIM, com prazo de 5 s;
  - `agent/src/entrada.js`, que desvia `--tela` para `./tela/ajudante` e o resto para `./index`;
  - testes `agent/test/core-tela.test.js` e `core-tela-processo.test.js`.
- Modify:
  - `agent/build-bundle.mjs`: `ENTRY` → `src/entrada.js`; `external: ['bufferutil','utf-8-validate']`;
  - `agent/src/core/capacidades.js`: `capacidadesDoAgente({ tela })` e `urlComCapacidades(caminho, caps)`, mantendo os exports atuais para quem já usa;
  - `agent/src/core/telemetria.js`: campo opcional `tela`;
  - `agent/src/index.js`: ligação no `runCondoLoop`, junto do `criarSuporte` (`:613-646`) e da leitura do poll (`:650-700`);
  - `agent/install-windows.bat`, só no eco "Remover:", que ganha `schtasks /Delete /TN "PrestareTela" /F`. O `scripts.test.js` continua verde;
  - `agent/README.md`, seção "Tela inteira (forma B)".

**Interfaces (Produces):**
```js
// core/tela.js
criarTela({ dirAgente, apiUrl: () => string, versao, lerAsset, executar, identificarProcesso, log, agora })
  → { telaDisponivel(): boolean,
      aplicarPoll(campoTela): void,          // síncrono, nunca lança; agenda instalar/remover e entregas
      ajudantes(): Array<{ sessao, usuario, maquina, livre, bloqueada, desde, versao }>,
      aoMudar(cb): void,                     // telemetria imediata
      parar(): Promise<void> }
// mensagens locais (JSON por linha)
// ajudante→agente: {t:'ola', pid, versao} | {t:'estado', livre, bloqueada, sid} | {t:'log', nivel, msg}
// agente→ajudante: {t:'aceito', sessao, usuario} | {t:'iniciar', sid, token, url, operadora, controle} | {t:'sair'}
```

**Regras:**
- **`telaDisponivel`:** `win32`, `isSeaReal()` e `sea.getAsset('prestare-tela.exe')` sem erro. É só aí que a capacidade `tela` é declarada.
- **Instalação** (fora do laço, uma por vez):
  1. `mkdir tela`;
  2. `icacls "<dir>\tela" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F *S-1-5-32-545:(OI)(CI)RX`;
  3. cópias com troca por rename quando o sha256 muda;
  4. `porta.txt`;
  5. `tarefa.xml` (UTF-16 com BOM, como o `schtasks` exige);
  6. `schtasks /Create /TN PrestareTela /XML … /F`;
  7. na primeira criação, `schtasks /Run`.
  - Roda de novo a cada partida, porque o instalador zera a ACL dos filhos com `icacls /reset`.
  - Apaga `.old.exe` que não estejam em uso, ignorando erro.
- **Remoção:** poll sem a chave `tela` não conta nem zera. Depois de 3 polls 2xx seguidos com `habilitada === false`, que é o interruptor desligado no CRM (D9): `{t:'sair'}` aos ajudantes e `schtasks /Delete /F`. Os arquivos ficam.
- **Servidor local:**
  - escuta em `127.0.0.1` e na porta de `TELA_PORTA` ou 8789. Porta ocupada → tenta de 8790 a 8799 e grava a escolhida;
  - primeira linha em até 5 s, senão fecha;
  - `identificarProcesso` tem que bater caminho e PID (D2);
  - `aceito` traz a sessão e o usuário vindos do sistema;
  - limite de 8 ajudantes e linhas de até 64 KB.
- **Entrega:**
  - para cada item de `campoTela.iniciar`, acha o ajudante livre daquela `sessao` e manda `iniciar`, com `url = apiUrl()` (do `.env`, nunca do poll);
  - sem ajudante → só loga; o `tick` da API encerra em 90 s;
  - o token nunca é logado: o log usa `sid` e `sessao`.
- **Logs do ajudante:** entram no console do agente com o prefixo `[tela]` e aparecem no `agent-service.log` e em `agente.registros`, já mascarados pelos segredos existentes.

**Testes, com `executar` e `identificarProcesso` de mentira:**
- caminho fora de `tela\` é recusado e não recebe `iniciar`;
- PID divergente é recusado;
- `GET / HTTP/1.1` fecha a conexão;
- sem `ola` em 5 s, fecha;
- `aplicarPoll` não espera nada (síncrono) e não lança com lixo;
- `habilitada:true` instala uma vez só; 3× `false` remove;
- `iniciar` vai ao ajudante da sessão certa, com a URL do agente;
- token ausente nos logs;
- a capacidade `tela` só existe com `telaDisponivel`;
- telemetria com `tela.ajudantes`;
- parse do `netstat` com IPv4 e IPv6;
- o bundle sobe (`bundle.test.js`) e `node dist/click-agent.cjs --tela` sem agente não derruba nada.

- [ ] Steps TDD; `npm test` em `agent/`.
- [ ] Commit `feat(agente): pasta e tarefa do ajudante de tela, canal local conferido e entrega do início`.

### Task 6: Ajudante Node (`--tela`) — sessão, quadros e comandos

**Files:**
- Create:
  - `agent/src/tela/ajudante.js`: canal local, reconexão a cada 5 s e uma sessão por vez;
  - `agent/src/tela/nativo.js`: processo `--captura` e o codec do stdout;
  - `agent/src/tela/sessao-pc.js`: socket.io, ritmo de quadros e comandos;
  - testes `agent/test/tela-ajudante.test.js`, `tela-nativo.test.js` e `tela-sessao-pc.test.js`.

**Interfaces (Produces):**
```js
criarSessaoPc({ sid, token, url, operadora, controle, abrirNativo, io, log, agora })
  → { iniciar(): Promise<void>, encerrar(motivo): Promise<void>, estado(): 'faixa'|'conectando'|'ativa'|'encerrada' }
decodificador() → Transform que emite { cabecalho, jpeg }   // nativo.js
```

**Regras:**
1. **Início:**
   1. `iniciar` → abre o nativo e manda `faixa {conectando:true}`;
   2. espera `faixa_visivel` (10 s). Se não vier, encerra sem conectar e avisa o agente;
   3. só então chama `io(url, {path:'/api/socket.io', transports:['websocket'], auth:{tela_pc}, reconnectionDelay:1000})`, com `require('socket.io-client')` tardio;
   4. em `connect`, faixa sem `conectando` e laço de quadros.
2. **Quadros:**
   - pede ao nativo só sem quadro em voo;
   - ritmo de 500 ms, ou 200 ms com comando nos últimos 3 s;
   - `igual` não vai à rede;
   - `emitWithAck` com prazo de 5 s; ack falho conta como em voo liberado;
   - `tela:quadro-pedido` → próximo pedido com `completo:true`.
3. **Mensagens do socket:**
   - `tela:estado`: atualiza a faixa (operadora e controle); `encerrada` → encerra.
   - `tela:comando-pc`: `destacar` → `destacar`; o resto só com `controle===true` vindo do último `tela:estado`, como `entrada`.
4. **Mensagens do nativo:**
   - `cursor` → `tela:cursor` (`volatile`);
   - `bloqueada` → `tela:pc-estado`;
   - `local` → `tela:pc-estado {local:true}` (`volatile`, ≤ 1/s) e aviso no log (≤ 1 a cada 10 s);
   - `encerrar` → `tela:encerrar-pc` (ack de 3 s), depois encerra;
   - processo nativo saiu sem pedido → também `tela:encerrar-pc`, com o motivo "faixa fechada".
5. **Socket caiu:** o socket.io reconecta sozinho com o mesmo token. Sem conexão por 25 s, encerra localmente (a API encerra pela graça).
6. **Encerrar:** `{sair:true}`, prazo de 2 s, `kill`, `socket.disconnect()` e `{t:'estado', livre:true}` ao agente.
7. **`{t:'sair'}` do agente:** só sai livre. Com sessão, sai ao fim dela.

**Testes, com nativo, io e relógio de mentira:**
- nenhum `io()` antes de `faixa_visivel`;
- nenhum quadro antes de `connect`;
- um quadro em voo;
- `igual` não emite;
- comando com controle desligado é ignorado (`destacar` passa);
- `encerrar` do nativo emite `tela:encerrar-pc` e para tudo;
- nativo morto encerra a sessão;
- `encerrada` mata o nativo;
- 25 s sem socket encerra;
- codec aguenta registro partido em vários pedaços e dois registros num pedaço;
- `sair` com sessão espera o fim.

- [ ] Steps TDD; `npm test` em `agent/`.
- [ ] Commit `feat(agente): ajudante de tela na sessão do usuário (faixa primeiro, quadros sob demanda, comandos)`.

### Task 7: CRM — PCs na aba Suporte e visor da tela inteira

**Files:**
- Create:
  - `apps/crm-web/src/app/crm/tela/visor-pc.component.ts` e `.html` (+spec);
  - `apps/crm-web/src/app/crm/tela/teclas-pc.ts`: `TECLAS_PC`, cópia da API com teste de igualdade lendo o arquivo da API pelo caminho, no padrão dos testes que já comparam arquivos.
- Modify:
  - `tela.models.ts`: `PcComAjudante`, `PcsTela`, `ComandoPc`, `EstadoTela.pc`;
  - `tela-api.service.ts`: `pcs(id)`, `iniciarPc(id, sessao, idSessaoPedida?, idConversa?)` e `pcLiberada(id, ligado)`;
  - `tela-consoles.component.ts` e `.html`: seção "Computadores (tela inteira)", com máquina, usuário, "livre/bloqueada" e o botão "Ver tela inteira";
  - na mesma seção, o **interruptor "Tela inteira do computador"** (D9), desligado por padrão. Ao ligar, confirmação curta: "Instala o ajudante de tela no computador da portaria na próxima conexão do agente. O porteiro sempre vê a faixa e pode encerrar." Ao desligar, avisa que as sessões de PC abertas são encerradas. Desligado, a seção mostra só o interruptor e "Tela inteira não liberada neste condomínio". Erro no `PATCH` volta o interruptor e mostra a mensagem;
  - no pedido de porteiro, o botão "Ver tela inteira do PC" (escolhe o PC, ou já vem selecionado se só houver um);
  - `tela-visor.store.ts` e o ponto de montagem do visor em `crm-page.component.ts`: abre `visor-pc` quando `forma==='pc'`;
  - `crm-atendimento`, se o botão "Ver tela" da conversa também oferecer o PC (opcional, mesma API).

**Visor:**
- canvas com a proporção de `larg`/`alt`; `tela:quadro` → `createImageBitmap(new Blob([buf]))` → `drawImage` em `x,y`;
- sem quadro completo ainda → "Conectando ao computador…";
- `pc:'aguardando'` → "Esperando o computador responder (até 90 s)";
- `bloqueada` → "Tela bloqueada ou janela de administrador aberta: o suporte não vê nem controla essa tela";
- cursor desenhado por cima, e o título "processo — título" da janela sob o cursor na barra;
- barra igual à da forma A: Ver/Controlar, Destacar, Continuar (60 min), Encerrar e o estado;
- **Modo ver:** clique = `destacar`.
- **Modo controlar:**
  - `mousemove` → `mover` (≤ 10/s);
  - clique esquerdo, direito e duplo → `clicar`, com `rotulo` = último "processo — título" (≤ 80);
  - roda → `rolar` (`delta` −20..20);
  - teclado com o foco no canvas: tecla da lista → `tecla` com `mods`; caractere imprimível → buffer de 150 ms → `texto` (≤ 200);
  - `preventDefault` para o navegador da operadora não reagir;
  - nada de colar arquivo nem de área de transferência.
- sinal a cada 30 s com o visor visível, como na forma A;
- 403 de `iniciar-pc` → `TEXTO_CHAVE_DESLIGADA` + "use o pedido do porteiro".

**Testes:**
- lista de PCs (vazia, um selecionado, bloqueada);
- interruptor: liga e desliga com confirmação e chama o `PATCH`; erro volta o estado; desligado esconde a lista e o "Ver tela inteira";
- `iniciarPc` com e sem pedido;
- os modos geram os comandos certos, com coordenadas de 0 a 1 independentes do tamanho do canvas;
- `texto` agrupa e corta em 200;
- tecla fora da lista não sai;
- `mover` limitado;
- `pc-estado bloqueada` mostra o aviso;
- sinal só com visor visível;
- encerrar.

- [ ] Steps TDD (`npx jest -c apps/crm-web/jest.config.ts apps/crm-web/src/app/crm/tela`), build do crm-web.
- [ ] Commit `feat(crm): ver e controlar a tela inteira do PC da portaria`.

### Task 8: Console — texto da chave do síndico

**Files:** `apps/portaria-web/src/app/configuracoes/configuracoes-page.component.html:213` e o texto de apoio logo abaixo (+spec, se o texto for testado).

- O título continua "Permitir que a Prestare acesse a tela sem pedir".
- O apoio passa a dizer que vale **para o console e para o computador da portaria**: sempre com faixa e botão Encerrar no Windows, e tudo na auditoria.
- Desligado, a Prestare só entra quando o porteiro pede pelo chat "Pedir ajuda".

- [ ] Commit `fix(configuracoes): chave do síndico cita também a tela do computador`.

### Task 9: Verificação, publicação da API, release do agente e bancada no Boa Vista

- [ ] Verificação completa:
  - tsc e jest de api, crm e console;
  - build dos três;
  - `npm test` do agente;
  - `npm run build:exe` em Windows: gera `click-agent.exe`, `.sha256` e o asset embutido;
  - `click-agent.exe --tela` sem agente rodando não abre janela nem derruba nada.
- [ ] Revisão final do branch com o Review Focus. Atenção à Task 5 (privilégio SYSTEM) e à Task 4 (entrada).
- [ ] **SQL antes do push:** aplicar `prisma/sql/2026-12-16-tela-pc-liberada.sql` no RDS pelo CloudShell + `tunel.sh`, conferindo a conta 850401152034. Conferir com `SHOW COLUMNS FROM Condominios LIKE 'tela_pc_liberada'` (TINYINT, NOT NULL, padrão 0) e com `SELECT COUNT(*) FROM Condominios WHERE tela_pc_liberada=1` → 0.
- [ ] **API primeiro:** push em main e master e `deploy-api.yml` até "Verify deployed version" verde. Agente antigo segue igual: sem a capacidade `tela`, sem campo e sem lista.
- [ ] **Só depois, o release do agente:**
  - subir `AGENT_VERSION` em `src/versao.js` (`2026.12.<dia>`);
  - `npm run build:exe`;
  - `gh release create agent-v<versão> click-agent.exe click-agent.exe.sha256 --latest`.
  - O interruptor (D9) limita a instalação do ajudante aos condomínios liberados, mas o exe novo vai a todos pela auto-atualização. Por isso o caminho SYSTEM da Task 5 tem que estar inerte em condomínio não liberado (nenhum `schtasks` nem `icacls`). Conferir isso num agente de condomínio não liberado pelo `agente.registros`.
- [ ] **No dia da bancada:** a operadora liga "Tela inteira do computador" do Boa Vista no CRM e confere a linha na auditoria do condomínio.
- [ ] **Bancada no PC do Boa Vista (precisa do dono no local, com alguém logado no Windows):**
  1. depois da auto-atualização (ou "Atualizar agora"), conferir pelo `agente.registros`: a pasta `tela\` com a ACL certa, a tarefa `PrestareTela` criada e o `schtasks /Run` subindo o ajudante na sessão aberta (D1). Se não subir, fazer logoff e logon;
  2. no CRM, a aba Suporte lista o PC com máquina e usuário;
  3. "Ver tela inteira": a faixa aparece **antes** da primeira imagem no CRM; a imagem fica nítida a 125% e 150% de escala do Windows; clique e duplo-clique caem no lugar certo; digitação com acento ("ação") e Ctrl+C/Ctrl+V dentro do PC; rolar; destacar;
  4. Encerrar na faixa: some a imagem no CRM, a auditoria tem o fim por "encerrada no computador" e o chat avisa;
  5. Win+L no meio: aviso "tela bloqueada", nenhum quadro; desbloquear, e volta;
  6. abrir algo que pede UAC: o CRM vê "bloqueada" e não consegue clicar no Sim;
  7. desligar a chave do síndico com sessão da Prestare aberta: encerra e a faixa some. Abrir outra sessão e desligar o interruptor "Tela inteira do computador" no CRM: encerra, a faixa some e a lista de PCs fica vazia. Religar ao fim, se o dono quiser manter o Boa Vista liberado;
  8. tirar o cabo de rede com controle ligado: a faixa continua com Encerrar funcionando e a API encerra em 30 s;
  9. medir banda (quadros/s e KB/s no CRM) e CPU do ajudante ocioso e em sessão. Anotar no relatório;
  10. Defender e o antivírus do PC: conferir que nada foi bloqueado ou posto em quarentena (`prestare-tela.exe`, `click-agent-tela.exe`).
  - **Não clicar** em liberar portão nem em cadastro real durante a bancada.
- [ ] Relatório `docs/operacao/controle-remoto-pc-2026-12-<dia>.md` (o que funcionou, medidas, desvios) e memória do projeto.

---

## Mudanças durante a execução (16/12)

O que mudou em relação às Tasks acima, nas ondas de correção das revisões. O código e os testes são a referência.

1. **`tela\api.txt` e a porta relida.** O agente (SYSTEM) grava `tela\api.txt` com a `API_URL` do `.env` ao lado do `porta.txt`, e regrava se a URL mudar. O ajudante lê o `api.txt` a cada `iniciar`, recusa início com URL diferente (ou sem o arquivo) e conecta sempre na URL do arquivo, nunca na do canal local. A porta do canal é relida do `porta.txt` a cada religação.
2. **Atalho Ctrl+Shift+F12.** `RegisterHotKey` (MOD_NOREPEAT) na faixa; o `WM_HOTKEY` chama o mesmo Encerrar do botão. A faixa só cita o atalho quando o registro funcionou.
3. **Prioridade da entrada local (≈ 1 s).** Ganchos `WH_MOUSE_LL`/`WH_KEYBOARD_LL` no thread da UI anotam o último evento físico (sem o bit INJECTED). mover, clicar e rolar caem com mouse ou teclado físico há menos de 1 s; tecla e texto, com teclado físico há menos de 1 s. Cada descarte vira `{t:'local'}` ao Node (≤ 1/s), que repassa à operadora como `tela:pc-estado {local:true}`; o visor mostra "O porteiro está usando o mouse/teclado; seus comandos esperam ele parar." por 2 s. O CRM manda `mover` só com botão apertado (arrastar), no máximo a cada 100 ms.
4. **A auditoria bloqueia o comando.** clicar, tecla, texto, destacar e o rolar que cai na janela de 10 s usam `registrarObrigatorio`: sem registro, o comando não vai ao PC e a operadora recebe "auditoria indisponível: comando não enviado". O `mover` não é auditado e passa.
5. **Faixa invisível ou minimizada encerra.** No tique de 1 s, faixa invisível, minimizada (`IsIconic`) ou `WS_EX_LAYERED` com alfa baixo (abaixo de 64, ou ilegível) → `PararCaptura` e `encerrar`. Visível, ela é recolocada no topo e ao centro do monitor principal (sem `SWP_NOMOVE`).
6. **403 com `codigo`.** Os 403 da tela trazem `codigo` estável (`tela_pc_nao_liberada`, `acesso_direto_desligado`) além da mensagem; o CRM decide pelo `codigo`.
7. **O visor abre em Controlar.** Ruling do controlador: na forma A o dono reclamou que o clique "só destacava" e aceitou controle total (Decisão do dono 2), por isso a D8 mudou. Se o servidor recusar o controle, o visor fica em Ver com o aviso. Faixa, auditoria, Encerrar e a prioridade local seguem.
8. **Combinações de teclas não são bloqueadas** (Win+L, Alt+F4 etc.), pelo controle total aceito. No Mac, Cmd vira Ctrl (Cmd+C/V viram Ctrl+C/V no PC).
9. **Arrastar não arrasta.** O contrato não tem apertar e soltar separados: o `mover` com botão apertado só leva o cursor; o clique sai inteiro no fim. Arrastar janelas ou selecionar com o mouse fica fora.
10. **Reconexão entre réplicas.** A réplica antiga que vê o socket velho cair, com a marca já dizendo "conectado por outro socket", não avisa "aguardando" nem abre a graça; no CRM, um quadro recebido troca "aguardando" por "conectado".
11. **Reabrir com o ajudante que nunca conectou.** `iniciar-pc` numa sessão já aberta, sem marcador do ajudante, põe o início de novo na fila do poll (token novo) em vez de esperar o tick de 90 s.

---

## Riscos e decisões registradas

- **Portão e atribuição (D8), aceito pelo dono:** com "Controlar", a operadora age como o usuário logado em qualquer programa, inclusive no que abre o portão. Mitigações: faixa, prioridade da entrada local, auditoria obrigatória com programa e janela clicada, chave do síndico e Encerrar. Sem bloqueio técnico.
- **Só o PC do agente:** a forma B mostra apenas a máquina onde o agente está instalado. O dono confirmou que no Boa Vista e nos próximos o agente roda no PC do porteiro. Condomínio que fuja disso não deve ser liberado no interruptor.
- **Antivírus:** captura de tela e `SendInput` vindos de exe sem assinatura podem ser marcados. A escolha de exe C# em vez de PowerShell reduz o risco, mas não zera (bancada, item 10). Assinar o código fica junto da pendência de assinatura do release (varredura de 24/11, Q2).
- **`schtasks /Run` com principal de grupo:** o comportamento nas sessões já abertas é verificado na bancada. Se falhar, o ajudante sobe no próximo logon.
- **Memória:** o ajudante ocioso é um Node (cerca de 40–60 MB) por usuário logado. Aceitável num PC de portaria; medido na bancada.
- **Banda:** com retângulo sujo e ritmo de 2–5 quadros/s, a expectativa é de 50–300 KB/s com a tela mudando e perto de zero parada. É medido na bancada. Se pesar, o próximo passo é mandar só os blocos sujos (vários retângulos).
- **Tela cheia exclusiva** (jogo ou vídeo DirectX) pode cobrir a faixa. O `TopMost` é reafirmado a cada 1 s. Registrado.
- **Só o monitor principal** (spec 3). Segundo monitor fica fora.

## Ordem de publicação

1. SQL `2026-12-16-tela-pc-liberada.sql` no RDS e conferido.
2. API: Tasks 1–3, com 7 e 8 no mesmo push. É compatível com o agente atual. Todos os condomínios começam com o interruptor desligado.
3. Release do agente: Tasks 4–6, inerte em condomínio não liberado.
4. Operadora liga o Boa Vista no CRM e faz a bancada com o dono.
5. Os outros condomínios são liberados um a um pela operadora, no CRM, sem deploy.

## Decisões do dono (16/12)

1. **O agente roda no mesmo PC do porteiro**, no Boa Vista e nos próximos condomínios. A forma B mostra esse PC.
2. **Controle total do PC aceito.** Com "Controlar" ligado, a operadora clica em qualquer programa. Ficam a faixa, a auditoria (com o programa e a janela de cada clique, obrigatória) e a chave do síndico; Encerrar sempre vence. Aplicado em D8, nas Global Constraints e na Task 3.
3. **Liberação um a um pelo CRM.** O interruptor "Tela inteira do computador" fica na aba Suporte do condomínio, sobre a coluna nova `Condominios.tela_pc_liberada TINYINT NOT NULL DEFAULT 0`. O SQL é idempotente e vai antes do push. Só a operadora da Prestare muda, com auditoria, e o Boa Vista é ligado no teste. Substitui a constante de piloto. Aplicado em D9, D10, Global Constraints, Review Focus 9 e nas Tasks 1, 2, 7 e 9.

Sem perguntas em aberto.
