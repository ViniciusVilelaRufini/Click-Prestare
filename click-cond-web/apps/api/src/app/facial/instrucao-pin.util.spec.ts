import { instrucaoPin } from './instrucao-pin.util';

const dahua = { nome: 'Portão Social', tipo: 'facial', fabricante: 'control_id', qr_no_facial: null };
const hik = { nome: 'Garagem', tipo: 'facial', fabricante: 'hikvision', qr_no_facial: null };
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
  it('com QR do passe', () => {
    expect(instrucaoPin([dahua], '123456', true)).toBe(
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

describe('instrucaoPinDoCondominio', () => {
  it('sem PIN, null e sem consulta', async () => {
    const findMany = jest.fn();
    expect(await instrucaoPinDoCondominio({ facial_Devices: { findMany } }, 1, null, false)).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
  it('carrega os terminais ativos do condomínio uma vez', async () => {
    const findMany = jest.fn().mockResolvedValue([dahua]);
    const r = await instrucaoPinDoCondominio({ facial_Devices: { findMany } }, 7, '654321', false);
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
  const social = { id: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null };
  const garagem = { id: 2, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: null };

  it('portão em conflito sai da instrução; o outro fica', () => {
    const r = instrucaoPin([social, garagem], '123456', false, new Map([[1, { conflito: true }]]));
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456.');
  });

  it('único portão em conflito: volta ao texto padrão', () => {
    expect(instrucaoPin([social], '123456', true, new Map([[1, { conflito: true }]]))).toBe('Digite no leitor do portão.');
  });

  it('PIN em ids_alheios do portão conta como conflito mesmo sem linha da visita', () => {
    expect(instrucaoPin([{ ...social, ids_alheios: '["123456"]' }], '123456', false)).toBe('Digite no leitor do portão.');
  });

  it('QR não gravado no único portão que lê QR: não cita o QR', () => {
    const r = instrucaoPin([social], '123456', true, new Map([[1, { qrNaoGravado: true }]]));
    expect(r).toBe('No facial do Portão Social, toque em Senha, digite 123456 no ID e de novo 123456 na senha.');
  });

  it('QR não gravado num portão, gravado no outro: o QR continua citado', () => {
    const r = instrucaoPin([social, garagem], '123456', true, new Map([[1, { qrNaoGravado: true }]]));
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
    expect(m.get(77)?.get(1)).toEqual({ conflito: true });
    expect(m.get(77)?.get(2)).toEqual({ qrNaoGravado: true });
    expect(m.get(77)?.has(3)).toBe(false);
    expect(m.get(78)?.get(1)).toEqual({});
  });

  it('estadoCredencialDasVisitas: falha na leitura = sem estado (instrução padrão por portão)', async () => {
    const findMany = jest.fn().mockRejectedValue(new Error('x'));
    const m = await estadoCredencialDasVisitas({ facial_Credenciais: { findMany } } as any, [{ id: 77, pin: '123456' }]);
    expect(m.size).toBe(0);
  });

  it('instrucaoPinDoCondominio com idVisita aplica o estado da visita', async () => {
    const devices = jest.fn().mockResolvedValue([social, garagem]);
    const cred = jest.fn().mockResolvedValue([{ id: 1, id_visita: 77, id_device: 1, id_no_aparelho: '123456', status: 'conflito', erro: null }]);
    const r = await instrucaoPinDoCondominio(
      { facial_Devices: { findMany: devices }, facial_Credenciais: { findMany: cred } } as any,
      7,
      '123456',
      false,
      77,
    );
    expect(r).toBe('No facial do Garagem, toque no teclado e digite 123456.');
    expect(devices.mock.calls[0][0].select).toMatchObject({ id: true, ids_alheios: true });
  });
});
