jest.mock('../common/storage/fotos-sem-referencia', () => ({
  ...jest.requireActual('../common/storage/fotos-sem-referencia'),
  apagarFotosSemReferencia: jest.fn(async () => ({ apagadas: 0, mantidas: 0, falhas: 0 })),
}));
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { VisitantesService } from './visitantes.service';

/**
 * C10 (12/12): o botão "Remover" da lista de pessoas apagava a Pessoa (e as visitas em cascata) e
 * deixava o rosto e o documento no bucket, sem nenhuma linha apontando para eles. Agora o arquivo sai
 * depois do commit, só quando nenhuma outra linha o referencia.
 */
describe('VisitantesService.removerPessoa — arquivos das fotos', () => {
  const OLD = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = OLD;
    (apagarFotosSemReferencia as jest.Mock).mockClear();
  });

  function build(opts: { falha?: boolean; estadoChamada?: string; alertas?: Array<{ dados: string }>; alertasFalham?: boolean } = {}) {
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findUnique: jest.fn(async () => ({
          id: 3,
          id_condominio: 1,
          nome: 'Lia',
          face_id: null,
          foto_pessoa: 'https://pub/visitantes/r.jpg',
          foto_documento: 'https://pub/visitantes/d.jpg',
        })),
        delete: jest.fn(async () => ({})),
      },
      visitas: { findMany: jest.fn(async () => [{ id: 70 }]) },
      visitantes: {
        findUnique: jest.fn(async () => ({ id: 10, id_condominio: 1, nome: 'Lia', doc_identificacao: '232.323.232-33', face_id: null })),
        findMany: jest.fn(async () => [
          { id: 10, face_id: null, id_condominio: 1, doc_identificacao: '232.323.232-33', nome: 'Lia', foto_pessoa: 'https://pub/visitantes/a.jpg', foto_documento: null },
          { id: 11, face_id: null, id_condominio: 1, doc_identificacao: '232.323.232-33', nome: 'Lia', foto_pessoa: 'https://pub/convites/b.jpg', foto_documento: null },
        ]),
        deleteMany: jest.fn(async () => ({ count: 2 })),
      },
      vagas: { updateMany: jest.fn(async () => ({ count: 0 })) },
      interfone_Pedidos: {
        findMany: jest.fn(async () => [{ id: 40, id_chamada: 500, foto: 'https://pub/interfone/rosto/p.jpg' }]),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      interfone_Chamadas: {
        findMany: jest.fn(async () => [{ id: 500, estado: opts.estadoChamada ?? 'encerrada', foto: 'https://pub/interfone/c.jpg' }]),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      guarita_Alertas: {
        findMany: jest.fn(async () => {
          if (opts.alertasFalham) throw new Error('banco fora');
          return opts.alertas ?? [];
        }),
      },
      $transaction: jest.fn(async (ops: any[]) => {
        if (opts.falha) throw new Error('FK');
        return Promise.all(ops);
      }),
    };
    const storage: any = { enabled: true };
    const facial: any = { unsyncVisitante: jest.fn(async () => undefined), unsyncPessoa: jest.fn(async () => undefined) };
    const auditoria: any = { registrar: jest.fn() };
    const noop: any = {};
    const svc = new VisitantesService(prisma, noop, storage, facial, auditoria, noop);
    return { svc, prisma, storage };
  }

  it('Pessoas/Visitas: depois do delete, apaga rosto e documento da Pessoa', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, storage } = build();
    await svc.removerPessoa(1, 3);
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
      prisma,
      storage,
      expect.arrayContaining(['https://pub/visitantes/r.jpg', 'https://pub/visitantes/d.jpg']),
      ['visitantes/', 'convites/'],
      expect.anything(),
    );
  });

  it('legado (Visitantes): apaga as fotos de todos os registros removidos', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const { svc } = build();
    await svc.removerPessoa(1, 10);
    const [, , urls] = (apagarFotosSemReferencia as jest.Mock).mock.calls[0];
    expect(urls).toEqual(expect.arrayContaining(['https://pub/visitantes/a.jpg', 'https://pub/convites/b.jpg']));
  });

  it('exclusão recusada: nenhum arquivo é apagado', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc } = build({ falha: true });
    await expect(svc.removerPessoa(1, 3)).rejects.toThrow('FK');
    expect(apagarFotosSemReferencia).not.toHaveBeenCalled();
  });

  it('editar a Pessoa trocando a foto: apaga só a foto antiga substituída', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, storage } = build();
    prisma.pessoas.update = jest.fn(async () => ({}));
    (storage as any).isDataUrl = () => false;
    (storage as any).exigirArquivoDoRegistro = jest.fn(async () => undefined);
    (svc as any).fireFacialSyncPessoa = jest.fn();
    await svc.atualizarPessoa(1, 3, { foto_pessoa: 'https://pub/visitantes/nova.jpg' });
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
      prisma,
      storage,
      ['https://pub/visitantes/r.jpg'],
      ['visitantes/', 'convites/'],
      expect.anything(),
    );
  });

  // C12 (12/12): o pedido do interfone guardava o nome, o motivo e a foto da pessoa removida (sem FK
  // para a visita, a exclusão não o alcançava) e ninguém conseguia achá-lo depois.
  it('remover a Pessoa anonimiza os pedidos do interfone das visitas dela (chamada encerrada, sem alerta)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, storage } = build();
    await svc.removerPessoa(1, 3);
    expect(prisma.interfone_Pedidos.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id_visita: { in: [70] } } }),
    );
    expect(prisma.interfone_Pedidos.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [40] } },
      data: expect.objectContaining({
        nome_falado: 'Visitante',
        nome_ouvido: null,
        motivo: null,
        mensagem: null,
        documento: null,
        empresa: null,
        foto: null,
        id_visita: null,
        anonimizado_em: expect.any(Date),
      }),
    });
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
      prisma,
      storage,
      ['https://pub/interfone/rosto/p.jpg'],
      ['interfone/'],
      expect.anything(),
    );
  });

  // 12/12 (revisão da integração): o C12 zerava a conversa, o resumo e a foto da CHAMADA na hora. A rota
  // é aberta a qualquer operador: o porteiro removia o cadastro de quem estava numa chamada suspeita e
  // apagava a evidência; a chamada em andamento perdia a foto no meio; na chamada com várias pessoas o
  // histórico das outras sumia junto. A chamada agora fica para a retenção normal (30/90 dias).
  it('a chamada nunca é tocada pela remoção da Pessoa (conversa, resumo e foto seguem a retenção normal)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();
    await svc.removerPessoa(1, 3);
    expect(prisma.interfone_Chamadas.updateMany).not.toHaveBeenCalled();
    const urls = (apagarFotosSemReferencia as jest.Mock).mock.calls.flatMap((c: any[]) => c[2]);
    expect(urls).not.toContain('https://pub/interfone/c.jpg');
  });

  it.each(['ia', 'chamando', 'atendida'])('chamada em andamento (%s): o pedido dela não é anonimizado agora', async (estado) => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build({ estadoChamada: estado });
    await svc.removerPessoa(1, 3);
    expect(prisma.interfone_Pedidos.updateMany).not.toHaveBeenCalled();
    expect(prisma.interfone_Chamadas.updateMany).not.toHaveBeenCalled();
    expect(prisma.pessoas.delete).toHaveBeenCalled();
  });

  it('chamada com alerta ia_suspeita/ia_urgente aberto ou no prazo: o pedido fica como evidência (retenção normal)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build({ alertas: [{ dados: '{"id_chamada":500,"origem":"portaria_virtual"}' }] });
    await svc.removerPessoa(1, 3);
    expect(prisma.guarita_Alertas.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tipo: { in: ['ia_suspeita', 'ia_urgente'] },
          OR: [{ dados: { startsWith: '{"id_chamada":500,' } }],
          AND: [{ OR: [{ visto_em: null }, { created_at: { gte: expect.any(Date) } }] }],
        }),
      }),
    );
    expect(prisma.interfone_Pedidos.updateMany).not.toHaveBeenCalled();
    const urls = (apagarFotosSemReferencia as jest.Mock).mock.calls.flatMap((c: any[]) => c[2]);
    expect(urls).not.toContain('https://pub/interfone/rosto/p.jpg');
  });

  it('alerta de OUTRA chamada (id que começa igual) não protege esta', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build({ alertas: [{ dados: '{"id_chamada":5000,"origem":"portaria_virtual"}' }] });
    await svc.removerPessoa(1, 3);
    expect(prisma.interfone_Pedidos.updateMany).toHaveBeenCalled();
  });

  it('falha ao conferir os alertas: na dúvida, preserva o pedido (a remoção da Pessoa segue)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build({ alertasFalham: true });
    await svc.removerPessoa(1, 3);
    expect(prisma.interfone_Pedidos.updateMany).not.toHaveBeenCalled();
    expect(prisma.pessoas.delete).toHaveBeenCalled();
  });
});
