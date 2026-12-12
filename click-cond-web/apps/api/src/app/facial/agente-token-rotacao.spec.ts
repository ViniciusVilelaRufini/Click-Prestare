import { FacialService } from './facial.service';
import { AgentController } from './agent.controller';

/**
 * Rotação automática do agent_token (11/12, decisão do dono):
 *  - a cada 30 dias o poll de um agente que declara `rotacao_token` gera token novo
 *    e devolve `novo_token`; o anterior segue aceito por 24 h;
 *  - enquanto o agente usa o anterior, cada poll devolve `novo_token` de novo;
 *  - ao ver o novo em uso, a API zera o anterior;
 *  - agente antigo (sem a capacidade) nunca é rotacionado.
 */
const DIA = 24 * 60 * 60 * 1000;

function build(cond: any) {
  const prisma: any = {
    condominios: {
      findUnique: jest.fn(async () => cond),
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.agent_token !== undefined) return where.agent_token === cond.agent_token && where.ativo === 1 ? { id: 10 } : null;
        if (where.agent_token_anterior !== undefined) {
          const ok =
            where.agent_token_anterior === cond.agent_token_anterior &&
            cond.agent_token_trocado_em &&
            cond.agent_token_trocado_em.getTime() > where.agent_token_trocado_em.gt.getTime();
          return ok ? { id: 10 } : null;
        }
        return null;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.agent_token !== undefined && where.agent_token !== cond.agent_token) return { count: 0 };
        Object.assign(cond, data);
        return { count: 1 };
      }),
    },
    facial_Devices: { findFirst: jest.fn(async () => null) },
  };
  const svc = new FacialService(
    prisma, null as any, null as any, null as any, null as any,
    null as any, null as any, null as any, null as any, null as any,
  );
  return { svc, prisma };
}

describe('FacialService — rotação do agent_token', () => {
  const agora = new Date('2026-12-11T12:00:00Z');

  it('sem data de troca: só marca o início da contagem, não rotaciona', async () => {
    const cond: any = { agent_token: 'A'.repeat(64), agent_token_anterior: null, agent_token_trocado_em: null };
    const { svc } = build(cond);
    await expect(svc.rotacaoDoToken(10, 'A'.repeat(64), agora)).resolves.toBeNull();
    expect(cond.agent_token).toBe('A'.repeat(64));
    expect(cond.agent_token_trocado_em).toEqual(agora);
  });

  it('menos de 30 dias: não rotaciona', async () => {
    const cond: any = { agent_token: 'A'.repeat(64), agent_token_anterior: null, agent_token_trocado_em: new Date(agora.getTime() - 29 * DIA) };
    const { svc } = build(cond);
    await expect(svc.rotacaoDoToken(10, 'A'.repeat(64), agora)).resolves.toBeNull();
    expect(cond.agent_token).toBe('A'.repeat(64));
  });

  it('30 dias: gera token novo, guarda o anterior e devolve o novo', async () => {
    const cond: any = { agent_token: 'A'.repeat(64), agent_token_anterior: null, agent_token_trocado_em: new Date(agora.getTime() - 30 * DIA) };
    const { svc } = build(cond);
    const novo = await svc.rotacaoDoToken(10, 'A'.repeat(64), agora);
    expect(novo).toMatch(/^[0-9a-f]{64}$/);
    expect(cond.agent_token).toBe(novo);
    expect(cond.agent_token_anterior).toBe('A'.repeat(64));
    expect(cond.agent_token_trocado_em).toEqual(agora);
  });

  it('agente ainda no anterior: recebe o novo de novo; ao usar o novo, o anterior é zerado', async () => {
    const cond: any = { agent_token: 'B'.repeat(64), agent_token_anterior: 'A'.repeat(64), agent_token_trocado_em: agora };
    const { svc } = build(cond);
    await expect(svc.rotacaoDoToken(10, 'A'.repeat(64), agora)).resolves.toBe('B'.repeat(64));
    await expect(svc.rotacaoDoToken(10, 'B'.repeat(64), agora)).resolves.toBeNull();
    expect(cond.agent_token_anterior).toBeNull();
    expect(cond.agent_token).toBe('B'.repeat(64));
  });

  it('resolveAgente aceita o anterior por 24 h e recusa depois', async () => {
    const cond: any = { agent_token: 'B'.repeat(64), agent_token_anterior: 'A'.repeat(64), agent_token_trocado_em: new Date(Date.now() - 23 * 60 * 60 * 1000) };
    const { svc } = build(cond);
    await expect(svc.resolveAgente('A'.repeat(64))).resolves.toEqual({ idCondominio: 10, tokenAnterior: true });
    cond.agent_token_trocado_em = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await expect(svc.resolveAgente('A'.repeat(64))).rejects.toThrow();
  });
});

describe('GET condo/:token/poll — novo_token', () => {
  function montar(rotacao: jest.Mock) {
    const service: any = {
      resolveAgente: jest.fn(async () => ({ idCondominio: 7 })),
      getActiveDevices: jest.fn(async () => []),
      syncAllForCondominio: jest.fn(),
      rotacaoDoToken: rotacao,
    };
    const bridge: any = {
      marcarAgenteSemGuarita: jest.fn(async () => undefined),
      reconectando: jest.fn(async () => new Set()),
      pollVarios: jest.fn(async () => new Map()),
      pollIntervalMs: 2000,
      consumirPedidoDeAtualizacao: jest.fn(async () => false),
    };
    const descoberta: any = { consumirPedido: jest.fn(async () => false) };
    return new (AgentController as any)(service, bridge, {} as any, descoberta);
  }

  it('agente antigo (sem rotacao_token): nunca consulta a rotação nem recebe novo_token', async () => {
    const rot = jest.fn(async () => 'N'.repeat(64));
    const ctrl = montar(rot);
    const r = await ctrl.condoPoll('A'.repeat(64), 'guarita');
    expect(rot).not.toHaveBeenCalled();
    expect(r.novo_token).toBeUndefined();
  });

  it('agente com rotacao_token: recebe novo_token quando há um', async () => {
    const rot = jest.fn(async () => 'N'.repeat(64));
    const ctrl = montar(rot);
    const r = await ctrl.condoPoll('A'.repeat(64), 'guarita,rotacao_token');
    expect(rot).toHaveBeenCalledWith(7, 'A'.repeat(64));
    expect(r.novo_token).toBe('N'.repeat(64));
  });

  it('falha na rotação não derruba o poll', async () => {
    const rot = jest.fn(async () => {
      throw new Error('banco');
    });
    const ctrl = montar(rot);
    const r = await ctrl.condoPoll('A'.repeat(64), 'rotacao_token');
    expect(r.novo_token).toBeUndefined();
    expect(r.devices).toEqual([]);
  });
});
