import { RelatoriosController } from './relatorios.controller';
import { RelatoriosService } from './relatorios.service';

/**
 * Varredura 30/11: o porteiro baixa o relatório de visitantes, mas o documento
 * (CPF) inteiro de cada visitante do período é do síndico. O controller liga
 * `mascararDocumento` para quem não é síndico; o service mascara a coluna.
 */
describe('Relatório de visitantes — documento mascarado fora do síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any;
  const sindico = { sub: 1, nome: 'Síndico', typeAccess: 'Sindico' } as any;

  it('controller: porteiro pede máscara, síndico não', async () => {
    const service: any = { generate: jest.fn(async () => ({ buffer: Buffer.from(''), mime: 'x', filename: 'x' })) };
    const res: any = { setHeader: jest.fn(), end: jest.fn() };
    const ctrl = new RelatoriosController(service);
    await ctrl.download(1, res, porteiro, 'visitantes', 'xlsx');
    await ctrl.download(1, res, sindico, 'visitantes', 'xlsx');
    expect(service.generate.mock.calls[0][7]).toMatchObject({ mascararDocumento: true });
    expect(service.generate.mock.calls[1][7]).toMatchObject({ mascararDocumento: false });
  });

  function montarService() {
    const visita = {
      id: 1, nome: 'Fulano', doc_identificacao: '45346648852', data_entrada: new Date(), data_saida: null,
      created_at: new Date(), apartamento: { bloco: 'A', apto: '101' }, criadoPor: { name: 'Zé' },
    };
    const prisma: any = {
      condominios: { findUnique: jest.fn(async () => ({ nome: 'Cond' })) },
      apartamentos: { findFirst: jest.fn(async () => null) },
      visitantes: { findMany: jest.fn(async () => [visita]) },
      visitas: { findMany: jest.fn(async () => [visita]) },
      $queryRaw: jest.fn(async () => []),
    };
    const svc: any = new RelatoriosService(prisma);
    const gerarExcel = jest.spyOn(svc, 'generateExcel').mockImplementation(() => Buffer.from(''));
    return { svc, gerarExcel };
  }

  it.each([
    [true, '***.***.*88-52'],
    [false, '45346648852'],
  ])('mascararDocumento=%s grava Documento=%s', async (mascarar, esperado) => {
    const { svc, gerarExcel } = montarService();
    await svc.generate(1, 'visitantes', 'xlsx', undefined, undefined, undefined, undefined, { mascararDocumento: mascarar });
    const linhas = gerarExcel.mock.calls[0][0] as any[];
    expect(Object.keys(linhas[0])).toContain('Documento');
    expect(linhas[0].Documento).toBe(esperado);
    if (mascarar) expect(linhas[0].Documento).toContain('***');
  });
});
