import { PASTA_FOTO_REGISTRO, ehFotoSoDeRegistro, temFotoDeRosto } from './foto-registro.util';

describe('foto de registro (snapshot da chamada guardado só na ficha)', () => {
  it('a pasta fica dentro de visitantes/ (o expurgo das fotos de visitante continua valendo)', () => {
    expect(PASTA_FOTO_REGISTRO.startsWith('visitantes/')).toBe(true);
  });

  it('reconhece a URL (canônica ou assinada) e a chave crua da pasta de registro', () => {
    expect(ehFotoSoDeRegistro('https://b.s3.amazonaws.com/visitantes/registro/1-a.jpg')).toBe(true);
    expect(ehFotoSoDeRegistro('https://b.s3.amazonaws.com/visitantes/registro/1-a.jpg?X-Amz-Signature=x')).toBe(true);
    expect(ehFotoSoDeRegistro('visitantes/registro/1-a.jpg')).toBe(true);
  });

  it('foto de visitante comum, recorte do interfone, vazio: não é só de registro', () => {
    expect(ehFotoSoDeRegistro('https://b.s3.amazonaws.com/visitantes/1-a.jpg')).toBe(false);
    expect(ehFotoSoDeRegistro('https://b.s3.amazonaws.com/interfone/rosto/1-a.jpg')).toBe(false);
    expect(ehFotoSoDeRegistro('https://b.s3.amazonaws.com/x?u=/visitantes/registro/1.jpg')).toBe(false);
    expect(ehFotoSoDeRegistro(null)).toBe(false);
    expect(ehFotoSoDeRegistro('')).toBe(false);
  });

  it('temFotoDeRosto: só a foto que existe e não é só de registro', () => {
    expect(temFotoDeRosto({ foto_pessoa: 'https://b/visitantes/1.jpg' })).toBe(true);
    expect(temFotoDeRosto({ foto_pessoa: 'https://b/visitantes/registro/1.jpg' })).toBe(false);
    expect(temFotoDeRosto({ foto_pessoa: null })).toBe(false);
    expect(temFotoDeRosto(null)).toBe(false);
  });
});
