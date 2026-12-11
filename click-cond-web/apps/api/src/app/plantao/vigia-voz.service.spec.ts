import { registrarBatimentoVoz } from '../interfone/batimento-voz';
import { VigiaVozService } from './vigia-voz.service';

const AGORA = Date.parse('2026-12-01T18:00:00.000Z');

function montar(env: string | null) {
  if (env === null) delete process.env['IA_PORTAO_CONDOMINIOS'];
  else process.env['IA_PORTAO_CONDOMINIOS'] = env;
  const prisma: any = {
    condominios: {
      findMany: jest.fn(async ({ where }: any) =>
        [{ id: 1, nome: 'Boa Vista' }, { id: 2, nome: 'Outro' }].filter((c) => where.id.in.includes(c.id)),
      ),
    },
    $queryRaw: jest.fn(async () => [{ ok: 1 }]),
  };
  const alerta: any = { avisar: jest.fn(async () => ({ avisados: 1 })) };
  const alarmes: any = { cancelarPorChave: jest.fn(async () => undefined) };
  const svc = new VigiaVozService(prisma, alerta, alarmes);
  (svc as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { svc, alerta, alarmes, prisma, escrever: (ms: number) => registrarBatimentoVoz((svc as any).estado, ms) };
}

describe('VigiaVozService', () => {
  const env = process.env['IA_PORTAO_CONDOMINIOS'];
  afterAll(() => { if (env === null) delete process.env['IA_PORTAO_CONDOMINIOS']; else process.env['IA_PORTAO_CONDOMINIOS'] = env; });

  it('batimento de 3 min atrás avisa o condomínio com IA', async () => {
    const { svc, alerta, escrever } = montar('1');
    await escrever(AGORA - 3 * 60_000);
    await svc.avisarSeFora(new Date(AGORA));
    expect(alerta.avisar).toHaveBeenCalledTimes(1);
    expect(alerta.avisar).toHaveBeenCalledWith(
      expect.objectContaining({ idCondominio: 1, chave: 'voz_fora', titulo: 'Portaria virtual fora do ar', alarme: 'voz_fora' }),
      expect.any(Date),
      60 * 60_000,
    );
  });

  it('batimento de 30 s não avisa e cancela o alarme "voz fora" aberto (a causa sumiu)', async () => {
    const { svc, alerta, alarmes, escrever } = montar('1');
    await escrever(AGORA - 30_000);
    await svc.avisarSeFora(new Date(AGORA));
    expect(alerta.avisar).not.toHaveBeenCalled();
    expect(alarmes.cancelarPorChave).toHaveBeenCalledWith(1, 'voz_fora', 'A portaria virtual voltou ao ar.');
  });

  it('sem sinal ou desconhecido não cancela', async () => {
    const { svc, alarmes, escrever } = montar('1');
    await svc.avisarSeFora(new Date(AGORA));
    await escrever(AGORA - 3 * 60_000);
    await svc.avisarSeFora(new Date(AGORA));
    expect(alarmes.cancelarPorChave).not.toHaveBeenCalled();
  });

  it('sem batimento (desconhecido) não avisa', async () => {
    const { svc, alerta } = montar('1');
    await svc.avisarSeFora(new Date(AGORA));
    expect(alerta.avisar).not.toHaveBeenCalled();
  });

  it('sem condomínio com IA não avisa; rodada passa pelo lock e nunca lança', async () => {
    const { svc, alerta, escrever } = montar(null);
    await escrever(AGORA - 3 * 60_000);
    await svc.avisarSeFora(new Date(AGORA));
    expect(alerta.avisar).not.toHaveBeenCalled();
    await expect(svc.rodada()).resolves.toBeUndefined();
  });

  it('rodada() faz a checagem pelo lock e nunca lança mesmo com o banco falhando', async () => {
    const { svc, alerta, escrever, prisma } = montar('1');
    await escrever(Date.now() - 3 * 60_000);
    await svc.rodada();
    expect(alerta.avisar).toHaveBeenCalledTimes(1);
    prisma.condominios.findMany.mockRejectedValue(new Error('banco fora'));
    await expect(svc.rodada()).resolves.toBeUndefined();
  });
});
