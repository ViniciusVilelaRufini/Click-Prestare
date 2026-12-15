import { of } from 'rxjs';
import { DeliveryAtendimento, DeliveryEntregador } from './delivery.model';

/** JWT sem assinatura com `typeAccess: 'Sindico'`: é o que o papel.ts lê (varredura 30/11: o turno não prova papel). */
export const TOKEN_SINDICO = `x.${btoa(JSON.stringify({ typeAccess: 'Sindico' }))}.y`;

export const ATENDIMENTOS: DeliveryAtendimento[] = [
  {
    id: 1, status: 'CHEGOU', estabelecimento: 'Pizzaria Central', modo_entrega: 'UNIDADE',
    apartamento: { id: 10, bloco: 'Bloco A', apto: '101' },
    entregador: { id: 20, nome: 'João Motoboy', telefone: '11999999999', status: 'BLOQUEADO', veiculos: [{ id: 1, placa: 'ABC1D23' }] },
    eventos: [{ id: 1, status_anterior: 'AGENDADA', status_novo: 'CHEGOU', created_at: '2026-09-27T12:00:00.000Z', autor_nome: 'Porteiro' }],
    created_at: '2026-09-27T11:30:00.000Z',
  },
  {
    id: 2, status: 'AGENDADA', estabelecimento: 'Mercado', nome_entregador: 'Maria Avulsa', telefone_entregador: '11888887777',
    modo_entrega: 'PORTARIA', apartamento: { id: 11, bloco: 'Bloco B', apto: '202' }, entregador: null, eventos: [],
    created_at: '2026-09-27T11:00:00.000Z',
  } as DeliveryAtendimento,
];

export class DeliveryApiStub {
  listAtivos = jest.fn(() => of(ATENDIMENTOS));
  listHoje = jest.fn(() => of([] as DeliveryAtendimento[]));
  listHistorico = jest.fn(() => of([] as DeliveryAtendimento[]));
  resumo = jest.fn();
  listEntregadores = jest.fn(() => of([] as DeliveryEntregador[]));
  atualizarStatus = jest.fn(() => of(ATENDIMENTOS[0]));
  criarEntregador = jest.fn();
  registrarNaPortaria = jest.fn();
  listUnidades = jest.fn(() => of([] as { id: number; bloco: string | null; apto: string }[]));
  atualizarEntregador = jest.fn();
  lerConfigEntrega = jest.fn(() => of({ habilitado: false, inicio: null, fim: null }));
  salvarConfigEntrega = jest.fn();
}
