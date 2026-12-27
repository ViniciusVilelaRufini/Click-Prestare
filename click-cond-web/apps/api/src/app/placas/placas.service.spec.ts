import { PlacasService } from './placas.service';

const AGORA = new Date('2026-12-27T15:00:00Z');
const PORTEIRO: any = { nome: 'João' };
const DEVICE = { id: 7, id_condominio: 1, nome: 'Portão' };

function montar(o: { veiculos?: any[]; vaga?: any; ligada?: any; anterior?: any; pessoa?: any } = {}) {
  const prisma: any = {
    veiculos: { findMany: jest.fn(async () => o.veiculos ?? []) },
    vagas: { findFirst: jest.fn(async () => o.vaga ?? null) },
    pessoas: { findFirst: jest.fn(async () => o.pessoa ?? null) },
    facial_Devices: { count: jest.fn(async () => 1) },
    placas_Visitantes: { findFirst: jest.fn(async () => o.ligada ?? null), updateMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn(async () => ({ count: 1 })) },
    placas_Leituras: {
      findFirst: jest.fn(async () => o.anterior ?? null), updateMany: jest.fn(), count: jest.fn(async () => 2), deleteMany: jest.fn(),
      create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })), findMany: jest.fn(async () => []),
    },
  };
  const realtime: any = { emitirPortaria: jest.fn() };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { prisma, realtime, auditoria, svc: new PlacasService(prisma, realtime, auditoria) };
}
const ana = { id: 1, nome: 'Ana', bloco: 'A', apartamento: '302' };

describe('PlacasService', () => {
  it('placa de morador vai ao painel com nome, unidade e aviso de cor diferente', async () => {
    const { svc, realtime } = montar({ veiculos: [{ cor: 'branco', marca_modelo: 'Gol', morador: ana }] });
    await svc.aoLer(DEVICE, { placa: 'ABC1D23', lida: 'ABC1DZ3', cor: 'Black', tipo: 'Car' }, AGORA);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'placa:lida', expect.objectContaining({
      situacao: 'morador', nome: 'Ana', apto: '302', cor: 'preto', tipo: 'carro', parecida: true, cor_diverge: true,
    }));
  });

  it('a mesma placa em dois moradores não escolhe um nome', async () => {
    const { svc } = montar({ veiculos: [{ morador: ana }, { morador: { ...ana, id: 2, nome: 'Bia' } }] });
    expect(await svc.quem(1, 'ABC1D23', AGORA)).toMatchObject({ situacao: 'morador', nome: null, apto: null });
  });

  it('vaga liberada mostra o visitante; placa vinculada mostra o conhecido; sem nada, desconhecido', async () => {
    const vaga = { visita: { pessoa: { id: 9, nome: 'Paula' }, apartamento: { bloco: null, apto: '302' } } };
    expect(await montar({ vaga }).svc.quem(1, 'ABC1D23', AGORA)).toMatchObject({ situacao: 'visitante', nome: 'Paula', apto: '302', id_pessoa: 9 });
    const ligada = { pessoa: { id: 9, nome: 'Paula', visitas: [] } };
    expect(await montar({ ligada }).svc.quem(1, 'ABC1D23', AGORA)).toMatchObject({ situacao: 'conhecido', nome: 'Paula', apto: null });
    expect(await montar().svc.quem(1, 'ABC1D23', AGORA)).toMatchObject({ situacao: 'desconhecido', nome: null });
  });

  it('carro parado no portão: a releitura só atualiza a hora, sem linha nem aviso novos', async () => {
    const { svc, prisma, realtime } = montar({ anterior: { id: 5 } });
    await svc.aoLer(DEVICE, { placa: 'ABC1D23', lida: 'ABC1D23' }, AGORA);
    expect(prisma.placas_Leituras.create).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('tabela ausente não lança: o acesso não depende do painel', async () => {
    const { svc, prisma } = montar();
    prisma.placas_Leituras.findFirst.mockRejectedValue({ code: 'P2021' });
    await expect(svc.aoLer(DEVICE, { placa: 'ABC1D23', lida: 'ABC1D23' }, AGORA)).resolves.toBeUndefined();
  });

  it('vincular: só pessoa do condomínio e nunca placa de morador', async () => {
    await expect(montar().svc.ligar(1, { placa: 'ABC1D23', id_pessoa: 9 }, PORTEIRO, AGORA)).rejects.toThrow('Pessoa não encontrada');
    const m = montar({ pessoa: { id: 9, nome: 'Paula' }, veiculos: [{ morador: ana }] });
    await expect(m.svc.ligar(1, { placa: 'ABC1D23', id_pessoa: 9 }, PORTEIRO, AGORA)).rejects.toThrow('já é de um morador');
    expect(m.prisma.placas_Visitantes.upsert).not.toHaveBeenCalled();
    const ok = montar({ pessoa: { id: 9, nome: 'Paula' } });
    await ok.svc.ligar(1, { placa: 'abc-1d23', id_pessoa: 9 }, PORTEIRO, AGORA);
    expect(ok.prisma.pessoas.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 9, id_condominio: 1 } }));
    expect(ok.prisma.placas_Visitantes.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { un_placavis_cond_placa: { id_condominio: 1, placa: 'ABC1D23' } } }));
    expect(ok.auditoria.registrar).toHaveBeenCalled();
  });

  it('expurgo de 90 dias', async () => {
    const { svc, prisma } = montar();
    await svc.expurgar(AGORA);
    const limite = new Date('2026-09-28T15:00:00Z');
    expect(prisma.placas_Leituras.deleteMany).toHaveBeenCalledWith({ where: { criado_em: { lt: limite } } });
    expect(prisma.placas_Visitantes.deleteMany).toHaveBeenCalledWith({ where: { visto_em: { lt: limite } } });
  });
});
