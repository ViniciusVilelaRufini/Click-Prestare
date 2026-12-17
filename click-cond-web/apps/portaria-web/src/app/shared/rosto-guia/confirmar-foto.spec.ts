import { confirmarUsoDaFoto } from './confirmar-foto';

describe('confirmarUsoDaFoto', () => {
  it('null e boa não perguntam', () => {
    const c = jest.fn();
    expect(confirmarUsoDaFoto(null, c)).toBe(true);
    expect(confirmarUsoDaFoto('boa', c)).toBe(true);
    expect(c).not.toHaveBeenCalled();
  });

  it('dica ruim pergunta o texto exato e respeita a resposta', () => {
    expect(confirmarUsoDaFoto('falta_luz', () => false)).toBe(false);
    const c = jest.fn(() => true);
    expect(confirmarUsoDaFoto('centralize', c)).toBe(true);
    expect(c).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
  });

  it('sem função, usa o window.confirm', () => {
    const spy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    expect(confirmarUsoDaFoto('tremida')).toBe(false);
    expect(spy).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
    spy.mockRestore();
  });
});
