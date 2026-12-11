import { AssembleiasService } from './assembleias.service';
import { DocumentosService } from '../documentos/documentos.service';

/**
 * Rodada 4 — push aos moradores com o mesmo envio do "Novo comunicado"
 * (preferência `notif_comunicados`):
 *  - ao CONVOCAR assembleia (criação);
 *  - ao ABRIR enquete (criação; pauta de assembleia não, a convocação já avisa);
 *  - ao PUBLICAR ATA, que só nasce ao finalizar assembleia (Documentos recusa ATA avulsa).
 * Edição não avisa. Falha de push nunca desfaz a gravação.
 */
const sindico: any = { sub: 7, typeAccess: 'Sindico', user: { id: 7 } };
const esvaziar = () => new Promise((r) => setImmediate(r));

const FILTRO_MORADORES = {
  where: {
    notif_comunicados: 1,
    fcm_token: { not: null },
    apartamentosUsers: { some: { apartamento: { id_condominio: 1 } } },
    // Quem convocou/publicou (síndico Users.id 7) não é avisado do que fez.
    id: { not: 7 },
  },
  select: { fcm_token: true },
};

function notificacoes(falha = false) {
  return {
    sendPushNotification: jest.fn(async () => {
      if (falha) throw new Error('FCM fora do ar');
      return 'ok';
    }),
  } as any;
}

function prismaBase(extra: Record<string, any> = {}) {
  const prisma: any = {
    isConnected: true,
    users: {
      findUnique: jest.fn(async () => ({ id: 7 })),
      findMany: jest.fn(async () => [{ fcm_token: 'tok-a' }, { fcm_token: 'tok-b' }]),
    },
    assembleias: {
      create: jest.fn(async ({ data }: any) => ({ id: 40, ...data })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findFirst: jest.fn(async () => ({ id: 5, anexos: '' })),
      findUnique: jest.fn(async () => ({ id_condominio: 1, titulo: 'AGO 2026', data: new Date('2026-11-20T00:00:00Z') })),
      delete: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    votacoes: {
      create: jest.fn(async () => ({ id: 9 })),
      findMany: jest.fn(async () => []),
    },
    votacoes_Opcoes: { createMany: jest.fn(async () => ({ count: 2 })) },
    apartamentos_Users: { findMany: jest.fn(async () => []) },
    documentos: { create: jest.fn(async ({ data }: any) => ({ id: 62, ...data })) },
    ...extra,
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  // Travas (SELECT ... FOR UPDATE / FOR SHARE): assembleia não finalizada; a
  // votação vem do findUnique do próprio fake.
  prisma.$queryRaw = jest.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
    const sql = strings.join('?');
    if (/FROM Assembleias/.test(sql)) return [{ id: vals[0], id_condominio: 1, finalizada_em: null }];
    if (/FROM Votacoes WHERE id =/.test(sql)) {
      const v = await prisma.votacoes?.findUnique?.({ where: { id: vals[0] } });
      return v ? [{ id: vals[0], id_assembleia: null, encerrada_em: null, data_inicio: null, data_termino: null, ...v }] : [];
    }
    return [];
  });
  return prisma;
}

const storage: any = {
  isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:') && v.includes('base64,'),
  uploadDataUrl: jest.fn(async () => 'https://bucket.s3.amazonaws.com/atas/1-ata.pdf'),
  exigirArquivoDoRegistro: jest.fn(async () => undefined),
  deleteUrl: jest.fn(async () => true),
  chaveDoArquivo: jest.fn(() => null),
};
const tenant: any = {
  assertCondominio: jest.fn(async () => undefined),
  assertEntidade: jest.fn(async () => undefined),
  assertPermissaoFuncionario: jest.fn(async () => undefined),
};

function assembleias(opts: { falha?: boolean; prisma?: any; chatIa?: any } = {}) {
  const prisma = opts.prisma ?? prismaBase();
  const push = notificacoes(opts.falha);
  const svc = new AssembleiasService(prisma, storage, tenant, push, opts.chatIa);
  return { svc, prisma, push };
}

describe('push ao convocar assembleia', () => {
  // Payload do app (new_assembleia.dart): data no toString() do DateTime do Dart.
  const doApp = { titulo: 'AGO 2026', data: '2026-11-20 00:00:00.000', hora: '19:30', local: 'Salão', descricao: '' };

  it('criação avisa os moradores com a preferência de avisos ligada', async () => {
    const { svc, prisma, push } = assembleias();
    await expect(svc.insert(1, { ...doApp }, 7, sindico)).resolves.toEqual({ success: true });
    await esvaziar();
    expect(prisma.users.findMany).toHaveBeenCalledWith(FILTRO_MORADORES);
    expect(push.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(push.sendPushNotification).toHaveBeenCalledWith(
      'tok-a', 'Assembleia convocada', 'AGO 2026 — 20/11/2026 às 19:30', { type: 'assembleia', id: '40', id_condominio: '1' },
    );
  });

  it('sem data e hora: só o título', async () => {
    const { svc, push } = assembleias();
    await svc.insert(1, { titulo: 'AGE' }, 7, sindico);
    await esvaziar();
    expect(push.sendPushNotification).toHaveBeenCalledWith('tok-a', 'Assembleia convocada', 'AGE', expect.any(Object));
  });

  it('edição não avisa', async () => {
    const { svc, push } = assembleias();
    await svc.update(1, { id: 5, ...doApp }, 7, sindico);
    await esvaziar();
    expect(push.sendPushNotification).not.toHaveBeenCalled();
  });

  it('falha no push não desfaz a convocação', async () => {
    const { svc, prisma } = assembleias({ falha: true });
    await expect(svc.insert(1, { ...doApp }, 7, sindico)).resolves.toEqual({ success: true });
    await esvaziar();
    expect(prisma.assembleias.create).toHaveBeenCalledTimes(1);
  });

  it('falha na consulta dos moradores também não', async () => {
    const prisma = prismaBase();
    prisma.users.findMany = jest.fn(async () => { throw new Error('banco'); });
    const { svc } = assembleias({ prisma });
    await expect(svc.insert(1, { ...doApp }, 7, sindico)).resolves.toEqual({ success: true });
    await esvaziar();
  });
});

describe('push ao abrir enquete', () => {
  // Payload do app (new_votacao.dart): datas no toString() do DateTime do Dart.
  const enquete = {
    titulo: 'Pintura da fachada', is_enquete: true, opcoes: ['Sim', 'Não'],
    data_inicio: '2026-11-14 00:00:00.000', data_termino: '2026-11-30 00:00:00.000',
  };

  it('enquete nova avisa os moradores (menos quem publicou)', async () => {
    const { svc, push, prisma } = assembleias();
    await expect(svc.insertVotacao({ ...enquete }, 1, sindico)).resolves.toEqual({ success: true });
    await esvaziar();
    expect(prisma.users.findMany).toHaveBeenCalledWith(FILTRO_MORADORES);
    expect(push.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(push.sendPushNotification).toHaveBeenCalledWith(
      'tok-a', 'Nova enquete', 'Pintura da fachada — vote até 30/11/2026', { type: 'enquete', id: '9', id_condominio: '1' },
    );
  });

  it('início futuro: texto neutro, sem "vote até"', async () => {
    const { svc, push } = assembleias();
    await svc.insertVotacao({ ...enquete, data_inicio: '10/01/2099', data_termino: '20/01/2099' }, 1, sindico);
    await esvaziar();
    expect(push.sendPushNotification).toHaveBeenCalledWith(
      'tok-a', 'Nova enquete', 'Nova enquete publicada: Pintura da fachada. Abre em 10/01.', { type: 'enquete', id: '9', id_condominio: '1' },
    );
  });

  it('começa hoje: já pode votar', async () => {
    const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });
    const { svc, push } = assembleias();
    await svc.insertVotacao({ ...enquete, data_inicio: hoje, data_termino: '31/12/2099' }, 1, sindico);
    await esvaziar();
    expect(push.sendPushNotification).toHaveBeenCalledWith(
      'tok-a', 'Nova enquete', 'Pintura da fachada — vote até 31/12/2099', expect.any(Object),
    );
  });

  it('pauta de assembleia não avisa (a convocação já avisou)', async () => {
    const { svc, push } = assembleias();
    await svc.insertVotacao({ ...enquete, is_enquete: false, id_assembleia: 5 }, 1, sindico);
    await esvaziar();
    expect(push.sendPushNotification).not.toHaveBeenCalled();
  });

  it('falha no push não desfaz a enquete', async () => {
    const { svc, prisma } = assembleias({ falha: true });
    await expect(svc.insertVotacao({ ...enquete }, 1, sindico)).resolves.toEqual({ success: true });
    await esvaziar();
    expect(prisma.votacoes_Opcoes.createMany).toHaveBeenCalledTimes(1);
  });
});

describe('push ao publicar ATA', () => {
  it('finalizar assembleia publica a ATA e avisa uma vez (a apuração não gera outro push)', async () => {
    // ATA e apuração com ids diferentes: o push leva o da ATA.
    let proximoId = 62;
    const prisma = prismaBase({
      documentos: { create: jest.fn(async ({ data }: any) => ({ id: proximoId++, ...data })) },
      votacoes: {
        findMany: jest.fn(async () => [{
          id: 10, id_condominio: 1, titulo: 'Contas', descricao: '',
          data_inicio: new Date('2026-11-01T00:00:00Z'), data_termino: new Date('2026-11-05T00:00:00Z'),
          opcoes: [{ id: 1, nome: 'Aprovar', votos: [] }, { id: 2, nome: 'Rejeitar', votos: [] }],
        }]),
      },
    });
    storage.uploadDataUrl
      .mockResolvedValueOnce('https://bucket.s3.amazonaws.com/atas/1-ata.pdf')
      .mockResolvedValueOnce('https://bucket.s3.amazonaws.com/atas/2-apuracao.txt');
    const { svc, push } = assembleias({ prisma });
    await svc.finish(1, { id: 2, doc: 'data:application/pdf;base64,JVBERi0xLjQK' }, sindico);
    await esvaziar();
    expect(prisma.documentos.create).toHaveBeenCalledTimes(2);
    expect(prisma.users.findMany).toHaveBeenCalledWith(FILTRO_MORADORES);
    expect(push.sendPushNotification).toHaveBeenCalledTimes(2); // dois moradores, um aviso cada
    expect(push.sendPushNotification).toHaveBeenCalledWith(
      'tok-a', 'ATA publicada', 'ATA AGO 2026 - 20/11/2026', { type: 'ata', id: '62', id_condominio: '1' },
    );
    const criados = await Promise.all(prisma.documentos.create.mock.results.map((r: any) => r.value));
    expect(criados.map((d: any) => [d.id, d.nome])).toEqual([
      [62, 'ATA AGO 2026 - 20/11/2026'],
      [63, 'Apuração das pautas - ATA AGO 2026 - 20/11/2026'],
    ]);
    expect(push.sendPushNotification.mock.calls.every((c: any[]) => c[3].id === '62')).toBe(true);
  });

  it('finalização que falha não avisa', async () => {
    const prisma = prismaBase();
    prisma.$transaction = jest.fn(async () => { throw new Error('banco'); });
    const { svc, push } = assembleias({ prisma });
    await expect(svc.finish(1, { id: 2, doc: 'data:application/pdf;base64,JVBERi0xLjQK' }, sindico)).rejects.toThrow();
    await esvaziar();
    expect(push.sendPushNotification).not.toHaveBeenCalled();
  });

  it('falha no push não desfaz a finalização', async () => {
    const { svc, prisma } = assembleias({ falha: true });
    await expect(
      svc.finish(1, { id: 2, doc: 'data:application/pdf;base64,JVBERi0xLjQK' }, sindico),
    ).resolves.toEqual(expect.objectContaining({ message: expect.any(String) }));
    await esvaziar();
    // Rodada 5: finalizar marca a assembleia (não apaga).
    expect(prisma.assembleias.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.assembleias.delete).not.toHaveBeenCalled();
  });

  // I3: a ATA nunca entrava no índice do assistente (só o upload de Documentos indexava).
  describe('indexação da ATA para o assistente', () => {
    const PDF = 'data:application/pdf;base64,JVBERi0xLjQK';

    it('finalizar indexa a ATA (não a apuração) no condomínio da assembleia', async () => {
      let proximoId = 62;
      const prisma = prismaBase({
        documentos: { create: jest.fn(async ({ data }: any) => ({ id: proximoId++, ...data })) },
        votacoes: {
          findMany: jest.fn(async () => [{
            id: 10, id_condominio: 1, titulo: 'Contas', descricao: '',
            data_inicio: new Date('2026-11-01T00:00:00Z'), data_termino: new Date('2026-11-05T00:00:00Z'),
            opcoes: [{ id: 1, nome: 'Aprovar', votos: [] }, { id: 2, nome: 'Rejeitar', votos: [] }],
          }]),
        },
      });
      storage.uploadDataUrl
        .mockResolvedValueOnce('https://bucket.s3.amazonaws.com/atas/1-ata.pdf')
        .mockResolvedValueOnce('https://bucket.s3.amazonaws.com/atas/2-apuracao.txt');
      const chatIa = { indexarDocumentoPorId: jest.fn(async () => ({ indexed: 3 })) };
      const { svc } = assembleias({ prisma, chatIa });
      await svc.finish(1, { id: 2, doc: PDF }, sindico);
      await esvaziar();
      expect(prisma.documentos.create).toHaveBeenCalledTimes(2);
      expect(chatIa.indexarDocumentoPorId).toHaveBeenCalledTimes(1);
      expect(chatIa.indexarDocumentoPorId).toHaveBeenCalledWith(1, 62);
    });

    it('falha na indexação não desfaz a finalização (best-effort)', async () => {
      const chatIa = { indexarDocumentoPorId: jest.fn(async () => { throw new Error('Bedrock fora do ar'); }) };
      const { svc, prisma } = assembleias({ chatIa });
      await expect(svc.finish(1, { id: 2, doc: PDF }, sindico)).resolves.toEqual(
        expect.objectContaining({ message: expect.any(String) }),
      );
      await esvaziar();
      expect(chatIa.indexarDocumentoPorId).toHaveBeenCalledTimes(1);
      expect(prisma.assembleias.updateMany).toHaveBeenCalledTimes(1);
    });

    it('indexação que lança na hora (síncrono) também não derruba', async () => {
      const chatIa = { indexarDocumentoPorId: jest.fn(() => { throw new Error('quebrou'); }) };
      const { svc } = assembleias({ chatIa });
      await expect(svc.finish(1, { id: 2, doc: PDF }, sindico)).resolves.toBeDefined();
      await esvaziar();
    });

    it('finalização que falha não indexa', async () => {
      const prisma = prismaBase();
      prisma.$transaction = jest.fn(async () => { throw new Error('banco'); });
      const chatIa = { indexarDocumentoPorId: jest.fn(async () => ({ indexed: 1 })) };
      const { svc } = assembleias({ prisma, chatIa });
      await expect(svc.finish(1, { id: 2, doc: PDF }, sindico)).rejects.toThrow();
      await esvaziar();
      expect(chatIa.indexarDocumentoPorId).not.toHaveBeenCalled();
    });
  });

  describe('Documentos', () => {
    // Documentos não avisa mais ninguém (o push da ATA é do finish()); o
    // `push` aqui só prova que nada é enviado.
    function documentos() {
      const prisma = prismaBase();
      const push = notificacoes();
      const chatIa: any = { indexarDocumentoPorId: jest.fn(async () => ({ indexed: 1 })) };
      const st: any = { isDataUrl: () => false, uploadDataUrl: jest.fn(), exigirArquivoDoRegistro: jest.fn(async () => undefined) };
      const svc = new DocumentosService(prisma, st, tenant, chatIa);
      return { svc, prisma, push };
    }

    // Payload do app (new_document.dart) e do console: is_ata 1/true/'1'.
    // V1: ATA só nasce no finish() — a avulsa é recusada e ninguém é avisado.
    it.each([1, true, '1'])('ATA avulsa (is_ata = %j) é recusada e não avisa', async (isAta) => {
      const { svc, prisma, push } = documentos();
      await expect(
        svc.insert(1, { nome: 'ATA AGO 2026', link_doc: 'https://cdn/ata.pdf', is_ata: isAta }, sindico),
      ).rejects.toThrow('A ATA é publicada ao finalizar a assembleia');
      await esvaziar();
      expect(prisma.documentos.create).not.toHaveBeenCalled();
      expect(push.sendPushNotification).not.toHaveBeenCalled();
    });

    it('documento que não é ATA não avisa', async () => {
      const { svc, push } = documentos();
      await svc.insert(1, { nome: 'Regimento', link_doc: 'https://cdn/r.pdf', is_ata: 0 }, sindico);
      await esvaziar();
      expect(push.sendPushNotification).not.toHaveBeenCalled();
    });
  });
});
