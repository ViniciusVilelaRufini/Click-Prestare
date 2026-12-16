import { RoteiroSuporte } from './roteiros-tipos';

/** Dashboard, Visitantes, Prestadores e Interfone (passos no console: ajuda/guia/roteiros-portaria.ts). */
export const ROTEIROS_PORTARIA: readonly RoteiroSuporte[] = [
  // Dashboard
  {
    id: 'liberar-visitante-pin',
    titulo: 'Liberar visitante com PIN',
    quandoUsar:
      'Chegou um visitante com PIN, código, senha ou convite do morador (6 dígitos) e o porteiro quer validar o código e liberar a entrada.',
  },
  {
    id: 'dar-baixa-saida',
    titulo: 'Dar baixa na saída',
    quandoUsar:
      'Um visitante ou prestador está saindo e o porteiro quer registrar a saída, dar baixa, marcar que foi embora ou tirar de dentro do condomínio.',
  },
  {
    id: 'liberar-visitante-cadastrado',
    titulo: 'Liberar um visitante que já tem cadastro (Dashboard)',
    quandoUsar:
      'O visitante já veio antes (já tem cadastro) e o porteiro quer liberar o acesso de novo rapidamente pelo Dashboard, pelo botão Liberar visitante e aba Já cadastrado, sem preencher tudo de novo.',
  },
  {
    id: 'liberar-visitante-rapido',
    titulo:
      'Cadastrar e liberar um visitante novo pelo Dashboard (liberação rápida)',
    quandoUsar:
      'Chegou uma pessoa que nunca veio e o porteiro quer cadastrar e liberar na hora, pelo atalho Liberar visitante do Dashboard (aba Novo visitante), só com nome, unidade e foto. Serve também para prestador na liberação rápida.',
  },
  {
    id: 'ver-quem-esta-no-local',
    titulo: 'Ver quem está no condomínio agora (Na portaria agora)',
    quandoUsar:
      'O porteiro quer ver quem está dentro do condomínio agora, quem passou do horário, quem foi liberado e ainda não chegou, ou abrir o cartão Na portaria agora.',
  },
  // Visitantes
  {
    id: 'cadastrar-visitante',
    titulo: 'Cadastrar um visitante',
    quandoUsar:
      'O porteiro quer registrar uma visita nova na tela Visitantes (nome, documento, unidade/apartamento, foto), com formulário completo, validade e dias da semana.',
  },
  {
    id: 'nova-visita-visitante',
    titulo: 'Nova visita para um visitante que já tem cadastro',
    quandoUsar:
      'A pessoa já está cadastrada (veio antes) e vai visitar outro apartamento/unidade ou em outra data; o porteiro quer criar uma nova visita sem digitar tudo de novo.',
  },
  {
    id: 'registrar-entrada-visitante',
    titulo: 'Registrar a entrada de um visitante liberado',
    quandoUsar:
      'O visitante já estava liberado/autorizado/agendado e chegou; o porteiro quer registrar a entrada manualmente na lista (sem o facial ou PIN), marcar que entrou.',
  },
  {
    id: 'pedir-autorizacao-morador',
    titulo: 'Pedir autorização ao morador para um visitante que chegou',
    quandoUsar:
      'O visitante está na portaria sem liberação e o porteiro quer que o morador autorize ou negue pelo app (portaria remota, solicitar autorização, pedir permissão ao morador).',
  },
  {
    id: 'editar-visitante',
    titulo: 'Editar o cadastro de um visitante',
    quandoUsar:
      'O porteiro quer corrigir nome, CPF/documento, foto, tag ou dados de um visitante já cadastrado (alterar, mudar, atualizar cadastro).',
  },
  {
    id: 'bloquear-visitante',
    titulo: 'Bloquear ou desbloquear um visitante',
    quandoUsar:
      'O porteiro quer impedir uma pessoa de entrar (bloquear, barrar, proibir, negar acesso) ou liberar de novo quem estava bloqueado (desbloquear).',
  },
  // Prestadores
  {
    id: 'cadastrar-prestador',
    titulo: 'Cadastrar um prestador de serviço',
    quandoUsar:
      'O porteiro quer cadastrar um prestador (obra, manutenção, diarista, eletricista, encanador, pintor) na tela Prestadores, com categoria e dias de acesso.',
  },
  {
    id: 'nova-visita-prestador',
    titulo: 'Nova visita para um prestador que já tem cadastro',
    quandoUsar:
      'O prestador já está cadastrado e vai trabalhar em outra unidade/apartamento ou em outro período; o porteiro quer criar nova visita sem digitar de novo.',
  },
  {
    id: 'registrar-entrada-prestador',
    titulo: 'Registrar a entrada de um prestador liberado',
    quandoUsar:
      'O prestador liberado chegou e o porteiro quer registrar a entrada dele na lista de Prestadores (marcar que entrou).',
  },
  {
    id: 'editar-prestador',
    titulo: 'Editar o cadastro de um prestador (categorias e dias de acesso)',
    quandoUsar:
      'O porteiro quer mudar categorias de atuação, dias de acesso, nome, documento ou bloquear um prestador já cadastrado. Funcionários do condomínio (porteiro, zelador) ficam em outra tela.',
  },
  // Interfone
  {
    id: 'ligar-para-unidade',
    titulo: 'Ligar para uma unidade pelo interfone',
    quandoUsar:
      'O porteiro quer ligar/chamar um morador, apartamento, imóvel ou unidade pelo interfone do console (ex.: avisar que chegou visita ou encomenda).',
  },
  {
    id: 'ligar-para-facial',
    titulo: 'Ligar para o facial do portão e abrir o portão',
    quandoUsar:
      'O porteiro quer chamar o terminal facial/portão para falar com quem está lá fora (vídeo) e abrir o portão ou a porta.',
  },
  {
    id: 'atender-chamada-interfone',
    titulo: 'Atender uma chamada do interfone (morador ou portão)',
    quandoUsar:
      'Uma chamada está tocando no console (morador ligando ou visitante no portão) e o porteiro quer atender, ver o vídeo e abrir o portão.',
  },
  {
    id: 'ver-chamadas-interfone',
    titulo: 'Ver as chamadas do interfone e ligar de volta',
    quandoUsar:
      'O porteiro quer ver as chamadas do dia (atendidas, perdidas, sem resposta), ver outro dia ou retornar uma chamada perdida (ligar de volta).',
  },
];
