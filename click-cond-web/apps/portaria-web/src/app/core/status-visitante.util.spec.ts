import { seloPin, TOLERANCIA_JANELA_MS } from './status-visitante.util';

describe('seloPin', () => {
  const agora = new Date('2026-11-30T15:00:00Z').getTime();
  const iso = (ms: number) => new Date(ms).toISOString();

  it('sem PIN: null', () => {
    expect(seloPin({ temPinAtivo: false, codigo_acesso: null }, agora)).toBeNull();
  });

  it('PIN com término no futuro: ativo', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: iso(agora + 3600_000) }, agora)).toBe('ativo');
  });

  it('sem término (acesso contínuo): ativo', () => {
    expect(seloPin({ codigo_acesso: '123456', data_hora_termino: null }, agora)).toBe('ativo');
  });

  it('término vencido: "expirado" (não "Ativo (Protegido)" ao lado de "Janela expirada")', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: '2026-11-26T20:39:00Z' }, agora)).toBe('expirado');
  });

  it('dentro da tolerância do terminal ainda vale', () => {
    expect(seloPin({ temPinAtivo: true, data_hora_termino: iso(agora - TOLERANCIA_JANELA_MS + 60_000) }, agora)).toBe('ativo');
  });
});
