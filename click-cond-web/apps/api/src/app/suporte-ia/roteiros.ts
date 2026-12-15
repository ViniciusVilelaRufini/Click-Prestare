/**
 * Catálogo dos roteiros de tutorial (guia de navegação) que a IA de suporte pode iniciar no console.
 * Os PASSOS de cada roteiro vivem no console (`apps/portaria-web/src/app/ajuda/guia/roteiros.ts`);
 * aqui fica só o que a IA precisa para escolher: id, título e quando usar. Um teste do console
 * garante que os ids dos dois lados são os mesmos.
 */
export interface RoteiroSuporte {
  id: string;
  titulo: string;
  quandoUsar: string;
}

export const ROTEIROS_SUPORTE: readonly RoteiroSuporte[] = [
  {
    id: 'cadastrar-visitante',
    titulo: 'Cadastrar um visitante',
    quandoUsar: 'O porteiro quer registrar uma visita nova (nome, documento, unidade, foto).',
  },
  {
    id: 'liberar-visitante-pin',
    titulo: 'Liberar visitante com PIN',
    quandoUsar: 'Chegou um visitante com PIN ou código do convite e o porteiro quer validar e liberar.',
  },
  {
    id: 'receber-encomenda',
    titulo: 'Receber uma encomenda',
    quandoUsar: 'Chegou uma encomenda/pacote para um morador e o porteiro quer registrar e avisar.',
  },
  {
    id: 'entregador-chegou',
    titulo: 'Entregador chegou (delivery)',
    quandoUsar: 'Um entregador de aplicativo (iFood, Rappi etc.) chegou e o porteiro quer registrar/liberar.',
  },
  {
    id: 'registrar-ocorrencia',
    titulo: 'Registrar uma ocorrência',
    quandoUsar: 'O porteiro quer registrar um incidente, reclamação ou problema de manutenção.',
  },
  {
    id: 'dar-baixa-saida',
    titulo: 'Dar baixa na saída',
    quandoUsar: 'Um visitante ou prestador está saindo e o porteiro quer registrar a saída.',
  },
  {
    id: 'cadastrar-prestador',
    titulo: 'Cadastrar um prestador de serviço',
    quandoUsar: 'O porteiro quer cadastrar um prestador (obra, manutenção, diarista).',
  },
];

export function roteiroPorId(id: string): RoteiroSuporte | null {
  return ROTEIROS_SUPORTE.find((r) => r.id === id) ?? null;
}
