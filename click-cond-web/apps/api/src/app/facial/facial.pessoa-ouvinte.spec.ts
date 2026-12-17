import { Logger } from '@nestjs/common';
import { FacialService, EventoPessoaFacial } from './facial.service';

/**
 * Entrega C (17/12): os sync/unsync públicos avisam quem se inscreveu (a coleção de rostos) que a pessoa pode ter
 * mudado. O ouvinte roda solto: erro vira aviso no log e nunca quebra o sync nem o unsync.
 */
describe('FacialService — ouvinte da pessoa', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterEach(() => {
    delete process.env['PESSOAS_MIGRATION_ENABLED'];
  });

  const menor = new Date(Date.now() - 10 * 365 * 86_400_000);

  function build(prismaExtra: any = {}) {
    const prisma: any = {
      isConnected: true,
      moradores: {
        findUnique: jest.fn(async () => ({ id: 5, id_condominio: 1, id_user: 50, data_nascimento: menor, extra2: null, face_id: null, face_sync_error: null })),
        update: jest.fn(async () => ({})),
      },
      visitas: { findUnique: jest.fn(async () => ({ id_pessoa: 77 })) },
      facial_Devices: { findMany: jest.fn(async () => []) },
      ...prismaExtra,
    };
    const svc = new FacialService(
      prisma, null as any, null as any, null as any, { registrar: jest.fn() } as any,
      null as any, null as any, null as any, null as any, null as any,
    );
    Object.defineProperty(svc, 'credenciaisFacial', { value: { ativasDaPessoa: jest.fn(async () => []) } });
    const eventos: EventoPessoaFacial[] = [];
    svc.aoMudarPessoa((e) => {
      eventos.push(e);
    });
    return { svc, prisma, eventos };
  }

  const esvaziar = () => new Promise((r) => setImmediate(r));

  it('syncMorador de menor sem termo (pulado) emite { tipo: "morador", id }', async () => {
    const { svc, eventos } = build();
    await expect(svc.syncMorador(5)).resolves.toMatchObject({ skipped: true });
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'morador', id: 5 }]);
  });

  it('I1 (revisão final): avisarPessoaMudou emite o evento para limpeza de foto que não passa pelo unsync; id inválido não emite', async () => {
    const { svc, eventos } = build();
    svc.avisarPessoaMudou('morador', 5, { excluido: true });
    svc.avisarPessoaMudou('visitante', 9);
    svc.avisarPessoaMudou('visitante', 0, { excluido: true });
    svc.avisarPessoaMudou('pessoa', -1);
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'morador', id: 5, excluido: true }, { tipo: 'visitante', id: 9 }]);
  });

  it('sem banco conectado não emite', async () => {
    const { svc, prisma, eventos } = build();
    prisma.isConnected = false;
    await svc.syncMorador(5);
    await svc.syncPessoa(7);
    await svc.unsyncPessoa(7, 'f', 1);
    await esvaziar();
    expect(eventos).toEqual([]);
  });

  it('syncVisitante com a migração de Pessoas emite só { tipo: "pessoa", id: <id_pessoa> }', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, eventos } = build({ pessoas: {} });
    jest.spyOn(svc as any, 'syncPessoaComLock').mockResolvedValue({ ok: true });
    await svc.syncVisitante(12);
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'pessoa', id: 77 }]);
  });

  it('syncVisitante legado emite { tipo: "visitante" } e syncPrestadorServico emite { tipo: "prestador" }', async () => {
    const { svc, eventos } = build();
    jest.spyOn(svc as any, 'syncVisitanteComLock').mockResolvedValue({ ok: true });
    jest.spyOn(svc as any, 'syncPrestadorServicoComLock').mockRejectedValue(new Error('falhou'));
    await svc.syncVisitante(12);
    await expect(svc.syncPrestadorServico(3)).rejects.toThrow('falhou');
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'visitante', id: 12 }, { tipo: 'prestador', id: 3 }]);
  });

  it('unsyncPessoa sem deviceIds emite; com deviceIds [3] não emite', async () => {
    const { svc, eventos } = build();
    await expect(svc.unsyncPessoa(7, 'face-7', 1)).resolves.toBe(true);
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'pessoa', id: 7, excluido: false }]);
    eventos.length = 0;
    await svc.unsyncPessoa(7, 'face-7', 1, { deviceIds: [3] });
    await esvaziar();
    expect(eventos).toEqual([]);
  });

  it('unsyncVisitante com aposExclusao emite excluido: true; unsyncMoradorExcluido sem face_id emite excluido: true', async () => {
    const { svc, eventos } = build();
    await svc.unsyncVisitante(4, 'face-4', 1, { aposExclusao: true });
    await svc.unsyncMoradorExcluido(5, null, 1);
    await esvaziar();
    expect(eventos).toEqual([
      { tipo: 'visitante', id: 4, excluido: true },
      { tipo: 'morador', id: 5, excluido: true },
    ]);
  });

  it('unsyncMoradorExcluido com face_id emite uma vez só; unsyncMorador e unsyncPrestadorServico emitem', async () => {
    const { svc, eventos } = build();
    await svc.unsyncMoradorExcluido(5, 'face-5', 1);
    await esvaziar();
    expect(eventos).toEqual([{ tipo: 'morador', id: 5, excluido: true }]);
    eventos.length = 0;
    await svc.unsyncMorador(6, 'face-6', 1);
    await svc.unsyncPrestadorServico(8, 'face-8', 1, { aposExclusao: true });
    await esvaziar();
    expect(eventos).toEqual([
      { tipo: 'morador', id: 6, excluido: false },
      { tipo: 'prestador', id: 8, excluido: true },
    ]);
  });

  it('ouvinte que lança não quebra o sync nem o unsync (vira aviso no log)', async () => {
    const { svc, eventos } = build();
    const aviso = jest.spyOn((svc as any).logger, 'warn');
    svc.aoMudarPessoa(() => {
      throw new Error('síncrono');
    });
    svc.aoMudarPessoa(async () => {
      throw new Error('assíncrono');
    });
    await expect(svc.syncMorador(5)).resolves.toMatchObject({ skipped: true });
    await expect(svc.unsyncPessoa(7, 'face-7', 1)).resolves.toBe(true);
    await esvaziar();
    expect(eventos).toHaveLength(2);
    expect(aviso.mock.calls.filter((c) => String(c[0]).includes('Ouvinte da pessoa'))).toHaveLength(4);
  });
});
