import { ConsentimentosController, ConsentimentosCondominioController } from './consentimentos.controller';

describe('ConsentimentosController & ConsentimentosCondominioController', () => {
  let controllerUser: ConsentimentosController;
  let controllerCond: ConsentimentosCondominioController;
  let serviceMock: any;
  let terceirosServiceMock: any;

  beforeEach(() => {
    serviceMock = {
      pendentes: jest.fn().mockResolvedValue({ precisaAceitar: false }),
      registrar: jest.fn().mockResolvedValue({ ok: true }),
      revogarBiometria: jest.fn().mockResolvedValue({ ok: true, removed: true }),
      sincronizarRostoDoTerceiro: jest.fn().mockResolvedValue(undefined),
    };

    terceirosServiceMock = {
      registrar: jest.fn().mockResolvedValue({ ok: true }),
      consultar: jest.fn().mockResolvedValue({ declarado: true, biometria: true, maiorIdade: true }),
    };

    controllerUser = new ConsentimentosController(serviceMock);
    controllerCond = new ConsentimentosCondominioController(serviceMock, terceirosServiceMock);
  });

  it('permite registrar declaração de terceiro com operador', async () => {
    const user: any = { role: 'sindico', typeAccess: 'Sindico', user: { id: 10, name: 'Síndico João' } };
    const body: any = {
      tipoPessoa: 'visitante',
      idPessoa: 5,
      doc: '12345678900',
      biometria: true,
      maiorIdade: true,
    };

    const res = await controllerCond.registrarTerceiro(1, body, user);
    expect(res).toEqual({ ok: true });
    expect(terceirosServiceMock.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        idCondominio: 1,
        tipoPessoa: 'visitante',
        idPessoa: 5,
        biometria: true,
        maiorIdade: true,
        declaradoPorId: 10,
      }),
    );
  });

  it('permite consultar status de terceiro por operador', async () => {
    const user: any = { role: 'funcionario', user: { id: 2 } };
    const res = await controllerCond.statusTerceiro(1, 'visitante', '5', '12345678900', user);
    expect(res).toEqual({ declarado: true, biometria: true, maiorIdade: true });
    expect(terceirosServiceMock.consultar).toHaveBeenCalledWith({
      idCondominio: 1,
      tipoPessoa: 'visitante',
      idPessoa: 5,
      doc: '12345678900',
    });
  });

  it('porteiro do console: declarado_por_id fica nulo (schema: null para porteiro)', async () => {
    const porteiro: any = { sub: 7, nome: 'Portaria', id_condominio: 1, turno: 'Manha', tipo_sub: 'funcionario_portaria' };
    const body: any = { tipoPessoa: 'visitante', idPessoa: 5, biometria: true, maiorIdade: true };
    await controllerCond.registrarTerceiro(1, body, porteiro);
    expect(terceirosServiceMock.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ declaradoPorId: null, declaradoPorNome: 'Portaria' }),
    );
  });

  it('síndico do app: declarado_por_id é o Users.id', async () => {
    const sindico: any = { sub: 10, typeAccess: 'Sindico', user: { id: 10, name: 'Síndico João' } };
    const body: any = { tipoPessoa: 'visitante', idPessoa: 5, biometria: true, maiorIdade: true };
    await controllerCond.registrarTerceiro(1, body, sindico);
    expect(terceirosServiceMock.registrar).toHaveBeenCalledWith(expect.objectContaining({ declaradoPorId: 10 }));
  });

  // C11 (12/12): a declaração gravada não mexia no terminal — revogar deixava o rosto abrindo o portão.
  it('com a fonte do cadastro, ressincroniza o rosto dela depois de gravar a declaração', async () => {
    const porteiro: any = { sub: 7, nome: 'Portaria', id_condominio: 1, tipo_sub: 'funcionario_portaria' };
    const body: any = { tipoPessoa: 'prestador', idPessoa: 5, biometria: false, maiorIdade: false, fonte: 'prestador_servico' };
    await controllerCond.registrarTerceiro(1, body, porteiro);
    expect(serviceMock.sincronizarRostoDoTerceiro).toHaveBeenCalledWith(1, 'prestador_servico', 5);
  });

  it('sem a fonte (ou fonte desconhecida): não adivinha a tabela', async () => {
    const porteiro: any = { sub: 7, nome: 'Portaria', id_condominio: 1, tipo_sub: 'funcionario_portaria' };
    await controllerCond.registrarTerceiro(1, { tipoPessoa: 'prestador', idPessoa: 5, biometria: false, maiorIdade: false } as any, porteiro);
    await controllerCond.registrarTerceiro(1, { tipoPessoa: 'prestador', idPessoa: 5, biometria: false, maiorIdade: false, fonte: 'x' } as any, porteiro);
    expect(serviceMock.sincronizarRostoDoTerceiro).not.toHaveBeenCalled();
  });
});
