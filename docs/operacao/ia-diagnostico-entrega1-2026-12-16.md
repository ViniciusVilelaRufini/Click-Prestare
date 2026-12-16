# IA que entende e resolve — Entrega 1 (16/12/2026)

Design: `docs/superpowers/specs/2026-12-15-ia-diagnostico-resolucao-design.md`.
Plano: `docs/superpowers/plans/2026-12-16-ia-diagnostico-entrega1.md`.
Publicado em main e master no commit `0ea06361`. O SQL `prisma/sql/2026-12-16-diagnostico.sql` foi aplicado no RDS antes do push, conferindo:
- a conta 850401152034;
- as tabelas novas e a FK `fk_diagexec_cond`;
- as colunas novas em `suporte_conversas`;
- as 5 conversas existentes, que continuam intactas.

## O que entrou

- **Motor de diagnóstico** (`apps/api/src/app/diagnostico/`):
  - roda uma ficha para um alvo, grava a execução e emite ids de correção válidos por 15 min;
  - aplica a autonomia no código e audita `SUPORTE_IA`.
  - A IA só aplica `sozinha`. O botão (`confirmar`) exige porteiro, síndico ou operadora. `soSindico` exige síndico ou operadora.
  - As execuções ficam guardadas por 180 dias. A FK com o condomínio apaga junto quando o condomínio é excluído. O banco guarda verificações sem o `detalhe` técnico.
- **Ficha Pessoa:** cobre morador, dependente, visitante, pessoa e prestador/funcionário.
  - **O que verifica:**
    - cadastro, idade e termo do responsável, consentimento de biometria;
    - foto: qualidade pelo Rekognition sa-east-1, com cache por hash;
    - gravação no facial e aparelhos online;
    - tentativas no portão e visita/dias/validade;
    - bloqueio.
  - **Correções:**
    - regravar rosto (sozinha);
    - foto no balcão, renovar visita e ajustar dias (passo a passo);
    - escalar.
  - Sem consentimento, não avalia a foto e não oferece regravar.
- **Ficha Aparelhos:** cobre agente (online, versão, fila, atualização) e cada aparelho (online, relógio, último erro).
  - **Correções:**
    - sozinha: atualizar agente, acertar relógio, conferir cadastros;
    - com botão: reiniciar facial, reiniciar agente;
    - escalar.
  - Abrir porta nunca entra.
- **IA:**
  - ferramentas `buscar` (até 5 candidatos; nome por prefixo de palavra), `diagnosticar` e `corrigir`;
  - turno de diagnóstico com até 45 s e 7 voltas;
  - mensagem `diagnostico` no chat;
  - o resgate grava o diagnóstico mesmo se o turno falhar;
  - para no meio se a conversa for arquivada;
  - pode citar nome e unidade de quem diagnostica.
- **Console:**
  - mensagem com ✓ ✗ ! —, com os problemas primeiro e "ver todas (N)";
  - botões de confirmação, "Mostrar na tela" e "Resolveu?";
  - estado certo depois do F5;
  - "Verificando…".
- **CRM:** a mesma mensagem na aba Atendimento, com o detalhe técnico, e a operadora confirma os botões.
- **Chat (pedido do dono):**
  - menu ⋯ com Nova conversa, Arquivar, Limpar tela (só a tela; a Prestare mantém o histórico) e Arquivadas (N);
  - leitura só das arquivadas;
  - CRM com o selo "Arquivada pela portaria";
  - console antigo aberto há dias continua funcionando: `GET /atual` mantém o formato antigo sem `?com_arquivadas=1`.

## Verificação antes do push

- API: 10.578 testes passaram. A única falha, que já existia, é `relatorios.exportacao-rastro.spec.ts` (`assertOperadorCom` no moradores.controller).
- Console: 3.096 testes. CRM: 151 testes. Agente: build ok.
- Os três builds saíram. A API sobe com 674 rotas.
- Revisão por tarefa, revisão final do branch e re-revisão da onda de correção: 16/16 resolvidos.

## Decisões tomadas na execução (o dono pode mudar)

1. "Conferir cadastros" do facial fica como `sozinha`, como no design 4.2: só leva o aparelho ao estado já decidido. Se errado, é trocar uma palavra para `confirmar`.
2. Para funcionário da tela Funcionários (`Prestadores_servico`), validade vencida vira "chame um atendente", porque essa tela não tem campo de término. Dias de acesso vão pelo passo a passo "Editar funcionário".
3. Passo a passo de tela só do síndico nunca é oferecido ao porteiro: ele vê "o síndico faz isso".
4. `buscar` manda ao modelo nome e unidade de até 5 candidatos. O porteiro já vê esses dados na tela.
5. O "não identificado" no facial só sugere regravar se a pessoa não teve nenhuma liberação nas últimas 24 h e o rosto foi gravado há mais de 10 min.

## Pendências menores (não bloqueiam)

- Enviar mensagem e arquivar ao mesmo tempo pode somar 1 a mais em "Arquivadas (N)" até recarregar.
- Teto de respostas da IA por pessoa por dia: hoje "Nova conversa" zera o limite de 30.
- Cache de foto sem versão: se o critério do avaliador mudar, as notas antigas valem até apagar o cache.
- Histórico do morador limitado a 100 eventos.
- PIN na busca não confere `liberado`.
- Visitante da tabela antiga com `PESSOAS_MIGRATION_ENABLED` fica sem "regravar" e sem aviso do porquê.

## Não testado em produção (precisa do dono)

Botões que chegam a alguém ou tiram aparelho do ar: reiniciar facial e reiniciar agente. As correções `sozinha` (regravar rosto, acertar relógio, conferir cadastros, atualizar agente) só rodam quando a IA decide.

## Próximas entregas (design, seção 6)

2. Ficha de PIN/convite, ficha de encomenda/delivery e ficha de login do porteiro (destravar).
3. Ficha de conta do app (push de teste), ficha de interfone e pedir foto nova pelo app.
4. Avisos sem ninguém pedir: foto conferida na hora, painel Saúde do condomínio, varredura e chamado automático diagnosticado.
5. Placar no CRM e "voltou em 7 dias".

## Teste em produção (16/12, Boa Vista, console do porteiro João Junior + CRM)

- Menu ⋯ do chat: "Nova conversa" arquivou a conversa antiga ("Conversa arquivada pela portaria"); o CRM mostra o selo "Arquivada pela portaria".
- "O facial e o computador da portaria estão funcionando?" → ficha Aparelhos real: 7 ✓ (agente online na versão 2026.12.15.3, fila vazia, facial principal online, relógio certo, sem erro). "Resolveu? Sim" gravado e mostrado no CRM.
- "O visitante Vinícius Vilela não consegue entrar" → expôs 2 bugs, corrigidos e publicados na mesma noite:
  1. `buscar` com tipo "visitante" ignorava a tabela nova `pessoas` (e3c7845e);
  2. a IA trocava o tipo do candidato ("visitante" com id de pessoa) e a ficha não achava (688de426 — a ferramenta usa o tipo do candidato e a ficha procura em pessoas no mesmo condomínio).
  Depois das correções: diagnóstico certo — a última visita teve a saída registrada, o rosto foi retirado dos faciais; ofereceu o passo a passo "Nova visita" ("Mostrar na tela"), problemas primeiro, "ver todas (8)".
- Nenhum botão que chega a morador ou reinicia aparelho foi clicado.
