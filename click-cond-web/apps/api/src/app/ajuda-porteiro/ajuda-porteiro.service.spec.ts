import { ForbiddenException } from '@nestjs/common';
import { AjudaPorteiroController } from './ajuda-porteiro.controller';
import { AjudaPorteiroService } from './ajuda-porteiro.service';

const AGORA = new Date('2026-12-27T21:00:00Z');
const porteiro = { sub: 9, nome: 'Ana', tipo_sub: 'funcionario_portaria', id_condominio: 5 } as any;

function montar(p: Record<string, any> = {}, ia?: any) {
  const vazio = () => ({ findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null), count: jest.fn(async () => 0), groupBy: jest.fn(async () => []) });
  const prisma: any = {
    // Sem estado_Compartilhado: o EstadoCompartilhado usa a memória do processo.
    isConnected: true,
    ...Object.fromEntries(
      ['pessoas', 'visitas', 'acessos_Facial', 'users', 'prestadores_servico', 'encomendas', 'ocorrencias', 'facial_Devices', 'agente_Dispositivos_Estado', 'condominios']
        .map((m) => [m, { ...vazio(), ...(p[m] ?? {}) }]),
    ),
    turno_Passagens: p['turno_Passagens'],
  };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  return { prisma, auditoria, s: new AjudaPorteiroService(prisma, auditoria as any, ia) };
}

describe('AjudaPorteiroService', () => {
  const antes = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (antes === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = antes;
  });

  it('resumo: pessoa de outro condomínio não devolve nada', async () => {
    const { s, prisma } = montar();
    expect(await s.resumoVisitante(5, 77, AGORA)).toBeNull();
    expect(prisma.pessoas.findFirst.mock.calls[0][0].where).toEqual({ id: 77, id_condominio: 5 });
    expect(prisma.visitas.findMany).not.toHaveBeenCalled();
  });

  it('não saiu: "dentro desde" é a entrada mais nova, e o Visto esconde só essa entrada', async () => {
    let entradaFacial = new Date('2026-12-27T12:00:00Z');
    const { s } = montar({
      visitas: {
        findMany: jest.fn(async (q: any) => (q.where.OR ? [{ id: 7, data_entrada: new Date('2026-12-26T12:00:00Z'), data_hora_termino: new Date('2026-12-27T20:00:00Z'), is_prestador: 0, pessoa: { nome: 'Beto' }, apartamento: { apto: '302', bloco: null } }] : [])),
      },
      acessos_Facial: { groupBy: jest.fn(async () => [{ id_visita: 7, _max: { timestamp: entradaFacial } }]) },
    });
    const [a] = await s.avisos(5, AGORA);
    expect(a.desde).toBe('2026-12-27T12:00:00.000Z');
    await s.marcarVisto(5, a.chave);
    expect(await s.avisos(5, AGORA)).toEqual([]);
    entradaFacial = new Date('2026-12-27T19:00:00Z');
    expect(await s.avisos(5, AGORA)).toHaveLength(1);
    await expect(s.marcarVisto(5, 'x:1')).rejects.toThrow('Aviso inválido');
  });

  it('não saiu: condomínio que não registra saída nenhuma não recebe o aviso', async () => {
    const aberta = { id: 7, data_entrada: new Date('2026-12-26T12:00:00Z'), data_hora_termino: null, is_prestador: 1, pessoa: { nome: 'Beto' }, apartamento: null };
    const avisos = async (entradas: number, saidas: number) => {
      const { s, prisma } = montar({
        visitas: {
          findMany: jest.fn(async (q: any) => (q.where.OR ? [aberta] : [])),
          count: jest.fn(async (q: any) => (q.where.data_saida ? saidas : entradas)),
        },
      });
      const r = await s.avisos(5, AGORA);
      for (const [q] of prisma.visitas.count.mock.calls) expect(q.where.id_condominio).toBe(5);
      return r.filter((a) => a.tipo === 'nao_saiu').length;
    };
    expect(await avisos(40, 0)).toBe(0); // 40 entradas em 30 dias e nenhuma saída: ninguém dá baixa ali
    expect(await avisos(40, 1)).toBe(1);
    expect(await avisos(2, 0)).toBe(1); // pouco movimento não prova nada: na dúvida, avisa
  });

  it('negadas: depois do Visto só contam as novas; LPR fica fora', async () => {
    let linhas = [1, 2, 3, 4, 5].map((m) => ({ id_device: 3, timestamp: new Date(Date.now() - m * 60_000), dispositivo: { nome: 'Portão' } }));
    const { s, prisma } = montar({ acessos_Facial: { findMany: jest.fn(async (q: any) => (q.where.evento === 'negado' ? linhas : [])) } });
    expect((await s.avisos(5))[0].chave).toBe('negadas:3');
    expect(prisma.acessos_Facial.findMany.mock.calls.find(([q]: any) => q.where.evento === 'negado')[0].where.dispositivo).toEqual({ tipo: { not: 'lpr' } });
    await s.marcarVisto(5, 'negadas:3');
    expect(await s.avisos(5)).toEqual([]);
    linhas = [...linhas, ...[1, 2, 3, 4, 5].map((n) => ({ ...linhas[0], timestamp: new Date(Date.now() + n) }))];
    expect((await s.avisos(5))[0].texto).toContain('5 acessos negados');
  });

  it('turno abre com a tabela de passagens ausente; gravar avisa que falhou', async () => {
    const semTabela = { findMany: jest.fn(async () => { throw Object.assign(new Error('x'), { code: 'P2021' }); }), create: jest.fn(async () => { throw Object.assign(new Error('x'), { code: 'P2021' }); }) };
    for (const turno_Passagens of [semTabela, undefined]) {
      const { s, auditoria } = montar({ turno_Passagens });
      expect((await s.turno(5, AGORA)).passagens).toEqual([]);
      await expect(s.passarTurno(5, porteiro, 'oi')).rejects.toThrow('Não foi possível gravar');
      expect(auditoria.registrar).not.toHaveBeenCalled();
    }
  });

  it('passar o turno grava o recado, o autor e o retrato feito no servidor', async () => {
    const create = jest.fn(async ({ data }: any) => ({ id: 1, criado_em: AGORA, ...data }));
    const { s, auditoria } = montar({ turno_Passagens: { findMany: jest.fn(async () => []), create }, encomendas: { count: jest.fn(async () => 4) } });
    const r = await s.passarTurno(5, porteiro, '  chave com o zelador ');
    expect(create.mock.calls[0][0].data).toMatchObject({ id_condominio: 5, id_funcionario: 9, nome: 'Ana', recado: 'chave com o zelador', numeros: { encomendas: 4 } });
    expect(r.resumo).toContain('4 encomendas aguardando');
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    await expect(s.passarTurno(5, porteiro, 'x'.repeat(1001))).rejects.toThrow('até 1000');
  });

  it('resumo por IA: número errado ou falha caem no texto do sistema; nomes não vão para a IA', async () => {
    const gerarCurto = jest.fn();
    const { s } = montar({ encomendas: { count: jest.fn(async () => 4) }, facial_Devices: { findMany: jest.fn(async (q: any) => (q.where.ativo ? [] : [{ id: 1, nome: 'Portão da Ana', tipo: 'facial', ativo: 1 }])) } }, { isConfigured: true, gerarCurto });
    gerarCurto.mockResolvedValueOnce('Há 4 encomendas aguardando e 1 aparelho fora do ar.');
    expect(await s.resumoTurno(5)).toEqual({ texto: 'Há 4 encomendas aguardando e 1 aparelho fora do ar.', ia: true });
    expect(gerarCurto.mock.calls[0][1]).not.toContain('Portão da Ana');
    gerarCurto.mockResolvedValueOnce('Há 9 encomendas aguardando na portaria.');
    expect((await s.resumoTurno(5)).ia).toBe(false);
    gerarCurto.mockRejectedValueOnce(new Error('fora'));
    const r = await s.resumoTurno(5);
    expect(r.ia).toBe(false);
    expect(r.texto).toContain('Portão da Ana');
  });
});

describe('AjudaPorteiroController', () => {
  it('só portaria e síndico do condomínio', async () => {
    const service = { avisos: jest.fn(async () => []) };
    const c = new AjudaPorteiroController(service as any);
    expect(() => c.avisos(5, { sub: 3, nome: 'Bia', id_condominio: 5, typeAccess: 'morador' } as any)).toThrow(ForbiddenException);
    expect(() => c.avisos(6, porteiro)).toThrow(ForbiddenException);
    await c.avisos(5, porteiro);
    expect(service.avisos).toHaveBeenCalledWith(5);
  });
});
