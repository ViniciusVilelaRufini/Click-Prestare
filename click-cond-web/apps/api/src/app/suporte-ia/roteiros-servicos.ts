import { RoteiroSuporte } from './roteiros-tipos';

/** Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos (passos no console: ajuda/guia/roteiros-servicos.ts). */
export const ROTEIROS_SERVICOS: readonly RoteiroSuporte[] = [
  // Encomendas
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    quandoUsar:
      'Chegou uma encomenda, pacote, caixa, correio ou sedex para um morador e o porteiro quer registrar o recebimento (com foto da etiqueta) e avisar o morador.',
  },
  {
    id: 'entregar-encomenda-morador',
    titulo: 'Entregar a encomenda ao morador (registrar a retirada)',
    quandoUsar:
      'O morador (ou alguém por ele) veio buscar a encomenda/pacote na portaria e o porteiro quer registrar a retirada, dar baixa, com nome de quem pegou, foto ou assinatura.',
  },
  {
    id: 'retirar-encomendas-lote',
    titulo: 'Entregar várias encomendas da mesma unidade de uma vez (retirar lote)',
    quandoUsar:
      'O morador veio buscar vários pacotes de uma vez e o porteiro quer dar baixa em todos juntos (retirada em lote, retirar lote, selecionar várias encomendas).',
  },
  {
    id: 'notificar-morador-encomenda',
    titulo: 'Avisar de novo o morador sobre uma encomenda (notificar)',
    quandoUsar:
      'A encomenda está parada na portaria e o porteiro quer avisar, notificar ou lembrar o morador de novo (reenviar o aviso, sino).',
  },
  {
    id: 'corrigir-unidade-encomenda',
    titulo: 'Corrigir a unidade de uma encomenda lançada errada',
    quandoUsar:
      'A encomenda foi registrada para o apartamento, unidade, bloco ou destinatário errado e o porteiro quer trocar o destinatário.',
  },
  {
    id: 'confirmar-chegada-encomenda',
    titulo: 'Confirmar a chegada de uma encomenda avisada pelo morador ("A chegar")',
    quandoUsar:
      'O morador avisou pelo app que vem uma encomenda (status "A chegar") e ela chegou: o porteiro quer confirmar o recebimento pelo botão Receber.',
  },
  // Delivery
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    quandoUsar:
      'Um entregador de aplicativo (iFood, Rappi, Uber Eats, motoboy, comida, lanche) chegou na portaria e o porteiro quer registrar, pedir autorização ao morador e liberar a subida.',
  },
  {
    id: 'cadastrar-entregador-delivery',
    titulo: 'Cadastrar um entregador de delivery',
    quandoUsar:
      'O porteiro quer cadastrar um entregador/motoboy novo (nome, telefone, placa, documento) na aba Entregadores do Delivery, antes de registrar a entrega.',
  },
  {
    id: 'liberar-entrega-delivery',
    titulo: 'Atender uma entrega da fila (pedir autorização, liberar a subida ou dar saída)',
    quandoUsar:
      'Já tem uma entrega de delivery na fila ativa e o porteiro quer acompanhar, pedir autorização ao morador, liberar a subida do entregador, deixar na portaria ou marcar que o entregador saiu.',
  },
  {
    id: 'confirmar-retirada-delivery',
    titulo: 'Confirmar a retirada de um delivery deixado na portaria',
    quandoUsar:
      'O morador desceu para pegar o pedido de delivery (comida, lanche) que ficou na portaria e o porteiro quer registrar quem retirou e concluir a entrega.',
  },
  {
    id: 'recusar-entrega-delivery',
    titulo: 'Recusar uma entrega de delivery',
    quandoUsar:
      'O morador não reconhece ou não quer a entrega de delivery e o porteiro quer recusar a entrega informando o motivo (para entrega já liberada o caminho é cancelar o registro).',
  },
  // Ocorrências
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    quandoUsar:
      'O porteiro quer registrar um incidente, reclamação, barulho, problema de manutenção, chamado ou queixa no livro de ocorrências.',
  },
  {
    id: 'atender-ocorrencia',
    titulo: 'Marcar uma ocorrência como ciente (em andamento) e atribuir um responsável',
    quandoUsar:
      'Há uma ocorrência pendente e o porteiro quer dar ciente, começar a atender, colocar em andamento ou escolher o funcionário responsável.',
  },
  {
    id: 'solucionar-ocorrencia',
    titulo: 'Concluir (solucionar) uma ocorrência',
    quandoUsar:
      'A ocorrência foi resolvida e o porteiro quer concluir, fechar, encerrar ou marcar como solucionada (ou reabrir uma que voltou).',
  },
  {
    id: 'responder-ocorrencia',
    titulo: 'Escrever a resposta da administração em uma ocorrência',
    quandoUsar:
      'O porteiro quer escrever uma resposta pública, atualização ou posicionamento da administração que o morador vê na ocorrência.',
  },
  {
    id: 'conversar-ocorrencia',
    titulo: 'Conversar com o morador sobre uma ocorrência (chat)',
    quandoUsar:
      'O porteiro quer mandar mensagem, conversar ou tirar dúvida com o morador que abriu a ocorrência, pelo chat da ocorrência.',
  },
  // Comunicados
  {
    id: 'publicar-comunicado',
    titulo: 'Publicar um comunicado para os moradores',
    quandoUsar:
      'O síndico quer publicar, postar ou enviar um comunicado, aviso, recado ou circular para todos os moradores.',
    soSindico: true,
  },
  {
    id: 'editar-comunicado',
    titulo: 'Editar um comunicado já publicado',
    quandoUsar:
      'O síndico quer corrigir, alterar ou atualizar o texto de um comunicado/aviso que já foi publicado.',
    soSindico: true,
  },
  {
    id: 'excluir-comunicado',
    titulo: 'Excluir um comunicado',
    quandoUsar:
      'O síndico quer apagar, remover ou excluir um comunicado/aviso publicado.',
    soSindico: true,
  },
  // Áreas Sociais
  {
    id: 'reservar-area-social',
    titulo: 'Agendar uma área social (salão, churrasqueira...) para um morador',
    quandoUsar:
      'O morador quer reservar, agendar ou marcar o salão de festas, churrasqueira, quadra, piscina, academia ou outro espaço de lazer, e a portaria faz a reserva em nome dele.',
  },
  {
    id: 'aprovar-reserva-area',
    titulo: 'Aprovar uma reserva de área social pendente',
    quandoUsar:
      'Há solicitações de reserva de área social pendentes e o responsável quer aprovar, autorizar ou recusar o pedido do morador.',
  },
  {
    id: 'cancelar-reserva-area',
    titulo: 'Cancelar uma reserva aprovada de área social',
    quandoUsar:
      'Uma reserva de salão/churrasqueira/área de lazer já aprovada precisa ser cancelada, desmarcada ou liberar o horário.',
  },
  {
    id: 'cadastrar-espaco-lazer',
    titulo: 'Cadastrar um espaço de lazer (salão, churrasqueira, academia...)',
    quandoUsar:
      'O síndico quer cadastrar um espaço novo de lazer (salão de festas, churrasqueira, quadra, academia), com horários, capacidade e regras de reserva.',
    soSindico: true,
  },
  // Assembleias
  {
    id: 'agendar-assembleia',
    titulo: 'Agendar (convocar) uma assembleia',
    quandoUsar:
      'O síndico quer convocar, marcar ou agendar uma assembleia (AGO, AGE, reunião de condomínio) e avisar os moradores.',
    soSindico: true,
  },
  {
    id: 'criar-enquete',
    titulo: 'Criar uma enquete para os moradores',
    quandoUsar:
      'O síndico quer fazer uma enquete, pesquisa, consulta ou votação rápida entre os moradores, fora de uma assembleia.',
    soSindico: true,
  },
  {
    id: 'adicionar-pauta-assembleia',
    titulo: 'Adicionar uma pauta de votação a uma assembleia',
    quandoUsar:
      'O síndico quer incluir um item de pauta, ponto a deliberar ou votação dentro de uma assembleia já agendada.',
    soSindico: true,
  },
  {
    id: 'finalizar-assembleia',
    titulo: 'Finalizar uma assembleia e publicar a ATA',
    quandoUsar:
      'A assembleia terminou e o síndico quer finalizar, encerrar a reunião e anexar/publicar a ata em PDF.',
    soSindico: true,
  },
  {
    id: 'encerrar-votacao-assembleia',
    titulo: 'Encerrar uma votação (pauta) antes do prazo',
    quandoUsar:
      'O síndico quer encerrar uma pauta ou votação de assembleia antes da data de término, para liberar o resultado.',
    soSindico: true,
  },
  // Documentos
  {
    id: 'publicar-documento',
    titulo: 'Publicar um documento (norma, regimento ou ata) para os moradores',
    quandoUsar:
      'O síndico quer publicar, enviar ou subir um documento em PDF (regimento, convenção, norma, ata, balancete) para os moradores.',
    soSindico: true,
  },
  {
    id: 'excluir-documento',
    titulo: 'Excluir um documento publicado',
    quandoUsar:
      'O síndico quer apagar, remover ou excluir um documento/arquivo que estava publicado em Documentos.',
    soSindico: true,
  },
];
