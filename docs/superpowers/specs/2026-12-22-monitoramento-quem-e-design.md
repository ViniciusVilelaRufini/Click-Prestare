# Monitoramento: quem é, animais e movimentos

Data: 22/12/2026. Estado: **aguardando aprovação do dono**. Código atual: `feat/monitoramento` (f4730e10), sem publicar.

## O que é e por quê

O porteiro olha a tela de Monitoramento e sabe **quem** está em cada câmera, sem procurar. Ao clicar numa pessoa, na visão unida ou na lista, abre a câmera que mostra melhor o rosto dela, com zoom.

Pedidos do dono (22/12):
- identificar pessoas, animais e movimentos;
- clicar na pessoa e ir para a câmera em que o rosto dela aparece;
- dizer quem ela é (nome e unidade), não só "pessoa";
- funcionar no facial, na webcam e em câmera IP. Só no facial não serve.

## Objetivos

1. Nome e unidade de quem está cadastrado e autorizou, em qualquer câmera que mostre bem o rosto.
2. Um clique leva ao rosto.
3. Lista "Agora no local", que funciona também sem molde 3D.
4. Animais e movimentos na mesma lista e no histórico da tela.

## Fora do escopo

- Abrir porta, bloquear ou chamar alguém a partir do nome. O nome é só informação.
- Gravar vídeo, guardar rosto ou manter histórico de por onde a pessoa andou.
- Melhorar o molde 3D (o dono pediu para deixar quieto).
- Dizer idade, emoção ou qualquer característica da pessoa.

## O que seria um fracasso

- Mostrar o nome errado com cara de certeza.
- Tratar "Não identificado" como suspeito: pode ser funcionário ou morador que não autorizou o rosto.
- Conta da Amazon sem limite, ou o uso ao vivo gastar o limite da conferência de fotos do cadastro.

## Caminhos considerados

| Caminho | A favor | Contra |
|---|---|---|
| 1. O facial diz o nome | sem custo novo por consulta, sem novo envio de rosto | sozinho, só vale perto do terminal |
| 2. A câmera pergunta à nossa nuvem (Amazon, São Paulo) | vale em qualquer câmera | custo por consulta; exige rosto nítido |
| 3. Comparar no PC da portaria | sem custo por consulta | rostos dos moradores ficariam no PC do porteiro |

**Escolhido: 1 + 2 juntos.** O dono exigiu webcam e câmera IP, o que elimina o 1 sozinho. O 3 foi descartado pela exposição dos rostos.

## Como funciona

### Acompanhar cada pessoa (navegador)

Hoje a tela só conta rostos. Passa a existir um **rastro** por pessoa em cada câmera: um número que segue o mesmo rosto/corpo de um quadro para o outro, por sobreposição e distância. O rastro termina após 3 s sem ver a pessoa.

- Com molde 3D, rastros de câmeras diferentes a menos de 0,7 m viram uma pessoa só (regra atual de `pessoasNaCena`).
- Sem molde, só se juntam quando as duas câmeras deram o mesmo nome confirmado.

### Descobrir o nome

**Pelo facial.** Quando o terminal reconhece alguém, a API avisa o console na hora (evento novo na sala da portaria, emitido após gravar o acesso). O nome vai para o maior rosto naquela câmera. Evento com mais de 10 s, como os reenviados pelo agente depois de uma queda, não é usado. Havendo dúvida entre dois rostos de tamanho parecido, ninguém recebe o nome.

**Pela nuvem.** Para rastro ainda sem nome:
1. espera um rosto bom: pelo menos 80 px de largura, de frente e nítido;
2. envia só o recorte do rosto, nunca a cena;
3. a API procura na coleção do próprio condomínio (`prestare-cond-<id>`, São Paulo);
4. no máximo 3 consultas por aparição, com 2 s entre elas e só se o rosto novo for melhor.

| Resultado | O que a tela mostra |
|---|---|
| 97% ou mais | **João Silva · apto 12** |
| de 92% a 97% | **Provável: João Silva · apto 12** |
| abaixo disso, ou dois cadastros diferentes com menos de 2 pontos entre si | **Não identificado** |
| limite do dia, nuvem fora ou função desligada | **Pessoa**, com aviso discreto na tela |

Os números são ponto de partida e serão calibrados com fotos reais. O facial vence a nuvem se discordarem.

### API

- Rota nova, só para a equipe da portaria e o síndico do próprio condomínio, com limite de chamadas por minuto.
- Recebe um JPEG de até 200 KB. A imagem fica só em memória: não vai para disco, S3, log nem auditoria.
- A busca aceita o limiar como parâmetro. A conferência de duplicados continua em 95.
- Antes de responder, confere de novo no banco se o cadastro existe, está vigente e ainda autoriza o rosto. O índice pode estar atrasado.
- **Limite próprio:** 500 consultas por condomínio por dia e 3.000 no total, separado da conferência de fotos.
- **Chave por condomínio, desligada de fábrica.** Exige uma coluna nova e SQL no banco antes do deploy.
- Continua valendo a trava de ambiente: API local não chama a Amazon.

### Clique e rosto em destaque

- Na visão unida, clicar na pessoa a seleciona. Arrastar para girar a vista não conta como clique.
- Abre um painel com a câmera em que o rosto dela está maior, mais nítido e de frente. O zoom acompanha suavemente.
- Se ela virar de costas, fica o **melhor momento do rosto**, com a hora e "rosto não visível agora". Essa imagem vive só na memória da tela e some 60 s depois de a pessoa sair, ou ao fechar.
- Se outra câmera passar a ver melhor, troca após 1,5 s, para não ficar pulando.
- Esc ou "Voltar" fecha. A lista funciona pelo teclado.

```
Agora no local                                        3 pessoas · 1 animal
● João Silva · apto 12      Facial da entrada   há 2 min   [ver rosto]
● Provável: Ana · apto 31   Webcam              há 20 s    [ver rosto]
● Não identificado          Webcam              agora      [ver rosto]
● Cachorro                  Webcam              há 1 min   [ver]
```

### Câmera IP

O navegador não abre câmera IP sozinho. Quem lê a câmera é o **agente**, já instalado no computador da portaria e que já faz isso com o facial.

- Cadastro novo de câmeras (nome, endereço, usuário e senha da câmera), em tabela própria, separada dos faciais. A senha segue a mesma proteção da senha dos aparelhos e nunca volta ao navegador.
- O agente busca fotos em sequência no endereço de imagem da câmera, com cerca de 3 quadros por segundo. Começa por Intelbras/Dahua e Hikvision.
- Câmera que só oferece vídeo RTSP exige um conversor no agente. Fica para depois e só se um cliente precisar.
- A partir daí a câmera IP é igual à webcam: mesma análise, mesmos nomes, mesmo clique.
- A tela deixa de ter só "facial" e "webcam" fixos e passa a aceitar uma lista. Até 4 câmeras com análise ao mesmo tempo; as demais aparecem sem análise. O número será medido num PC comum de portaria.

### Animais e movimentos

- Tudo no computador, sem enviar vídeo.
- Animais: modelo pronto do Google, EfficientDet-Lite2 (7,5 MB), que conhece cachorro, gato e pássaro, entre outros. Só entra após 3 leituras seguidas. **Baixar exige o ok do dono**, e a licença será conferida antes.
- Movimentos: chegou, saiu, parado há mais de 2 minutos, e "algo se mexeu" quando a imagem muda sem pessoa nem animal. Mudança de luz da cena inteira não conta.
- O histórico vive enquanto a tela está aberta, no máximo 200 itens.

## Privacidade: o que impede ligar em cliente hoje

A política publicada diz que a assinatura do rosto "serve só para avisar a administração" de cadastro duplicado ou foto trocada. Identificar pessoas ao vivo é **outra finalidade**, com dado sensível.

Antes de ligar em qualquer cliente:
1. política de privacidade atualizada e aprovada pelo dono;
2. texto de consentimento que cite a identificação nas câmeras, com novo aceite. Quem não aceitar aparece como "Não identificado" e continua usando o facial normalmente;
3. aviso visível no local de que há câmeras com identificação;
4. recomendação: parecer de um advogado.

Até lá, a chave liga só no piloto, com o rosto do próprio dono. Na coleção, o filtro do piloto aceita apenas os cadastros escolhidos.

## Custo

A Amazon cobra por consulta. A referência encontrada é US$ 0,001 por imagem nos Estados Unidos. O preço de São Paulo **não foi confirmado** e será conferido antes de ligar. Por essa referência, o limite de 500 por dia daria até cerca de US$ 15 por mês por condomínio.

## Entregas

1. **Quem é + clique**, no facial e na webcam: rastros, lista, painel do rosto, aviso do facial, consulta à nuvem, chave e limites.
2. **Câmera IP:** cadastro, leitura pelo agente, lista de câmeras na tela.
3. **Animais e movimentos.**

Cada entrega é testada no quarto do dono antes da seguinte. O teste do nome pela nuvem exige a API publicada com a chave desligada para todos, menos o piloto, porque a API local não chama a Amazon. **Publicar depende do ok do dono.** O molde do quarto nunca é publicado.

## Testes

- Automáticos: rastros (cruzar, sumir, voltar), regras de nome, evento atrasado do facial, dois rostos, limites, acesso de outro condomínio, consentimento revogado, imagem nunca gravada, escolha da melhor câmera.
- Ao vivo: dono de frente, de lado, de costas, longe e com pouca luz, no facial e na webcam; pessoa sem cadastro; duas pessoas juntas.
- Aceite da entrega 1: nenhum nome errado mostrado como certo nesses testes, e nome em até 3 s depois de o rosto ficar nítido.

## Decisões minhas, para o dono conferir

- "Não identificado" em vez de "Desconhecido", para não acusar funcionário nem quem não autorizou.
- Três níveis de certeza, com "Provável" escrito.
- Nenhum histórico salvo de quem passou onde.
- Ordem das entregas: quem é, câmera IP, animais.
- Números: 80 px, 97/92%, 3 consultas, 500 por dia, 60 s, 4 câmeras.

## Fica com quem programar

Nomes de rotas, tabelas e eventos; algoritmo exato dos rastros; visual fino dentro do padrão do console.
