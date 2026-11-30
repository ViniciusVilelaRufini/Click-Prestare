import { MobileAuthService } from './mobile-auth.service';

/**
 * Feed do app ("Meus eventos") — onda DADOS item 5 + pedidos do dono (30/11):
 *  - a entrada da visita liberada pelo interfone diz por onde: 'portaria_virtual' /
 *    'portaria_interfone' / 'morador_interfone' (+ metodo_label), não "PIN / Manual";
 *  - a foto dessa entrada é a da chamada (recorte aprovado > snapshot), senão a da Pessoa — o
 *    caso do Rodrigo (30/11 12:39, 'Interfone (morador)', Pessoa sem foto) saía só com a inicial;
 *  - cada item traz `id_visita`: a visita que o app abre em GET /visitantes/:id, só dentro do
 *    escopo de quem consulta (morador: a unidade dele); morador/fora do escopo: null.
 */
describe('MobileAuthService.getMeusEventos — entradas pelo interfone e id_visita', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const entrada = new Date(Date.now() - 3600 * 1000);
  const FOTO_CHAMADA = 'https://b.s3.amazonaws.com/interfone/rosto/64.jpg';
  const visita = (o: any) => ({
    id_condominio: 1, is_prestador: 0, data_saida: null, data_hora_inicio: new Date(entrada.getTime() - 60_000),
    data_hora_termino: new Date(Date.now() + 3600 * 1000), created_at: entrada, ...o,
  });
  const visitas = () => [
    visita({ id: 300, id_pessoa: 7, id_apartamento: 100, categorias: 'Interfone (morador)', data_entrada: entrada, pessoa: { nome: 'Rodrigo', tipo_pessoa: 'visitante', foto_pessoa: null } }),
    visita({ id: 301, id_pessoa: 8, id_apartamento: 100, categorias: 'Portaria (interfone)', data_entrada: new Date(entrada.getTime() - 600_000), pessoa: { nome: 'Bruna Portaria', tipo_pessoa: 'visitante', foto_pessoa: 'https://b.s3.amazonaws.com/visitantes/bruna.jpg' } }),
    // Visita que o morador criou para OUTRA unidade (user = ele): aparece, mas sem id_visita.
    visita({ id: 302, id_pessoa: 9, id_apartamento: 200, categorias: null, data_entrada: new Date(entrada.getTime() - 900_000), pessoa: { nome: 'Carla Outra', tipo_pessoa: 'visitante', foto_pessoa: null } }),
    // Visita mais antiga da Pessoa 10 e a mais recente: o facial dela aponta para a mais recente.
    visita({ id: 303, id_pessoa: 10, id_apartamento: 100, categorias: null, data_entrada: null, created_at: new Date(entrada.getTime() - 86400_000) }),
    visita({ id: 304, id_pessoa: 10, id_apartamento: 100, categorias: null, data_entrada: null, pessoa: { nome: 'Diego Facial', tipo_pessoa: 'visitante', foto_pessoa: null } }),
  ].map((v) => ({ pessoa: { nome: 'X', tipo_pessoa: 'visitante', foto_pessoa: null }, ...v }));

  function build(funcionario: boolean) {
    const acessos = jest.fn(async ({ where }: any) => {
      if (where?.face_id?.startsWith === 'interfone:') {
        return [{ id_pessoa: 7, id_condominio: 1, face_id: 'interfone:morador:64', timestamp: new Date(entrada.getTime() - 3000) }];
      }
      if (JSON.stringify(where).includes('"id_morador":{"in"')) {
        return [{ id: 50, id_pessoa: 1, id_condominio: 1, nome_pessoa: 'Eu Morador', evento: 'entrada', tipo_pessoa: 'morador', tipo_dispositivo: 'facial', confianca: 0.9, timestamp: new Date(entrada.getTime() - 120_000) }];
      }
      return [
        { id: 60, id_pessoa: 10, id_condominio: 1, nome_pessoa: 'Diego Facial', evento: 'entrada', tipo_pessoa: 'visitante', tipo_dispositivo: 'facial', confianca: 0.9, timestamp: new Date(Date.now() - 1800 * 1000) },
      ];
    });
    const prisma: any = {
      isConnected: true,
      funcionarios: { findFirst: jest.fn(async () => (funcionario ? { id_condominio: 1 } : null)) },
      condominios: { findMany: jest.fn(async () => [{ id: 1, nome: 'Boa Vista' }]) },
      moradores: { findMany: jest.fn(async () => (funcionario ? [] : [{ id: 1, foto_pessoa: null, user: { photo: null } }])) },
      apartamentos_Users: { findMany: jest.fn(async () => [{ id_apto: 100 }]) },
      acessos_Facial: { findMany: acessos },
      visitantes: { findMany: jest.fn(async () => []) },
      visitas: { findMany: jest.fn(async () => visitas()) },
      interfone_Pedidos: { findMany: jest.fn(async () => []) },
      interfone_Chamadas: { findMany: jest.fn(async () => [{ id: 64, foto: FOTO_CHAMADA }]) },
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    if (funcionario) (svc as any).condominioDoVinculoSeAtivo = jest.fn(async () => 1);
    return { svc, prisma };
  }

  for (const [ramo, funcionario] of [['morador', false], ['funcionário', true]] as const) {
    describe(ramo, () => {
      it('caso do Rodrigo: entrada pelo morador na chamada, foto da chamada, método "Morador"', async () => {
        const { svc } = build(funcionario);
        const eventos: any[] = await svc.getMeusEventos(20, 50, funcionario ? 'Funcionario' : undefined);
        const rodrigo = eventos.find((e) => e.nome === 'Rodrigo' && e.evento === 'entrada');
        expect(rodrigo.foto).toBe(FOTO_CHAMADA);
        expect(rodrigo.tipo_dispositivo).toBe('morador_interfone');
        expect(rodrigo.metodo_label).toBe('Morador');
        expect(rodrigo.id_visita).toBe(300);
      });

      it("'Portaria (interfone)': método 'portaria_interfone' / 'Portaria'; sem foto da chamada fica a da Pessoa", async () => {
        const { svc } = build(funcionario);
        const eventos: any[] = await svc.getMeusEventos(20, 50, funcionario ? 'Funcionario' : undefined);
        const bruna = eventos.find((e) => e.nome === 'Bruna Portaria');
        expect(bruna.tipo_dispositivo).toBe('portaria_interfone');
        expect(bruna.metodo_label).toBe('Portaria');
        expect(bruna.foto).toBe('https://b.s3.amazonaws.com/visitantes/bruna.jpg');
      });

      it('evento do facial com o id da Pessoa: id_visita = a visita mais recente dela no escopo', async () => {
        const { svc } = build(funcionario);
        const eventos: any[] = await svc.getMeusEventos(20, 50, funcionario ? 'Funcionario' : undefined);
        expect(eventos.find((e) => e.nome === 'Diego Facial').id_visita).toBe(304);
      });
    });
  }

  it('morador: visita de outra unidade e o próprio evento do morador saem com id_visita null', async () => {
    const { svc } = build(false);
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    expect(eventos.find((e) => e.nome === 'Carla Outra').id_visita).toBeNull();
    expect(eventos.find((e) => e.categoria === 'voce').id_visita).toBeNull();
  });

  it('funcionário: a do mesmo condomínio, de qualquer unidade, abre', async () => {
    const { svc } = build(true);
    const eventos: any[] = await svc.getMeusEventos(20, 50, 'Funcionario');
    expect(eventos.find((e) => e.nome === 'Carla Outra').id_visita).toBe(302);
  });
});
