import { CLASSES_TOM, organizarAcoes, rotuloCurto, rotuloStatus, tomStatus, verboAcao, PROXIMOS_STATUS, STATUS_CARDS } from './delivery-status';

describe('delivery-status', () => {
  it('rotula em caixa de frase com acento', () => {
    expect(rotuloStatus('AGUARDANDO_AUTORIZACAO')).toBe('Aguardando morador');
    expect(rotuloStatus('CONCLUIDA')).toBe('Concluída');
    expect(rotuloStatus('RETIRADA_NA_PORTARIA')).toBe('Na portaria');
  });

  it('associa tons e verbos', () => {
    expect(tomStatus('CHEGOU')).toBe('warn');
    expect(tomStatus('RECUSADA')).toBe('danger');
    expect(verboAcao('AUTORIZADA')).toBe('Liberar subida');
    expect(verboAcao('AGUARDANDO_AUTORIZACAO')).toBe('Pedir autorização ao morador');
  });

  it('ordena ações: autorizar primária, recusar separada', () => {
    expect(organizarAcoes(PROXIMOS_STATUS.CHEGOU)).toEqual({
      primaria: 'AUTORIZADA',
      secundarias: ['AGUARDANDO_AUTORIZACAO', 'RETIRADA_NA_PORTARIA'],
      recusar: true,
      cancelar: false,
    });
    expect(organizarAcoes(PROXIMOS_STATUS.CONCLUIDA)).toEqual({ primaria: null, secundarias: [], recusar: false, cancelar: false });
  });

  it('A1: portaria cancela aviso agendado (ação separada, com motivo)', () => {
    expect(PROXIMOS_STATUS.AGENDADA).toContain('CANCELADA');
    expect(organizarAcoes(PROXIMOS_STATUS.AGENDADA)).toEqual({ primaria: 'CHEGOU', secundarias: [], recusar: false, cancelar: true });
  });

  it('M4: entrega na portaria tem "Deixar na portaria" como ação principal', () => {
    expect(organizarAcoes(PROXIMOS_STATUS.CHEGOU, 'PORTARIA')).toEqual({
      primaria: 'RETIRADA_NA_PORTARIA',
      secundarias: ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA'],
      recusar: true,
      cancelar: false,
    });
    expect(organizarAcoes(PROXIMOS_STATUS.CHEGOU, 'UNIDADE').primaria).toBe('AUTORIZADA');
  });

  it('rotulo curto único para faixa e badge', () => {
    expect(rotuloCurto('AUTORIZADA')).toBe('Liberada');
    expect(rotuloStatus('AUTORIZADA')).toBe('Liberada');
    expect(rotuloCurto('AGENDADA')).toBe('Agendada');
  });

  it('em Chegou (unidade) a primária é pedir autorização; liberar vira secundária', () => {
    const p = ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'] as const;
    expect(organizarAcoes(p, 'UNIDADE', 'CHEGOU')).toEqual({
      primaria: 'AGUARDANDO_AUTORIZACAO',
      secundarias: ['AUTORIZADA', 'RETIRADA_NA_PORTARIA'],
      recusar: true,
      cancelar: false,
    });
    expect(organizarAcoes(p, 'PORTARIA', 'CHEGOU').primaria).toBe('RETIRADA_NA_PORTARIA');
    expect(organizarAcoes(['AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'], 'UNIDADE', 'AGUARDANDO_AUTORIZACAO').primaria).toBe('AUTORIZADA');
  });

  it('cores só do tema, uma por tom', () => {
    const todas = JSON.stringify(CLASSES_TOM);
    expect(todas).not.toMatch(/sky|blue|indigo|cyan|violet|purple|fuchsia/);
    expect(CLASSES_TOM['ink'].ponto).toBe('bg-[var(--ink)] animate-pulse');
    expect(CLASSES_TOM['ok-anel'].ponto).toBe('bg-transparent ring-2 ring-inset ring-emerald-500');
    const pontos = Object.values(CLASSES_TOM).map((c) => c.ponto);
    expect(new Set(pontos).size).toBe(6);
  });

  it('M5: aguardando retirada tem card próprio', () => {
    expect(STATUS_CARDS).toContain('RETIRADA_NA_PORTARIA');
  });
});

describe('cancelar engano', () => {
  it('AUTORIZADA e RETIRADA_NA_PORTARIA aceitam CANCELADA, separada como "cancelar"', () => {
    for (const s of ['AUTORIZADA', 'RETIRADA_NA_PORTARIA'] as const) {
      expect(PROXIMOS_STATUS[s]).toEqual(['CONCLUIDA', 'CANCELADA']);
      expect(organizarAcoes(PROXIMOS_STATUS[s])).toEqual({ primaria: 'CONCLUIDA', secundarias: [], recusar: false, cancelar: true });
    }
  });
});
