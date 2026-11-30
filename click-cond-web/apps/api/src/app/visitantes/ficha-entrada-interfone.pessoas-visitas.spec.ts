import { VisitantesService } from './visitantes.service';

/**
 * Onda DADOS item 5 — ficha do visitante (Pessoas/Visitas):
 *  - a abertura pelo interfone (`acionado_auto`, face_id `interfone:*`) é ENTRADA pela portaria
 *    virtual / portaria / morador, não "Terminal Facial";
 *  - ela casa com a entrada gravada na visita (uma linha só, não duas);
 *  - a entrada só da visita, de uma visita do interfone, diz o método (não "PIN / Manual");
 *  - prestador também entra no histórico (o filtro era só `tipo_pessoa: 'visitante'`);
 *  - falha ao acionar não conta como entrada.
 */
describe('Ficha do visitante — entradas pelo interfone', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const entrada = new Date('2026-11-30T15:39:12Z');
  const pessoa = { id: 7, nome: 'Rodrigo', doc_identificacao: null, foto_pessoa: null, foto_documento: null, face_id: null, face_sync_status: null, bloqueado: 0, tipo_pessoa: 'prestador' };
  const visita = {
    id: 300, id_pessoa: 7, id_condominio: 1, id_apartamento: 100, is_visitante: 0, is_prestador: 1,
    data_entrada: entrada, data_saida: null, data_hora_inicio: entrada, data_hora_termino: null, codigo_acesso: '1',
    categorias: 'Interfone (morador)', dias_semana: null, bloqueado: 0, created_at: entrada,
    pessoa, apartamento: { id: 100, bloco: 'A', apto: '101', users: [] }, criadoPor: null, condominio: { nome: 'Boa Vista', enderecoRel: null },
  };
  const antiga = {
    ...visita, id: 250, categorias: 'Portaria virtual', data_entrada: new Date('2026-11-20T12:00:00Z'), data_saida: null,
    created_at: new Date('2026-11-20T11:00:00Z'),
  };

  function build(acessos: any[]) {
    const prisma: any = {
      isConnected: true,
      visitas: {
        findUnique: jest.fn(async () => visita),
        findMany: jest.fn(async () => [antiga]),
      },
      acessos_Facial: { findMany: jest.fn(async () => acessos) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 3, nome: 'Portão social' }]) },
      vagas: { findFirst: jest.fn(async () => null) },
    };
    const svc = new VisitantesService(prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any, {} as any);
    jest.spyOn(svc as any, 'assertPodeAcessarVisita').mockResolvedValue(visita);
    return { svc, prisma };
  }

  it('abertura do morador pela chamada: uma entrada só, método "Morador"; prestador entra no filtro', async () => {
    const { svc, prisma } = build([
      { id: 1, evento: 'acionado_auto', face_id: 'interfone:morador:64', timestamp: new Date(entrada.getTime() - 4000), id_device: 3, id_pessoa: 7, tipo_pessoa: 'prestador', nome_pessoa: 'Rodrigo' },
    ]);
    const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
    const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"tipo_pessoa":{"in":["visitante","prestador","entregador"]}');
    const entradasHoje = r.timeline.filter((t: any) => t.evento === 'entrada' && Math.abs(new Date(t.timestamp).getTime() - entrada.getTime()) < 60_000);
    expect(entradasHoje).toHaveLength(1);
    expect(entradasHoje[0].metodoLabel).toBe('Morador');
    expect(entradasHoje[0].metodoLabel).not.toBe('Terminal Facial');
  });

  it('entrada só gravada na visita da portaria virtual: método "Portaria virtual", não "PIN / Manual"', async () => {
    const { svc } = build([]);
    const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
    const daAntiga = r.timeline.find((t: any) => t.idVisitanteRegistro === 250 && t.evento === 'entrada');
    expect(daAntiga.metodoLabel).toBe('Portaria virtual');
    const daAtual = r.timeline.find((t: any) => t.idVisitanteRegistro === 300 && t.evento === 'entrada');
    expect(daAtual.metodoLabel).toBe('Morador');
  });

  it('falha ao acionar não é entrada', async () => {
    const { svc } = build([
      { id: 2, evento: 'falha_acionamento', face_id: 'interfone:pedido:9', timestamp: new Date('2026-11-25T10:00:00Z'), id_device: 3, id_pessoa: 7, tipo_pessoa: 'visitante', nome_pessoa: 'Rodrigo' },
    ]);
    const r: any = await svc.detalhes(300, { id_condominio: 1 } as any);
    expect(r.timeline.find((t: any) => t.timestamp === '2026-11-25T10:00:00.000Z').evento).toBe('negado');
  });
});
