import { instrucaoPin } from './instrucao-pin.util';

// C1: o Agente Local do condomínio declarou `credencial_facial` (sem isso nenhum facial é citado).
const dahua = { nome: 'Portão Social', tipo: 'facial', fabricante: 'control_id', qr_no_facial: null, agente_credencial: true };
const hik = { nome: 'Garagem', tipo: 'facial', fabricante: 'hikvision', qr_no_facial: null, agente_credencial: true };
const leitor = { nome: 'Leitor', tipo: 'qrcode_reader', fabricante: 'dahua', qr_no_facial: null };

describe('instrucaoPin', () => {
  it('id_e_senha', () => {
    expect(instrucaoPin([{ ...dahua, fabricante: 'intelbras' }], '123456', false)).toBe(
      'No facial do Portão Social, toque em Senha, digite 123456 no ID e de novo 123456 na senha.',
    );
  });
  it('so_pin', () => {
    expect(instrucaoPin([dahua], '123456', false)).toBe('No facial do Portão Social, toque no teclado e digite 123456.');
  });
  it('leitor e nenhum voltam ao texto de hoje', () => {
    expect(instrucaoPin([leitor], '123456', false)).toBe('Digite no leitor do portão.');
    expect(instrucaoPin([], '123456', true)).toBe('Digite no leitor do portão.');
  });
  it('com QR do passe (Control iD com o QR ligado pelo síndico)', () => {
    expect(instrucaoPin([{ ...dahua, qr_no_facial: 'le' }], '123456', true)).toBe(
      'No facial do Portão Social, toque no teclado e digite 123456. Ou mostre o QR do passe para a câmera do facial.',
    );
  });
  it('sem QR no facial não acrescenta', () => {
    expect(instrucaoPin([hik], '123456', true)).not.toContain('QR');
  });
  it('dois portões, uma frase por portão', () => {
    const r = instrucaoPin([dahua, { ...dahua, nome: 'Garagem' }], '123456', false);
    expect(r).toContain('Portão Social');
    expect(r).toContain('Garagem');
  });
});

import { instrucaoPinDoCondominio } from './instrucao-pin.util';

/** Estado compartilhado falso com o que o Agente Local declarou (C1). */
const estadoAgente = (declara: boolean | null) => ({
  findUnique: jest.fn(async ({ where }: any) =>
    declara === null || !String(where.chave).startsWith('facial:agente-credencial:')
      ? null
      : { chave: where.chave, valor: JSON.stringify(declara), expira_em: new Date(Date.now() + 60_000), consumido_em: null },
  ),
});

describe('instrucaoPinDoCondominio', () => {
  it('sem PIN, null e sem consulta', async () => {
    const findMany = jest.fn();
    expect(await instrucaoPinDoCondominio({ facial_Devices: { findMany } }, 1, null, false)).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
  it('carrega os terminais ativos do condomínio uma vez', async () => {
    const findMany = jest.fn().mockResolvedValue([dahua]);
    const r = await instrucaoPinDoCondominio({ facial_Devices: { findMany }, estado_Compartilhado: estadoAgente(true) } as any, 7, '654321', false);
    expect(r).toBe('No facial do Portão Social, toque no teclado e digite 654321.');
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 7, ativo: 1 });
  });
  it('falha na consulta cai no texto de hoje', async () => {
    const findMany = jest.fn().mockRejectedValue(new Error('x'));
    expect(await instrucaoPinDoCondominio({ facial_Devices: { findMany } }, 7, '654321', false)).toBe('Digite no leitor do portão.');
  });
});

import { estadoCredencialDasVisitas } from './instrucao-pin.util';

describe('Task 9: instrução por visita (conflito e QR não gravado)', () => {
  const social = { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null, agente_credencial: true };
  const garagem = { id: 2, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: 'le', agente_credencial: true };

  it('portão em conflito sai da instrução; o outro fica', () => {
    const r = instrucaoPin(
      [social, garagem],
      '123456',
      false,
      new Map([
        [1, { status: 'conflito', conflito: true }],
        [2, { status: 'gravada' }],
      ]),
    );
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456.');
  });

  it('único portão em conflito: volta ao texto padrão', () => {
    expect(instrucaoPin([social], '123456', true, new Map([[1, { status: 'conflito', conflito: true }]]))).toBe('Digite no leitor do portão.');
  });

  it('PIN em ids_alheios do portão conta como conflito mesmo sem linha da visita', () => {
    expect(instrucaoPin([{ ...social, ids_alheios: '["123456"]' }], '123456', false)).toBe('Digite no leitor do portão.');
  });

  it('QR não gravado no único portão que lê QR: não cita o QR', () => {
    const r = instrucaoPin([social], '123456', true, new Map([[1, { status: 'gravada', qrNaoGravado: true }]]));
    expect(r).toBe('No facial do Portão Social, toque em Senha, digite 123456 no ID e de novo 123456 na senha.');
  });

  it('QR não gravado num portão, gravado no outro: o QR continua citado', () => {
    const r = instrucaoPin(
      [social, garagem],
      '123456',
      true,
      new Map([
        [1, { status: 'gravada', qrNaoGravado: true }],
        [2, { status: 'gravada' }],
      ]),
    );
    expect(r).toContain('Ou mostre o QR do passe para a câmera do facial.');
  });

  it('estadoCredencialDasVisitas: última linha do PIN atual por portão; outro PIN não conta', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 1, id_visita: 77, id_device: 1, id_no_aparelho: '123456', status: 'erro', erro: 'x' },
      { id: 2, id_visita: 77, id_device: 1, id_no_aparelho: '123456', status: 'conflito', erro: null },
      { id: 3, id_visita: 77, id_device: 2, id_no_aparelho: '123456', status: 'gravada', erro: 'qr_nao_gravado' },
      { id: 4, id_visita: 77, id_device: 3, id_no_aparelho: '111111', status: 'conflito', erro: null },
      { id: 5, id_visita: 78, id_device: 1, id_no_aparelho: '222222', status: 'gravada', erro: null },
    ]);
    const m = await estadoCredencialDasVisitas({ facial_Credenciais: { findMany } } as any, [
      { id: 77, pin: '123456' },
      { id: 78, pin: '222222' },
    ]);
    expect(findMany.mock.calls[0][0].where).toEqual({ id_visita: { in: [77, 78] } });
    expect(m.get(77)?.get(1)).toEqual({ status: 'conflito', conflito: true });
    expect(m.get(77)?.get(2)).toEqual({ status: 'gravada', qrNaoGravado: true });
    expect(m.get(77)?.has(3)).toBe(false);
    expect(m.get(78)?.get(1)).toEqual({ status: 'gravada' });
  });

  it('estadoCredencialDasVisitas: falha na leitura = sem estado (instrução padrão por portão)', async () => {
    const findMany = jest.fn().mockRejectedValue(new Error('x'));
    const m = await estadoCredencialDasVisitas({ facial_Credenciais: { findMany } } as any, [{ id: 77, pin: '123456' }]);
    expect(m.size).toBe(0);
  });

  it('instrucaoPinDoCondominio com idVisita aplica o estado da visita', async () => {
    const devices = jest.fn().mockResolvedValue([social, garagem]);
    const cred = jest.fn().mockResolvedValue([
      { id: 1, id_visita: 77, id_device: 1, id_no_aparelho: '123456', status: 'conflito', erro: null },
      { id: 2, id_visita: 77, id_device: 2, id_no_aparelho: '123456', status: 'gravada', erro: null },
    ]);
    const r = await instrucaoPinDoCondominio(
      { facial_Devices: { findMany: devices }, facial_Credenciais: { findMany: cred }, estado_Compartilhado: estadoAgente(true) } as any,
      7,
      '123456',
      false,
      77,
    );
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456.');
    expect(devices.mock.calls[0][0].select).toMatchObject({ id: true, ids_alheios: true });
  });
});

describe('C1: Agente Local sem credencial_facial', () => {
  const social = { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null };

  it('facial sem a declaração do agente (false ou desconhecida) não é citado nem conta o QR', () => {
    expect(instrucaoPin([{ ...social, agente_credencial: false }], '123456', true)).toBe('Digite no leitor do portão.');
    expect(instrucaoPin([{ ...social, agente_credencial: null }], '123456', true)).toBe('Digite no leitor do portão.');
    expect(instrucaoPin([social], '123456', true)).toBe('Digite no leitor do portão.');
  });

  it('devicesParaInstrucao marca os terminais com o que o agente do condomínio declarou', async () => {
    const devices = jest.fn().mockResolvedValue([{ ...social }]);
    for (const declara of [true, false, null]) {
      const r = await instrucaoPinDoCondominio(
        { facial_Devices: { findMany: devices }, estado_Compartilhado: estadoAgente(declara) } as any,
        7,
        '123456',
        false,
      );
      expect(r === 'Digite no leitor do portão.').toBe(declara !== true);
    }
  });
});

describe('I3: só cita portão onde a credencial DAQUELA visita está gravada', () => {
  const social = { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null, agente_credencial: true, sentido: 'entrada', categorias: null };
  const garagem = { id: 2, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: 'le', agente_credencial: true, sentido: 'auto', categorias: null };
  const saida = { id: 3, nome: 'Saída', tipo: 'facial', fabricante: 'control_id', qr_no_facial: null, agente_credencial: true, sentido: 'saida', categorias: null };

  it('com linhas: portão com linha erro (nunca confirmada) não é citado; o gravado é', () => {
    const r = instrucaoPin(
      [social, garagem],
      '123456',
      true,
      new Map([
        [1, { status: 'erro' }],
        [2, { status: 'gravada' }],
      ]),
    );
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456. Ou mostre o QR do passe para a câmera do facial.');
  });

  it('com linhas: portão sem linha da visita não é citado', () => {
    const r = instrucaoPin([social, garagem], '123456', false, new Map([[2, { status: 'gravada' }]]));
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456.');
  });

  it('com linhas: só erro em todos → texto padrão', () => {
    expect(instrucaoPin([social], '123456', true, new Map([[1, { status: 'erro' }]]))).toBe('Digite no leitor do portão.');
  });

  it('sem linhas (visita recém-criada): cita os portões de entrada/auto onde ela será enviada; saída fica de fora', () => {
    const r = instrucaoPin([social, garagem, saida], '123456', false);
    expect(r).toContain('Portão Social');
    expect(r).toContain('Garagem');
    expect(r).not.toContain('Saída');
  });

  it('sem linhas: portão cuja regra não permite a categoria da visita não é citado', () => {
    const soMorador = { ...garagem, categorias: ['morador'] };
    const comVisitante = { ...social, categorias: ['morador', 'visitante'] };
    expect(instrucaoPin([soMorador, comVisitante], '123456', false)).toBe(
      'No facial do Portão Social, toque em Senha, digite 123456 no ID e de novo 123456 na senha.',
    );
    // Prestador: o portão só de visitante não vale.
    expect(instrucaoPin([comVisitante], '123456', false, undefined, 'prestador')).toBe('Digite no leitor do portão.');
  });

  it('devicesParaInstrucao traz sentido e as categorias das regras ativas de cada terminal', async () => {
    const devices = jest.fn().mockResolvedValue([
      { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null, sentido: 'entrada' },
      { id: 2, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: null, sentido: 'entrada' },
    ]);
    const regras = jest.fn().mockResolvedValue([
      { permitir_morador: 1, permitir_visitante: 0, permitir_prestador: 0, permitir_funcionario: 0, dispositivos: [{ id_dispositivo: 2 }] },
    ]);
    const r = await instrucaoPinDoCondominio(
      { facial_Devices: { findMany: devices }, regras_Acesso: { findMany: regras }, estado_Compartilhado: estadoAgente(true) } as any,
      7,
      '123456',
      false,
    );
    expect(r).toBe('No facial do Portão Social, toque em Senha, digite 123456 no ID e de novo 123456 na senha.');
    expect(devices.mock.calls[0][0].select).toMatchObject({ sentido: true });
    expect(regras.mock.calls[0][0].where).toMatchObject({ id_condominio: 7, ativo: 1 });
  });

  it('regras que não puderam ser lidas: nenhum portão citado na visita sem linhas (falha fechado)', async () => {
    const devices = jest.fn().mockResolvedValue([
      { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null, sentido: 'entrada' },
    ]);
    const regras = jest.fn().mockRejectedValue(new Error('x'));
    const r = await instrucaoPinDoCondominio(
      { facial_Devices: { findMany: devices }, regras_Acesso: { findMany: regras }, estado_Compartilhado: estadoAgente(true) } as any,
      7,
      '123456',
      false,
    );
    expect(r).toBe('Digite no leitor do portão.');
  });
});
