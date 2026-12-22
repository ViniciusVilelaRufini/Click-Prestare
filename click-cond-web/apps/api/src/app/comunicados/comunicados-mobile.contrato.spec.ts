import { ComunicadosMobileController } from './comunicados-mobile.controller';

const token: any = { sub: 7, typeAccess: 'sindico' };

function montar() {
  const service: any = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(async () => ({ id: 1 })),
    update: jest.fn(async () => ({ id: 1 })),
    registrarCiencia: jest.fn(async () => ({ ok: true })),
    leituras: jest.fn(async () => ({ leram: [] })),
    lembrar: jest.fn(async () => ({ enviados: 3 })),
    destinosDisponiveis: jest.fn(async () => ({ blocos: [], unidades: [] })),
    idCondominioDoComunicado: jest.fn(async () => 9),
  };
  return { service, ctrl: new ComunicadosMobileController(service) };
}

describe('contrato do app 1.2.61 com o comunicado segmentado', () => {
  it('insert só com titulo/descricao segue valendo (alvo fica a cargo do service: todos)', async () => {
    const { ctrl, service } = montar();
    await ctrl.create({ id_condominio: '4', comunicado: { titulo: 'T', descricao: 'D' } }, token);
    const dto = service.create.mock.calls[0][0];
    expect(dto).toMatchObject({ id_condominio: 4, titulo: 'T', descricao: 'D' });
    expect(dto.alvo).toBeUndefined();
    expect(dto.anexos).toBeUndefined();
    expect(service.create.mock.calls[0][1]).toBe(token);
  });

  it('update só com titulo/descricao não manda campos novos', async () => {
    const { ctrl, service } = montar();
    await ctrl.update({ id_condominio: 4, comunicado: { id: '5', titulo: 'T', descricao: 'D' } }, token);
    expect(service.update.mock.calls[0][0]).toBe(5);
    const dto = service.update.mock.calls[0][1];
    expect(dto).toEqual({ titulo: 'T', descricao: 'D' });
  });

  it('insert/update repassam alvo, blocos, unidades, exige_ciencia e docs (vira anexos)', async () => {
    const { ctrl, service } = montar();
    const c = { titulo: 'T', alvo: 'blocos', blocos: ['A'], unidades: [1], exige_ciencia: true, docs: ['data:application/pdf;base64,AA=='] };
    await ctrl.create({ id_condominio: 4, comunicado: c }, token);
    await ctrl.update({ comunicado: { ...c, id: 5 } }, token);
    for (const dto of [service.create.mock.calls[0][0], service.update.mock.calls[0][1]]) {
      expect(dto).toMatchObject({ alvo: 'blocos', blocos: ['A'], unidades: [1], exige_ciencia: true, anexos: c.docs });
      expect(dto.docs).toBeUndefined();
    }
  });

  it('get-all mantém os quatro campos antigos e acrescenta os novos', async () => {
    const { ctrl, service } = montar();
    service.findAll.mockResolvedValue([
      {
        id: 1, titulo: 'X', descricao: null, created_at: new Date('2026-09-24T01:15:00Z'),
        alvo: 'blocos', exige_ciencia: 1, anexos: 'a;b', destinos_resumo: 'Bloco A', lido: true, ciente: false,
        id_condominio: 4,
      },
    ]);
    const [c] = await ctrl.getAll('4', token);
    expect(c).toMatchObject({
      id: 1, titulo: 'X', descricao: '', created_at: '23/09/2026 22:15',
      alvo: 'blocos', exige_ciencia: 1, anexos: 'a;b', destinos_resumo: 'Bloco A', lido: true, ciente: false,
    });
    expect(c).not.toHaveProperty('leitura');
  });

  it('get leva leitura e recorte do staff', async () => {
    const { ctrl, service } = montar();
    service.findOne.mockResolvedValue({
      id: 1, titulo: 'X', descricao: 'd', created_at: new Date('2026-09-24T01:15:00Z'),
      alvo: 'todos', exige_ciencia: 0, anexos: null, destinos_resumo: 'Todos',
      leitura: { unidades_total: 2 }, blocos: [], unidades: [],
    });
    const c: any = await ctrl.getOne('1', token);
    expect(c.leitura).toEqual({ unidades_total: 2 });
    expect(c.created_at).toBe('23/09/2026 22:15');
    expect(c.blocos).toEqual([]);
  });

  it('rotas novas delegam ao service com o usuário do token', async () => {
    const { ctrl, service } = montar();
    expect(await ctrl.ciencia({ id: '5' }, token)).toEqual({ ok: true });
    expect(service.registrarCiencia).toHaveBeenCalledWith(5, token);
    await ctrl.leituras('5', token);
    expect(service.leituras).toHaveBeenCalledWith(9, 5, token);
    expect(await ctrl.lembrete({ id: 5 }, token)).toEqual({ enviados: 3 });
    expect(service.lembrar).toHaveBeenCalledWith(9, 5, token);
    await ctrl.destinos('4', token);
    expect(service.destinosDisponiveis).toHaveBeenCalledWith(4, token);
  });
});
