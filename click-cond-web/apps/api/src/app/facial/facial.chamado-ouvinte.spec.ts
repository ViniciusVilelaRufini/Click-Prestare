import { Logger } from '@nestjs/common';
import { FacialService, EventoChamadoAutomatico, descricaoChamadoOffline } from './facial.service';

/**
 * Entrega 4 (R7): o chamado automático de aparelho offline avisa quem se inscreveu (o diagnóstico), sem nunca
 * atrasar nem quebrar o heartbeat. Abrir emite o id da ocorrência; fechar emite os ids fechados.
 */
describe('FacialService — ouvinte do chamado automático', () => {
  beforeAll(() => Logger.overrideLogger(false));

  const device = { id: 5, nome: 'Portaria', tipo: 'facial', id_condominio: 10 };

  function build(opts: { ultimaAcao?: string | null; abertos?: Array<{ id: number }>; existente?: any; shouldOpen?: boolean } = {}) {
    const prisma: any = {
      auditLog: {
        findFirst: jest.fn(async () => (opts.ultimaAcao ? { acao: opts.ultimaAcao, created_at: new Date(Date.now() - 20 * 60_000) } : null)),
      },
      ocorrencias: {
        findFirst: jest.fn(async () => opts.existente ?? null),
        findMany: jest.fn(async () => opts.abertos ?? []),
        update: jest.fn(async () => ({})),
        create: jest.fn(async ({ data }: any) => ({ id: 321, ...data })),
      },
      ocorrencias_Categorias: { findFirst: jest.fn(async () => ({ id: 1, nome: 'Dispositivos' })) },
    };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const agent: any = { reportDeviceStatus: jest.fn(async () => ({ shouldOpenTicket: opts.shouldOpen ?? true })) };
    const svc = new FacialService(
      prisma, null as any, null as any, null as any, auditoria,
      null as any, agent, null as any, null as any, null as any,
    );
    return { svc, prisma };
  }

  const esvaziar = () => new Promise((r) => setImmediate(r));

  it('abrir emite com o id da ocorrência', async () => {
    const { svc, prisma } = build();
    const eventos: EventoChamadoAutomatico[] = [];
    svc.aoChamadoAutomatico((e) => { eventos.push(e); });
    await (svc as any).handleDeviceStatusTransition(device, false);
    await esvaziar();
    expect(prisma.ocorrencias.create).toHaveBeenCalledTimes(1);
    expect(eventos).toEqual([{ evento: 'aberto', idOcorrencia: 321, categoria: 'Dispositivos', device }]);
  });

  it('fechar emite os ids fechados; nada fechado → não emite', async () => {
    const a = build({ ultimaAcao: 'OFFLINE', abertos: [{ id: 7 }, { id: 9 }] });
    const eventos: EventoChamadoAutomatico[] = [];
    a.svc.aoChamadoAutomatico((e) => { eventos.push(e); });
    await (a.svc as any).handleDeviceStatusTransition(device, true);
    await esvaziar();
    expect(eventos).toEqual([{ evento: 'resolvido', idsOcorrencia: [7, 9], categoria: 'Dispositivos', device }]);

    const b = build({ ultimaAcao: 'OFFLINE', abertos: [] });
    const nenhum = jest.fn();
    b.svc.aoChamadoAutomatico(nenhum);
    await (b.svc as any).handleDeviceStatusTransition(device, true);
    await esvaziar();
    expect(nenhum).not.toHaveBeenCalled();
  });

  it('chamado já aberto ou offline há pouco → não cria nem emite', async () => {
    const { svc, prisma } = build({ existente: { id: 1, descricao: descricaoChamadoOffline(device) } });
    const fn = jest.fn();
    svc.aoChamadoAutomatico(fn);
    await (svc as any).handleDeviceStatusTransition(device, false);
    await esvaziar();
    expect(prisma.ocorrencias.create).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();
  });

  it('ouvinte que lança (síncrono ou assíncrono) não quebra handleDeviceStatusTransition e o chamado é criado', async () => {
    const { svc, prisma } = build();
    const depois = jest.fn();
    svc.aoChamadoAutomatico(() => { throw new Error('síncrono'); });
    svc.aoChamadoAutomatico(async () => { throw new Error('assíncrono'); });
    svc.aoChamadoAutomatico(depois);
    await expect((svc as any).handleDeviceStatusTransition(device, false)).resolves.toBeUndefined();
    await esvaziar();
    expect(prisma.ocorrencias.create).toHaveBeenCalledTimes(1);
    expect(depois).toHaveBeenCalledTimes(1);
  });

  it('ouvinte lento (nunca termina) não segura a transição', async () => {
    const { svc } = build();
    svc.aoChamadoAutomatico(() => new Promise<void>(() => undefined));
    await expect((svc as any).handleDeviceStatusTransition(device, false)).resolves.toBeUndefined();
  });

  it('o teste manual passa pela mesma função e emite também', async () => {
    const { svc } = build();
    const fn = jest.fn();
    svc.aoChamadoAutomatico(fn);
    await (svc as any).handleDeviceStatusTransition(device, false, true);
    await esvaziar();
    expect(fn).toHaveBeenCalledWith(expect.objectContaining({ evento: 'aberto', idOcorrencia: 321 }));
  });
});
