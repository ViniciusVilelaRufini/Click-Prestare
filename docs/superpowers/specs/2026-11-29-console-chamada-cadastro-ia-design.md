# Console da portaria — chamada encaixada e cadastro com a IA ouvindo — desenho

Data: 29/11/2026. Dono aprovou a abordagem A ("pode seguir com a").

## Intenção

Quando o porteiro atende uma chamada do facial no console (portaria-web; hoje o 00), ele conversa
com o visitante e quase sempre precisa cadastrá-lo. Hoje o card "Atender" e o painel da ligação
(vídeo, Abrir portão, Mudo, Encerrar) flutuam no canto superior direito, com 380 px fixos, por cima
do sistema, e o cadastro é feito à parte. O dono quer:

1. O card de chamada recebida e o painel da ligação encaixados na tela, responsivos, sem cobrir o
   sistema.
2. Durante a ligação, a IA "ouve" o visitante e percebe o nome e o CPF ditos, preenchendo um
   cadastro que o porteiro confirma com um toque — ou o porteiro cadastra à mão no mesmo lugar.

## Metas, não-metas, anti-metas

**Metas**
- Nada do console fica coberto por uma chamada em tela larga; em tela estreita a chamada é uma faixa
  recolhível.
- Nome e CPF ditos pelo visitante aparecem no formulário durante a conversa (sugestão, editável).
- Um botão cadastra o visitante (Pessoa + Visita na unidade escolhida, foto do facial) e, se o
  porteiro quiser, já abre o portão — tudo auditado como ação do porteiro.

**Não-metas**
- A IA não fala nem intervém na conversa do porteiro; só escuta e sugere.
- Não muda o fluxo do 0 (IA), do app do morador nem do Autorizar.
- Não grava áudio nem guarda a transcrição.

**Anti-metas**
- Cadastro saindo sozinho sem o porteiro conferir (o reconhecimento erra nomes: "Mica" × "Érica").
- O vídeo entre facial e console piorar ou cair por causa da escuta.
- CPF em claro em log, em evento de tempo real para outras telas ou em transcrição guardada.

## Abordagens consideradas

- **A (escolhida pelo dono): a IA escuta a ligação humana.** Transcrição ao vivo do áudio do
  visitante; nome e CPF extraídos viram sugestões no formulário. Custo ~US$ 0,024/min de ligação
  atendida pelo porteiro. Não atrasa o atendimento.
- B: a IA atende o 00 antes e passa para o porteiro com o formulário pronto. Mais confiável, reusa o
  que existe, mas o visitante espera ~30 s a mais. Descartada pelo dono.
- C: só cadastro manual melhorado, sem IA. Não atende ao pedido.

## Como (decidido)

### 1. Escuta sem mexer na ponte do vídeo
A ponte facial↔console (2 participantes, áudio+vídeo) não recebe canal novo: um terceiro
participante faria o Asterisk trocar para softmix e arrisca o vídeo (ver voz/src/ia/ponte-ia.js).
A escuta usa **ARI snoop** no canal do facial (`spy: 'in'` = só a voz do visitante) ligado a um canal
`externalMedia` (slin16, como a IA já usa) numa ponte própria de escuta. Começa quando o porteiro
atende uma chamada de facial (facial_portaria ou facial_unidade transferida à portaria) e termina
com a chamada ou quando o porteiro fechar o cadastro.
Liga só onde a IA já está liberada (mesmas travas do condomínio: IA_PORTAO_CONDOMINIOS / flag do CRM)
— minha escolha: reaproveitar a liberação existente em vez de criar uma chave nova.

### 2. Transcrição no Brasil
**Amazon Transcribe Streaming em sa-east-1, pt-BR** (o áudio não sai do Brasil, como o Rekognition).
Dependência nova no voz: `@aws-sdk/client-transcribe-streaming`; permissão
`transcribe:StartStreamTranscription` na role da EC2 do voz. Teto de duração por escuta (ex.: 5 min)
e no máximo N escutas simultâneas (configurável), para controlar custo.

### 3. Extração de nome e CPF (na API)
O voz manda os trechos finais da transcrição para uma rota interna da API (mesmo token interno das
rotas da IA). A API extrai:
- **CPF:** reaproveitar `documentoFalado` / CPF por extenso / dígito verificador já usados pela IA;
  só sugere CPF com dígito válido.
- **Nome:** regra para "meu nome é…/sou o…/aqui é o…" + `nomeProprio`; se a regra não pegar, um
  modelo leve do Bedrock em sa-east-1 com a frase curta (sem CPF no texto enviado; dígitos
  mascarados antes).
A transcrição fica só em memória durante a chamada. Para o console vão só `{ nome?, cpf? }` com
confiança, pelo tempo real, para a sala da portaria daquele condomínio / quem atendeu.

### 4. Console: chamada encaixada (portaria-web, painel-chamada.component e o card de toque)
- **≥ 1100 px:** coluna à direita, fixa, que empurra o conteúdo (o layout principal ganha a coluna;
  nada por cima). Card de toque no topo da coluna; durante a ligação: vídeo, ações, cadastro.
- **< 1100 px:** faixa inferior (bottom sheet) recolhível; recolhida mostra nome do portão, tempo,
  Abrir portão e Encerrar.
- Visual Prestare Dark existente (tokens, tipografia). Respeitar o "faixa no topo" e o z-index do
  painel (memória portaria-web-router-outlet-faixa-topo / console-interfone-tela).

### 5. Cadastro na ligação
Formulário no painel: nome, CPF (opcional), unidade (já preenchida em facial_unidade; seletor em
facial_portaria), tipo (visita/prestador/entrega), foto (snapshot do facial, como a IA já tira),
"visitante autorizou o rosto" (consentimento, desmarcado por padrão).
Campos sugeridos pela IA aparecem marcados "ouvido pela IA — confira" até o porteiro editar ou
confirmar. Botões: **Cadastrar** e **Cadastrar e abrir portão**. Reusa as regras do cadastro da IA
(Pessoa existente por CPF + nome, `nomeProprio`, consentimento antes de enviar ao facial, bloqueio
consultado antes de abrir). Evento de acesso: "Liberado por <porteiro>", nome do visitante.

### 6. LGPD
O aviso "esta conversa pode ser registrada" não toca hoje no 00. Minha escolha: não gravar nada —
só a extração efêmera —, e registrar na auditoria "cadastro assistido pela IA" quando o porteiro
usar uma sugestão. Aviso sonoro no 00 fica como decisão do dono (pendente).

## O que fica para quem constrói
Formato exato do evento de tempo real e da rota interna; nomes dos componentes; como empurrar o
layout (CSS grid no shell do console); limites numéricos de custo; reaproveitamento do formulário de
visitante já existente no portaria-web, se servir.

## Testes
Unitários: extração (CPF por extenso, dígito inválido descartado, nomes com "meu nome é"), regras do
cadastro, componente responsivo (larguras 1440/1024/390). Voz: escuta liga/desliga com a chamada,
não entra na ponte do vídeo, teto de tempo. Bancada: 00 no facial do Boa Vista, falar nome e CPF,
conferir sugestão, cadastrar e abrir; vídeo sem degradação.

## Decisões do construtor resolvidas (revisão do desenho, 29/11)
Todas são escolhas minhas (controlador), corrigíveis pelo dono:
1. **Canal escutado:** o snoop (`spy: 'in'`) é no canal do facial (`canalOrigem` da chamada), criado
   no momento em que o porteiro entra na ponte (qualquer caminho: 00 direto ou facial_unidade
   transferida). Não há escuta enquanto a IA ou o morador estão na ponte.
2. **Destino da sugestão:** só o porteiro que atendeu (o socket/usuário que entrou na chamada), por
   um evento próprio com o id da chamada. Mandar o CPF em claro para esse porteiro é aceito — ele
   mesmo o digitaria; nenhum outro console recebe.
3. **Escuta é acréscimo:** o formulário manual funciona sempre. O painel mostra um estado discreto:
   "IA ouvindo", "escuta indisponível" ou "escuta encerrada" (teto de tempo/simultaneidade); a
   escuta nunca bloqueia nada.
4. **Vídeo:** o snoop não entra na ponte facial↔console. Primeira tarefa do plano é a escuta isolada
   no voz com testes do ARI simulado e checagem de que a ponte continua com 2 canais; a prova final
   de vídeo é a bancada do dono.
5. **Cadastro:** rota nova da API para o porteiro, reaproveitando o serviço de cadastro da IA
   (Pessoa por CPF+nome, nomeProprio, consentimento, foto do facial) e consultando bloqueio no
   servidor antes de abrir; auditoria como ação do porteiro.
6. **Escopo:** mesmo escopo da IA (hoje só Boa Vista).
7. **LGPD na bancada:** a escuta liga no Boa Vista, onde só há dados de teste; o aviso sonoro no 00
   (pendente do dono) é obrigatório antes de qualquer condomínio com visitantes reais.
8. **Tetos:** 5 min por escuta e 5 escutas simultâneas (configuráveis por env); ao bater o teto a
   escuta para e o painel mostra "escuta encerrada".
