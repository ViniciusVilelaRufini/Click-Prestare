import { SessoesRevogadasService, chaveSessaoRevogada } from './sessoes-revogadas.service';

/**
 * O "Sair" do console só apagava o localStorage: o mesmo JWT seguia valendo por 24 h em qualquer lugar onde
 * tivesse sido copiado (outra aba, outro PC). A revogação guarda o `sid` da sessão até o token vencer.
 */
describe('SessoesRevogadasService', () => {
  const AGORA_MS = Date.parse('2026-11-30T12:00:00Z');
  const agoraSeg = Math.floor(AGORA_MS / 1000);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(AGORA_MS);
  });
  afterEach(() => jest.useRealTimers());

  function redisFalso() {
    const dados = new Map<string, string>();
    return {
      dados,
      isReady: true,
      set: jest.fn(async (k: string, v: string) => {
        dados.set(k, v);
        return 'OK';
      }),
      exists: jest.fn(async (k: string) => (dados.has(k) ? 1 : 0)),
    };
  }

  describe('sem Redis (memória do processo)', () => {
    it('revogar + estaRevogada → true; outro sid segue valendo', async () => {
      const s = new SessoesRevogadasService(null);
      await s.revogar('sid-1', agoraSeg + 3600);
      expect(await s.estaRevogada('sid-1')).toBe(true);
      expect(await s.estaRevogada('sid-2')).toBe(false);
    });

    it('a marca some quando o token venceria (exp)', async () => {
      const s = new SessoesRevogadasService(null);
      await s.revogar('sid-1', agoraSeg + 60);
      jest.setSystemTime(AGORA_MS + 61_000);
      expect(await s.estaRevogada('sid-1')).toBe(false);
    });

    it('token já vencido não precisa de marca', async () => {
      const s = new SessoesRevogadasService(null);
      await s.revogar('sid-1', agoraSeg - 5);
      expect(await s.estaRevogada('sid-1')).toBe(false);
    });

    it('sid vazio nunca é revogado', async () => {
      const s = new SessoesRevogadasService(null);
      await s.revogar('', agoraSeg + 60);
      expect(await s.estaRevogada('')).toBe(false);
    });
  });

  describe('com Redis', () => {
    it('grava sessao:revogada:<sid> com TTL = exp - agora', async () => {
      const redis = redisFalso();
      const s = new SessoesRevogadasService(redis as any);
      await s.revogar('abc', agoraSeg + 1800);
      expect(chaveSessaoRevogada('abc')).toBe('sessao:revogada:abc');
      expect(redis.set).toHaveBeenCalledWith('sessao:revogada:abc', '1', { expiration: { type: 'EX', value: 1800 } });
    });

    it('a outra réplica (outro objeto, mesmo Redis) enxerga a revogação', async () => {
      const redis = redisFalso();
      await new SessoesRevogadasService(redis as any).revogar('abc', agoraSeg + 1800);
      const outraReplica = new SessoesRevogadasService(redis as any);
      expect(await outraReplica.estaRevogada('abc')).toBe(true);
      expect(await outraReplica.estaRevogada('xyz')).toBe(false);
    });

    it('Redis com erro: estaRevogada não lança e a réplica que revogou segue recusando (memória)', async () => {
      const redis = redisFalso();
      redis.set.mockRejectedValueOnce(new Error('fora'));
      redis.exists.mockRejectedValue(new Error('fora'));
      const s = new SessoesRevogadasService(redis as any);
      (s as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
      await s.revogar('abc', agoraSeg + 1800);
      expect(await s.estaRevogada('abc')).toBe(true);
      expect(await s.estaRevogada('xyz')).toBe(false);
    });

    it('Redis reconectando (isReady false): nem tenta, usa a memória', async () => {
      const redis = { ...redisFalso(), isReady: false };
      const s = new SessoesRevogadasService(redis as any);
      await s.revogar('abc', agoraSeg + 1800);
      expect(redis.set).not.toHaveBeenCalled();
      expect(await s.estaRevogada('abc')).toBe(true);
      expect(redis.exists).not.toHaveBeenCalled();
    });
  });
});
