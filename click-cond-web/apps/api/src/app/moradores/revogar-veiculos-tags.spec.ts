import { ForbiddenException } from '@nestjs/common';
import { RevogarAcessosDoMoradorService } from './revogar-acessos-do-morador.service';
import { MobileAuthService } from '../auth/mobile-auth.service';

/**
 * F3-1 (11/12): quem sai da unidade (ou fica "Sem unidade") continuava com veículo e tag ativos — a câmera de placa
 * e o leitor RFID abriam sem prazo — e ainda cadastrava placa/tag nova pelo app com a linha de Moradores.
 */
describe('F3-1 — saída da unidade desativa veículos e tags dele', () => {
  function prisma(linhas: any[]) {
    return {
      isConnected: true,
      apartamentos_Users: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      apartamentos: { findMany: jest.fn(async () => [{ id: 7, id_condominio: 1, bloco: 'A', apto: '101' }]) },
      moradores: {
        findMany: jest.fn(async (args: any) => (args?.select?.bloco ? linhas : linhas.map((l) => ({ id: l.id })))),
      },
      veiculos: {
        findMany: jest.fn(async (args: any) =>
          [
            { id: 900, id_condominio: 1, id_tag: 70, id_morador: 43 },
            { id: 901, id_condominio: 1, id_tag: null, id_morador: 44 },
          ].filter((v) => args.where.id_morador.in.includes(v.id_morador)),
        ),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      tags: { updateMany: jest.fn(async () => ({ count: 1 })) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    } as any;
  }

  it('veículo da linha da unidade perdida (ou "Sem unidade") é desativado, a tag bloqueada e removida do Guarita', async () => {
    const db = prisma([
      { id: 43, id_condominio: 1, bloco: 'A', apartamento: '101' }, // unidade perdida
      { id: 44, id_condominio: 1, bloco: 'B', apartamento: '202' }, // unidade que ele mantém
    ]);
    const guarita: any = { ehTagDeGuarita: jest.fn(async () => true), enfileirarRemocao: jest.fn(async () => true) };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const svc = new RevogarAcessosDoMoradorService(db, undefined, auditoria, guarita);

    const plano = await svc.revogarUnidadesPerdidas(41, 1, [7], 'teste');

    expect(plano?.veiculos).toEqual([{ id: 900, id_condominio: 1, id_tag: 70, id_morador: 43 }]);
    expect(db.veiculos.updateMany).toHaveBeenCalledWith({ where: { id: { in: [900] } }, data: { ativo: 0 } });
    expect(db.tags.updateMany).toHaveBeenCalledWith({ where: { id: { in: [70] } }, data: { ativo: 0 } });
    await new Promise((r) => setImmediate(r));
    expect(guarita.enfileirarRemocao).toHaveBeenCalledWith(70, expect.any(String));
    expect(auditoria.registrar.mock.calls[0][0].detalhes).toMatchObject({ veiculos: 1 });
  });

  it('linha "Sem unidade" (bloco e apto vazios) também perde os veículos', async () => {
    const db = prisma([{ id: 43, id_condominio: 1, bloco: null, apartamento: null }]);
    const svc = new RevogarAcessosDoMoradorService(db, undefined, undefined, undefined);
    await svc.revogarUnidadesPerdidas(41, 1, [7], 'teste');
    expect(db.veiculos.updateMany).toHaveBeenCalledWith({ where: { id: { in: [900] } }, data: { ativo: 0 } });
  });

  // Regressão 11/12 (I4): cadastro antigo com a unidade só em Apartamentos_Users (101 e 102). Tiram a 102:
  // a linha "Sem unidade" não é da unidade perdida — ele continua na 101.
  it('linha "Sem unidade" com a conta ainda em outra unidade do condomínio: veículos ficam', async () => {
    const db = prisma([{ id: 43, id_condominio: 1, bloco: null, apartamento: null }]);
    db.apartamentos_Users.findMany = jest.fn(async () => [{ id_apto: 8 }]);
    const svc = new RevogarAcessosDoMoradorService(db, undefined, undefined, undefined);
    const plano = await svc.revogarUnidadesPerdidas(41, 1, [7, 8], 'teste');
    expect(plano?.veiculos ?? []).toEqual([]);
    expect(db.veiculos.updateMany).not.toHaveBeenCalled();
  });

  it('plano lido antes do DELETE (a unidade perdida ainda aparece no vínculo): sem outra unidade, perde', async () => {
    const db = prisma([{ id: 43, id_condominio: 1, bloco: null, apartamento: null }]);
    db.apartamentos_Users.findMany = jest.fn(async () => [{ id_apto: 7 }]);
    const svc = new RevogarAcessosDoMoradorService(db, undefined, undefined, undefined);
    const plano = await svc.coletar(41, [{ idApto: 7, idCondominio: 1 }]);
    expect(plano.veiculos).toEqual([{ id: 900, id_condominio: 1, id_tag: 70, id_morador: 43 }]);
  });
});

describe('F3-1 — app: placa/tag só com vínculo atual com a unidade', () => {
  function app(vinculo: boolean) {
    const prisma: any = {
      isConnected: true,
      moradores: { findFirst: jest.fn(async () => ({ id: 43, id_condominio: 1 })) },
      apartamentos_Users: { findMany: jest.fn(async () => (vinculo ? [{ id_apto: 7 }] : [])) },
      apartamentos: { count: jest.fn(async () => (vinculo ? 1 : 0)) },
      veiculos: { create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })), updateMany: jest.fn(async () => ({ count: 1 })) },
      tags: { findFirst: jest.fn(async () => null) },
    };
    const svc = new MobileAuthService(prisma, { sign: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any);
    return { svc, prisma };
  }

  it('morador sem unidade: 403 ao cadastrar e ao editar veículo', async () => {
    const { svc, prisma } = app(false);
    await expect(svc.criarVeiculoMorador(41, 1, { placa: 'ABC1D23', tag_codigo: 'AA11' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.atualizarVeiculoMorador(41, 1, { id: 1, placa: 'ABC1D23' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.veiculos.create).not.toHaveBeenCalled();
    expect(prisma.veiculos.updateMany).not.toHaveBeenCalled();
  });

  it('com vínculo: cadastra', async () => {
    const { svc, prisma } = app(true);
    await svc.criarVeiculoMorador(41, 1, { placa: 'ABC1D23' });
    expect(prisma.veiculos.create).toHaveBeenCalled();
  });
});
