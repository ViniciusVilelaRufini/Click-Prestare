# Bancada: ver e controlar a tela inteira do PC da portaria (forma B do suporte remoto)

Roteiro para o dono, no Boa Vista. Ele cobre os 10 passos da Task 9 do plano
`docs/superpowers/plans/2026-12-16-controle-remoto-pc.md`, escritos em linguagem simples.

**O que está sendo testado:** a Prestare, pelo CRM, vê a tela do computador da portaria e mexe
no mouse e no teclado dele. No computador aparece uma faixa "Suporte da Prestare está vendo esta
tela" com o botão **Encerrar**. Tudo fica registrado na auditoria do condomínio.

**Quem participa:**
- **Você, no Boa Vista**, sentado no computador da portaria (o mesmo onde o agente da Prestare está instalado).
- **Quem opera o CRM** (você mesmo em outro aparelho, ou o Claude com o CRM aberto). Neste roteiro, "CRM" é essa pessoa.

**Tempo total:** cerca de 1 hora (15 min de preparação e 45 min de testes).

**Regra de ouro durante todo o teste:** ninguém clica em "liberar portão", em "abrir porta" nem em
cadastro de morador de verdade. Se precisar de algo para clicar, use o Bloco de Notas.

---

## Antes de ir (pré-requisitos)

| # | O que precisa estar pronto | Como saber que está |
|---|---|---|
| 1 | **AWS ligada** (API, banco e voz), seguindo `docs/operacao/ao-religar-aws.md` | O console abre e faz login normalmente |
| 2 | **Agente do Boa Vista atualizado** para `2026.12.16` ou mais novo | Console > Terminais: a versão do agente aparece sem aviso de atualização. Se aparecer, clicar em "Atualizar agora" e esperar uns 5 min |
| 3 | **Interruptor ligado no CRM:** aba Suporte do Boa Vista > "Tela inteira do computador" = ligado | O CRM mostra o interruptor ligado e a auditoria do Boa Vista ganha uma linha dizendo quem ligou |
| 4 | **Chave do síndico ligada:** console do Boa Vista > Configurações > acesso direto do suporte = permitido | Está marcado como permitido (é o padrão) |
| 5 | **Alguém logado no Windows** do PC da portaria (não pode estar na tela de senha) | A área de trabalho aparece |
| 6 | Um papel para anotar ou o celular aberto nas Notas | — |

Se o item 2 ou o 3 falhar, pare e avise: sem eles o teste não começa.

---

## Os testes

Para cada passo: o que fazer, o que você deve ver e o que anotar se der errado.
Se um passo falhar, anote e siga para o próximo. Só pare tudo se o computador travar.

### Passo 1: o computador ficou pronto? (10 min)

- **O que fazer:** nada no PC. O CRM confere, pelos registros do agente, se a pasta `tela`, a tarefa `PrestareTela` e o programa auxiliar subiram.
- **O que deve ver:** nada na tela do PC (o programa auxiliar fica escondido até alguém abrir a tela).
- **Se der errado:** o CRM vai pedir para você **sair do Windows e entrar de novo** (Iniciar > seu nome > Sair). Faça isso e avise. Anote: "precisou sair e entrar? sim/não".

### Passo 2: o PC aparece no CRM? (2 min)

- **O que fazer:** nada no PC. O CRM abre a aba Suporte do Boa Vista.
- **O que deve ver (no CRM):** o computador da portaria na lista, com o nome da máquina e o nome do usuário do Windows.
- **Se der errado:** anote "lista vazia" e o horário.

### Passo 3: ver e controlar (15 min)

- **O que fazer:** o CRM clica em "Ver tela inteira". Você observa. Depois abra o Bloco de Notas e deixe o CRM mexer.
- **O que deve ver:**
  1. A **faixa** "Suporte da Prestare está vendo esta tela" aparece no seu monitor **antes** de o CRM ver qualquer imagem.
  2. O CRM vê sua tela nítida. Se der, troque a escala do Windows para 125% e depois 150% (Configurações > Tela > Escala) e veja se continua nítida e se o clique cai no lugar certo.
  3. O CRM clica e dá duplo clique em ícones e acerta o lugar.
  4. O CRM digita no Bloco de Notas a palavra **"ação"** (com acento) e ela aparece certa.
  5. O CRM copia e cola um texto dentro do Bloco de Notas (Ctrl+C e Ctrl+V).
  6. O CRM rola uma página para baixo e para cima.
  7. **Teste da sua prioridade:** mexa o seu mouse enquanto o CRM tenta clicar. O seu mouse deve ganhar, e o CRM vê o aviso "O porteiro está usando o mouse/teclado".
- **O que anotar se der errado:** qual item (1 a 7) falhou, a escala do Windows na hora e, se der, uma foto do monitor com o celular.

### Passo 4: o botão Encerrar (3 min)

- **O que fazer:** clique em **Encerrar** na faixa.
- **O que deve ver:** a faixa some. O CRM perde a imagem e o chat do suporte avisa que você encerrou. A auditoria do Boa Vista mostra "encerrada no computador".
- **Extra:** o CRM abre de novo, e você aperta **Ctrl+Shift+F12**. Tem que encerrar igual.
- **Se der errado:** anote se a faixa sumiu, mas o CRM continuou vendo (isto é **grave**, avise na hora).

### Passo 5: bloquear o Windows no meio (3 min)

- **O que fazer:** com o CRM vendo, aperte **Windows+L** (bloqueia o PC). Espere 10 s e desbloqueie com a sua senha.
- **O que deve ver:** enquanto está bloqueado, o CRM vê o aviso "tela bloqueada" e nenhuma imagem. Depois que você desbloqueia, a imagem volta.
- **Se der errado:** anote se o CRM viu a tela de senha (não deveria).

### Passo 6: janela de permissão do Windows (3 min)

- **O que fazer:** abra algo que pede "Deseja permitir que este aplicativo faça alterações?" (por exemplo, clicar com o botão direito no Bloco de Notas > Executar como administrador).
- **O que deve ver:** o CRM vê "bloqueada" e **não consegue** clicar no "Sim". Clique em "Não" você mesmo.
- **Se der errado:** anote se o CRM conseguiu clicar no "Sim" (é grave).

### Passo 7: desligar pelo síndico e pelo CRM (7 min)

- **Parte A:** com o CRM vendo a tela, no console do Boa Vista (pode ser no próprio PC), vá em Configurações e **desligue** o acesso direto do suporte.
  - **O que deve ver:** a sessão encerra e a faixa some.
- **Parte B:** religue a chave do síndico. O CRM abre outra sessão e depois **desliga** o interruptor "Tela inteira do computador" na aba Suporte.
  - **O que deve ver:** a sessão encerra, a faixa some e a lista de PCs no CRM fica vazia.
- **No fim:** decida se o Boa Vista fica liberado. Se sim, o CRM religa o interruptor.
- **Se der errado:** anote qual parte não encerrou e quanto tempo levou.

### Passo 8: cair a internet no meio (5 min)

- **O que fazer:** com o CRM controlando, **tire o cabo de rede** do PC (ou desligue o Wi-Fi). Conte 30 s e reconecte.
- **O que deve ver:** a faixa continua na tela e o Encerrar funciona mesmo sem internet. Em até 30 s o CRM mostra que a sessão caiu.
- **Se der errado:** anote se a faixa sumiu sozinha ou travou.

### Passo 9: medir o peso (5 min)

- **O que fazer:** o CRM anota quadros por segundo e KB/s que aparecem no visor, com a tela parada e com você mexendo numa janela. No PC, abra o Gerenciador de Tarefas (Ctrl+Shift+Esc) e veja a CPU e a memória do `click-agent-tela` e do `prestare-tela`, sem ninguém vendo e com o CRM vendo.
- **O que anotar:** os quatro números (KB/s parado, KB/s mexendo, CPU parado, CPU em sessão) e a memória.
- **Referência:** espera-se de 50 a 300 KB/s com a tela mudando, quase zero parada, e de 40 a 60 MB de memória.

### Passo 10: antivírus (3 min)

- **O que fazer:** abra Segurança do Windows > Proteção contra vírus e ameaças > Histórico de proteção. Se o PC tiver outro antivírus, abra o histórico dele também.
- **O que deve ver:** nada bloqueado ou em quarentena com o nome `prestare-tela.exe` ou `click-agent-tela.exe`.
- **Se der errado:** tire uma foto da tela do aviso.

---

## Depois da bancada

- Mande as anotações (pode ser foto do papel). O Claude escreve o relatório
  `docs/operacao/controle-remoto-pc-2026-12-<dia>.md` com o que funcionou, as medidas e o que precisa corrigir.
- O que já se sabe e **não é defeito**: arrastar janelas com o mouse pelo CRM não funciona (o clique sai
  inteiro no fim); **Windows+D** minimiza tudo, a faixa junto, e isso encerra a sessão; só o monitor principal aparece.
- Se ficar decidido manter o Boa Vista liberado, deixe o interruptor ligado. Os próximos condomínios são liberados um a um pelo CRM, sem publicar nada.
