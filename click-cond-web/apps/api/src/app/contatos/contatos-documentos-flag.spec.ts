import { ForbiddenException } from '@nestjs/common';
import { ContatosService } from './contatos.service';
import { DocumentosService } from '../documentos/documentos.service';
import { TenantAccessService } from '../auth/tenant-access.service';

/** M3 (11/12): funcionário do app sem a flag `comunicados` não publica/apaga documento nem mexe em contato útil. */
describe('M3 — documentos e contatos exigem a flag comunicados do funcionário do app', () => {
  const funcApp: any = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' };
  function prisma(flag: number) {
    return {
      isConnected: true,
      funcionarios: { findFirst: jest.fn(async () => ({ id: 1, comunicados: flag })) },
      users: { findUnique: jest.fn(async () => null) },
      funcionarios_Portaria: { findMany: jest.fn(async () => []) },
      contatos_Uteis: {
        create: jest.fn(async () => ({})),
        findUnique: jest.fn(async () => ({ id_condominio: 2 })),
        delete: jest.fn(async () => ({})),
      },
      documentos: {
        create: jest.fn(async () => ({ id: 1 })),
        findUnique: jest.fn(async () => ({ id_condominio: 2, is_ata: 0, nome: 'Doc' })),
        delete: jest.fn(async () => ({})),
      },
    } as any;
  }
  const contato = { nome: 'Encanador', categoria: 'Serviços', telefone: '17999990000' } as any;

  it('SEM a flag: 403 em cadastrar/remover contato e publicar/remover documento', async () => {
    const db = prisma(0);
    const tenant = new TenantAccessService(db);
    const contatos = new ContatosService(db, tenant);
    const docs = new DocumentosService(db, {} as any, tenant, {} as any);
    await expect(contatos.insert(2, contato, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(contatos.remove(500, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(docs.insert(2, { nome: 'Regimento', link_doc: '' }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(docs.remove(9, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.contatos_Uteis.create).not.toHaveBeenCalled();
    expect(db.contatos_Uteis.delete).not.toHaveBeenCalled();
    expect(db.documentos.delete).not.toHaveBeenCalled();
  });

  it('COM a flag: cadastra contato', async () => {
    const db = prisma(1);
    const contatos = new ContatosService(db, new TenantAccessService(db));
    await contatos.insert(2, contato, funcApp);
    expect(db.contatos_Uteis.create).toHaveBeenCalled();
  });
});
