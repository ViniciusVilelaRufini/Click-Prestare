import { criarBancoFalso } from '../delivery/portao/banco-falso.spec';
import type { EntregaDoInterfone } from '../common/entrega-interfone';
import { EncomendasService } from './encomendas.service';

/**
 * Decisão do dono (01/12): pacote (Mercado Livre, Amazon, Correios... e empresa desconhecida) liberado
 * numa chamada do interfone vai para Encomendas. Portão aberto para o entregador subir → já entregue na
 * unidade (Retirada, sem push); "deixe na portaria" → Aguardando, com o aviso de sempre.
 */
describe('Encomendas — pacote liberado pelo interfone', () => {
  const AGORA = new Date('2026-12-01T17:00:00Z');
  const DIA = 86_400_000;

  function montar(encomendas: any[] = []) {
    const banco = criarBancoFalso(
      {
        apartamentos: [
          { id: 100, id_condominio: 1, apto: '106', bloco: 'A' },
          { id: 200, id_condominio: 1, apto: '7', bloco: null },
        ],
        facial_Devices: [{ id: 12, id_condominio: 1, nome: 'Portão social' }],
        interfone_Chamadas: [
          { id: 500, id_condominio: 1, id_facial: 12, foto: 'https://bucket.s3.amazonaws.com/interfone/500.jpg' },
          { id: 501, id_condominio: 1, id_facial: 12, foto: null },
        ],
        encomendas,
      },
      () => AGORA,
    );
    // Quem mora na unidade (o filtro por relação é do Prisma de verdade).
    banco.prisma.users.findMany = jest.fn(async () => [{ id: 7, fcm_token: 'f7', name: 'Ana Lima', phone: null }]);
    const notifications: any = { sendPushNotification: jest.fn(async () => true), sendWhatsApp: jest.fn(async () => null) };
    const storage: any = { isDataUrl: () => false, exigirArquivoDoRegistro: jest.fn(async () => undefined) };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined), assertEntidade: jest.fn(async () => undefined) };
    const svc = new EncomendasService(banco.prisma, notifications, storage, auditoria, tenant);
    svc.agora = () => AGORA.getTime();
    return { svc, ...banco, notifications, auditoria };
  }

  const ml = (extra: Partial<EntregaDoInterfone> = {}): EntregaDoInterfone => ({
    idChamada: 500,
    idCondominio: 1,
    idApartamento: 100,
    empresa: 'Mercado Livre',
    nomeEntregador: 'Rodrigo Alves',
    canal: 'portaria_virtual',
    liberadoPor: { tipo: 'morador', idUser: 7, nome: 'Ana Lima' },
    ...extra,
  });

  it('portão aberto para subir: encomenda já Retirada (entregue na unidade), com observação, quem autorizou e sem push', async () => {
    const m = montar();
    await expect(m.svc.registrarEntregaDoInterfone(ml())).resolves.toEqual({ id: 1, criada: true });
    const [e] = m.tabela('encomendas');
    expect(e).toMatchObject({
      id_condominio: 1,
      destinatario_apto: '106',
      destinatario_bloco: 'A',
      descricao: 'Entrega pelo interfone — Mercado Livre',
      recebido_de: 'Mercado Livre',
      status: 'Retirada',
      // Quem recebeu foi a unidade, pelas mãos do entregador; quem autorizou fica na observação.
      retirado_por: 'Entregador Rodrigo Alves — entregue na unidade',
      entregue_por_user: null,
      recebido_por_user: null,
      id_chamada_interfone: 500,
      observacao: 'Entregue na unidade — liberado pelo interfone: Portão social. Autorizado por Ana Lima (morador) pela portaria virtual. Entregador: Rodrigo Alves.',
    });
    expect(e.recebido_em).toEqual(AGORA);
    expect(e.retirado_em).toEqual(AGORA);
    expect(m.notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', modulo: 'encomendas', entidade_id: 1, usuario_nome: 'Ana Lima' }),
    );
  });

  it('"Deixe na portaria": Aguardando retirada, com o aviso padrão do módulo', async () => {
    const m = montar();
    await m.svc.registrarEntregaDoInterfone(ml({ instrucao: 'portaria' }));
    const [e] = m.tabela('encomendas');
    expect(e).toMatchObject({ status: 'Aguardando', notificado: 1 });
    expect(e.retirado_em ?? null).toBeNull();
    expect(e.observacao).toBe('Deixada na portaria — liberado pelo interfone: Portão social. Autorizado por Ana Lima (morador) pela portaria virtual. Entregador: Rodrigo Alves.');
    expect(m.notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(m.notifications.sendPushNotification).toHaveBeenCalledWith('f7', 'Nova Encomenda!', expect.any(String), expect.objectContaining({ type: 'encomenda' }));
  });

  it('idempotente: a mesma chamada (repetida ou ao mesmo tempo) é uma encomenda só', async () => {
    const m = montar();
    const rs = await Promise.all([m.svc.registrarEntregaDoInterfone(ml()), m.svc.registrarEntregaDoInterfone(ml())]);
    const r3 = await m.svc.registrarEntregaDoInterfone(ml());
    expect(m.tabela('encomendas')).toHaveLength(1);
    expect([...rs, r3].filter((r) => r?.criada)).toHaveLength(1);
    expect(r3).toEqual({ id: 1, criada: false });
  });

  it('encomenda esperada ("a chegar") da unidade e compatível: é ela que é entregue, sem encomenda nova', async () => {
    const esperada = {
      id: 40, id_condominio: 1, destinatario_apto: '106', destinatario_bloco: null, descricao: 'Fone de ouvido',
      recebido_de: 'Mercado Livre', codigo_rastreio: 'ML123', status: 'Esperando', created_at: new Date(AGORA.getTime() - 3 * DIA),
    };
    const m = montar([esperada]);
    await expect(m.svc.registrarEntregaDoInterfone(ml())).resolves.toEqual({ id: 40, criada: false });
    expect(m.tabela('encomendas')).toHaveLength(1);
    expect(m.tabela('encomendas')[0]).toMatchObject({
      descricao: 'Fone de ouvido', codigo_rastreio: 'ML123', status: 'Retirada', id_chamada_interfone: 500, destinatario_bloco: 'A',
    });
  });

  it('esperada de outra loja, de aplicativo de comida, de outra unidade ou velha (30+ dias) não casa', async () => {
    const base = { id_condominio: 1, destinatario_apto: '106', destinatario_bloco: 'A', descricao: 'x', status: 'Esperando', created_at: new Date(AGORA.getTime() - DIA) };
    const m = montar([
      { ...base, id: 41, recebido_de: 'Amazon' },
      { ...base, id: 42, recebido_de: 'iFood' },
      { ...base, id: 43, recebido_de: 'Mercado Livre', destinatario_apto: '7', destinatario_bloco: '' },
      { ...base, id: 44, recebido_de: 'Mercado Livre', created_at: new Date(AGORA.getTime() - 31 * DIA) },
    ]);
    await expect(m.svc.registrarEntregaDoInterfone(ml())).resolves.toEqual({ id: 45, criada: true });
    expect(m.tabela('encomendas').filter((e: any) => e.status === 'Esperando')).toHaveLength(4);
  });

  it('dono 01/12: pelo porteiro, entregue na unidade PELO ENTREGADOR, liberado pelo porteiro — nenhum morador como quem retirou', async () => {
    const m = montar();
    await m.svc.registrarEntregaDoInterfone(
      ml({ idChamada: 501, idApartamento: 200, empresa: null, nomeEntregador: 'Rodrigo', canal: 'chamada_portaria', liberadoPor: { tipo: 'portaria', nome: 'Carlos' } }),
    );
    const [e] = m.tabela('encomendas');
    expect(e).toMatchObject({
      destinatario_apto: '7',
      destinatario_bloco: '',
      descricao: 'Entrega pelo interfone',
      recebido_de: 'Rodrigo',
      retirado_por: 'Entregador Rodrigo — entregue na unidade',
      entregue_por_user: null,
      observacao: 'Entregue na unidade — liberado pelo interfone: Portão social. Liberado pelo porteiro Carlos. Entregador: Rodrigo.',
    });
  });

  it('sem nome do entregador: "Entregador — entregue na unidade"; morador na chamada e central aparecem como canal', async () => {
    const m = montar();
    await m.svc.registrarEntregaDoInterfone(ml({ nomeEntregador: null, canal: 'chamada_morador' }));
    await m.svc.registrarEntregaDoInterfone(ml({ idChamada: 501, canal: 'central' }));
    const [a, b] = m.tabela('encomendas');
    expect(a.retirado_por).toBe('Entregador — entregue na unidade');
    expect(a.observacao).toBe('Entregue na unidade — liberado pelo interfone: Portão social. Autorizado por Ana Lima (morador) na chamada.');
    expect(b.observacao).toContain('Autorizado por Ana Lima (morador) pela central.');
  });

  it('nunca lança; unidade de outro condomínio ou entrada inválida não grava', async () => {
    const m = montar();
    m.prisma.encomendas.findFirst.mockRejectedValueOnce(new Error('banco fora'));
    await expect(m.svc.registrarEntregaDoInterfone(ml())).resolves.toBeNull();
    await expect(m.svc.registrarEntregaDoInterfone(ml({ idCondominio: 2 }))).resolves.toBeNull();
    await expect(m.svc.registrarEntregaDoInterfone(ml({ idChamada: 0 }))).resolves.toBeNull();
    expect(m.tabela('encomendas')).toHaveLength(0);
  });

  it('lista leve do console traz a entrada do interfone (foto da chamada e portão); a comum, null', async () => {
    const m = montar([{ id: 9, id_condominio: 1, destinatario_apto: '106', descricao: 'Caixa', status: 'Aguardando', recebido_em: new Date(AGORA.getTime() - DIA) }]);
    await m.svc.registrarEntregaDoInterfone(ml());
    const lista: any[] = await m.svc.findAll(1, undefined, undefined, { leve: true });
    const doInterfone = lista.find((e) => e.id_chamada_interfone === 500);
    expect(doInterfone.entrada_interfone).toEqual({ foto: 'https://bucket.s3.amazonaws.com/interfone/500.jpg', portao: 'Portão social' });
    expect(doInterfone.observacao).toMatch(/^Entregue na unidade/);
    expect(lista.find((e) => e.id === 9).entrada_interfone).toBeNull();
  });
});
