import { OcorrenciasService } from './ocorrencias.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * A resposta pública da ocorrência não guarda quem escreveu (sem coluna, sem
 * migração). O último autor vem da auditoria: updateResposta grava uma linha
 * RESPOSTA e a listagem devolve o nome do mais recente.
 */
describe('Ocorrências — autor da resposta pela auditoria', () => {
  const porteiro: JwtPayload = { sub: 3, nome: 'João Junior', id_condominio: 1, turno: 'Diurno', tipo_sub: 'funcionario_portaria' };

  function montar(logs: any[] = []) {
    const oc: any = { id: 5, id_condominio: 1, user: 100, status: 'Pendente', tipo: 1, publica: false, resposta: 'ok', resposta_at: new Date() };
    const prisma: any = {
      isConnected: true,
      funcionarios: { findFirst: jest.fn(async () => ({ ocorrencias: 1 })) },
      ocorrencias: {
        findUnique: jest.fn(async () => ({ ...oc })),
        findMany: jest.fn(async () => [{ ...oc, categoria: null, criadoPor: null, funcionarioPortaria: null }]),
        update: jest.fn(async ({ data }: any) => ({ ...oc, ...data, categoria: null })),
      },
      auditLog: { findMany: jest.fn(async () => logs) },
      users: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
    };
    const tenant: any = {
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(),
    };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const notifications: any = { sendPushNotification: jest.fn(async () => undefined) };
    const svc = new OcorrenciasService(prisma, notifications, tenant, {} as any, auditoria);
    return { svc, prisma, auditoria };
  }

  it('updateResposta grava a auditoria RESPOSTA da ocorrência', async () => {
    const { svc, auditoria } = montar();
    await svc.updateResposta(5, 'Encanador chamado', porteiro);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ id_condominio: 1, acao: 'RESPOSTA', modulo: 'ocorrencias', entidade_id: 5 }),
    );
  });

  it('a auditoria guarda o texto da resposta e o e-mail de quem respondeu', async () => {
    const { svc, auditoria } = montar();
    await svc.updateResposta(5, 'Encanador chamado', { ...porteiro, email: 'joao@x.com' } as any);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ usuario_email: 'joao@x.com', detalhes: { resposta: 'Encanador chamado' } }),
    );
  });

  it('a listagem devolve o autor da resposta mais recente', async () => {
    const { svc } = montar([
      { entidade_id: 5, usuario_nome: 'João Junior', autor_tipo: 'funcionario_portaria' },
      { entidade_id: 5, usuario_nome: 'Outro', autor_tipo: 'user' },
    ]);
    const [o]: any[] = await svc.findAll(1, undefined, porteiro);
    expect(o.resposta_autor_nome).toBe('João Junior');
    expect(o.resposta_autor_papel).toBe('porteiro');
  });

  it('sem registro de auditoria (resposta antiga): autor nulo', async () => {
    const { svc } = montar([]);
    const [o]: any[] = await svc.findAll(1, undefined, porteiro);
    expect(o.resposta_autor_nome).toBeNull();
  });
});
