import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { InterfoneInternoController } from './interfone-interno.controller';
import {
  CHAVE_BATIMENTO_VOZ,
  SEM_SINAL_VOZ_MS,
  estadoCentralVoz,
  lerEstadoCentralVoz,
  registrarBatimentoVoz,
} from './batimento-voz';

/**
 * Central de voz monitorada (01/12): o batimento por minuto do serviço de voz grava a última vez no
 * EstadoCompartilhado (vale entre as instâncias) e o painel "Dispositivos" lê: ok, sem sinal (> 2 min) ou
 * desconhecido (nunca chegou / estado fora do ar).
 */
describe('batimento da central de voz', () => {
  const AGORA = Date.parse('2026-12-01T18:00:00.000Z');

  it('estadoCentralVoz: ok até 2 min; sem_sinal depois; desconhecido sem batimento', () => {
    expect(estadoCentralVoz(AGORA - 30_000, AGORA)).toEqual({ estado: 'ok', ultimoEm: '2026-12-01T17:59:30.000Z' });
    expect(estadoCentralVoz(AGORA - SEM_SINAL_VOZ_MS, AGORA).estado).toBe('ok');
    expect(estadoCentralVoz(AGORA - SEM_SINAL_VOZ_MS - 1, AGORA)).toEqual({ estado: 'sem_sinal', ultimoEm: '2026-12-01T17:57:59.999Z' });
    expect(estadoCentralVoz(null, AGORA)).toEqual({ estado: 'desconhecido', ultimoEm: null });
    expect(estadoCentralVoz(Number.NaN, AGORA)).toEqual({ estado: 'desconhecido', ultimoEm: null });
  });

  it('registra e lê pelo EstadoCompartilhado (mesma chave entre as instâncias)', async () => {
    const estado = new EstadoCompartilhado(null);
    expect(await lerEstadoCentralVoz(estado, AGORA)).toEqual({ estado: 'desconhecido', ultimoEm: null });
    await registrarBatimentoVoz(estado, AGORA - 10_000);
    expect((await estado.obter<{ em: number }>(CHAVE_BATIMENTO_VOZ))?.valor).toEqual({ em: AGORA - 10_000 });
    expect(await lerEstadoCentralVoz(estado, AGORA)).toEqual({ estado: 'ok', ultimoEm: '2026-12-01T17:59:50.000Z' });
    expect(await lerEstadoCentralVoz(estado, AGORA + 5 * 60_000)).toEqual({ estado: 'sem_sinal', ultimoEm: '2026-12-01T17:59:50.000Z' });
  });

  it('estado fora do ar na leitura: desconhecido (o painel não quebra)', async () => {
    const quebrado = { obter: jest.fn(async () => { throw new Error('db fora'); }) };
    expect(await lerEstadoCentralVoz(quebrado as any, AGORA)).toEqual({ estado: 'desconhecido', ultimoEm: null });
    expect(await lerEstadoCentralVoz(undefined, AGORA)).toEqual({ estado: 'desconhecido', ultimoEm: null });
  });

  describe('POST interno/interfone/voz/batimento', () => {
    const antes = process.env['VOZ_INTERNAL_TOKEN'];
    beforeEach(() => (process.env['VOZ_INTERNAL_TOKEN'] = 'tok'));
    afterAll(() => {
      if (antes === undefined) delete process.env['VOZ_INTERNAL_TOKEN'];
      else process.env['VOZ_INTERNAL_TOKEN'] = antes;
    });

    it('grava o batimento no estado compartilhado; sem token não grava', async () => {
      const estadoComp = new EstadoCompartilhado(null);
      const c = new InterfoneInternoController({ estadoComp } as any);
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        expect(() => c.batimento(undefined, {})).toThrow();
        expect(await estadoComp.obter(CHAVE_BATIMENTO_VOZ)).toBeNull();
        const antesMs = Date.now();
        expect(c.batimento('tok', { ativas: 0 })).toEqual({ ok: true });
        await new Promise((r) => setImmediate(r));
        const e = await estadoComp.obter<{ em: number }>(CHAVE_BATIMENTO_VOZ);
        expect(e?.valor.em).toBeGreaterThanOrEqual(antesMs);
      } finally {
        log.mockRestore();
      }
    });

    it('falha ao gravar não derruba o batimento (a métrica EMF já saiu)', async () => {
      const estadoComp = { definir: jest.fn(async () => { throw new Error('db fora'); }) };
      const c = new InterfoneInternoController({ estadoComp } as any);
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        expect(c.batimento('tok', {})).toEqual({ ok: true });
        await new Promise((r) => setImmediate(r));
        expect(estadoComp.definir).toHaveBeenCalledTimes(1);
      } finally {
        log.mockRestore();
        warn.mockRestore();
      }
    });
  });
});
