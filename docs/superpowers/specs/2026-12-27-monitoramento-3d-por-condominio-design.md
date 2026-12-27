# Monitoramento: 3D por condomínio, fácil de instalar

**Estado:** aguardando a aprovação do dono (27/12/2026). Nada programado.

## Para quê

Nas palavras do dono: cada condomínio tem o seu modelo 3D; "algo plug and play"; quem monta é o implementador e "tem que
ser fácil"; é para funcionar com câmera IP; com o 3D aberto, o porteiro consegue "visualizar a área onde estão as câmeras
e detectar movimentos".

**Dá certo se** um implementador que nunca viu a tela monta o 3D no dia da instalação, sem chamar ninguém, e o porteiro
bate o olho e sabe em que lugar há movimento.
**Dá errado se** a montagem exigir trena, programa especial ou ajuste nosso; se o movimento aparecer no lugar errado; ou
se um condomínio enxergar o 3D de outro.

## Caminhos considerados

1. **Planta + câmeras** (seguido): o implementador envia a planta ou desenha as áreas e encaixa cada câmera tocando em 4
   pontos. Fácil de repetir. Onde nenhuma câmera vê, o 3D fica liso.
2. **Escanear com o celular**: visual de foto, mas os escaneamentos do piloto saíram com deriva e mesa duplicada, e área
   aberta tende a ser pior.
3. **IA monta a partir das câmeras**: quase sem trabalho, mas inventa o que não vê e erra distância.

O dono descreveu o resultado que quer e não escolheu a técnica. O caminho 1 foi recomendado a ele e é o que este projeto
detalha; a aprovação deste documento é que o confirma.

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

## O que o porteiro vê

- O condomínio em 3D, por andar, com o nome das áreas e a imagem de cada câmera pintada no chão e nas paredes.
- **Movimento:** a área acende onde algo se mexe. Se for pessoa, entra o boneco no lugar dela.
- Clicar na área, no boneco ou na câmera abre a imagem da câmera.
- Aviso aberto (regras de 22/12, sem mudança) pisca na área dele.
- Câmera sem imagem fica cinza, escrito "sem imagem". Nunca mostra imagem velha como se fosse ao vivo.

## Como é feito

- **Dados:** o desenho do local (áreas, andares, escala) é um JSON por condomínio em tabela nova; o encaixe da câmera é uma
  coluna nova em `Monitoramento_Cameras`. Tudo sai junto quando o condomínio é apagado. SQL só acrescenta.
- **Arquivos** (planta e molde detalhado): bucket privado, em `moldes-3d/<id do condomínio>/`, entregues só pela API, com a
  mesma conferência de condomínio e perfil do Monitoramento. Nunca em endereço público. A purga do condomínio os apaga.
- **Encaixe:** os 4 pares dão a posição, a direção e o foco da câmera. A tela mostra o erro do encaixe e pede um 5º ponto
  quando os 4 não bastam.
- **3D:** `IdCamera` deixa de ser fixo e passa a ser o id do cadastro. As paredes sobem a partir das áreas desenhadas.
- **Movimento, duas fontes:** o evento da própria câmera (24 h) acende a área; a análise da imagem no console dá o ponto
  exato, enquanto a tela está aberta.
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

Vídeo fora do PC da portaria, gravação, nome da pessoa na câmera IP, molde com cara de foto para todo condomínio, câmeras
de marcas além de Intelbras/Dahua e Hikvision, montagem pelo celular.

## Entregas

1. **3D por condomínio, protegido**, com o quarto no Boa Vista.
2. **Montar o 3D:** desenho das áreas e encaixe das câmeras.
3. **Movimento das câmeras IP no 3D.**
4. **Prova em campo** com câmera IP de verdade. Antes dela, não prometer a clientes velocidade nem número de câmeras.

## Como sabemos que está pronto

- Sem login, ou com login de outro condomínio, desenho, planta e molde são negados (teste automático e conferência no ar).
- Com câmeras simuladas em posições conhecidas, o boneco cai a até 0,5 m do lugar certo no chão, até 10 m da câmera.
- Trocar uma câmera não mexe no encaixe das outras.
- Em campo: alguém que nunca viu a tela encaixa cada câmera em até 5 minutos.
- 8 câmeras simuladas por 10 minutos sem travar o console.
