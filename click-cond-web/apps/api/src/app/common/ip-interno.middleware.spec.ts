import { filtroIpInterno, ipPermitido, rotaInterna } from './ip-interno.middleware';

describe('filtro de IP das rotas internas (segurança 11/12, A5/P9)', () => {
  function chamar(env: Record<string, string>, url: string, ip: string) {
    const res: any = { status: jest.fn(() => res), end: jest.fn() };
    const next = jest.fn();
    filtroIpInterno(env as any)({ originalUrl: url, ip, method: 'POST' }, res, next);
    return { passou: next.mock.calls.length === 1, res };
  }

  it('sem VOZ_IPS_PERMITIDOS não filtra (não derruba produção)', () => {
    expect(chamar({}, '/api/interno/interfone/chamadas/1/ia/contexto', '9.9.9.9').passou).toBe(true);
  });

  it('sem a env, registra o IP visto na rota interna no máximo 1 vez por hora por IP (para o dono configurar)', () => {
    const { Logger } = require('@nestjs/common');
    const spy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const agora = jest.spyOn(Date, 'now').mockReturnValue(1_000_000_000);
    chamar({}, '/api/interno/interfone/x', '77.7.7.7');
    chamar({}, '/api/facial/internal/sync/x', '77.7.7.7');
    chamar({}, '/api/interfone/x', '88.8.8.8');
    const vistos = () => spy.mock.calls.filter((c: any[]) => String(c[0]).includes('77.7.7.7')).length;
    expect(vistos()).toBe(1);
    expect(spy.mock.calls.some((c: any[]) => String(c[0]).includes('88.8.8.8'))).toBe(false);
    agora.mockReturnValue(1_000_000_000 + 59 * 60_000);
    chamar({}, '/api/interno/interfone/x', '77.7.7.7');
    expect(vistos()).toBe(1);
    agora.mockReturnValue(1_000_000_000 + 61 * 60_000);
    chamar({}, '/api/interno/interfone/x', '77.7.7.7');
    expect(vistos()).toBe(2);
    spy.mockRestore();
    agora.mockRestore();
  });

  it('com a env, só o IP listado chega em /api/interno e /api/facial/internal', () => {
    const env = { VOZ_IPS_PERMITIDOS: '54.1.2.3, 10.0.0.0/16' };
    expect(chamar(env, '/api/interno/interfone/x', '54.1.2.3').passou).toBe(true);
    expect(chamar(env, '/api/interno/interfone/x', '::ffff:54.1.2.3').passou).toBe(true);
    expect(chamar(env, '/api/facial/internal/sync/visitante/1', '10.0.200.7').passou).toBe(true);
    const fora = chamar(env, '/api/interno/interfone/x', '9.9.9.9');
    expect(fora.passou).toBe(false);
    expect(fora.res.status).toHaveBeenCalledWith(404);
    expect(chamar(env, '/api/facial/internal/resync-condominio/1', '10.1.0.1').passou).toBe(false);
  });

  it('as outras rotas não são afetadas', () => {
    const env = { VOZ_IPS_PERMITIDOS: '54.1.2.3' };
    expect(chamar(env, '/api/interfone/chamadas/1/abrir', '9.9.9.9').passou).toBe(true);
    expect(chamar(env, '/api/facial/webhook/tok', '9.9.9.9').passou).toBe(true);
    expect(rotaInterna('/api/facial/internalx')).toBe(false);
  });

  it('CIDR e IP exato', () => {
    expect(ipPermitido('192.168.1.10', '192.168.1.0/24')).toBe(true);
    expect(ipPermitido('192.168.2.10', '192.168.1.0/24')).toBe(false);
    expect(ipPermitido('1.2.3.4', 'lixo/99, 1.2.3.4')).toBe(true);
  });
});
