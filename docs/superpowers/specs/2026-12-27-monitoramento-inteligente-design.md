# Monitoramento inteligente

**Estado:** aprovado pelo dono em 27/12/2026. Ele escolheu a opção A (local escaneado, imagem real
das câmeras e um boneco por pessoa) e pediu: "quero melhorar ela, deixar ela mais inteligente".

## Para quê

Pedidos do dono em 27/12: parecido com a Reality View da Tesla; a câmera tem lugar conhecido no espaço 3D e mudar de lugar
não pode quebrar a imagem; reconhecer que é a mesma pessoa no ambiente; rodar na portaria e em volta dela, com câmeras IP,
junção de imagens e o local escaneado em 3D.

"Mais inteligente", como eu entendi (proposta minha): a tela deixa de só mostrar e passa a **dizer quem está ali, por onde
entrou e o que pede atenção**.

```
● João Silva · apto 12         entrou pelo portão às 14:02 · agora no hall
● Entregador · para o apto 31  liberado às 14:05 · parado no portão há 3 min
● Sem liberação ligada         visto às 14:07 na garagem                      [ver câmera]
```

**Dá certo se** o porteiro olha uma vez e entende. **Dá errado se** a mesma pessoa aparecer duas vezes, se alguém receber o
nome de outro ou se os avisos tocarem à toa.

## O que existe e o que quebra (visto em 27/12)

- O 3D segue a câmera em movimentos pequenos. Mudança maior: ele só procura girando em torno da posição antiga, e pode dar a
  posição por certa estando errada. Reproduzido com prints do dono: terminal virado para a janela, 3D dizendo guarda-roupa.
- Câmera marcada como perdida some da imagem, mas continua criando boneco (`palco-3d.ts`, `lerPessoas`).
- "Agora no local" só junta câmeras com o molde carregado, e usa a posição de calibração, não a atual (`agora-no-local.ts`).
- A API avisa quem o terminal reconheceu pelo rosto (`acesso:reconhecido`). Entrada por PIN, QR ou liberação do porteiro não
  chega ao Monitoramento. Com mais de um facial no condomínio, a tela ignora o aviso (`unico`).
- `Monitoramento_Cameras.id_device_passagem` já liga câmera e porta. Hoje só serve para carona.
- Avisos prontos: área fechada, alguém parado, câmera sem imagem, carona.

## Caminhos considerados

1. **Local escaneado + câmeras reais + regras claras** (escolhido): mostra o que foi visto e explica cada conclusão.
2. IA que recria a cena: bonita, mas inventa o que não vê e exige servidor caro.
3. Só a planta: já existe; continua valendo quando não houver escaneamento bom.

Para "inteligência", em vez de um modelo de IA olhando o vídeo o dia todo (custo, vídeo saindo do prédio e resposta sem
explicação), cruzar o que o sistema já sabe: acessos, visitas, entregas, áreas e horários.

## As cinco inteligências

**1. Uma pessoa, um boneco.** Um só registro de pessoas para a lista e para o 3D. Junta por posição, horário e roupa. Câmera
sem lugar confirmado nunca cria boneco: o que ela vê só completa alguém que outra câmera já mostra, ou aparece na lista
ligado ao nome da câmera. Ao entrar num ponto cego, a pessoa continua a mesma e pode reaparecer em outra câmera, dentro do
tempo que levaria andando. Na dúvida entre duas pessoas, não junta.
Enquanto falta prova de que duas câmeras veem a mesma pessoa, a tela diz "1 a 2 pessoas" e "talvez também em". A prova vem
da posição (câmeras conferidas), do nome reconhecido ou do movimento junto por cerca de 18 s. A roupa ficou fora da entrega 1.

**2. A câmera sabe onde está.** Três estados: *no lugar*, *conferindo* e *fora do lugar*.
- Fora do lugar: a imagem sai do 3D, o vídeo continua em Câmeras, e a tela avisa "A câmera Portão mudou de posição".
- O sistema procura a nova posição e mostra o encaixe: [Ficou certo] [Marcar 4 pontos]. Só vale depois de confirmado.
- Exceção: esbarrão pequeno, seguido imagem a imagem, continua sendo corrigido sozinho, como hoje.
- Por quê a confirmação: no protótipo, 1 de 3 imagens foi achada (16 cm de erro), 1 ficou em dúvida e 1 errou com nota alta.

**3. Sabe de onde a pessoa veio.** Um acesso liberado numa porta é ligado à pessoa que a câmera daquela porta vê passar nos
10 s seguintes. Ela leva o rótulo do acesso (morador, visitante, prestador ou entrega, e a unidade) enquanto for seguida.
Vale para rosto, PIN, QR e liberação do porteiro. Duas pessoas possíveis: nenhuma recebe o rótulo. Não usa busca de rosto na
nuvem.

**4. Percebe o que pede atenção.** Aproveita os avisos atuais e acrescenta dois, desligados de fábrica:
- *Entrou sem liberação:* pessoa que cruzou de fora para dentro numa porta sem acesso ligado a ela.
- *Liberado que não chegou:* visitante ou entrega liberado e ainda parado na mesma área depois do tempo escolhido.
O texto nunca chama ninguém de suspeito: diz o fato e a hora.

**5. Responde ao porteiro.** "Onde está o entregador do 31?" mostra a pessoa no 3D. Usa só quem está no local agora.

## Tecnologias

Só a documentação foi lida; nenhuma foi testada. Baixar qualquer uma pede o ok do dono.

| Uso | Escolha | Se não servir |
|---|---|---|
| Juntar imagens | projeção no 3D, já feita; a emenda desvia das pessoas | projeção como está |
| Achar a câmera | LightGlue + ALIKED (Apache/BSD), no navegador | marcar 4 pontos à mão |
| Escaneamento | Spark (MIT) para splats; malha .glb do rascunho em `C:/tmp/escaneado` | planta |
| Vídeo da câmera IP | go2rtc (MIT) no computador do agente | fotos em sequência, como hoje |
| Mesma pessoa | posição, horário e roupa | OSNet, só depois de resolver a licença dos dados de treino |

## Privacidade

- O percurso da pessoa vive só na memória da tela, enquanto ela está no local e por 60 s depois. Nada de histórico de quem
  andou por onde: mantém a decisão de 22/12.
- O nome mostrado vem do acesso já registrado. A busca de rosto na nuvem continua desligada.
- Antes de ligar em cliente: política de privacidade citar câmeras com avisos e a ligação entre acesso e imagem.
- Nada aqui abre porta nem bloqueia alguém.
- O rosto ao vivo no boneco (pedido do dono em 27/12) fica só na placa de vídeo e some com a pessoa: não é gravado nem
  enviado. Antes de ligar em cliente, a política de privacidade precisa citar isso, inclusive para visitantes.

## Fora deste projeto

Gravação de vídeo, busca no passado, reconhecer comportamento (briga, queda), idade ou emoção, sensor ESP32, app do síndico.

## Entregas

Cada uma é mostrada em localhost antes da seguinte. Publicar só com o ok do dono.

1. **Uma pessoa, um boneco + câmera fora do lugar**, com o terminal e a webcam. Conserta o que quebra hoje.
2. **De onde a pessoa veio**, com o terminal. Exige mudar a API: evento para PIN, QR e liberação, com a porta de origem.
3. **Achar a câmera** com LightGlue.
4. **Escaneamento** de uma área de verdade, encaixado na planta.
5. **Avisos novos e pergunta do porteiro.**
6. **Prova em campo** com câmera IP e go2rtc. Antes dela, não prometer a cliente quantidade de câmeras nem precisão.

## Como sabemos que está pronto

- Entrega 1: com os prints de 27/12, a lista mostra 1 pessoa e o 3D, 1 boneco; o terminal aparece como fora do lugar. Com
  duas pessoas de verdade, nunca viram uma só. Virar o terminal ao vivo: aviso em até 5 s.
- Entrega 2: 20 passagens testadas, nenhum rótulo na pessoa errada; na dúvida, sem rótulo.
- Entrega 3: em 20 posições conhecidas, erro de até 20 cm e 5°; nenhuma posição errada oferecida como certa.
- Tudo: testes automáticos passam e o PC da portaria não trava com o 3D aberto por 10 minutos.

## Decisões minhas, para o dono conferir

- Câmera que mudou de lugar exige um toque de confirmação, em vez de se ajustar sozinha.
- "Sem liberação ligada", em vez de "desconhecido" ou "suspeito".
- Avisos novos nascem desligados.
- Os números: 10 s para ligar o acesso à pessoa, 60 s de memória, 5 s para avisar.

## Fica com quem programar

Nomes de eventos, rotas e arquivos; fórmula exata para juntar pessoas; visual fino no padrão do console. O protótipo
`localizador.ts` (não commitado) é descartável: a entrega 3 decide se algo dele fica.
