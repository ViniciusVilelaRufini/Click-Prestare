/* Card ao vivo do pedido do portão (portaria virtual com IA / central). */
import { montarCard, T0 } from './card-ao-vivo.service.spec';
import { PORTAO_JANELA_SEG, tipoDoPedidoPortao } from './card-ao-vivo.service';

const reserva = {
  titulo: 'Entrega no portão',
  corpo: 'Rodrigo pede para entrar (móveis). Toque para responder.',
  dados: { type: 'interfone_pedido', id: '40', nome: 'Rodrigo' },
};

const pedidoPortao = {
  id: 40,
  nome: 'Rodrigo',
  tipoTexto: 'Entrega',
  bloco: 'A',
  apto: '106',
  solicitadoEm: new Date(T0),
  idCondominio: 1,
  fotoOrigem: null,
};

// card_versao 3 = app que desenha o card do portão; 2 = só portaria/delivery.
const aparelhos = [
  { id_user: 1, fcm_token: 'fcm-iphone', plataforma: 'ios', card_token_inicio: 'aa11bb22cc33dd44', card_versao: 3 },
  { id_user: 1, fcm_token: 'fcm-android', plataforma: 'android', card_token_inicio: null, card_android: 1, card_versao: 3 },
  { id_user: 2, fcm_token: 'fcm-iphone-v2', plataforma: 'ios', card_token_inicio: 'bb22cc33dd44ee55', card_versao: 2 },
  { id_user: 2, fcm_token: 'fcm-antigo', plataforma: null, card_token_inicio: null },
];
const usuarios = [
  { id: 1, fcm_token: 'fcm-iphone', name: 'Marina Souza' },
  { id: 2, fcm_token: 'fcm-antigo', name: 'Carlos Lima' },
];

function montar(opts: Parameters<typeof montarCard>[0] = {}) {
  const m = montarCard({ aparelhos, usuarios, ...opts });
  m.prisma.interfone_Pedidos = {
    findUnique: jest.fn(async () => ({
      nome_falado: 'Rodrigo',
      tipo: 'entrega',
      created_at: new Date(T0),
      id_condominio: 1,
      apartamento: { bloco: 'A', apto: '106' },
    })),
  };
  return m;
}

describe('CardAoVivoService — pedido do portão', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }));
  afterEach(() => jest.useRealTimers());

  it('abre o card só no app que desenha o do portão e devolve esses aparelhos; os outros não recebem nada daqui', async () => {
    const { svc, notifications, apns, prisma } = montar();
    const comCard = await svc.abrirPortao(pedidoPortao, [1, 2], reserva);

    expect([...comCard].sort()).toEqual(['fcm-android', 'fcm-iphone']);
    expect(apns.enviar).toHaveBeenCalledTimes(1);
    const [token, corpo] = apns.enviar.mock.calls[0] as any[];
    expect(token).toBe('aa11bb22cc33dd44');
    expect(corpo.aps.attributes).toMatchObject({ origem: 'portao', idPedido: '40' });
    const estado = corpo.aps['content-state'];
    expect(estado).toMatchObject({ fase: 'aguardando', nome: 'Rodrigo', tipo: 'Entrega', unidade: 'Bloco A · Apto 106' });
    // Prazo do interfone (5 min), não o da portaria remota.
    expect(estado.expiraEm - estado.chegouEm).toBe(PORTAO_JANELA_SEG);
    // O alerta do card é o mesmo texto do aviso de hoje.
    expect(corpo.aps.alert).toMatchObject({ title: reserva.titulo, body: reserva.corpo });

    expect(notifications.enviarDados).toHaveBeenCalledWith('fcm-android', expect.objectContaining({ origem: 'portao', fase: 'aguardando' }));
    // iPhone com card_versao 2 e app antigo: o interfone manda o aviso deles (aqui, nada).
    expect(notifications.enviarParaAparelho).not.toHaveBeenCalled();
    expect(prisma.cards_Ao_Vivo.rows).toHaveLength(2);
  });

  it('reserva: aparelho que não confirmou em 10 s recebe o aviso do interfone (abre a tela do pedido)', async () => {
    const { svc, prisma, notifications, avancar } = montar();
    await svc.abrirPortao(pedidoPortao, [1], reserva);
    const ios = prisma.cards_Ao_Vivo.rows.find((r: any) => r.plataforma === 'ios');
    await svc.confirmar(1, ios.id, 'ffee0011ffee0011');

    avancar(10_000);
    await svc.verificarReserva('portao', 40);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledTimes(1);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('fcm-android', reserva.titulo, reserva.corpo, reserva.dados);
  });

  it('APNs recusou o início: o aparelho recebe o aviso do interfone na hora', async () => {
    const { svc, notifications, apns } = montar({ aparelhos: [aparelhos[0]], usuarios: [usuarios[0]] });
    apns.enviar.mockResolvedValueOnce({ status: 0, motivo: 'sem-chave' } as any);
    const comCard = await svc.abrirPortao(pedidoPortao, [1], reserva);
    expect([...comCard]).toEqual(['fcm-iphone']);
    expect(notifications.enviarParaAparelho).toHaveBeenCalledWith('fcm-iphone', reserva.titulo, reserva.corpo, reserva.dados);
  });

  it('autorizado: "Portão aberto" encerra o card (some em 2 min), sem esperar entrada', async () => {
    const { svc, prisma, notifications, apns } = montar();
    await svc.abrirPortao(pedidoPortao, [1], reserva);
    const ios = prisma.cards_Ao_Vivo.rows.find((r: any) => r.plataforma === 'ios');
    await svc.confirmar(1, ios.id, 'ffee0011ffee0011');
    apns.enviar.mockClear();

    await svc.respondido('portao', 40, 'liberado', { idUser: 1, pelaPortaria: false });
    const [, corpo] = apns.enviar.mock.calls[0] as any[];
    expect(corpo.aps.event).toBe('end');
    expect(corpo.aps['content-state']).toMatchObject({ fase: 'liberado', voceRespondeu: true });
    expect(corpo.aps['dismissal-date'] - corpo.aps.timestamp).toBe(120);
    expect(notifications.enviarDados).toHaveBeenLastCalledWith('fcm-android', expect.objectContaining({ fase: 'liberado' }));
    expect(prisma.cards_Ao_Vivo.rows.every((r: any) => r.encerrado_em)).toBe(true);
  });

  it('expirou (o interfone venceu o pedido): EXPIRADO e some', async () => {
    const { svc, prisma, apns } = montar();
    await svc.abrirPortao(pedidoPortao, [1], reserva);
    const ios = prisma.cards_Ao_Vivo.rows.find((r: any) => r.plataforma === 'ios');
    await svc.confirmar(1, ios.id, 'ffee0011ffee0011');
    apns.enviar.mockClear();

    await svc.expirou('portao', 40);
    const [, corpo] = apns.enviar.mock.calls[0] as any[];
    expect(corpo.aps.event).toBe('end');
    expect(corpo.aps['content-state'].fase).toBe('expirado');
    expect(prisma.cards_Ao_Vivo.rows.every((r: any) => r.encerrado_em)).toBe(true);
  });

  it('tique: o pedido do portão não vence pelo prazo da portaria (10 min), só pelo teto', async () => {
    const { svc, prisma, avancar } = montar();
    await svc.abrirPortao(pedidoPortao, [1], reserva);
    avancar(11 * 60_000);
    await svc.tick();
    expect(prisma.cards_Ao_Vivo.rows.some((r: any) => !r.encerrado_em)).toBe(true);
    avancar(6 * 60_000);
    await svc.tick();
    expect(prisma.cards_Ao_Vivo.rows.every((r: any) => r.encerrado_em)).toBe(true);
  });

  it('tipo do pedido no texto do card', () => {
    expect(tipoDoPedidoPortao('entrega')).toBe('Entrega');
    expect(tipoDoPedidoPortao('servico')).toBe('Prestador');
    expect(tipoDoPedidoPortao('visita')).toBe('Visitante');
    expect(tipoDoPedidoPortao(null)).toBe('Visitante');
  });
});
