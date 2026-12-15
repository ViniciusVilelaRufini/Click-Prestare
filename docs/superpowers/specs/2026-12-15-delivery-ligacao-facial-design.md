# Entrega no Interfone (Delivery x Encomenda) e ligação ao facial no Delivery (15/12/2026)

## Por quê
O dono pediu duas coisas depois do teste em produção:
1. No cadastro da chamada do Interfone, a opção "Entrega" não deixa o porteiro dizer se é **Encomenda** ou **Delivery**. Hoje a API decide sozinha, pelo nome da empresa ouvido (`categoriaDaEntrega`: comida → Delivery, resto → Encomendas). O porteiro quer escolher.
2. No "Entregador chegou" do Delivery falta **ligar para o facial** e ver o entregador, como no "Liberar visitante" do Dashboard.

## Decisões do dono
- Abordagem **B** para o Delivery: o vídeo aparece ao lado e ajuda a preencher, mas o formulário do Delivery continua mandando. O porteiro escolhe pedir ao morador pelo app, liberar ou deixar na portaria. O "Abrir portão" fica no vídeo, para quando ele decidir. A abordagem A ("Cadastrar e abrir portão" direto, sem pedir ao morador) foi descartada porque perde o pedido de autorização, que é o fluxo principal.

## O que muda

### 1. Interfone — Entrega: Delivery ou Encomenda
- No cadastro da chamada (`cadastro-chamada.component`), com tipo "Entrega" aparecem dois botões obrigatórios: **"Delivery (comida)"** e **"Encomenda (pacote)"**. Sem escolha, "Cadastrar e abrir portão" mostra "Escolha Delivery ou Encomenda.". Chamo de obrigatórios porque um palpite errado manda a entrega para a tela errada.
- O texto "Entrega não é cadastrada: use…" passa a ser: "Delivery vai para a tela Delivery; Encomenda vai para Encomendas. Use \"Cadastrar e abrir portão\"."
- API: o cadastro da chamada aceita `destino_entrega: 'delivery' | 'encomenda'`. Quando vier, `registrarEntregaLiberada` usa essa escolha no lugar de `categoriaDaEntrega`. Sem o campo, nada muda (app, central e portaria virtual continuam automáticos).

### 2. Delivery — "Ligar para o facial" no "Entregador chegou"
- No topo do formulário aparece **"Ligar para o facial"**, só com o módulo de interfone ativo (`interfone.ativo()`), com um botão por facial registrado (`faciaisParaLigar`, como no Liberar). Fica desabilitado se o interfone já estiver em outra chamada, discando ou atendendo.
- Ao clicar, o painel do formulário entra em **modo ligação**:
  - no topo, o vídeo da chamada, o estado ("Chamando…", "Em chamada 0:17") e os botões **Abrir portão**, **Mudo/Tirar mudo** e **Encerrar**, com o mesmo comportamento da gaveta do Liberar;
  - logo abaixo, o formulário normal do Delivery, inteiro.
  - O cadastro da chamada (`app-cadastro-chamada`) **não** aparece no Delivery: o formulário do Delivery faz esse papel.
  - O painel global do interfone não duplica o vídeo dessa chamada enquanto ela está hospedada no Delivery, como já acontece com o Liberar.
- **Nome ouvido pela IA:** se a IA ouvir um nome (`sugestao.nome` da chamada) e o porteiro ainda não tiver escolhido entregador, o nome entra na busca de entregador. Se não houver nenhum entregador com esse nome, entra no "Nome" do cadastro rápido. Nunca sobrescreve o que o porteiro digitou.
- **Vínculo com a chamada:** ao registrar com uma ligação hospedada (em andamento ou terminada há pouco), o POST `/delivery/portaria` manda `id_chamada_interfone`. A entrega fica ligada à chamada e o detalhe mostra a foto da chamada e o portão, pela `entrada_interfone` que já existe.
  - Texto do detalhe para entrega registrada pela portaria com chamada: "Atendido pelo interfone: <portão>", e não "Liberado pelo interfone".
  - Etiqueta da linha: "Interfone", como hoje.
- **API:** `POST /delivery/portaria` aceita `id_chamada_interfone?: number`. Validação:
  - a chamada é do mesmo condomínio;
  - é uma chamada de facial;
  - começou há no máximo 2 horas;
  - nenhuma outra entrega já está ligada a ela.
  Falhou → 400 com mensagem clara, e o registro não acontece.
- Fechar o formulário (Cancelar) com a ligação em andamento **não** encerra a ligação: ela volta para o painel global do interfone, como no Liberar.

## Fora
- Abrir o portão automaticamente ao liberar.
- Ligar para a unidade (interfone do apartamento) a partir do Delivery.
- Mudar o app do morador.
- Mudar a categoria automática usada pela IA, central e portaria virtual.

## Abordagens
- A (descartada pelo dono): o cadastro da chamada vira o cadastro da entrega, com "Cadastrar e abrir portão".
- **B (escolhida):** o formulário do Delivery hospeda a ligação, reaproveitando a hospedagem da gaveta do Liberar (`chamadaNoPainelLiberar`/`chamadaHospedada`/`cadastroHospedado` no `InterfoneStore`). A hospedagem passa a ser genérica, com um dono 'liberar' ou 'delivery'.
- C (descartada): abrir o painel global do interfone ao lado sem integração. O porteiro teria que copiar o nome e perderia o vínculo da foto.
