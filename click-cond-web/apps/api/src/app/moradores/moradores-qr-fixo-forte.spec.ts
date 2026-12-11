import { MoradoresService } from './moradores.service';

/**
 * Segurança 11/12 (A3/P7/E8): o QR fixo do morador precisa de 12+ caracteres e não pode
 * coincidir com o código de uma visita (tabela `Visitas`, além de `Visitantes`).
 */
describe('MoradoresService — QR fixo forte', () => {
  function montar(over: any = {}) {
    const prisma: any = {
      isConnected: true,
      moradores: { findFirst: jest.fn().mockResolvedValue(null) },
      visitantes: { findFirst: jest.fn().mockResolvedValue(null) },
      visitas: { findFirst: jest.fn().mockResolvedValue(null) },
      ...over,
    };
    const service = new MoradoresService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { service, prisma, assert: (qr: string | null) => (service as any).assertCredencialDisponivel(1, null, qr, null) };
  }

  it('recusa QR curto (ex.: "101" ou 6 dígitos)', async () => {
    const { assert } = montar();
    await expect(assert('101')).rejects.toThrow(/fraco/);
    await expect(assert('482913')).rejects.toThrow(/fraco/);
  });

  it('aceita QR forte livre e vazio', async () => {
    const { assert } = montar();
    await expect(assert('MABCDEF0123456789')).resolves.toBeUndefined();
    await expect(assert(null)).resolves.toBeUndefined();
  });

  it('recusa QR já usado como código de uma visita (E8)', async () => {
    const { assert, prisma } = montar({ visitas: { findFirst: jest.fn().mockResolvedValue({ id: 9 }) } });
    await expect(assert('MABCDEF0123456789')).rejects.toThrow(/visita/);
    expect(prisma.visitas.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id_condominio: 1, codigo_acesso: 'MABCDEF0123456789' } }));
  });
});
