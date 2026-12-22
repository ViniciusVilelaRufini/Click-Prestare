import { ForbiddenException } from '@nestjs/common';
import { AvisosController } from './avisos.controller';

const porteiro = { sub: 9, nome: 'Ana', tipo_sub: 'funcionario_portaria', id_condominio: 5 } as any;
const morador = { sub: 3, nome: 'Bia', id_condominio: 5, typeAccess: 'morador' } as any;

describe('AvisosController', () => {
  const cameras = { listar: jest.fn(async () => []), criar: jest.fn(), editar: jest.fn(), remover: jest.fn() };
  const avisos = { leitura: jest.fn(), listar: jest.fn(), resolver: jest.fn(), foto: jest.fn() };
  const c = new AvisosController({} as any, cameras as any, avisos as any);
  beforeEach(() => jest.clearAllMocks());

  it('morador não entra; porteiro de outro condomínio também não', () => {
    expect(() => c.listarAvisos(5, morador)).toThrow(ForbiddenException);
    expect(() => c.listarAvisos(6, porteiro)).toThrow(ForbiddenException);
  });

  it('porteiro vê sem o endereço e não configura câmera', async () => {
    expect(await c.listarCameras(5, porteiro)).toEqual({ pode_editar: false, cameras: [], areas: [], faciais: [] });
    expect(cameras.listar).toHaveBeenCalledWith(5, false);
    for (const f of [() => c.criar(5, {}, porteiro), () => c.editar(5, 1, {}, porteiro), () => c.remover(5, 1, porteiro)]) expect(f).toThrow(ForbiddenException);
  });

  it('do navegador não vem contagem de passagem; ação desconhecida é recusada', () => {
    c.leitura(5, 1, { pessoa: true, ha_ms: 10, cruzou: 9 }, porteiro);
    expect(avisos.leitura).toHaveBeenCalledWith(5, 1, { pessoa: true, ha_ms: 10, sem_imagem_ms: undefined });
    expect(() => c.resolver(5, 1, { acao: 'apagar' }, porteiro)).toThrow('Ação inválida');
    expect(() => c.foto(5, 1, { foto: 'x' }, porteiro)).toThrow('JPEG');
  });
});
