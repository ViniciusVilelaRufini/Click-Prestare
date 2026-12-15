import { RoteiroSuporte } from './roteiros-tipos';

/** Encomendas, Delivery, Ocorrências, Comunicados, Áreas Sociais, Assembleias e Documentos (passos no console: ajuda/guia/roteiros-servicos.ts). */
export const ROTEIROS_SERVICOS: readonly RoteiroSuporte[] = [
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    quandoUsar:
      'Chegou uma encomenda/pacote para um morador e o porteiro quer registrar e avisar.',
  },
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    quandoUsar:
      'Um entregador de aplicativo (iFood, Rappi etc.) chegou e o porteiro quer registrar/liberar.',
  },
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    quandoUsar:
      'O porteiro quer registrar um incidente, reclamação ou problema de manutenção.',
  },
];
