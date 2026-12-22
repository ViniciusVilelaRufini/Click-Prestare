import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { IdentificarController } from './identificar.controller';
import { IdentificarService, lerPermitidos } from './identificar.service';

const MORADORES = [
  { id: 1, nome: 'João Silva', documento: '11111111111', id_user: 10, bloco: 'A', apartamento: '12' },
  { id: 2, nome: 'Pedro Silva', documento: '22222222222', id_user: 20, bloco: 'A', apartamento: '12' },
  { id: 3, nome: 'João Silva', documento: '11111111111', id_user: 10, bloco: 'B', apartamento: '40' },
];

function montar(o: { config?: string | null; achados?: [number, number][]; teto?: boolean; pode?: boolean } = {}) {
  const prisma = {
    condominios: { findFirst: jest.fn(async () => ({ monitoramento_identificar: o.config === undefined ? 'todos' : o.config })) },
    rostos_Colecao: { findMany: jest.fn(async ({ where }: any) => where.face_id.in.map((f: string) => ({ face_id: f, pessoa_tipo: 'morador', pessoa_id: Number(f) }))) },
    moradores: {
      findMany: jest.fn(async ({ where }: any) => MORADORES.filter((m) => where.id.in.includes(m.id))),
      findFirst: jest.fn(async ({ where }: any) => MORADORES.find((m) => m.id === where.id)),
    },
  };
  const s = new IdentificarService(prisma as any, { reservarAoVivo: jest.fn(async () => o.teto ?? true) } as any, { podeSerReconhecida: jest.fn(async () => o.pode ?? true) } as any);
  const buscar = jest.fn(async () => (o.achados ?? []).map(([id, semelhanca]) => ({ faceId: String(id), idExterno: '', semelhanca })));
  s.colecao = { buscar };
  return { s, buscar, prisma };
}
const jpeg = Buffer.from([0xff, 0xd8, 0xff]);

describe('IdentificarService', () => {
  it('desligado (padrão) não chama a Amazon', async () => {
    const { s, buscar } = montar({ config: null, achados: [[1, 99]] });
    expect(await s.identificar(5, jpeg)).toEqual({ estado: 'indisponivel' });
    expect(await s.ligado(5)).toBe(false);
    expect(buscar).not.toHaveBeenCalled();
  });

  it.each([[97.1, 'certo'], [95, 'provavel'], [91, 'nao_identificado']])('%s%% de semelhança → %s', async (n, estado) => {
    const r = await montar({ achados: [[1, n as number]] }).s.identificar(5, jpeg);
    expect(r.estado).toBe(estado);
    if (estado === 'nao_identificado') expect(r.pessoa).toBeUndefined();
    else expect(r.pessoa).toEqual({ chave: 'morador:1', tipo: 'morador', nome: 'João Silva', unidade: { bloco: 'A', apto: '12' } });
  });

  it('procura só na coleção do condomínio, com o limiar de 92', async () => {
    const { s, buscar, prisma } = montar({ achados: [[1, 99]] });
    await s.identificar(5, jpeg);
    expect(buscar).toHaveBeenCalledWith('prestare-cond-5', jpeg, 92);
    expect(prisma.rostos_Colecao.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 5, apagar: 0 });
  });

  it('parecido com duas pessoas: não escolhe; dois cadastros da mesma pessoa: diz o nome', async () => {
    expect((await montar({ achados: [[1, 98.5], [2, 97.2]] }).s.identificar(5, jpeg)).estado).toBe('nao_identificado');
    expect((await montar({ achados: [[1, 99.5], [2, 93]] }).s.identificar(5, jpeg)).estado).toBe('certo');
    expect((await montar({ achados: [[1, 98.5], [3, 98.4]] }).s.identificar(5, jpeg)).pessoa?.nome).toBe('João Silva');
  });

  it('consentimento revogado, fora do piloto ou limite do dia: sem nome', async () => {
    expect((await montar({ achados: [[1, 99]], pode: false }).s.identificar(5, jpeg)).estado).toBe('nao_identificado');
    expect((await montar({ achados: [[1, 99]], config: 'morador:2' }).s.identificar(5, jpeg)).estado).toBe('nao_identificado');
    expect((await montar({ achados: [[2, 99]], config: 'morador:2' }).s.identificar(5, jpeg)).estado).toBe('certo');
    const { s, buscar } = montar({ achados: [[1, 99]], teto: false });
    expect((await s.identificar(5, jpeg)).estado).toBe('indisponivel');
    expect(buscar).not.toHaveBeenCalled();
  });

  it('coleção que não existe = ninguém; Amazon fora = indisponível', async () => {
    const { s, buscar } = montar();
    buscar.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ResourceNotFoundException' }));
    expect((await s.identificar(5, jpeg)).estado).toBe('nao_identificado');
    buscar.mockRejectedValueOnce(new Error('caiu'));
    expect((await s.identificar(5, jpeg)).estado).toBe('indisponivel');
  });

  it('configuração torta conta como desligada', () => {
    expect([lerPermitidos(null), lerPermitidos(' '), lerPermitidos('1'), lerPermitidos('sim')]).toEqual([null, null, null, null]);
    expect(lerPermitidos('todos')).toBe('todos');
    expect(lerPermitidos('morador:12, pessoa:7')).toEqual(new Set(['morador:12', 'pessoa:7']));
  });
});

describe('IdentificarController', () => {
  const servico = { identificar: jest.fn(async () => ({ estado: 'certo' })), ligado: jest.fn(async () => true) };
  const c = new IdentificarController(servico as any);
  const porteiro = { sub: 7, tipo_sub: 'funcionario_portaria', id_condominio: 5 } as any;
  const foto = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

  it('porteiro do condomínio busca; outro condomínio e morador são recusados', async () => {
    await expect(c.buscar(5, { foto }, porteiro)).resolves.toEqual({ estado: 'certo' });
    await expect(c.buscar(6, { foto }, porteiro)).rejects.toThrow(ForbiddenException);
    await expect(c.buscar(5, { foto }, { sub: 1, id_condominio: 5, typeAccess: 'Morador' } as any)).rejects.toThrow(ForbiddenException);
    await expect(c.estado(6, porteiro)).rejects.toThrow(ForbiddenException);
  });

  it('recusa o que não é JPEG ou passa de 200 KB', async () => {
    const grande = `data:image/jpeg;base64,${Buffer.concat([jpeg, Buffer.alloc(201 * 1024)]).toString('base64')}`;
    for (const f of [undefined, 'x', 'data:image/png;base64,AAAA', 'data:image/jpeg;base64,AAAA', grande]) {
      await expect(c.buscar(5, { foto: f }, porteiro)).rejects.toThrow(BadRequestException);
    }
  });
});
