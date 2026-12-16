# Ver e controlar o console do porteiro (forma A) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a operadora da Prestare vê ao vivo, no CRM, o console web de um porteiro. Ela pode destacar e controlar (clicar e digitar). O porteiro pode pedir pelo chat. A Prestare pode entrar direto, e o porteiro vê a faixa com o botão Encerrar. Tudo é auditado. O síndico pode desligar a entrada direta.

**Architecture:**
- Sessões novas em `apps/api/src/app/suporte-tela/`, com tabela `suporte_telas` e a coluna `Condominios.tela_acesso_direto`.
- O gateway socket.io que já existe ganha a sala `tela:<id>`, a presença dos consoles e a conexão do `crm_admin`.
- O console grava o DOM com `rrweb`: mascara os inputs, não manda vídeo nem canvas. Mostra a faixa e executa os comandos recebidos.
- O CRM conecta direto em `api.prestarecondominios.com.br` e reproduz a tela com o Replayer do `rrweb`.

**Tech Stack:** NestJS, Prisma (SQL manual no RDS), socket.io 4 com Redis adapter, Angular (portaria-web e crm-web) e `rrweb` (MIT).

**Spec:** `docs/superpowers/specs/2026-12-16-controle-remoto-tela-design.md`. Seções 2, 4, 6 e 8 são as que importam aqui; a forma B fica fora deste plano.

## Global Constraints

- **Regra de acesso (spec 2 e 8.6):**
  - O porteiro pode pedir sempre.
  - A Prestare entra direto só com `tela_acesso_direto=1`.
  - Nunca há acesso silencioso: a faixa aparece no console **antes** de qualquer dado sair.
  - Encerrar, do lado do porteiro, sempre vence.
  - Ver e controlar são coisas separadas. Controlar começa desligado e é ligado pela operadora; a faixa mostra "vendo" ou "controlando".
- **Limites:**
  - uma sessão `pedida`/`ativa` por console (socket ou aba);
  - pedido sem operadora expira em 15 min;
  - sem sinal do visor por 10 min, encerra;
  - teto de 60 min, renovável com "continuar".
- **Auditoria `SUPORTE_REMOTO`, módulo `suporte-tela`:** início (quem, origem, condomínio, console alvo), liga/desliga controle, cada comando de controle (tipo e alvo, nunca o texto digitado) e fim (motivo).
- **Chat:** quando há conversa, mensagens de sistema "A Prestare começou a ver sua tela" / "Sessão de tela encerrada".
- **Privacidade da captura:**
  - todo input mascarado, senha sempre;
  - `video`, `canvas` e elementos `[data-guia-livre]` e `[data-tela-bloqueado]` (câmera e interfone) bloqueados;
  - nada da gravação é salvo em banco ou log: é só repasse.
- **Isolamento:**
  - eventos de tela só circulam na sala `tela:<id>`;
  - só o console alvo e o `crm_admin` dono da sessão entram nela;
  - comando só é aceito vindo da operadora da sessão ativa com controle ligado.
- **Desempenho:**
  - lotes de 200 ms;
  - snapshot completo em pedaços de até 256 KB;
  - a gravação só roda com sessão `ativa`;
  - nada disso toca o caminho do portão.
- pt-BR simples, tema Prestare Dark, textos por interpolação.

## Review Focus

1. Operadora de uma sessão, ou outro `crm_admin`, tentando entrar na sala de outra sessão ou mandar comando: recusado.
2. Porteiro clica em Encerrar no meio do controle: a gravação para na hora, a operadora vê "encerrada" e nenhum comando atrasado é executado.
3. Chave do síndico desligada no meio de uma sessão iniciada pela Prestare: a sessão encerra. Pedido do porteiro continua funcionando.
4. F5 no console durante a sessão: reconecta, a faixa volta e um snapshot novo é enviado. Se o console não voltar em 30 s, a sessão encerra.
5. Campo de senha ou CPF digitado durante a sessão nunca aparece no replay.

---

### Task 1: Sessões de tela na API

**Files:**
- `prisma/sql/2026-12-16-suporte-tela.sql` (novo, idempotente):
  - tabela `suporte_telas` (spec 6), com FK `id_condominio` → `Condominios` `ON DELETE CASCADE` e índices `(id_condominio, status)`;
  - coluna `Condominios.tela_acesso_direto TINYINT NOT NULL DEFAULT 1`, com ADD COLUMN idempotente via `information_schema`, como no `2026-12-16-diagnostico.sql`.
- `schema.prisma`.
- `apps/api/src/app/suporte-tela/` com `suporte-tela.service.ts`, `.module.ts`, `.controller.ts` (console) e specs.
- `apps/api/src/app/crm/crm-suporte-tela.controller.ts` (+spec).

**Service (`SuporteTelaService`):**
- `pedirPeloConsole(idCondominio, quem, alvoSocketId, idConversa?)` → sessão `pedida`.
- `iniciarPelaPrestare(idCondominio, operador, alvoSocketId, idConversa?)`:
  - recusa 403 com "o síndico desligou o acesso direto" quando `tela_acesso_direto=0`;
  - cria a sessão já `ativa`.
- `abrirVisor(id, operador)`:
  - `pedida` → `ativa`, registrando a operadora;
  - outra operadora numa sessão ativa de outra pessoa → 409.
- `encerrar(id, por: 'porteiro'|'operadora'|'servidor', motivo)`: idempotente.
- `sinal(id, operador)`: guarda em memória/Redis o último sinal do visor.
- `ligarControle(id, operador, ligado)`.
- `continuar(id, operador)`: renova o teto.
- `tick()` a cada 30 s, com `executarComLock`: expira `pedida` com mais de 15 min, `ativa` sem sinal há 10 min e `ativa` acima do teto.
- Ao desligar a chave, o service encerra as sessões ativas cuja `origem` é `prestare`.
- Cada transição emite para a sala `tela:<id>` e para o console alvo (veja a Task 2) e grava auditoria e mensagem de sistema.

**REST do console** (`condominios/:id/suporte/tela`), só para porteiro ou síndico do condomínio, sempre no próprio socket:
- `POST pedir` com `{socketId, idConversa?}`;
- `POST :sid/encerrar`;
- `GET atual?socketId=`.

**REST do CRM** (`crm/suporte/tela`), sob `CrmAdminGuard`:
- `GET clientes/:id/consoles`: presença, vinda da Task 2;
- `POST clientes/:id/iniciar` com `{socketId, idConversa?}`;
- `POST :sid/visor`, `POST :sid/sinal`, `POST :sid/controle` com `{ligado}`, `POST :sid/continuar`, `POST :sid/encerrar`;
- `GET clientes/:id/sessoes`, que lista as pedidas e ativas e mostra os pedidos dos porteiros.

**Chave do síndico:** `PATCH condominios/:id/suporte/tela/acesso-direto` com `{ligado}`, só para o síndico, com auditoria. O `GET` volta junto no `atual`.

**Testes:** cada transição e expiração, as duas permissões, a chave desligada (403 e encerrar sessões ativas), outro condomínio (404) e outra operadora (409).

**Commit:** `feat(suporte-tela): sessões de tela do console (pedir, entrar, encerrar, chave do síndico)`.

### Task 2: Gateway — presença dos consoles, operadora no socket, sala da sessão

**Files:** `apps/api/src/app/realtime/realtime.gateway.ts` (+spec) e, se ficar grande, um arquivo novo `realtime/tela.gateway-parte.ts`.

**Handshake:**
- Aceita token com `role:'crm_admin'`, conferido como no `CrmAdminGuard`: assinatura e admin ativo no banco. Esse socket não entra em sala de condomínio.
- Ele só pode emitir `tela:entrar {sid}`. O gateway confere no service que a operadora é a dona da sessão ativa e então faz join em `tela:<sid>`.

**Presença:**
- O console emite `console:onde {rota}` ao conectar e a cada troca de rota.
- O gateway guarda por socket `{socketId, idCondominio, nome, tipo, rota, desde}` no Redis, com TTL renovado.
- `listarConsoles(idCondominio)` serve o REST da Task 1.

**Repasse:**
- `tela:eventos {sid, lote}`, do console para a operadora: só se o socket for o alvo da sessão `ativa`.
- `tela:snapshot {sid, parte, total, dados}`: em pedaços.
- `tela:comando {sid, tipo:'destacar'|'clicar'|'digitar'|'rolar', alvo, valor?}`, da operadora para o console: só com controle ligado, a não ser `destacar`, que vale em modo ver. Gera auditoria sem o valor.
- `tela:estado {sid, status, controle, operadora}`: do servidor para ambos.
- `maxHttpBufferSize` em 2 MB.
- Desconexão do console alvo dá 30 s de graça; depois o service encerra com `servidor/console_fechou`.

**Testes:**
- token do CRM entra só na sessão dela;
- outro admin é recusado;
- evento de socket que não é o alvo é descartado;
- comando sem controle ligado é recusado;
- desconexão e graça.

**Commit:** `feat(realtime): sala da sessão de tela, presença dos consoles e operadora do CRM`.

### Task 3: Console — faixa, captura e comandos

**Files:**
- `apps/portaria-web/src/app/ajuda/tela/`: `tela-suporte.service.ts` e `faixa-tela.component.ts` (+specs);
- `ajuda-painel.component.ts`, com o botão "Deixar o suporte ver a tela";
- `shell`, onde a faixa é montada;
- `shared/realtime.service.ts`, para emitir `console:onde`;
- `package.json`, com a dependência `rrweb` (versão estável, sem `alpha` se houver).

**Comportamento:**
- **Faixa fixa no topo, acima de tudo (z acima de 200):**
  - em `pedida`: "Aguardando o suporte da Prestare…";
  - em `ativa`: "Suporte da Prestare (<operadora>) está vendo/controlando esta tela";
  - sempre com o botão **Encerrar**.
- **Gravação:** começa só ao receber `tela:estado ativa` e com a faixa já na tela. Usa `maskAllInputs: true` e `blockSelector: 'video, canvas, [data-guia-livre], [data-tela-bloqueado]'`. Manda lotes de 200 ms e o snapshot em pedaços. Para em `encerrada`.
- **Comandos:**
  - `destacar`: círculo pulsando 3 s no ponto do nó.
  - `clicar`: `element.click()` no nó do mirror.
  - `digitar`: define `value` e dispara `input` e `change`.
  - `rolar`.
  - Comando para nó inexistente é ignorado.
  - Nunca navega para fora do domínio. Link externo é bloqueado.
- **F5:** o `GET atual?socketId=` retoma a sessão, já que o socket muda no F5. A sessão guarda também a sessionStorage com uma chave que o console reenvia. O builder decide o mecanismo, desde que a faixa volte e um snapshot novo seja enviado.

**Testes:**
- faixa aparece antes de gravar;
- Encerrar para a gravação;
- `maskAllInputs` e `blockSelector` estão passados;
- comandos chamam `click` e `input`;
- link externo é bloqueado.

**Commit:** `feat(ajuda): suporte vê e controla a tela do console (faixa, gravação, comandos)`.

### Task 4: CRM — consoles abertos, visor e controle

**Files:**
- `apps/crm-web/src/app/crm/tela/`: `tela-socket.service.ts` (conecta em `https://api.prestarecondominios.com.br`, com token do `crm_admin` e `transports: ['websocket','polling']`), `visor-tela.component.ts` e specs;
- `crm-atendimento.component.*`, com o botão "Ver tela" na conversa (console de quem abriu, se estiver aberto) e o aviso de pedido do porteiro;
- a aba Suporte do condomínio (`apps/crm-web/src/app/crm/cliente/...`, achar a aba Suporte), com a lista de consoles abertos e o botão "Ver tela".

**Visor:**
- Replayer do `rrweb` em modo ao vivo, num iframe sandbox.
- Barra com "Ver / Controlar", "Destacar", "Continuar (60 min)" e "Encerrar", mais o estado.
- Clique no modo ver é destacar; no modo controlar é clicar.
- Teclado no modo controlar vira `digitar` no nó focado.
- Manda sinal a cada 30 s enquanto o visor está visível (`document.visibilityState`).
- Fechar o visor não encerra a sessão: o servidor encerra por falta de sinal.
- Mostra "Acesso direto desligado pelo síndico" quando o `iniciar` volta 403.

**Testes:**
- lista de consoles;
- iniciar e abrir visor;
- os modos geram os comandos certos;
- sinal só com visor visível;
- encerrar;
- o 403 da chave.

**Commit:** `feat(crm): ver e controlar o console do porteiro`.

### Task 5: Chave do síndico no console

**Files:** `apps/portaria-web/src/app/configuracoes/...`: aba de configurações do síndico, achar onde ficam as configurações do condomínio.

- Interruptor "Permitir que a Prestare acesse a tela sem pedir", ligado por padrão e só para o síndico.
- Texto curto explicando a faixa e a auditoria.
- Usa o `PATCH` da Task 1.

**Testes:** só o síndico vê o interruptor; desligar chama o `PATCH`.

**Commit:** `feat(configuracoes): síndico liga/desliga o acesso direto da Prestare à tela`.

### Task 6: Verificação, SQL, publicação e teste em produção

- [ ] Rodar o `verifica.sh` e o build dos três apps.
- [ ] Revisão final do branch.
- [ ] Aplicar `2026-12-16-suporte-tela.sql` no RDS pelo CloudShell (conta 850401152034) e conferir.
- [ ] Push em main e master, e conferir o deploy.
- [ ] Teste no Boa Vista, com console e CRM em duas abas: ver, destacar, clicar num item do menu, digitar numa busca, Encerrar pelo porteiro, pedido pelo chat e chave do síndico.
- [ ] Relatório `docs/operacao/controle-remoto-console-2026-12-16.md` e memória.
