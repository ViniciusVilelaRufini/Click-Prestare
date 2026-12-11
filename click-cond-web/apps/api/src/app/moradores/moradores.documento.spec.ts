import { operadorComFake } from '../auth/testing/operador-com.fake';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MoradoresService } from './moradores.service';
import { MoradoresController } from './moradores.controller';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * Varredura do console 30/11: GET /condominios/:id/moradores devolvia o CPF
 * inteiro de todo o prédio e a tela só escondia com CSS. Agora a lista sai
 * mascarada para qualquer papel (síndico incluso) e o valor cheio só vem pela
 * rota /documento, que registra DOCUMENTO_REVELADO na auditoria.
 */

const semVinculoFora = {
  sindicos_Condominios: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
  funcionarios: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
};

function novoServico(prisma: any, auditoria: any = { registrar: jest.fn().mockResolvedValue(undefined) }) {
  const service = new MoradoresService(
    prisma,
    {} as any,
    { isDataUrl: jest.fn().mockReturnValue(false), uploadDataUrl: jest.fn() } as any,
    { syncMorador: jest.fn().mockResolvedValue({}) } as any,
    auditoria,
    { enviarMorador: jest.fn().mockResolvedValue({ enviado: false }) } as any,
  );
  return { service, auditoria };
}

const linha = {
  id: 43,
  id_user: 41,
  id_condominio: 1,
  nome: 'Ana',
  documento: '45346648852',
  foto_pessoa: null,
  bloco: 'A',
  apartamento: '101',
  user: { photo: null, apartamentosUsers: [{ id_apto: 7 }] },
};

describe('Lista de moradores — documento mascarado', () => {
  it('a lista do condomínio inteiro devolve o CPF mascarado', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([linha]) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const [m] = await novoServico(prisma).service.findAll(1);
    expect(m.documento).toBe('***.***.*88-52');
  });

  it('a lista por apartamento devolve o CPF mascarado e a busca local ainda acha pelo CPF inteiro', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([]) },
      apartamentos_Users: {
        findMany: jest.fn().mockResolvedValue([
          {
            id_user: 41,
            id_apto: 7,
            tipo: 'proprietario',
            apartamento: { id: 7, id_condominio: 1, bloco: 'A', apto: '101' },
            user: { id: 41, photo: null, email: null, phone: null, cpf: null, moradores: [linha] },
          },
        ]),
      },
    };
    const lista = await novoServico(prisma).service.findAll(1, '45346648852', 7);
    expect(lista).toHaveLength(1);
    expect(lista[0].documento).toBe('***.***.*88-52');
  });

  it('sem documento continua null', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([{ ...linha, documento: null }]) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const [m] = await novoServico(prisma).service.findAll(1);
    expect(m.documento).toBeNull();
  });

  it('documentoCompleto (exportação do síndico e CRM) mantém o valor cheio', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([linha]) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const [m] = await novoServico(prisma).service.findAll(1, undefined, undefined, { documentoCompleto: true });
    expect(m.documento).toBe('45346648852');
  });
});

describe('Revelar documento do morador — rota auditada', () => {
  function prismaCom(morador: any) {
    return {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findUnique: jest.fn().mockResolvedValue(morador) },
      apartamentos_Users: { count: jest.fn().mockResolvedValue(0) },
    } as any;
  }

  it('devolve o valor cheio e registra DOCUMENTO_REVELADO uma vez', async () => {
    const { service, auditoria } = novoServico(prismaCom({ ...linha, user: { cpf: null } }));
    const r = await service.revelarDocumento(1, 43, { sub: 12, nome: 'Porteiro', id_condominio: 1 } as any);
    expect(r).toEqual({ documento: '45346648852' });
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar.mock.calls[0][0]).toEqual(
      expect.objectContaining({ acao: 'DOCUMENTO_REVELADO', modulo: 'moradores', entidade_id: 43, id_condominio: 1 }),
    );
    // A trilha não guarda o documento revelado.
    expect(JSON.stringify(auditoria.registrar.mock.calls[0][0])).not.toContain('45346648852');
  });

  it('morador de outro condomínio → 404 e nada é auditado', async () => {
    const { service, auditoria } = novoServico(prismaCom({ ...linha, id_condominio: 2 }));
    await expect(service.revelarDocumento(1, 43, undefined)).rejects.toBeInstanceOf(NotFoundException);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('morador inexistente → 404', async () => {
    const { service } = novoServico(prismaCom(null));
    await expect(service.revelarDocumento(1, 43, undefined)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('controller exige operador', async () => {
    const service: any = { revelarDocumento: jest.fn(async () => ({ documento: 'x' })) };
    const ctrl = new MoradoresController(service, { assertEntidade: jest.fn(), ...operadorComFake() } as any);
    const morador: JwtPayload = { sub: 10, nome: 'Morador', typeAccess: 'Morador' };
    await expect(ctrl.revelarDocumento(1, 43, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.revelarDocumento).not.toHaveBeenCalled();
    const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };
    await expect(ctrl.revelarDocumento(1, 43, porteiro)).resolves.toEqual({ documento: 'x' });
    expect(service.revelarDocumento).toHaveBeenCalledWith(1, 43, porteiro);
  });
});

describe('Edição do morador — documento mascarado reenviado não é gravado', () => {
  function harness() {
    const tx: any = {
      apartamentos_Users: {
        findMany: jest.fn().mockResolvedValue([{ id: 70, id_apto: 7 }]),
        deleteMany: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(),
      },
      apartamentos: { findUnique: jest.fn() },
      moradores: {
        update: jest.fn().mockResolvedValue({ id: 43, id_user: 41, id_condominio: 1, nome: 'Ana', documento: '45346648852' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      users: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      $transaction: jest.fn(async (fn: any) => fn(tx)),
      moradores: {
        findUnique: jest.fn().mockResolvedValue({
          id: 43, id_user: 41, id_condominio: 1, tipo: 'proprietario', nome: 'Ana', documento: '45346648852',
          user: { id: 41, cpf: '45346648852' },
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      apartamentos_Users: { count: jest.fn().mockResolvedValue(0) },
      users: { update: jest.fn().mockResolvedValue({}) },
    };
    const { service } = novoServico(prisma);
    jest.spyOn(service as any, 'assertCredencialDisponivel').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'carregarContextoMorador').mockResolvedValue(null);
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 43 } as any);
    return { service, tx, prisma };
  }

  it('update com documento "***.***.*88-52" mantém o CPF gravado', async () => {
    const { service, tx, prisma } = harness();
    await service.update(43, { documento: '***.***.*88-52', telefone: '11999998888' } as any);
    const gravacoes = [
      ...tx.moradores.update.mock.calls,
      ...tx.users.update.mock.calls,
      ...prisma.users.update.mock.calls,
    ].map((c) => JSON.stringify(c[0]));
    for (const g of gravacoes) expect(g).not.toContain('*');
    for (const c of tx.moradores.update.mock.calls) expect(c[0].data).not.toHaveProperty('documento');
  });
});

describe('Ficha do morador (GET :id, POST, PUT) — documento mascarado', () => {
  const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };
  const sindico: JwtPayload = { sub: 11, nome: 'Síndico', typeAccess: 'Sindico' };
  const ficha = { id: 43, id_condominio: 1, nome: 'Ana', documento: '45346648852' };

  function build() {
    const service: any = {
      findOne: jest.fn(async () => ({ ...ficha })),
      create: jest.fn(async () => ({ ...ficha, credenciais_enviadas: false })),
      update: jest.fn(async () => ({ ...ficha })),
    };
    const tenant: any = { assertEntidade: jest.fn(async () => undefined), ...operadorComFake() };
    return { ctrl: new MoradoresController(service, tenant), service };
  }

  it.each([['porteiro', porteiro], ['síndico', sindico]])('GET :id devolve o CPF mascarado (%s)', async (_n, user) => {
    const { ctrl } = build();
    const r: any = await ctrl.get(43, user);
    expect(r.documento).toBe('***.***.*88-52');
    expect(JSON.stringify(r)).not.toContain('45346648852');
  });

  it('POST e PUT também respondem com o CPF mascarado', async () => {
    const { ctrl } = build();
    const criado: any = await ctrl.create(1, { nome: 'Ana', documento: '45346648852' } as any, porteiro);
    expect(criado.documento).toBe('***.***.*88-52');
    expect(criado.credenciais_enviadas).toBe(false);
    const editado: any = await ctrl.update(1, 43, { telefone: '1' } as any, porteiro);
    expect(editado.documento).toBe('***.***.*88-52');
  });

  it('o service (uso interno: envio de credenciais grava Users.cpf) segue com o valor cheio', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findUnique: jest.fn().mockResolvedValue({ ...linha }) },
      apartamentos_Users: { count: jest.fn().mockResolvedValue(0) },
    };
    const m: any = await novoServico(prisma).service.findOne(43);
    expect(m.documento).toBe('45346648852');
  });
});

describe('Exportação mascarada — mesma máscara da lista', () => {
  it('o CSV/planilha mascarado usa mascararDocumento (não expõe os 3 primeiros dígitos)', async () => {
    const prisma: any = {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([linha]) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const { service } = novoServico(prisma);
    const r: any = await service.exportExcel(1, { mascarar: true, finalidade: 'teste' });
    const bytes = Buffer.from(r.base64, 'base64');
    let texto: string;
    try {
      const XLSX = require('xlsx');
      const wb = XLSX.read(bytes);
      texto = JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]));
    } catch {
      texto = bytes.toString('utf8'); // sem a lib, a exportação sai em CSV
    }
    expect(texto).toContain('***.***.*88-52');
    expect(texto).not.toContain('453');
  });
});

describe('Busca de morador por dígitos do documento (depois da máscara)', () => {
  function prismaBusca() {
    return {
      isConnected: true,
      ...semVinculoFora,
      moradores: { findMany: jest.fn().mockResolvedValue([linha]) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
  }

  it("'453.466' procura pelos dígitos '453466' e pelo texto digitado", async () => {
    const prisma = prismaBusca();
    await novoServico(prisma).service.findAll(1, '453.466');
    const or = JSON.stringify(prisma.moradores.findMany.mock.calls[0][0].where.OR);
    expect(or).toContain('"documento":{"contains":"453466"}');
    expect(or).toContain('"documento":{"contains":"453.466"}');
  });

  it("'453' procura no documento e a resposta continua mascarada", async () => {
    const prisma = prismaBusca();
    const [m] = await novoServico(prisma).service.findAll(1, '453');
    expect(JSON.stringify(prisma.moradores.findMany.mock.calls[0][0].where.OR)).toContain('"documento":{"contains":"453"}');
    expect(m.documento).toBe('***.***.*88-52');
  });

  it('a busca de morador formatado no banco acha por dígitos corridos (variante formatada)', async () => {
    const prisma = prismaBusca();
    await novoServico(prisma).service.findAll(1, '453466');
    expect(JSON.stringify(prisma.moradores.findMany.mock.calls[0][0].where.OR)).toContain('"documento":{"contains":"453.466"}');
  });
});
