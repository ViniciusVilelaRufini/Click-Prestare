import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrestadoresService, terminoDoPrestador } from './prestadores.service';
import { RevogarAcessosDoMoradorService } from '../moradores/revogar-acessos-do-morador.service';
import { FacialService } from '../facial/facial.service';
import { tetoTermino } from '../common/visita-passagem.util';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * Segurança 11/12 (E3, CRÍTICO): o prestador de serviço que o morador cadastra no app virava
 * "funcionário" no facial sem término, sem bloqueio e sem revogação na saída do morador.
 */
const DIA = 86400000;
const morador: JwtPayload = { sub: 50, nome: 'Morador', typeAccess: 'Morador' };
const sindico: JwtPayload = { sub: 51, nome: 'Síndico', typeAccess: 'Sindico' };
const MEU_APTO = 7;

function build(existente: any = null) {
  const atual = existente ?? { id: 102, id_condominio: 1, id_apartamento: MEU_APTO, email: null, nome: 'Pintor', telefone: null };
  const prisma: any = {
    isConnected: true,
    prestadores_servico: {
      findFirst: jest.fn(async () => existente),
      findUnique: jest.fn(async () => atual),
      update: jest.fn(async ({ data }: any) => ({ ...atual, ...data })),
      create: jest.fn(async ({ data }: any) => ({ id: 999, ...data })),
    },
    apartamentos: { findUnique: jest.fn(async () => ({ id_condominio: 1 })) },
    apartamentos_Users: {
      findFirst: jest.fn(async ({ where }: any) => (where.id_user === 50 && where.id_apto === MEU_APTO ? { id_apto: MEU_APTO } : null)),
    },
  };
  const storage: any = { isDataUrl: () => false, uploadDataUrl: jest.fn() };
  const facial: any = { syncPrestadorServico: jest.fn(async () => undefined) };
  const tenant: any = {
    assertCondominio: jest.fn(async () => undefined),
    assertEntidade: jest.fn(async () => undefined),
    assertPermissaoFuncionario: jest.fn(async () => undefined),
  };
  return { svc: new PrestadoresService(prisma, storage, facial, tenant), prisma, facial };
}

describe('E3: término do prestador de serviço', () => {
  it('morador sem término informado (app não manda): grava 365 dias (fim do dia) e o autor', async () => {
    const { svc, prisma } = build();
    await svc.create({ nome: 'X', id_condominio: 1, id_apartamento: MEU_APTO }, morador);
    const data = prisma.prestadores_servico.create.mock.calls[0][0].data;
    expect(data.data_hora_termino).toBeInstanceOf(Date);
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now() + 364 * DIA);
    expect(data.data_hora_termino.getTime()).toBeLessThanOrEqual(Date.now() + 366 * DIA);
    expect(data.id_user).toBe(50);
    expect(data.bloqueado).toBe(0);
  });

  it('morador com término acima de 365 dias: 400 sem gravar', async () => {
    const { svc, prisma } = build();
    const longe = new Date(Date.now() + 400 * DIA).toISOString();
    await expect(
      svc.create({ nome: 'X', id_condominio: 1, id_apartamento: MEU_APTO, data_hora_termino: longe }, morador),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.prestadores_servico.create).not.toHaveBeenCalled();
  });

  it('término no passado ou ilegível: 400', () => {
    expect(() => terminoDoPrestador(new Date(Date.now() - DIA), true)).toThrow(BadRequestException);
    expect(() => terminoDoPrestador('banana', true)).toThrow(BadRequestException);
  });

  it('síndico sem término: sem prazo (cadastro da administração) e sem autor', async () => {
    const { svc, prisma } = build();
    await svc.create({ nome: 'Y', id_condominio: 1 }, sindico);
    const data = prisma.prestadores_servico.create.mock.calls[0][0].data;
    expect(data.data_hora_termino).toBeNull();
    expect(data.id_user).toBeNull();
  });

  it('morador não apaga o prazo na edição: vazio vira 365 dias', async () => {
    const { svc, prisma } = build();
    await svc.update(102, { data_hora_termino: null }, undefined, morador);
    const data = prisma.prestadores_servico.update.mock.calls[0][0].data;
    expect(data.data_hora_termino).toBeInstanceOf(Date);
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now() + 364 * DIA);
  });

  it('recadastro pelo nome de prestador antigo sem prazo: não encurta para "só hoje" (365 dias)', async () => {
    const antigo = { id: 102, id_condominio: 1, id_apartamento: MEU_APTO, email: null, nome: 'Diarista', telefone: null, data_hora_termino: null };
    const { svc, prisma } = build(antigo);
    await svc.create({ nome: 'Diarista', id_condominio: 1, id_apartamento: MEU_APTO, dias_semana: '2' }, morador);
    const data = prisma.prestadores_servico.update.mock.calls[0][0].data;
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now() + 364 * DIA);
  });

  it('padrão do morador nunca passa do teto de 365 dias', () => {
    const agora = Date.now();
    const t = terminoDoPrestador(null, true, agora)!;
    expect(t.getTime()).toBeLessThanOrEqual(tetoTermino(agora).getTime());
    expect(t.getTime()).toBeGreaterThan(agora + 364 * DIA);
  });

  it('edição com término acima do teto: 400', async () => {
    const { svc } = build();
    await expect(
      svc.update(102, { data_hora_termino: new Date(Date.now() + 500 * DIA).toISOString() }, undefined, sindico),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bloquear é da administração: morador recebe 403, síndico grava bloqueado=1 e re-sincroniza', async () => {
    const a = build();
    await expect(a.svc.update(102, { bloqueado: 1 }, undefined, morador)).rejects.toBeInstanceOf(ForbiddenException);
    const b = build();
    await b.svc.update(102, { bloqueado: 1 }, undefined, sindico);
    expect(b.prisma.prestadores_servico.update.mock.calls[0][0].data.bloqueado).toBe(1);
    expect(b.facial.syncPrestadorServico).toHaveBeenCalledWith(102);
  });
});

describe('E3: facial não enrola prestador bloqueado ou vencido', () => {
  const svc: any = Object.create(FacialService.prototype);
  const todos = 'dom,seg,ter,qua,qui,sex,sab';
  it('bloqueado = fora', () => {
    expect(svc.prestadorNoDiaAutorizado({ dias_semana: todos, bloqueado: 1 })).toBe(false);
  });
  it('término vencido = fora; futuro = dentro', () => {
    expect(svc.prestadorNoDiaAutorizado({ dias_semana: todos, data_hora_termino: new Date(Date.now() - 1000) })).toBe(false);
    expect(svc.prestadorNoDiaAutorizado({ dias_semana: todos, data_hora_termino: new Date(Date.now() + DIA) })).toBe(true);
    expect(svc.prestadorNoDiaAutorizado({ dias_semana: todos, data_hora_termino: null, bloqueado: 0 })).toBe(true);
  });
});

describe('E3: saída do morador revoga os prestadores que ele cadastrou', () => {
  function prisma(prestadores: any[]) {
    return {
      prestadores_servico: {
        findMany: jest.fn(async () => prestadores),
        updateMany: jest.fn(async () => ({ count: prestadores.length })),
      },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    } as any;
  }

  it('aplicar: término = agora + pending, sync do rosto e auditoria; só os dele na unidade que saiu', async () => {
    const p = prisma([{ id: 900, id_condominio: 1 }]);
    const facial: any = { syncPrestadorServico: jest.fn(async () => ({})) };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const svc = new RevogarAcessosDoMoradorService(p, facial, auditoria);
    await svc.aplicar(
      { idUser: 41, unidades: [{ idApto: 7, idCondominio: 1 }], visitas: [], visitantes: [], vagas: [], convites: [] },
      'teste',
    );
    const where = p.prestadores_servico.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ id_user: 41, id_apartamento: { in: [7] } });
    const data = p.prestadores_servico.updateMany.mock.calls[0][0].data;
    expect(data.data_hora_termino).toBeInstanceOf(Date);
    expect(data.face_sync_status).toBe('pending');
    expect(facial.syncPrestadorServico).toHaveBeenCalledWith(900);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'MORADOR_SAIU_ACESSOS_REVOGADOS', detalhes: expect.objectContaining({ prestadores: 1 }) }));
  });

  it('nunca lança (a saída já foi gravada)', async () => {
    const p = prisma([]);
    p.prestadores_servico.findMany.mockRejectedValueOnce(new Error('db'));
    const svc = new RevogarAcessosDoMoradorService(p, undefined, undefined);
    await expect(svc.revogarPrestadoresDoMorador(41, [{ idApto: 7, idCondominio: 1 }], 'x')).resolves.toBe(0);
  });
});

describe('N1: saída do morador marca o rosto das visitas revogadas como pending na mesma transação', () => {
  it('pessoas.updateMany pending vai no mesmo $transaction das visitas', async () => {
    const p: any = {
      visitas: { updateMany: jest.fn(async () => ({ count: 1 })) },
      pessoas: { updateMany: jest.fn(async () => ({ count: 1 })) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };
    const svc = new RevogarAcessosDoMoradorService(p, { syncVisitante: jest.fn(async () => ({})) } as any, undefined);
    await svc.aplicar(
      { idUser: 41, unidades: [{ idApto: 7, idCondominio: 1 }], visitas: [{ id: 501, id_condominio: 1 }], visitantes: [], vagas: [], convites: [] },
      'teste',
    );
    expect(p.$transaction.mock.calls[0][0]).toHaveLength(2);
    expect(p.pessoas.updateMany).toHaveBeenCalledWith({
      where: { face_id: { not: null }, visitas: { some: { id: { in: [501] } } } },
      data: { face_sync_status: 'pending' },
    });
  });
});
