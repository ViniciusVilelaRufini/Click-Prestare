import {
  CATEGORIA_VISITA_MORADOR_INTERFONE,
  CATEGORIA_VISITA_PORTARIA_INTERFONE,
  CATEGORIA_VISITA_PORTARIA_VIRTUAL,
  eventoDaLinhaDoTempo,
  fotosDaEntradaPeloInterfone,
  metodoDaCategoriaInterfone,
} from './entrada-interfone.util';
import {
  CATEGORIA_MORADOR_INTERFONE,
  CATEGORIA_PORTARIA_INTERFONE,
  CATEGORIA_PORTARIA_VIRTUAL,
} from '../interfone/interfone-cadastro.service';

describe('entrada pelo interfone (onda DADOS, item 5)', () => {
  it('as categorias são as mesmas que o cadastro do interfone grava', () => {
    expect(CATEGORIA_VISITA_PORTARIA_VIRTUAL).toBe(CATEGORIA_PORTARIA_VIRTUAL);
    expect(CATEGORIA_VISITA_PORTARIA_INTERFONE).toBe(CATEGORIA_PORTARIA_INTERFONE);
    expect(CATEGORIA_VISITA_MORADOR_INTERFONE).toBe(CATEGORIA_MORADOR_INTERFONE);
  });

  it('método pela categoria da visita', () => {
    expect(metodoDaCategoriaInterfone('Portaria virtual')).toBe('portaria_virtual');
    expect(metodoDaCategoriaInterfone('Obra; Portaria (interfone)')).toBe('portaria_interfone');
    expect(metodoDaCategoriaInterfone('Interfone (morador)')).toBe('morador_interfone');
    expect(metodoDaCategoriaInterfone('Elétrica')).toBeNull();
    expect(metodoDaCategoriaInterfone(null)).toBeNull();
  });

  describe('eventoDaLinhaDoTempo', () => {
    it('acionado_auto do interfone é entrada pela portaria virtual / portaria / morador, nunca "Terminal Facial"', () => {
      expect(eventoDaLinhaDoTempo({ evento: 'acionado_auto', face_id: 'interfone:pedido:9' }, 'Terminal Facial')).toMatchObject({
        evento: 'entrada', metodoLabel: 'Portaria virtual', interfone: true,
      });
      expect(eventoDaLinhaDoTempo({ evento: 'acionado_auto', face_id: 'interfone:portaria:5' }, 'Terminal Facial').metodoLabel).toBe('Portaria');
      expect(eventoDaLinhaDoTempo({ evento: 'acionado_auto', face_id: 'interfone:morador:5' }, 'Terminal Facial').metodoLabel).toBe('Morador');
    });
    it('origem morador_interfone e face_id sem marcador → metodo morador_interfone', () => {
      expect(eventoDaLinhaDoTempo({ evento: 'acionado_auto', origem: 'morador_interfone', id_chamada: 5, face_id: '' }, 'Terminal Facial')).toMatchObject({
        evento: 'entrada', metodo: 'morador_interfone', metodoLabel: 'Morador', interfone: true,
      });
    });
    it('falha ao acionar não é entrada', () => {
      expect(eventoDaLinhaDoTempo({ evento: 'falha_acionamento', face_id: 'interfone:pedido:9' }, 'X').evento).toBe('negado');
    });
    it('reconhecimento de verdade fica com o rótulo do dispositivo', () => {
      expect(eventoDaLinhaDoTempo({ evento: 'entrada', face_id: 'abc' }, 'Terminal Facial')).toMatchObject({
        evento: 'entrada', metodo: 'facial', metodoLabel: 'Terminal Facial', interfone: false,
      });
    });
  });

  describe('fotosDaEntradaPeloInterfone', () => {
    const entrada = new Date('2026-11-30T15:39:10Z');

    it('caso do Rodrigo: Pessoa sem foto, morador abriu pela chamada → a foto da chamada (recorte > snapshot)', async () => {
      const prisma: any = {
        interfone_Pedidos: { findMany: jest.fn(async () => []) },
        acessos_Facial: {
          findMany: jest.fn(async () => [
            { id_pessoa: 7, id_condominio: 1, face_id: 'interfone:morador:64', timestamp: new Date(entrada.getTime() - 3000) },
          ]),
        },
        interfone_Chamadas: {
          findMany: jest.fn(async () => [{ id: 64, foto: 'https://b.s3/interfone/rosto/64.jpg' }]),
        },
      };
      const fotos = await fotosDaEntradaPeloInterfone(prisma, [
        { id: 300, id_pessoa: 7, id_condominio: 1, data_entrada: entrada, categorias: 'Interfone (morador)' },
        { id: 301, id_pessoa: 8, id_condominio: 1, data_entrada: entrada, categorias: null },
      ]);
      expect(fotos.get(300)).toBe('https://b.s3/interfone/rosto/64.jpg');
      expect(fotos.has(301)).toBe(false);
    });

    it('portaria virtual: o pedido da visita (foto da chamada antes da do pedido)', async () => {
      const prisma: any = {
        interfone_Pedidos: {
          findMany: jest.fn(async () => [{ id_visita: 400, foto: 'https://b.s3/interfone/snap.jpg', chamada: { foto: 'https://b.s3/interfone/rosto/r.jpg' } }]),
        },
        acessos_Facial: { findMany: jest.fn(async () => []) },
        interfone_Chamadas: { findMany: jest.fn(async () => []) },
      };
      const fotos = await fotosDaEntradaPeloInterfone(prisma, [
        { id: 400, id_pessoa: 9, id_condominio: 1, data_entrada: entrada, categorias: 'Portaria virtual' },
      ]);
      expect(fotos.get(400)).toBe('https://b.s3/interfone/rosto/r.jpg');
    });

    it('foto da entrada pela id_chamada do evento com id_visita (sem janela)', async () => {
      const prisma: any = {
        acessos_Facial: {
          findMany: jest.fn(async (a: any) =>
            a.where.id_visita
              ? [{ id_visita: 300, id_chamada: 64, timestamp: new Date(entrada.getTime() - 20 * 60_000) }]
              : [],
          ),
        },
        interfone_Chamadas: { findMany: jest.fn(async () => [{ id: 64, foto: 'https://b.s3/interfone/rosto/64.jpg' }]) },
      };
      const fotos = await fotosDaEntradaPeloInterfone(prisma, [
        { id: 300, id_pessoa: 7, id_condominio: 1, data_entrada: entrada, categorias: 'Interfone (morador)' },
      ]);
      expect(fotos.get(300)).toBe('https://b.s3/interfone/rosto/64.jpg');
      expect(prisma.acessos_Facial.findMany).toHaveBeenCalledTimes(1);
    });

    it('abertura longe da entrada não casa', async () => {
      const prisma: any = {
        acessos_Facial: { findMany: jest.fn(async () => [{ id_pessoa: 7, id_condominio: 1, face_id: 'interfone:portaria:64', timestamp: new Date(entrada.getTime() - 10 * 60_000) }]) },
        interfone_Chamadas: { findMany: jest.fn(async () => [{ id: 64, foto: 'https://x/f.jpg' }]) },
      };
      const fotos = await fotosDaEntradaPeloInterfone(prisma, [
        { id: 300, id_pessoa: 7, id_condominio: 1, data_entrada: entrada, categorias: 'Portaria (interfone)' },
      ]);
      expect(fotos.size).toBe(0);
    });
  });
});
