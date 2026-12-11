import { VisitantesService } from './visitantes.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { compararComBloqueados, AVISO_BLOQUEIO_PARECIDO, MSG_BLOQUEIO_MORADOR } from '../pessoas/bloqueio-tolerante.util';

/**
 * Onda DADOS item 9: console e app de agendamento usam a comparação tolerante do interfone.
 * "exato" (documento igual, ou nome igual sem acento/caixa) recusa; "parecido" avisa o operador.
 * O morador do app recebe só o motivo genérico (R-cpf3) e nunca o aviso.
 */
describe('compararComBloqueados', () => {
  const bloqueados = [{ id: 9, nome: 'José da Silva', doc_identificacao: '52998224725' }];

  it('nome igual sem acento/caixa é exato', () => {
    expect(compararComBloqueados(bloqueados, 'JOSE DA SILVA', null)).toMatchObject({ semelhanca: 'exato', por: 'nome' });
  });
  it('documento igual (com pontuação) é exato', () => {
    expect(compararComBloqueados(bloqueados, 'Outro Nome', '529.982.247-25')).toMatchObject({ semelhanca: 'exato', por: 'documento' });
  });
  it('documento a 1 dígito é parecido', () => {
    expect(compararComBloqueados(bloqueados, 'Outro Nome', '52998224726')).toMatchObject({ semelhanca: 'parecido', por: 'documento' });
  });
  it('nome parecido (k/c, sobrenome a uma letra) é parecido', () => {
    expect(compararComBloqueados([{ id: 3, nome: 'Carlos Ferreira', doc_identificacao: null }], 'Karlos Ferreira', null)).toMatchObject({ semelhanca: 'parecido', por: 'nome' });
  });
  it('pessoa diferente não bate', () => {
    expect(compararComBloqueados(bloqueados, 'Maria Souza', '11144477735')).toBeNull();
  });
});

describe('VisitantesService.create — bloqueio tolerante (Pessoas/Visitas)', () => {
  const flag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (flag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = flag;
  });

  const operador: any = { id_condominio: 1, typeAccess: 'portaria', nome: 'Porteiro' };
  const morador: any = { sub: 3, typeAccess: 'Morador', user: { id: 3 } };

  function build() {
    const pessoas: any[] = [{ id: 9, id_condominio: 1, nome: 'José da Silva', doc_identificacao: '52998224725', bloqueado: 1 }];
    let seq = 100;
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findMany: jest.fn(async ({ where }: any) => pessoas.filter((p) => p.id_condominio === where.id_condominio && (where.bloqueado === undefined || p.bloqueado === where.bloqueado))),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => {
          const p = { id: seq++, bloqueado: 0, ...data };
          pessoas.push(p);
          return p;
        }),
        update: jest.fn(),
      },
      visitas: {
        create: jest.fn(async ({ data }: any) => ({ id: seq++, bloqueado: 0, ...data, pessoa: pessoas.find((p) => p.id === data.id_pessoa), apartamento: { id: 101, bloco: 'A', apto: '101' } })),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn().mockResolvedValue(0),
      },
      visitantes: { findFirst: jest.fn().mockResolvedValue(null) },
      apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }) },
      apartamentos_Users: { findMany: jest.fn().mockResolvedValue([{ id_apto: 101 }]) },
      users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const pessoasService = new PessoasService(prisma);
    const auditoria = { registrar: jest.fn() };
    const svc = new VisitantesService(
      prisma, { sendPushNotification: jest.fn(), sendWhatsApp: jest.fn() } as any,
      { isDataUrl: () => false, exigirArquivoDoRegistro: jest.fn(async () => undefined) } as any,
      { syncPessoa: jest.fn().mockResolvedValue({}) } as any, auditoria as any,
      { assertCondominio: jest.fn().mockResolvedValue(true), assertPermissaoFuncionario: jest.fn().mockResolvedValue(true) } as any,
      {} as any, new VisitasService(prisma, pessoasService),
    );
    jest.spyOn(svc as any, 'assertPodeUsarApartamento').mockResolvedValue(undefined);
    return { svc, auditoria };
  }

  it('operador: nome igual sem acento é recusado', async () => {
    const { svc } = build();
    await expect(svc.create({ nome: 'Jose da Silva', id_apartamento: 101, id_condominio: 1 } as any, operador)).rejects.toMatchObject({ status: 400 });
  });

  it('operador: nome parecido passa com aviso', async () => {
    const { svc } = build();
    const r: any = await svc.create({ nome: 'José Silva', id_apartamento: 101, id_condominio: 1, data_hora_termino: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 16) } as any, operador);
    expect(r.aviso_bloqueio).toBe(AVISO_BLOQUEIO_PARECIDO);
  });

  it('morador: exato é recusado com o motivo genérico; parecido passa sem aviso', async () => {
    const { svc } = build();
    await expect(svc.create({ nome: 'JOSE DA SILVA', id_apartamento: 101, id_condominio: 1 } as any, morador)).rejects.toMatchObject({
      status: 400,
      message: MSG_BLOQUEIO_MORADOR,
    });
    const r: any = await svc.create({ nome: 'José Silva', id_apartamento: 101, id_condominio: 1 } as any, morador);
    expect(r).not.toHaveProperty('aviso_bloqueio');
  });
});
