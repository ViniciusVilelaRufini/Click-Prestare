import { avisarReconhecido } from './aviso-reconhecido';

const AGORA = Date.parse('2026-12-22T19:00:00Z');
const device = { id: 9, id_condominio: 5 };
const base = { evento: 'entrada', tipo_pessoa: 'morador', nome_pessoa: 'João', timestamp: new Date(AGORA - 1000), refs: { origem: 'facial' as const, id_morador: 12 } };
const montar = (faciais = 1) => ({
  prisma: { facial_Devices: { count: jest.fn(async () => faciais) }, moradores: { findFirst: jest.fn(async () => ({ bloco: null, apartamento: '12' })) } } as any,
  rt: { emitirPortaria: jest.fn() },
});

describe('aviso de rosto reconhecido', () => {
  it('manda quem é só para a portaria do condomínio', async () => {
    const { prisma, rt } = montar();
    await avisarReconhecido(prisma, rt, device, base, AGORA);
    expect(rt.emitirPortaria).toHaveBeenCalledWith(5, 'acesso:reconhecido', {
      id_device: 9, unico: true, em: '2026-12-22T18:59:59.000Z',
      pessoa: { chave: 'morador:12', tipo: 'morador', nome: 'João', unidade: { bloco: null, apto: '12' } },
    });
  });

  it('com dois faciais avisa que não é o único', async () => {
    const { prisma, rt } = montar(2);
    await avisarReconhecido(prisma, rt, device, base, AGORA);
    expect(rt.emitirPortaria.mock.calls[0][2].unico).toBe(false);
  });

  it.each([
    ['evento atrasado', { ...base, timestamp: new Date(AGORA - 11_000) }],
    ['acesso negado', { ...base, evento: 'negado' }],
    ['entrou pelo PIN', { ...base, refs: { origem: 'pin_facial' as const, id_morador: 12 } }],
    ['sem cadastro', { ...base, refs: { origem: 'facial' as const } }],
  ])('%s: não avisa', async (_, e) => {
    const { prisma, rt } = montar();
    await avisarReconhecido(prisma, rt, device, e, AGORA);
    expect(rt.emitirPortaria).not.toHaveBeenCalled();
  });

  it('banco fora não lança', async () => {
    const { prisma, rt } = montar();
    prisma.facial_Devices.count.mockRejectedValue(new Error('caiu'));
    await expect(avisarReconhecido(prisma, rt, device, base, AGORA)).resolves.toBeUndefined();
  });
});
