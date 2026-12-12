import { ConsentimentosService } from './consentimentos.service';

/**
 * C11 (12/12): a declaração de biometria do prestador (tela de prestadores) era só um INSERT — o
 * rosto só saía do terminal quando algum tick passasse. Agora a gravação dispara o sync da fonte certa
 * na hora, conferindo que o cadastro é do condomínio da rota.
 */
describe('ConsentimentosService.sincronizarRostoDoTerceiro', () => {
  function build(opts: { condPrestador?: number; condPessoa?: number; syncFalha?: boolean } = {}) {
    const prisma: any = {
      isConnected: true,
      prestadores_servico: { findUnique: jest.fn(async () => (opts.condPrestador ? { id_condominio: opts.condPrestador } : null)) },
      pessoas: { findUnique: jest.fn(async () => (opts.condPessoa ? { id_condominio: opts.condPessoa } : null)) },
    };
    const facial: any = {
      syncPrestadorServico: jest.fn(async () => {
        if (opts.syncFalha) throw new Error('agente fora');
        return {};
      }),
      syncPessoa: jest.fn(async () => ({})),
    };
    return { svc: new ConsentimentosService(prisma, facial), facial };
  }

  it('prestador de serviço do condomínio: syncPrestadorServico', async () => {
    const { svc, facial } = build({ condPrestador: 1 });
    await svc.sincronizarRostoDoTerceiro(1, 'prestador_servico', 5);
    expect(facial.syncPrestadorServico).toHaveBeenCalledWith(5);
    expect(facial.syncPessoa).not.toHaveBeenCalled();
  });

  it('pessoa do condomínio: syncPessoa', async () => {
    const { svc, facial } = build({ condPessoa: 1 });
    await svc.sincronizarRostoDoTerceiro(1, 'pessoa', 9);
    expect(facial.syncPessoa).toHaveBeenCalledWith(9);
  });

  it('cadastro de OUTRO condomínio (ou inexistente): não mexe', async () => {
    const { svc, facial } = build({ condPrestador: 2 });
    await svc.sincronizarRostoDoTerceiro(1, 'prestador_servico', 5);
    await svc.sincronizarRostoDoTerceiro(1, 'pessoa', 9);
    expect(facial.syncPrestadorServico).not.toHaveBeenCalled();
    expect(facial.syncPessoa).not.toHaveBeenCalled();
  });

  it('falha do sync nunca lança (a declaração já foi gravada; o tick re-tenta)', async () => {
    const { svc } = build({ condPrestador: 1, syncFalha: true });
    await expect(svc.sincronizarRostoDoTerceiro(1, 'prestador_servico', 5)).resolves.toBeUndefined();
  });
});
