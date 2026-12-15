import { signal } from '@angular/core';
import { of } from 'rxjs';
import { InterfoneApi } from '../interfone/interfone.api';
import { InterfoneStore } from '../interfone/interfone.store';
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

/** InterfoneStore falso com o módulo desligado (o Entregador chegou não mostra a ligação). */
export function interfoneFalso(ativo = false) {
  return {
    ativo: signal(ativo),
    donoDaHospedagem: signal<'liberar' | 'delivery' | null>(null),
    chamadaHospedada: signal<unknown>(null),
    cadastroHospedado: signal<unknown>(null),
    inicioConversa: signal<number | null>(null),
    fotografando: signal(false),
    nomeOuvidoHospedado: signal<string | null>(null),
    sugestaoHospedada: signal<{ nome?: string; cpf?: string; empresa?: string; unidade?: { id_apartamento: number; rotulo: string } } | null>(null),
    escutaHospedada: signal<'ouvindo' | 'indisponivel' | 'encerrada' | null>(null),
    idChamadaHospedadaParaVinculo: signal<number | null>(null),
    estado: signal('em_chamada'),
    mudo: signal(false),
    abrindo: signal(false),
    podeAbrir: signal(true),
    emChamada: signal<unknown>(null),
    discando: signal(false),
    atendendo: signal<unknown>(null),
    ligarFacialNoDelivery: jest.fn(() => Promise.resolve()),
    devolverAoPainelGlobal: jest.fn(),
    concluirHospedagemDelivery: jest.fn(),
    espelharVideo: jest.fn(),
    tirarFotoNoDelivery: jest.fn((): Promise<unknown> => Promise.resolve({ ok: true, foto_url: null })),
    abrir: jest.fn(),
    alternarMudo: jest.fn(),
    encerrar: jest.fn(),
  };
}

/** Providers do interfone para specs que montam o formulário "Entregador chegou". */
export const INTERFONE_INATIVO = [
  { provide: InterfoneStore, useValue: interfoneFalso() },
  { provide: InterfoneApi, useValue: { faciaisParaLigar: () => of([]) } },
];
