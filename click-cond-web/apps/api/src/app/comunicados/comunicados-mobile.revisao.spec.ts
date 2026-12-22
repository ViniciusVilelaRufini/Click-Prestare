import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ComunicadosMobileController } from './comunicados-mobile.controller';
import { ComunicadosService } from './comunicados.service';

const linha = {
  id: 1, titulo: 'X', descricao: 'd', created_at: new Date('2026-09-24T01:15:00Z'),
  alvo: 'todos', exige_ciencia: 0, anexos: null, destinos_resumo: 'Todos',
  user: 99, id_condominio: 4, lembrete_em: new Date(), updated_at: new Date(), lido: true, ciente: false,
};

describe('app: allowlist de campos', () => {
  it('morador não recebe campos internos em get-all e get', async () => {
    const service: any = { findAll: jest.fn(async () => [linha]), findOne: jest.fn(async () => linha) };
    const ctrl = new ComunicadosMobileController(service);
    const [a] = await ctrl.getAll('4', {} as any);
    const b: any = await ctrl.getOne('1', {} as any);
    for (const c of [a, b]) {
      for (const k of ['user', 'id_condominio', 'lembrete_em', 'updated_at', 'leitura'])
        expect(c).not.toHaveProperty(k);
      expect(c).toMatchObject({ id: 1, alvo: 'todos', destinos_resumo: 'Todos', lido: true, ciente: false });
    }
  });

  it('staff recebe leitura e, no get, blocos e unidades', async () => {
    const st = { ...linha, leitura: { unidades_total: 1 }, blocos: ['A'], unidades: [3] };
    const service: any = { findAll: jest.fn(async () => [st]), findOne: jest.fn(async () => st) };
    const ctrl = new ComunicadosMobileController(service);
    const [a]: any = await ctrl.getAll('4', {} as any);
    const b: any = await ctrl.getOne('1', {} as any);
    expect(a.leitura).toEqual({ unidades_total: 1 });
    expect(a).not.toHaveProperty('blocos');
    expect(b).toMatchObject({ leitura: { unidades_total: 1 }, blocos: ['A'], unidades: [3] });
  });
});

describe('app: id inválido -> 400', () => {
  const service: any = {};
  const ctrl = new ComunicadosMobileController(service);
  for (const ruim of [undefined, 'abc', '0', '-3', '1.5']) {
    it(`id ${String(ruim)}`, async () => {
      await expect(ctrl.getOne(ruim as any, {} as any)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.ciencia({ id: ruim as any }, {} as any)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.leituras(ruim as any, {} as any)).rejects.toBeInstanceOf(BadRequestException);
      await expect(ctrl.lembrete({ id: ruim as any }, {} as any)).rejects.toBeInstanceOf(BadRequestException);
    });
  }
});

describe('service: id inválido e resposta uniforme', () => {
  const montar = (c: any, assertEntidade: any = async () => undefined) => {
    const prisma: any = { comunicados: { findUnique: jest.fn(async () => c) } };
    const tenant: any = { assertEntidade, assertPermissaoFuncionario: jest.fn(async () => undefined) };
    const svc: any = new (ComunicadosService as any)(prisma, {}, tenant, {});
    return { svc, prisma };
  };
  const staff: any = { sub: 1, typeAccess: 'sindico' };
  const morador: any = { sub: 2, typeAccess: 'morador' };

  it('id NaN/0/negativo -> 400 sem tocar no banco', async () => {
    const { svc, prisma } = montar({ id_condominio: 4 });
    for (const id of [NaN, 0, -1, 1.5]) {
      await expect(svc.idCondominioDoComunicado(id, staff)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.findOne(id, staff)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.registrarCiencia(id, staff)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.comunicados.findUnique).not.toHaveBeenCalled();
  });

  it('inexistente, morador e outro condomínio dão o mesmo 404', async () => {
    const inexistente = montar(null).svc.idCondominioDoComunicado(5, staff);
    const deMorador = montar({ id_condominio: 4 }).svc.idCondominioDoComunicado(5, morador);
    const alheio = montar({ id_condominio: 4 }, async () => { throw new ForbiddenException('x'); })
      .svc.idCondominioDoComunicado(5, staff);
    const msgs = [];
    for (const p of [inexistente, deMorador, alheio]) {
      const e: any = await p.catch((x: any) => x);
      expect(e).toBeInstanceOf(NotFoundException);
      msgs.push(e.message);
    }
    expect(new Set(msgs).size).toBe(1);
  });

  it('staff do condomínio recebe o id do condomínio', async () => {
    expect(await montar({ id_condominio: 4 }).svc.idCondominioDoComunicado(5, staff)).toBe(4);
  });

  it('blocos fora de array com alvo blocos -> 400', async () => {
    const svc: any = montar(null).svc;
    await expect(svc.resolverRecorte(4, { alvo: 'blocos', blocos: 'A' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.resolverRecorte(4, { alvo: 'unidades', unidades: 7 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.resolverRecorte(4, { alvo: 5 })).rejects.toBeInstanceOf(BadRequestException);
  });
});
