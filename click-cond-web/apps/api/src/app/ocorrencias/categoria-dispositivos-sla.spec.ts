import * as fs from 'fs';
import * as path from 'path';
import { OcorrenciasService } from './ocorrencias.service';

/** "Dispositivos" é Crítica como "Segurança" (4 h): não pode ficar sem prazo. */
describe('Categoria Dispositivos — SLA de 4 h', () => {
  it('o monitor cria a categoria já com sla_horas 4', () => {
    const src = fs.readFileSync(path.join(__dirname, '../facial/facial.service.ts'), 'utf8');
    expect(src).toMatch(/nome: 'Dispositivos', prioridade: 1, sla_horas: 4/);
  });

  it('listCategorias corrige a categoria que já existia sem prazo', async () => {
    let cats: any[] = [
      { id: 1, nome: 'Dispositivos', prioridade: 1, sla_horas: null },
      { id: 2, nome: 'Outros', prioridade: 4, sla_horas: null },
    ];
    const prisma: any = {
      ocorrencias_Categorias: {
        findMany: jest.fn(async () => cats),
        updateMany: jest.fn(async () => {
          cats = cats.map((c) => (c.nome === 'Dispositivos' ? { ...c, sla_horas: 4 } : c));
          return { count: 1 };
        }),
      },
    };
    const svc = new OcorrenciasService(prisma, {} as any, {} as any, {} as any);
    const r = await svc.listCategorias();
    expect(prisma.ocorrencias_Categorias.updateMany).toHaveBeenCalledWith({
      where: { nome: 'Dispositivos', sla_horas: null },
      data: { sla_horas: 4 },
    });
    expect(r.find((c: any) => c.nome === 'Dispositivos')?.sla_horas).toBe(4);
  });
});
