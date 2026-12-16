import {
  MODS_PC,
  MOTIVO_PC_BLOQUEADA,
  MOTIVO_PC_CAIU,
  MOTIVO_PC_ENCERROU,
  MOTIVO_PC_NAO_RESPONDEU,
  TECLAS_PC,
  TEXTO_PC_NAO_LIBERADA,
  alvoSocketPc,
  gerarTokenPc,
  hashTokenPc,
  nomeAlvoPc,
  tokenPcBemFormado,
} from './tela-pc';

describe('tela-pc (helpers da tela inteira do computador)', () => {
  it('textos e motivos exatos', () => {
    expect(MOTIVO_PC_NAO_RESPONDEU).toBe('o computador não respondeu');
    expect(MOTIVO_PC_ENCERROU).toBe('encerrada no computador');
    expect(MOTIVO_PC_CAIU).toBe('o computador desconectou');
    expect(MOTIVO_PC_BLOQUEADA).toBe('a Prestare bloqueou a tela inteira do computador');
    expect(TEXTO_PC_NAO_LIBERADA).toBe('tela inteira do computador não liberada neste condomínio');
  });

  it('alvoSocketPc: pc:<maquina>:<sessao>, minúsculo, cabe em 64 e não parece socket.io id', () => {
    expect(alvoSocketPc('PORTARIA-01', 2)).toBe('pc:portaria-01:2');
    expect(alvoSocketPc('portaria-01', 2)).toBe(alvoSocketPc('PORTARIA-01', 2));
    const longo = alvoSocketPc('x'.repeat(100), 65535);
    expect(longo.length).toBeLessThanOrEqual(64);
    expect(longo).toMatch(/^pc:#[0-9a-f]{20}:65535$/);
    expect(alvoSocketPc('x'.repeat(100), 3)).not.toBe(alvoSocketPc('y'.repeat(100), 3));
    expect(alvoSocketPc('A B\u0007', 1)).toBe('pc:a_b:1');
  });

  it('nomeAlvoPc: "<maquina> (<usuario>)", até 120, sem controle', () => {
    expect(nomeAlvoPc({ sessao: 1, maquina: 'PORTARIA', usuario: 'porteiro' })).toBe('PORTARIA (porteiro)');
    expect(nomeAlvoPc({ sessao: 1, maquina: 'PORTARIA', usuario: '' })).toBe('PORTARIA');
    expect(nomeAlvoPc({ sessao: 1, maquina: 'P\nX', usuario: 'u'.repeat(200) }).length).toBeLessThanOrEqual(120);
  });

  it('token: 32 bytes em base64url (43), único; o hash é sha256 hex e não contém o token', () => {
    const a = gerarTokenPc();
    const b = gerarTokenPc();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(tokenPcBemFormado(a)).toBe(true);
    expect(tokenPcBemFormado('curto')).toBe(false);
    expect(tokenPcBemFormado(5)).toBe(false);
    const h = hashTokenPc(a);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashTokenPc(a));
    expect(h).not.toContain(a);
  });

  it('TECLAS_PC: lista fechada por KeyboardEvent.code (letras, dígitos, F1–F12, navegação e modificadores)', () => {
    expect(TECLAS_PC).toHaveLength(26 + 10 + 12 + 15 + 8);
    expect(new Set(TECLAS_PC).size).toBe(TECLAS_PC.length);
    for (const t of ['KeyA', 'KeyZ', 'Digit0', 'Digit9', 'F1', 'F12', 'Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Insert',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space',
      'ControlLeft', 'AltLeft', 'ShiftLeft', 'MetaLeft']) {
      expect(TECLAS_PC).toContain(t);
    }
    expect(TECLAS_PC).not.toContain('F13');
    expect(TECLAS_PC).not.toContain('PrintScreen');
    expect(Object.isFrozen(TECLAS_PC)).toBe(true);
    expect([...MODS_PC]).toEqual(['ctrl', 'alt', 'shift', 'win']);
  });
});
