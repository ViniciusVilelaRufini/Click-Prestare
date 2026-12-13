import { capacidadeCredencial, ehIdDeCredencial, numeroQrFacial } from './credencial-facial.util';

describe('capacidadeCredencial', () => {
  const dev = (fabricante: string | null, extra: Record<string, unknown> = {}) => ({
    fabricante,
    tipo: 'facial',
    ...extra,
  });

  it('matriz por fabricante', () => {
    expect(capacidadeCredencial(dev('intelbras'))).toEqual({ senha: 'id_e_senha', qr: true });
    expect(capacidadeCredencial(dev('dahua'))).toEqual({ senha: 'id_e_senha', qr: true });
    expect(capacidadeCredencial(dev('hikvision'))).toEqual({ senha: 'so_pin', qr: false });
    // M2: o QR em `cards` só funciona no modo legado numérico do Control iD, e o driver não lê/ajusta o
    // modo — por padrão "não lê"; o síndico liga pelo console ('le') se o aparelho estiver nesse modo.
    expect(capacidadeCredencial(dev('control_id'))).toEqual({ senha: 'so_pin', qr: false });
    expect(capacidadeCredencial(dev('control_id', { qr_no_facial: 'le' }))).toEqual({ senha: 'so_pin', qr: true });
    expect(capacidadeCredencial(dev('zkteco'))).toEqual({ senha: null, qr: false });
    expect(capacidadeCredencial(dev('genérico'))).toEqual({ senha: null, qr: false });
    expect(capacidadeCredencial(dev(null))).toEqual({ senha: null, qr: false });
    expect(capacidadeCredencial(dev('marca_x'))).toEqual({ senha: null, qr: false });
  });

  it('tipo diferente de facial não tem credencial', () => {
    expect(capacidadeCredencial({ fabricante: 'intelbras', tipo: 'qrcode_reader' })).toEqual({ senha: null, qr: false });
    expect(capacidadeCredencial({ fabricante: 'intelbras', tipo: null })).toEqual({ senha: null, qr: false });
  });

  it('qr_no_facial sobrescreve a família', () => {
    expect(capacidadeCredencial(dev('hikvision', { qr_no_facial: 'le' })).qr).toBe(true);
    expect(capacidadeCredencial(dev('intelbras', { qr_no_facial: 'nao_le' })).qr).toBe(false);
    expect(capacidadeCredencial(dev('intelbras', { qr_no_facial: null })).qr).toBe(true);
    expect(capacidadeCredencial(dev('hikvision', { qr_no_facial: 'le' })).senha).toBe('so_pin');
  });
});

describe('numeroQrFacial', () => {
  it('12 dígitos, primeiro não zero, estável', () => {
    const n = numeroQrFacial(42, '123456', 'segredo-teste');
    expect(n).toHaveLength(12);
    expect(n).toMatch(/^[1-9]\d{11}$/);
    expect(numeroQrFacial(42, '123456', 'segredo-teste')).toBe(n);
  });
  it('muda com PIN, visita e segredo', () => {
    const n = numeroQrFacial(42, '123456', 's');
    expect(numeroQrFacial(42, '123457', 's')).not.toBe(n);
    expect(numeroQrFacial(43, '123456', 's')).not.toBe(n);
    expect(numeroQrFacial(42, '123456', 'outro')).not.toBe(n);
  });
  it('sem segredo informado usa o ambiente; sem nenhum (ou vazio), lança', () => {
    const chaves = ['FACIAL_QR_SEGREDO', 'FACIAL_CRED_KEY', 'JWT_SECRET'] as const;
    const antes = Object.fromEntries(chaves.map((k) => [k, process.env[k]]));
    chaves.forEach((k) => delete process.env[k]);
    try {
      expect(() => numeroQrFacial(1, '123456')).toThrow();
      expect(() => numeroQrFacial(1, '123456', '')).toThrow();
      chaves.forEach((k) => (process.env[k] = ''));
      expect(() => numeroQrFacial(1, '123456', '')).toThrow();
      expect(() => numeroQrFacial(1, '123456')).toThrow();
      process.env.JWT_SECRET = 'jwt';
      expect(numeroQrFacial(1, '123456')).toBe(numeroQrFacial(1, '123456', 'jwt'));
      process.env.FACIAL_QR_SEGREDO = 'qr';
      expect(numeroQrFacial(1, '123456')).toBe(numeroQrFacial(1, '123456', 'qr'));
    } finally {
      for (const k of chaves) {
        if (antes[k] === undefined) delete process.env[k];
        else process.env[k] = antes[k];
      }
    }
  });
});

describe('ehIdDeCredencial', () => {
  it('só 6 dígitos sem zero à esquerda', () => {
    expect(ehIdDeCredencial('123456')).toBe(true);
    expect(ehIdDeCredencial('012345')).toBe(false);
    expect(ehIdDeCredencial('12345')).toBe(false);
    expect(ehIdDeCredencial('1234567')).toBe(false);
    expect(ehIdDeCredencial('pessoa_1')).toBe(false);
  });
});
