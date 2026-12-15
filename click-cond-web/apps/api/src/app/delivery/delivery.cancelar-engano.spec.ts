import { BadRequestException, ConflictException } from '@nestjs/common';
import { DeliveryService } from './delivery.service';

/** Porteiro registrou duas vezes por engano: cancela mesmo depois de liberada / na portaria. */
describe('DeliveryService — portaria cancela registro feito por engano', () => {
  const porteiro = { sub: 20, id_condominio: 1, nome: 'Portaria Dia' } as any;
  const morador = { sub: 10, nome: 'Morador', typeAccess: 'Morador' } as any;

  function montar(status: string) {
    const atendimento: any = { id: 5, id_condominio: 1, id_apartamento: 3, id_morador_user: 10, status, modo_entrega: 'PORTARIA', id_pedido_portao: null };
    const eventos: any[] = [];
    const prisma: any = {
      isConnected: true,
      apartamentos_Users: { findFirst: jest.fn(async () => ({ id: 1 })), findMany: jest.fn(async () => []) },
      deliveryAtendimentos: {
        findUnique: jest.fn(async () => ({ ...atendimento })),
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (atendimento.status !== where.status) return { count: 0 };
          Object.assign(atendimento, data);
          return { count: 1 };
        }),
      },
      deliveryEventos: {
        create: jest.fn(async ({ data }: any) => { eventos.push(data); return data; }),
        findMany: jest.fn(async () => eventos),
      },
      deliveryPedidosPortao: { findUnique: jest.fn(async () => null) },
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
    const tenant: any = { assertCondominio: jest.fn(), assertEntidade: jest.fn(), assertOperadorCom: jest.fn() };
    const card: any = { abrirDelivery: jest.fn(), atualizarDelivery: jest.fn(async () => ({ cobertos: new Set() })), encerrarDeOutros: jest.fn() };
    const notifications: any = { sendPushNotification: jest.fn(async () => undefined) };
    const service = new DeliveryService(prisma, notifications, tenant, { exigirArquivoDoRegistro: jest.fn() } as any, card);
    return { service, atendimento, eventos, card, notifications, prisma };
  }

  it.each(['AUTORIZADA', 'RETIRADA_NA_PORTARIA'])('operador cancela %s com motivo e o evento guarda o motivo', async (status) => {
    const { service, atendimento, eventos } = montar(status);
    const r: any = await service.atualizarStatus(5, { status: 'CANCELADA', motivo: 'Registrado em duplicidade' } as any, porteiro);
    expect(atendimento.status).toBe('CANCELADA');
    expect(atendimento.motivo).toBe('Registrado em duplicidade');
    expect(atendimento.cancelado_em).toBeInstanceOf(Date);
    expect(eventos).toEqual([expect.objectContaining({ status_anterior: status, status_novo: 'CANCELADA', mensagem: 'Registrado em duplicidade' })]);
    expect(r.status).toBe('CANCELADA');
  });

  it('morador com card aberto (coberto) ainda recebe o texto fixo do cancelamento por engano', async () => {
    const { service, card, notifications, prisma } = montar('AUTORIZADA');
    prisma.apartamentos_Users.findFirst = jest.fn(async () => ({ id: 1, user: { fcm_token: 'tok' } }));
    prisma.apartamentos_Users.findMany = jest.fn(async () => [{ id_user: 10 }]);
    card.atualizarDelivery = jest.fn(async () => ({ cobertos: new Set(['tok']) }));
    await service.atualizarStatus(5, { status: 'CANCELADA', motivo: 'Registrado em duplicidade' } as any, porteiro);
    await new Promise((r) => setImmediate(r));
    expect(notifications.sendPushNotification).toHaveBeenCalledWith('tok', expect.any(String), 'A portaria cancelou um registro de delivery feito por engano.', expect.anything());
  });

  it.each(['AUTORIZADA', 'RETIRADA_NA_PORTARIA'])('%s sem motivo: 400 e nada muda', async (status) => {
    const { service, atendimento } = montar(status);
    await expect(service.atualizarStatus(5, { status: 'CANCELADA' } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.atualizarStatus(5, { status: 'CANCELADA', motivo: '  ' } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    expect(atendimento.status).toBe(status);
  });

  it.each(['AUTORIZADA', 'RETIRADA_NA_PORTARIA'])('morador (mesmo o dono) continua sem cancelar %s: 409 como antes', async (status) => {
    const { service, atendimento } = montar(status);
    await expect(service.atualizarStatus(5, { status: 'CANCELADA', motivo: 'engano' } as any, morador)).rejects.toBeInstanceOf(ConflictException);
    expect(atendimento.status).toBe(status);
  });

  it('CONCLUIDA continua valendo para quem já estava liberada', async () => {
    const { service, atendimento } = montar('AUTORIZADA');
    atendimento.modo_entrega = 'PORTEIRO';
    await service.atualizarStatus(5, { status: 'CONCLUIDA' } as any, porteiro);
    expect(atendimento.status).toBe('CONCLUIDA');
  });
});
