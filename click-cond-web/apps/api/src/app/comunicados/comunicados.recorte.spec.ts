import { BadRequestException } from '@nestjs/common';
import { ComunicadosService } from './comunicados.service';
import { avisarMoradoresDoCondominio } from './avisar-moradores.util';

jest.mock('./avisar-moradores.util', () => ({ avisarMoradoresDoCondominio: jest.fn(async () => undefined) }));
const avisar = avisarMoradoresDoCondominio as jest.Mock;

/**
 * Comunicado por bloco ou unidade (Task 3): o síndico escolhe o recorte ao
 * publicar; sem recorte, é o comunicado de hoje (condomínio inteiro).
 */
describe('ComunicadosService — recorte por bloco ou unidade', () => {
  const sindico: any = { sub: 1, typeAccess: 'Sindico', user: { id: 1 } };
  // Unidades do condomínio 1 (a 99 é de outro condomínio).
  const UNIDADES = [
    { id: 1, bloco: 'A', id_condominio: 1 },
    { id: 2, bloco: 'A', id_condominio: 1 },
    { id: 3, bloco: 'Bloco  B ', id_condominio: 1 },
    { id: 4, bloco: null, id_condominio: 1 },
    { id: 99, bloco: 'A', id_condominio: 2 },
  ];

  function build(antes: Record<string, unknown> = {}) {
    const linhaAntes = { id: 11, id_condominio: 1, titulo: 'a', descricao: 'b', alvo: 'todos', anexos: null, ...antes };
    const prisma: any = {
      isConnected: true,
      comunicados: {
        create: jest.fn(async (a: any) => {
          const { destinos: _d, ...data } = a.data;
          return { id: 11, ...data };
        }),
        update: jest.fn(async (a: any) => {
          const { destinos: _d, ...data } = a.data;
          return { ...linhaAntes, ...data };
        }),
        findUnique: jest.fn(async () => linhaAntes),
        delete: jest.fn(async () => linhaAntes),
      },
      apartamentos: {
        findMany: jest.fn(async (a: any) =>
          UNIDADES.filter(
            (u) => u.id_condominio === a.where.id_condominio && (!a.where.id?.in || a.where.id.in.includes(u.id)),
          ),
        ),
      },
      comunicados_Leituras: {
        deleteMany: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      comunicados_Destinos: { deleteMany: jest.fn(), createMany: jest.fn() },
      users: { findMany: jest.fn(async () => []) },
    };
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const service = new ComunicadosService(prisma, auditoria as any, tenant, { sendPushNotification: jest.fn() } as any);
    return { service, prisma, auditoria };
  }

  beforeEach(() => avisar.mockClear());

  it('sem alvo (payload do app 1.2.61 e do console atual) grava "todos" e nenhum destino, e avisa como hoje', async () => {
    const { service, prisma } = build();
    const criado = await service.create({ titulo: 'Obra', descricao: 'Amanhã', id_condominio: 1 } as any, sindico);
    expect(criado).toMatchObject({ id: 11, titulo: 'Obra' });
    const data = prisma.comunicados.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ titulo: 'Obra', descricao: 'Amanhã', alvo: 'todos', exige_ciencia: 0 });
    expect(data.destinos).toBeUndefined();
    expect(data.anexos).toBeNull();
    // Push de hoje: sem idsApto.
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar.mock.calls[0][2]).not.toHaveProperty('idsApto');
  });

  it('alvo desconhecido → 400 sem gravar', async () => {
    const { service, prisma } = build();
    await expect(
      service.create({ titulo: 'Obra', alvo: 'bloco', id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Destinatário inválido.'));
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it.each([[undefined], [[]], [['', '  ']]])('"blocos" sem bloco (%j) → 400', async (blocos) => {
    const { service, prisma } = build();
    await expect(
      service.create({ titulo: 'Obra', alvo: 'blocos', blocos, id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Escolha pelo menos um bloco.'));
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
    expect(avisar).not.toHaveBeenCalled();
  });

  it('"blocos" com bloco que não existe no condomínio → 400', async () => {
    const { service, prisma } = build();
    await expect(
      service.create({ titulo: 'Obra', alvo: 'blocos', blocos: ['A', 'Z'], id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Bloco não encontrado neste condomínio.'));
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it('"blocos" grava o texto aparado na mesma criação do comunicado e avisa só as unidades dos blocos', async () => {
    const { service, prisma } = build();
    await service.create(
      { titulo: 'Obra', alvo: 'blocos', blocos: [' a ', 'bloco b', 'A'], id_condominio: 1 } as any,
      sindico,
    );
    const data = prisma.comunicados.create.mock.calls[0][0].data;
    expect(data.alvo).toBe('blocos');
    // Destinos no create aninhado: uma só gravação (transação do Prisma).
    expect(data.destinos).toEqual({ create: [{ bloco: 'a', id_apto: null }, { bloco: 'bloco b', id_apto: null }] });
    expect(prisma.comunicados_Destinos.createMany).not.toHaveBeenCalled();
    expect(avisar.mock.calls[0][2].idsApto).toEqual([1, 2, 3]);
  });

  it('"unidades" sem unidade → 400', async () => {
    const { service } = build();
    await expect(
      service.create({ titulo: 'Obra', alvo: 'unidades', unidades: [], id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Escolha pelo menos uma unidade.'));
  });

  it.each([[[1, 99]], [[1, 'x']], [[0]]])('"unidades" com id_apto de outro condomínio ou inválido (%j) → 400', async (unidades) => {
    const { service, prisma } = build();
    await expect(
      service.create({ titulo: 'Obra', alvo: 'unidades', unidades, id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Unidade não pertence a este condomínio.'));
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it('"unidades" acima de 2000 (sem contar repetidas) → 400 sem consultar o banco', async () => {
    const { service, prisma } = build();
    const muitas = Array.from({ length: 2001 }, (_, i) => i + 1);
    await expect(
      service.create({ titulo: 'Obra', alvo: 'unidades', unidades: muitas, id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Escolha no máximo 2000 unidades.'));
    expect(prisma.apartamentos.findMany).not.toHaveBeenCalled();
  });

  it('"unidades" com 2000 distintas e repetidas passa do teto (repetidas não contam)', async () => {
    const { service, prisma } = build();
    const ids = [...Array.from({ length: 2000 }, (_, i) => i + 1), 1, 2, 3];
    // Nenhuma é do condomínio no mock além de 1-4: o erro esperado é de pertença, não de teto.
    await expect(
      service.create({ titulo: 'Obra', alvo: 'unidades', unidades: ids, id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Unidade não pertence a este condomínio.'));
    expect(prisma.apartamentos.findMany.mock.calls[0][0].where.id.in).toHaveLength(2000);
  });

  it('"unidades" grava os destinos na criação e o push leva os idsApto do recorte', async () => {
    const { service, prisma } = build();
    await service.create(
      { titulo: 'Obra', alvo: 'unidades', unidades: [3, 1, 3], exige_ciencia: true, id_condominio: 1 } as any,
      sindico,
    );
    const data = prisma.comunicados.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ alvo: 'unidades', exige_ciencia: 1 });
    expect(data.destinos).toEqual({ create: [{ bloco: null, id_apto: 3 }, { bloco: null, id_apto: 1 }] });
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar.mock.calls[0][1]).toBe(1);
    expect(avisar.mock.calls[0][2]).toMatchObject({ idsApto: [3, 1], excluirUserId: 1 });
  });

  it('"todos" ignora blocos/unidades enviados', async () => {
    const { service, prisma } = build();
    await service.create({ titulo: 'Obra', alvo: 'todos', blocos: ['A'], unidades: [1], id_condominio: 1 } as any, sindico);
    const data = prisma.comunicados.create.mock.calls[0][0].data;
    expect(data.alvo).toBe('todos');
    expect(data.destinos).toBeUndefined();
  });

  it('auditoria leva alvo e quantidade de destinos', async () => {
    const { service, auditoria } = build();
    await service.create({ titulo: 'Obra', alvo: 'unidades', unidades: [1, 2], id_condominio: 1 } as any, sindico);
    const reg = (auditoria.registrar.mock.calls as any[])[0][0];
    expect(reg.detalhes.recorte).toEqual({ alvo: 'unidades', destinos: 2, anexos: 0, exige_ciencia: false });
  });

  it('update que muda o recorte substitui os destinos (na mesma gravação) e não toca em Comunicados_Leituras', async () => {
    const { service, prisma } = build();
    await service.update(11, { alvo: 'blocos', blocos: ['A'] } as any, sindico);
    const arg = prisma.comunicados.update.mock.calls[0][0];
    expect(arg.data.alvo).toBe('blocos');
    expect(arg.data.destinos).toEqual({ deleteMany: {}, create: [{ bloco: 'A', id_apto: null }] });
    expect(arg.data).not.toHaveProperty('leituras');
    expect(prisma.comunicados_Leituras.deleteMany).not.toHaveBeenCalled();
    expect(prisma.comunicados_Leituras.updateMany).not.toHaveBeenCalled();
    // Editar não reenvia push.
    expect(avisar).not.toHaveBeenCalled();
  });

  it('update para "todos" apaga os destinos', async () => {
    const { service, prisma } = build({ alvo: 'unidades' });
    await service.update(11, { alvo: 'todos' } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data).toMatchObject({ alvo: 'todos', destinos: { deleteMany: {} } });
  });

  it('update sem alvo não mexe no recorte nem na ciência', async () => {
    const { service, prisma } = build({ alvo: 'unidades' });
    await service.update(11, { titulo: 'Novo' } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data).toEqual({ titulo: 'Novo' });
  });

  it('update valida o recorte no condomínio do comunicado', async () => {
    const { service, prisma } = build();
    await expect(service.update(11, { alvo: 'unidades', unidades: [99] } as any, sindico)).rejects.toThrow(
      new BadRequestException('Unidade não pertence a este condomínio.'),
    );
    expect(prisma.comunicados.update).not.toHaveBeenCalled();
  });

  it('update grava exige_ciencia 0/1', async () => {
    const { service, prisma } = build();
    await service.update(11, { exige_ciencia: 0 } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data).toEqual({ exige_ciencia: 0 });
  });

  it('remove apaga o comunicado (destinos e leituras saem em cascata no banco)', async () => {
    const { service, prisma } = build();
    await service.remove(11, sindico);
    expect(prisma.comunicados.delete).toHaveBeenCalledWith({ where: { id: 11 } });
    expect(prisma.comunicados_Destinos.deleteMany).not.toHaveBeenCalled();
    expect(prisma.comunicados_Leituras.deleteMany).not.toHaveBeenCalled();
  });
});
