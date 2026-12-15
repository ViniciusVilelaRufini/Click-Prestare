# Delivery: correções do teste do dia a dia (15/12/2026, tarde)

## Por quê
Na tarde de 15/12 testamos o console em produção como porteiro (atendimentos #18 a #23). Os fluxos principais funcionam, mas o teste achou 2 bugs que geram registro errado, 2 lacunas de fluxo e 9 ajustes de tela. O dono pediu: "arruma tudo".

## Decisões
1. **Clique duplo registra 2 vezes.** `registrarEntrega()` ignora a chamada enquanto `salvandoRegistro()` é true. O `avancarRegistro` e o `atualizarStatus` ganham a mesma trava (ignoram se `carregando()`).
2. **"102" + Enter escolhe o primeiro bloco.** O destaque da busca de unidade começa em "nenhum" (-1). O Enter escolhe:
   - a opção destacada com as setas;
   - ou a única sugestão;
   - ou a única correspondência exata (`unidadeExata`).
   Com mais de uma possível e nada destacado, o Enter não escolhe e mostra "Mais de uma unidade — escolha na lista" abaixo do campo.
3. **Cancelar registro feito por engano.**
   - API: `TRANSICOES` ganha `AUTORIZADA: ['CONCLUIDA','CANCELADA']` e `RETIRADA_NA_PORTARIA: ['CONCLUIDA','CANCELADA']`. A transição para CANCELADA a partir desses dois status só vale para operador (porteiro/síndico) e exige motivo, como o cancelamento existente. O morador continua sem poder cancelar nesses status.
   - O card ao vivo e a notificação seguem o tratamento que CANCELADA já tem.
   - Front: no detalhe de AUTORIZADA e RETIRADA_NA_PORTARIA aparece o botão secundário "Cancelar registro (engano)". Ele abre o mesmo formulário de motivo, com placeholder "Ex.: registrado em duplicidade".
4. **Unidade sem ninguém com o app.**
   - A API, na lista de operador (ativos e hoje), acrescenta `sem_app: boolean` em cada atendimento com status AGUARDANDO_AUTORIZACAO. O valor é true quando nenhum usuário vinculado à unidade tem `fcm_token`. É uma consulta só, para todos os apartamentos da página.
   - O front mostra a etiqueta "Ninguém tem o app — interfone" na linha e no detalhe, em tom warn.
5. **Textos e visual.**
   - Linha da fila em AUTORIZADA: "Liberada há X", não "Autorizada há".
   - `verboAcao('CONCLUIDA')` com a entrega em AUTORIZADA e modo UNIDADE: "Entregador saiu". A retirada na portaria continua "Confirmar retirada".
   - A dica "Use quando o morador autorizou por telefone ou interfone" fica logo abaixo do botão "Liberar subida", onde quer que ele esteja.
   - Botão secundário sozinho ocupa a largura inteira.
   - Setas da faixa: Agendada → Chegou → Aguardando morador → Liberada. Sem seta antes de "Na portaria", porque é um caminho alternativo.
   - Desfecho de CONCLUIDA com evento "Retirado por X (Relação)": "Retirada por X (Relação)". As outras CONCLUIDA continuam "Concluída por <autor>".
   - Enter no campo de motivo (recusa/cancelamento) confirma.
6. **Aba Hoje com busca.** Campo de busca igual ao da fila (unidade, nome, telefone, placa), filtrando `store.hoje()` com a mesma função de busca da fila.
7. **Quem retirou: escolher o morador.** Acima do campo "Quem retirou?" aparecem botões com os nomes dos moradores da unidade (MoradoresApi, filtrado por apto e bloco, como Encomendas faz em `encomendas-page.component.ts:140-165`). Clicar num nome preenche o campo e põe a relação "Morador". "Outra pessoa" deixa digitar. Se a lista falhar ou vier vazia, só o campo aparece.
8. **Dashboard.**
   - API: os eventos de delivery passam a sair um por atendimento, com o status mais recente e o horário dele, no lugar de um por evento.
   - Atalhos: grade de 6 colunas acima de 1380 px. Os 3 primeiros ocupam 2 colunas cada; os 2 últimos, 3 colunas cada. Assim fica 3+2 sem buraco. Abaixo de 1380 px continua como está; abaixo de 620 px, 1 coluna.

## Fora
Bipe, autoatendimento no portão, app do morador.

## Abordagens
Corrigir no fluxo atual (escolhida) ou reescrever o registro como assistente em etapas (descartada: o fluxo atual funcionou no teste; os problemas são pontuais).
