import { MobileAuthService } from './mobile-auth.service';

/**
 * Bancada 29/11 (tarde): a entrada do visitante que a portaria virtual cadastrou (Visitas.categorias
 * = 'Portaria virtual', data_entrada = quando o portão abriu pelo pedido) aparecia no app como
 * "PIN / Manual". O evento sintético dessa entrada sai com tipo_dispositivo 'portaria_virtual' — o
 * app (historico_acessos_page.dart, _styleForMetodo) mostra valor desconhecido como "Portaria".
 * A saída e as outras visitas continuam 'pin'.
 */
describe('MobileAuthService.getMeusEventos — entrada pela portaria virtual', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const entrada = new Date(Date.now() - 3600 * 1000);
  const saida = new Date(Date.now() - 1800 * 1000);
  const visitas = () => [
    {
      id: 1000075, id_pessoa: 2000002, id_condominio: 1, is_prestador: 0, categorias: 'Portaria virtual',
      data_entrada: entrada, data_saida: saida,
      data_hora_inicio: new Date(entrada.getTime() - 60_000), data_hora_termino: new Date(Date.now() + 3600 * 1000), created_at: entrada,
      pessoa: { nome: 'Vinicius Vilela Rufini', tipo_pessoa: 'visitante', foto_pessoa: null },
    },
    {
      id: 1000076, id_pessoa: 2000003, id_condominio: 1, is_prestador: 1, categorias: null,
      data_entrada: entrada, data_saida: null,
      data_hora_inicio: new Date(entrada.getTime() - 60_000), data_hora_termino: new Date(Date.now() + 3600 * 1000), created_at: entrada,
      pessoa: { nome: 'Rodrigo Alves', tipo_pessoa: 'prestador', foto_pessoa: null },
    },
  ];

  function build(funcionario: boolean) {
    const prisma: any = {
      isConnected: true,
      funcionarios: { findFirst: jest.fn(async () => (funcionario ? { id_condominio: 1 } : null)) },
      condominios: { findMany: jest.fn(async () => [{ id: 1, nome: 'Residencial Boa Vista', ativo: 1 }]), findFirst: jest.fn(async () => ({ id: 1, ativo: 1 })), findUnique: jest.fn(async () => ({ id: 1, ativo: 1 })) },
      moradores: { findMany: jest.fn(async () => []) },
      apartamentos_Users: { findMany: jest.fn(async () => [{ id_apto: 100, apartamento: { id_condominio: 1 } }]), findFirst: jest.fn(async () => ({ id: 1 })) },
      acessos_Facial: { findMany: jest.fn(async () => []) },
      visitantes: { findMany: jest.fn(async () => []) },
      visitas: { findMany: jest.fn(async () => visitas()) },
      pessoas: { findMany: jest.fn(async () => []) },
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    if (funcionario) (svc as any).condominioDoVinculoSeAtivo = jest.fn(async () => 1);
    return { svc, prisma };
  }

  for (const [ramo, funcionario] of [['morador', false], ['funcionário', true]] as const) {
    it(`${ramo}: a entrada da visita da portaria virtual sai como 'portaria_virtual'; a saída e as outras visitas, 'pin'`, async () => {
      const { svc, prisma } = build(funcionario);
      const eventos: any[] = await svc.getMeusEventos(20, 50, funcionario ? 'Funcionario' : undefined);
      const doVinicius = eventos.filter((e) => e.nome === 'Vinicius Vilela Rufini');
      expect(doVinicius.find((e) => e.evento === 'entrada')?.tipo_dispositivo).toBe('portaria_virtual');
      expect(doVinicius.find((e) => e.evento === 'saida')?.tipo_dispositivo).toBe('pin');
      expect(eventos.find((e) => e.nome === 'Rodrigo Alves' && e.evento === 'entrada')?.tipo_dispositivo).toBe('pin');
      // A coluna é lida do banco.
      expect(prisma.visitas.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ categorias: true }) }));
    });
  }
});
