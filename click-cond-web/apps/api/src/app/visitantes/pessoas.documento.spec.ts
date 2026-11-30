import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { VisitantesService } from './visitantes.service';
import { VisitantesController } from './visitantes.controller';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * Varredura do console 30/11: GET /condominios/:id/visitantes/pessoas devolvia
 * o documento inteiro de todo visitante e a tela só escondia com CSS. Agora a
 * lista sai mascarada e o valor cheio só vem por /pessoas/:id/documento, que
 * registra DOCUMENTO_REVELADO na auditoria.
 */
describe.each([
  ['Pessoas/Visitas', 'true'],
  ['legado (Visitantes)', 'false'],
])('Documento de visitante — %s', (_nome, flag) => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = flag;
  });
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const registro = {
    id: 20,
    id_pessoa: 20,
    id_condominio: 1,
    nome: 'Bia',
    doc_identificacao: '45346648852',
    telefone: null,
    foto_pessoa: null,
    foto_documento: null,
    face_id: null,
    face_sync_status: null,
    face_enrolled_at: null,
    tipo_pessoa: 'visitante',
    bloqueado: 0,
    is_visitante: 1,
    is_prestador: 0,
    liberado: 0,
    created_at: new Date(),
    visitas: [],
    apartamento: null,
  };

  function montar(ref: any = registro) {
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findMany: jest.fn().mockResolvedValue([registro]),
        findUnique: jest.fn().mockResolvedValue(ref),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      visitas: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      visitantes: {
        findMany: jest.fn().mockResolvedValue([registro]),
        findUnique: jest.fn().mockResolvedValue(ref),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vagas: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
    const svc = new VisitantesService(
      prisma, { emit: jest.fn() } as any, { isDataUrl: () => false } as any, {} as any, auditoria as any, {} as any,
      { emitToCondominio: jest.fn(), emit: jest.fn() } as any,
    );
    jest.spyOn(svc as any, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    jest.spyOn(svc as any, 'registrosDaPessoa').mockResolvedValue([registro]);
    return { svc, prisma, auditoria };
  }

  it('listarPessoas devolve o documento mascarado', async () => {
    const { svc } = montar();
    const [p]: any[] = await svc.listarPessoas(1);
    expect(p.doc_identificacao).toBe('***.***.*88-52');
  });

  it('revelarDocumentoPessoa devolve o valor cheio e audita uma vez', async () => {
    const { svc, auditoria } = montar();
    const r = await svc.revelarDocumentoPessoa(1, 20, undefined);
    expect(r).toEqual({ documento: '45346648852' });
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar.mock.calls[0][0]).toEqual(
      expect.objectContaining({ acao: 'DOCUMENTO_REVELADO', modulo: 'visitantes', entidade_id: 20, id_condominio: 1 }),
    );
    expect(JSON.stringify(auditoria.registrar.mock.calls[0][0])).not.toContain('45346648852');
  });

  it('pessoa de outro condomínio → 404 sem auditoria', async () => {
    const { svc, auditoria } = montar({ ...registro, id_condominio: 2 });
    await expect(svc.revelarDocumentoPessoa(1, 20, undefined)).rejects.toBeInstanceOf(NotFoundException);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('atualizarPessoa com documento mascarado não grava o documento', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { nome: 'Bia Nova', doc_identificacao: '***.***.*88-52' } as any);
    const gravacoes = [
      ...prisma.pessoas.update.mock.calls,
      ...prisma.visitas.updateMany.mock.calls,
      ...prisma.visitantes.updateMany.mock.calls,
    ];
    expect(gravacoes.length).toBeGreaterThan(0);
    for (const c of gravacoes) {
      expect(c[0].data).not.toHaveProperty('doc_identificacao');
      expect(JSON.stringify(c[0])).not.toContain('*');
    }
  });
});

describe('Controller — /pessoas/:idPessoa/documento', () => {
  it('exige operador e repassa condomínio, pessoa e token', async () => {
    const service: any = { revelarDocumentoPessoa: jest.fn(async () => ({ documento: 'x' })) };
    const ctrl = new VisitantesController(service);
    const morador: JwtPayload = { sub: 10, nome: 'Morador', typeAccess: 'Morador' };
    expect(() => ctrl.revelarDocumentoPessoa(1, 20, morador)).toThrow(ForbiddenException);
    expect(service.revelarDocumentoPessoa).not.toHaveBeenCalled();
    const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };
    await expect(ctrl.revelarDocumentoPessoa(1, 20, porteiro)).resolves.toEqual({ documento: 'x' });
    expect(service.revelarDocumentoPessoa).toHaveBeenCalledWith(1, 20, porteiro);
  });
});

describe('Controller — lista de visitas e detalhes com documento mascarado', () => {
  const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };

  it('GET /visitantes devolve doc_identificacao mascarado', async () => {
    const service: any = {
      findAll: jest.fn(async () => [{ id: 1, nome: 'Bia', doc_identificacao: '45346648852', apartamento: null }]),
    };
    const ctrl = new VisitantesController(service);
    const [v]: any[] = await ctrl.list(1, porteiro);
    expect(v.doc_identificacao).toBe('***.***.*88-52');
  });

  it('GET /visitantes/:id/detalhes devolve doc_identificacao mascarado', async () => {
    const service: any = {
      detalhes: jest.fn(async () => ({ visitante: { id: 9, id_pessoa: 20, doc_identificacao: '45346648852' }, stats: {}, timeline: [] })),
    };
    const ctrl = new VisitantesController(service);
    const r: any = await ctrl.detalhes(9, porteiro);
    expect(r.visitante.doc_identificacao).toBe('***.***.*88-52');
    expect(r.visitante.id_pessoa).toBe(20);
    expect(JSON.stringify(r)).not.toContain('45346648852');
  });
});

// Revisão final A4: o PUT já ignorava o documento mascarado; o POST (nova visita com a ficha vinda da lista,
// que traz `***.***.*88-52`) gravava a máscara como documento.
describe('Controller — POST de visita com documento mascarado', () => {
  const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };

  it('documento com * não vai para o create', async () => {
    const service: any = { create: jest.fn(async (dto: any) => ({ id: 1, ...dto })) };
    const ctrl = new VisitantesController(service);
    await ctrl.create(1, { nome: 'Bia', doc_identificacao: '***.***.*88-52', id_apartamento: 3 } as any, porteiro);
    const [dto] = service.create.mock.calls[0];
    expect(dto).not.toHaveProperty('doc_identificacao');
    expect(dto).toMatchObject({ nome: 'Bia', id_apartamento: 3, id_condominio: 1 });
  });

  it('documento digitado vai', async () => {
    const service: any = { create: jest.fn(async (dto: any) => ({ id: 1, ...dto })) };
    const ctrl = new VisitantesController(service);
    await ctrl.create(1, { nome: 'Bia', doc_identificacao: '453.466.488-52', id_apartamento: 3 } as any, porteiro);
    expect(service.create.mock.calls[0][0].doc_identificacao).toBe('453.466.488-52');
  });
});
