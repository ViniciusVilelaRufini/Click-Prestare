import {
  blocosDoResumo,
  centralDoPainel,
  haQuanto,
  iniciaisDe,
  quandoComHaQuanto,
  rotuloEstado,
  rotuloEvento,
  seloDoResumo,
  tomDoGrupo,
  tomDoResumo,
} from './dispositivos.util';
import type { DispositivoPainel } from './dashboard.service';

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

  const disp = (estado: DispositivoPainel['estado']): Pick<DispositivoPainel, 'estado'> => ({ estado });

  it('"há X" relativo: agora, minutos, horas; nunca sem data', () => {
    expect(haQuanto('2026-12-01T17:59:40.000Z', AGORA)).toBe('agora');
    expect(haQuanto('2026-12-01T17:57:00.000Z', AGORA)).toBe('há 3 min');
    expect(haQuanto('2026-12-01T15:30:00.000Z', AGORA)).toBe('há 2 h 30 min');
    expect(haQuanto(null, AGORA)).toBe('nunca');
    expect(haQuanto('lixo', AGORA)).toBe('nunca');
  });

  it('tom de um grupo: verde todos online; vermelho com offline ou nenhum online; âmbar com sem sinal; neutro vazio', () => {
    expect(tomDoGrupo([disp('online'), disp('online')])).toBe('ok');
    expect(tomDoGrupo([disp('online'), disp('offline')])).toBe('danger');
    expect(tomDoGrupo([disp('sem_sinal')])).toBe('danger');
    expect(tomDoGrupo([disp('online'), disp('sem_sinal')])).toBe('warn');
    // Desativado não conta.
    expect(tomDoGrupo([disp('online'), disp('desativado')])).toBe('ok');
    expect(tomDoGrupo([disp('desativado')])).toBeNull();
    expect(tomDoGrupo([])).toBeNull();
  });

  it('blocos do resumo: faciais e antenas online x/y (só ativos), interfone conectado x/y', () => {
    const b = blocosDoResumo({
      faciais: [disp('online'), disp('offline'), disp('desativado')] as DispositivoPainel[],
      antenas: [] as DispositivoPainel[],
      interfone: {
        moduloAtivo: true,
        faciais: [
          { id: 1, nome: 'A', conectado: true, conectadoEm: null },
          { id: 2, nome: 'B', conectado: true, conectadoEm: null },
        ],
        central: { estado: 'ok', ultimoEm: null },
        portariaVirtual: { ativa: true },
      },
    });
    expect(b).toEqual([
      { chave: 'faciais', rotulo: 'Faciais online', valor: 1, total: 2, tom: 'danger' },
      { chave: 'antenas', rotulo: 'Antenas online', valor: 0, total: 0, tom: null },
      { chave: 'interfone', rotulo: 'Interfone conectado', valor: 2, total: 2, tom: 'ok' },
    ]);
    const desligado = blocosDoResumo({
      faciais: [], antenas: [],
      interfone: { moduloAtivo: false, faciais: [], central: { estado: 'desconhecido', ultimoEm: null }, portariaVirtual: { ativa: false } },
    });
    expect(desligado[2]).toEqual({ chave: 'interfone', rotulo: 'Interfone conectado', valor: 0, total: 0, tom: null });
    const meio = blocosDoResumo({
      faciais: [], antenas: [],
      interfone: {
        moduloAtivo: true,
        faciais: [{ id: 1, nome: 'A', conectado: true, conectadoEm: null }, { id: 2, nome: 'B', conectado: false, conectadoEm: null }],
        central: { estado: 'ok', ultimoEm: null }, portariaVirtual: { ativa: false },
      },
    });
    expect(meio[2].tom).toBe('danger');
  });

  it('central de voz: ok com o "há X"; sem sinal > 2 min vermelho; sem informação neutro; API antiga sem estado', () => {
    expect(centralDoPainel({ estado: 'ok', ultimoEm: '2026-12-01T17:59:30.000Z' }, AGORA))
      .toEqual({ rotulo: 'Conectada', detalhe: 'Último sinal agora', tom: 'ok' });
    expect(centralDoPainel({ estado: 'sem_sinal', ultimoEm: '2026-12-01T17:50:00.000Z' }, AGORA))
      .toEqual({ rotulo: 'Sem sinal', detalhe: 'Sem sinal há 10 min', tom: 'danger' });
    expect(centralDoPainel({ estado: 'desconhecido', ultimoEm: null }, AGORA))
      .toEqual({ rotulo: 'Sem informação', detalhe: 'Nenhum sinal recebido da central', tom: null });
    expect(centralDoPainel({ monitorada: false } as any, AGORA).rotulo).toBe('Sem informação');
    expect(centralDoPainel(undefined as any, AGORA).rotulo).toBe('Sem informação');
  });

  it('iniciais do avatar', () => {
    expect(iniciaisDe('Vinicius Vilela Rufini')).toBe('VR');
    expect(iniciaisDe('ana')).toBe('A');
    expect(iniciaisDe(null)).toBe('?');
  });
});
