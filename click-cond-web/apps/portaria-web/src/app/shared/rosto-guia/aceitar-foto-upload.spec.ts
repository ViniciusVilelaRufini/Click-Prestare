import { aceitarFotoDeUpload } from './aceitar-foto-upload';

const FOTO = 'data:image/jpeg;base64,xx';

describe('aceitarFotoDeUpload', () => {
  it('upload: detector indisponível → aceita sem perguntar', async () => {
    const c = jest.fn();
    expect(await aceitarFotoDeUpload(FOTO, async () => null, c)).toBe(true);
    expect(c).not.toHaveBeenCalled();
  });

  it('upload: mais_de_um + recusa → false', async () => {
    const analisar = jest.fn(async () => 'mais_de_um' as const);
    const c = jest.fn(() => false);
    expect(await aceitarFotoDeUpload(FOTO, analisar, c)).toBe(false);
    expect(analisar).toHaveBeenCalledWith(FOTO);
    expect(c).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
  });

  it('upload: mais_de_um + aceita → true', async () => {
    expect(await aceitarFotoDeUpload(FOTO, async () => 'mais_de_um', () => true)).toBe(true);
  });

  it('upload: foto boa → aceita sem perguntar', async () => {
    const c = jest.fn();
    expect(await aceitarFotoDeUpload(FOTO, async () => 'boa', c)).toBe(true);
    expect(c).not.toHaveBeenCalled();
  });
});
