import { facialSincronizado, temFotoDeRosto } from './facial-sincronizado.util';

// 14/12: o selo de facial sincronizado só com foto de rosto E status synced.
describe('facialSincronizado', () => {
  it('com foto de rosto e synced: mostra', () => {
    expect(facialSincronizado({ foto_pessoa: 'https://b.s3.amazonaws.com/visitantes/1-a.jpg', face_sync_status: 'synced' })).toBe(true);
  });

  it('sem foto (synced da remoção do rosto): não mostra', () => {
    expect(facialSincronizado({ foto_pessoa: null, face_sync_status: 'synced' })).toBe(false);
    expect(facialSincronizado({ foto_pessoa: '  ', face_sync_status: 'synced' })).toBe(false);
    expect(facialSincronizado({ face_sync_status: 'synced' })).toBe(false);
  });

  it('só o snapshot antigo de registro (não é rosto): não mostra', () => {
    expect(facialSincronizado({ foto_pessoa: 'https://b/visitantes/registro/1.jpg?X-Amz=1', face_sync_status: 'synced' })).toBe(false);
    expect(temFotoDeRosto('visitantes/registro/1.jpg')).toBe(false);
  });

  it('com foto, mas pendente ou com erro: não mostra', () => {
    expect(facialSincronizado({ foto_pessoa: 'https://b/visitantes/1.jpg', face_sync_status: 'pending' })).toBe(false);
    expect(facialSincronizado({ foto_pessoa: 'https://b/visitantes/1.jpg', face_sync_status: null })).toBe(false);
    expect(facialSincronizado(null)).toBe(false);
  });
});
