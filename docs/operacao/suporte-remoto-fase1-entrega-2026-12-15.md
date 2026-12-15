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
