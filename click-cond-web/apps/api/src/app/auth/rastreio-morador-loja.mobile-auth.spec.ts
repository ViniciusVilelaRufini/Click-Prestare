import { MobileAuthService } from './mobile-auth.service';

/**
 * Dono 01/12: o "a chegar" do morador sem loja informada gravava "iFood" (e por isso nunca casava com
 * o pacote liberado pelo interfone). Sem loja: vazio (null). Com loja: a que o morador escolheu.
 */
describe('cadastrarRastreioMorador — loja do aviso "a chegar"', () => {
  function build() {
    const prisma: any = {
      isConnected: true,
      encomendas: { create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })) },
    };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
    const svc = new MobileAuthService(prisma, { sign: jest.fn() } as any, {} as any, {} as any, {} as any, tenant, {} as any, {} as any);
    return { svc, prisma };
  }
  const payload: any = { sub: 7, typeAccess: 'Morador', id_condominio: 1 };
  const base = { descricao: 'Fone', id_condominio: 1, destinatario_apto: '106', destinatario_bloco: 'A' };

  it.each([
    ['sem o campo', undefined],
    ['vazio', ''],
    ['só espaços', '   '],
    ['null', null],
  ])('sem loja (%s) → recebido_de null, não "iFood"', async (_rotulo, recebidoDe) => {
    const { svc, prisma } = build();
    await svc.cadastrarRastreioMorador(7, { ...base, recebido_de: recebidoDe as any }, payload);
    expect(prisma.encomendas.create).toHaveBeenCalledWith({ data: expect.objectContaining({ recebido_de: null, status: 'Esperando' }) });
  });

  it('com loja: a escolhida, sem espaços nas pontas', async () => {
    const { svc, prisma } = build();
    await svc.cadastrarRastreioMorador(7, { ...base, recebido_de: ' Mercado Livre ' }, payload);
    expect(prisma.encomendas.create).toHaveBeenCalledWith({ data: expect.objectContaining({ recebido_de: 'Mercado Livre' }) });
  });
});
