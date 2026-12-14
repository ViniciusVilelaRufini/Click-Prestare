# Assumir o pedido da IA ao vivo — desenho

Data: 14/12/2026 · Depende de: `feat/card-pedido-ia` (card ao vivo do pedido do portão, origem `portao`, commit 274f724f, ainda não publicado).

## Intenção

Quando o visitante chega a um facial atendido pela portaria virtual, a IA conversa, levanta os dados (nome, documento, empresa, motivo, se vai cadastrar) e pede a liberação ao morador. Esse pedido agora chega como card ao vivo com NEGAR/AUTORIZAR. O dono quer que, **ao tocar no card**, o morador abra uma tela que "pareça um app de portaria": **vídeo ao vivo da câmera do facial**, a ficha que a IA já montou e a decisão na mão. Se quiser, o morador **toma a conversa para si** e fala direto com o visitante, e a IA sai.

Por quê: o morador decide com mais segurança vendo quem está no portão (não só um nome e uma foto), sem precisar esperar a IA ligar para ele, e pode resolver na voz quando a ficha não basta ("é o técnico da internet?").

## Objetivos

- Tocar no card do pedido do portão (ou na notificação de reserva) com a ligação da IA em andamento abre a **tela ao vivo**: vídeo do facial, áudio da conversa (IA + visitante) e a ficha da IA, com NEGAR/AUTORIZAR. (Transcrição ao vivo da conversa com a IA ficou FORA: não existe hoje — a escuta só roda sem a IA na ponte e a transcrição da IA só chega à API no fim.)
- O morador entra **mudo** (só assiste). Botão **"Falar com o visitante"** passa a conversa para ele: a IA sai, o microfone dele abre.
- **LGPD (decisão do dono: o visitante sabe; "o que for melhor para a LGPD"):** um **som gravado** toca no facial antes de o morador receber qualquer mídia ("O morador está acompanhando pela câmera") e outro quando ele assume ("Vou passar para o morador"). Som gravado, não fala do modelo: a IA é fala-a-fala (Nova Sonic) e a frase não é garantida.
- AUTORIZAR/NEGAR na tela ao vivo respondem o mesmo pedido (`POST /interfone/pedidos/:id/responder`), com as mesmas regras de hoje (cadastro até 23:59, bloqueio, 409 já respondido/expirado). Ver "Como fica a decisão depois de assumir".

## Fora do escopo

- Pedido do porteiro (`visitante`/`visita`) e delivery: continuam como estão.
- Gravar áudio ou vídeo da conversa.
- Android com vídeo diferente do que a tela de chamada já faz hoje (a tela ao vivo usa a mesma pilha WebRTC/SIP do app, nos dois sistemas).
- O console da portaria acompanhar o que o morador assiste.

## Anti-objetivos (falharia mesmo "funcionando")

- **Ouvir o visitante sem ele saber.** Nenhum caminho põe o morador na ligação sem o aviso falado da IA ter tocado (ou começado a tocar) no facial.
- **Atrapalhar a IA.** O morador assistindo não pode sobrepor áudio na conversa (entra mudo; o mudo é do servidor, não só do app) nem atrasar a IA.
- **Derrubar ou congelar o vídeo do facial.** Bancadas anteriores: re-INVITE espelhando a topologia do app corta o vídeo (30/11); ponte de 2 com um canal só de áudio tira o vídeo do SS 3530 (28/11); morador que entra no meio da ponte da IA sem keyframe congelava (por isso existe `moverParaPonteNova`). A entrada e a saída de observadores não podem provocar nenhum dos três.
- **Abrir o portão por fora do pedido.** Tomar a conversa não dá ao morador um "abrir" novo: a abertura continua sendo o AUTORIZAR do pedido (ou o abrir que o morador já tem quando atende uma chamada normal, ver abaixo).

## Restrições

- Central de voz: Asterisk via ARI (`click-cond-web/voz/src`). Na portaria virtual (estado `ia` em `chamada.js`) o facial e o canal `externalMedia` da IA estão numa ponte `mixing,proxy_media`. Hoje só entra nela o morador que a IA **chamou** (`chamar_morador` → `moradorChamado`), por `entrouNaIa`: o app entra pela ponte, a IA se apresenta e sai (`ia_morador_atendeu` → `mover_ponte` → `escuta_apos_ia`).
- App entra em chamada por WebRTC (`sip:entrar@...` com token da API, papel `morador`). iPhone: mídia só pelo TURN TCP (vídeo preto no 4G IPv6-only, ver nota "video-facial-iphone-turn-tcp").
- O pedido vale até 5 min depois do fim da ligação (`PEDIDO_JANELA_MS`), teto 15 min.
- Um pedido pendente por chamada; vários moradores da unidade podem receber o card.
- Card ao vivo: o toque abre o app por `clickprestare://portao?id=<pedido>` (iPhone) / payload `origem=portao` (Android); hoje vai para `PedidoPortaoPage`.

## Abordagens consideradas

| | Como | Troca |
|---|---|---|
| **A. Entrar assistindo + "Falar" para assumir (ESCOLHIDA pelo dono)** | O app entra mudo na ponte da IA: vídeo e áudio ao vivo desde o início; "Falar" tira a IA e abre o microfone. | Exatamente o pedido; trabalho novo na central de voz (participante mudo numa ponte em `ia`) e bancada com SS 3530. |
| B. Foto ao vivo + conversa escrita; vídeo só ao assumir | Snapshot do facial a cada 1–2 s e a transcrição; "Falar" usa a passagem que já existe. | Quase tudo pronto; antes de assumir não é câmera em tempo real. Fica como **plano de reserva** se a bancada mostrar que a ponte da IA não aguenta o ouvinte com vídeo. |
| C. Só "Atender" na tela do pedido | Liga direto, a IA sai. | Simples, mas perde o "ver antes de decidir". |

## O que muda

### 1. Central de voz (`voz/src`)

- **Papel novo de entrada: `observador`** (token da API com `papel=morador`, `modo=observar`, id da chamada e uid). Em `chamada.js`, no estado `ia`, `entrou()` aceita o observador mesmo sem `moradorChamado`:
  - atende o canal e **silencia o microfone dele no servidor** (`channels.mute` direção `in`);
  - **segura a mídia até o aviso de LGPD:** o canal fica fora da ponte (atendido, sem receber nada) enquanto o som "o-morador-esta-acompanhando" toca na ponte para o facial (uma vez por chamada; nos observadores seguintes o aviso já tocou e a entrada é direta); terminado o som, o canal entra na ponte. Se o som falhar ao tocar, o observador NÃO entra (recusa o canal; a API devolve erro e a tela cai no modo sem vídeo);
  - adiciona o canal à ponte da IA e pede um keyframe do facial (o mesmo recurso que a troca de ponte usa hoje contra o congelamento) — conferir na bancada;
  - não muda o estado (`ia` continua), não cancela toques nem agenda fim; guarda em `observadores` (uid → canal);
  - avisa a API (`evento: observando`) e conta ao agente da IA que há observador (para o `chamar_morador`, abaixo).
- **Vídeo:** o observador recebe o vídeo do facial (`fixarVideo` com fonte = canal do facial). Antes de mexer na ponte, conferir na bancada se o canal do app entrar provoca re-INVITE no facial; se provocar, a ponte da IA passa a nascer como `video_single` (ou `video_sfu`) como a `unidade_facial` — decisão do builder com base na bancada (ver "Deixado ao builder").
- **Assumir (`assumir`, comando do controle vindo da API):** para o observador `uid`: tira o mudo, marca `atendida = { papel: 'morador', uid, canal }`, estado `atendida`, cancela `ia_fim`, agenda aviso/fim da conversa como no `entrouNaIa`, e dispara a mesma saída da IA de hoje (`ia_morador_atendeu`: a IA fala "Vou passar para o morador" e sai; depois `mover_ponte` facial+morador e `escuta_apos_ia`).
- **Assumir:** antes de a IA sair, toca o som gravado "vou-passar-para-o-morador" na ponte.
- **Outros observadores quando alguém assume:** saem da ligação (canal desligado) e a API avisa o app deles ("<nome> assumiu a conversa").
- **A IA chama alguém (`chamar_morador` / `chamar_responsavel`) com observador na ponte:** `chamar_morador` da unidade de um observador **não toca** — a ferramenta devolve à IA "o morador já está acompanhando" e a tela dele destaca o "Falar". `chamar_responsavel` (plantão) toca normalmente; quando o responsável atende (`entrouNaIa` → `moverParaPonteNova`), os observadores **saem antes da troca de ponte** com o aviso "A ligação passou para o responsável".
- **Fim da chamada / IA fecha / pedido respondido sem assumir / troca de ponte:** todo caminho que encerra ou troca a ponte derruba os observadores primeiro (`desligar_tudo` e `moverParaPonteNova` passam a incluir `observadores`); a ordem de saída nunca deixa o facial numa ponte de 2 com um canal só de áudio.
- Limite: no máximo **2 observadores por chamada** (moradores da unidade) — proposta para não sobrecarregar a ponte e a banda.

### 2. API (`apps/api/src/app/interfone`)

- `POST /interfone/pedidos/:id/observar` (morador vinculado à unidade do pedido, módulo ligado, pedido `pendente`, chamada no estado `ia` e não encerrada): devolve o **token de entrada** com `modo=observar` e os dados para a tela (mesmo `paraApp` do pedido + `ao_vivo: true`). Sem chamada viva (encerrada, fora da IA) → `ao_vivo: false` e a tela abre sem vídeo.
- `POST /interfone/pedidos/:id/assumir` (mesmas conferências + o uid está observando): manda `assumir` ao serviço de voz; grava no pedido/chamada quem assumiu (para o histórico e para o console mostrar "Morador na linha"). 409 se outro morador já assumiu ou a IA já saiu.
- Ao assumir, o pedido **continua pendente, mas passa a ser de quem assumiu**: `responder` de outro morador dá 409 `pedido_assumido`; o card dos outros fecha (`encerrarDeOutros('portao', id, uid)`, o mesmo padrão do autoatendimento: "o primeiro que responde vira o dono").
- Auditoria: `interfone_observar` e `interfone_assumir` no log de auditoria (quem, chamada, pedido, hora). Sem gravação de mídia.
- Card ao vivo: nenhuma mudança de fase por observar; ao assumir o card segue em AGUARDANDO até a decisão.

### 3. IA (agente da portaria virtual) e sons

- Dois sons novos gravados com a mesma voz Polly dos sons de hoje (`voz/sons`): `o-morador-esta-acompanhando` ("O morador está acompanhando pela câmera.") e `vou-passar-para-o-morador` ("Vou passar para o morador."). Tocados na ponte pela central; podem cortar a fala da IA (aceito: o aviso é a garantia de LGPD).
- O agente recebe "observador presente" (contexto) para não estranhar o som e para o `chamar_morador` responder "o morador já está acompanhando".
- Rodar o visitante sintético (30 cenários, CloudShell) antes de publicar.

### 4. App (Flutter + ponte nativa)

- **Tela ao vivo do pedido** (nova; substitui a `PedidoPortaoPage` quando `ao_vivo: true`, mesma rota de entrada pelo card/push):
  - topo: rótulo "Portaria virtual", selo "● Ao vivo"; vídeo do facial ocupando a largura (mesmo componente de vídeo da `tela_chamada.dart`); indicador "🔇 Ouvindo" enquanto mudo;
  - abaixo do vídeo: a **ficha da IA** (sem transcrição nesta entrega): nome, tipo, documento mascarado, empresa, motivo, selo "Esperado hoje", e a linha "Autorizar cadastra até 23:59" quando `cadastrar`;
  - botões: **FALAR COM O VISITANTE** (contorno), **NEGAR** (contorno) e **AUTORIZAR** (amarelo da marca). Visual Prestare Dark (cantos retos, Barlow Condensed nos rótulos), como a tela de chamada.
  - depois de "Falar": o microfone abre, aparece o controle de mudo/alto-falante da tela de chamada; NEGAR/AUTORIZAR continuam.
- Sem ligação viva (`ao_vivo: false`): a tela mostra a última foto do pedido + ficha + NEGAR/AUTORIZAR (é a `PedidoPortaoPage` de hoje).
- Microfone: o app pede a permissão ao abrir a tela ao vivo e entra com o microfone **já capturado e mudo** (mudo no app e no servidor). Pedir só no "Falar" exigiria renegociar a mídia no meio da ligação — o tipo de re-INVITE que já cortou o vídeo do facial.
- Sai da tela = sai da ligação (desliga o canal de observador). Voltar à tela reentra enquanto o pedido estiver pendente.
- Android e iPhone pela mesma tela Flutter; o card do Android (notificação) e o do iPhone (Live Activity) abrem a tela ao vivo pelo toque. O AUTORIZAR do card continua respondendo direto sem abrir a tela.

## Como fica a decisão depois de assumir

Proposta: depois de "Falar", **NEGAR/AUTORIZAR continuam na tela e decidem o pedido** (mesma rota, mesmas regras). Não há "abrir portão" solto: abrir é sempre o AUTORIZAR do pedido (que abre uma vez e, se for o caso, cadastra até 23:59). Ao decidir, a IA não volta; o morador encerra a ligação quando quiser (ou ela acaba pelo tempo máximo de conversa de hoje).

## Calls do desenho (propostas minhas, para o dono conferir)

- Até **2 observadores** por chamada; o **primeiro que toca "Falar" assume**; os outros saem da ligação com o aviso "<nome> assumiu a conversa" e o pedido passa a ser só dele.
- Aviso de LGPD gravado, **uma vez por chamada** (no primeiro observador), tocado ANTES de o morador receber mídia.
- Microfone capturado mudo na entrada (permissão ao abrir a tela).
- Sem transcrição ao vivo nesta entrega.
- Sem ligação viva, a tela cai no modo sem vídeo (a tela do pedido de hoje).

## Deixado ao builder

- Tipo da ponte da IA (manter `mixing,proxy_media` com `fixarVideo` ou passar a `video_single`/`video_sfu`) conforme a bancada mostrar no SS 3530.
- Token: o `token.js` só aceita os papéis morador/portaria/origem/central — o observador é `papel=morador` + `modo=observar`, e `entrou()` passa a decidir também pelo modo.
- Formato do token de observador (campo novo no token atual de entrada).
- Como o app reaproveita a pilha da `tela_chamada.dart` (componente de vídeo, SIP, TURN TCP no iPhone) sem duplicar.
- Texto exato e forma (som gravado ou fala do agente) do aviso "O morador está acompanhando pela câmera".

## Verificação

- Testes: máquina de estados (`chamada.js`): observador em `ia` entra mudo e não muda estado; assumir passa a `atendida` e dispara a saída da IA; segundo assumir é recusado; fim da chamada derruba observadores; observador fora de `ia` é recusado. API: observar/assumir com vínculo, módulo, pedido pendente, 409s. App: tela ao vivo × sem vídeo, "Falar" pede microfone, sair desliga.
- Visitante sintético 30/30 com o aviso novo.
- **Bancada obrigatória** com o SS 3530 (Boa Vista): iPhone no 4G e no Wi-Fi e Android — vídeo chega ao observador sem congelar, facial não perde vídeo na entrada nem na saída do observador, visitante ouve o aviso antes de o morador ver, "Falar" troca a IA pelo morador, AUTORIZAR abre. Se o vídeo congelar ou cair, a entrega vai para o plano B (fotos) e o dono é avisado.
