import { AgentBridgeService, sanitizarTelemetria } from './agent-bridge.service';

/** Telemetria do agente com os ajudantes de tela (forma B): entrada não confiável, montada campo a campo. */
describe('sanitizarTelemetria — tela.ajudantes', () => {
  const bom = { sessao: 2, usuario: 'porteiro', maquina: 'PORTARIA', livre: true, bloqueada: false, desde: '2026-12-16T12:00:00Z', versao: '2026.12.16' };

  it('sem tela: a chave não aparece (agente antigo)', () => {
    expect('tela' in sanitizarTelemetria({ versao: '1' })).toBe(false);
    expect('tela' in sanitizarTelemetria({ tela: 'x' })).toBe(false);
    expect('tela' in sanitizarTelemetria({ tela: { ajudantes: 5 } })).toBe(false);
  });

  it('ajudante válido passa só com os campos esperados', () => {
    const t = sanitizarTelemetria({ tela: { ajudantes: [{ ...bom, extra: 'lixo', token: 'segredo' }], outro: 1 } });
    expect(t.tela).toEqual({ ajudantes: [bom] });
  });

  it('desde e versao são truncados; ausentes viram null', () => {
    const t = sanitizarTelemetria({ tela: { ajudantes: [{ ...bom, desde: 'd'.repeat(100), versao: 'v'.repeat(100) }, { ...bom, sessao: 3, desde: 5, versao: undefined }] } });
    expect(t.tela!.ajudantes[0].desde).toHaveLength(40);
    expect(t.tela!.ajudantes[0].versao).toHaveLength(32);
    expect(t.tela!.ajudantes[1]).toMatchObject({ desde: null, versao: null });
  });

  it('descarta lixo: sessão fora de 0..65535, booleanos não estritos, nomes longos, vazios ou com controle', () => {
    const lixo = [
      null,
      'x',
      { ...bom, sessao: -1 },
      { ...bom, sessao: 65536 },
      { ...bom, sessao: 1.5 },
      { ...bom, sessao: '2' },
      { ...bom, livre: 1 },
      { ...bom, bloqueada: 'false' },
      { ...bom, usuario: 'u'.repeat(65) },
      { ...bom, maquina: 'm'.repeat(65) },
      { ...bom, maquina: '' },
      { ...bom, maquina: 'PC\nFALSO' },
      { ...bom, usuario: 'a\u0000b' },
      { ...bom, usuario: 7 },
    ];
    expect(sanitizarTelemetria({ tela: { ajudantes: lixo } }).tela).toEqual({ ajudantes: [] });
    expect(sanitizarTelemetria({ tela: { ajudantes: [{ ...bom, sessao: 0 }, { ...bom, sessao: 65535, usuario: '' }] } }).tela!.ajudantes).toHaveLength(2);
  });

  it('no máximo 8 ajudantes', () => {
    const muitos = Array.from({ length: 20 }, (_, i) => ({ ...bom, sessao: i + 1 }));
    expect(sanitizarTelemetria({ tela: { ajudantes: muitos } }).tela!.ajudantes.map((a) => a.sessao)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('setTelemetria guarda a tela sanitizada', async () => {
    const bridge = new AgentBridgeService();
    await bridge.setTelemetria(7, { versao: '1', tela: { ajudantes: [{ ...bom, segredo: 1 }] } });
    expect((await bridge.getTelemetria(7))!.tela).toEqual({ ajudantes: [bom] });
  });
});

describe('AgentBridgeService — capacidade tela', () => {
  it('grava e lê; sem poll recente → null', async () => {
    const bridge = new AgentBridgeService();
    await expect(bridge.agenteFalaTela(7)).resolves.toBeNull();
    await bridge.marcarCapacidadeTela(7, true);
    await expect(bridge.agenteFalaTela(7)).resolves.toBe(true);
    await bridge.marcarCapacidadeTela(7, false);
    await expect(bridge.agenteFalaTela(7)).resolves.toBe(false);
  });
});
