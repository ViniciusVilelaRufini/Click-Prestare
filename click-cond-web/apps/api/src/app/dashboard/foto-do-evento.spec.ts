import { fotoDoEvento } from './evento-facial.util';

// Bancada 01/12: o snapshot automático do começo da chamada (quadro vazio) cobria a foto boa do cadastro.
describe('fotoDoEvento', () => {
  const recorte = 'https://b.s3.amazonaws.com/interfone/rosto/1.jpg';
  const snapshot = 'https://b.s3.amazonaws.com/interfone/chamadas/1.jpg';
  const cadastro = 'https://b.s3.amazonaws.com/visitantes/p.jpg';

  // 12/12 (dono): o recorte da chamada saía pior que a foto boa do cadastro e a cobria no evento.
  it('a foto do cadastro vence até o recorte aprovado do rosto da chamada', () => {
    expect(fotoDoEvento(recorte, cadastro)).toBe(cadastro);
  });
  it('sem foto no cadastro, o recorte aprovado aparece', () => {
    expect(fotoDoEvento(recorte, null)).toBe(recorte);
  });
  it('snapshot sem conferência NÃO cobre a foto do cadastro', () => {
    expect(fotoDoEvento(snapshot, cadastro)).toBe(cadastro);
  });
  it('sem foto no cadastro, o snapshot ainda aparece', () => {
    expect(fotoDoEvento(snapshot, null)).toBe(snapshot);
  });
  it('sem nada: undefined', () => {
    expect(fotoDoEvento(null, '  ')).toBeUndefined();
  });
});
