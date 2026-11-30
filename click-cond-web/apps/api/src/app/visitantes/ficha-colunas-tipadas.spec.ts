import { VisitantesService } from './visitantes.service';

/**
 * Ficha do visitante pelas colunas tipadas de Acessos_Facial (id_visita / id_pessoa_ref / id_visitante),
 * com o legado (tipo_pessoa + id_pessoa) só para linha antiga.
 */
describe('Ficha do visitante — colunas tipadas', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterAll(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const t1 = new Date('2026-11-10T12:00:00Z'); // visita antiga (apto 100)
  const t2 = new Date('2026-11-20T12:00:00Z'); // visita atual (apto 200)
  const apto = (id: number) => ({ id, bloco: 'A', apto: String(id), users: [] });
  const base = {
    id_condominio: 1, is_visitante: 1, is_prestador: 0, data_saida: null, data_hora_termino: null, codigo_acesso: null,
    categorias: null, dias_semana: null, bloqueado: 0,
    criadoPor: null, condominio: { nome: 'Boa Vista', enderecoRel: null },
  };
  const pessoa = { id: 7, nome: 'Rodrigo', doc_identificacao: null, foto_pessoa: null, foto_documento: null, face_id: null, face_sync_status: null, bloqueado: 0, tipo_pessoa: 'visitante' };
  const atual = { ...base, id: 300, id_pessoa: 7, id_apartamento: 200, data_entrada: t2, data_hora_inicio: t2, created_at: t2, pessoa, apartamento: apto(200) };
  const antiga = { ...base, id: 250, id_pessoa: 7, id_apartamento: 100, data_entrada: t1, data_hora_inicio: t1, created_at: t1, pessoa, apartamento: apto(100) };

  function build(acessos: any[]) {
    const prisma: any = {
      isConnected: true,
      visitas: { findUnique: jest.fn(async () => atual), findMany: jest.fn(async () => [antiga]) },
      visitantes: {
        findUnique: jest.fn(async () => ({ ...atual, nome: 'Rodrigo', doc_identificacao: null })),
        findMany: jest.fn(async () => []),
      },
      acessos_Facial: { findMany: jest.fn(async () => acessos) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 3, nome: 'Portão' }]) },
      vagas: { findFirst: jest.fn(async () => null) },
    };
    const svc = new VisitantesService(prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any, {} as any);
    jest.spyOn(svc as any, 'assertPodeAcessarVisita').mockResolvedValue(atual);
    jest.spyOn(svc as any, 'assertPodeAcessarVisitante').mockResolvedValue(atual);
    return { svc, prisma };
  }

  describe('migrada', () => {
    beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));

    it('ficha migrada mostra a entrada facial de sucesso gravada com o id da Visita', async () => {
      // id_pessoa legado = 999 (não casa com a Pessoa): só a coluna id_visita acha o evento.
      const { svc, prisma } = build([
        { id: 1, evento: 'entrada', face_id: 'pessoa_7', timestamp: new Date('2026-11-25T09:00:00Z'), id_device: 3, id_pessoa: 999, tipo_pessoa: 'visitante', nome_pessoa: 'Rodrigo', id_visita: 300, id_pessoa_ref: null },
      ]);
      const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
      const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
      expect(where.id_condominio).toBe(1);
      expect(where.OR).toEqual([
        { id_pessoa_ref: 7 },
        { id_visita: { in: [300, 250] } },
        // Linha antiga: o `id_pessoa` no espaço em que o evento o gravou (Task 20 da varredura do console).
        {
          id_pessoa_ref: null,
          id_visita: null,
          tipo_pessoa: { in: ['visitante', 'prestador', 'entregador'] },
          OR: [
            { id_pessoa: 7, NOT: { OR: expect.any(Array) } },
            { AND: [{ id_pessoa: { in: [300, 250] } }, { OR: expect.any(Array) }] },
          ],
        },
      ]);
      expect(r.timeline.some((t: any) => t.timestamp === '2026-11-25T09:00:00.000Z' && t.metodo === 'facial')).toBe(true);
    });

    it('evento com id_visita cai naquela visita, não pela janela de horário', async () => {
      // 25/11 está na janela da visita atual (300), mas o evento diz que é da 250 (apto 100).
      const { svc } = build([
        { id: 2, evento: 'entrada', face_id: 'pessoa_7', timestamp: new Date('2026-11-25T09:00:00Z'), id_device: 3, id_pessoa: 7, tipo_pessoa: 'visitante', nome_pessoa: 'Rodrigo', id_visita: 250, id_pessoa_ref: 7 },
      ]);
      const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
      const ev = r.timeline.find((t: any) => t.timestamp === '2026-11-25T09:00:00.000Z');
      expect(ev.idApartamento).toBe(100);
    });

    it('linha antiga sem id_visita continua pela janela de horário', async () => {
      // Negado: na linha antiga ele grava o id da Pessoa (a passagem `entrada` gravaria o da Visita).
      const { svc } = build([
        { id: 3, evento: 'negado', face_id: 'pessoa_7', timestamp: new Date('2026-11-25T09:00:00Z'), id_device: 3, id_pessoa: 7, tipo_pessoa: 'visitante', nome_pessoa: 'Rodrigo', id_visita: null, id_pessoa_ref: null },
      ]);
      const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
      expect(r.timeline.find((t: any) => t.timestamp === '2026-11-25T09:00:00.000Z').idApartamento).toBe(200);
    });
  });

  describe('legado', () => {
    beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'false'));

    it('ficha legado lê id_visitante', async () => {
      const { svc, prisma } = build([
        { id: 4, evento: 'entrada', timestamp: new Date('2026-11-25T09:00:00Z'), id_device: 3, id_pessoa: null, id_visitante: 300, tipo_pessoa: 'visitante', nome_pessoa: 'Rodrigo', confianca: 0.9 },
      ]);
      const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
      const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
      expect(where.id_condominio).toBe(1);
      expect(where.OR).toEqual([
        { id_visitante: { in: [300] } },
        { id_visitante: null, tipo_pessoa: { in: ['visitante'] }, id_pessoa: { in: [300] } },
      ]);
      const ev = r.timeline.find((t: any) => t.metodo === 'facial');
      expect(ev.idVisitanteRegistro).toBe(300);
    });
  });
});
