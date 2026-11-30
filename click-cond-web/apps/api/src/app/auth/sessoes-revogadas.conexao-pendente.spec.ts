import { SessoesRevogadasService, chaveSessaoRevogada } from './sessoes-revogadas.service';

/**
 * Revisão final A2: com REDIS_URL e o Redis fora, `estaRevogada` esperava a conexão pendente (até 5 s) e,
 * como roda em toda requisição autenticada, o console inteiro travava até 5 s a cada nova tentativa. Enquanto
 * a conexão não concluiu, a conferência responde pela memória na hora.
 */
let liberarConexao: () => void = () => undefined;
const clienteFalso = {
  isReady: false,
  dados: new Map<string, string>(),
  on: jest.fn(),
  connect: jest.fn(
    () =>
      new Promise<void>((res) => {
        liberarConexao = () => {
          clienteFalso.isReady = true;
          res();
        };
      }),
  ),
  set: jest.fn(async (k: string, v: string) => {
    clienteFalso.dados.set(k, v);
    return 'OK';
  }),
  exists: jest.fn(async (k: string) => (clienteFalso.dados.has(k) ? 1 : 0)),
  destroy: jest.fn(),
};
jest.mock('redis', () => ({ createClient: jest.fn(() => clienteFalso) }));

describe('SessoesRevogadasService — conexão com o Redis pendente', () => {
  const urlOriginal = process.env['REDIS_URL'];
  beforeEach(() => {
    process.env['REDIS_URL'] = 'redis://falso:6379';
    clienteFalso.isReady = false;
    clienteFalso.dados.clear();
  });
  afterAll(() => {
    if (urlOriginal === undefined) delete process.env['REDIS_URL'];
    else process.env['REDIS_URL'] = urlOriginal;
  });

  /** Resolve dentro de alguns giros de microtarefa (sem relógio andar)? */
  async function respondeNaHora<T>(p: Promise<T>): Promise<{ ok: boolean; valor?: T }> {
    let r: { ok: boolean; valor?: T } = { ok: false };
    void p.then((valor) => (r = { ok: true, valor }));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    return r;
  }

  it('estaRevogada não espera a conexão: responde pela memória na hora', async () => {
    const s = new SessoesRevogadasService();
    const r1 = await respondeNaHora(s.estaRevogada('outra'));
    expect(r1).toEqual({ ok: true, valor: false });
    expect(clienteFalso.connect).toHaveBeenCalled();

    // revogar pode aguardar a conexão, mas grava na memória antes: a conferência já recusa nesta réplica
    void s.revogar('abc', Math.floor(Date.now() / 1000) + 1800);
    const r2 = await respondeNaHora(s.estaRevogada('abc'));
    expect(r2).toEqual({ ok: true, valor: true });
  });

  it('conectou: a conferência passa a olhar o Redis (vale entre réplicas)', async () => {
    const s = new SessoesRevogadasService();
    await respondeNaHora(s.estaRevogada('x'));
    liberarConexao();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    clienteFalso.dados.set(chaveSessaoRevogada('de-outra-replica'), '1');
    expect(await s.estaRevogada('de-outra-replica')).toBe(true);
  });
});
