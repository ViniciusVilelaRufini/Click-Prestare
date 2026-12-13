/**
 * A6 — a varredura horária também tira do aparelho quem ainda existe no banco
 * mas NÃO pode mais ter rosto (revogado, vencido, bloqueado), em todas as marcas
 * que listam usuários. Antes ela só apagava quem sumiu do banco.
 */
import { rostosQueNaoDeviamEstar } from './revogados-no-aparelho.util';

let FacialService: any;

describe('FacialService — varredura horária remove revogados/vencidos/bloqueados (A6)', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => jest.useRealTimers());

  const DEVICE = (fabricante: string) => ({
    id: 7, id_condominio: 1, nome: `Terminal ${fabricante}`, tipo: 'facial', fabricante, ativo: 1,
    ip: '10.0.0.9', porta: 80, api_user: 'admin', api_password: 'x',
  });

  function build(device: any, idsNoAparelho: string[]) {
    const prisma: any = {
      isConnected: true,
      // Sem credencial de PIN/QR gravada (Facial_Credenciais).
      facial_Credenciais: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), create: jest.fn(async (a: any) => a.data), update: jest.fn(async (a: any) => a.data), updateMany: jest.fn(async () => ({ count: 0 })) },
      facial_Devices: { findMany: jest.fn(async () => [device]) },
      moradores: { findMany: jest.fn(async () => [{ id: 1, face_id: 'morador_1' }, { id: 5, face_id: 'morador_5' }]) },
      visitantes: { findMany: jest.fn(async () => [{ id: 2, face_id: 'visitante_2' }]) },
      prestadores_servico: { findMany: jest.fn(async () => [{ id: 3, face_id: 'prestador_servico_3' }]) },
      pessoas: { findMany: jest.fn(async () => [{ id: 42, face_id: 'pessoa_42' }, { id: 43, face_id: 'pessoa_43' }]) },
    };
    const client: any = {
      listUserIds: jest.fn(async () => idsNoAparelho),
      removeUsers: jest.fn(async () => undefined),
    };
    const svc = new FacialService(
      prisma, client, { sendPushNotification: jest.fn() } as any, { consumeForDevice: jest.fn() } as any,
      { registrar: jest.fn(async () => undefined) } as any, { shouldDebounce: jest.fn(() => false) } as any,
      { isOnline: jest.fn(() => true) } as any,
    );
    // Quem pode ter rosto: morador 1, visitante 2, pessoa 43. Revogados: morador 5
    // (revogado pelo operador), prestador 3 (fora do dia), pessoa 42 (bloqueada/vencida).
    svc.moradorAindaPodeTerRosto = jest.fn(async (id: number) => id === 1);
    svc.visitanteAindaPodeTerRosto = jest.fn(async () => true);
    svc.prestadorAindaPodeTerRosto = jest.fn(async () => false);
    svc.pessoaAindaPodeTerRosto = jest.fn(async (id: number) => id === 43);
    svc.syncMorador = jest.fn(async () => ({ ok: true }));
    svc.syncVisitante = jest.fn(async () => ({ ok: true }));
    svc.syncPrestadorServico = jest.fn(async () => ({ ok: true }));
    svc.syncPessoa = jest.fn(async () => ({ ok: true }));
    return { svc, client };
  }

  const TODOS = ['morador_1', 'morador_5', 'visitante_2', 'prestador_servico_3', 'pessoa_42', 'pessoa_43'];

  it.each(['intelbras', 'dahua', 'hikvision', 'controlid'])(
    '%s: revogado/vencido/bloqueado passa pelo sync (que remove); legítimo fica',
    async (fab) => {
      const { svc, client } = build(DEVICE(fab), TODOS);
      await svc.tickFantasmas();
      expect(svc.syncPessoa).toHaveBeenCalledWith(42, { deviceIds: [7] });
      expect(svc.syncPessoa).not.toHaveBeenCalledWith(43, expect.anything());
      expect(svc.syncMorador).toHaveBeenCalledWith(5, { deviceIds: [7] });
      expect(svc.syncMorador).not.toHaveBeenCalledWith(1, expect.anything());
      expect(svc.syncPrestadorServico).toHaveBeenCalledWith(3, { deviceIds: [7] });
      expect(svc.syncVisitante).not.toHaveBeenCalled();
      // Nenhum legítimo vira "fantasma".
      expect(client.removeUsers).not.toHaveBeenCalled();
    },
  );

  it('falha ao avaliar uma linha não apaga ninguém (sem remoção em massa por erro de leitura)', async () => {
    const r = await rostosQueNaoDeviamEstar(
      [{ fonte: 'pessoa', id: 1, face_id: 'pessoa_1' }, { fonte: 'pessoa', id: 2, face_id: 'pessoa_2' }],
      async (_f, id) => { if (id === 1) throw new Error('db'); return false; },
    );
    expect(r.map((l) => l.id)).toEqual([2]);
  });

  it('respeita o teto por passada', async () => {
    const linhas = Array.from({ length: 10 }, (_, i) => ({ fonte: 'pessoa' as const, id: i + 1, face_id: `pessoa_${i + 1}` }));
    const r = await rostosQueNaoDeviamEstar(linhas, async () => false, 3);
    expect(r).toHaveLength(3);
  });
});
