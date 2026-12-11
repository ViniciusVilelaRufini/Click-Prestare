/**
 * Decisão do dono 4 (prof-2 P5): leitor (tag/QR/LPR) sem caminho e sem regra, com MAIS DE
 * UMA abertura ativa no condomínio, não aciona nada — registra "leitor sem configuração" e
 * avisa console + plantão (no máximo 1 vez por hora por leitor). Com exatamente uma
 * abertura, segue acionando como hoje.
 */
import { aberturasDoFallback } from './leitor-sem-configuracao.util';

let FacialService: any;

describe('leitor sem configuração (decisão 4)', () => {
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

  const LEITOR = { id: 10, id_condominio: 1, tipo: 'lpr', sentido: 'entrada', ativo: 1, confianca_minima: 0, nome: 'LPR Rua', webhook_token: 'tok' };
  const PORTAO_RUA = { id: 20, id_condominio: 1, tipo: 'botoeira', ativo: 1, nome: 'Portão Rua' };
  const PORTAO_PEDESTRE = { id: 21, id_condominio: 1, tipo: 'botoeira', ativo: 1, nome: 'Pedestres' };
  const MORADOR = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1, apartamento: '101' };

  function build(aberturas: any[]) {
    const prisma: any = {
      isConnected: true,
      facial_Devices: { findFirst: jest.fn(async () => LEITOR), findMany: jest.fn(async () => aberturas) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      veiculos: { findMany: jest.fn(async () => [{ id: 5, placa: 'ABC1D23', morador: MORADOR }]) },
      vagas: { findFirst: jest.fn(async () => null) },
      acessos_Facial: { create: jest.fn(async () => ({ id: 1 })), findFirst: jest.fn(async () => null) },
      moradores: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
      visitantes: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null), update: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const client: any = { triggerRelay: jest.fn(async () => ({ ok: true })) };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
    const svc = new FacialService(
      prisma, client, { sendPushNotification: jest.fn() } as any, { consumeForDevice: jest.fn(() => null) } as any,
      auditoria as any,
      { shouldDebounce: jest.fn(() => false), checkAntiPassback: jest.fn(() => ({ ok: true })), hasPresenca: jest.fn(() => false), setPresenca: jest.fn() } as any,
      {} as any, undefined, undefined, undefined, undefined, undefined, undefined, plantao,
    );
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    return { svc, prisma, client, auditoria, plantao };
  }
  const leitura = { event: 'entrada', placa: 'ABC1D23', timestamp: new Date().toISOString() };
  const esperar = () => new Promise((r) => jest.requireActual('timers').setImmediate(r));

  it('duas aberturas e nenhuma regra: não aciona nada, registra e avisa console + plantão', async () => {
    const { svc, prisma, client, auditoria, plantao } = build([PORTAO_RUA, PORTAO_PEDESTRE]);
    await svc.processWebhook('tok', leitura);
    await esperar();
    expect(client.triggerRelay).not.toHaveBeenCalled();
    const gravados = prisma.acessos_Facial.create.mock.calls.map((c: any) => c[0].data);
    expect(gravados).toEqual(expect.arrayContaining([
      expect.objectContaining({ nome_pessoa: expect.stringMatching(/Leitor sem configuração/) }),
    ]));
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'LEITOR_SEM_CONFIGURACAO', entidade_id: 10 }));
    expect(plantao.avisar).toHaveBeenCalledWith(
      expect.objectContaining({ idCondominio: 1, chave: 'leitor-sem-configuracao:10' }),
      expect.any(Date),
      60 * 60 * 1000,
    );
  });

  it('no máximo um aviso por hora por leitor', async () => {
    const { svc, auditoria, plantao } = build([PORTAO_RUA, PORTAO_PEDESTRE]);
    await svc.processWebhook('tok', leitura);
    await esperar();
    jest.setSystemTime(new Date(Date.now() + 20 * 1000)); // depois do cooldown da placa
    await svc.processWebhook('tok', { ...leitura, timestamp: new Date().toISOString() });
    await esperar();
    expect(auditoria.registrar.mock.calls.filter((c: any[]) => c[0].acao === 'LEITOR_SEM_CONFIGURACAO')).toHaveLength(1);
    expect(plantao.avisar).toHaveBeenCalledTimes(1);
  });

  it('exatamente uma abertura: segue acionando, sem alerta', async () => {
    const { svc, client, plantao } = build([PORTAO_RUA]);
    await svc.processWebhook('tok', leitura);
    await esperar();
    expect(client.triggerRelay).toHaveBeenCalledTimes(1);
    expect(plantao.avisar).not.toHaveBeenCalled();
  });

  it('aberturasDoFallback', () => {
    expect(aberturasDoFallback([])).toEqual({ acionar: [], semConfiguracao: false });
    expect(aberturasDoFallback([PORTAO_RUA])).toEqual({ acionar: [PORTAO_RUA], semConfiguracao: false });
    expect(aberturasDoFallback([PORTAO_RUA, PORTAO_PEDESTRE])).toEqual({ acionar: [], semConfiguracao: true });
  });
});
