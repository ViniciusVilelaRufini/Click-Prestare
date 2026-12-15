import { RoteiroSuporte } from './roteiros-tipos';

/** Dashboard, Visitantes, Prestadores e Interfone (passos no console: ajuda/guia/roteiros-portaria.ts). */
export const ROTEIROS_PORTARIA: readonly RoteiroSuporte[] = [
  {
    id: 'cadastrar-visitante',
    titulo: 'Cadastrar um visitante',
    quandoUsar:
      'O porteiro quer registrar uma visita nova (nome, documento, unidade, foto).',
  },
  {
    id: 'liberar-visitante-pin',
    titulo: 'Liberar visitante com PIN',
    quandoUsar:
      'Chegou um visitante com PIN ou código do convite e o porteiro quer validar e liberar.',
  },
  {
    id: 'dar-baixa-saida',
    titulo: 'Dar baixa na saída',
    quandoUsar:
      'Um visitante ou prestador está saindo e o porteiro quer registrar a saída.',
  },
  {
    id: 'cadastrar-prestador',
    titulo: 'Cadastrar um prestador de serviço',
    quandoUsar:
      'O porteiro quer cadastrar um prestador (obra, manutenção, diarista).',
  },
];
