import { PULAR, RoteiroGuia } from './roteiros-tipos';

/** Roteiros de Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos. */
export const ROTEIROS_SERVICOS: readonly RoteiroGuia[] = [
  // ───────────────────────── Encomendas ─────────────────────────
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-novo',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Clique em "Receber encomenda", no alto da tela. Abre a gaveta "Receber nova encomenda".',
      },
      {
        ancora: 'encomenda-foto',
        rota: '/encomendas',
        espera: 'clique',
        texto: `Clique em "Tirar foto" e fotografe a etiqueta do volume: o sistema lê a etiqueta e preenche descrição, destinatário e transportadora sozinho (confira depois). ${PULAR}`,
      },
      {
        ancora: 'encomenda-codigo',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Código de Rastreio / Etiqueta", digite o código da etiqueta (ou use "Escanear Etiqueta" com a câmera). É opcional. ${PULAR}`,
      },
      {
        ancora: 'encomenda-descricao',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Descrição do volume", descreva o pacote (ex.: caixa pequena Mercado Livre). É obrigatório.',
      },
      {
        ancora: 'encomenda-destinatario',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Destinatário (Bloco / Apto)", escolha a unidade do morador que vai receber o pacote. É obrigatório.',
      },
      {
        ancora: 'encomenda-transportadora',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Recebido de (transportadora)", digite quem trouxe (ex.: Correios) ou clique em um dos atalhos abaixo do campo. É opcional. ${PULAR}`,
      },
      {
        ancora: 'encomenda-salvar',
        rota: '/encomendas',
        espera: 'nada',
        texto:
          'Confira os dados e clique em "Confirmar recebimento" quando terminar. A encomenda entra como "Aguardando retirada" e o morador é avisado pelo app.',
      },
    ],
  },
  {
    id: 'entregar-encomenda-morador',
    titulo: 'Entregar a encomenda ao morador (registrar a retirada)',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-busca',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Buscar por volume, apto, bloco...", digite a unidade ou o volume para achar a encomenda. ${PULAR}`,
      },
      {
        ancora: 'encomendas-retirar',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Na linha da encomenda (status "Aguardando"), clique em "Marcar retirada". Abre "Registrar Retirada de Encomenda".',
      },
      {
        ancora: 'retirada-nome',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Quem está retirando?", digite o nome completo de quem pegou (o campo sugere os moradores da unidade). É obrigatório.',
      },
      {
        ancora: 'retirada-parentesco',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Relação/Vínculo", escolha quem é a pessoa (Morador, Familiar, Pessoa Autorizada, Funcionário do morador ou Outro). É obrigatório: fica no comprovante.',
      },
      {
        ancora: 'retirada-documento',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Documento / RG (Opcional)", digite o documento de quem retirou. ${PULAR}`,
      },
      {
        ancora: 'retirada-foto',
        rota: '/encomendas',
        espera: 'clique',
        texto: `Se quiser comprovar com foto, clique em "Tirar Foto (Webcam)" e depois em "Capturar". ${PULAR}`,
      },
      {
        ancora: 'retirada-assinatura',
        rota: '/encomendas',
        espera: 'clique',
        texto: `Se quiser, peça para a pessoa assinar com o dedo ou o mouse no quadro "Assinatura Digital (Opcional)". ${PULAR}`,
      },
      {
        ancora: 'retirada-confirmar',
        rota: '/encomendas',
        espera: 'nada',
        texto: 'Clique em "Confirmar Retirada" quando terminar. A encomenda passa para "Retirada" e o recibo fica guardado.',
      },
    ],
  },
  {
    id: 'retirar-encomendas-lote',
    titulo: 'Entregar várias encomendas da mesma unidade de uma vez (retirar lote)',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-selecionar',
        rota: '/encomendas',
        espera: 'clique',
        texto:
          'Marque a caixinha na linha de cada encomenda "Aguardando" que será entregue. Só dá para marcar encomendas da mesma unidade. As caixinhas só aparecem na tabela (tela larga); em tela estreita entregue uma a uma.',
      },
      {
        ancora: 'encomendas-retirar-lote',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Na barra preta que aparece embaixo, clique em "Retirar Lote".',
      },
      {
        ancora: 'retirada-nome',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Quem está retirando?", digite o nome completo de quem pegou os volumes. É obrigatório.',
      },
      {
        ancora: 'retirada-parentesco',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Relação/Vínculo", escolha quem é a pessoa. É obrigatório e vale para todas as encomendas do lote.',
      },
      {
        ancora: 'retirada-confirmar',
        rota: '/encomendas',
        espera: 'nada',
        texto: 'Clique em "Confirmar Retirada" quando terminar. Todas as encomendas marcadas passam para "Retirada".',
      },
    ],
  },
  {
    id: 'notificar-morador-encomenda',
    titulo: 'Avisar de novo o morador sobre uma encomenda (notificar)',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-busca',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Buscar por volume, apto, bloco...", digite a unidade ou o volume da encomenda. ${PULAR}`,
      },
      {
        ancora: 'encomendas-notificar',
        rota: '/encomendas',
        espera: 'nada',
        texto:
          'Na linha da encomenda "Aguardando", clique no sino (ou em "Notificar" no celular) para mandar o aviso ao morador de novo. Se ninguém da unidade tiver aviso de encomendas ligado, aparece "Ninguém foi avisado".',
      },
    ],
  },
  {
    id: 'corrigir-unidade-encomenda',
    titulo: 'Corrigir a unidade de uma encomenda lançada errada',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-busca',
        rota: '/encomendas',
        espera: 'preencher',
        texto: `Em "Buscar por volume, apto, bloco...", digite o volume ou a unidade errada para achar a encomenda. ${PULAR}`,
      },
      {
        ancora: 'encomendas-corrigir',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Na linha da encomenda "Aguardando", clique no lápis (ou em "Corrigir unidade" no celular). Só dá para corrigir antes da retirada.',
      },
      {
        ancora: 'correcao-unidade',
        rota: '/encomendas',
        espera: 'preencher',
        texto: 'Em "Unidade certa", escolha a unidade correta. É obrigatório.',
      },
      {
        ancora: 'correcao-salvar',
        rota: '/encomendas',
        espera: 'nada',
        texto: 'Clique em "Salvar" quando terminar. Os moradores da unidade certa recebem o aviso da encomenda.',
      },
    ],
  },
  {
    id: 'confirmar-chegada-encomenda',
    titulo: 'Confirmar a chegada de uma encomenda avisada pelo morador ("A chegar")',
    tela: 'Encomendas',
    passos: [
      {
        ancora: 'menu-encomendas',
        rota: '/encomendas',
        espera: 'rota',
        texto: 'Abra a tela Encomendas no menu.',
      },
      {
        ancora: 'encomendas-filtro-status',
        rota: '/encomendas',
        espera: 'clique',
        texto: 'Clique em "A chegar" para ver só as encomendas que o morador avisou que estão a caminho.',
      },
      {
        ancora: 'encomendas-receber-chegar',
        rota: '/encomendas',
        espera: 'nada',
        texto: 'Quando o pacote chegar, clique em "Receber" na linha da encomenda. Ela passa para "Aguardando" e o morador é avisado.',
      },
    ],
  },

  // ───────────────────────── Delivery ─────────────────────────
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-novo',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Na aba "Fila", clique em "+ Entregador chegou". Abre o quadro "Entregador chegou" ao lado da lista.',
      },
      {
        ancora: 'delivery-unidade',
        rota: '/delivery',
        espera: 'preencher',
        texto: 'Em "Unidade", digite o bloco e o número (ex.: A106). É obrigatório.',
      },
      {
        ancora: 'delivery-unidade-lista',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Clique na unidade certa na lista que apareceu abaixo do campo. Se aparecer "Mais de uma unidade", escolha a correta.',
      },
      {
        ancora: 'delivery-entregador-lista',
        rota: '/delivery',
        espera: 'clique',
        texto:
          'Em "Entregador", busque por nome, placa, telefone ou documento e clique na pessoa na lista. É obrigatório. Primeira vez dele aqui? Clique em "Cadastrar novo entregador", digite o nome (obrigatório) e clique em "Salvar entregador"; depois clique em "Pular passo". Entregador "Bloqueado" não pode ser escolhido.',
      },
      {
        ancora: 'delivery-plataforma',
        rota: '/delivery',
        espera: 'clique',
        texto: `Em "Plataforma", clique em iFood, Rappi etc. (ou "Outra" e digite o nome). É opcional. ${PULAR}`,
      },
      {
        ancora: 'delivery-entrega',
        rota: '/delivery',
        espera: 'clique',
        texto: `Em "Entrega", escolha "Entregador sobe" (vai até a unidade) ou "Morador busca na portaria". Já vem marcado "Entregador sobe". ${PULAR}`,
      },
      {
        ancora: 'delivery-autorizacao',
        rota: '/delivery',
        espera: 'clique',
        texto: `Em "Autorização" (só aparece se o entregador sobe), escolha "Pedir ao morador pelo app" ou "Morador já autorizou (ligação/interfone)". ${PULAR}`,
      },
      {
        ancora: 'delivery-observacao',
        rota: '/delivery',
        espera: 'preencher',
        texto: `Em "Observação", escreva algo útil para o turno, se precisar (até 500 caracteres). É opcional. ${PULAR}`,
      },
      {
        ancora: 'delivery-registrar',
        rota: '/delivery',
        espera: 'nada',
        texto:
          'Clique no botão verde quando terminar. O texto muda conforme a escolha: "Registrar e pedir autorização", "Registrar e liberar subida" ou "Registrar e deixar na portaria". A entrega aparece na "Fila ativa".',
      },
    ],
  },
  {
    id: 'cadastrar-entregador-delivery',
    titulo: 'Cadastrar um entregador de delivery',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-abas',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Clique na aba "Entregadores", no alto da tela.',
      },
      {
        ancora: 'delivery-ent-busca',
        rota: '/delivery',
        espera: 'preencher',
        texto: `Antes de cadastrar, pesquise o nome, telefone, placa ou documento para ver se ele já existe. ${PULAR}`,
      },
      {
        ancora: 'delivery-ent-nome',
        rota: '/delivery',
        espera: 'preencher',
        texto:
          'No quadro "Novo entregador", digite o "Nome". É obrigatório. Telefone, CPF ou RG, Plataforma, Veículo e Placa logo abaixo são opcionais, mas ajudam a achar a pessoa depois.',
      },
      {
        ancora: 'delivery-ent-salvar',
        rota: '/delivery',
        espera: 'nada',
        texto: 'Clique em "Salvar entregador" quando terminar. Ele passa a aparecer na lista ao registrar uma entrega.',
      },
    ],
  },
  {
    id: 'liberar-entrega-delivery',
    titulo: 'Atender uma entrega da fila (pedir autorização, liberar a subida ou dar saída)',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-fila-linha',
        rota: '/delivery',
        espera: 'clique',
        texto:
          'Na aba "Fila", clique na entrega na "Fila ativa" (a busca acima da lista encontra por unidade, nome, telefone ou placa). O painel com os detalhes e as ações abre ao lado.',
      },
      {
        ancora: 'delivery-identificar',
        rota: '/delivery',
        espera: 'preencher',
        texto: `Se a entrega veio sem entregador identificado, escolha o entregador em "Identificar entregador" (ou "+ Cadastrar novo entregador"). ${PULAR}`,
      },
      {
        ancora: 'delivery-acao-principal',
        rota: '/delivery',
        espera: 'nada',
        texto:
          'Clique no botão principal do painel quando for a hora. Ele muda conforme a situação: "Registrar chegada", "Pedir autorização ao morador", "Liberar subida", "Deixar na portaria" ou "Entregador saiu". Liberar aqui não abre o portão pelo sistema: abra pelo meio de sempre.',
      },
    ],
  },
  {
    id: 'confirmar-retirada-delivery',
    titulo: 'Confirmar a retirada de um delivery deixado na portaria',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-fila-linha',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Na "Fila ativa", clique na entrega com status "Na portaria" (use a busca para achar pela unidade).',
      },
      {
        ancora: 'delivery-retirada-form',
        rota: '/delivery',
        espera: 'clique',
        texto:
          'No quadro de retirada, clique no nome do morador que veio buscar (os moradores da unidade aparecem como botões). Se for outra pessoa, clique em "Outra pessoa" e digite o nome em "Quem retirou?". É obrigatório.',
      },
      {
        ancora: 'delivery-retirada-relacao',
        rota: '/delivery',
        espera: 'preencher',
        texto: `Em "Relação com o morador", escolha o vínculo. É obrigatório; se você clicou no botão de um morador, já vem como "Morador". ${PULAR}`,
      },
      {
        ancora: 'delivery-retirada-confirmar',
        rota: '/delivery',
        espera: 'nada',
        texto: 'Clique em "Confirmar retirada" quando terminar. A entrega sai da fila como concluída.',
      },
    ],
  },
  {
    id: 'recusar-entrega-delivery',
    titulo: 'Recusar uma entrega de delivery',
    tela: 'Delivery',
    passos: [
      {
        ancora: 'menu-delivery',
        rota: '/delivery',
        espera: 'rota',
        texto: 'Abra a tela Delivery no menu.',
      },
      {
        ancora: 'delivery-fila-linha',
        rota: '/delivery',
        espera: 'clique',
        texto: 'Na "Fila ativa", clique na entrega que será recusada (ex.: pedido que o morador não reconhece).',
      },
      {
        ancora: 'delivery-recusar',
        rota: '/delivery',
        espera: 'clique',
        texto: 'No painel, clique em "Recusar entrega". Entrega já liberada não pode ser recusada: nela o botão é "Cancelar registro (engano)".',
      },
      {
        ancora: 'delivery-motivo',
        rota: '/delivery',
        espera: 'preencher',
        texto: 'Em "Motivo da recusa", escreva por que recusou (ex.: pedido não reconhecido pelo morador). É obrigatório.',
      },
      {
        ancora: 'delivery-motivo-confirmar',
        rota: '/delivery',
        espera: 'nada',
        texto: 'Clique em "Confirmar recusa" quando terminar. A entrega sai da fila como "Recusada" e o motivo fica na linha do tempo.',
      },
    ],
  },

  // ───────────────────────── Ocorrências ─────────────────────────
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencias-nova',
        rota: '/ocorrencias',
        espera: 'clique',
        texto: 'Clique em "Registrar ocorrência", no alto da tela. Abre a gaveta "Registrar nova ocorrência".',
      },
      {
        ancora: 'ocorrencia-categoria',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto:
          'Em "Categoria", escolha o tipo do problema (ex.: Barulho, Manutenção). Ao lado de cada categoria aparece a prioridade. É obrigatório.',
      },
      {
        ancora: 'ocorrencia-descricao',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: 'Em "Descrição detalhada", escreva o que aconteceu, onde e quando (ex.: vazamento no corredor do 3º andar, desde as 14h). É obrigatório.',
      },
      {
        ancora: 'ocorrencia-registrar',
        rota: '/ocorrencias',
        espera: 'nada',
        texto:
          'Confira e clique em "Registrar" quando terminar. A ocorrência entra como "Pendente", com o prazo (SLA) da categoria.',
      },
    ],
  },
  {
    id: 'atender-ocorrencia',
    titulo: 'Marcar uma ocorrência como ciente (em andamento) e atribuir um responsável',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencias-filtro',
        rota: '/ocorrencias',
        espera: 'clique',
        texto: 'Clique em "Pendentes" para ver só as ocorrências que ainda ninguém atendeu.',
      },
      {
        ancora: 'ocorrencia-atribuir',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: `No cartão da ocorrência, escolha um funcionário na lista "Atribuir responsável" (começa em "Não atribuída"). É opcional. ${PULAR}`,
      },
      {
        ancora: 'ocorrencia-ciente',
        rota: '/ocorrencias',
        espera: 'nada',
        texto:
          'Clique em "Marcar como ciente" no cartão e confirme na janela que abrir. A ocorrência passa para "Em andamento" e o morador vê a mudança.',
      },
    ],
  },
  {
    id: 'solucionar-ocorrencia',
    titulo: 'Concluir (solucionar) uma ocorrência',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencias-filtro',
        rota: '/ocorrencias',
        espera: 'clique',
        texto: 'Clique em "Em andamento" (ou "Pendentes") para achar a ocorrência que foi resolvida.',
      },
      {
        ancora: 'ocorrencia-solucionar',
        rota: '/ocorrencias',
        espera: 'nada',
        texto:
          'No cartão da ocorrência, clique em "Solucionar" e confirme na janela que abrir. Ela passa para "Solucionado"; se foi engano, o botão "Reabrir" volta para "Pendente".',
      },
    ],
  },
  {
    id: 'responder-ocorrencia',
    titulo: 'Escrever a resposta da administração em uma ocorrência',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencia-responder',
        rota: '/ocorrencias',
        espera: 'clique',
        texto:
          'No cartão da ocorrência, clique em "Responder publicamente" (ou "Editar resposta" se já existir uma). A resposta aparece para o morador no app.',
      },
      {
        ancora: 'ocorrencia-resposta-texto',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: 'Digite a atualização para o morador (ex.: técnico agendado para amanhã de manhã). É obrigatório.',
      },
      {
        ancora: 'ocorrencia-resposta-salvar',
        rota: '/ocorrencias',
        espera: 'nada',
        texto: 'Clique em "Salvar" quando terminar.',
      },
    ],
  },
  {
    id: 'conversar-ocorrencia',
    titulo: 'Conversar com o morador sobre uma ocorrência (chat)',
    tela: 'Ocorrências',
    passos: [
      {
        ancora: 'menu-ocorrencias',
        rota: '/ocorrencias',
        espera: 'rota',
        texto: 'Abra a tela Ocorrências no menu.',
      },
      {
        ancora: 'ocorrencia-conversar',
        rota: '/ocorrencias',
        espera: 'clique',
        texto: 'No cartão da ocorrência, clique em "Conversar". O botão não aparece em ocorrência já solucionada nem nas abertas pelo sistema.',
      },
      {
        ancora: 'ocorrencia-chat-texto',
        rota: '/ocorrencias',
        espera: 'preencher',
        texto: 'Em "Digite uma mensagem...", escreva o que quer dizer ao morador.',
      },
      {
        ancora: 'ocorrencia-chat-enviar',
        rota: '/ocorrencias',
        espera: 'nada',
        texto: 'Clique no botão de enviar (o aviãozinho) quando terminar. O morador recebe a mensagem no app.',
      },
    ],
  },

  // ───────────────────────── Comunicados ─────────────────────────
  {
    id: 'publicar-comunicado',
    titulo: 'Publicar um comunicado para os moradores',
    tela: 'Comunicados',
    passos: [
      {
        ancora: 'menu-comunicados',
        rota: '/comunicados',
        espera: 'rota',
        texto: 'Abra a tela Comunicados no menu.',
      },
      {
        ancora: 'comunicados-novo',
        rota: '/comunicados',
        espera: 'clique',
        texto: 'Clique em "Novo comunicado", no alto da tela. Abre a gaveta "Novo comunicado".',
      },
      {
        ancora: 'comunicado-titulo',
        rota: '/comunicados',
        espera: 'preencher',
        texto: 'Em "Título", escreva o assunto em poucas palavras (ex.: Manutenção da piscina). É obrigatório.',
      },
      {
        ancora: 'comunicado-descricao',
        rota: '/comunicados',
        espera: 'preencher',
        texto: `Em "Descrição", escreva os detalhes: dia, horário e o que os moradores devem fazer. É opcional. ${PULAR}`,
      },
      {
        ancora: 'comunicado-publicar',
        rota: '/comunicados',
        espera: 'nada',
        texto: 'Confira e clique em "Publicar" quando terminar. O comunicado fica visível para todos os moradores.',
      },
    ],
  },
  {
    id: 'editar-comunicado',
    titulo: 'Editar um comunicado já publicado',
    tela: 'Comunicados',
    passos: [
      {
        ancora: 'menu-comunicados',
        rota: '/comunicados',
        espera: 'rota',
        texto: 'Abra a tela Comunicados no menu.',
      },
      {
        ancora: 'comunicado-editar',
        rota: '/comunicados',
        espera: 'clique',
        texto: 'No comunicado que quer mudar, clique no lápis ("Editar"), à direita da data. Abre a gaveta "Editar comunicado".',
      },
      {
        ancora: 'comunicado-titulo',
        rota: '/comunicados',
        espera: 'preencher',
        texto: 'Corrija o "Título" (obrigatório) e, se precisar, a "Descrição" logo abaixo.',
      },
      {
        ancora: 'comunicado-publicar',
        rota: '/comunicados',
        espera: 'nada',
        texto: 'Clique em "Salvar alterações" quando terminar.',
      },
    ],
  },
  {
    id: 'excluir-comunicado',
    titulo: 'Excluir um comunicado',
    tela: 'Comunicados',
    passos: [
      {
        ancora: 'menu-comunicados',
        rota: '/comunicados',
        espera: 'rota',
        texto: 'Abra a tela Comunicados no menu.',
      },
      {
        ancora: 'comunicado-excluir',
        rota: '/comunicados',
        espera: 'nada',
        texto:
          'No comunicado que quer apagar, clique na lixeira ("Excluir") e confirme em "Excluir" na janela que abrir. Ele sai do console e do app dos moradores e não dá para desfazer.',
      },
    ],
  },

  // ───────────────────────── Áreas Sociais ─────────────────────────
  {
    id: 'reservar-area-social',
    titulo: 'Agendar uma área social (salão, churrasqueira...) para um morador',
    tela: 'Áreas Sociais',
    passos: [
      {
        ancora: 'menu-areas-sociais',
        rota: '/areas-sociais',
        espera: 'rota',
        texto: 'Abra a tela Áreas Sociais no menu.',
      },
      {
        ancora: 'areas-agendar',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Na aba "Espaços de Lazer", clique em "Agendar" no cartão do espaço que o morador quer. Abre a gaveta "Agendar Reserva".',
      },
      {
        ancora: 'reserva-apto-busca',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: `Em "Apartamento do morador", digite o bloco ou o apartamento para filtrar a lista. ${PULAR}`,
      },
      {
        ancora: 'reserva-apto-lista',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Clique no apartamento do morador na lista. É obrigatório.',
      },
      {
        ancora: 'reserva-data',
        rota: '/areas-sociais',
        espera: 'clique',
        texto:
          'Em "Data da reserva", clique em "Hoje", "Amanhã", "Depois de amanhã", "Próx. sábado" ou escolha a data no campo. Abaixo aparecem os horários já ocupados nesse dia. É obrigatório.',
      },
      {
        ancora: 'reserva-horario',
        rota: '/areas-sociais',
        espera: 'clique',
        texto:
          'Em "Horário", clique em um período pronto ou preencha "Início" e "Término" (o término precisa ser depois do início). Os botões de duração (1h a 4h) completam o término sozinhos. É obrigatório.',
      },
      {
        ancora: 'reserva-convidados',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: `Em "Número de convidados (opcional)", digite o total de pessoas, contando o morador. Não pode passar da capacidade do espaço. ${PULAR}`,
      },
      {
        ancora: 'reserva-confirmar',
        rota: '/areas-sociais',
        espera: 'nada',
        texto:
          'Clique em "Confirmar Reserva" quando terminar. A reserva criada pela portaria já nasce aprovada; se aparecer um erro vermelho, leia a mensagem (ex.: horário já ocupado), ajuste e tente de novo.',
      },
    ],
  },
  {
    id: 'aprovar-reserva-area',
    titulo: 'Aprovar uma reserva de área social pendente',
    tela: 'Áreas Sociais',
    passos: [
      {
        ancora: 'menu-areas-sociais',
        rota: '/areas-sociais',
        espera: 'rota',
        texto: 'Abra a tela Áreas Sociais no menu.',
      },
      {
        ancora: 'areas-abas',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Clique na aba "Solicitações de Reserva" (o número ao lado é a quantidade de pendentes).',
      },
      {
        ancora: 'areas-reservas-filtro',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Clique em "Pendentes" para ver só os pedidos que esperam resposta.',
      },
      {
        ancora: 'areas-aprovar',
        rota: '/areas-sociais',
        espera: 'nada',
        texto:
          'No pedido, clique em "Aprovar" para liberar o horário. Para negar, clique em "Recusar" e, na janela, escreva o motivo (opcional; o morador recebe na notificação) e clique em "Recusar". Clicar no nome do espaço abre os detalhes da reserva.',
      },
    ],
  },
  {
    id: 'cancelar-reserva-area',
    titulo: 'Cancelar uma reserva aprovada de área social',
    tela: 'Áreas Sociais',
    passos: [
      {
        ancora: 'menu-areas-sociais',
        rota: '/areas-sociais',
        espera: 'rota',
        texto: 'Abra a tela Áreas Sociais no menu.',
      },
      {
        ancora: 'areas-abas',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Clique na aba "Solicitações de Reserva".',
      },
      {
        ancora: 'areas-cancelar-reserva',
        rota: '/areas-sociais',
        espera: 'nada',
        texto:
          'Na reserva aprovada que ainda não aconteceu, clique em "Cancelar reserva" e confirme na janela. O horário fica livre e o morador vê a reserva como cancelada. A lista "Ativas" mostra só as que ainda valem; "Todas" mostra também as canceladas e recusadas.',
      },
    ],
  },
  {
    id: 'cadastrar-espaco-lazer',
    titulo: 'Cadastrar um espaço de lazer (salão, churrasqueira, academia...)',
    tela: 'Áreas Sociais',
    passos: [
      {
        ancora: 'menu-areas-sociais',
        rota: '/areas-sociais',
        espera: 'rota',
        texto: 'Abra a tela Áreas Sociais no menu.',
      },
      {
        ancora: 'areas-novo-espaco',
        rota: '/areas-sociais',
        espera: 'clique',
        texto: 'Clique em "Cadastrar Espaço", no alto da tela. Abre a gaveta "Novo Espaço de Lazer".',
      },
      {
        ancora: 'area-nome',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: 'Em "Nome do Espaço", digite o nome (ex.: Salão de Festas Principal). É obrigatório.',
      },
      {
        ancora: 'area-capacidade',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: `Em "Capacidade Máxima", digite o número de pessoas que o espaço comporta. ${PULAR}`,
      },
      {
        ancora: 'area-limite',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: `Em "Limite de reservas por apartamento no mês", digite o máximo por unidade (vazio = sem limite). ${PULAR}`,
      },
      {
        ancora: 'area-regras-reserva',
        rota: '/areas-sociais',
        espera: 'clique',
        texto:
          'Marque as regras de reserva que valem para este espaço: "Exigir solicitação de reserva prévia", "Exigir aprovação manual do síndico" e "Exigir confirmação de presença até 30 min antes" (sem confirmar, a reserva é cancelada). Clique em uma caixinha para continuar; não marcar nenhuma também vale.',
      },
      {
        ancora: 'area-horarios',
        rota: '/areas-sociais',
        espera: 'clique',
        texto:
          'Em "Horários de funcionamento", defina quando o morador pode reservar: clique em "Adicionar horário" no dia desejado (e preencha início e fim) ou no atalho "08:00 às 22:00, todos os dias". É obrigatório: sem horário o botão de salvar fica desabilitado.',
      },
      {
        ancora: 'area-regras',
        rota: '/areas-sociais',
        espera: 'preencher',
        texto: `Em "Regras do Espaço (opcional)", escreva as regras de uso (ex.: proibido som após 22h); o morador aceita antes de reservar. ${PULAR}`,
      },
      {
        ancora: 'area-salvar',
        rota: '/areas-sociais',
        espera: 'nada',
        texto: 'Clique em "Confirmar Cadastro" quando terminar. A foto do espaço é opcional (enviar arquivo ou colar URL).',
      },
    ],
  },

  // ───────────────────────── Assembleias ─────────────────────────
  {
    id: 'agendar-assembleia',
    titulo: 'Agendar (convocar) uma assembleia',
    tela: 'Assembleias',
    passos: [
      {
        ancora: 'menu-assembleias',
        rota: '/assembleias',
        espera: 'rota',
        texto: 'Abra a tela Assembleias no menu.',
      },
      {
        ancora: 'assembleias-agendar',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "Agendar Assembleia", no alto da tela. Abre a gaveta "Convocação de Assembleia".',
      },
      {
        ancora: 'assembleia-titulo',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Título Oficial", digite o nome da convocação (ex.: Assembleia Geral Extraordinária). É obrigatório.',
      },
      {
        ancora: 'assembleia-descricao',
        rota: '/assembleias',
        espera: 'preencher',
        texto: `Em "Pauta Principal / Descrição", liste os itens a deliberar. É opcional. ${PULAR}`,
      },
      {
        ancora: 'assembleia-data',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Data", escolha o dia da assembleia. É obrigatório.',
      },
      {
        ancora: 'assembleia-hora',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Horário", digite a hora (ex.: 19:30). É obrigatório.',
      },
      {
        ancora: 'assembleia-local',
        rota: '/assembleias',
        espera: 'preencher',
        texto: `Em "Local Físico", digite onde será (ex.: Salão de festas). Preencha o local ou o link da videoconferência (basta um dos dois). ${PULAR}`,
      },
      {
        ancora: 'assembleia-link',
        rota: '/assembleias',
        espera: 'preencher',
        texto: `Em "Link Videoconferência", cole o endereço da reunião online (ex.: https://meet...). ${PULAR}`,
      },
      {
        ancora: 'assembleia-salvar',
        rota: '/assembleias',
        espera: 'nada',
        texto:
          'Confira tudo e clique em "Concluir Agendamento". O sistema pede uma confirmação em "Convocar": ao confirmar, TODOS os moradores são avisados na hora, exatamente com o que está escrito aqui.',
      },
    ],
  },
  {
    id: 'criar-enquete',
    titulo: 'Criar uma enquete para os moradores',
    tela: 'Assembleias',
    passos: [
      {
        ancora: 'menu-assembleias',
        rota: '/assembleias',
        espera: 'rota',
        texto: 'Abra a tela Assembleias no menu.',
      },
      {
        ancora: 'assembleias-enquete-nova',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "Nova Enquete", no alto da tela. Abre a gaveta "Nova Enquete Comunitária".',
      },
      {
        ancora: 'votacao-titulo',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Pergunta / Título", escreva a pergunta que os moradores vão responder. É obrigatório.',
      },
      {
        ancora: 'votacao-descricao',
        rota: '/assembleias',
        espera: 'preencher',
        texto: `Em "Contexto / Detalhes", explique o assunto, se precisar. É opcional. ${PULAR}`,
      },
      {
        ancora: 'votacao-inicio',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Início (DD/MM/YYYY)", digite o dia em que a votação abre, com barras (ex.: 10/05/2026). É obrigatório.',
      },
      {
        ancora: 'votacao-termino',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Término (DD/MM/YYYY)", digite o último dia da votação (mesmo dia do início ou depois). É obrigatório.',
      },
      {
        ancora: 'votacao-proprietarios',
        rota: '/assembleias',
        espera: 'clique',
        texto: `Marque "Somente proprietários" se inquilinos e dependentes não podem votar. ${PULAR}`,
      },
      {
        ancora: 'votacao-opcoes',
        rota: '/assembleias',
        espera: 'clique',
        texto:
          'Em "Opções de Voto", confira as opções (já vêm "Sim, concordo" e "Não concordo"). Edite o texto, remova no × (mínimo 2) ou clique em "+ Adicionar mais uma opção". Opções em branco são ignoradas.',
      },
      {
        ancora: 'votacao-salvar',
        rota: '/assembleias',
        espera: 'nada',
        texto: 'Clique em "Confirmar Cadastro" quando terminar. A enquete aparece na aba "Enquetes Comunitárias".',
      },
    ],
  },
  {
    id: 'adicionar-pauta-assembleia',
    titulo: 'Adicionar uma pauta de votação a uma assembleia',
    tela: 'Assembleias',
    passos: [
      {
        ancora: 'menu-assembleias',
        rota: '/assembleias',
        espera: 'rota',
        texto: 'Abra a tela Assembleias no menu.',
      },
      {
        ancora: 'assembleia-painel',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Na aba "Assembleias Oficiais", clique em "Painel de Pautas →" no cartão da assembleia.',
      },
      {
        ancora: 'assembleia-pauta-nova',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "+ Adicionar Pauta de Votação". Abre a gaveta "Nova Pauta de Votação". Assembleia finalizada não aceita pauta nova.',
      },
      {
        ancora: 'votacao-titulo',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Pergunta / Título", escreva o item a deliberar (ex.: Aprovação do orçamento para fachada). É obrigatório.',
      },
      {
        ancora: 'votacao-inicio',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Início (DD/MM/YYYY)", digite o dia em que a votação abre (ex.: 10/05/2026). É obrigatório.',
      },
      {
        ancora: 'votacao-termino',
        rota: '/assembleias',
        espera: 'preencher',
        texto: 'Em "Término (DD/MM/YYYY)", digite o último dia da votação (mesmo dia do início ou depois). É obrigatório.',
      },
      {
        ancora: 'votacao-proprietarios',
        rota: '/assembleias',
        espera: 'clique',
        texto: `Marque "Somente proprietários" em pautas de despesa extraordinária, obra ou alteração de convenção (inquilinos não votam). ${PULAR}`,
      },
      {
        ancora: 'votacao-opcoes',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Em "Opções de Voto", confira as opções (já vêm "Aprovar", "Rejeitar" e "Abster") e ajuste se precisar.',
      },
      {
        ancora: 'votacao-salvar',
        rota: '/assembleias',
        espera: 'nada',
        texto: 'Clique em "Confirmar Cadastro" quando terminar. A pauta aparece no painel da assembleia.',
      },
    ],
  },
  {
    id: 'finalizar-assembleia',
    titulo: 'Finalizar uma assembleia e publicar a ATA',
    tela: 'Assembleias',
    passos: [
      {
        ancora: 'menu-assembleias',
        rota: '/assembleias',
        espera: 'rota',
        texto: 'Abra a tela Assembleias no menu.',
      },
      {
        ancora: 'assembleia-painel',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "Painel de Pautas →" no cartão da assembleia que terminou.',
      },
      {
        ancora: 'assembleia-finalizar',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "Finalizar e Gerar ATA". As pautas ainda abertas serão encerradas. Abre a gaveta "Finalizar assembleia".',
      },
      {
        ancora: 'ata-arquivo',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Em "PDF da ATA", clique na área tracejada e escolha o arquivo PDF da ata (até 15 MB). É obrigatório.',
      },
      {
        ancora: 'ata-finalizar',
        rota: '/assembleias',
        espera: 'nada',
        texto:
          'Clique em "Finalizar e publicar ATA" quando terminar. A assembleia fica no histórico, somente leitura, e a ATA vai para Documentos, na aba "Atas de Assembleia". Não dá para desfazer.',
      },
    ],
  },
  {
    id: 'encerrar-votacao-assembleia',
    titulo: 'Encerrar uma votação (pauta) antes do prazo',
    tela: 'Assembleias',
    passos: [
      {
        ancora: 'menu-assembleias',
        rota: '/assembleias',
        espera: 'rota',
        texto: 'Abra a tela Assembleias no menu.',
      },
      {
        ancora: 'assembleia-painel',
        rota: '/assembleias',
        espera: 'clique',
        texto: 'Clique em "Painel de Pautas →" no cartão da assembleia. (Para uma enquete, vá na aba "Enquetes Comunitárias" e use "Encerrar Imediatamente".)',
      },
      {
        ancora: 'assembleia-encerrar-pauta',
        rota: '/assembleias',
        espera: 'nada',
        texto:
          'Na pauta "Em votação", clique em "Encerrar votação". Depois de encerrada o resultado é liberado e o botão "Mapa de votação" mostra quem votou em quê.',
      },
    ],
  },

  // ───────────────────────── Documentos ─────────────────────────
  {
    id: 'publicar-documento',
    titulo: 'Publicar um documento (norma, regimento ou ata) para os moradores',
    tela: 'Documentos',
    passos: [
      {
        ancora: 'menu-documentos',
        rota: '/documentos',
        espera: 'rota',
        texto: 'Abra a tela Documentos no menu.',
      },
      {
        ancora: 'documentos-publicar',
        rota: '/documentos',
        espera: 'clique',
        texto: 'Clique em "+ Publicar Documento", no alto da tela. Abre a gaveta "Publicar Novo Documento".',
      },
      {
        ancora: 'documento-titulo',
        rota: '/documentos',
        espera: 'preencher',
        texto: 'Em "Título do Documento", escreva o nome que o morador vai ver (ex.: Balancete Financeiro - Abril/2026). É obrigatório.',
      },
      {
        ancora: 'documento-tipo',
        rota: '/documentos',
        espera: 'preencher',
        texto:
          'Em "Classificação", escolha "Normas, Convenção ou Regimento" ou "Ata Oficial de Assembleia". É obrigatório. Atenção: ata avisa todos os moradores por notificação.',
      },
      {
        ancora: 'documento-arquivo',
        rota: '/documentos',
        espera: 'clique',
        texto: 'Em "Arquivo PDF", clique na área tracejada e escolha o PDF (até 15 MB). É obrigatório.',
      },
      {
        ancora: 'documento-salvar',
        rota: '/documentos',
        espera: 'nada',
        texto: 'Clique em "Disponibilizar" quando terminar. O documento fica disponível para download no console e no app.',
      },
    ],
  },
  {
    id: 'excluir-documento',
    titulo: 'Excluir um documento publicado',
    tela: 'Documentos',
    passos: [
      {
        ancora: 'menu-documentos',
        rota: '/documentos',
        espera: 'rota',
        texto: 'Abra a tela Documentos no menu.',
      },
      {
        ancora: 'documentos-abas',
        rota: '/documentos',
        espera: 'clique',
        texto: `Escolha a aba do documento: "Normas e Regimentos" ou "Atas de Assembleia". ${PULAR}`,
      },
      {
        ancora: 'documento-excluir',
        rota: '/documentos',
        espera: 'nada',
        texto: 'No cartão do documento, clique em "Excluir" e confirme na janela. Ele sai do console e do app dos moradores.',
      },
    ],
  },
];
