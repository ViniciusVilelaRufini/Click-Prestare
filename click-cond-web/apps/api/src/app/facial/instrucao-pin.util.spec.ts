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
