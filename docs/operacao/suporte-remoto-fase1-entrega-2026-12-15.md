# Suporte remoto — Fase 1 (1A painel + 1B Pedir ajuda): entrega de 15/12/2026

Publicado em produção em 15/12 (commit 05e05d32 em main e master; deploy da API verde com "Verify deployed
version"; agente `agent-v2026.12.15` como latest). SQL aplicado no RDS antes do push: `suporte_pedidos`,
`suporte_conversas` (com `causa`/`como_resolveu`), `suporte_mensagens`.

Spec: `docs/superpowers/specs/2026-12-15-suporte-remoto-agente-design.md`. Planos: `docs/superpowers/plans/2026-12-15-suporte-remoto-fase1a-painel.md`
e `...-fase1b-pedir-ajuda.md`.

## Testado em produção (Playwright, Boa Vista, 15/12 ~17h)

- Console (porteiro João Junior): botão Ajuda → mensagem → chegou no CRM (aba Atendimento, selo, contexto
  da abertura com versão/navegador/erros) → Assumir → resposta chegou ao console em tempo real → Resolver
  com causa "Outro" + como foi resolvido → console mostrou "Atendimento encerrado" na hora.
- Auditoria: 5 linhas `SUPORTE_REMOTO` com frases legíveis; **0 linhas com texto do chat**.
- Aba Suporte (CRM): estado do agente e do facial; Ping ✔; Atualizar ✔ (agente subiu de 2026.12.13.5 para
  2026.12.15 em ~1 min); Ver registros ✔ (500 linhas do arquivo, 0 token/senha/CPF/base64, 57 máscaras);
  Ver fila ✔ (0 pendentes); Procurar aparelhos ✔ (achou o SS 3530).
- Regressão: Ocorrências do console e Chamados do CRM normais (inclusive chamados automáticos de facial offline).
- Não testado em produção (ações com efeito físico ou de serviço): Abrir porta de teste, Reiniciar agente, Foto.

## Achado real durante o teste

- PC do agente do Boa Vista com **relógio 22 s atrasado** (o agente avisa: ativar a sincronização de horário do Windows).

## Polimento de tela visto em produção (não bloqueia)

1. Console: "Mensagem enviada — o suporte da Prestare vai responder aqui" continua abaixo da resposta da operadora.
2. Aba Suporte: resultado do Ping repete a frase ("Aparelho respondeu. Aparelho respondeu normalmente.").
3. Aba Suporte: resultado de "Atualizar" aparece como `null`.
4. Aba Suporte: resultado de "Procurar aparelhos" aparece como JSON cru (mostrar lista: IP, modelo, nº de série).
5. Selo do menu Atendimento só atualiza a cada 30 s.

## Pendências menores registradas nas revisões (não bloqueiam)

- `rede.procurar` só conclui com a aba aberta; pedido expirado não é auditado; teste da retenção não prova o tick horário.
- `enviar()` do console sem guarda de resposta atrasada após troca direta de sessão (síndico trocando condomínio).
- Ação no CRM pode atualizar a tela com até ~3 s de atraso se o poll do mesmo detalhe estiver em voo.
- Abertura de porta que **lança** exceção em `abrirDispositivoInterno` não é marcada como incerta (a função documenta que nunca lança).
- `agent/harness/run.js` desatualizado (capacidades antigas, sem campo `suporte`).
- Teto de 5 min do reinício do agente sem timer de reserva (o atualizador tem); buffer de registros em memória ≤ 5000×2 KB.
- Testes instáveis sob carga já existentes: `relatorios.exportacao-rastro.spec.ts` (falha também no origin/main: `assertOperadorCom`), `assembleias-page.ata-arquivo.spec.ts` (passa isolado).

## Decisões tomadas durante a execução (para o dono conferir)

1. Gate do canal de agente pela **capacidade `suporte`** declarada no poll (não pela versão da telemetria) — vale no primeiro poll.
2. `SuporteService.obterAtualizado` conclui `rede.procurar` quando a descoberta chega (consulta da aba).
3. Saneador dos registros mascara token atual, token anterior da rotação, senhas dos aparelhos, qualquer hex de 64 caracteres, Authorization/Digest, base64 longo e CPF/telefone de 11 dígitos.
4. "Máx. 1 pedido em curso" e "uma conversa aberta por pessoa" garantidos com lock no MySQL (`comLock`), não com unique.
5. Pedidos de suporte do agente lidos **depois** dos comandos de aparelho, com teto de 800 ms — nada atrasa o portão.
6. Condomínio desativado: nada desce; a aba só mostra o estado.
7. Abertura de porta incerta: CRM avisa "Pode ter aberto — confira com a portaria" e a API recusa nova abertura do mesmo aparelho por 30 s.
8. Retenção (90 d pedidos, 7 d conteúdo dos registros, 180 d conversas) com aquecimento de 3 min + tick horário e intervalo mínimo de 6 h persistido (sobrevive a deploys).
9. Foto só para aparelho tipo facial; ações de aparelho bloqueadas com agente offline.
10. Reiniciar o agente recusa se não houver o laço de serviço (`run-agent-service.cmd`).
11. Chat: tabelas próprias (não ocorrência), `@SkipAudit` no controller (texto nunca vai à auditoria), aviso por socket só com o id, estado do chat zerado na troca de porteiro, botão Ajuda fechado em z-45 (abaixo de gavetas/modais/toast).
12. Encerramento chega ao console: CRM avisa no resolver e o console relê `/atual`; `/atual` devolve a conversa resolvida há < 24 h com resposta não lida, para o porteiro ver a última resposta.

## Fases 2 e 3 — publicadas em 15/12 (eab6f76b; agente agent-v2026.12.15.1)

- Fase 2 (aba Suporte): Informações do aparelho, Acertar relógio (hora da nuvem) e Reiniciar (digitar o nome; "provável reinício" só se o pedido chegou ao aparelho). Só Intelbras/Dahua liberados; Hikvision/Control iD implementados, aguardando bancada.
- Fase 3: Conferir cadastros (lê) e Corrigir (regrava até 100 que faltam só naquele facial, remove sobras como a varredura horária, separa "revogados"). Só Intelbras/Dahua. Mesmo lock da varredura horária.
- Polimentos da Fase 1 corrigidos (aviso do chat, ping, "null", lista da busca, selo do menu).

### ACHADO GRAVE (anterior a este trabalho) — varredura de rostos fantasma não funciona no Boa Vista

- Teste em produção de "Conferir cadastros" no Boa Vista: `falha ao listar o aparelho: socket hang up` (a conferência não mudou nada, como desenhado).
- Os registros do agente mostram `list_users → FALHA (socket hang up)` repetidamente **desde a versão 2026.12.13.5** (antes de qualquer mudança desta entrega).
- `list_users` (driver Dahua, `listarUsuarios`) faz `POST /RPC2` (`UserInfo.getCount`/`getMulti`) **sem a sessão RPC2_Login**; o SS 3530 derruba a conexão. A varredura horária (`tickFantasmas`) usa a mesma listagem ⇒ no Boa Vista ela provavelmente **nunca removeu rosto de pessoa excluída** (rede de segurança de [[facial-exclusao-rosto-orfao]] inoperante).
- Próximo passo proposto: listar por CGI validado em campo (`recordFinder.cgi?action=find&name=AccessControlCard` já é usado com sucesso no SS 3530, ou `AccessUser.cgi?action=list`) ou abrir/fechar sessão RPC2 corretamente; testar primeiro com uma ação de diagnóstico só leitura no painel de suporte.

### Outros detalhes vistos no teste
- Modal "Registros do agente": o texto do log cobre o botão Fechar (não fecha).

## IA no chat + tutorial em tempo real + listagem do Intelbras — publicada em 15/12 (af8325d4 + 14909287; agente agent-v2026.12.15.3)

Plano: `docs/superpowers/plans/2026-12-15-suporte-ia-tutorial-e-listagem.md` (seção "Decisões" 1-10). SQL
`prisma/sql/2026-12-15-suporte-ia.sql` (`ia_ativa`, `pediu_atendente_em`) aplicado no RDS antes do push.

### O que entrou
- **Listagem do SS 3530 corrigida.** Diagnóstico só leitura em produção (Boa Vista): o RPC2 `UserInfo` não existe nesse
  firmware ("Method not found"); `AccessUser startFind` responde em JSON; `recordFinder.cgi?name=AccessUserInfo`
  funciona (7 cadastros). A listagem passou a usar o recordFinder e a remoção usa `AccessUser.cgi?action=removeMulti`
  em lotes de 10, tentando de novo um a um quando o lote falha.
- **Varredura de fantasmas mais segura** (achados da revisão final):
  - só considera IDs no formato da Prestare (`morador_`, `visitante_`, `prestador_servico_`, `pessoa_`) e PINs nossos —
    cadastros feitos pelo instalador no aparelho nunca são tocados;
  - a varredura horária só remove um rosto que aparece como sobra em **duas varreduras com pelo menos 30 min de
    diferença** (protege quem acabou de ser cadastrado) ⇒ a primeira remoção real acontece na 2ª varredura após o
    agente se atualizar;
  - o "Corrigir" do CRM só remove quem não existe mais no banco; o resto aparece como "aguardando confirmação: N" e
    sai pela varredura horária;
  - remoções parciais entram na auditoria.
- **IA de suporte no chat "Pedir ajuda"** (Bedrock, mesma configuração da PRESTARE IA): responde primeiro, consulta
  uma base de conhecimento própria de suporte (RAG separado do RAG por condomínio), lê o estado técnico da portaria
  (agente/aparelhos, sem dados de moradores) e pode iniciar um passo a passo. "Falar com atendente" (botão ou pedido
  à IA) desliga a IA naquela conversa; a operadora assumir também. IA desligada ou sem configuração ⇒ a conversa
  segue só com humano (`ia_ativa=0`).
- **Tutorial em tempo real no console**: 7 roteiros (cadastrar visitante, liberar visitante com PIN, receber
  encomenda, entregador chegou, registrar ocorrência, dar baixa na saída, cadastrar prestador). O console destaca o
  próximo botão com um balão; o porteiro clica; "Não achei" e "Parar". O balão nunca cobre a Guarita nem o interfone.
- **CRM, aba Atendimento**: mensagens da IA identificadas, selos "IA atendendo" × "Pediu atendente" × "Em atendimento",
  e o texto da IA junto com "Iniciou o passo a passo: X".
- Modal "Registros do agente" agora fecha.

### Testado em produção (Playwright, Boa Vista, 15/12 ~19h30)
- Agente atualizado pelo CRM de 2026.12.15.2 para **2026.12.15.3** (~3 min, contando o cache de versão da API).
- **Conferir cadastros** (só leitura) agora funciona no SS 3530: "No aparelho: 7 · esperadas: 1 · faltando: 0 · sobrando: 6".
- **Chat com a IA** (porteiro João Junior): "como eu cadastro um visitante?" → resposta em ~3 s e o passo a passo
  "Cadastrar um visitante" começou sozinho. Os 7 passos foram percorridos: menu Visitantes destacado → botão
  Cadastrar visitante → nome (avançou ao digitar) → documento → apartamento → foto → "Cadastrar e liberar" destacado;
  "Concluir" e o formulário **cancelado sem salvar**. Selo "Ajuda 1" contou a mensagem da IA.
- Pergunta técnica ("o facial está funcionando?") → a IA consultou o estado real (agente e facial online, sem erros) e
  sugeriu causas (foto, cadastro, iluminação) e chamar atendente.
- **Falar com atendente** → aviso "Um atendente da Prestare foi chamado", botão some, a IA não responde mais; CRM mostrou
  "IA atendendo" → "Pediu atendente" → Assumir → "Em atendimento"; mensagens da IA identificadas e a linha
  "Iniciou o passo a passo: Cadastrar um visitante"; resposta da operadora e Resolver com causa "Dúvida de uso".
- Regressão: tela de Ocorrências do console normal (chamados automáticos de facial offline fechando sozinhos).
- **Corrigido no mesmo dia** (14909287): a IA escrevia markdown (`**negrito**`) e o console mostrava os asteriscos — agora
  regra no prompt + limpeza antes de gravar. Conferido no ar: resposta sobre facial offline veio em texto simples.
- Não testado em produção: "Corrigir" (remove/regrava rostos) e a remoção real pela varredura horária (acontece sozinha
  na 2ª varredura após a atualização do agente).

### Achado em produção (dados do Boa Vista)
No facial do Boa Vista há 4 cadastros de pessoas que **não existem mais no banco** (fantasmas reais: `morador_772`,
`morador_798`, `morador_40`, `pessoa_2000018`). Eles devem sair sozinhos na 2ª varredura horária depois que o agente
se atualizar.

### Decisões do controlador (para o dono conferir)
1. Catálogo de roteiros com os mesmos ids na API e no console (teste garante).
2. Listagem pelo recordFinder com teto; se a lista pode ter vindo cortada ⇒ falha visível, nunca remoção.
3. Confirmação em duas varreduras (≥ 30 min) antes de remover; "Corrigir" manual só remove quem não existe no banco.
4. Filtro de IDs da Prestare também vale para excluir aparelho/limpar condomínio no Dahua (instalador preservado).
5. IA responde no máximo 1 vez por mensagem, até 30 respostas por conversa, teto de 20 s; falha ⇒ mensagem padrão e
   chama humano.
6. A IA não executa ações do catálogo nesta entrega (só lê o estado e guia).

### Pendências menores (não bloqueiam)
- Pessoa revogada cuja linha ainda existe no banco sai do facial só pela varredura em dois tempos (~2 h).
- "Limpar terminais" do CRM ainda apaga PINs de 6 dígitos criados pelo instalador no Dahua (anterior a esta entrega).
- `atual()` (conversa resolvida recente) conta não lidas só da operadora.
- Balão do tutorial quando a âncora some no meio do passo fica no canto; varredura de recuperação após reinício do
  agente; embedding continua após o teto de 5 s; sessão do step 1 do login do diagnóstico sem logout em falha;
  contador de falhas seguidas no Gemini; teste de paridade do dicionário de roteiros no CRM.
