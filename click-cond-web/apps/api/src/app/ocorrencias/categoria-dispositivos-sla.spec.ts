import { OcorrenciasService } from './ocorrencias.service';

/** GET de categorias só lê: a correção de "Dispositivos" sem prazo é um UPDATE pontual no banco. */
describe('listCategorias — não escreve no GET', () => {
  it('não faz updateMany nem create quando já há categorias', async () => {
    const prisma: any = {
      ocorrencias_Categorias: {
        findMany: jest.fn(async () => [
          { id: 1, nome: 'Dispositivos', prioridade: 1, sla_horas: null },
          { id: 2, nome: 'Outros', prioridade: 4, sla_horas: null },
        ]),
        updateMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    const svc = new OcorrenciasService(prisma, {} as any, {} as any, {} as any);
    await svc.listCategorias();
    expect(prisma.ocorrencias_Categorias.updateMany).not.toHaveBeenCalled();
    expect(prisma.ocorrencias_Categorias.createMany).not.toHaveBeenCalled();
  });
});
