import { BadRequestException } from '@nestjs/common';
import { OcorrenciasController } from './ocorrencias.controller';
import { OcorrenciasService } from './ocorrencias.service';

/** POST do console exige categoria válida; o service.create (app, IA) continua aceitando tipo nulo. */
describe('Ocorrências — categoria obrigatória no POST do console', () => {
  function montar(categoriaExiste: boolean) {
    const prisma: any = {
      ocorrencias_Categorias: { findUnique: jest.fn(async () => (categoriaExiste ? { id: 2 } : null)) },
      ocorrencias: { create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })) },
    };
    const storage: any = { exigirArquivoDoRegistro: jest.fn(async () => undefined) };
    const svc = new OcorrenciasService(prisma, {} as any, {} as any, storage);
    return { ctrl: new OcorrenciasController(svc), svc, prisma };
  }
  const porteiro: any = { sub: 3, nome: 'P', id_condominio: 1, tipo_sub: 'funcionario_portaria' };

  it.each([undefined, null, 0, '', 999])('recusa tipo %p com 400', async (tipo) => {
    const { ctrl, prisma } = montar(false);
    await expect(ctrl.create(1, porteiro, { descricao: 'x', tipo } as any)).rejects.toThrow(new BadRequestException('Selecione a categoria da ocorrência.'));
    expect(prisma.ocorrencias.create).not.toHaveBeenCalled();
  });

  it('aceita categoria existente', async () => {
    const { ctrl, prisma } = montar(true);
    await ctrl.create(1, porteiro, { descricao: 'x', tipo: 2 } as any);
    expect(prisma.ocorrencias.create).toHaveBeenCalled();
  });

  it('service.create segue aceitando tipo nulo (app e IA)', async () => {
    const { svc, prisma } = montar(false);
    await svc.create({ descricao: 'x', id_condominio: 1 } as any);
    expect(prisma.ocorrencias.create).toHaveBeenCalled();
  });
});
