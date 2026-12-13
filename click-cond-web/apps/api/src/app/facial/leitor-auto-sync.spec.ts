/**
 * N3 — no leitor `auto`, a visita de um dia que já entrou fica no aparelho só até o
 * fim do dia da entrada (Brasília), não até entrada + 24 h.
 */
let FacialService: any;

describe('pushPessoaToDevices — leitor auto, prazo pós-entrada (N3)', () => {
  // 15:00 em Brasília.
  const AGORA = new Date('2026-12-11T18:00:00Z');
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => jest.useRealTimers());
  beforeEach(() => jest.setSystemTime(AGORA));

  function montar() {
    const device = { id: 900, id_condominio: 1, ip: '10.0.0.5', porta: 80, api_user: 'a', api_password: 'a', fabricante: 'intelbras', ativo: 1, tipo: 'facial', sentido: 'auto' };
    const prisma: any = {
      pessoas: { findUnique: jest.fn(), update: jest.fn() },
      visitas: { findMany: jest.fn() },
      // Sem credencial de PIN/QR gravada (Facial_Credenciais).
      facial_Credenciais: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), create: jest.fn(async (a: any) => a.data), update: jest.fn(async (a: any) => a.data), updateMany: jest.fn(async () => ({ count: 0 })) },
      facial_Devices: { findMany: jest.fn().mockResolvedValue([device]) },
      vagas: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      regras_Acesso: { findMany: jest.fn().mockResolvedValue([]) },
      isConnected: true,
    };
    const client: any = {
      enrollPerson: jest.fn().mockResolvedValue({ faceId: 'pessoa_30' }),
      updatePerson: jest.fn().mockResolvedValue(undefined),
      removePerson: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new FacialService(
      prisma, client, {} as any, {} as any, {} as any, {} as any,
      { isDeviceOnline: () => true } as any, { assertCondominio: async () => true } as any,
      { autorizouBiometria: async () => true } as any, { autorizouBiometria: async () => true } as any,
    );
    jest.spyOn(svc as any, 'fetchPhotoAsBase64').mockResolvedValue('b64');
    jest.spyOn(svc as any, 'pessoaAindaPodeTerRosto').mockResolvedValue(true);
    return { svc, client };
  }

  const pessoa = (termino: Date) => ({
    id: 30, id_condominio: 1, nome: 'Visita', foto_pessoa: 'http://f.jpg', face_id: null, tipo_pessoa: 'visitante',
    visitas: [{
      id: 60, liberado: 1, bloqueado: 0,
      data_hora_inicio: new Date('2026-12-11T11:00:00Z'), // 08:00 BRT
      data_hora_termino: termino,
      data_entrada: new Date('2026-12-11T13:00:00Z'), // entrou 10:00 BRT
      data_saida: null, dias_semana: null,
      // Já entrou e a janela acabou: só para sair.
    }],
  });

  // Regressão 11/12 (I2): o limite no fim do dia prendia dentro quem saía depois da meia-noite.
  it('visita de um dia: 1 uso até entrada + 24 h (sai depois da meia-noite)', async () => {
    const { svc, client } = montar();
    await svc.pushPessoaToDevices(pessoa(new Date('2026-12-11T17:00:00Z'))); // terminou 14:00 BRT
    const [, dados] = client.enrollPerson.mock.calls[0];
    expect(dados.userTimes).toBe(1);
    expect(dados.validTo).toBe('2026-12-12 10:00:00');
  });

  it('visita que vale além de hoje: continua entrada + 24 h', async () => {
    const { svc, client } = montar();
    // Termina amanhã, mas hoje é dia não autorizado? Não: aqui só importa que ela está dentro e sem
    // liberação de entrada agora — fora da janela de hoje (inicio amanhã).
    const p = pessoa(new Date('2026-12-13T17:00:00Z'));
    p.visitas[0].data_hora_inicio = new Date('2026-12-12T11:00:00Z');
    await svc.pushPessoaToDevices(p);
    const [, dados] = client.enrollPerson.mock.calls[0];
    expect(dados.validTo).toBe('2026-12-12 10:00:00');
  });
});
