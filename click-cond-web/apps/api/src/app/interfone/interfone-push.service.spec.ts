import { INTERFONE_VERSAO_APP, INTERFONE_VERSAO_CADASTRO, INTERFONE_VERSAO_PEDIDO, InterfonePushService } from './interfone-push.service';

type U = { id: number; fcm_token: string | null; interfone_receber: number };
type D = { id: number; id_user: number; fcm_token: string; plataforma: string | null; voip_token: string | null; interfone_versao: number };

function montar(usuarios: U[], aparelhos: D[]) {
  const prisma: any = {
    users: {
      findMany: jest.fn(async ({ where }: any) =>
        usuarios.filter(
          (u) =>
            where.id.in.includes(u.id) &&
            (where.interfone_receber === undefined || u.interfone_receber === where.interfone_receber),
        ),
      ),
    },
    users_Devices: {
      findMany: jest.fn(async ({ where }: any) => aparelhos.filter((a) => where.id_user.in.includes(a.id_user))),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  const notifications = {
    enviarDados: jest.fn(async () => 'ok' as const),
    enviarParaAparelho: jest.fn(async () => ({})),
  };
  const svc = new InterfonePushService(prisma, notifications as any);
  const apns = { enviar: jest.fn(async () => ({ status: 200 })) };
  svc.apns = apns;
  svc.agora = () => 1_800_000_000_000;
  return { svc, prisma, notifications, apns };
}

const DADOS = { tipo: 'facial_unidade', unidade: 'Bloco A · Apto 106', portao: 'Portão social', condominio: 'Residencial Teste' };

describe('InterfonePushService.tocar', () => {
  const usuarios: U[] = [
    { id: 1, fcm_token: 'f-ios', interfone_receber: 1 },
    { id: 2, fcm_token: 'f-and1', interfone_receber: 1 },
    { id: 3, fcm_token: 'f-and0', interfone_receber: 1 },
  ];
  const aparelhos: D[] = [
    { id: 11, id_user: 1, fcm_token: 'f-ios', plataforma: 'iOS', voip_token: 'voip-1', interfone_versao: 1 },
    { id: 12, id_user: 2, fcm_token: 'f-and1', plataforma: 'android', voip_token: null, interfone_versao: 1 },
    { id: 13, id_user: 3, fcm_token: 'f-and0', plataforma: 'android', voip_token: null, interfone_versao: 0 },
  ];

  it('iOS v1 com voip → VoIP; Android v1 → dados; Android v0 → push comum', async () => {
    const { svc, notifications, apns } = montar(usuarios, aparelhos);
    const r = await svc.tocar(42, [1, 2, 3], DADOS);
    expect(r).toEqual({ tocou: 2, semApp: 1, ids: [1, 2], alerta: 0 });

    expect(apns.enviar).toHaveBeenCalledTimes(1);
    const [token, corpo, prioridade, opcoes] = (apns.enviar.mock.calls as any[])[0];
    expect(token).toBe('voip-1');
    expect(corpo).toEqual({ aps: {}, type: 'interfone_chamada', id: '42', ...DADOS });
    expect(prioridade).toBe(10);
    expect(opcoes).toMatchObject({ topico: 'br.com.clickprestare.app.voip', tipo: 'voip' });
    expect(opcoes.expiracao).toBe(1_800_000_000 + 60);

    expect(notifications.enviarDados).toHaveBeenCalledTimes(1);
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-and1', { type: 'interfone_chamada', id: '42', ...DADOS });

    expect(notifications.enviarParaAparelho).toHaveBeenCalledTimes(1);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(
      'f-and0',
      'Visitante chamando no portão',
      'Atualize o app para atender pelo celular.',
      { type: 'interfone_perdida', id: '42' },
    );
  });

  it('usuário com interfone_receber=0 não recebe nada', async () => {
    const { svc, notifications, apns } = montar(
      [{ id: 1, fcm_token: 'f-ios', interfone_receber: 0 }, usuarios[1]],
      aparelhos,
    );
    const r = await svc.tocar(42, [1, 2], DADOS);
    expect(r).toEqual({ tocou: 1, semApp: 0, ids: [2], alerta: 0 });
    expect(apns.enviar).not.toHaveBeenCalled();
    expect(notifications.enviarDados).toHaveBeenCalledTimes(1);
  });

  it('ignorarPreferencia (emergência do responsável): toca mesmo com interfone_receber=0; sem a opção, não toca', async () => {
    const desligado = [{ id: 1, fcm_token: 'f-ios', interfone_receber: 0 }, usuarios[1]];
    const sem = montar(desligado, aparelhos);
    await expect(sem.svc.tocar(42, [1, 2], DADOS, { ignorarPreferencia: false })).resolves.toEqual({ tocou: 1, semApp: 0, ids: [2], alerta: 0 });
    await expect(sem.svc.podemTocar([1, 2])).resolves.toEqual([2]);

    const com = montar(desligado, aparelhos);
    await expect(com.svc.tocar(42, [1, 2], DADOS, { ignorarPreferencia: true })).resolves.toEqual({ tocou: 2, semApp: 0, ids: [1, 2], alerta: 0 });
    expect(com.apns.enviar).toHaveBeenCalledTimes(1);
    await expect(com.svc.podemTocar([1, 2], { ignorarPreferencia: true })).resolves.toEqual([1, 2]);
  });

  it('usuário deslogado (Users.fcm_token null) não recebe nada', async () => {
    const { svc, notifications } = montar([{ id: 2, fcm_token: null, interfone_receber: 1 }], aparelhos);
    expect(await svc.tocar(42, [2], DADOS)).toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
    expect(notifications.enviarDados).not.toHaveBeenCalled();
  });

  it('envio que falhou não conta como tocou; token VoIP morto sai do aparelho', async () => {
    const { svc, prisma, notifications, apns } = montar(usuarios.slice(0, 2), aparelhos);
    apns.enviar.mockResolvedValueOnce({ status: 410 } as any);
    notifications.enviarDados.mockResolvedValueOnce('falha' as any);
    // 14/12: o iPhone do token morto recebe o alerta comum no lugar (alerta: 1), mas
    // não conta como tocou — a chamada segue indo à portaria como antes.
    expect(await svc.tocar(42, [1, 2], DADOS)).toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 1 });
    expect(prisma.users_Devices.updateMany).toHaveBeenCalledWith({
      where: { voip_token: 'voip-1' },
      data: { voip_token: null },
    });
  });

  describe('14/12: VoIP que não saiu → alerta comum no mesmo iPhone (nunca silêncio)', () => {
    const soIphone = () => montar([usuarios[0]], [aparelhos[0]]);
    const ALERTA_DA_CHAMADA = ['f-ios', 'Visitante chamando no portão', 'Toque para atender.', { type: 'interfone_chamada', id: '42', ...DADOS }];

    it.each([
      ['token morto (410)', { status: 410 }],
      ['token morto (400 BadDeviceToken)', { status: 400, motivo: 'BadDeviceToken' }],
      ['APNs recusou (500)', { status: 500, motivo: 'InternalServerError' }],
      ['APNs recusou (429)', { status: 429, motivo: 'TooManyRequests' }],
      ['400 que não é token morto', { status: 400, motivo: 'BadTopic' }],
      ['sem a chave do APNs (não enviou)', { status: 0, motivo: 'sem-chave' }],
      ['rede caída nas duas tentativas (não enviou)', { status: 0, motivo: 'rede' }],
    ])('%s: manda o alerta com os dados da chamada; não conta como tocou', async (_nome, resposta) => {
      const { svc, notifications, apns } = soIphone();
      apns.enviar.mockResolvedValueOnce(resposta as any);
      (notifications.enviarParaAparelho as jest.Mock).mockResolvedValue('msg-id' as any);
      await expect(svc.tocar(42, [1], DADOS)).resolves.toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 1 });
      expect(notifications.enviarParaAparelho).toHaveBeenCalledTimes(1);
      expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(...ALERTA_DA_CHAMADA);
    });

    it('portaria chamando: o alerta de reserva leva o texto da portaria', async () => {
      const { svc, notifications, apns } = soIphone();
      apns.enviar.mockResolvedValueOnce({ status: 500 } as any);
      await svc.tocar(42, [1], { ...DADOS, tipo: 'portaria_unidade', portao: 'Portaria' });
      expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(
        'f-ios',
        'A portaria está chamando',
        'Toque para atender.',
        expect.objectContaining({ type: 'interfone_chamada', id: '42', tipo: 'portaria_unidade' }),
      );
    });

    it.each([
      ['timeout (o APNs pode ter aceitado)', { status: 0, motivo: 'timeout' }],
      ['stream fechado sem resposta', { status: 0, motivo: 'fechado' }],
    ])('%s: resultado desconhecido, sem alerta de reserva', async (_nome, resposta) => {
      const { svc, notifications, apns } = soIphone();
      apns.enviar.mockResolvedValueOnce(resposta as any);
      await expect(svc.tocar(42, [1], DADOS)).resolves.toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
      expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
    });

    it('alerta de reserva que também falhou: alerta 0', async () => {
      const { svc, notifications, apns } = soIphone();
      apns.enviar.mockResolvedValueOnce({ status: 500 } as any);
      (notifications.enviarParaAparelho as jest.Mock).mockResolvedValue(null as any);
      await expect(svc.tocar(42, [1], DADOS)).resolves.toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
    });

    it('VoIP 200 não manda alerta', async () => {
      const { svc, notifications } = soIphone();
      await expect(svc.tocar(42, [1], DADOS)).resolves.toEqual({ tocou: 1, semApp: 0, ids: [1], alerta: 0 });
      expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
    });
  });

  it('app antigo quando quem liga é a portaria: texto da portaria', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.tocar(42, [3], { ...DADOS, tipo: 'portaria_unidade', portao: 'Portaria' });
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(
      'f-and0',
      'A portaria está chamando',
      'Atualize o app para atender pelo celular.',
      { type: 'interfone_perdida', id: '42' },
    );
  });

  it('iPhone com app novo sem voip_token: alerta "Toque para atender" com os dados da chamada; conta como tocou', async () => {
    const { svc, notifications, apns } = montar(
      [{ id: 4, fcm_token: 'f-ios-sem', interfone_receber: 1 }],
      [{ id: 14, id_user: 4, fcm_token: 'f-ios-sem', plataforma: 'iOS', voip_token: null, interfone_versao: 1 }],
    );
    (notifications.enviarParaAparelho as jest.Mock).mockResolvedValue('msg-id' as any);
    // 14/12: continua em tocou (comportamento de antes), e agora também em `alerta`.
    await expect(svc.tocar(42, [4], DADOS)).resolves.toEqual({ tocou: 1, semApp: 0, ids: [4], alerta: 1 });
    expect(apns.enviar).not.toHaveBeenCalled();
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('f-ios-sem', 'Visitante chamando no portão', 'Toque para atender.', {
      type: 'interfone_chamada',
      id: '42',
      ...DADOS,
    });
    await svc.tocar(43, [4], { ...DADOS, tipo: 'portaria_unidade', portao: 'Portaria' });
    expect(notifications.enviarParaAparelho).toHaveBeenLastCalledWith(
      'f-ios-sem',
      'A portaria está chamando',
      'Toque para atender.',
      expect.objectContaining({ type: 'interfone_chamada', id: '43', tipo: 'portaria_unidade' }),
    );
  });

  it('alerta do iPhone sem voip_token que não saiu não conta como tocou', async () => {
    const { svc, notifications } = montar(
      [{ id: 4, fcm_token: 'f-ios-sem', interfone_receber: 1 }],
      [{ id: 14, id_user: 4, fcm_token: 'f-ios-sem', plataforma: 'ios', voip_token: null, interfone_versao: 1 }],
    );
    (notifications.enviarParaAparelho as jest.Mock).mockResolvedValue(null as any);
    await expect(svc.tocar(42, [4], DADOS)).resolves.toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
  });

  it('podemTocar: só quem tem aparelho com interfone novo (iPhone com ou sem voip_token)', async () => {
    const { svc } = montar(
      [...usuarios, { id: 4, fcm_token: 'f-ios-sem', interfone_receber: 1 }, { id: 5, fcm_token: 'f5', interfone_receber: 0 }],
      [
        ...aparelhos,
        { id: 14, id_user: 4, fcm_token: 'f-ios-sem', plataforma: 'ios', voip_token: null, interfone_versao: 1 },
        { id: 15, id_user: 5, fcm_token: 'f5', plataforma: 'android', voip_token: null, interfone_versao: 1 },
      ],
    );
    await expect(svc.podemTocar([1, 2, 3, 4, 5])).resolves.toEqual([1, 2, 4]);
  });

  it('podemReceberPedido: só quem tem o app com a tela do pedido (v2), Android ou iPhone, sem mandar nada', async () => {
    const { svc, notifications, apns, prisma } = montar(
      [...usuarios, { id: 4, fcm_token: 'f-ios2', interfone_receber: 1 }, { id: 5, fcm_token: 'f5', interfone_receber: 0 }, { id: 6, fcm_token: 'f6', interfone_receber: 1 }],
      [
        ...aparelhos,
        { id: 14, id_user: 4, fcm_token: 'f-ios2', plataforma: 'iOS', voip_token: null, interfone_versao: INTERFONE_VERSAO_PEDIDO },
        { id: 15, id_user: 5, fcm_token: 'f5', plataforma: 'android', voip_token: null, interfone_versao: INTERFONE_VERSAO_PEDIDO },
        { id: 16, id_user: 6, fcm_token: 'f6', plataforma: 'android', voip_token: null, interfone_versao: INTERFONE_VERSAO_PEDIDO },
      ],
    );
    // 1 e 2 têm só o interfone v1 (sem a tela do pedido), 3 não tem interfone, 5 desligou o interfone.
    await expect(svc.podemReceberPedido([1, 2, 3, 4, 5, 6])).resolves.toEqual([4, 6]);
    expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
    expect(notifications.enviarDados).not.toHaveBeenCalled();
    expect(apns.enviar).not.toHaveBeenCalled();
    prisma.users.findMany.mockRejectedValueOnce(new Error('banco fora'));
    await expect(svc.podemReceberPedido([4])).resolves.toEqual([]);
  });

  it('INTERFONE_VERSAO_CADASTRO é 3 (o app que avisa que Autorizar cadastra o visitante)', () => {
    expect(INTERFONE_VERSAO_CADASTRO).toBe(3);
  });

  it('todosCadastram: true só quando TODO aparelho com a tela do pedido tem a v3; v2 em qualquer um → false', async () => {
    const us: U[] = [
      { id: 4, fcm_token: 'f4', interfone_receber: 1 },
      { id: 5, fcm_token: 'f5', interfone_receber: 1 },
      { id: 6, fcm_token: 'f6', interfone_receber: 1 },
      { id: 7, fcm_token: 'f7', interfone_receber: 0 },
      { id: 8, fcm_token: 'f8', interfone_receber: 1 },
    ];
    const ds: D[] = [
      { id: 14, id_user: 4, fcm_token: 'f4', plataforma: 'iOS', voip_token: null, interfone_versao: 3 },
      { id: 15, id_user: 5, fcm_token: 'f5', plataforma: 'android', voip_token: null, interfone_versao: 3 },
      { id: 16, id_user: 6, fcm_token: 'f6', plataforma: 'android', voip_token: null, interfone_versao: 2 },
      // 7 desligou o interfone (não recebe o pedido): a v2 dele não conta.
      { id: 17, id_user: 7, fcm_token: 'f7', plataforma: 'android', voip_token: null, interfone_versao: 2 },
      // 8 tem o app sem a tela do pedido (v1): só recebe "Atualize o app" e não autoriza.
      { id: 18, id_user: 8, fcm_token: 'f8', plataforma: 'android', voip_token: null, interfone_versao: 1 },
    ];
    const { svc, notifications, prisma } = montar(us, ds);
    await expect(svc.todosCadastram([4, 5])).resolves.toBe(true);
    await expect(svc.todosCadastram([4, 5, 7, 8])).resolves.toBe(true);
    // Um aparelho v2 (tela antiga: "Abre o portão uma vez") entre os que recebem → não cadastra.
    await expect(svc.todosCadastram([4, 5, 6])).resolves.toBe(false);
    // Ninguém com a tela → false; lista vazia → false; banco fora → false.
    await expect(svc.todosCadastram([8])).resolves.toBe(false);
    await expect(svc.todosCadastram([])).resolves.toBe(false);
    prisma.users.findMany.mockRejectedValueOnce(new Error('banco fora'));
    await expect(svc.todosCadastram([4])).resolves.toBe(false);
    expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
    // Quem tem a v2 continua recebendo o pedido (a tela de Autorizar/Negar).
    await expect(svc.podemReceberPedido([4, 5, 6])).resolves.toEqual([4, 5, 6]);
  });

  it('lista vazia não consulta o banco', async () => {
    const { svc, prisma } = montar(usuarios, aparelhos);
    expect(await svc.tocar(42, [], DADOS)).toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
    expect(prisma.users.findMany).not.toHaveBeenCalled();
  });

  it('aparelho sem registro em Users_Devices usa Users.fcm_token (push comum)', async () => {
    const { svc, notifications } = montar([{ id: 9, fcm_token: 'f-velho', interfone_receber: 1 }], []);
    expect(await svc.tocar(42, [9], DADOS)).toEqual({ tocou: 0, semApp: 1, ids: [], alerta: 0 });
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('f-velho', expect.any(String), expect.any(String), {
      type: 'interfone_perdida',
      id: '42',
    });
  });
});

describe('InterfonePushService.fim e perdida', () => {
  const usuarios: U[] = [
    { id: 1, fcm_token: 'f-ios', interfone_receber: 1 },
    { id: 2, fcm_token: 'f-and1', interfone_receber: 1 },
  ];
  const aparelhos: D[] = [
    { id: 11, id_user: 1, fcm_token: 'f-ios', plataforma: 'ios', voip_token: 'voip-1', interfone_versao: 1 },
    { id: 12, id_user: 2, fcm_token: 'f-and1', plataforma: 'android', voip_token: null, interfone_versao: 1 },
  ];

  it('fim: dados interfone_fim só no Android; iPhone não recebe nada', async () => {
    const { svc, notifications, apns } = montar(usuarios, aparelhos);
    await svc.fim(42, [1, 2]);
    expect(notifications.enviarDados).toHaveBeenCalledTimes(1);
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-and1', { type: 'interfone_fim', id: '42' });
    expect(apns.enviar).not.toHaveBeenCalled();
    expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
  });

  it('perdida: push comum com a hora em todos os aparelhos', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.perdida(42, [1, 2], '14:05');
    expect(notifications.enviarParaAparelho).toHaveBeenCalledTimes(2);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(
      'f-ios',
      'Interfone',
      'Chamada perdida do portão às 14:05',
      { type: 'interfone_perdida', id: '42' },
    );
  });

  it('nunca lança (banco fora)', async () => {
    const { svc, prisma } = montar(usuarios, aparelhos);
    prisma.users.findMany.mockRejectedValue(new Error('banco fora'));
    await expect(svc.tocar(42, [1], DADOS)).resolves.toEqual({ tocou: 0, semApp: 0, ids: [], alerta: 0 });
    await expect(svc.fim(42, [1])).resolves.toBeUndefined();
    await expect(svc.perdida(42, [1], '10:00')).resolves.toBeUndefined();
  });
});

describe('InterfonePushService.pedido e pedidoFim (pedido do portão)', () => {
  const usuarios: U[] = [
    { id: 1, fcm_token: 'f-ios', interfone_receber: 1 },
    { id: 2, fcm_token: 'f-and2', interfone_receber: 1 },
    { id: 3, fcm_token: 'f-and0', interfone_receber: 1 },
    { id: 4, fcm_token: 'f-desligou', interfone_receber: 0 },
    { id: 5, fcm_token: 'f-and1', interfone_receber: 1 },
    { id: 6, fcm_token: 'f-ios1', interfone_receber: 1 },
  ];
  const aparelhos: D[] = [
    { id: 11, id_user: 1, fcm_token: 'f-ios', plataforma: 'iOS', voip_token: 'voip-1', interfone_versao: 2 },
    { id: 12, id_user: 2, fcm_token: 'f-and2', plataforma: 'android', voip_token: null, interfone_versao: 2 },
    { id: 13, id_user: 3, fcm_token: 'f-and0', plataforma: 'android', voip_token: null, interfone_versao: 0 },
    { id: 14, id_user: 4, fcm_token: 'f-desligou', plataforma: 'android', voip_token: null, interfone_versao: 2 },
    { id: 15, id_user: 5, fcm_token: 'f-and1', plataforma: 'android', voip_token: null, interfone_versao: 1 },
    { id: 16, id_user: 6, fcm_token: 'f-ios1', plataforma: 'ios', voip_token: 'voip-6', interfone_versao: 1 },
  ];
  const PEDIDO = {
    id_chamada: 42,
    unidade: 'Bloco A · Apto 106',
    condominio: 'Residencial Teste',
    portao: 'Portão social',
    nome: 'Rodrigo',
    motivo: null,
    tipo: 'entrega',
    foto_url: 'https://foto?assinada=1',
  };
  const CONTEUDO = {
    type: 'interfone_pedido',
    id: '77',
    id_chamada: '42',
    unidade: 'Bloco A · Apto 106',
    condominio: 'Residencial Teste',
    portao: 'Portão social',
    nome: 'Rodrigo',
    motivo: '',
    tipo: 'entrega',
    foto_url: 'https://foto?assinada=1',
    cadastrar: 'false',
    documento: '',
    empresa: '',
    consentimento_rosto: '',
    esperado: 'false',
  };
  const ALERTA_ANTIGO = 'Visitante no portão: Rodrigo. Atualize o app Prestare para responder.';

  it('pedido da portaria virtual que cadastra: cadastrar, documento e empresa vão nos dados (texto, como todo dado do FCM)', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.pedido(77, [2], { ...PEDIDO, cadastrar: true, documento: '12.345.678-9', empresa: 'Mercado Livre' });
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(
      'f-and2',
      expect.any(String),
      expect.any(String),
      { ...CONTEUDO, cadastrar: 'true', documento: '12.345.678-9', empresa: 'Mercado Livre' },
    );
  });

  it('auditoria 01/12 B13: CPF no motivo sai mascarado nos dados e no texto do alerta; telefone fica', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.pedido(77, [2], { ...PEDIDO, motivo: 'visita, CPF 529.982.247-25, fone (17) 99660-8148' });
    const [, , texto, dados] = (notifications.enviarParaAparelho.mock.calls as any[]).find((c) => c[0] === 'f-and2');
    expect(dados.motivo).toBe('visita, CPF ***.***.*47-25, fone (17) 99660-8148');
    expect(texto).toContain('CPF ***.***.*47-25');
    expect(JSON.stringify(notifications.enviarParaAparelho.mock.calls)).not.toContain('529.982');
  });

  // C16 (12/12): o selo vai como campo próprio e o texto do aviso o leva só por esse campo.
  it('esperado_hoje vai nos dados (esperado: true/false) e no texto do aviso, fora do motivo', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.pedido(77, [2], { ...PEDIDO, motivo: 'Visita', esperado_hoje: true });
    const [, , texto, dados] = (notifications.enviarParaAparelho.mock.calls as any[]).find((c) => c[0] === 'f-and2');
    // Lente segurança-LGPD (12/12): o app das lojas não lê `esperado` — o motivo dos dados (a tela do pedido)
    // leva o selo calculado aqui; motivo_sem_selo é o motivo cru para o app que mostrar o selo à parte.
    expect(dados).toMatchObject({ esperado: 'true', motivo: 'Convite de hoje · Visita', motivo_sem_selo: 'Visita' });
    // Revisão 12/12: o selo vem ANTES do nome, fora do trecho ditado (o motivo vai entre parênteses no fim).
    expect(texto).toBe('Convite de hoje: Rodrigo pede para entrar (Visita). Toque para responder.');
    notifications.enviarParaAparelho.mockClear();
    await svc.pedido(77, [2], { ...PEDIDO, motivo: 'Visita', esperado_hoje: false });
    const [, , semSelo, dadosSem] = (notifications.enviarParaAparelho.mock.calls as any[]).find((c) => c[0] === 'f-and2');
    expect(semSelo).toBe('Rodrigo pede para entrar (Visita). Toque para responder.');
    expect(dadosSem).toMatchObject({ motivo: 'Visita' });
    expect(dadosSem).not.toHaveProperty('motivo_sem_selo');
  });

  it('consentimento_rosto do visitante vai nos dados como texto (true/false; vazio quando não perguntado)', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    await svc.pedido(77, [2], { ...PEDIDO, cadastrar: true, consentimento_rosto: false });
    await svc.pedido(77, [2], { ...PEDIDO, cadastrar: true, consentimento_rosto: true });
    const dados = (notifications.enviarParaAparelho.mock.calls as any[]).map((c) => c[3].consentimento_rosto);
    expect(dados).toEqual(['false', 'true']);
  });

  it('INTERFONE_VERSAO_PEDIDO é 2 e o toque das chamadas continua exigindo só a 1', () => {
    expect(INTERFONE_VERSAO_PEDIDO).toBe(2);
    expect(INTERFONE_VERSAO_APP).toBe(1);
  });

  it('app com a tela do pedido (v2): Android e iPhone → alerta com os dados interfone_pedido em texto (o sistema mostra com o app fechado); nunca VoIP nem só dados', async () => {
    const { svc, notifications, apns } = montar(usuarios, aparelhos);
    const r = await svc.pedido(77, [1, 2, 3, 4, 5, 6], PEDIDO);
    expect(apns.enviar).not.toHaveBeenCalled();
    // Push só de dados no Android não aparece com o app em segundo plano ou fechado (sem navegador no isolate).
    expect(notifications.enviarDados).not.toHaveBeenCalled();
    const ALERTA = ['Entrega no portão', 'Rodrigo pede para entrar. Toque para responder.', CONTEUDO];
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('f-ios', ...ALERTA);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('f-and2', ...ALERTA);
    const doAndroid = (notifications.enviarParaAparelho.mock.calls as any[]).find((c) => c[0] === 'f-and2');
    for (const v of Object.values(doAndroid[3])) expect(typeof v).toBe('string');
    // interfone_receber = 0 não recebe.
    const tokens = [...(notifications.enviarDados.mock.calls as any[]), ...(notifications.enviarParaAparelho.mock.calls as any[])].map((c) => c[0]);
    expect(tokens).not.toContain('f-desligou');
    expect(r.ids).toEqual([1, 2]);
  });

  it('card ao vivo: o aparelho que ficou com o card não recebe o aviso; os outros seguem como antes e o alcance conta os dois', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    const abrirPortao = jest.fn(async () => new Set(['f-ios']));
    (svc as any).cardAoVivo = { abrirPortao };
    const card = { bloco: 'A', apto: '106', idCondominio: 1, solicitadoEm: new Date(1_800_000_000_000), fotoOrigem: 'interfone/fotos/1.jpg' };
    const r = await svc.pedido(77, [1, 2, 3, 4, 5, 6], { ...PEDIDO, card });

    // Só quem recebe o interfone (o 4 desligou) vai ao card, com o aviso de hoje como reserva.
    expect(abrirPortao).toHaveBeenCalledWith(
      expect.objectContaining({ id: 77, nome: 'Rodrigo', tipoTexto: 'Entrega', bloco: 'A', apto: '106', idCondominio: 1, fotoOrigem: 'interfone/fotos/1.jpg' }),
      [1, 2, 3, 5, 6],
      { titulo: 'Entrega no portão', corpo: 'Rodrigo pede para entrar. Toque para responder.', dados: CONTEUDO },
    );
    const tokens = (notifications.enviarParaAparelho.mock.calls as any[]).map((c) => c[0]);
    expect(tokens).not.toContain('f-ios');
    expect(tokens).toContain('f-and2');
    // O bloco `card` nunca vai ao celular.
    for (const c of notifications.enviarParaAparelho.mock.calls as any[]) expect(c[3]?.card).toBeUndefined();
    expect(r.ids).toEqual([1, 2]);
    expect(r.alcance.apps).toBe(2);
  });

  it('card ao vivo falhou ao abrir: todos recebem o aviso, como antes', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    (svc as any).cardAoVivo = { abrirPortao: jest.fn(async () => { throw new Error('APNs fora'); }) };
    const card = { bloco: 'A', apto: '106', idCondominio: 1, solicitadoEm: new Date(1_800_000_000_000), fotoOrigem: null };
    const r = await svc.pedido(77, [1, 2], { ...PEDIDO, card });
    const tokens = (notifications.enviarParaAparelho.mock.calls as any[]).map((c) => c[0]);
    expect(tokens).toEqual(expect.arrayContaining(['f-ios', 'f-and2']));
    expect(r.ids).toEqual([1, 2]);
  });

  it('app sem a tela do pedido (v1, e o sem interfone): alerta comum "Atualize o app", sem tipo especial; alcance conta os dois grupos', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    const r = await svc.pedido(77, [1, 2, 3, 4, 5, 6], PEDIDO);
    for (const token of ['f-and1', 'f-ios1', 'f-and0']) {
      expect(notifications.enviarParaAparelho).toHaveBeenCalledWith(token, 'Interfone', ALERTA_ANTIGO);
    }
    const doV1 = (notifications.enviarParaAparelho.mock.calls as any[]).filter((c) => c[0] === 'f-and1');
    expect(doV1).toHaveLength(1);
    expect(doV1[0]).toHaveLength(3);
    expect(notifications.enviarDados).not.toHaveBeenCalledWith('f-and1', expect.anything());
    expect(r.alcance).toEqual({ apps: 2, antigos: 3 });
  });

  it('alcance conta só os envios que saíram', async () => {
    const { svc, notifications } = montar(usuarios, aparelhos);
    (notifications.enviarParaAparelho as jest.Mock).mockImplementation(async (token: string) =>
      token === 'f-and1' || token === 'f-and2' ? null : {},
    );
    const r = await svc.pedido(77, [1, 2, 3, 5, 6], PEDIDO);
    expect(r).toEqual({ ids: [1], alcance: { apps: 1, antigos: 2 } });
  });

  it('título pelo tipo e motivo no texto quando há', async () => {
    const { svc, notifications } = montar(usuarios.slice(0, 1), aparelhos);
    await svc.pedido(77, [1], { ...PEDIDO, tipo: 'visita', motivo: 'Aniversário' });
    expect(notifications.enviarParaAparelho).toHaveBeenLastCalledWith(
      'f-ios',
      'Visita no portão',
      'Rodrigo pede para entrar (Aniversário). Toque para responder.',
      expect.objectContaining({ type: 'interfone_pedido', motivo: 'Aniversário', tipo: 'visita' }),
    );
    await svc.pedido(78, [1], { ...PEDIDO, tipo: 'servico' });
    expect(notifications.enviarParaAparelho).toHaveBeenLastCalledWith('f-ios', 'Prestador no portão', expect.any(String), expect.anything());
    await svc.pedido(79, [1], { ...PEDIDO, tipo: 'outro', foto_url: null });
    expect(notifications.enviarParaAparelho).toHaveBeenLastCalledWith(
      'f-ios',
      'Pedido no portão',
      expect.any(String),
      expect.objectContaining({ foto_url: '' }),
    );
  });

  it('pedidoFim: dados interfone_pedido_fim só nos aparelhos com a tela do pedido (v2, Android e iPhone)', async () => {
    const { svc, notifications, apns } = montar(usuarios, aparelhos);
    await svc.pedidoFim(77, [1, 2, 3, 5, 6]);
    expect(notifications.enviarDados).toHaveBeenCalledTimes(2);
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-ios', { type: 'interfone_pedido_fim', id: '77' });
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-and2', { type: 'interfone_pedido_fim', id: '77' });
    expect(apns.enviar).not.toHaveBeenCalled();
    expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
  });

  it('regressão: aparelhos com interfone v1 e v2 continuam tocando nas chamadas (o v2 do pedido não muda o toque)', async () => {
    const { svc, notifications, apns } = montar(usuarios, aparelhos);
    const r = await svc.tocar(42, [1, 2, 5, 6], DADOS);
    expect(r).toEqual({ tocou: 4, semApp: 0, ids: [1, 2, 5, 6], alerta: 0 });
    expect(apns.enviar).toHaveBeenCalledTimes(2);
    expect((apns.enviar.mock.calls as any[]).map((c) => c[0]).sort()).toEqual(['voip-1', 'voip-6']);
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-and1', expect.objectContaining({ type: 'interfone_chamada' }));
    expect(notifications.enviarDados).toHaveBeenCalledWith('f-and2', expect.objectContaining({ type: 'interfone_chamada' }));
    await expect(svc.podemTocar([1, 2, 5, 6])).resolves.toEqual([1, 2, 5, 6]);
    notifications.enviarDados.mockClear();
    await svc.fim(42, [2, 5]);
    expect((notifications.enviarDados.mock.calls as any[]).map((c) => c[0]).sort()).toEqual(['f-and1', 'f-and2']);
  });

  it('nunca lança (banco fora)', async () => {
    const { svc, prisma } = montar(usuarios, aparelhos);
    prisma.users.findMany.mockRejectedValue(new Error('banco fora'));
    await expect(svc.pedido(77, [1], PEDIDO)).resolves.toEqual({ ids: [], alcance: { apps: 0, antigos: 0 } });
    await expect(svc.pedidoFim(77, [1])).resolves.toBeUndefined();
  });
});
