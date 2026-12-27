import { corDiverge, corEmPortugues, marcaLida, tipoEmPortugues } from './aparencia';

describe('aparência do veículo lida pela câmera LPR', () => {
  it('traduz cor e tipo e descarta o que não conhece', () => {
    expect(['White', 'deepGray', 'Dark_Blue', 'Unknown', 3, null].map(corEmPortugues)).toEqual(['branco', 'cinza', 'azul', null, null, null]);
    expect(['SUVMPV', 'Motorcycle', 'pickupTruck', 'xyz'].map(tipoEmPortugues)).toEqual(['SUV', 'moto', 'picape', null]);
  });
  it('marca: descarta código, unknown e html', () => {
    expect(['Volkswagen', 'Unknown', '1034', '<b>', ' Fiat '].map(marcaLida)).toEqual(['Volkswagen', null, null, null, 'Fiat']);
  });
  it('cor só diverge quando as duas são claras e não se confundem com a luz', () => {
    expect(corDiverge('preto', 'Branca')).toBe(true);
    expect(corDiverge('prata', 'cinza')).toBe(false);
    expect(corDiverge('vermelho', 'Vermelha metálica')).toBe(false);
    expect(corDiverge('preto', 'grafite')).toBe(false);
    expect(corDiverge(null, 'preto')).toBe(false);
    expect(corDiverge('preto', null)).toBe(false);
  });
});
