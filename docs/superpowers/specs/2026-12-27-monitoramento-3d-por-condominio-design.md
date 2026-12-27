# Monitoramento: 3D por condomínio, fácil de instalar

**Estado:** aprovado pelo dono em 27/12/2026.

## Para quê

Nas palavras do dono: cada condomínio tem o seu modelo 3D; "algo plug and play"; quem monta é o implementador e "tem que
ser fácil"; é para funcionar com câmera IP; com o 3D aberto, o porteiro consegue "visualizar a área onde estão as câmeras
e detectar movimentos". O 3D não pode ser descartado e "vai ser um módulo, se a pessoa vai querer ou não".

**Dá certo se** um implementador que nunca viu a tela monta o 3D no dia da instalação, sem chamar ninguém, e o porteiro
bate o olho e sabe em que lugar há movimento.
**Dá errado se** a montagem exigir trena, programa especial ou ajuste nosso; se o movimento aparecer no lugar errado; ou
se um condomínio enxergar o 3D de outro.

## Caminhos considerados

1. **Planta + câmeras** (seguido): o implementador envia a planta ou desenha as áreas e encaixa cada câmera tocando em 4
   pontos. Fácil de repetir. Onde nenhuma câmera vê, o 3D fica liso.
2. **Escanear com o celular** (mantido, como visual detalhado por cima do caminho 1): cara de foto, mas os escaneamentos
   do piloto saíram com deriva e mesa duplicada, e área aberta tende a ser pior. Não pode ser a única forma de instalar.
3. **IA monta a partir das câmeras**: quase sem trabalho, mas inventa o que não vê e erra distância.

O dono descreveu o resultado que quer; o caminho 1 foi recomendado a ele e confirmado na aprovação deste projeto.

## Módulo opcional

- "Monitoramento 3D" é contratado ou não por condomínio, ligado pela Prestare no CRM, como já é o Interfone. Nasce desligado.
- **Sem o módulo:** câmeras, vídeo e avisos continuam como hoje, sem o 3D e sem a tela de montagem.
- **Com o módulo:** todo condomínio monta o 3D por planta + câmeras. Quem quiser cara de foto acrescenta o escaneamento, que
  se encaixa na mesma planta e nas mesmas câmeras. Sem ele, ou se ele sair ruim, o 3D da planta continua valendo.
- Desligar o módulo esconde o 3D e guarda o que foi montado; religar traz de volta. A API também confere o módulo.

## O que existe hoje

- `Monitoramento_Cameras` guarda as câmeras IP (marca, endereço, canal, área social). Só o síndico cadastra.
- O agente escuta os eventos de pessoa 24 h e já serve a imagem em `/liveview?camera=ID` e `/snapshot?camera=ID`, só no
  próprio PC (127.0.0.1). São fotos em sequência; o terminal facial chega a cerca de 3 por segundo.
- O 3D só conhece duas câmeras fixas (`IdCamera = 'facial' | 'webcam'`) e lê o molde de arquivos locais, em localhost.
- Nada disso foi testado com câmera IP de verdade, só com a simulada.

## Instalação, passo a passo

No PC da portaria, em Monitoramento > Montar o 3D:

    1. O lugar     enviar a planta (foto ou imagem) ou começar em branco
                   desenhar cada área com retângulos: Portaria, Garagem, Piscina...
                   tocar nas duas bordas de uma porta ou vaga: dá o tamanho de tudo
    2. As câmeras  a lista já vem do cadastro
                   escolher a câmera -> tocar 4 pontos do chão na imagem e os mesmos 4 na planta
    3. Conferir    a imagem aparece encaixada no 3D: [Ficou certo] [Ajustar]
                   andar na frente da câmera e ver o boneco no lugar certo

- Salva a cada passo; dá para parar e continuar depois.
- Trocou ou mexeu uma câmera: refaz só o passo 2 dela.
- Pontos ruins (em linha, muito juntos, fora do chão) são recusados na hora, com o motivo em linguagem simples.
- Câmera ainda não encaixada aparece na lista, com vídeo, mas fora do 3D. Um 3D incompleto já funciona.

- **Escaneamento (opcional):** enviar o arquivo do celular e tocar nos mesmos pontos da planta para encaixar. A tela mostra
  antes e depois, e ele escolhe se usa.

## O que o porteiro vê

No alto do Monitoramento, dois botões (pedido do dono):

    [ Câmeras ]  [ 3D ]

- **Câmeras:** as imagens normais, lado a lado; clicar em uma aumenta. **3D:** o condomínio em 3D.
- A tela lembra o último botão usado naquele PC. Os avisos aparecem e tocam nos dois.
- Clicar em uma câmera no 3D abre a imagem dela; "Ver no 3D" faz o caminho de volta.
- Sem o módulo, só existe a tela de Câmeras, sem o botão 3D. Com o módulo e o 3D ainda não montado, o botão leva à montagem
  (síndico) ou avisa que falta montar (porteiro).

No 3D:

- O condomínio em 3D, por andar, com o nome das áreas e a imagem de cada câmera pintada no chão e nas paredes.
- **Movimento:** a área acende onde algo se mexe. Se for pessoa, entra o boneco no lugar dela.
- Clicar na área, no boneco ou na câmera abre a imagem da câmera.
- Aviso aberto (regras de 22/12, sem mudança) pisca na área dele.
- Câmera sem imagem fica cinza, escrito "sem imagem". Nunca mostra imagem velha como se fosse ao vivo.

## Como é feito

- **Dados:** o desenho do local (andares, áreas, escala e o encaixe de cada câmera) é um arquivo JSON por condomínio no
  armazenamento privado (`moldes-3d/<id>/desenho.json`), com as plantas ao lado. Decidido na construção: grava tudo de uma
  vez, sem SQL. Tudo sai junto quando o condomínio é apagado; trocar o molde detalhado no CRM não mexe no desenho.
- **Arquivos** (planta e molde detalhado): bucket privado, em `moldes-3d/<id do condomínio>/`, entregues só pela API, com a
  mesma conferência de condomínio e perfil do Monitoramento. Nunca em endereço público. A purga do condomínio os apaga.
- **Encaixe:** os 4 pares dão a posição, a direção e o foco da câmera. A tela mostra o erro do encaixe e pede um 5º ponto
  quando os 4 não bastam.
- **3D:** `IdCamera` deixa de ser fixo e passa a ser o id do cadastro. As paredes sobem a partir das áreas desenhadas.
- **Movimento, duas fontes:** o evento da própria câmera (24 h) acende a área; a análise da imagem no console dá o ponto
  exato, enquanto a tela está aberta.
- **Preparado para sensores (ESP32, futuro, lembrado pelo dono):** ele quer usar ESP32 com Wi-Fi para perceber movimento onde
  a câmera não pega. Por isso o movimento chega ao 3D como "área X, desde quando, vindo de qual fonte", e não como "câmera
  X". Sensor acende a área; não dá posição exata nem diz quem é. O sensor em si não faz parte destas entregas.
- **Peso no PC:** até 8 câmeras ao vivo ao mesmo tempo, com prioridade para as que têm movimento; as outras atualizam mais
  devagar. O número final sai da medição.
- **O quarto do dono:** é o primeiro molde, no condomínio Boa Vista, com o visual detalhado que já tem. Usa o mesmo caminho
  protegido e segue fora do git.

## Decisões minhas, para o dono conferir

- A montagem é no PC da portaria, e não no celular: a imagem das câmeras só existe nesse PC.
- O implementador entra com o login do síndico, como já é no cadastro de câmera. Não crio um perfil novo agora.
- O tamanho vem de uma medida padrão (porta 0,80 m; vaga 2,50 m) que ele pode corrigir. É aproximado.
- "Movimento" é qualquer coisa que se mexe (carro, animal); os avisos com som continuam só para pessoa.
- O porteiro vê o 3D; só o síndico monta e altera.

## Fora desta entrega

Sensor ESP32 (só o 3D fica pronto para ele), vídeo fora do PC da portaria, gravação, nome da pessoa na câmera IP, conserto automático de escaneamento ruim, câmeras
de marcas além de Intelbras/Dahua e Hikvision, montagem pelo celular.

## Entregas

1. **3D por condomínio, protegido e como módulo**, com o quarto no Boa Vista.
2. **Montar o 3D:** desenho das áreas e encaixe das câmeras.
3. **Movimento das câmeras IP no 3D.**
4. **Escaneamento opcional.**
5. **Prova em campo** com câmera IP de verdade. Antes dela, não prometer a clientes velocidade nem número de câmeras.

## Como sabemos que está pronto

- Sem login, ou com login de outro condomínio, desenho, planta e molde são negados (teste automático e conferência no ar).
- Com câmeras simuladas em posições conhecidas, o boneco cai a até 0,5 m do lugar certo no chão, até 10 m da câmera.
- Sem o módulo, a API nega o 3D e o resto do Monitoramento funciona igual.
- Trocar uma câmera não mexe no encaixe das outras.
- Em campo: alguém que nunca viu a tela encaixa cada câmera em até 5 minutos.
- 8 câmeras simuladas por 10 minutos sem travar o console.
