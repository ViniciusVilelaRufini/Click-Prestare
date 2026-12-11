import { BadRequestException } from '@nestjs/common';
import { VagasService } from './vagas.service';

// Segurança 11/12 (E1/E2): o prazo da vaga tem de ser futuro e no teto de 365 dias.
const DIA_FUT = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const INICIO_FUT = `${DIA_FUT}T10:00:00.000Z`;
const FIM_FUT = `${DIA_FUT}T18:00:00.000Z`;

describe('VagasService.liberar e revogar — migração Pessoas + Visitas', () => {
  const APTO = { id: 10, id_condominio: 1, qtd_vagas: 2 };
  const MORADORES = [{ id: 5, nome: 'Titular Morador', tipo: 'Morador' }];

  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];

  afterEach(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  function build() {
    const facial = { syncVisitante: jest.fn(async () => ({ ok: true })) };
    const prisma: any = {
      isConnected: true,
      pessoas: { findUnique: jest.fn(async () => ({ bloqueado: 0 })), updateMany: jest.fn(async () => ({ count: 1 })) },
      vagas: {
        count: jest.fn(async () => 0),
        create: jest.fn(async ({ data }: any) => ({
          id: 99,
          ...data,
          veiculo: null,
          visitante: null,
          visita: data.id_visita ? { id: data.id_visita, pessoa: { nome: 'Visitante Nova Pessoa' } } : null,
          beneficiario: null,
          titular: { nome: 'Titular Morador' },
        })),
        findFirst: jest.fn(async () => null),
        update: jest.fn(async () => ({})),
        findMany: jest.fn(async () => []),
      },
      veiculos: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      visitas: {
        findFirst: jest.fn(async () => null),
        update: jest.fn(async () => ({})),
        findMany: jest.fn(async () => []),
      },
      visitantes: {
        findFirst: jest.fn(async () => null),
        update: jest.fn(async () => ({})),
        findMany: jest.fn(async () => []),
      },
      moradores: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => MORADORES) },
      pessoas: { findUnique: jest.fn(async () => ({ bloqueado: 0 })), updateMany: jest.fn(async () => ({ count: 1 })) },
      apartamentos: { findFirst: jest.fn(async () => APTO) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };

    const svc = new VagasService(prisma, facial as any);
    jest.spyOn(svc as any, 'resolveApartamento').mockResolvedValue(APTO);
    jest.spyOn(svc as any, 'moradoresDoApto').mockResolvedValue(MORADORES);

    return { svc, prisma, facial };
  }

  it('com PESSOAS_MIGRATION_ENABLED=true, libera vaga buscando por Pessoa.id e preenche id_visita', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, facial } = build();

    const visitaMock = {
      id: 1000050,
      id_pessoa: 2000010,
      id_apartamento: APTO.id,
      codigo_acesso: '123456',
    };
    prisma.visitas.findFirst.mockResolvedValueOnce(visitaMock);

    const res = await svc.liberar(1, APTO.id, {
      id_morador_titular: 5,
      tipo: 'visitante',
      id_visitante: 2000010, // Passado como id da Pessoa vindo de beneficiarios
      inicio: INICIO_FUT,
      fim: FIM_FUT,
    });

    expect(prisma.visitas.findFirst).toHaveBeenCalledWith({
      where: {
        id_apartamento: APTO.id,
        OR: [{ id: 2000010 }, { id_pessoa: 2000010 }],
      },
      orderBy: { created_at: 'desc' },
    });

    expect(prisma.visitas.update).toHaveBeenCalledWith({
      where: { id: 1000050 },
      data: expect.objectContaining({
        liberado: 1,
        codigo_acesso: '123456',
      }),
    });
    // F1-4: liberar vaga não apaga bloqueio.
    expect((prisma.visitas.update.mock.calls[0] as any)[0].data).not.toHaveProperty('bloqueado');

    expect(prisma.vagas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_condominio: APTO.id_condominio,
        id_apartamento: APTO.id,
        id_morador_titular: 5,
        tipo_ocupacao: 'visitante',
        id_visita: 1000050,
        id_visitante: null,
      }),
      include: expect.any(Object),
    });

    expect(facial.syncVisitante).toHaveBeenCalledWith(1000050);
    expect(res.ocupante_nome).toBe('Visitante Nova Pessoa');
    expect(res.id_visita).toBe(1000050);
  });

  it('com PESSOAS_MIGRATION_ENABLED=true, aceita id_visita explícito e gera PIN se ausente', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, facial } = build();

    const visitaSemPin = {
      id: 1000077,
      id_pessoa: 2000022,
      id_apartamento: APTO.id,
      codigo_acesso: null,
    };
    prisma.visitas.findFirst.mockResolvedValueOnce(visitaSemPin);

    await svc.liberar(1, APTO.id, {
      id_morador_titular: 5,
      tipo: 'visitante',
      id_visita: 1000077,
      fim: FIM_FUT,
    });

    expect(prisma.visitas.update).toHaveBeenCalledWith({
      where: { id: 1000077 },
      data: expect.objectContaining({
        liberado: 1,
        codigo_acesso: expect.stringMatching(/^\d{6}$/),
      }),
    });

    expect(facial.syncVisitante).toHaveBeenCalledWith(1000077);
  });

  it('com PESSOAS_MIGRATION_ENABLED=false, mantém fallback para tabela legada Visitantes', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const { svc, prisma, facial } = build();

    prisma.visitantes.findFirst.mockResolvedValueOnce({
      id: 42,
      id_apartamento: APTO.id,
      codigo_acesso: '654321',
    });

    await svc.liberar(1, APTO.id, {
      id_morador_titular: 5,
      tipo: 'visitante',
      id_visitante: 42,
      fim: FIM_FUT,
    });

    expect(prisma.visitantes.findFirst).toHaveBeenCalledWith({
      where: { id: 42, id_apartamento: APTO.id },
    });

    expect(prisma.visitantes.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: expect.objectContaining({ liberado: 1, codigo_acesso: '654321' }),
    });

    expect(prisma.vagas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_visitante: 42,
        id_visita: null,
      }),
      include: expect.any(Object),
    });

    expect(facial.syncVisitante).toHaveBeenCalledWith(42);
  });

  it('segurança 11/12 (E7/A4): visitante legado sem PIN recebe um PIN que não colide com outra visita aberta', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const { svc, prisma } = build();
    prisma.visitantes.findFirst.mockImplementation(async ({ where }: any) =>
      where?.id === 42 ? { id: 42, id_apartamento: APTO.id, codigo_acesso: null } : null,
    );
    // O primeiro sorteio colide com uma visita aberta: precisa sortear de novo.
    const crypto = require('crypto');
    const spy = jest.spyOn(crypto, 'randomInt').mockReturnValueOnce(111111).mockReturnValueOnce(222222);
    prisma.visitas.findFirst.mockImplementation(async ({ where }: any) => (where?.codigo_acesso === '111111' ? { id: 1 } : null));

    await svc.liberar(1, APTO.id, { id_morador_titular: 5, tipo: 'visitante', id_visitante: 42, fim: FIM_FUT });

    expect(prisma.visitantes.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: expect.objectContaining({ liberado: 1, codigo_acesso: '222222' }),
    });
    spy.mockRestore();
  });

  it('lança BadRequestException se visitante não for encontrado nem em visitas nem em visitantes', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc } = build();

    await expect(
      svc.liberar(1, APTO.id, {
        id_morador_titular: 5,
        tipo: 'visitante',
        id_visitante: 999999,
        fim: FIM_FUT,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('revogar vaga de visitante reconcilia facial usando id_visita', async () => {
    const { svc, prisma, facial } = build();

    prisma.vagas.findFirst.mockResolvedValueOnce({
      id: 99,
      id_apartamento: APTO.id,
      tipo_ocupacao: 'visitante',
      id_visita: 1000088,
      id_visitante: null,
    });

    const res = await svc.revogar(1, APTO.id, 99);

    expect(res).toEqual({ ok: true });
    expect(prisma.vagas.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { ativo: 0 },
    });
    expect(facial.syncVisitante).toHaveBeenCalledWith(1000088);
  });

  it('revogar zera liberado e codigo_acesso da Visita — sem isto o rosto/PIN continuava valendo após "revogar"', async () => {
    const { svc, prisma } = build();

    prisma.vagas.findFirst.mockResolvedValueOnce({
      id: 100,
      id_apartamento: APTO.id,
      tipo_ocupacao: 'visitante',
      id_visita: 1000099,
      id_visitante: null,
    });

    await svc.revogar(1, APTO.id, 100);

    expect(prisma.visitas.update).toHaveBeenCalledWith({
      where: { id: 1000099 },
      data: expect.objectContaining({ liberado: 0, codigo_acesso: null }),
    });
    expect(prisma.$transaction).toHaveBeenCalled();
    // N1 (11/12): rosto marcado pending na mesma transação da revogação.
    expect(prisma.pessoas.updateMany).toHaveBeenCalledWith({
      where: { face_id: { not: null }, visitas: { some: { id: 1000099 } } },
      data: { face_sync_status: 'pending' },
    });
    expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(3);
  });

  it('revogar zera liberado e codigo_acesso do Visitante legado quando não há id_visita', async () => {
    const { svc, prisma } = build();

    prisma.vagas.findFirst.mockResolvedValueOnce({
      id: 101,
      id_apartamento: APTO.id,
      tipo_ocupacao: 'visitante',
      id_visita: null,
      id_visitante: 777,
    });

    await svc.revogar(1, APTO.id, 101);

    expect(prisma.visitantes.update).toHaveBeenCalledWith({
      where: { id: 777 },
      data: expect.objectContaining({ liberado: 0, codigo_acesso: null }),
    });
  });

  it('rejeita liberar com BadRequestException quando a Visita encontrada está bloqueada pela portaria', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();

    prisma.visitas.findFirst.mockResolvedValueOnce({
      id: 1000111,
      id_pessoa: 2000033,
      id_apartamento: APTO.id,
      codigo_acesso: '445566',
      bloqueado: 1,
    });

    await expect(
      svc.liberar(1, APTO.id, {
        id_morador_titular: 5,
        tipo: 'visitante',
        id_visitante: 2000033,
        fim: FIM_FUT,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.visitas.update).not.toHaveBeenCalled();
  });

  it('F1-4: rejeita quando a PESSOA está bloqueada (visita sem bloqueio) e não grava nada', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();
    prisma.visitas.findFirst.mockResolvedValueOnce({
      id: 1000222, id_pessoa: 2000044, id_apartamento: APTO.id, codigo_acesso: '778899', bloqueado: 0,
    });
    prisma.pessoas.findUnique.mockResolvedValueOnce({ bloqueado: 1 });
    await expect(
      svc.liberar(1, APTO.id, { id_morador_titular: 5, tipo: 'visitante', id_visitante: 2000044, fim: '2099-09-22T18:00:00.000Z' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.visitas.update).not.toHaveBeenCalled();
    expect(prisma.vagas.create).not.toHaveBeenCalled();
  });
});
