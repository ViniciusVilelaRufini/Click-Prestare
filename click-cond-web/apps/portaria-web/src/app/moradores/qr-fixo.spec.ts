import { QR_FIXO_MIN, gerarQrFixo, qrFixoFraco } from './qr-fixo';

describe('QR fixo do morador (segurança 11/12)', () => {
  it('curto é fraco; vazio não é marcado; 12+ é forte', () => {
    expect(QR_FIXO_MIN).toBe(12);
    expect(qrFixoFraco('101')).toBe(true);
    expect(qrFixoFraco('482913')).toBe(true);
    expect(qrFixoFraco('')).toBe(false);
    expect(qrFixoFraco(null)).toBe(false);
    expect(qrFixoFraco('ABCDEFGHIJKL')).toBe(false);
  });
  it('o gerado é forte e muda a cada vez', () => {
    const a = gerarQrFixo();
    expect(qrFixoFraco(a)).toBe(false);
    expect(a.length).toBe(33);
    expect(a).not.toBe(gerarQrFixo());
  });
});
