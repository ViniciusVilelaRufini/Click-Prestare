import { BadRequestException } from '@nestjs/common';
import { VisitantesService, assertJanelaEditada } from './visitantes.service';
import { gravacaoCondicional } from './where-falso.testutil';

const DIA = 86400000;
const porteiro = { sub: 3, nome: 'Portaria', id_condominio: 1, turno: 'Manha' } as any;

/**
 * Segurança 11/12 (E4b): o check-in manual numa visita de acesso longo revogada de propósito
 * (liberado=0, término além de hoje) gravava liberado=1 e a saída mantinha por até 365 dias.
 */
describe('E4b: check-in manual não religa revogação de acesso longo', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  function montar(extra: Record<string, unknown>) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const pessoa = { id: 2000001, nome: 'Prestador', bloqueado: 0 };
    const visita: any = {
      id: 1000004, id_pessoa: 2000001, id_condominio: 1, id_apartamento: 106, user: 7,
      is_visitante: 0, is_prestador: 1, data_hora_inicio: new Date(Date.now() - DIA),
      data_hora_termino: new Date(Date.now() + 200 * DIA),
      data_entrada: null, data_saida: null, codigo_acesso: null, liberado: 0, bloqueado: 0,
      auth_status: null,
      ...extra,
    };
    const rel = (v: any) => ({ ...v, pessoa, apartamento: { bloco: 'A', apto: '106' } });
    const prisma: any = {
      isConnected: true,
      visitas: {
        update: jest.fn(async ({ data }: any) => rel(Object.assign(visita, data))),
        updateMany: jest.fn(gravacaoCondicional(visita, rel).updateMany),
        findUnique: jest.fn(gravacaoCondicional(visita, rel).findUnique),
      },
    };
    const svc = new VisitantesService(
      prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    const s = svc as any;
    jest.spyOn(s, 'assertPodeAcessarVisita').mockImplementation(async () => rel(visita));
    jest.spyOn(s, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, visita };
  }

  it('prestador revogado (liberado=0, 200 dias): registra a entrada sem religar', async () => {
    const { svc, visita } = montar({});
    await svc.checkIn(1000004, porteiro);
    expect(visita.data_entrada).toBeInstanceOf(Date);
    expect(visita.liberado).toBe(0);
  });

  it('prestador liberado continua liberado', async () => {
    const { svc, visita } = montar({ liberado: 1 });
    await svc.checkIn(1000004, porteiro);
    expect(visita.liberado).toBe(1);
  });

  it('visita de hoje sem liberação: a portaria libera a entrada de hoje (como antes)', async () => {
    const { svc, visita } = montar({
      is_prestador: 0, is_visitante: 1,
      // Janela de um dia (≤ 24 h, ehJanelaRecorrente): não é acesso longo.
      data_hora_inicio: new Date(Date.now() - 2 * 3_600_000), data_hora_termino: new Date(Date.now() + 60_000),
    });
    await svc.checkIn(1000004, porteiro);
    expect(visita.liberado).toBe(1);
  });
});

describe('E5: edição confere início < término com o lado gravado', () => {
  const gravado = { data_hora_inicio: new Date('2026-12-20T13:00:00Z'), data_hora_termino: new Date('2026-12-21T13:00:00Z') };
  it('término novo antes do início gravado: 400', () => {
    expect(() => assertJanelaEditada(undefined, new Date('2026-12-19T13:00:00Z'), gravado)).toThrow(BadRequestException);
  });
  it('início novo depois do término gravado: 400', () => {
    expect(() => assertJanelaEditada(new Date('2026-12-22T13:00:00Z'), undefined, gravado)).toThrow(BadRequestException);
  });
  it('janela válida ou nada mudou: passa', () => {
    expect(() => assertJanelaEditada(undefined, new Date('2026-12-25T13:00:00Z'), gravado)).not.toThrow();
    expect(() => assertJanelaEditada(undefined, undefined, gravado)).not.toThrow();
  });

  it('update com "dd/MM/yyyy" invertido: 400 antes de tocar o banco', async () => {
    const prisma: any = { isConnected: true };
    const svc = new VisitantesService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(
      svc.update({ id: 1, data_hora_inicio: '25/12/2026 10:00', data_hora_termino: '24/12/2026 10:00' } as any, porteiro),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.update({ id: 1, data_hora_termino: 'amanhã cedo' } as any, porteiro)).rejects.toThrow(/inválida/);
  });
});

/** Segurança 11/12 (E9): o desbloqueio legado religava TODAS as linhas de prestador. */
describe('E9: bloqueio/desbloqueio legado (Visitantes) só mexe em bloqueado', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });
  function montar(bloqueadoAntes: number) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const ref = { id: 5, id_condominio: 1, nome: 'P', is_prestador: 1, bloqueado: bloqueadoAntes, foto_pessoa: null, foto_documento: null, doc_identificacao: null };
    const prisma: any = {
      isConnected: true,
      visitantes: { findUnique: jest.fn(async () => ref), updateMany: jest.fn(async () => ({ count: 2 })) },
    };
    const svc = new VisitantesService(prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any, {} as any);
    const s = svc as any;
    jest.spyOn(s, 'assertFlagCadastrarVisitante').mockResolvedValue(undefined);
    jest.spyOn(s, 'registrosDaPessoa').mockResolvedValue([{ id: 5 }, { id: 6 }]);
    jest.spyOn(s, 'registrarConsentimentoDoCadastro').mockResolvedValue(false);
    jest.spyOn(s, 'fireFacialSync').mockImplementation(() => undefined);
    return { svc, prisma };
  }
  it('desbloquear: só bloqueado=0 + pending, sem religar', async () => {
    const { svc, prisma } = montar(1);
    await svc.atualizarPessoa(1, 5, { bloqueado: 0 } as any, porteiro);
    const data = prisma.visitantes.updateMany.mock.calls[0][0].data;
    expect(data).toEqual({ bloqueado: 0, face_sync_status: 'pending' });
  });
  it('bloquear: só bloqueado=1 + pending (liberado e PIN intactos)', async () => {
    const { svc, prisma } = montar(0);
    await svc.atualizarPessoa(1, 5, { bloqueado: 1 } as any, porteiro);
    const data = prisma.visitantes.updateMany.mock.calls[0][0].data;
    expect(data).toEqual({ bloqueado: 1, face_sync_status: 'pending' });
  });
});

describe('N1: saída pelo console que revoga marca o rosto pending na mesma escrita', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });
  function montar(extra: Record<string, unknown>) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const visita: any = {
      id: 9, id_pessoa: 3, id_condominio: 1, id_apartamento: 106, is_prestador: 0, liberado: 1,
      data_entrada: new Date(Date.now() - 3600_000), data_saida: null, data_hora_termino: new Date(Date.now() + 3600_000),
      dias_semana: null, ...extra,
    };
    const prisma: any = {
      isConnected: true,
      vagas: { findFirst: jest.fn(async () => null), updateMany: jest.fn(async () => ({ count: 0 })) },
      visitas: { update: jest.fn(async ({ data }: any) => ({ ...visita, ...data, pessoa: { nome: 'V' }, apartamento: {} })) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    const s = svc as any;
    jest.spyOn(s, 'assertPodeAcessarVisita').mockResolvedValue(visita);
    jest.spyOn(s, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, prisma };
  }
  it('visitante avulso: liberado=0 e pessoa.face_sync_status=pending no mesmo update', async () => {
    const { svc, prisma } = montar({});
    await svc.checkOut(9, porteiro).catch(() => undefined);
    const data = prisma.visitas.update.mock.calls[0][0].data;
    expect(data.liberado).toBe(0);
    expect(data.pessoa).toEqual({ update: { face_sync_status: 'pending' } });
  });
  it('prestador que mantém a liberação: não marca', async () => {
    const { svc, prisma } = montar({ is_prestador: 1, data_hora_inicio: new Date(Date.now() - DIA), data_hora_termino: new Date(Date.now() + 30 * DIA) });
    await svc.checkOut(9, porteiro).catch(() => undefined);
    const data = prisma.visitas.update.mock.calls[0][0].data;
    expect(data.liberado).toBe(1);
    expect(data.pessoa).toBeUndefined();
  });
});
