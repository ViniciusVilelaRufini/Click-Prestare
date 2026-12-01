import { fotoDoEvento } from './evento-facial.util';

// Bancada 01/12: o snapshot automático do começo da chamada (quadro vazio) cobria a foto boa do cadastro.
describe('fotoDoEvento', () => {
  const recorte = 'https://b.s3.amazonaws.com/interfone/rosto/1.jpg';
  const snapshot = 'https://b.s3.amazonaws.com/interfone/chamadas/1.jpg';
  const cadastro = 'https://b.s3.amazonaws.com/visitantes/p.jpg';

  it('recorte aprovado do rosto da chamada vence a foto do cadastro', () => {
    expect(fotoDoEvento(recorte, cadastro)).toBe(recorte);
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
