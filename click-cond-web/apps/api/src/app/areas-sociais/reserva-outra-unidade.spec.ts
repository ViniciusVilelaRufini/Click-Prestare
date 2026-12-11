import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AreasSociaisService } from './areas-sociais.service';
import { operadorComFake } from '../auth/testing/operador-com.fake';

/**
 * F4-2 (11/12): síndico/funcionário pelo app sem `agendarPeloSindico` reservava para qualquer id_apartamento (até de
 * outro condomínio); em área sem aprovação a reserva nascia aprovada e enrolava a unidade no terminal.
 */
describe('insertAgendamento — reserva do app para outra unidade', () => {
  const area = {
    id: 30, id_condominio: 2, precisa_autorizacao: 0, imagem: '', capacidade: 10, precisa_agendar: 1, precisa_pagamento: 0,
    horarios: JSON.stringify(Array.from({ length: 7 }).map(() => ({ horarios: [{ horarioDe: '00:00', horarioAte: '23:59' }] }))),
  };
  const funcApp: any = { sub: 6, nome: 'Zelador', typeAccess: 'Funcionario', user: { id: 6 } };
  const ag = { id_area_social: 30, id_apartamento: 100, data: '10/06/2099', horaDe: '10:00', horaAte: '11:00' };

  function build(opts: { condApto: number; propria: boolean; flags?: Parameters<typeof operadorComFake>[0] }) {
    const prisma: any = {
      isConnected: true,
      areas_Sociais: { findUnique: jest.fn(async () => area) },
      areas_Sociais_Agendamentos: { findMany: jest.fn(async () => []), create: jest.fn(async () => ({ id: 1, status: 'aprovado' })) },
      areas_Sociais_Manutencoes: { findMany: jest.fn(async () => []) },
      facial_Devices: { count: jest.fn(async () => 0) },
      apartamentos: { findUnique: jest.fn(async () => ({ id_condominio: opts.condApto })) },
      apartamentos_Users: { findFirst: jest.fn(async () => (opts.propria ? { id_apto: 100 } : null)) },
      $queryRaw: jest.fn(async () => []),
    };
    const tenant: any = {
      assertEntidade: jest.fn(async () => undefined),
      assertCondominio: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
      ...operadorComFake(opts.flags ?? {}),
    };
    const svc = new AreasSociaisService(
      prisma,
      { sendPushNotification: jest.fn() } as any,
      { isDataUrl: () => false } as any,
      { syncReservaArea: jest.fn().mockResolvedValue({}) } as any,
      tenant,
    );
    return { svc, prisma };
  }

  it('unidade de outro condomínio: 400', async () => {
    const { svc, prisma } = build({ condApto: 9, propria: false, flags: { areas_sociais: true } });
    await expect(svc.insertAgendamento({ ...ag }, 6, 'Funcionario', funcApp)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.areas_Sociais_Agendamentos.create).not.toHaveBeenCalled();
  });

  it('outra unidade do condomínio sem a flag areas_sociais: 403', async () => {
    const { svc, prisma } = build({ condApto: 2, propria: false });
    await expect(svc.insertAgendamento({ ...ag }, 6, 'Funcionario', funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.areas_Sociais_Agendamentos.create).not.toHaveBeenCalled();
  });

  it('com a flag, ou para a própria unidade: reserva', async () => {
    const comFlag = build({ condApto: 2, propria: false, flags: { areas_sociais: true } });
    await comFlag.svc.insertAgendamento({ ...ag }, 6, 'Funcionario', funcApp);
    expect(comFlag.prisma.areas_Sociais_Agendamentos.create).toHaveBeenCalled();
    const propria = build({ condApto: 2, propria: true });
    await propria.svc.insertAgendamento({ ...ag }, 6, 'Funcionario', funcApp);
    expect(propria.prisma.areas_Sociais_Agendamentos.create).toHaveBeenCalled();
  });
});
