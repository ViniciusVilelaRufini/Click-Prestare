import { EstadoCompartilhado, limparEstadoEmMemoria } from '../common/estado-compartilhado';
import { adquirirJanela, contarComIntervalo, donoDaReserva, liberarReservas, renovarJanela, reservarChamada } from './estado-interfone';

/** Delegate Prisma falso de `estado_Compartilhado` (a mesma semântica do spec do EstadoCompartilhado). */
function delegateFalso() {
  const linhas = new Map<string, any>();
  const casa = (l: any, where: any) => {
    if (typeof where.chave === 'string' && l.chave !== where.chave) return false;
    if (typeof where.chave === 'object' && where.chave?.startsWith !== undefined && !l.chave.startsWith(where.chave.startsWith)) return false;
    if (typeof where.valor === 'string' && l.valor !== where.valor) return false;
    if (where.expira_em?.lte && !(l.expira_em <= where.expira_em.lte)) return false;
    if (where.expira_em?.gt && !(l.expira_em > where.expira_em.gt)) return false;
    return true;
  };
  return {
    upsert: async ({ where, create, update }: any) => {
      const atual = linhas.get(where.chave);
      linhas.set(where.chave, atual ? { ...atual, ...update } : { ...create });
    },
    findUnique: async ({ where }: any) => linhas.get(where.chave) ?? null,
    findMany: async ({ where }: any) => [...linhas.values()].filter((l) => casa(l, where)),
    create: async ({ data }: any) => {
      if (linhas.has(data.chave)) throw Object.assign(new Error('dup'), { code: 'P2002' });
      linhas.set(data.chave, { ...data });
    },
    deleteMany: async ({ where }: any) => {
      let count = 0;
      for (const l of [...linhas.values()]) if (casa(l, where)) (linhas.delete(l.chave), count++);
      return { count };
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const l of linhas.values()) if (casa(l, where)) (Object.assign(l, data), count++);
      return { count };
    },
  };
}

const AGORA = 1_800_000_000_000;

describe.each([
  ['banco (duas instâncias, mesma tabela)', () => {
    const d = delegateFalso();
    return [new EstadoCompartilhado({ isConnected: true, estado_Compartilhado: d }), new EstadoCompartilhado({ isConnected: true, estado_Compartilhado: d })];
  }],
  ['memória (uma instância)', () => {
    const e = new EstadoCompartilhado({ isConnected: false });
    return [e, e];
  }],
])('estado do interfone — %s', (_nome, criar) => {
  beforeEach(() => limparEstadoEmMemoria());

  it('reserva: a outra instância não reserva para outra pessoa; a mesma pessoa renova', async () => {
    const [a, b] = criar();
    expect(await reservarChamada(a, 1, 'morador:7', 'chamando', AGORA, 15_000)).toBe(true);
    expect(await reservarChamada(b, 1, 'morador:8', 'chamando', AGORA + 1000, 15_000)).toBe(false);
    expect(await reservarChamada(b, 1, 'morador:7', 'chamando', AGORA + 1000, 15_000)).toBe(true);
    expect(await donoDaReserva(b, 1, 'chamando', AGORA + 2000)).toBe('morador:7');
  });

  it('reserva: rajada simultânea de duas pessoas → só uma ganha', async () => {
    const [a, b] = criar();
    const r = await Promise.all([
      reservarChamada(a, 2, 'morador:7', 'chamando', AGORA, 15_000),
      reservarChamada(b, 2, 'morador:8', 'chamando', AGORA, 15_000),
    ]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it('reserva: vale só no estado; vence no prazo (relógio de quem chama); libera por pessoa ou toda', async () => {
    const [a, b] = criar();
    expect(await reservarChamada(a, 3, 'morador:7', 'chamando', AGORA, 15_000)).toBe(true);
    expect(await reservarChamada(b, 3, 'portaria:3', 'portaria', AGORA, 15_000)).toBe(true);
    expect(await reservarChamada(b, 3, 'morador:8', 'chamando', AGORA + 15_001, 15_000)).toBe(true);
    await liberarReservas(a, 3, 'morador:7'); // não é mais dele: nada
    expect(await donoDaReserva(a, 3, 'chamando', AGORA + 15_002)).toBe('morador:8');
    expect(await reservarChamada(a, 3, 'portaria:4', 'portaria', AGORA, 15_000)).toBe(false);
    await liberarReservas(b, 3);
    expect(await donoDaReserva(a, 3, 'portaria', AGORA)).toBeNull();
    expect(await reservarChamada(a, 3, 'portaria:4', 'portaria', AGORA, 15_000)).toBe(true);
  });

  it('liberar uma chamada não mexe na reserva de outra com id que começa igual', async () => {
    const [a] = criar();
    await reservarChamada(a, 12, 'morador:7', 'chamando', AGORA, 15_000);
    await liberarReservas(a, 1);
    expect(await donoDaReserva(a, 12, 'chamando', AGORA)).toBe('morador:7');
  });

  it('janela: uma pega por vez entre instâncias; passa depois da janela; renovar segura de novo', async () => {
    const [a, b] = criar();
    expect(await adquirirJanela(a, 'ligar:x', AGORA, 5_000)).toBe(true);
    expect(await adquirirJanela(b, 'ligar:x', AGORA + 4_999, 5_000)).toBe(false);
    expect(await adquirirJanela(b, 'ligar:x', AGORA + 5_000, 5_000)).toBe(true);
    await renovarJanela(a, 'ligar:x', AGORA + 9_000, 5_000);
    expect(await adquirirJanela(b, 'ligar:x', AGORA + 10_000, 5_000)).toBe(false);
    const r = await Promise.all([adquirirJanela(a, 'ligar:y', AGORA, 5_000), adquirirJanela(b, 'ligar:y', AGORA, 5_000)]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it('contador com intervalo: aguarde entre usos, limite no máximo, somado entre instâncias', async () => {
    const [a, b] = criar();
    const op = { max: 3, intervaloMs: 5_000, ttlMs: 210_000 };
    expect(await contarComIntervalo(a, 'abrir:1', AGORA, op)).toBe('ok');
    expect(await contarComIntervalo(b, 'abrir:1', AGORA + 1_000, op)).toBe('aguarde');
    expect(await contarComIntervalo(b, 'abrir:1', AGORA + 5_000, op)).toBe('ok');
    expect(await contarComIntervalo(a, 'abrir:1', AGORA + 10_000, op)).toBe('ok');
    expect(await contarComIntervalo(b, 'abrir:1', AGORA + 20_000, op)).toBe('limite');
  });
});

describe('estado do interfone — banco com erro', () => {
  it('falha fechado: a reserva e a trava lançam (quem chama nega), nunca liberam', async () => {
    const quebrado: any = {
      isConnected: true,
      estado_Compartilhado: new Proxy({}, { get: () => async () => { throw new Error('banco fora'); } }),
    };
    const e = new EstadoCompartilhado(quebrado);
    await expect(reservarChamada(e, 1, 'morador:7', 'chamando', AGORA, 15_000)).rejects.toThrow('banco fora');
    await expect(adquirirJanela(e, 'x', AGORA, 5_000)).rejects.toThrow('banco fora');
    await expect(contarComIntervalo(e, 'y', AGORA, { max: 3, intervaloMs: 1, ttlMs: 1000 })).rejects.toThrow('banco fora');
  });
});

describe('pedido: criar em duas instâncias ao mesmo tempo', () => {
  it('a trava compartilhada faz a segunda esperar a primeira (e então ver o pendente)', async () => {
    const d = delegateFalso();
    const a = new EstadoCompartilhado({ isConnected: true, estado_Compartilhado: d });
    const b = new EstadoCompartilhado({ isConnected: true, estado_Compartilhado: d });
    const ordem: string[] = [];
    let liberar!: () => void;
    const primeira = (async () => {
      expect(await adquirirJanela(a, 'interfone:pedido:criando:5', Date.now(), 30_000)).toBe(true);
      ordem.push('a pegou');
      await new Promise<void>((r) => (liberar = r));
      await a.remover('interfone:pedido:criando:5');
      ordem.push('a soltou');
    })();
    await new Promise((r) => setImmediate(r));
    expect(await adquirirJanela(b, 'interfone:pedido:criando:5', Date.now(), 30_000)).toBe(false);
    liberar();
    await primeira;
    expect(await adquirirJanela(b, 'interfone:pedido:criando:5', Date.now(), 30_000)).toBe(true);
    expect(ordem).toEqual(['a pegou', 'a soltou']);
  });
});
