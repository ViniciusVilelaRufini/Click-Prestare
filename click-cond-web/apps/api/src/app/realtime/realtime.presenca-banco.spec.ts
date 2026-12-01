import { JwtService } from '@nestjs/jwt';
import { RealtimeGateway } from './realtime.gateway';
import { PresencaRedis } from './presenca-redis';

/**
 * Redis caído (frente INFRA, 30/11): a presença do Redis vira "desconhecido" (não "ninguém online") e o
 * gateway consulta o batimento dos porteiros no banco (estado_compartilhado), que cada réplica grava para
 * as salas vigiadas com socket local.
 */
describe('RealtimeGateway — presença pelo banco quando o Redis não responde', () => {
  const jwt = new JwtService({ secret: 'test' });

  function delegateFalso() {
    const linhas = new Map<string, any>();
    const casa = (l: any, where: any) => {
      if (typeof where.chave === 'string' && l.chave !== where.chave) return false;
      if (typeof where.chave === 'object' && where.chave?.startsWith !== undefined && !l.chave.startsWith(where.chave.startsWith)) return false;
      if (where.expira_em?.gt && !(l.expira_em > where.expira_em.gt)) return false;
      if (where.expira_em?.lte && !(l.expira_em <= where.expira_em.lte)) return false;
      return true;
    };
    return {
      linhas,
      upsert: async ({ where, create, update }: any) => {
        const atual = linhas.get(where.chave);
        linhas.set(where.chave, atual ? { ...atual, ...update } : { ...create });
      },
      findUnique: async ({ where }: any) => linhas.get(where.chave) ?? null,
      findMany: async ({ where }: any) => [...linhas.values()].filter((l) => casa(l, where)),
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (const l of [...linhas.values()]) if (casa(l, where)) (linhas.delete(l.chave), count++);
        return { count };
      },
    };
  }

  function servidor() {
    const rooms = new Map<string, Set<string>>();
    return { rooms, of: jest.fn(() => ({ adapter: { rooms } })), to: jest.fn(() => ({ emit: jest.fn() })) };
  }

  function gateway(prisma: any, server = servidor()) {
    const gw = new RealtimeGateway(jwt, { get: jest.fn() } as any, prisma);
    (gw as any).logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
    (gw as any).server = server;
    return { gw, server };
  }

  /** Cliente Redis fora do ar (a presença responde null = desconhecido). */
  const redisFora = { isReady: false, zAdd: jest.fn(), zRem: jest.fn(), zRangeByScore: jest.fn(), pExpire: jest.fn() };

  it('PresencaRedis: com o Redis fora, consulta responde "desconhecido" (redisDisponivel false)', async () => {
    const p = new PresencaRedis(redisFora as any);
    (p as any).logger = { warn: jest.fn(), log: jest.fn() };
    await expect(p.outrasReplicasNaSala('portaria:7')).resolves.toBe(false);
    expect(p.redisDisponivel).toBe(false);
  });

  it('porteiro na réplica A + Redis fora: a réplica B acha o porteiro pelo batimento no banco', async () => {
    const d = delegateFalso();
    const prisma = { isConnected: true, estado_Compartilhado: d };
    const a = gateway(prisma);
    const b = gateway(prisma);
    (a.gw as any).idReplica = 'replica-a';
    (b.gw as any).idReplica = 'replica-b';
    a.server.rooms.set('portaria:7', new Set(['s1']));
    await a.gw.batimentoNoBanco();
    const presenca = new PresencaRedis(redisFora as any);
    (presenca as any).logger = { warn: jest.fn(), log: jest.fn() };
    (b.gw as any).presenca = presenca;
    await expect(b.gw.porteirosOnline(7)).resolves.toBe(true);
    await expect(b.gw.porteirosOnline(70)).resolves.toBe(false);
    // A própria réplica não conta como "outra" no banco.
    (a.gw as any).presenca = presenca;
    a.server.rooms.clear();
    await expect(a.gw.porteirosOnline(7)).resolves.toBe(false);
  });

  it('sala esvaziada: o batimento seguinte apaga a linha da réplica', async () => {
    const d = delegateFalso();
    const { gw, server } = gateway({ isConnected: true, estado_Compartilhado: d });
    server.rooms.set('central', new Set(['s1']));
    server.rooms.set('condominio:7', new Set(['s1'])); // não vigiada: não vai ao banco
    // Sala do porteiro: vigiada (facial direcionado a porteiros escolhidos decide a salvaguarda por ela).
    server.rooms.set('porteiro:3', new Set(['s1']));
    await gw.batimentoNoBanco();
    expect([...d.linhas.keys()].filter((k) => k.startsWith('rt:presenca:central:'))).toHaveLength(1);
    expect([...d.linhas.keys()].filter((k) => k.startsWith('rt:presenca:porteiro:3:'))).toHaveLength(1);
    expect([...d.linhas.keys()].some((k) => k.includes('condominio:7'))).toBe(false);
    server.rooms.delete('central');
    server.rooms.delete('porteiro:3');
    await gw.batimentoNoBanco();
    expect([...d.linhas.keys()].filter((k) => k.startsWith('rt:presenca:'))).toHaveLength(0);
  });

  it('Redis respondendo "ninguém": confia no Redis (não consulta o banco)', async () => {
    const d = delegateFalso();
    const findMany = jest.spyOn(d, 'findMany');
    const { gw } = gateway({ isConnected: true, estado_Compartilhado: d });
    (gw as any).presenca = { outrasReplicasNaSala: jest.fn(async () => false), redisDisponivel: true, anunciar: jest.fn() };
    await expect(gw.porteirosOnline(7)).resolves.toBe(false);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('banco também fora: false, sem lançar', async () => {
    const quebrado = { isConnected: true, estado_Compartilhado: { findMany: async () => { throw new Error('fora'); } } };
    const { gw } = gateway(quebrado);
    (gw as any).presenca = { outrasReplicasNaSala: jest.fn(async () => false), redisDisponivel: false, anunciar: jest.fn() };
    await expect(gw.porteirosOnline(7)).resolves.toBe(false);
  });
});
