import { VisitantesService } from './visitantes.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';

/**
 * Consentimento biométrico declarado no console (visitante/prestador sem conta).
 *
 * Antes: a tela criava a visita e, DEPOIS, mandava a declaração num POST à
 * parte com `created.id` — o id da VISITA, não o da Pessoa — e o sync facial
 * já tinha disparado sem a declaração. Sem documento, o registro nunca casava
 * com a Pessoa e o rosto não ia para o terminal.
 *
 * Agora: a declaração vem no próprio corpo do cadastro/edição e é gravada com
 * o id da PESSOA antes do sync; a resposta devolve `id_pessoa`.
 */
describe('Consentimento declarado no próprio cadastro (Pessoas/Visitas)', () => {
  const operador: any = { id_condominio: 1, typeAccess: 'portaria', nome: 'Porteiro Zé', user: { id: 7, name: 'Porteiro Zé' } };

  function build() {
    let pessoasSeq = 50;
    let visitasSeq = 900;
    const pessoas: any[] = [];
    const visitas: any[] = [];
    const ordem: string[] = [];

    const prisma: any = {
      isConnected: true,
      visitantes: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      pessoas: {
        // Bloqueio tolerante (onda DADOS item 9): lista de bloqueados.
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.bloqueado === 1) return null;
          return (
            pessoas.find(
              (p) =>
                p.id_condominio === where.id_condominio &&
                where.doc_identificacao &&
                p.doc_identificacao === where.doc_identificacao &&
                (where.id?.not === undefined || p.id !== where.id.not),
            ) ?? null
          );
        }),
        // Cópia, como o Prisma: o update não pode reescrever a linha já lida.
        findUnique: jest.fn(async ({ where }: any) => {
          const p = pessoas.find((x) => x.id === where.id);
          return p ? { ...p } : null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const novo = { id: pessoasSeq++, bloqueado: 0, ...data };
          pessoas.push(novo);
          return novo;
        }),
        update: jest.fn(async ({ where, data }: any) => Object.assign(pessoas.find((x) => x.id === where.id), data)),
      },
      visitas: {
        create: jest.fn(async ({ data }: any) => {
          const nova = { id: visitasSeq++, bloqueado: 0, ...data, created_at: new Date(), updated_at: new Date() };
          visitas.push(nova);
          return { ...nova, pessoa: pessoas.find((p) => p.id === nova.id_pessoa), apartamento: { id: nova.id_apartamento, bloco: 'A', apto: '101' } };
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }) },
      users: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    };

    const pessoasService = new PessoasService(prisma);
    const visitasService = new VisitasService(prisma, pessoasService);
    const facial: any = {
      syncVisitante: jest.fn().mockResolvedValue({}),
      // Entrega A: foto nova vai pela avaliação antes do sync — a declaração tem de estar gravada antes dela.
      syncDepoisDeFotoNova: jest.fn(async () => {
        ordem.push('sync');
        return {};
      }),
      avaliarFotoAoSalvar: jest.fn(),
      syncPessoa: jest.fn(async () => {
        ordem.push('sync');
        return {};
      }),
    };
    const consentimentos: any = {
      registrar: jest.fn(async () => {
        ordem.push('consentimento');
        return { ok: true };
      }),
    };
    const service = new VisitantesService(
      prisma,
      { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() } as any,
      { isDataUrl: () => false, uploadDataUrl: jest.fn(), exigirArquivoDoRegistro: jest.fn(async () => undefined) } as any,
      facial,
      { registrar: jest.fn() } as any,
      { assertCondominio: jest.fn().mockResolvedValue(true), assertPermissaoFuncionario: jest.fn().mockResolvedValue(true) } as any,
      {} as any,
      visitasService,
      undefined,
      consentimentos,
    );
    return { service, pessoas, visitas, facial, consentimentos, ordem };
  }

  const flag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });
  afterAll(() => {
    if (flag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = flag;
  });

  it('create devolve id_pessoa e grava a declaração com o id da Pessoa ANTES do sync', async () => {
    const { service, pessoas, consentimentos, ordem } = build();

    const res: any = await service.create(
      { nome: 'Ana Souza', id_apartamento: 101, id_condominio: 1, foto_pessoa: 'http://f.jpg', consentimento_biometria: true } as any,
      operador,
    );
    await new Promise((r) => setImmediate(r));

    expect(res.id_pessoa).toBe(pessoas[0].id);
    expect(res.id).not.toBe(pessoas[0].id);
    expect(consentimentos.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        idCondominio: 1,
        tipoPessoa: 'visitante',
        idPessoa: pessoas[0].id,
        biometria: true,
        maiorIdade: true,
        declaradoPorNome: 'Porteiro Zé',
      }),
    );
    expect(ordem).toEqual(['consentimento', 'sync']);
  });

  it('sem o campo de consentimento no corpo, nada é gravado (a declaração anterior segue valendo)', async () => {
    const { service, consentimentos } = build();
    await service.create({ nome: 'Ana Souza', id_apartamento: 101, id_condominio: 1, foto_pessoa: 'http://f.jpg' } as any, operador);
    expect(consentimentos.registrar).not.toHaveBeenCalled();
  });

  it('morador do app não declara consentimento de terceiro pelo cadastro', async () => {
    const { service, consentimentos } = build();
    const morador: any = { typeAccess: 'morador', user: { id: 3 } };
    await service
      .create({ nome: 'Ana Souza', id_apartamento: 101, id_condominio: 1, consentimento_biometria: true } as any, morador)
      .catch(() => undefined);
    expect(consentimentos.registrar).not.toHaveBeenCalled();
  });

  it('atualizarPessoa grava a declaração (com o documento) antes do re-sync, mesmo sem outra mudança', async () => {
    const { service, pessoas, consentimentos, facial, ordem } = build();
    pessoas.push({ id: 77, id_condominio: 1, nome: 'Bruno', doc_identificacao: '52998224725', tipo_pessoa: 'prestador', foto_pessoa: 'http://b.jpg', bloqueado: 0 });

    await service.atualizarPessoa(1, 77, { nome: 'Bruno', consentimento_biometria: false } as any, operador);
    await new Promise((r) => setImmediate(r));

    expect(consentimentos.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ idPessoa: 77, tipoPessoa: 'prestador', doc: '52998224725', biometria: false, maiorIdade: false }),
    );
    expect(facial.syncPessoa).toHaveBeenCalledWith(77);
    expect(ordem).toEqual(['consentimento', 'sync']);
  });

  // Onda DADOS item 6: a declaração é procurada pelo documento — trocar o documento reavalia o terminal.
  it('trocar o documento dispara o re-sync; reenviar o mesmo não', async () => {
    const { service, pessoas, facial } = build();
    pessoas.push({ id: 78, id_condominio: 1, nome: 'Caio', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: 'http://c.jpg', bloqueado: 0 });
    pessoas.push({ id: 79, id_condominio: 1, nome: 'Duda', doc_identificacao: '11144477735', tipo_pessoa: 'visitante', foto_pessoa: 'http://d.jpg', bloqueado: 0 });

    await service.atualizarPessoa(1, 78, { nome: 'Caio', doc_identificacao: '529.982.247-25' } as any, operador);
    expect(facial.syncPessoa).not.toHaveBeenCalled();

    await service.atualizarPessoa(1, 79, { doc_identificacao: '390.533.447-05' } as any, operador);
    expect(facial.syncPessoa).toHaveBeenCalledWith(79);
  });
});
