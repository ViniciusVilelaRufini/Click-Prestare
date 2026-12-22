import { NotFoundException } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { ComunicadosService } from './comunicados.service';
import { ArquivosPrivadosInterceptor } from '../common/interceptors/arquivos-privados.interceptor';

/**
 * Comunicado por bloco ou unidade (Task 4): staff (síndico, funcionário,
 * porteiro do console) vê tudo; morador só o que é para a conta dele —
 * 'todos' sempre, e bloco/unidade só se tiver vínculo (Apartamentos_Users)
 * com uma unidade do recorte. Fora do recorte não vê nem pelo id.
 */

// Banco falso em memória: só o que o service consulta.
function bancoFalso() {
  const db = {
    aptos: [
      { id: 1, bloco: 'A', apto: '101', id_condominio: 1 },
      { id: 2, bloco: 'A', apto: '102', id_condominio: 1 },
      { id: 3, bloco: 'B', apto: '201', id_condominio: 1 },
      { id: 4, bloco: null, apto: '301', id_condominio: 1 },
      { id: 99, bloco: 'A', apto: '101', id_condominio: 2 },
    ],
    comunicados: [
      { id: 10, id_condominio: 1, titulo: 'Geral', alvo: 'todos', exige_ciencia: 0, anexos: null },
      { id: 11, id_condominio: 1, titulo: 'Só A', alvo: 'blocos', exige_ciencia: 0, anexos: null },
      { id: 12, id_condominio: 1, titulo: 'Só 201', alvo: 'unidades', exige_ciencia: 0, anexos: null },
      // Todas as unidades do recorte foram excluídas (destinos saíram em cascata).
      { id: 13, id_condominio: 1, titulo: 'Órfão', alvo: 'unidades', exige_ciencia: 0, anexos: null },
      {
        id: 14,
        id_condominio: 1,
        titulo: 'Só B',
        alvo: 'blocos',
        exige_ciencia: 1,
        anexos: 'https://bucket.s3.amazonaws.com/comunicados/a.pdf;https://bucket.s3.amazonaws.com/comunicados/b.png',
      },
    ] as any[],
    destinos: [
      { id_comunicado: 11, bloco: 'A', id_apto: null },
      { id_comunicado: 12, bloco: null, id_apto: 3 },
      { id_comunicado: 14, bloco: 'B', id_apto: null },
    ],
    leituras: [] as any[],
    vinculos: [
      { id: 1, id_apto: 3, id_user: 40 },
      { id: 2, id_apto: 1, id_user: 41 },
      { id: 3, id_apto: 99, id_user: 45 },
    ],
    moradores: [{ id: 1, id_user: 42, id_condominio: 1, nome: 'Sem unidade', bloco: null, apartamento: null }],
    users: [] as any[],
  };
  const apto = (id: number) => db.aptos.find((a) => a.id === id);
  const comInclude = (c: any, include: any) => {
    const o: any = { ...c };
    if (include?.destinos) {
      o.destinos = db.destinos.filter((d) => d.id_comunicado === c.id).map(({ bloco, id_apto }) => ({ bloco, id_apto }));
    }
    if (include?.leituras) {
      const uid = include.leituras.where?.id_user;
      o.leituras = db.leituras
        .filter((l) => l.id_comunicado === c.id && (uid === undefined || l.id_user === uid))
        .map((l) => ({ ...l }));
    }
    return o;
  };
  const chave = (w: any) => w.id_comunicado_id_user;
  const prisma: any = {
    isConnected: true,
    comunicados: {
      findMany: jest.fn(async (a: any) =>
        db.comunicados.filter((c) => c.id_condominio === a.where.id_condominio).map((c) => comInclude(c, a.include)),
      ),
      findUnique: jest.fn(async (a: any) => {
        const c = db.comunicados.find((x) => x.id === a.where.id);
        return c ? comInclude(c, a.include) : null;
      }),
    },
    apartamentos: {
      findMany: jest.fn(async (a: any) =>
        db.aptos.filter((x) => x.id_condominio === a.where.id_condominio).map(({ id, bloco, apto: n }) => ({ id, bloco, apto: n })),
      ),
    },
    apartamentos_Users: {
      findMany: jest.fn(async (a: any) =>
        db.vinculos
          .filter((v) => v.id_user === a.where.id_user && apto(v.id_apto)?.id_condominio === a.where.apartamento.id_condominio)
          .sort((x, y) => x.id - y.id)
          .map((v) => ({ id_apto: v.id_apto, apartamento: { bloco: apto(v.id_apto)!.bloco, apto: apto(v.id_apto)!.apto } })),
      ),
    },
    moradores: {
      findFirst: jest.fn(
        async (a: any) =>
          db.moradores.find((m) => m.id_user === a.where.id_user && m.id_condominio === a.where.id_condominio) ?? null,
      ),
    },
    users: { findUnique: jest.fn(async (a: any) => db.users.find((u) => u.id === a.where.id) ?? null) },
    comunicados_Leituras: {
      findUnique: jest.fn(async (a: any) => {
        const k = chave(a.where);
        return db.leituras.find((l) => l.id_comunicado === k.id_comunicado && l.id_user === k.id_user) ?? null;
      }),
      create: jest.fn(async (a: any) => {
        if (db.leituras.some((l) => l.id_comunicado === a.data.id_comunicado && l.id_user === a.data.id_user)) {
          throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
        db.leituras.push({ ...a.data });
        return a.data;
      }),
      update: jest.fn(async (a: any) => {
        const k = chave(a.where);
        const l = db.leituras.find((x) => x.id_comunicado === k.id_comunicado && x.id_user === k.id_user);
        Object.assign(l, a.data);
        return l;
      }),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const tenant: any = {
    assertCondominio: jest.fn(async () => undefined),
    assertEntidade: jest.fn(async () => undefined),
    assertPermissaoFuncionario: jest.fn(async () => undefined),
  };
  const service = new ComunicadosService(prisma, { registrar: jest.fn() } as any, tenant, {} as any);
  return { service, prisma, db };
}

const sindico: any = { sub: 1, nome: 'Síndico', typeAccess: 'Sindico', user: { id: 1 } };
const funcionario: any = { sub: 5, nome: 'Ana', typeAccess: 'Funcionario', user: { id: 5 } };
const porteiro: any = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Noite', tipo_sub: 'funcionario_portaria' };
const moradorB: any = { sub: 40, nome: 'Bia', typeAccess: 'Morador', user: { id: 40 } };
const moradorA: any = { sub: 41, nome: 'Caio', typeAccess: 'Morador', user: { id: 41 } };
const semUnidade: any = { sub: 42, nome: 'Sem unidade', typeAccess: 'Morador', user: { id: 42 } };
// Mesmo com flag de funcionário no objeto, sessão de morador é vista como morador.
const moradorComFlag: any = { sub: 40, nome: 'Bia', typeAccess: 'Morador', user: { id: 40, is_funcionario: 1 } };

describe('ComunicadosService — quem vê', () => {
  it.each([
    ['síndico', sindico],
    ['funcionário', funcionario],
    ['porteiro do console', porteiro],
  ])('%s vê todos, com resumo e contagem de leitura', async (_n, user) => {
    const { service } = bancoFalso();
    const lista: any[] = await service.findAll(1, user);
    expect(lista.map((c) => c.id)).toEqual([10, 11, 12, 13, 14]);
    const porId = Object.fromEntries(lista.map((c) => [c.id, c]));
    expect(porId[10].destinos_resumo).toBe('Todo o condomínio');
    expect(porId[11].destinos_resumo).toBe('Bloco A');
    expect(porId[12].destinos_resumo).toBe('1 unidade');
    expect(porId[10].leitura).toEqual({ unidades_total: 4, unidades_leram: 0, unidades_cientes: 0 });
    expect(porId[11].leitura).toEqual({ unidades_total: 2, unidades_leram: 0, unidades_cientes: 0 });
    // Item de staff não traz lido/ciente nem as relações cruas.
    expect(porId[11]).not.toHaveProperty('lido');
    expect(porId[11]).not.toHaveProperty('destinos');
    expect(porId[11]).not.toHaveProperty('leituras');
    expect(porId[14]).toMatchObject({ alvo: 'blocos', exige_ciencia: 1 });
  });

  it('comunicado de unidades sem nenhuma unidade sobrando: staff vê, contagem 0 de 0', async () => {
    const { service } = bancoFalso();
    const lista: any[] = await service.findAll(1, sindico);
    const orfao = lista.find((c) => c.id === 13);
    expect(orfao.leitura).toEqual({ unidades_total: 0, unidades_leram: 0, unidades_cientes: 0 });
    expect(orfao.destinos_resumo).toBe('0 unidades');
    const det: any = await service.findOne(13, sindico);
    expect(det.unidades).toEqual([]);
    expect(det.blocos).toEqual([]);
  });

  it('findOne de staff traz blocos e unidades do recorte (tela de edição)', async () => {
    const { service } = bancoFalso();
    const bloco: any = await service.findOne(11, sindico);
    expect(bloco.blocos).toEqual(['A']);
    expect(bloco.unidades).toEqual([]);
    const unid: any = await service.findOne(12, porteiro);
    expect(unid.unidades).toEqual([3]);
    expect(unid.blocos).toEqual([]);
    expect(unid.leitura).toEqual({ unidades_total: 1, unidades_leram: 0, unidades_cientes: 0 });
  });

  it("morador vê 'todos' mesmo sem Apartamentos_Users", async () => {
    const { service } = bancoFalso();
    const lista: any[] = await service.findAll(1, semUnidade);
    expect(lista.map((c) => c.id)).toEqual([10]);
    await expect(service.findOne(10, semUnidade)).resolves.toMatchObject({ id: 10 });
  });

  it('morador só recebe o que é para a unidade dele; fora do recorte não vem na lista', async () => {
    const { service } = bancoFalso();
    const b: any[] = await service.findAll(1, moradorB);
    expect(b.map((c) => c.id)).toEqual([10, 12, 14]);
    const a: any[] = await service.findAll(1, moradorA);
    expect(a.map((c) => c.id)).toEqual([10, 11]);
    // Nenhum morador vê o comunicado sem destinatário.
    expect([...a, ...b].some((c) => c.id === 13)).toBe(false);
    // Item de morador: lido/ciente e resumo, sem contagem nem recorte cru.
    expect(b[0]).toMatchObject({ lido: false, ciente: false, destinos_resumo: 'Todo o condomínio' });
    expect(b[0]).not.toHaveProperty('leitura');
    expect(b[0]).not.toHaveProperty('blocos');
    expect(b[0]).not.toHaveProperty('destinos');
    expect(b[0]).not.toHaveProperty('leituras');
  });

  it('vínculo com unidade de outro condomínio não conta', async () => {
    const { service } = bancoFalso();
    const outro: any = { sub: 45, nome: 'X', typeAccess: 'Morador', user: { id: 45 } };
    const lista: any[] = await service.findAll(1, outro);
    expect(lista.map((c) => c.id)).toEqual([10]);
  });

  it('morador fora do recorte leva 404 no findOne (e nada é gravado)', async () => {
    const { service, prisma } = bancoFalso();
    await expect(service.findOne(11, moradorB)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.findOne(13, moradorB)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.comunicados_Leituras.create).not.toHaveBeenCalled();
  });

  it('sessão de morador com flag de funcionário continua vendo como morador', async () => {
    const { service } = bancoFalso();
    const lista: any[] = await service.findAll(1, moradorComFlag);
    expect(lista.map((c) => c.id)).toEqual([10, 12, 14]);
  });

  it('anexos saem assinados pelo interceptor que já existe (sem mexer nele)', async () => {
    const { service } = bancoFalso();
    const storage = {
      assinarUrl: jest.fn(async (u: string) => `${u}?X-Amz-Signature=ok`),
      normalizarUrl: jest.fn((u: unknown) => u),
      ehArquivoDoBucket: jest.fn((u: unknown) => typeof u === 'string' && u.startsWith('https://bucket.s3.amazonaws.com/')),
    };
    const interceptor = new ArquivosPrivadosInterceptor(storage as any);
    const executar = async (resposta: unknown) => {
      const req: any = { method: 'GET', route: { path: '/condominios/:idCondominio/comunicados' } };
      const ctx: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) };
      return lastValueFrom(interceptor.intercept(ctx, { handle: () => of(resposta) })) as Promise<any>;
    };
    const esperado =
      'https://bucket.s3.amazonaws.com/comunicados/a.pdf?X-Amz-Signature=ok;https://bucket.s3.amazonaws.com/comunicados/b.png?X-Amz-Signature=ok';
    const lista = await executar(await service.findAll(1, moradorB));
    expect(lista.find((c: any) => c.id === 14).anexos).toBe(esperado);
    const det = await executar(await service.findOne(14, sindico));
    expect(det.anexos).toBe(esperado);
    // destinos_resumo e leitura não são arquivo: passam intactos.
    expect(det.destinos_resumo).toBe('Bloco B');
  });
});
