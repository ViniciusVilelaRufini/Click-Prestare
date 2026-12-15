import { BadRequestException } from '@nestjs/common';
import { DeliveryService } from './delivery.service';

// Escopo "hoje": o porteiro vê as encerradas do dia (Brasília) sem ser síndico.
describe('DeliveryService — escopo hoje', () => {
  const porteiro = { sub: 20, id_condominio: 1, nome: 'Portaria Dia' } as any;

  function montar() {
    const prisma: any = {
      isConnected: true,
      deliveryAtendimentos: { findMany: jest.fn(async () => []) },
      deliveryEventos: { findMany: jest.fn(async () => []) },
    };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
    const card: any = {};
    const service = new DeliveryService(prisma, { sendPushNotification: jest.fn() } as any, tenant, {} as any, card);
    return { service, prisma };
  }

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-15T02:30:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('porteiro (isOperador, não síndico) recebe só terminais de hoje', async () => {
    const { service, prisma } = montar();
    await service.listarAtendimentos(1, undefined, porteiro, { escopo: 'hoje' });
    const arg = prisma.deliveryAtendimentos.findMany.mock.calls[0][0];
    expect(arg.where.AND[0].status.in).toEqual(['CONCLUIDA', 'CANCELADA', 'RECUSADA']);
    expect(arg.where.updated_at.gte).toEqual(new Date('2026-12-14T03:00:00.000Z'));
    expect(arg.take).toBe(200);
    expect(arg.include.eventos).toBeDefined();
  });

  it('escopo inválido continua 400 com a mensagem nova', async () => {
    const { service } = montar();
    await expect(service.listarAtendimentos(1, undefined, porteiro, { escopo: 'xis' })).rejects.toThrow(
      new BadRequestException('escopo deve ser "ativos", "hoje" ou "historico".'),
    );
  });
});
