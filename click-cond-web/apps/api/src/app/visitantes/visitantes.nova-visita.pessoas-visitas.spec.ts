import { Logger } from '@nestjs/common';
import { VisitantesService } from './visitantes.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';

/**
 * Lote B / Critical 2: `novaVisitaParaPessoa` resolvia o id recebido contra
 * `Visitantes` incondicionalmente — quebrado com a flag ligada (o
 * front-end manda `id_pessoa`, um id de `Pessoas`) e, pior, perigoso: um
 * `id_pessoa` que por coincidência bate com o `Visitantes.id`/`Visitas.id`
 * de OUTRA pessoa copiaria a identidade (nome, doc, foto, face_id) dela para
 * a visita nova — autorizando a porta para o rosto errado.
 *
 * Este spec prova que, com a flag ligada, a resolução de IDENTIDADE usa SÓ
 * `Pessoas` — `prisma.visitantes.findUnique` (que resolveria o id recebido
 * contra a identidade errada) nunca é chamado. `gerarPinUnicoVisita` ainda
 * consulta `prisma.visitantes.findFirst` de propósito (checa unicidade do
 * PIN nas duas tabelas, comportamento existente e correto — não é o
 * Critical), então essa chamada específica é permitida.
 */
function buildHarness() {
  let pessoasSeq = 1;
  let visitasSeq = 1;
  const pessoas: any[] = [];
  const visitas: any[] = [];

  // Só a resolução de IDENTIDADE é o que o Critical proíbe. `findFirst` é
  // usado por `gerarPinUnicoVisita` (checa unicidade do PIN nas duas
  // tabelas) de propósito — rastreado à parte, não conta como o defeito.
  const visitantesDelegate = jest.fn(); // findUnique/findMany/create/update/updateMany — NUNCA devem ser chamados
  const visitantesPinCheck = jest.fn().mockResolvedValue(null);

  const prisma: any = {
    isConnected: true,
    visitantes: {
      findUnique: visitantesDelegate,
      findFirst: visitantesPinCheck,
      findMany: visitantesDelegate,
      create: visitantesDelegate,
      update: visitantesDelegate,
      updateMany: visitantesDelegate,
    },
    pessoas: {
      // Bloqueio tolerante (onda DADOS item 9): a lista de bloqueados do condomínio.
      findMany: jest.fn(async ({ where }: any) =>
        pessoas.filter((p) => p.id_condominio === where.id_condominio && (where.bloqueado === undefined || p.bloqueado === where.bloqueado)),
      ),
      findUnique: jest.fn(async ({ where }: any) => pessoas.find((p) => p.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.id !== undefined) {
          return (
            pessoas.find((p) => p.id === Number(where.id) && p.id_condominio === where.id_condominio) ?? null
          );
        }
        // Shape usado por `verificarSeBloqueadoPessoa`: { id_condominio, bloqueado: 1, OR: [...] | nome }.
        if (where.bloqueado === 1) {
          return (
            pessoas.find((p) => {
              if (p.id_condominio !== where.id_condominio || p.bloqueado !== 1) return false;
              if (where.OR) {
                return where.OR.some((cond: any) =>
                  cond.doc_identificacao !== undefined
                    ? p.doc_identificacao === cond.doc_identificacao
                    : p.nome === cond.nome?.equals,
                );
              }
              return p.nome === where.nome?.equals;
            }) ?? null
          );
        }
        if (where.doc_identificacao) {
          return pessoas.find((p) => p.id_condominio === where.id_condominio && p.doc_identificacao === where.doc_identificacao) ?? null;
        }
        return null;
      }),
      create: jest.fn(async ({ data }: any) => {
        const novo = { id: pessoasSeq++, ...data };
        pessoas.push(novo);
        return novo;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const p = pessoas.find((x) => x.id === where.id);
        Object.assign(p, data);
        return p;
      }),
    },
    visitas: {
      create: jest.fn(async ({ data }: any) => {
        const nova = {
          id: visitasSeq++,
          bloqueado: 0,
          data_entrada: null,
          data_saida: null,
          ...data,
          created_at: new Date('2026-09-20T12:00:00Z'),
          updated_at: new Date('2026-09-20T12:00:00Z'),
        };
        visitas.push(nova);
        const pessoa = pessoas.find((p) => p.id === nova.id_pessoa);
        return { ...nova, pessoa, apartamento: { id: nova.id_apartamento, bloco: 'A', apto: '101' } };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        // Usado por gerarPinUnicoVisita (unicidade) e pela busca da última
        // visita (dias_semana/categorias herdados).
        if (where?.id_pessoa !== undefined) {
          const doPessoa = visitas.filter((v) => v.id_pessoa === where.id_pessoa);
          return doPessoa.length ? doPessoa[doPessoa.length - 1] : null;
        }
        return null;
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    apartamentos: {
      findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }),
    },
    users: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };

  const pessoasService = new PessoasService(prisma);
  const visitasService = new VisitasService(prisma, pessoasService);

  const auditoria: any = { registrar: jest.fn() };
  const notifications: any = { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() };
  const storage: any = { isDataUrl: () => false, uploadDataUrl: jest.fn() };
  const facial: any = {
    syncVisitante: jest.fn().mockResolvedValue({}),
    syncPessoa: jest.fn().mockResolvedValue({}),
  };
  const tenant: any = {
    assertCondominio: jest.fn().mockResolvedValue(true),
    assertPermissaoFuncionario: jest.fn().mockResolvedValue(true),
  };
  const realtime: any = {};

  const service = new VisitantesService(
    prisma,
    notifications,
    storage,
    facial,
    auditoria,
    tenant,
    realtime,
    visitasService,
  );

  return { service, prisma, pessoas, visitas, facial, visitantesDelegate, tenant };
}

describe('VisitantesService.novaVisitaParaPessoa — Pessoas/Visitas (Lote B, Critical 2)', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];

  afterEach(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  describe('flag ON', () => {
    beforeEach(() => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    });

    it('resolve id_pessoa só contra Pessoas e nunca chama o delegate prisma.visitantes', async () => {
      const { service, pessoas, visitas, visitantesDelegate } = buildHarness();
      pessoas.push({
        id: 5,
        id_condominio: 1,
        nome: 'Pessoa A',
        doc_identificacao: '11122233344',
        foto_pessoa: 'https://cdn/a.jpg',
        foto_documento: null,
        tipo_pessoa: 'visitante',
        face_id: 'face-A',
      });

      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      const resultado: any = await service.novaVisitaParaPessoa(
        5,
        { id_apartamento: 101, data_hora_inicio: '2026-09-20T12:00', data_hora_termino: '2026-09-21T12:00' },
        payload,
      );

      expect(resultado.nome).toBe('Pessoa A');
      expect(resultado.doc_identificacao).toBe('11122233344');
      const criada = visitas.find((v) => v.id === resultado.id);
      expect(criada.id_pessoa).toBe(5);
      expect(criada.id_condominio).toBe(1);
      expect(visitantesDelegate).not.toHaveBeenCalled();
    });

    it('um id_pessoa que colide com o Visitantes.id de outra pessoa não copia a identidade dela', async () => {
      const { service, pessoas, visitantesDelegate } = buildHarness();
      // A Pessoa de referência tem id=5 em `Pessoas`. Um Visitante legado com
      // o MESMO número (id=5) existe em `Visitantes`, mas pertence a outra
      // pessoa completamente diferente — o bug original copiaria dele.
      pessoas.push({
        id: 5,
        id_condominio: 1,
        nome: 'Pessoa Correta',
        doc_identificacao: '00011122233',
        foto_pessoa: null,
        foto_documento: null,
        tipo_pessoa: 'visitante',
        face_id: null,
      });

      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      const resultado: any = await service.novaVisitaParaPessoa(
        5,
        { id_apartamento: 101 },
        payload,
      );

      expect(resultado.nome).toBe('Pessoa Correta');
      expect(resultado.doc_identificacao).toBe('00011122233');
      expect(visitantesDelegate).not.toHaveBeenCalled();
    });

    it('id_pessoa inexistente em Pessoas dá 404, sem cair para Visitantes', async () => {
      const { service, visitantesDelegate } = buildHarness();
      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;

      await expect(
        service.novaVisitaParaPessoa(999, { id_apartamento: 101 }, payload),
      ).rejects.toThrow('Cadastro do visitante não encontrado.');
      expect(visitantesDelegate).not.toHaveBeenCalled();
    });

    // Important 3 (Lote B): `novaVisitaParaPessoaViaPessoasVisitas` não fazia
    // nenhuma das duas checagens abaixo — um funcionário sem a permissão
    // podia criar visita/PIN por este caminho, e uma pessoa bloqueada ganhava
    // uma Visita nova liberada com PIN novo.
    it('funcionário sem a permissão cadastrar_visitante é barrado antes de criar a Visita', async () => {
      const { service, pessoas, visitas, tenant } = buildHarness();
      pessoas.push({
        id: 5,
        id_condominio: 1,
        nome: 'Pessoa A',
        doc_identificacao: '11122233344',
        foto_pessoa: null,
        foto_documento: null,
        tipo_pessoa: 'visitante',
        face_id: null,
      });
      tenant.assertPermissaoFuncionario.mockRejectedValueOnce(
        new Error('Sem permissão para cadastrar visitante'),
      );

      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      await expect(
        service.novaVisitaParaPessoa(5, { id_apartamento: 101 }, payload),
      ).rejects.toThrow('Sem permissão para cadastrar visitante');
      expect(visitas.length).toBe(0);
    });

    it('pessoa bloqueada é barrada antes de criar a Visita (não ganha PIN novo)', async () => {
      const { service, pessoas, visitas } = buildHarness();
      pessoas.push({
        id: 5,
        id_condominio: 1,
        nome: 'Pessoa Bloqueada',
        doc_identificacao: '99988877766',
        foto_pessoa: null,
        foto_documento: null,
        tipo_pessoa: 'visitante',
        face_id: null,
        bloqueado: 1,
      });

      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      await expect(
        service.novaVisitaParaPessoa(5, { id_apartamento: 101 }, payload),
      ).rejects.toThrow('Acesso negado: Este visitante/prestador está bloqueado no condomínio.');
      expect(visitas.length).toBe(0);
    });
  });

  describe('dias da semana escolhidos na gaveta "Nova visita" (flag ON)', () => {
    beforeEach(() => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    });

    function comPessoa() {
      const h = buildHarness();
      h.pessoas.push({
        id: 5,
        id_condominio: 1,
        nome: 'Caio Garcia',
        doc_identificacao: '52998224725',
        foto_pessoa: null,
        foto_documento: null,
        tipo_pessoa: 'visitante',
        face_id: null,
      });
      // Visita anterior recorrente (seg,ter,qua): é o que a nova herdava sempre.
      // A janela dela passa de 24 h (só visita recorrente tem dias herdáveis — produção 17/12).
      h.visitas.push({
        id: 900, id_pessoa: 5, id_condominio: 1, dias_semana: 'seg,ter,qua', categorias: null,
        data_hora_inicio: new Date('2026-11-01T11:00:00.000Z'), data_hora_termino: new Date('2026-12-31T21:00:00.000Z'),
      });
      return h;
    }
    const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
    const janela = { id_apartamento: 101, data_hora_inicio: '2026-12-01T08:00', data_hora_termino: '2026-12-31T18:00' };

    it('grava os dias marcados (normalizados na ordem da semana) em vez de herdar', async () => {
      const { service, visitas } = comPessoa();
      const r: any = await service.novaVisitaParaPessoa(5, { ...janela, dias_semana: 'sex, SEG,qua,seg' } as any, payload);
      expect(visitas.find((v) => v.id === r.id).dias_semana).toBe('seg,qua,sex');
    });

    it('nenhum dia marcado (string vazia) = todos os dias: grava null, sem herdar os da visita anterior', async () => {
      const { service, visitas } = comPessoa();
      const r: any = await service.novaVisitaParaPessoa(5, { ...janela, dias_semana: '' } as any, payload);
      expect(visitas.find((v) => v.id === r.id).dias_semana).toBeNull();
    });

    it('sem o campo (cliente antigo) continua herdando os dias da última visita', async () => {
      const { service, visitas } = comPessoa();
      const r: any = await service.novaVisitaParaPessoa(5, janela, payload);
      expect(visitas.find((v) => v.id === r.id).dias_semana).toBe('seg,ter,qua');
    });

    it('dia desconhecido é recusado antes de criar a visita', async () => {
      const { service, visitas } = comPessoa();
      await expect(
        service.novaVisitaParaPessoa(5, { ...janela, dias_semana: 'seg,feriado' } as any, payload),
      ).rejects.toThrow(/dia da semana/i);
      expect(visitas.length).toBe(1);
    });

    it('salvar a nova visita não altera o CPF da pessoa (nem com um pedaço mascarado no corpo)', async () => {
      const { service, pessoas, prisma } = comPessoa();
      const r: any = await service.novaVisitaParaPessoa(
        5,
        { ...janela, dias_semana: 'seg', doc_identificacao: '468.7', nome: 'Outro' } as any,
        payload,
      );
      expect(pessoas[0].doc_identificacao).toBe('52998224725');
      expect(pessoas[0].nome).toBe('Caio Garcia');
      expect(r.doc_identificacao).toBe('52998224725');
      for (const [arg] of prisma.pessoas.update.mock.calls) {
        expect(arg.data.doc_identificacao).toBeUndefined();
      }
    });
  });

  // Produção 17/12/2026 (quinta): a Pessoa 2000043 teve na quarta a visita 1000128, de um dia só
  // (10:37 → 23:59:59 de Brasília) com dias_semana='qua'. A nova visita de quinta (13:36 → 17:36)
  // nasceu com 'qua': fora do dia, o facial não enviou o rosto e a pessoa ficou 'revoked'.
  describe('nova visita de hoje não herda o dia de uma visita de um dia só (produção 17/12)', () => {
    const AGORA = new Date('2026-12-17T16:36:00.000Z'); // quinta 13:36 em Brasília
    const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
    const hoje4h = { id_apartamento: 101, data_hora_inicio: '2026-12-17T13:36', data_hora_termino: '2026-12-17T17:36' };
    const trintaDias = { id_apartamento: 101, data_hora_inicio: '2026-12-17T13:36', data_hora_termino: '2027-01-16T17:36' };
    let warn: jest.SpyInstance;

    beforeEach(() => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
      jest.useRealTimers();
      warn.mockRestore();
    });

    function comVisita1000128() {
      const h = buildHarness();
      h.pessoas.push({
        id: 2000043, id_condominio: 1, nome: 'Pessoa 2000043', doc_identificacao: null,
        foto_pessoa: 'visitantes/rosto.jpg', foto_documento: null, tipo_pessoa: 'visitante', face_id: null,
      });
      h.visitas.push({
        id: 1000128, id_pessoa: 2000043, id_condominio: 1, dias_semana: 'qua', categorias: null,
        data_hora_inicio: new Date('2026-12-16T13:37:48.000Z'),
        data_hora_termino: new Date('2026-12-17T02:59:59.000Z'),
        created_at: new Date('2026-12-16T13:37:48.000Z'),
      });
      return h;
    }
    const gravada = (visitas: any[], r: any) => visitas.find((v) => v.id === r.id);
    /** Avisos desta defesa (outros warns do harness, como o do facial, não contam). */
    const avisos = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('dias_semana'));

    it('sem o campo (painel Liberar, entrada com janela nova): não herda o "qua" da visita de um dia', async () => {
      const { service, visitas } = comVisita1000128();
      const r: any = await service.novaVisitaParaPessoa(2000043, hoje4h, payload);
      expect(gravada(visitas, r).dias_semana).toBeNull();
    });

    it('"qua" enviado explicitamente numa visita de hoje (quinta) de um dia só: grava null e avisa no log', async () => {
      const { service, visitas } = comVisita1000128();
      const r: any = await service.novaVisitaParaPessoa(2000043, { ...hoje4h, dias_semana: 'qua' } as any, payload);
      expect(gravada(visitas, r).dias_semana).toBeNull();
      const aviso = avisos().find((m) => m.includes('2000043'));
      expect(aviso).toBeDefined();
      expect(aviso).toContain('qua');
    });

    it('dias que incluem hoje numa visita de um dia ficam como vieram, sem aviso', async () => {
      const { service, visitas } = comVisita1000128();
      const r: any = await service.novaVisitaParaPessoa(2000043, { ...hoje4h, dias_semana: 'qua,qui' } as any, payload);
      expect(gravada(visitas, r).dias_semana).toBe('qua,qui');
      expect(avisos().some((m) => m.includes('2000043'))).toBe(false);
    });

    it('recorrência de verdade (janela de 30 dias) com "qua" não muda', async () => {
      const { service, visitas } = comVisita1000128();
      const r: any = await service.novaVisitaParaPessoa(2000043, { ...trintaDias, dias_semana: 'qua' } as any, payload);
      expect(gravada(visitas, r).dias_semana).toBe('qua');
    });

    it('sem o campo, herda os dias quando a última visita era recorrente (janela > 24 h)', async () => {
      const { service, visitas } = comVisita1000128();
      visitas.push({
        id: 1000127, id_pessoa: 2000043, id_condominio: 1, dias_semana: 'seg,ter,qua', categorias: null,
        data_hora_inicio: new Date('2026-12-01T11:00:00.000Z'),
        data_hora_termino: new Date('2026-12-31T21:00:00.000Z'),
        created_at: new Date('2026-12-16T14:00:00.000Z'),
      });
      const r: any = await service.novaVisitaParaPessoa(2000043, trintaDias, payload);
      expect(gravada(visitas, r).dias_semana).toBe('seg,ter,qua');
    });
  });

  describe('flag OFF (default) — comportamento legado preservado', () => {
    beforeEach(() => {
      delete process.env['PESSOAS_MIGRATION_ENABLED'];
    });

    it('resolve contra Visitantes e delega para create(), sem tocar Pessoas/Visitas', async () => {
      const visitantesFindUnique = jest.fn().mockResolvedValue({
        id: 10,
        id_condominio: 1,
        id_apartamento: 101,
        nome: 'Legado',
        doc_identificacao: null,
        foto_pessoa: null,
        foto_documento: null,
        is_visitante: 1,
        is_prestador: 0,
        dias_semana: null,
        categorias: null,
      });
      const visitantesCreate = jest.fn(async ({ data }: any) => ({ id: 11, ...data }));
      const pessoasDelegate = jest.fn();
      const visitasDelegate = jest.fn();
      const prisma: any = {
        isConnected: true,
        visitantes: {
          findUnique: visitantesFindUnique,
          create: visitantesCreate,
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        pessoas: {
          findUnique: pessoasDelegate,
          findFirst: pessoasDelegate,
          create: pessoasDelegate,
          update: pessoasDelegate,
        },
        visitas: {
          findUnique: visitasDelegate,
          findFirst: visitasDelegate,
          create: visitasDelegate,
          updateMany: visitasDelegate,
        },
        apartamentos: {
          findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }),
        },
        users: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const auditoria: any = { registrar: jest.fn() };
      const notifications: any = { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() };
      const storage: any = { isDataUrl: () => false, uploadDataUrl: jest.fn() };
      const facial: any = { syncVisitante: jest.fn().mockResolvedValue({}) };
      const tenant: any = {
        assertCondominio: jest.fn().mockResolvedValue(true),
        assertPermissaoFuncionario: jest.fn().mockResolvedValue(true),
      };

      const service = new VisitantesService(
        prisma,
        notifications,
        storage,
        facial,
        auditoria,
        tenant,
        {} as any,
        {} as any,
      );

      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      await service.novaVisitaParaPessoa(10, { id_apartamento: 101 }, payload);

      expect(visitantesFindUnique).toHaveBeenCalledWith({ where: { id: 10 } });
      expect(visitantesCreate.mock.calls[0][0].data.dias_semana ?? null).toBeNull();
      await service.novaVisitaParaPessoa(10, { id_apartamento: 101, dias_semana: 'ter,qui' } as any, payload);
      expect(visitantesCreate.mock.calls[1][0].data.dias_semana).toBe('ter,qui');
      expect(visitantesCreate).toHaveBeenCalled();
      expect(pessoasDelegate).not.toHaveBeenCalled();
      expect(visitasDelegate).not.toHaveBeenCalled();
    });

    // Mesma herança no legado (ref.dias_semana): a visita 1000128 de um dia só não passa o 'qua'
    // para a nova visita de quinta, e 'qua' explícito numa visita de hoje de um dia vira null com aviso.
    describe('visita de um dia só como referência (produção 17/12)', () => {
      let warn: jest.SpyInstance;
      beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-17T16:36:00.000Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      });
      afterEach(() => {
        jest.useRealTimers();
        warn.mockRestore();
      });

      function legado() {
        const visitantesCreate = jest.fn(async ({ data }: any) => ({ id: 1000129, ...data }));
        const prisma: any = {
          isConnected: true,
          visitantes: {
            findUnique: jest.fn().mockResolvedValue({
              id: 1000128, id_condominio: 1, id_apartamento: 101, nome: 'Pessoa 2000043',
              doc_identificacao: null, foto_pessoa: null, foto_documento: null, is_visitante: 1, is_prestador: 0,
              dias_semana: 'qua', categorias: null,
              data_hora_inicio: new Date('2026-12-16T13:37:48.000Z'),
              data_hora_termino: new Date('2026-12-17T02:59:59.000Z'),
              created_at: new Date('2026-12-16T13:37:48.000Z'),
            }),
            create: visitantesCreate,
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            update: jest.fn(),
            updateMany: jest.fn(),
          },
          pessoas: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
          visitas: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
          apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }) },
          users: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new VisitantesService(
          prisma,
          { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() } as any,
          { isDataUrl: () => false, uploadDataUrl: jest.fn() } as any,
          { syncVisitante: jest.fn().mockResolvedValue({}) } as any,
          { registrar: jest.fn() } as any,
          { assertCondominio: jest.fn().mockResolvedValue(true), assertPermissaoFuncionario: jest.fn().mockResolvedValue(true) } as any,
          {} as any,
          {} as any,
        );
        return { service, visitantesCreate };
      }
      const payload = { sub: 1, nome: 'Porteiro', id_condominio: 1 } as any;
      const hoje4h = { id_apartamento: 101, data_hora_inicio: '2026-12-17T13:36', data_hora_termino: '2026-12-17T17:36' };
      const trintaDias = { id_apartamento: 101, data_hora_inicio: '2026-12-17T13:36', data_hora_termino: '2027-01-16T17:36' };
      const avisos = () => warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('dias_semana'));

      it('sem o campo: não herda o "qua" da visita de um dia', async () => {
        const { service, visitantesCreate } = legado();
        await service.novaVisitaParaPessoa(1000128, hoje4h, payload);
        expect(visitantesCreate.mock.calls[0][0].data.dias_semana ?? null).toBeNull();
      });

      it('"qua" explícito numa visita de hoje (quinta) de um dia: grava null e avisa com a pessoa e os dias', async () => {
        const { service, visitantesCreate } = legado();
        await service.novaVisitaParaPessoa(1000128, { ...hoje4h, dias_semana: 'qua' } as any, payload);
        expect(visitantesCreate.mock.calls[0][0].data.dias_semana ?? null).toBeNull();
        expect(avisos().some((m) => m.includes('1000128') && m.includes('qua'))).toBe(true);
      });

      it('recorrência de verdade (30 dias) com "qua" não muda', async () => {
        const { service, visitantesCreate } = legado();
        await service.novaVisitaParaPessoa(1000128, { ...trintaDias, dias_semana: 'qua' } as any, payload);
        expect(visitantesCreate.mock.calls[0][0].data.dias_semana).toBe('qua');
        expect(avisos()).toEqual([]);
      });
    });
  });
});
