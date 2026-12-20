import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ComunicadosService } from './comunicados.service';
import { ComunicadosController } from './comunicados.controller';

/**
 * Leitura e ciência (Task 4): abrir o detalhe grava UMA leitura por pessoa,
 * com o retrato do leitor (nome, unidade e rótulo da primeira unidade dele no
 * recorte); "Li e estou ciente" só em comunicado que pede ciência. A
 * contagem do staff é por unidade.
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
      { id: 3, id_apto: 1, id_user: 43 },
      // 44: primeira unidade (id menor) é a 1 (bloco A), mas também tem a 3 (bloco B).
      { id: 4, id_apto: 1, id_user: 44 },
      { id: 5, id_apto: 3, id_user: 44 },
    ],
    moradores: [
      { id: 1, id_user: 42, id_condominio: 1, nome: 'Dona Sem Vínculo', bloco: 'C', apartamento: '7' },
      { id: 2, id_user: 41, id_condominio: 1, nome: '  Caio Souza ', bloco: 'A', apartamento: '101' },
    ],
    users: [{ id: 40, name: 'Beatriz Lima' }] as any[],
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
      updateMany: jest.fn(async (a: any) => {
        const alvo = db.leituras.filter(
          (l) => l.id_comunicado === a.where.id_comunicado && l.id_user === a.where.id_user && (a.where.ciente_em !== null || l.ciente_em == null),
        );
        alvo.forEach((l) => Object.assign(l, a.data));
        return { count: alvo.length };
      }),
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
const porteiro: any = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Noite', tipo_sub: 'funcionario_portaria' };
const morador = (id: number, nome = `M${id}`): any => ({ sub: id, nome, typeAccess: 'Morador', user: { id } });

describe('ComunicadosService — leitura ao abrir', () => {
  it('findOne de morador grava UMA leitura com nome, unidade e rótulo; a segunda abertura não cria linha', async () => {
    const { service, prisma, db } = bancoFalso();
    const det: any = await service.findOne(11, morador(41, 'Token'));
    expect(det).toMatchObject({ id: 11, lido: true, ciente: false, destinos_resumo: 'Bloco A' });
    expect(db.leituras).toHaveLength(1);
    expect(db.leituras[0]).toMatchObject({
      id_comunicado: 11,
      id_user: 41,
      id_apto: 1,
      nome_leitor: 'Caio Souza',
      rotulo_unidade: 'Apto 101 Bloco A',
      ciente_em: null,
    });
    expect(db.leituras[0].lido_em).toBeInstanceOf(Date);
    const primeira = db.leituras[0].lido_em;

    await service.findOne(11, morador(41));
    expect(prisma.comunicados_Leituras.create).toHaveBeenCalledTimes(1);
    expect(db.leituras).toHaveLength(1);
    expect(db.leituras[0].lido_em).toBe(primeira);
  });

  it('corrida: P2002 na gravação é engolido e o detalhe abre', async () => {
    const { service, prisma, db } = bancoFalso();
    db.leituras.push({ id_comunicado: 11, id_user: 41, id_apto: 1, nome_leitor: 'x', lido_em: new Date(), ciente_em: null });
    prisma.comunicados_Leituras.findUnique.mockResolvedValueOnce(null);
    await expect(service.findOne(11, morador(41))).resolves.toMatchObject({ id: 11, lido: true });
    expect(prisma.comunicados_Leituras.create).toHaveBeenCalledTimes(1);
    expect(db.leituras).toHaveLength(1);
  });

  it('erro que não é P2002 sobe', async () => {
    const { service, prisma } = bancoFalso();
    prisma.comunicados_Leituras.create.mockRejectedValueOnce(new Error('banco fora'));
    await expect(service.findOne(11, morador(41))).rejects.toThrow('banco fora');
  });

  it('usa a primeira unidade dele NO RECORTE (não a primeira da conta)', async () => {
    const { service, db } = bancoFalso();
    await service.findOne(14, morador(44, 'Duda'));
    expect(db.leituras[0]).toMatchObject({ id_apto: 3, rotulo_unidade: 'Apto 201 Bloco B', nome_leitor: 'Duda' });
  });

  it('nome do leitor: ficha de morador > Users.name > token', async () => {
    const { service, db } = bancoFalso();
    await service.findOne(12, morador(40, 'Bia do token'));
    expect(db.leituras[0]).toMatchObject({ nome_leitor: 'Beatriz Lima', id_apto: 3, rotulo_unidade: 'Apto 201 Bloco B' });
  });

  it("'todos' sem vínculo: grava sem unidade, com o rótulo da ficha de morador", async () => {
    const { service, db } = bancoFalso();
    await service.findOne(10, morador(42));
    expect(db.leituras[0]).toMatchObject({
      id_user: 42,
      id_apto: null,
      nome_leitor: 'Dona Sem Vínculo',
      rotulo_unidade: 'Apto 7 Bloco C',
    });
  });

  it('findOne de staff não grava leitura', async () => {
    const { service, prisma } = bancoFalso();
    await service.findOne(11, sindico);
    await service.findOne(10, porteiro);
    expect(prisma.comunicados_Leituras.create).not.toHaveBeenCalled();
    expect(prisma.comunicados_Leituras.findUnique).not.toHaveBeenCalled();
  });

  it('findOne de staff que também mora no recorte grava a leitura da própria unidade e segue vendo tudo', async () => {
    const { service, prisma, db } = bancoFalso();
    db.vinculos.push({ id: 9, id_apto: 1, id_user: 1 });
    const r: any = await service.findOne(11, sindico);
    expect(prisma.comunicados_Leituras.create).toHaveBeenCalledTimes(1);
    expect(db.leituras[0]).toMatchObject({ id_comunicado: 11, id_user: 1, id_apto: 1 });
    // Staff continua com a visão de staff (contagem e recorte), não a de morador.
    expect(r.leitura).toBeDefined();
    expect(r.lido).toBeUndefined();
    // Unidade fora do recorte: não grava.
    await service.findOne(12, sindico);
    expect(db.leituras).toHaveLength(1);
  });

  it('findAll não grava leitura e mostra lido/ciente de quem pergunta', async () => {
    const { service, prisma, db } = bancoFalso();
    db.leituras.push({ id_comunicado: 14, id_user: 40, id_apto: 3, nome_leitor: 'B', lido_em: new Date(), ciente_em: new Date() });
    db.leituras.push({ id_comunicado: 12, id_user: 99, id_apto: 3, nome_leitor: 'Outro', lido_em: new Date(), ciente_em: null });
    const lista: any[] = await service.findAll(1, morador(40));
    const porId = Object.fromEntries(lista.map((c) => [c.id, c]));
    expect(porId[14]).toMatchObject({ lido: true, ciente: true });
    // Leitura de outra pessoa da mesma unidade não marca como lido para mim.
    expect(porId[12]).toMatchObject({ lido: false, ciente: false });
    expect(prisma.comunicados_Leituras.create).not.toHaveBeenCalled();
  });
});

describe('ComunicadosService.registrarCiencia', () => {
  it('quem não é destinatário → 404', async () => {
    const { service } = bancoFalso();
    await expect(service.registrarCiencia(14, morador(41))).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.registrarCiencia(999, morador(41))).rejects.toBeInstanceOf(NotFoundException);
    // Staff sem unidade no recorte também não é destinatário.
    await expect(service.registrarCiencia(14, porteiro)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("comunicado sem exige_ciencia → 400 'Este comunicado não pede ciência.'", async () => {
    const { service, db } = bancoFalso();
    const p = service.registrarCiencia(12, morador(40));
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(p).rejects.toThrow('Este comunicado não pede ciência.');
    expect(db.leituras).toHaveLength(0);
  });

  it('cria a leitura se ainda não existia (lido e ciente juntos)', async () => {
    const { service, db } = bancoFalso();
    await expect(service.registrarCiencia(14, morador(40))).resolves.toEqual({ ok: true });
    expect(db.leituras).toHaveLength(1);
    expect(db.leituras[0]).toMatchObject({ id_comunicado: 14, id_user: 40, id_apto: 3, rotulo_unidade: 'Apto 201 Bloco B' });
    expect(db.leituras[0].lido_em).toBeInstanceOf(Date);
    expect(db.leituras[0].ciente_em).toBeInstanceOf(Date);
  });

  it('leitura já gravada ganha ciente_em; repetido → sucesso sem mudar ciente_em', async () => {
    const { service, prisma, db } = bancoFalso();
    await service.findOne(14, morador(40));
    expect(db.leituras[0].ciente_em).toBeNull();
    await expect(service.registrarCiencia(14, morador(40))).resolves.toEqual({ ok: true });
    const ciente = db.leituras[0].ciente_em;
    expect(ciente).toBeInstanceOf(Date);
    await expect(service.registrarCiencia(14, morador(40))).resolves.toEqual({ ok: true });
    expect(db.leituras[0].ciente_em).toBe(ciente);
    expect(prisma.comunicados_Leituras.updateMany).toHaveBeenCalledTimes(1);
    expect(db.leituras).toHaveLength(1);
  });

  it('controller: POST :id/ciencia repassa id e sessão', async () => {
    const service: any = { registrarCiencia: jest.fn(async () => ({ ok: true })) };
    const ctrl = new ComunicadosController(service);
    const user = morador(40);
    await expect((ctrl as any).ciencia(14, user)).resolves.toEqual({ ok: true });
    expect(service.registrarCiencia).toHaveBeenCalledWith(14, user);
  });
});

describe('ComunicadosService — fix round 1', () => {
  it('I-1: recorte trocado de Bloco A para Bloco B — reabrir move a leitura para a unidade que ficou, sem mexer nas datas', async () => {
    const { service, db } = bancoFalso();
    // 44 tem X = apto 1 (Bloco A) e Y = apto 3 (Bloco B). Lê o comunicado do Bloco A.
    await service.findOne(11, morador(44));
    expect(db.leituras[0]).toMatchObject({ id_apto: 1, rotulo_unidade: 'Apto 101 Bloco A' });
    const lido = new Date('2026-12-01T10:00:00Z');
    const ciente = new Date('2026-12-01T10:05:00Z');
    Object.assign(db.leituras[0], { lido_em: lido, ciente_em: ciente });
    // Síndico troca o recorte para o Bloco B.
    db.destinos.find((d) => d.id_comunicado === 11)!.bloco = 'B';
    const det: any = await service.findOne(11, morador(44));
    expect(det).toMatchObject({ lido: true, ciente: true });
    expect(db.leituras).toHaveLength(1);
    expect(db.leituras[0]).toMatchObject({ id_apto: 3, rotulo_unidade: 'Apto 201 Bloco B' });
    expect(db.leituras[0].lido_em).toBe(lido);
    expect(db.leituras[0].ciente_em).toBe(ciente);
    const lista: any[] = await service.findAll(1, sindico);
    expect(lista.find((c) => c.id === 11).leitura).toEqual({ unidades_total: 1, unidades_leram: 1, unidades_cientes: 1 });
  });

  it("I-1: leitura de 'todos' sem unidade ganha a unidade quando o recorte passa a incluí-la", async () => {
    const { service, prisma, db } = bancoFalso();
    db.leituras.push({ id_comunicado: 12, id_user: 40, id_apto: null, nome_leitor: 'B', rotulo_unidade: null, lido_em: new Date(), ciente_em: null });
    await service.findOne(12, morador(40));
    expect(db.leituras[0]).toMatchObject({ id_apto: 3, rotulo_unidade: 'Apto 201 Bloco B' });
    expect(prisma.comunicados_Leituras.create).not.toHaveBeenCalled();
  });

  it('I-1: unidade gravada ainda no recorte não é regravada', async () => {
    const { service, prisma } = bancoFalso();
    await service.findOne(11, morador(41));
    await service.findOne(11, morador(41));
    expect(prisma.comunicados_Leituras.update).not.toHaveBeenCalled();
  });

  it('M-1: ciência grava com updateMany condicionado a ciente_em null (não regrava)', async () => {
    const { service, prisma } = bancoFalso();
    await service.findOne(14, morador(40));
    await service.registrarCiencia(14, morador(40));
    expect(prisma.comunicados_Leituras.updateMany).toHaveBeenCalledTimes(1);
    const arg = prisma.comunicados_Leituras.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ id_comunicado: 14, id_user: 40, ciente_em: null });
    expect(arg.data.ciente_em).toBeInstanceOf(Date);
  });
});

describe('ComunicadosService — contagem por unidade', () => {
  it('duas pessoas da mesma unidade = 1; leitura de unidade fora do recorte é ignorada', async () => {
    const { service, db } = bancoFalso();
    const agora = new Date();
    db.leituras.push(
      { id_comunicado: 11, id_user: 41, id_apto: 1, nome_leitor: 'a', lido_em: agora, ciente_em: agora },
      { id_comunicado: 11, id_user: 43, id_apto: 1, nome_leitor: 'b', lido_em: agora, ciente_em: agora },
      // Unidade 3 saiu do recorte (era do bloco A antes da edição).
      { id_comunicado: 11, id_user: 40, id_apto: 3, nome_leitor: 'c', lido_em: agora, ciente_em: agora },
      // Leitura sem unidade (conta excluída ou 'todos' sem vínculo) não conta unidade.
      { id_comunicado: 11, id_user: null, id_apto: null, nome_leitor: 'd', lido_em: agora, ciente_em: null },
    );
    const lista: any[] = await service.findAll(1, sindico);
    expect(lista.find((c) => c.id === 11).leitura).toEqual({ unidades_total: 2, unidades_leram: 1, unidades_cientes: 1 });
    const det: any = await service.findOne(11, sindico);
    expect(det.leitura).toEqual({ unidades_total: 2, unidades_leram: 1, unidades_cientes: 1 });
  });

  it('ciente separado de abriu', async () => {
    const { service, db } = bancoFalso();
    const agora = new Date();
    db.leituras.push(
      { id_comunicado: 10, id_user: 41, id_apto: 1, nome_leitor: 'a', lido_em: agora, ciente_em: null },
      { id_comunicado: 10, id_user: 40, id_apto: 3, nome_leitor: 'c', lido_em: agora, ciente_em: agora },
    );
    const det: any = await service.findOne(10, sindico);
    expect(det.leitura).toEqual({ unidades_total: 4, unidades_leram: 2, unidades_cientes: 1 });
  });
});
