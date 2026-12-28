import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { avisarLiberado } from './aviso-liberado';

const AGORA = Date.parse('2026-12-27T14:02:00Z');
const PORTA = { id: 9, id_condominio: 5 };
const APTO = { bloco: 'A', apto: '31' };
const rosto = {
  evento: 'entrada', tipo_pessoa: 'morador', nome_pessoa: 'João', timestamp: new Date(AGORA - 1000),
  refs: { origem: 'facial' as const, id_morador: 12 },
};

const comApto = () => ({ findFirst: jest.fn(async (_: any) => ({ apartamento: APTO }) as any) });
const montar = () => {
  const prisma = {
    facial_Devices: { findMany: jest.fn(async (): Promise<{ id: number }[]> => [{ id: 9 }]) },
    moradores: { findFirst: jest.fn(async () => ({ bloco: null, apartamento: '12' })) },
    visitas: comApto(), visitantes: comApto(), prestadores_servico: comApto(),
    interfone_Pedidos: comApto(), interfone_Chamadas: comApto(), deliveryAtendimentos: comApto(),
  } as any;
  const rt = { emitirPortaria: jest.fn() };
  const estado = new EstadoCompartilhado(null);
  const avisar = (e: any, porta = PORTA, agora = AGORA) => avisarLiberado(prisma, rt, estado, porta, e, agora);
  const dados = (i = 0) => rt.emitirPortaria.mock.calls[i]?.[2];
  return { prisma, rt, estado, avisar, dados };
};

describe('aviso de acesso liberado', () => {
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('rosto do morador: quem é, por onde e quando, só para a portaria do condomínio', async () => {
    const m = montar();
    await m.avisar(rosto);
    expect(m.rt.emitirPortaria.mock.calls).toEqual([[5, 'acesso:liberado', {
      id_device: 9, unico: true, em: '2026-12-27T14:01:59.000Z', sentido: 'entrada', origem: 'rosto',
      pessoa: { chave: 'morador:12', tipo: 'morador', nome: 'João', unidade: { bloco: null, apto: '12' } },
    }]]);
  });

  it.each([
    ['pin', 'pin'], ['pin_facial', 'pin'], ['qrcode', 'qr'], ['qrcode_dinamico', 'qr'], ['qr_facial', 'qr'],
  ])('visitante por %s: origem %s, com a unidade da visita dele', async (origem, esperada) => {
    const m = montar();
    await m.avisar({ evento: 'saida', tipo_pessoa: 'visitante', nome_pessoa: 'Vera', refs: { origem, id_pessoa_ref: 7, id_visita: 70 } });
    expect(m.dados()).toEqual({
      id_device: 9, unico: true, em: new Date(AGORA).toISOString(), sentido: 'saida', origem: esperada,
      pessoa: { chave: 'pessoa:7', tipo: 'visitante', nome: 'Vera', unidade: APTO },
    });
    expect(m.prisma.visitas.findFirst.mock.calls[0][0].where).toEqual({ id: 70, id_condominio: 5 });
  });

  it('só diz que é o terminal da tela quando ele é o único do condomínio', async () => {
    const casos: [{ id: number }[] | Error, boolean][] = [[[{ id: 9 }, { id: 10 }], false], [[{ id: 10 }], false], [[], false], [new Error('banco fora'), false]];
    for (const [faciais, unico] of casos) {
      const m = montar();
      m.prisma.facial_Devices.findMany.mockImplementation(async () => { if (faciais instanceof Error) throw faciais; return faciais; });
      await m.avisar(rosto);
      expect(m.dados()).toMatchObject({ unico, pessoa: { nome: 'João' } });
    }
  });

  it('leitor que acionou o portão: nome sem a observação e o sentido da leitura', async () => {
    const m = montar();
    await m.avisar({
      evento: 'acionado_auto', sentido: 'entrada', tipo_pessoa: 'prestador',
      nome_pessoa: 'Zé (Suspeita de anti-passback) (acionado por Leitor (rua))', refs: { origem: 'pin', id_prestador: 3 },
    });
    expect(m.dados()).toMatchObject({ sentido: 'entrada', origem: 'pin', pessoa: { chave: 'prestador:3', nome: 'Zé' } });
  });

  it('porteiro abriu pelo console: ninguém identificado, e o nome do porteiro não vai como se fosse a pessoa', async () => {
    const m = montar();
    await m.avisar({ evento: 'acionado_manual', tipo_pessoa: 'operador', nome_pessoa: 'Porteiro Carlos', refs: { origem: 'manual', id_operador_portaria: 4 } });
    expect(m.dados()).toEqual({ id_device: 9, unico: true, em: new Date(AGORA).toISOString(), sentido: null, origem: 'porteiro', pessoa: null });
  });

  it('aberto direto pelo interfone: "Interfone 101" não é nome de pessoa', async () => {
    const m = montar();
    await m.avisar({ evento: 'acionado_auto', tipo_pessoa: 'visitante', nome_pessoa: 'Interfone 101', refs: { origem: 'interfone_direto', id_chamada: 80 } });
    expect(m.dados()).toMatchObject({ origem: 'interfone', pessoa: null });
  });

  it.each([
    ['portaria virtual', 'portaria_virtual', { id_pedido: 5, id_chamada: 8 }, 'interfone:pedido:5', 'portaria_virtual', 'pedido:5', 'interfone_Pedidos', 5],
    ['cadastro do porteiro', 'portaria_interfone', { id_chamada: 8 }, 'interfone:portaria:8', 'porteiro', 'chamada:8', 'interfone_Chamadas', 8],
    ['morador na chamada', 'morador_interfone', { id_chamada: 8 }, 'interfone:morador:8', 'morador', 'chamada:8', 'interfone_Chamadas', 8],
    ['QR de entregas', 'delivery_portao', {}, 'delivery:4', 'delivery', 'entrega:4', 'deliveryAtendimentos', 4],
  ])('entregador por %s: tipo entrega e a unidade que espera', async (_, origem, ids, face_id, esperada, chave, tabela, id) => {
    const m = montar();
    await m.avisar({ evento: 'acionado_auto', face_id, tipo_pessoa: 'entregador', nome_pessoa: 'Caio · iFood (DTMF)', refs: { origem, ...ids } });
    expect(m.dados()).toMatchObject({ origem: esperada, pessoa: { chave, tipo: 'entrega', nome: 'Caio · iFood', unidade: APTO } });
    expect(m.prisma[tabela].findFirst.mock.calls[0][0].where).toEqual({ id, id_condominio: 5 });
  });

  it('cadastro apagado no meio do caminho: avisa que abriu, sem dizer quem', async () => {
    const m = montar();
    await m.avisar({ ...rosto, refs: { origem: 'facial' } });
    expect(m.dados()).toMatchObject({ origem: 'rosto', pessoa: null });
  });

  it.each([
    ['reenvio do agente com mais de 10 s', { ...rosto, timestamp: new Date(AGORA - 10_001) }],
    ['negado', { ...rosto, evento: 'negado' }],
    ['a porta não abriu', { evento: 'falha_acionamento', tipo_pessoa: 'operador', nome_pessoa: 'Carlos (FALHA)', refs: { origem: 'manual' } }],
    ['tag de veículo', { ...rosto, refs: { origem: 'tag', id_morador: 12 } }],
    ['placa', { ...rosto, refs: { origem: 'placa', id_morador: 12 } }],
    ['teste do suporte (sem origem)', { evento: 'acionado_auto', tipo_pessoa: 'suporte', nome_pessoa: 'Suporte', refs: {} }],
  ])('%s: não avisa', async (_, e) => {
    const m = montar();
    await m.avisar(e);
    expect(m.rt.emitirPortaria).not.toHaveBeenCalled();
  });

  it('só leitura do leitor de QR: quem avisa é o portão que ele aciona', async () => {
    const m = montar();
    await m.avisar({ ...rosto, refs: { origem: 'qrcode', id_morador: 12 } }, { ...PORTA, tipo: 'qrcode_reader' } as any);
    expect(m.rt.emitirPortaria).not.toHaveBeenCalled();
  });

  describe('a mesma passagem avisa uma vez', () => {
    const liberada = { evento: 'acionado_auto', tipo_pessoa: 'visitante', nome_pessoa: 'Vera', refs: { origem: 'portaria_interfone', id_chamada: 8, id_pessoa_ref: 7 } };
    const noRosto = { evento: 'entrada', tipo_pessoa: 'visitante', nome_pessoa: 'Vera', refs: { origem: 'facial', id_pessoa_ref: 7 } };

    it('porteiro liberou e o terminal leu o rosto da mesma pessoa', async () => {
      const m = montar();
      await Promise.all([m.avisar(liberada), m.avisar(noRosto)]);
      expect(m.rt.emitirPortaria).toHaveBeenCalledTimes(1);
      expect(m.dados().origem).toBe('porteiro');
    });

    it('porteiro clicou duas vezes', async () => {
      const m = montar();
      const clique = { evento: 'acionado_manual', tipo_pessoa: 'operador', nome_pessoa: 'Carlos', refs: { origem: 'manual' } };
      await m.avisar(clique);
      await m.avisar(clique);
      expect(m.rt.emitirPortaria).toHaveBeenCalledTimes(1);
    });

    it('outra pessoa, outra porta ou depois de 10 s: avisa de novo', async () => {
      const m = montar();
      await m.avisar(rosto);
      await m.avisar(noRosto);
      await m.avisar(rosto, { id: 10, id_condominio: 5 });
      jest.setSystemTime(AGORA + 10_001);
      await m.avisar({ ...rosto, timestamp: new Date(AGORA + 10_001) }, PORTA, AGORA + 10_001);
      expect(m.rt.emitirPortaria).toHaveBeenCalledTimes(4);
    });
  });

  it('sem PIN, CPF, telefone nem foto nos dados', async () => {
    const m = montar();
    await m.avisar({ evento: 'entrada', face_id: '654321', tipo_pessoa: 'visitante', nome_pessoa: 'Vera', cpf: '11122233344', foto: 'x.jpg', telefone: '17999', refs: { origem: 'pin', id_pessoa_ref: 7 } });
    expect(JSON.stringify(m.rt.emitirPortaria.mock.calls)).not.toMatch(/654321|11122233344|x\.jpg|17999/);
  });

  it('sem a unidade, avisa mesmo assim; tempo real fora ou estado quebrado não lançam', async () => {
    const m = montar();
    m.prisma.moradores.findFirst.mockRejectedValue(new Error('caiu'));
    await m.avisar(rosto);
    expect(m.dados().pessoa).toMatchObject({ nome: 'João', unidade: null });
    m.rt.emitirPortaria.mockImplementation(() => { throw new Error('caiu'); });
    await expect(m.avisar(rosto, { id: 10, id_condominio: 5 })).resolves.toBeUndefined();
    const quebrado = { criarSeAusente: jest.fn().mockRejectedValue(new Error('caiu')) };
    await expect(avisarLiberado(m.prisma, m.rt, quebrado, PORTA, rosto, AGORA)).resolves.toBeUndefined();
    await expect(avisarLiberado(m.prisma, undefined, m.estado, PORTA, rosto, AGORA)).resolves.toBeUndefined();
  });
});
