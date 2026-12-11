/**
 * Decisão do dono 3 (LPR): (a) placa só abre para veículo ativo de morador com vínculo
 * ATUAL com a unidade; (b) placa que só casou depois da correção de OCR NÃO abre —
 * registra "placa parecida" para o porteiro; (c) vaga/visita só dentro da janela.
 */
import { moradorComVinculoAtual, vinculoVigente } from './lpr-vinculo.util';

let FacialService: any;

describe('LPR — segurança da placa (decisão 3)', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    process.env.PESSOAS_MIGRATION_ENABLED = 'false';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    delete process.env.PESSOAS_MIGRATION_ENABLED;
  });
  beforeEach(() => jest.setSystemTime(new Date('2026-07-20T13:00:00Z')));

  const DEVICE_LPR = { id: 42, id_condominio: 1, tipo: 'lpr', sentido: 'entrada', ativo: 1, confianca_minima: 0, id_area_social: null, webhook_token: 'tok-lpr' };

  function build(opts: { veiculo?: any; vaga?: any; vinculos?: Array<{ vencimento: Date | null }> } = {}) {
    const prisma: any = {
      isConnected: true,
      facial_Devices: { findFirst: jest.fn(async () => DEVICE_LPR), findMany: jest.fn(async () => []) },
      veiculos: { findMany: jest.fn(async () => (opts.veiculo ? [opts.veiculo] : [])) },
      vagas: { findFirst: jest.fn(async () => opts.vaga ?? null) },
      apartamentos_Users: { findMany: jest.fn(async () => opts.vinculos ?? []) },
      acessos_Facial: { create: jest.fn(async () => ({ id: 1 })), findFirst: jest.fn(async () => null) },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      moradores: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
      visitantes: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null), update: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })) },
      pessoas: { findUnique: jest.fn(async () => null) },
      visitas: { findFirst: jest.fn(async () => null), update: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const accessState: any = {
      shouldDebounce: jest.fn(() => false), checkAntiPassback: jest.fn(() => ({ ok: true })),
      hasPresenca: jest.fn(() => false), setPresenca: jest.fn(),
    };
    const svc = new FacialService(prisma, {} as any, { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any, { registrar: jest.fn() } as any, accessState, {} as any);
    return { svc, prisma };
  }
  const evento = (placa: string) => ({ event: 'entrada', placa, timestamp: new Date('2026-07-20T13:00:00Z').toISOString() });
  const gravados = (prisma: any) => prisma.acessos_Facial.create.mock.calls.map((c: any) => c[0].data);

  describe('(a) vínculo atual do morador', () => {
    const MORADOR = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1, id_user: 500, apartamento: '101' };

    it('vínculo vigente: abre como o morador', async () => {
      const { svc, prisma } = build({ veiculo: { id: 5, placa: 'ABC1D23', ativo: 1, morador: MORADOR }, vinculos: [{ vencimento: null }] });
      await svc.processWebhook('tok-lpr', evento('ABC1D23'));
      expect(gravados(prisma)).toEqual(expect.arrayContaining([expect.objectContaining({ id_pessoa: 11, evento: 'entrada' })]));
    });

    it('vínculo vencido: não abre e registra o motivo', async () => {
      const { svc, prisma } = build({
        veiculo: { id: 5, placa: 'ABC1D23', ativo: 1, morador: MORADOR },
        vinculos: [{ vencimento: new Date('2026-07-19T00:00:00Z') }],
      });
      await expect(svc.processWebhook('tok-lpr', evento('ABC1D23'))).rejects.toThrow(/vínculo/);
      const g = gravados(prisma);
      expect(g.some((x: any) => x.evento === 'entrada')).toBe(false);
      expect(g).toEqual(expect.arrayContaining([expect.objectContaining({ evento: 'negado', nome_pessoa: expect.stringMatching(/vínculo atual/) })]));
    });

    it('morador sem unidade (ficha vazia, conta sem vínculo): não abre', async () => {
      const { svc } = build({ veiculo: { id: 5, placa: 'ABC1D23', ativo: 1, morador: { ...MORADOR, apartamento: '' } }, vinculos: [] });
      await expect(svc.processWebhook('tok-lpr', evento('ABC1D23'))).rejects.toThrow();
    });

    it('titular da vaga sem vínculo atual também não abre pela vaga', async () => {
      const { svc } = build({
        vaga: { id: 3, placa: 'XYZ4E56', visitante: null, beneficiario: null, titular: { ...MORADOR, id: 77, apartamento: '' } },
      });
      await expect(svc.processWebhook('tok-lpr', evento('XYZ4E56'))).rejects.toThrow();
    });
  });

  describe('(b) correção de OCR não abre', () => {
    it('leitura "ABC10O3" casa com ABC1003 só pela correção → negado "placa parecida"', async () => {
      const MORADOR = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1, apartamento: '101' };
      const { svc, prisma } = build({ veiculo: { id: 5, placa: 'ABC1003', ativo: 1, morador: MORADOR } });
      await expect(svc.processWebhook('tok-lpr', evento('ABC10O3'))).rejects.toThrow(/parecida/i);
      const g = gravados(prisma);
      expect(g.some((x: any) => x.evento === 'entrada')).toBe(false);
      expect(g).toEqual(expect.arrayContaining([
        expect.objectContaining({ evento: 'negado', nome_pessoa: expect.stringMatching(/Placa parecida.*ABC10O3.*ABC1003.*Ana/) }),
      ]));
    });
  });

  describe('(c) vaga só dentro da janela', () => {
    it('a consulta da vaga exige a janela vigente (inicio ≤ agora ≤ fim)', async () => {
      const { svc, prisma } = build();
      await expect(svc.processWebhook('tok-lpr', evento('XYZ4E56'))).rejects.toThrow();
      const where = prisma.vagas.findFirst.mock.calls[0][0].where;
      expect(JSON.stringify(where.AND)).toMatch(/inicio/);
      expect(JSON.stringify(where.AND)).toMatch(/fim/);
    });
  });

  describe('moradorComVinculoAtual / vinculoVigente', () => {
    const quando = new Date('2026-07-20T13:00:00Z');
    it('vence hoje ainda vale; ontem não', () => {
      expect(vinculoVigente({ vencimento: new Date('2026-07-20T00:00:00Z') }, quando)).toBe(true);
      expect(vinculoVigente({ vencimento: new Date('2026-07-19T00:00:00Z') }, quando)).toBe(false);
    });
    it('outro condomínio não vale', async () => {
      await expect(moradorComVinculoAtual({}, { id: 1, id_condominio: 2, apartamento: '1' }, 1, quando)).resolves.toBe(false);
    });
  });
});
