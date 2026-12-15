import { T0, montarPortao } from './portao/montar-portao.spec';
import {
  CONCLUI_ENTREGA_INTERFONE_MS,
  EntregaDoInterfone,
  MSG_CONCLUIDA_APOS_ENTRADA,
} from './delivery.service';
import { compatibilidadeComAviso } from './entrega-interfone';

/**
 * Bancada 01/12 (Boa Vista): o iFood liberado pela portaria virtual saiu no Dashboard e a tela
 * Delivery ficou zerada. Toda entrega liberada numa chamada do interfone vira (ou atualiza) um
 * atendimento do Delivery — nunca uma encomenda.
 */
describe('delivery — entrega liberada pelo interfone', () => {
  const H = 3_600_000;
  const MIN = 60_000;
  const em = (ms: number) => new Date(T0 + ms);
  const operador: any = { id_condominio: 1, typeAccess: 'Funcionario', tipo_sub: 'funcionario_portaria', sub: 3, nome: 'Carlos' };

  const pelaIa = (extra: Partial<EntregaDoInterfone> = {}): EntregaDoInterfone => ({
    idChamada: 500,
    idCondominio: 1,
    idApartamento: 101,
    empresa: 'iFood',
    nomeEntregador: 'João Garcia',
    canal: 'portaria_virtual',
    liberadoPor: { tipo: 'morador', idUser: 7, nome: 'Ana Lima' },
    ...extra,
  });

  const aviso = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    id_condominio: 1,
    id_apartamento: 101,
    id_morador_user: 7,
    origem: 'portaria',
    status: 'AGENDADA',
    modo_entrega: 'UNIDADE',
    id_pedido_portao: null,
    previsao_em: null,
    created_at: em(-1 * H),
    updated_at: em(-1 * H),
    ...extra,
  });

  it('sem aviso: cria o atendimento já AUTORIZADA (origem interfone), com empresa, entregador, chamada e quem autorizou', async () => {
    const k = montarPortao();
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 1, criado: true });
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({
      id_condominio: 1,
      id_apartamento: 101,
      id_morador_user: 7,
      origem: 'interfone',
      estabelecimento: 'iFood',
      nome_entregador: 'João Garcia',
      status: 'AUTORIZADA',
      modo_entrega: 'UNIDADE',
      id_chamada_interfone: 500,
    });
    expect(a.chegou_em).toEqual(em(0));
    expect(a.autorizado_em).toEqual(em(0));
    // Linha do tempo: chegou e pediu ao morador (portaria virtual), o morador autorizou.
    expect(k.tabela('deliveryEventos').map((e: any) => [e.status_anterior, e.status_novo, e.autor_nome, e.id_usuario_autor])).toEqual([
      [null, 'CHEGOU', 'Portaria virtual', null],
      ['CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'Portaria virtual', null],
      ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'Ana Lima', 7],
    ]);
    expect(k.tabela('deliveryEventos')[2].mensagem).toBe('Entrega liberada pela portaria virtual: o morador autorizou no app.');
  });

  it('não avisa o morador do que ele mesmo fez: sem card, sem push', async () => {
    const k = montarPortao();
    await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(k.card.abrirDelivery).not.toHaveBeenCalled();
    expect(k.card.atualizarDelivery).not.toHaveBeenCalled();
    expect(k.notifications.sendPushNotification).not.toHaveBeenCalled();
  });

  it('idempotente: a mesma chamada registrada duas vezes (ou ao mesmo tempo) é um atendimento só', async () => {
    const k = montarPortao();
    const [r1, r2] = await Promise.all([
      k.delivery.registrarEntregaDoInterfone(pelaIa()),
      k.delivery.registrarEntregaDoInterfone(pelaIa()),
    ]);
    const r3 = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(k.tabela('deliveryAtendimentos')).toHaveLength(1);
    expect([r1, r2, r3].filter((r) => r?.criado)).toHaveLength(1);
    expect(r3).toEqual({ id: 1, criado: false });
    expect(k.tabela('deliveryEventos')).toHaveLength(3);
  });

  it('aviso AGENDADA da unidade (morador avisou no app): é ele que vira AUTORIZADA, sem atendimento novo', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { estabelecimento: null })] });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 1, criado: false });
    expect(k.tabela('deliveryAtendimentos')).toHaveLength(1);
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({
      status: 'AUTORIZADA',
      origem: 'portaria',
      id_chamada_interfone: 500,
      nome_entregador: 'João Garcia',
      estabelecimento: 'iFood',
      modo_entrega: 'UNIDADE',
    });
    expect(k.tabela('deliveryEventos').map((e: any) => [e.status_anterior, e.status_novo])).toEqual([
      ['AGENDADA', 'CHEGOU'],
      ['CHEGOU', 'AGUARDANDO_AUTORIZACAO'],
      ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA'],
    ]);
  });

  it('dono 01/12: aviso "deixe na portaria" + interfone libera → a instrução continua "na portaria"', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { modo_entrega: 'PORTARIA' })] });
    await k.delivery.registrarEntregaDoInterfone(pelaIa());
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({ status: 'AUTORIZADA', modo_entrega: 'PORTARIA', nome_entregador: 'João Garcia', id_chamada_interfone: 500 });
    expect(k.tabela('deliveryEventos').at(-1).mensagem).toBe(
      'Entrega liberada pela portaria virtual: o morador autorizou no app. Instrução: deixar na portaria.',
    );
    // Na portaria espera a retirada: a conclusão automática dos 30 min não vale para ela.
    k.avancar(31 * MIN);
    expect(await k.delivery.concluirEntregasDoInterfone()).toBe(0);
    expect(k.tabela('deliveryAtendimentos')[0].status).toBe('AUTORIZADA');
  });

  it('sem aviso: o "Deixe na portaria" do morador nesta entrega vale; sem instrução nenhuma, o padrão (sobe)', async () => {
    const k = montarPortao();
    await k.delivery.registrarEntregaDoInterfone(pelaIa({ instrucao: 'portaria' }));
    await k.delivery.registrarEntregaDoInterfone(pelaIa({ idChamada: 501 }));
    expect(k.tabela('deliveryAtendimentos').map((a: any) => a.modo_entrega)).toEqual(['PORTARIA', 'UNIDADE']);
  });

  it('aviso "na unidade" e o morador responde "Deixe na portaria" nesta entrega: vale a resposta, a mais nova', async () => {
    const k = montarPortao({ atendimentos: [aviso(1)] });
    await k.delivery.registrarEntregaDoInterfone(pelaIa({ instrucao: 'portaria' }));
    expect(k.tabela('deliveryAtendimentos')[0].modo_entrega).toBe('PORTARIA');
  });

  it('aviso com estabelecimento do morador (restaurante) é compatível; o estabelecimento dele fica', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { estabelecimento: 'Pizzaria do Zé', nome_entregador: 'Carlos' })] });
    await k.delivery.registrarEntregaDoInterfone(pelaIa());
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({ status: 'AUTORIZADA', estabelecimento: 'Pizzaria do Zé', nome_entregador: 'Carlos' });
  });

  it('aviso de OUTRO aplicativo (Rappi) não casa com a entrega do iFood: cria um novo e o aviso continua esperando', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { estabelecimento: 'Rappi' })] });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 2, criado: true });
    expect(k.tabela('deliveryAtendimentos').map((a: any) => [a.id, a.status])).toEqual([
      [1, 'AGENDADA'],
      [2, 'AUTORIZADA'],
    ]);
  });

  it('dois avisos: prefere o da mesma empresa ao neutro', async () => {
    const k = montarPortao({
      atendimentos: [aviso(1, { estabelecimento: null, created_at: em(-10 * MIN) }), aviso(2, { estabelecimento: 'ifood', created_at: em(-2 * H) })],
    });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 2, criado: false });
  });

  it('aviso esquecido (criado há mais de 24 h) ou de outra unidade não é reaproveitado', async () => {
    const k = montarPortao({
      atendimentos: [aviso(1, { created_at: em(-25 * H) }), aviso(2, { id_apartamento: 102 })],
    });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 3, criado: true });
  });

  it('aviso que já teve pedido de portão (QR) não é reaproveitado', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { id_pedido_portao: 40, status: 'AGUARDANDO_AUTORIZACAO' })] });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r?.criado).toBe(true);
    expect(k.tabela('deliveryAtendimentos')[0].status).toBe('AGUARDANDO_AUTORIZACAO');
  });

  it('a portaria já atendendo a unidade no Delivery (CHEGOU/AGUARDANDO sem QR): esse atendimento vira AUTORIZADA e o card aberto fecha', async () => {
    const k = montarPortao({ atendimentos: [aviso(1, { status: 'AGUARDANDO_AUTORIZACAO', chegou_em: em(-5 * MIN) })] });
    const r = await k.delivery.registrarEntregaDoInterfone(pelaIa());
    expect(r).toEqual({ id: 1, criado: false });
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a.status).toBe('AUTORIZADA');
    expect(a.chegou_em).toEqual(em(-5 * MIN));
    expect(k.tabela('deliveryEventos').map((e: any) => [e.status_anterior, e.status_novo])).toEqual([['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA']]);
    await new Promise((r) => setImmediate(r));
    expect(k.card.encerrarDeOutros).toHaveBeenCalledWith('delivery', 1, 0);
  });

  it('pelo porteiro no cadastro rápido: CHEGOU e AUTORIZADA pela portaria (sem Users.id), empresa tirada do nome digitado', async () => {
    const k = montarPortao();
    await k.delivery.registrarEntregaDoInterfone({
      idChamada: 77,
      idCondominio: 1,
      idApartamento: 101,
      empresa: null,
      nomeEntregador: 'João iFood',
      canal: 'chamada_portaria',
      liberadoPor: { tipo: 'portaria', nome: 'Carlos' },
    });
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({ status: 'AUTORIZADA', origem: 'interfone', estabelecimento: 'iFood', nome_entregador: 'João iFood', id_morador_user: null });
    expect(k.tabela('deliveryEventos').map((e: any) => [e.status_anterior, e.status_novo, e.autor_nome, e.id_usuario_autor, e.mensagem])).toEqual([
      [null, 'CHEGOU', 'Carlos', null, 'Entregador no portão (interfone): João iFood'],
      ['CHEGOU', 'AUTORIZADA', 'Carlos', null, 'Entrega liberada pela portaria na chamada do interfone.'],
    ]);
  });

  it('pelo morador na chamada: "Interfone" pede, o morador autoriza; entregador sem nome fica nulo', async () => {
    const k = montarPortao();
    await k.delivery.registrarEntregaDoInterfone(pelaIa({ canal: 'chamada_morador', nomeEntregador: null, empresa: 'Rappi' }));
    const [a] = k.tabela('deliveryAtendimentos');
    expect(a).toMatchObject({ nome_entregador: null, estabelecimento: 'Rappi' });
    const ev = k.tabela('deliveryEventos');
    expect(ev.map((e: any) => e.autor_nome)).toEqual(['Interfone', 'Interfone', 'Ana Lima']);
    expect(ev[2].mensagem).toBe('Entrega liberada pelo morador na chamada do interfone.');
  });

  it('nunca lança: falha do banco vira null (a abertura do portão não é desfeita)', async () => {
    const k = montarPortao();
    k.banco.prisma.deliveryAtendimentos.findFirst.mockRejectedValueOnce(new Error('banco fora'));
    await expect(k.delivery.registrarEntregaDoInterfone(pelaIa())).resolves.toBeNull();
  });

  it('entrada inválida (sem chamada ou sem unidade) não grava nada', async () => {
    const k = montarPortao();
    await expect(k.delivery.registrarEntregaDoInterfone(pelaIa({ idApartamento: 0 }))).resolves.toBeNull();
    await expect(k.delivery.registrarEntregaDoInterfone(pelaIa({ idChamada: 0 }))).resolves.toBeNull();
    expect(k.tabela('deliveryAtendimentos')).toHaveLength(0);
  });

  it('aparece na fila ativa e no resumo (Autorizada) do console', async () => {
    const k = montarPortao();
    await k.delivery.registrarEntregaDoInterfone(pelaIa());
    const fila = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
    expect(fila.map((a: any) => [a.id, a.status])).toEqual([[1, 'AUTORIZADA']]);
  });

  it('lista do console traz a entrada do interfone: foto da chamada (some com a retenção) e o portão', async () => {
    const k = montarPortao();
    k.tabela('interfone_Chamadas').push({ id: 500, id_condominio: 1, id_facial: 30, foto: 'https://bucket.s3.amazonaws.com/interfone/500.jpg' });
    await k.delivery.registrarEntregaDoInterfone(pelaIa());
    const [a] = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
    expect(a.entrada_interfone).toEqual({ foto: 'https://bucket.s3.amazonaws.com/interfone/500.jpg', portao: 'Portão social', liberada: true });
    // Retenção apagou a foto (ou a chamada): a lista segue sem ela.
    k.tabela('interfone_Chamadas').length = 0;
    const [b] = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
    expect(b.entrada_interfone).toEqual({ foto: null, portao: null, liberada: true });
  });

  it('atendimento comum segue sem entrada_interfone (null)', async () => {
    const k = montarPortao({ atendimentos: [aviso(1)] });
    const [a] = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
    expect(a.entrada_interfone).toBeNull();
  });

  describe('conclusão automática (o entregador já entrou)', () => {
    it(`AUTORIZADA do interfone há ${CONCLUI_ENTREGA_INTERFONE_MS / MIN} min → CONCLUIDA, sem push; antes disso fica na fila`, async () => {
      expect(CONCLUI_ENTREGA_INTERFONE_MS).toBe(30 * MIN);
      const k = montarPortao({ atendimentos: [aviso(9, { status: 'AUTORIZADA', autorizado_em: em(-2 * H) })] });
      await k.delivery.registrarEntregaDoInterfone(pelaIa());
      k.avancar(29 * MIN);
      expect(await k.delivery.concluirEntregasDoInterfone()).toBe(0);
      k.avancar(2 * MIN);
      expect(await k.delivery.concluirEntregasDoInterfone()).toBe(1);
      const linhas = k.tabela('deliveryAtendimentos').map((a: any) => [a.id, a.status]);
      // O AUTORIZADA comum (sem chamada) não é desta regra.
      expect(linhas).toEqual([
        [9, 'AUTORIZADA'],
        [10, 'CONCLUIDA'],
      ]);
      const ultimo = k.tabela('deliveryEventos').at(-1);
      expect(ultimo).toMatchObject({ status_novo: 'CONCLUIDA', autor_nome: 'Sistema', mensagem: MSG_CONCLUIDA_APOS_ENTRADA });
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      expect(k.notifications.sendPushNotification).not.toHaveBeenCalled();
    });

    it('a rotina do portão (tick) também conclui', async () => {
      const k = montarPortao();
      await k.delivery.registrarEntregaDoInterfone(pelaIa());
      k.avancar(31 * MIN);
      await k.svc.tick();
      expect(k.tabela('deliveryAtendimentos')[0].status).toBe('CONCLUIDA');
    });
  });
});

describe('delivery — entrega do interfone x entrega registrada pela portaria com a chamada (onda final)', () => {
  const H = 3_600_000;
  const MIN = 60_000;
  const em = (ms: number) => new Date(T0 + ms);
  const operador: any = { id_condominio: 1, typeAccess: 'Funcionario', tipo_sub: 'funcionario_portaria', sub: 3, nome: 'Carlos' };
  const pelaPortaria = (extra: Partial<EntregaDoInterfone> = {}): EntregaDoInterfone => ({
    idChamada: 500,
    idCondominio: 1,
    idApartamento: 101,
    empresa: null,
    nomeEntregador: 'João',
    canal: 'chamada_portaria',
    liberadoPor: { tipo: 'portaria', nome: 'Carlos' },
    ...extra,
  });
  /** Registrada no "Entregador chegou" com a ligação ao facial (só a chamada ligada, nada liberado). */
  const registrada = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    id_condominio: 1,
    id_apartamento: 101,
    origem: 'portaria',
    status: 'CHEGOU',
    modo_entrega: 'UNIDADE',
    id_pedido_portao: null,
    id_chamada_interfone: 500,
    nome_entregador: 'João Garcia',
    estabelecimento: 'iFood',
    chegou_em: em(-3 * MIN),
    created_at: em(-3 * MIN),
    updated_at: em(-3 * MIN),
    ...extra,
  });

  it('M3: entrada_interfone.liberada — true na liberada pelo interfone, false na só ligada à chamada', async () => {
    const k = montarPortao({ atendimentos: [registrada(1)] });
    await k.delivery.registrarEntregaDoInterfone(pelaPortaria({ idChamada: 501, idApartamento: 102 }));
    const lista = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
    const porId = new Map(lista.map((a: any) => [a.id, a.entrada_interfone]));
    expect(porId.get(1)).toMatchObject({ liberada: false });
    expect(porId.get(2)).toMatchObject({ liberada: true });
  });

  it('M6: a conclusão automática não pega a registrada pela portaria que só tem a chamada ligada', async () => {
    const k = montarPortao({ atendimentos: [registrada(1, { status: 'AUTORIZADA', autorizado_em: em(-2 * H) })] });
    k.tabela('deliveryEventos').push(
      { id: 1, id_atendimento: 1, status_anterior: null, status_novo: 'CHEGOU', autor_nome: 'Carlos', mensagem: 'Registrada na portaria', created_at: em(-3 * H) },
      { id: 2, id_atendimento: 1, status_anterior: 'CHEGOU', status_novo: 'AUTORIZADA', autor_nome: 'Carlos', mensagem: null, created_at: em(-2 * H) },
    );
    await k.delivery.registrarEntregaDoInterfone(pelaPortaria({ idChamada: 501, idApartamento: 102 }));
    k.avancar(31 * MIN);
    expect(await k.delivery.concluirEntregasDoInterfone()).toBe(1);
    expect(k.tabela('deliveryAtendimentos').map((a: any) => [a.id, a.status])).toEqual([
      [1, 'AUTORIZADA'],
      [2, 'CONCLUIDA'],
    ]);
  });

  it.each(['CHEGOU', 'AGUARDANDO_AUTORIZACAO'])(
    'M9: já ligada à chamada em %s e a chamada abriu o portão → AUTORIZADA pelo mesmo evento, sem duplicar',
    async (status) => {
      const k = montarPortao({ atendimentos: [registrada(1, { status })] });
      const r = await k.delivery.registrarEntregaDoInterfone(pelaPortaria());
      expect(r).toEqual({ id: 1, criado: false });
      expect(k.tabela('deliveryAtendimentos')).toHaveLength(1);
      const [a] = k.tabela('deliveryAtendimentos');
      expect(a).toMatchObject({ status: 'AUTORIZADA', id_chamada_interfone: 500, nome_entregador: 'João Garcia', estabelecimento: 'iFood' });
      expect(a.autorizado_em).toEqual(em(0));
      expect(a.chegou_em).toEqual(em(-3 * MIN));
      const ev = k.tabela('deliveryEventos');
      expect(ev.map((e: any) => [e.status_anterior, e.status_novo, e.autor_nome, e.mensagem])).toEqual([
        [status, 'AUTORIZADA', 'Carlos', 'Entrega liberada pela portaria na chamada do interfone.'],
      ]);
      await new Promise((r) => setImmediate(r));
      expect(k.card.encerrarDeOutros).toHaveBeenCalledWith('delivery', 1, 0);
      // De novo (a mesma chamada): nada muda.
      await k.delivery.registrarEntregaDoInterfone(pelaPortaria());
      expect(k.tabela('deliveryEventos')).toHaveLength(1);
      const [b] = await k.delivery.listarAtendimentos(1, undefined, operador, { escopo: 'ativos' });
      expect(b.entrada_interfone).toMatchObject({ liberada: true });
    },
  );

  it('M9: chamada ligada à entrega da unidade 101 mas o portão abriu para a 102 → 101 fica como está, sem AUTORIZADA', async () => {
    const k = montarPortao({ atendimentos: [registrada(1)] });
    expect(await k.delivery.registrarEntregaDoInterfone(pelaPortaria({ idApartamento: 102 }))).toEqual({ id: 1, criado: false });
    expect(k.tabela('deliveryAtendimentos')).toHaveLength(1);
    expect(k.tabela('deliveryAtendimentos')[0]).toMatchObject({ status: 'CHEGOU', id_apartamento: 101 });
    expect(k.tabela('deliveryEventos')).toHaveLength(0);
  });

  it('M9: já ligada à chamada mas em outro status (recusada, concluída) fica como está', async () => {
    const k = montarPortao({ atendimentos: [registrada(1, { status: 'RECUSADA' })] });
    expect(await k.delivery.registrarEntregaDoInterfone(pelaPortaria())).toEqual({ id: 1, criado: false });
    expect(k.tabela('deliveryAtendimentos')[0].status).toBe('RECUSADA');
    expect(k.tabela('deliveryEventos')).toHaveLength(0);
  });
});

describe('compatibilidadeComAviso', () => {
  it('mesma empresa = 2; neutro = 1; outro aplicativo = 0', () => {
    expect(compatibilidadeComAviso('iFood', 'iFood')).toBe(2);
    expect(compatibilidadeComAviso('pedido do ifood', 'iFood')).toBe(2);
    expect(compatibilidadeComAviso(null, 'iFood')).toBe(1);
    expect(compatibilidadeComAviso('Pizzaria do Zé', 'iFood')).toBe(1);
    expect(compatibilidadeComAviso('Rappi', null)).toBe(1);
    expect(compatibilidadeComAviso('Rappi', 'iFood')).toBe(0);
    expect(compatibilidadeComAviso('Zé Delivery', 'iFood')).toBe(0);
  });
});
