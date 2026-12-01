import { quandoComHaQuanto, rotuloEstado, rotuloEvento, seloDoResumo, tomDoResumo } from './dispositivos.util';

/** Cartão e painel "Dispositivos" do dashboard (01/12). */
describe('dispositivos.util', () => {
  const AGORA = new Date('2026-12-01T18:00:00.000Z'); // 15:00 em Brasília

  it('tom do cartão: vermelho com algum offline ou nenhum online; âmbar com algum sem sinal; neutro com todos online', () => {
    expect(tomDoResumo({ total: 5, online: 4, offline: 1, semSinal: 0 })).toBe('danger');
    expect(tomDoResumo({ total: 2, online: 0, offline: 0, semSinal: 2 })).toBe('danger');
    expect(tomDoResumo({ total: 5, online: 4, offline: 0, semSinal: 1 })).toBe('warn');
    expect(tomDoResumo({ total: 5, online: 5, offline: 0, semSinal: 0 })).toBeNull();
    expect(tomDoResumo({ total: 0, online: 0, offline: 0, semSinal: 0 })).toBeNull();
  });

  it('selo do cartão', () => {
    expect(seloDoResumo({ total: 5, online: 5, offline: 0, semSinal: 0 })).toEqual({ texto: 'todos online', tom: 'ok' });
    expect(seloDoResumo({ total: 5, online: 3, offline: 1, semSinal: 1 })).toEqual({ texto: '1 offline · 1 sem sinal', tom: 'danger' });
    expect(seloDoResumo({ total: 3, online: 1, offline: 0, semSinal: 2 })).toEqual({ texto: '2 sem sinal', tom: 'warn' });
    expect(seloDoResumo({ total: 0, online: 0, offline: 0, semSinal: 0 })).toEqual({ texto: 'nenhum cadastrado', tom: null });
  });

  it('rótulos de estado e de evento em pt-BR', () => {
    expect(rotuloEstado('online')).toBe('Online');
    expect(rotuloEstado('offline')).toBe('Offline');
    expect(rotuloEstado('sem_sinal')).toBe('Sem sinal');
    expect(rotuloEstado('desativado')).toBe('Desativado');
    expect(rotuloEvento('entrada')).toBe('Entrada');
    expect(rotuloEvento('saida')).toBe('Saída');
    expect(rotuloEvento('negado')).toBe('Negado');
    expect(rotuloEvento('acionado_manual')).toBe('Portão acionado');
    expect(rotuloEvento('outro')).toBe('outro');
  });

  it('hora em Brasília com "há X": hoje só a hora; outro dia com a data', () => {
    expect(quandoComHaQuanto('2026-12-01T17:57:00.000Z', AGORA)).toBe('14:57 · há 3 min');
    expect(quandoComHaQuanto('2026-12-01T17:59:50.000Z', AGORA)).toBe('14:59 · agora');
    expect(quandoComHaQuanto('2026-11-30T12:00:00.000Z', AGORA)).toBe('30/11 09:00 · há 1 d 6 h');
    expect(quandoComHaQuanto(null, AGORA)).toBe('nunca');
  });
});
