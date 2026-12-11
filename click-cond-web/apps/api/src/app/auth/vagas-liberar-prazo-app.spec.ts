import { BadRequestException } from '@nestjs/common';
import { MobileAuthService } from './mobile-auth.service';
import { assertPrazoVagaVisitante } from '../vagas/vaga-vigente.util';

/**
 * Segurança 11/12 (E1/F3-3): a vaga de visitante pelo app aceitava sem fim, no passado ou invertida
 * — a vaga ficava eterna e anulava as regras da saída. Agora exige o mesmo prazo do console:
 * fim obrigatório, no futuro, depois do início e no teto de 365 dias (E2). Nada é gravado.
 */
describe('MobileAuthService.liberarVaga — prazo da vaga de visitante (E1)', () => {
  const APTO = { id: 10, id_condominio: 1, bloco: 'A', apto: '101', qtd_vagas: 3 };
  const CTX = { moradorId: 5, idCondominio: 1, apto: APTO };

  function build() {
    const prisma: any = {
      isConnected: true,
      vagas: { count: jest.fn(async () => 0), create: jest.fn(async ({ data }: any) => ({ id: 99, ...data })) },
      veiculos: { count: jest.fn(async () => 0), findFirst: jest.fn() },
      moradores: { findFirst: jest.fn(), findMany: jest.fn(async () => [{ id: 5 }]) },
      visitas: { findFirst: jest.fn(), update: jest.fn() },
      visitantes: { findFirst: jest.fn(), update: jest.fn() },
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, { syncVisitante: jest.fn() } as any);
    jest.spyOn(svc as any, 'resolveMoradorApto').mockResolvedValue(CTX);
    return { svc, prisma };
  }
  const fmt = (ms: number) => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 19); // local Brasília sem fuso
  const DIA = 86400000;

  it.each([
    ['sem fim', {}],
    ['fim no passado', { fim: fmt(Date.now() - DIA) }],
    ['fim antes do início', { inicio: fmt(Date.now() + 2 * DIA), fim: fmt(Date.now() + DIA) }],
    ['fim além de 365 dias', { fim: fmt(Date.now() + 400 * DIA) }],
  ])('RECUSA %s sem gravar nada', async (_n, datas) => {
    const { svc, prisma } = build();
    await expect(svc.liberarVaga(1, 1, { tipo: 'visitante', id_visita: 7, ...datas })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.visitas.findFirst).not.toHaveBeenCalled();
    expect(prisma.visitas.update).not.toHaveBeenCalled();
    expect(prisma.vagas.create).not.toHaveBeenCalled();
  });

  it('o helper comum aceita prazo válido', () => {
    expect(() => assertPrazoVagaVisitante(new Date(), new Date(Date.now() + DIA))).not.toThrow();
  });
});
