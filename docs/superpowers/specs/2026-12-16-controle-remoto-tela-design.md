# Ver e controlar a tela do porteiro: console web e tela inteira

- **Data:** 16/12/2026
- **Status:** abordagens e regra de acesso aprovadas pelo dono em 16/12 ("eu gostei desses dois", "seguir para o plano").
- **Projeto:** é o "projeto 2" do suporte remoto (`2026-12-15-suporte-remoto-agente-design.md`, não objetivos).

## 1. Intenção

O suporte da Prestare precisa enxergar e mexer no que o porteiro está vendo, sem ir ao local e sem programa de terceiros. O dono recusou RustDesk, AnyDesk e Chrome Remote porque quer "algo meu". São duas formas:

- **A. Console web.** Mostra só o sistema da Prestare, ao vivo, no CRM. A operadora vê a mesma tela, destaca e clica. Não instala nada.
- **B. Tela inteira do computador.** Passa pelo agente local. Mostra tudo, inclusive Windows, impressora e outros programas.

## 2. Regra de acesso (decisão do dono, 16/12)

- **O porteiro pode pedir.** No chat "Pedir ajuda" há o botão "Deixar o suporte ver a tela". A sessão já sai liberada.
- **A Prestare pode entrar direto, sem esperar aceite.** O botão fica na conversa do Atendimento e no condomínio, no CRM.
  - Na tela do porteiro aparece **na hora** a faixa fixa "Suporte da Prestare está vendo esta tela", com o nome da operadora e o botão **Encerrar**.
  - Na forma B, a faixa é uma janela sempre por cima.
- **Encerrar sempre vence.** Também encerra por inatividade (10 min sem a operadora agir) e pelo teto de 60 min por sessão.
- **Auditoria.** Toda sessão (início, quem, condomínio, forma, fim, motivo do fim) e todo comando de controle vão para a auditoria do condomínio (`SUPORTE_REMOTO`), que o síndico vê.
- **Chave do síndico.** Em Configurações do condomínio existe "Permitir que a Prestare acesse a tela sem pedir", ligada por padrão. Desligada, a Prestare só entra quando o porteiro pede.
- **Nunca acesso silencioso.**
- **Controle é separado de ver.** Ver é o padrão. Clicar e digitar exigem que a operadora ligue "Controlar". A faixa mostra "vendo" ou "controlando".

## 3. Objetivos e não objetivos

**Objetivos:**
- A operadora vê o console ao vivo, com atraso menor que 1 s, e pode destacar um ponto, clicar e digitar.
- A operadora vê a tela inteira do Windows a cerca de 2–5 quadros por segundo e pode clicar e digitar.
- A sessão começa e termina pelo chat ou pelo CRM, com faixa, Encerrar e auditoria.

**Não objetivos:**
- Áudio.
- Transferência de arquivos.
- Ver mais de um monitor ao mesmo tempo: a forma B mostra o monitor principal.
- Gravar a sessão em vídeo.
- Acesso ao computador sem ninguém logado no Windows: a forma B depende da sessão do usuário.
- Tela de bloqueio e janelas de administrador (UAC). A forma B não enxerga a área segura do Windows.

**Anti-objetivos:**
- Ver ou capturar senhas digitadas. Na forma A, campos de senha são sempre mascarados. Na forma B, a operadora vê a tela, por isso a faixa é obrigatória.
- Qualquer caminho que abra porta ou portão por fora das regras do sistema.

## 4. Forma A: console web (co-navegação)

- **Captura no console.** Biblioteca **rrweb** (MIT, padrão de mercado para replay de DOM). Grava a árvore da página e as mudanças.
  - Todos os inputs mascarados, menos os marcados com `data-suporte-visivel`, e senhas sempre mascaradas.
  - Imagens de câmera e vídeo (facial, interfone) não são transmitidas: placeholder "vídeo ao vivo".
  - Canvas fora.
- **Transporte.** O socket.io que já existe (`realtime.gateway.ts`, rooms por condomínio e porteiro, Redis adapter).
  - Sala nova por sessão: `tela:<idSessao>`.
  - Eventos em lotes a cada 200 ms.
  - O snapshot completo vai em pedaços de até 256 KB, porque o limite de mensagem do socket.io é 1 MB.
- **O CRM passa a conectar no socket** só para a sessão de tela, com token do `crm_admin` validado no gateway. Hoje o CRM não usa socket.
- **Replay no CRM.** `rrweb` Replayer num iframe isolado, ao vivo.
- **Destacar.** O clique da operadora em modo "ver" vira um círculo pulsando por 3 s na tela do porteiro.
- **Controle.**
  - No modo "Controlar", o clique da operadora vira um comando para o nó (id do mirror do rrweb). O console executa `click()` e foco no elemento real.
  - Digitação vira `input` com o valor, disparando os eventos do Angular.
  - Só dentro do console. Não navega para fora do domínio.
  - Ações que já têm confirmação no sistema continuam pedindo confirmação, e a operadora clica nela pelo replay.
- **Rota.** A sessão sobrevive à troca de tela do console. O F5 reconecta e manda um snapshot novo.

## 5. Forma B: tela inteira pelo agente

- **Por que não o agente direto.** O agente roda como tarefa SYSTEM (sessão 0) e não enxerga a área de trabalho. Por isso há o **ajudante de tela**: um processo na sessão do usuário logado.
- **Como o ajudante sobe.** O instalador do agente registra uma tarefa agendada "ao fazer logon de qualquer usuário" que roda `click-agent.exe --tela` no contexto do usuário. Ele fica ocioso até receber pedido.
- **Captura e controle sem módulo nativo do Node.** O ajudante usa o .NET do Windows (PowerShell 5.1 e `Add-Type` C#, presentes no Windows 10 e 11), conduzido pelo próprio exe do agente:
  - captura do monitor principal com `Graphics.CopyFromScreen`, em JPEG qualidade 50–60, largura máxima 1280;
  - quadros só quando a imagem muda (hash por blocos), de 2 a 5 quadros por segundo;
  - controle com `SendInput` (mouse e teclado).
  - O builder escolhe se esse script é um `.ps1` embutido ou um pequeno exe C# compilado no build do agente. O requisito é não depender de nada instalado além do Windows.
- **Transporte.** O ajudante abre um WebSocket de saída para a API (`wss://api.../tela-agente`) com token curto emitido pela API ao criar a sessão. Esse token é entregue ao ajudante pelo agente, via a fila de suporte do poll que já existe.
- **CRM.** Visor de imagem com a mesma barra da forma A.
- **Faixa.** Janela pequena sempre por cima no canto da tela, com "Suporte da Prestare está vendo / controlando esta tela", o nome da operadora e "Encerrar".
- **Capacidade.** O agente declara a capacidade `tela`. Só aparece o botão no CRM para agente com essa capacidade, ajudante ativo e alguém logado.

## 6. Sessão (comum às duas formas)

- **Tabela nova `suporte_telas`:**
  - `id`, `id_condominio`, `forma` (`console` | `pc`), `origem` (`porteiro` | `prestare`);
  - `id_conversa?`, `alvo`: porteiro ou funcionário logado no console (forma A) ou o PC (forma B);
  - `operador_id`, `operador_nome`, `status` (`pedida` | `ativa` | `encerrada`);
  - `controle` (0/1), `inicio`, `fim`, `motivo_fim`.
- **Limites.**
  - Uma sessão ativa por alvo.
  - A forma A só existe se aquele console estiver aberto, com presença no socket.
  - Inatividade de 10 min e teto de 60 min.
- **Encerrar.** Pelo porteiro (faixa), pela operadora ou pelo servidor, por teto, desconexão de mais de 30 s ou chave do síndico desligada no meio.
- **Mensagens de sistema no chat**, quando houver conversa: "A Prestare começou a ver sua tela" e "Sessão de tela encerrada".

## 7. Ordem de entrega

1. **Forma A:** console web com sessão, faixa, CRM, controle e chave do síndico.
2. **Forma B:** ajudante de tela, instalador, capacidade, visor e controle. Exige release do agente e teste em bancada no PC do Boa Vista.

## 8. Decisões da revisão (minhas; o dono pode mudar)

1. **O que a operadora vê na forma A.**
   - É a mesma tela que o porteiro vê, sem esconder nomes, tabelas e fotos de cadastro.
   - Ficam mascarados os inputs (sempre as senhas) e não vão o vídeo ao vivo e o canvas.
   - É coerente com a forma B, que mostra a tela inteira. A transparência vem da faixa, da auditoria e da chave do síndico (regra da seção 2).
   - Se o dono quiser, um passo futuro mascara CPF e telefone em listas.
2. **Alvo da forma A.**
   - O CRM lista os consoles abertos naquele condomínio, pela presença no socket: nome de quem está logado, tela atual e "aberto há X min". A operadora escolhe um.
   - O pedido do porteiro fica amarrado ao console (socket ou aba) que pediu.
3. **`pedida` × `ativa`.**
   - `pedida` significa que o porteiro pediu e a sessão espera a operadora. A faixa mostra "Aguardando o suporte da Prestare…" e há o Encerrar.
   - A captura só começa quando a operadora abre o visor (`ativa`). A faixa passa para "está vendo".
   - O pedido expira em 15 min sem operadora.
4. **Socket no CRM.**
   - O CRM conecta direto em `api.prestarecondominios.com.br`, porque o rewrite do Vercel não carrega WebSocket.
   - O gateway passa a aceitar o token do `crm_admin`, que entra só nas salas `tela:*` das sessões dele.
   - A 1ª tarefa do plano A prova isso em produção antes do resto. Se o WebSocket falhar, usa long-polling do socket.io, que é o padrão quando o upgrade falha.
5. **Qual PC na forma B.**
   - A operadora escolhe numa lista de PCs com ajudante ativo e alguém logado: nome do PC e usuário do Windows.
   - Quando o porteiro pede pela forma A e quer a tela inteira, a operadora escolhe o PC.
   - Se houver só um, ele vem selecionado.
6. **Chave do síndico.**
   - O porteiro pode pedir sempre. A chave só bloqueia a entrada direta da Prestare.
   - Fica numa coluna nova em `Condominios` (`tela_acesso_direto TINYINT DEFAULT 1`), com SQL no RDS antes do push.
7. **Inatividade.**
   - O visor da operadora envia sinal a cada 30 s enquanto está aberto e visível.
   - A sessão encerra 10 min depois de o visor fechar ou de os sinais pararem, sem contar o movimento do mouse. Continua valendo o teto de 60 min, renovável pela operadora com um clique ("continuar").

## 9. Fica para quem constrói

- Formato exato das mensagens do socket.
- Nomes de arquivos.
- Limites finos de quadros por segundo e tamanho.
- Visual da barra no CRM e da faixa, no tema Prestare Dark.
- Como o porteiro vê o pedido quando é a Prestare que entra: só a faixa, sem modal, conforme a seção 2.
