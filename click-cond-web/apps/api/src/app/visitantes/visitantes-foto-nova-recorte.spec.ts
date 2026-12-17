import { VisitantesService } from './visitantes.service';
import { gravacaoCondicionalMapa } from './where-falso.testutil';

/**
 * Entrega A (17/12): só a foto que ESTE pedido gravou (não vazia e diferente da anterior) passa pela avaliação
 * ao salvar (syncDepoisDeFotoNova). Check-in, check-out, liberar, autorizar, negar e remover seguem o sync de hoje.
 */
describe('VisitantesService — foto nova vai pela avaliação antes do sync', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1 } as any;
  const NOVA = 'https://bucket/visitantes/nova.jpg';
  const ANTIGA = 'https://bucket/visitantes/antiga.jpg';

  function facialMock() {
    return {
      syncVisitante: jest.fn().mockResolvedValue({}),
      syncPessoa: jest.fn().mockResolvedValue({}),
      syncDepoisDeFotoNova: jest.fn().mockResolvedValue({}),
      avaliarFotoAoSalvar: jest.fn(),
    };
  }

  describe('legado (Visitantes)', () => {
    function build() {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
      const linha: any = {
        id: 6, id_condominio: 1, id_apartamento: 100, nome: 'Real', doc_identificacao: null,
        foto_pessoa: ANTIGA, foto_documento: null, face_id: null, face_sync_status: null, face_enrolled_at: null,
        face_sync_error: null, codigo_acesso: null, liberado: 1, user: 99, data_entrada: null, data_saida: null,
        is_visitante: 1, is_prestador: 0, bloqueado: 0, created_at: new Date('2026-10-01T00:00:00Z'),
      };
      const rows: any[] = [linha];
      let seq = 100;
      const prisma: any = {
        isConnected: true,
        visitantes: {
          // Cadastros anteriores da mesma pessoa (pelo documento): fonte das fotos reaproveitáveis.
          findMany: jest.fn(async ({ where }: any) =>
            where?.doc_identificacao ? rows.filter((r) => r.doc_identificacao === where.doc_identificacao) : []),
          findFirst: jest.fn(async () => null),
          findUnique: jest.fn(async ({ where }: any) => {
            const r = rows.find((x) => x.id === where.id);
            return r ? { ...r, apartamento: { bloco: 'A', apto: '100' } } : null;
          }),
          update: jest.fn(async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data)),
          updateMany: jest.fn(async () => ({ count: 0 })),
          create: jest.fn(async ({ data }: any) => {
            const nova = { id: seq++, data_entrada: null, data_saida: null, bloqueado: 0, created_at: new Date(), ...data };
            rows.push(nova);
            return nova;
          }),
        },
        apartamentos: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, id_condominio: 1 })) },
        apartamentos_Users: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
        users: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
      };
      const tenant: any = {
        assertCondominio: jest.fn(async () => undefined),
        assertPermissaoFuncionario: jest.fn(async () => undefined),
      };
      const storage: any = {
        isDataUrl: (v: string) => String(v).startsWith('data:'),
        uploadDataUrl: jest.fn(async () => NOVA),
        exigirArquivoDoRegistro: jest.fn(async () => undefined),
        ehArquivoDoBucket: () => false,
      };
      const facial = facialMock();
      const service = new VisitantesService(
        prisma, { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() } as any, storage, facial as any,
        { registrar: jest.fn() } as any, tenant, {} as any, undefined as any,
      );
      return { service, facial, rows, prisma };
    }

    it('update com foto nova → syncDepoisDeFotoNova("visitante", id), sem syncVisitante direto', async () => {
      const { service, facial } = build();
      await service.update({ id: 6, foto_pessoa: 'data:image/jpeg;base64,AAA' } as any, porteiro);
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('visitante', 6);
      expect(facial.syncVisitante).not.toHaveBeenCalled();
    });

    it('update reenviando a mesma foto → sync de hoje, sem avaliação', async () => {
      const { service, facial } = build();
      await service.update({ id: 6, foto_pessoa: ANTIGA } as any, porteiro);
      expect(facial.syncVisitante).toHaveBeenCalledWith(6);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('update mudando só os dias → sync de hoje, sem avaliação', async () => {
      const { service, facial } = build();
      await service.update({ id: 6, dias_semana: 'seg,ter' } as any, porteiro);
      expect(facial.syncVisitante).toHaveBeenCalledWith(6);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('create com foto → syncDepoisDeFotoNova("visitante", id novo)', async () => {
      const { service, facial } = build();
      await service.create(
        { nome: 'Novo', id_apartamento: 100, id_condominio: 1, foto_pessoa: 'data:image/jpeg;base64,AAA' } as any,
        porteiro,
      );
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('visitante', 100);
      expect(facial.syncVisitante).not.toHaveBeenCalled();
    });

    it('create com a URL que um cadastro anterior da pessoa já tem (reaproveitada) → sync de hoje, sem avaliação', async () => {
      const { service, facial, rows } = build();
      Object.assign(rows[0], { doc_identificacao: '52998224725', data_saida: new Date('2026-10-02T00:00:00Z') });
      await service.create(
        { nome: 'Real', doc_identificacao: '52998224725', id_apartamento: 100, id_condominio: 1, foto_pessoa: ANTIGA } as any,
        porteiro,
      );
      expect(facial.syncVisitante).toHaveBeenCalled();
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('create do convite (arquivo do servidor) com foto que nenhum cadastro tem → foto nova', async () => {
      const { service, facial } = build();
      await service.create(
        { nome: 'Convidado', id_apartamento: 100, id_condominio: 1, foto_pessoa: 'https://bucket/convites/c1.jpg' } as any,
        porteiro,
        { arquivosDoServidor: true },
      );
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('visitante', 100);
    });

    it('atualizarPessoa com vários registros: avalia a foto uma vez só e sincroniza todos', async () => {
      const { service, facial, rows } = build();
      rows.push({ ...rows[0], id: 7 }, { ...rows[0], id: 8 });
      const s = service as any;
      jest.spyOn(s, 'assertFlagCadastrarVisitante').mockResolvedValue(undefined);
      jest.spyOn(s, 'registrosDaPessoa').mockResolvedValue(rows.map((r) => ({ id: r.id, foto_pessoa: r.foto_pessoa })));
      jest.spyOn(s, 'registrarConsentimentoDoCadastro').mockResolvedValue(false);
      await service.atualizarPessoa(1, 6, { foto_pessoa: 'data:image/jpeg;base64,AAA' } as any, porteiro);
      await new Promise((r) => setImmediate(r));
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledTimes(1);
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('visitante', 6);
      expect(facial.syncVisitante.mock.calls.map((c: any[]) => c[0]).sort()).toEqual([7, 8]);
      // Os outros registros só sincronizam depois da avaliação (o recorte já está no cache).
      expect(facial.syncDepoisDeFotoNova.mock.invocationCallOrder[0]).toBeLessThan(facial.syncVisitante.mock.invocationCallOrder[0]);
    });
  });

  describe('Pessoas/Visitas', () => {
    function montarPessoa(fotoAtual: string | null) {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const prisma: any = {
        isConnected: true,
        pessoas: {
          findUnique: jest.fn(async () => ({
            id: 20, id_condominio: 1, nome: 'Antigo', bloqueado: 0, tipo_pessoa: 'visitante', foto_pessoa: fotoAtual,
            foto_documento: null, doc_identificacao: null,
          })),
          update: jest.fn(async () => ({})),
        },
        visitas: { updateMany: jest.fn(async () => ({ count: 1 })) },
      };
      const storage: any = {
        isDataUrl: (v: string) => String(v).startsWith('data:'),
        uploadDataUrl: jest.fn(async () => NOVA),
        exigirArquivoDoRegistro: jest.fn(async () => undefined),
      };
      const facial = facialMock();
      const svc = new VisitantesService(
        prisma, {} as any, storage, facial as any, { registrar: jest.fn() } as any, {} as any,
        { emitToCondominio: jest.fn() } as any,
      );
      return { svc, facial };
    }

    it('atualizarPessoaViaPessoasVisitas com foto nova → syncDepoisDeFotoNova("pessoa", id)', async () => {
      const { svc, facial } = montarPessoa(ANTIGA);
      await svc.atualizarPessoa(1, 20, { foto_pessoa: 'data:image/jpeg;base64,AAA' } as any);
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('pessoa', 20);
      expect(facial.syncPessoa).not.toHaveBeenCalled();
    });

    it('atualizarPessoaViaPessoasVisitas com a mesma foto → syncPessoa, sem avaliação', async () => {
      const { svc, facial } = montarPessoa(ANTIGA);
      await svc.atualizarPessoa(1, 20, { foto_pessoa: ANTIGA } as any);
      expect(facial.syncPessoa).toHaveBeenCalledWith(20);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    function montarCreate(pessoaExistente: { foto_pessoa: string } | null) {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const prisma: any = {
        isConnected: true,
        pessoas: { findFirst: jest.fn(async () => pessoaExistente), findMany: jest.fn(async () => []) },
        visitas: {},
        users: { findMany: jest.fn(async () => []) },
      };
      const visitasService: any = {
        criarVisita: jest.fn(async (dados: any) => ({
          id: 1000300, id_pessoa: 2000300, id_condominio: 1, id_apartamento: dados.id_apartamento, is_visitante: 1,
          is_prestador: 0, liberado: dados.liberado, codigo_acesso: dados.codigo_acesso,
          pessoa: { id: 2000300, nome: 'Fulano', tipo_pessoa: 'visitante', foto_pessoa: dados.pessoa.foto_pessoa },
          apartamento: { bloco: 'A', apto: '106' },
        })),
      };
      const storage: any = {
        isDataUrl: (v: string) => String(v).startsWith('data:'),
        uploadDataUrl: jest.fn(async () => NOVA),
        exigirArquivoDoRegistro: jest.fn(async () => undefined),
        ehArquivoDoBucket: () => false,
      };
      const facial = facialMock();
      const svc = new VisitantesService(
        prisma, { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() } as any, storage, facial as any,
        { registrar: jest.fn() } as any, { assertPermissaoFuncionario: jest.fn(async () => undefined) } as any,
        { emitToCondominio: jest.fn() } as any, visitasService,
      );
      const s = svc as any;
      jest.spyOn(s, 'assertPodeUsarApartamento').mockResolvedValue(undefined);
      jest.spyOn(s, 'bloqueioTolerante').mockResolvedValue(null);
      jest.spyOn(s, 'aptosDoMoradorMobile').mockResolvedValue(undefined);
      jest.spyOn(s, 'gerarPinUnicoVisita').mockResolvedValue('123456');
      jest.spyOn(s, 'desativarOutrosCodigosVisita').mockResolvedValue(undefined);
      return { svc, facial };
    }
    const dtoCreate = { nome: 'Fulano', doc_identificacao: '52998224725', id_apartamento: 106, id_condominio: 1 };

    it('create Pessoas/Visitas com a URL que a Pessoa já tem → sem syncDepoisDeFotoNova', async () => {
      const { svc, facial } = montarCreate({ foto_pessoa: ANTIGA });
      await svc.create({ ...dtoCreate, foto_pessoa: ANTIGA } as any, porteiro);
      expect(facial.syncPessoa).toHaveBeenCalledWith(2000300);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('create Pessoas/Visitas com foto enviada agora → syncDepoisDeFotoNova("pessoa")', async () => {
      const { svc, facial } = montarCreate({ foto_pessoa: ANTIGA });
      await svc.create({ ...dtoCreate, foto_pessoa: 'data:image/jpeg;base64,AAA' } as any, porteiro);
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('pessoa', 2000300);
      expect(facial.syncPessoa).not.toHaveBeenCalled();
    });

    function montarUpdate(opts: { foraDosAptos?: boolean; morador?: boolean } = {}) {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const ref = {
        id: 1000004, id_pessoa: 2000001, id_condominio: 1, id_apartamento: 106, is_visitante: 1, is_prestador: 0,
        data_hora_inicio: null, data_hora_termino: null, data_entrada: null, auth_status: null,
      };
      const prisma: any = {
        isConnected: true,
        pessoas: {
          findUnique: jest.fn(async () => ({ foto_pessoa: ANTIGA, foto_documento: null })),
          update: jest.fn(async ({ data }: any) => ({ id: 2000001, ...data })),
        },
        visitas: {
          update: jest.fn(async () => ({
            ...ref, pessoa: { id: 2000001, nome: 'Fulano', foto_pessoa: ANTIGA }, apartamento: { bloco: 'A', apto: '106' },
          })),
          count: jest.fn(async () => (opts.foraDosAptos ? 1 : 0)),
        },
      };
      const storage: any = {
        isDataUrl: (v: string) => String(v).startsWith('data:'),
        uploadDataUrl: jest.fn(async () => NOVA),
        exigirArquivoDoRegistro: jest.fn(async () => undefined),
      };
      const facial = facialMock();
      const svc = new VisitantesService(
        prisma, {} as any, storage, facial as any, { registrar: jest.fn() } as any, {} as any,
        { emitToCondominio: jest.fn() } as any,
      );
      const s = svc as any;
      jest.spyOn(s, 'assertPodeAcessarVisita').mockResolvedValue(ref);
      jest.spyOn(s, 'assertFlagCadastrarVisitante').mockResolvedValue(undefined);
      jest.spyOn(s, 'assertPodeUsarApartamento').mockResolvedValue(undefined);
      jest.spyOn(s, 'aptosDoMoradorMobile').mockResolvedValue(opts.morador ? [106] : undefined);
      return { svc, facial, prisma };
    }

    it('updateViaPessoasVisitas com foto nova → syncDepoisDeFotoNova("pessoa", id_pessoa)', async () => {
      const { svc, facial } = montarUpdate();
      await svc.update({ id: 1000004, foto_pessoa: 'data:image/jpeg;base64,AAA' } as any, porteiro);
      expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('pessoa', 2000001);
      expect(facial.syncPessoa).not.toHaveBeenCalled();
    });

    it('updateViaPessoasVisitas do morador em pessoa compartilhada: foto ignorada, sem foto nova', async () => {
      const { svc, facial, prisma } = montarUpdate({ foraDosAptos: true, morador: true });
      await svc.update({ id: 1000004, foto_pessoa: 'data:image/jpeg;base64,AAA' } as any, { sub: 2, typeAccess: 'Morador' } as any);
      expect(prisma.pessoas.update).not.toHaveBeenCalled();
      expect(facial.syncPessoa).toHaveBeenCalledWith(2000001);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('check-in não passa pela avaliação', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const pessoa = { id: 2000001, nome: 'Fulano', bloqueado: 0, foto_pessoa: ANTIGA };
      const visitas = new Map<number, any>();
      visitas.set(1000004, {
        id: 1000004, id_pessoa: 2000001, id_condominio: 1, id_apartamento: 106, user: 7,
        is_visitante: 1, is_prestador: 0, data_hora_inicio: null, data_hora_termino: null,
        data_entrada: null, data_saida: null, codigo_acesso: null, liberado: 1, bloqueado: 0,
        avisar: 1, tag_rfid: null, dias_semana: null, categorias: null, auth_status: null,
      });
      const rel = (v: any) => ({ ...v, pessoa, apartamento: { bloco: 'A', apto: '106' } });
      const prisma: any = {
        isConnected: true,
        visitas: {
          create: jest.fn(),
          update: jest.fn(async ({ where, data }: any) => { const v = visitas.get(where.id); Object.assign(v, data); return rel(v); }),
          updateMany: jest.fn(gravacaoCondicionalMapa(visitas, rel).updateMany),
          findUnique: jest.fn(gravacaoCondicionalMapa(visitas, rel).findUnique),
        },
        vagas: { findFirst: jest.fn(async () => null), updateMany: jest.fn(async () => ({ count: 0 })) },
      };
      const facial = facialMock();
      const svc = new VisitantesService(
        prisma, {} as any, {} as any, facial as any, { registrar: jest.fn() } as any, {} as any,
        { emitToCondominio: jest.fn() } as any,
      );
      jest.spyOn(svc as any, 'assertPodeAcessarVisita').mockImplementation(async (id: any) => rel(visitas.get(Number(id))));
      await svc.checkIn(1000004, { sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' } as any);
      expect(facial.syncPessoa).toHaveBeenCalledWith(2000001);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });
  });
});
