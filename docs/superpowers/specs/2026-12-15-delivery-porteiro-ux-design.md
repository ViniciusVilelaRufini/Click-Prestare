# Delivery no console: mais fácil para o porteiro (15/12/2026)

## Por quê
Varredura de 15/12 no console em produção, logado como porteiro (Boa Vista), em 1280 px e 1366×768. A tela funciona, mas induz ao erro:
- Depois de registrar, a mensagem diz "peça a autorização do morador", mas o botão amarelo é "Autorizar subida".
- A unidade é escolhida numa lista suspensa sem busca.
- As cores dos status somem no tema.
- O porteiro não fica sabendo de nada fora da aba Delivery.

Objetivo: um porteiro novo registra e conclui uma entrega sem treinamento.

## Decisão do dono
- O porteiro **pode** liberar a subida sem o morador autorizar pelo app (às vezes ligou por fora). Liberar continua sendo uma ação de primeira classe. O padrão sugerido é pedir pelo app, e liberar direto é a alternativa explícita.

## Fora / anti-objetivos
- Não muda regra de transição de status na API (PROXIMOS_STATUS), nem permissões, nem o autoatendimento no portão.
- Não usa cores fora do design system Prestare Dark (só tokens: neutros, accent/ink, brand, signal-ok/warn/danger).
- Unidade fantasma "Bloco Condominio · 01": continua na lista (decisão do dono em aberto desde 25/11).
- Os 401 vistos na primeira carga eram de uma sessão antiga do navegador de teste, não do Delivery. Fora do escopo.

## Abordagens consideradas
1. **Só textos e ordem dos botões.** É barato, mas não resolve a busca de unidade, os avisos e as cores.
2. **Redesenho da tela + pequenos acréscimos na API (escolhida).** Cobre todos os achados mantendo o fluxo de status da API. Na API entram só o escopo "hoje" e os eventos de delivery no Dashboard.
3. **Assistente em etapas (wizard modal).** É mais guiado, mas fica mais lento para o porteiro experiente e esconde a fila durante o registro.

## O que muda

### A. Fluxo de autorização
- O registro termina com a escolha **Autorização**, em dois botões de opção visíveis, quando o modo é "entregador sobe":
  - "Pedir ao morador pelo app" (padrão);
  - "Morador já autorizou (ligação/interfone)".
- Botão de envio com o texto conforme a escolha:
  - "Registrar e pedir autorização" → POST /delivery/portaria e depois PATCH status AGUARDANDO_AUTORIZACAO;
  - "Registrar e liberar subida" → POST e depois PATCH AUTORIZADA;
  - modo "morador busca na portaria" → "Registrar e deixar na portaria" → POST e depois PATCH RETIRADA_NA_PORTARIA.
- Se o PATCH falhar, a entrega fica registrada como "Chegou" e selecionada, com a mensagem de erro clara. O registro não se perde.
- Com `juntado_ao_aviso`, a sequência é a mesma, se o status permitir.
- No painel de detalhe, com o status CHEGOU e o modo UNIDADE:
  - a ação principal passa a ser **"Pedir autorização ao morador"**;
  - "Liberar subida" fica como secundária, com a dica "Use quando o morador autorizou por telefone ou interfone".
- Com AGUARDANDO_AUTORIZACAO, a principal é "Liberar subida", com a mesma dica.
- No modo PORTARIA, nada muda.
- O verbo de AUTORIZADA passa de "Autorizar subida" para **"Liberar subida"** em todo o console.

### B. Formulário de registro
- Botão do topo da fila: **"+ Entregador chegou"**. A fila vazia explica: "Entregador chegou sem aviso? Clique em + Entregador chegou."
- **Unidade**: campo de busca no lugar do select.
  - Aceita "a106", "A 106", "106a", "106 A", "bloco a 106" e só "106" (lista todas as 106).
  - Mostra até 8 sugestões, navegáveis com ↑/↓/Enter.
  - Com uma única correspondência exata, Enter escolhe.
  - A escolha aparece como cartão com "Trocar".
- **Plataforma**: botões de um clique (iFood, Rappi, 99Food, Mercado Livre, Shopee, Amazon, Outra). "Outra" abre um campo de texto.
- **Entrega**: dois botões de opção visíveis, "Entregador sobe" e "Morador busca na portaria". O padrão segue "sobe", como hoje.
- No detalhe, o select "Identificar entregador" só aparece se não houver entregador. Com entregador identificado, mostra o nome e um link "Trocar entregador" que revela o select.
- A observação da portaria aparece em destaque no detalhe, como a do morador. Ela é extraída do evento CHEGOU de autor "portaria" com o prefixo "Registrada na portaria (sem aviso do morador): ". Se não houver, nada aparece.

### C. Estrutura da tela
- Os 5 cartões grandes viram uma **faixa de etapas** compacta (≤ 72 px de altura).
  - Etapas: Agendada · Chegou → Aguardando morador → Liberada → Na portaria.
  - Cada etapa mostra a contagem, uma legenda curta do que fazer e funciona como filtro clicável.
  - Rótulos curtos, sem quebra de linha.
- A busca vai para o cabeçalho da fila. O select de status sai, porque a faixa já filtra.
- Em 1366×768 o formulário e as ações aparecem sem rolar até o botão principal.
- Fila: as ativas primeiro. Recusadas e canceladas recentes ficam num grupo "Encerradas há pouco". O contador do cabeçalho conta só as ativas.
- **Nova aba "Hoje"** para todos os operadores (porteiro e síndico): encerradas do dia, contando de 00:00 no horário de Brasília. O detalhe é só leitura.
  - API: `GET /delivery?escopo=hoje` para operador; reusa a mesma consulta e o include.
  - O histórico longo continua só do síndico.
- **Aviso fora da aba**: o menu lateral mostra o número de entregas que pedem ação (CHEGOU + AGUARDANDO_AUTORIZACAO + AUTORIZADA + RETIRADA_NA_PORTARIA), consultando `GET /delivery/resumo` a cada 20 s com a aba do navegador visível.
  - Toca um sinal curto (Web Audio, dois bipes, diferente do interfone e da sirene da Central) quando aumenta CHEGOU ou AUTORIZADA, exceto nos 8 s após uma ação do próprio console.
  - Segue a mesma regra de autoplay do AlarmeCentral.
- **Dashboard**:
  - atalho "Entregador chegou" → `/delivery?registrar=1`, que abre o formulário;
  - aba "Delivery" em Últimos eventos. Na API, o tipo 'Delivery' vem dos eventos recentes de DeliveryEventos, no mesmo formato dos outros tipos.

### D. Visual
- Cores de status só com tokens do tema:
  - Agendada = neutro;
  - Chegou = signal-warn;
  - Aguardando morador = accent/ink, com ponto pulsando;
  - Liberada = signal-ok, ponto cheio;
  - Na portaria = signal-ok, ponto vazado (anel);
  - Recusada = signal-danger;
  - Cancelada = neutro.
  - Badge e faixa usam o mesmo mapa.
- Aba Entregadores: mostra a plataforma do entregador, quando houver, na linha de detalhes.

## Deixado para quem implementa
Microcopy fina, layout exato da faixa e testes. Specs Jest existem para tudo o que muda (store, status, fila, detalhe, sidebar, dashboard, API delivery e dashboard).
