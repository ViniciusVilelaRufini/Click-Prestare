import { encerrarVencidasComEntrada, gerarPinUnicoVisita, terminoPadraoVisita, visitaParaNovaPassagem } from './visita-passagem.util';
import { criarBancoFalso } from '../interfone/banco-falso.spec';

/**
 * Rodada de correções 30/11 (I2): a visita "Esta semana"/"Sempre que vier" mantém o PIN depois da
 * saída (liberada, término futuro). Um PIN novo não pode repetir o dela — o leitor acharia duas
 * visitas com a mesma credencial.
 */
describe('gerarPinUnicoVisita', () => {
  function prismaCom(ocupado: (where: any) => boolean) {
    const visitas = { findFirst: jest.fn(async ({ where }: any) => (ocupado(where) ? { id: 1 } : null)) };
    const visitantes = { findFirst: jest.fn(async () => null) };
    return { visitas, visitantes };
  }

  it('confere as visitas em aberto E as com término no futuro, liberadas ou não (A5, segurança 11/12)', async () => {
    const prisma = prismaCom(() => false);
    const antes = Date.now();
    const pin = await gerarPinUnicoVisita(prisma);
    expect(pin).toMatch(/^\d{6}$/);
    const where = prisma.visitas.findFirst.mock.calls[0][0].where;
    expect(where.codigo_acesso).toBe(pin);
    expect(where.OR).toEqual([{ data_saida: null }, { data_hora_termino: { gt: expect.any(Date) } }]);
    expect(where.OR[1].data_hora_termino.gt.getTime()).toBeGreaterThanOrEqual(antes);
    expect(prisma.visitantes.findFirst).toHaveBeenCalledWith({ where: { codigo_acesso: pin, data_saida: null } });
  });

  it('PIN ocupado: sorteia outro', async () => {
    let n = 0;
    const prisma = prismaCom(() => n++ < 2);
    await gerarPinUnicoVisita(prisma);
    expect(prisma.visitas.findFirst).toHaveBeenCalledTimes(3);
  });

  describe('Task 9: PIN no facial', () => {
    const crypto = require('crypto');
    let sorteio: jest.SpyInstance;
    const sortear = (...pins: number[]) => {
      sorteio = jest.spyOn(crypto, 'randomInt');
      for (const p of pins) sorteio.mockReturnValueOnce(p as any);
    };
    afterEach(() => sorteio?.mockRestore());

    it('evita PIN que está em ids_alheios de um facial do condomínio', async () => {
      sortear(111111, 222222);
      const prisma: any = {
        ...prismaCom(() => false),
        facial_Devices: { findMany: jest.fn(async () => [{ ids_alheios: '["111111"]' }, { ids_alheios: '{malformado' }]) },
        facial_Credenciais: { findFirst: jest.fn(async () => null) },
      };
      expect(await gerarPinUnicoVisita(prisma, { idCondominio: 7 })).toBe('222222');
      expect(prisma.facial_Devices.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id_condominio: 7, tipo: 'facial' } }),
      );
    });

    it('evita PIN com credencial gravada/erro ainda não removida em qualquer aparelho', async () => {
      sortear(111111, 222222);
      const prisma: any = {
        ...prismaCom(() => false),
        facial_Credenciais: { findFirst: jest.fn(async ({ where }: any) => (where.id_no_aparelho === '111111' ? { id: 1 } : null)) },
      };
      expect(await gerarPinUnicoVisita(prisma)).toBe('222222');
      expect(prisma.facial_Credenciais.findFirst.mock.calls[0][0].where).toEqual({
        id_no_aparelho: '111111',
        status: { in: ['gravada', 'erro'] },
      });
    });

    it('sem as tabelas do facial (banco antigo), segue gerando', async () => {
      sortear(333333);
      const prisma: any = {
        ...prismaCom(() => false),
        facial_Devices: { findMany: jest.fn(async () => { throw new Error('Unknown column'); }) },
        facial_Credenciais: { findFirst: jest.fn(async () => { throw new Error('Table missing'); }) },
      };
      expect(await gerarPinUnicoVisita(prisma, { idCondominio: 7 })).toBe('333333');
    });
  });
});

/**
 * Onda DADOS item 3: a visita longa (saiu, segue liberada com término no futuro, PIN mantido) é
 * reaproveitada por Liberar/vaga/check-in — nunca vira uma segunda visita liberada da mesma
 * Pessoa na mesma unidade, cada uma com um PIN.
 */
describe('visitaParaNovaPassagem — visita longa', () => {
  const futuro = new Date(Date.now() + 3 * 86400000);
  const longa = {
    id: 10, id_pessoa: 5, id_condominio: 1, id_apartamento: 101, liberado: 1, codigo_acesso: '123456',
    data_entrada: new Date(Date.now() - 7200000), data_saida: new Date(Date.now() - 3600000), data_hora_termino: futuro,
  };
  const prisma = () => ({ visitas: { create: jest.fn(async () => ({ id: 99 })), update: jest.fn() } });

  it('liberada com término futuro: a própria (mesmo PIN), sem criar outra', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, longa)).toBe(10);
    expect(p.visitas.create).not.toHaveBeenCalled();
  });

  it('para outra unidade não é reaproveitada (a liberação é da unidade dela)', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, longa, { idApartamento: 202 })).toBe(99);
  });

  it('término vencido ou não liberada: passagem nova, como antes', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, { ...longa, data_hora_termino: new Date(Date.now() - 1000) })).toBe(99);
    expect(await visitaParaNovaPassagem(p, { ...longa, liberado: 0 })).toBe(99);
  });
});

/**
 * Regressões 11/12 (ponto 4): "Liberar"/check-in/vaga para quem volta copiava a janela de ontem — a
 * passagem nova nascia vencida e o portão negava. Com término no passado (ou sem término), a nova
 * passagem recebe a janela padrão a partir de agora (`terminoPadraoVisita`).
 */
describe('visitaParaNovaPassagem — janela vencida não é copiada', () => {
  const ontem = new Date(Date.now() - 86400000);
  const usada = {
    id: 20, id_pessoa: 5, id_condominio: 1, id_apartamento: 101, liberado: 0, codigo_acesso: null,
    is_prestador: 0, is_visitante: 1,
    data_hora_inicio: new Date(ontem.getTime() - 3600000), data_hora_termino: ontem,
    data_entrada: new Date(ontem.getTime() - 1800000), data_saida: new Date(ontem.getTime() - 600000),
  };
  const prisma = () => ({ visitas: { create: jest.fn(async () => ({ id: 99 })), update: jest.fn(async () => ({})) } });

  it('visitante: a cópia nasce com início agora e término no fim de hoje (não o de ontem)', async () => {
    const p = prisma();
    const antes = Date.now();
    expect(await visitaParaNovaPassagem(p, usada)).toBe(99);
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_inicio.getTime()).toBeGreaterThanOrEqual(antes);
    expect(data.data_hora_termino.getTime()).toBe(terminoPadraoVisita(null, 0, antes).getTime());
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now());
  });

  it('prestador: término padrão de prestador (365 dias)', async () => {
    const p = prisma();
    await visitaParaNovaPassagem(p, { ...usada, is_prestador: 1, is_visitante: 0 });
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now() + 360 * 86400000);
  });

  it('recorrente (dias_semana, janela de vários dias): 365 dias', async () => {
    const p = prisma();
    const longaJanela = { ...usada, dias_semana: 'seg,ter,qua,qui,sex', data_hora_inicio: new Date(ontem.getTime() - 30 * 86400000) };
    await visitaParaNovaPassagem(p, longaJanela);
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now() + 360 * 86400000);
  });

  it('interfone "hoje" (dias_semana de um dia, janela até 23:59): não vira 1 ano', async () => {
    const p = prisma();
    const antes = Date.now();
    await visitaParaNovaPassagem(p, { ...usada, dias_semana: 'qui' });
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino.getTime()).toBe(terminoPadraoVisita(null, 0, antes).getTime());
  });

  it('sem término (legado): também recebe a janela padrão', async () => {
    const p = prisma();
    await visitaParaNovaPassagem(p, { ...usada, data_hora_termino: null });
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now());
  });

  it('janela ainda vigente: copiada como antes', async () => {
    const p = prisma();
    const fim = new Date(Date.now() + 3600000);
    const ini = new Date(Date.now() - 7200000);
    await visitaParaNovaPassagem(p, { ...usada, data_hora_inicio: ini, data_hora_termino: fim });
    const data = (p.visitas.create.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino).toEqual(fim);
    expect(data.data_hora_inicio).toEqual(ini);
  });

  it('a própria (nunca usada) com janela vencida: a janela é renovada nela', async () => {
    const p = prisma();
    const nunca = { ...usada, data_entrada: null, data_saida: null };
    expect(await visitaParaNovaPassagem(p, nunca)).toBe(20);
    expect(p.visitas.update).toHaveBeenCalledWith({
      where: { id: 20 },
      data: { data_hora_inicio: expect.any(Date), data_hora_termino: expect.any(Date) },
    });
    const data = (p.visitas.update.mock.calls[0] as any)[0].data;
    expect(data.data_hora_termino.getTime()).toBeGreaterThan(Date.now());
  });

  it('a própria (nunca usada) agendada/vigente: não mexe na janela', async () => {
    const p = prisma();
    const futura = { ...usada, data_entrada: null, data_saida: null, data_hora_inicio: new Date(Date.now() + 86400000), data_hora_termino: new Date(Date.now() + 2 * 86400000) };
    expect(await visitaParaNovaPassagem(p, futura)).toBe(20);
    expect(p.visitas.update).not.toHaveBeenCalled();
  });
});

/**
 * Produção 02/12 (Vinícius, visitas 1000092 e 1000096): a visita da portaria virtual de ontem
 * (janela até 23:59, entrada às 20:24, sem saída) ficava aberta para sempre — a de hoje nascia ao
 * lado e o app mostrava dois cards "No local". Ao criar a visita nova da mesma Pessoa na mesma
 * unidade, a vencida com entrada e sem saída é fechada no fim da janela dela, com auditoria.
 */
describe('encerrarVencidasComEntrada', () => {
  const AGORA = Date.UTC(2026, 11, 2, 13, 35, 0);
  const FIM_ONTEM = new Date(Date.UTC(2026, 11, 2, 2, 59, 59));
  const montar = () =>
    criarBancoFalso({
      apartamentos: [
        { id: 6, id_condominio: 1, apto: '106', bloco: 'A' },
        { id: 7, id_condominio: 1, apto: '107', bloco: 'A' },
      ],
      pessoas: [{ id: 29, id_condominio: 1, nome: 'Vinícius Vilela', doc_identificacao: '11144477735' }],
      visitas: [
        // A de ontem: entrou, não saiu, janela vencida — fecha.
        { id: 92, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, codigo_acesso: '111111', data_hora_inicio: new Date(Date.UTC(2026, 11, 1, 20, 1)), data_hora_termino: FIM_ONTEM, data_entrada: new Date(Date.UTC(2026, 11, 1, 23, 24)), data_saida: null },
        // Vencida SEM entrada: não há saída a registrar — fica.
        { id: 89, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, data_hora_termino: FIM_ONTEM, data_entrada: null, data_saida: null },
        // Vigente com entrada (está dentro agora) — fica.
        { id: 93, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, data_hora_termino: new Date(AGORA + 3600_000), data_entrada: new Date(AGORA - 600_000), data_saida: null },
        // Outra unidade — nunca.
        { id: 94, id_pessoa: 29, id_condominio: 1, id_apartamento: 7, liberado: 1, data_hora_termino: FIM_ONTEM, data_entrada: new Date(Date.UTC(2026, 11, 1, 22, 0)), data_saida: null },
        // Sem término (não vence) — fica.
        { id: 95, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, data_hora_termino: null, data_entrada: new Date(Date.UTC(2026, 11, 1, 22, 0)), data_saida: null },
      ],
    });

  it('fecha só a vencida com entrada e sem saída da mesma Pessoa na mesma unidade (saída = fim da janela) e audita', async () => {
    const b = montar();
    const auditoria = { registrar: jest.fn(async () => undefined) };
    await expect(encerrarVencidasComEntrada(b.prisma, { idPessoa: 29, idApartamento: 6, agoraMs: AGORA }, auditoria)).resolves.toEqual([92]);
    const v = (id: number): any => b.tabelas['visitas']!.find((x: any) => x.id === id);
    expect(v(92)).toMatchObject({ data_saida: FIM_ONTEM, liberado: 0, codigo_acesso: null });
    expect(v(89).data_saida).toBeNull();
    expect(v(93).data_saida).toBeNull();
    expect(v(94).data_saida).toBeNull();
    expect(v(95).data_saida).toBeNull();
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        id_condominio: 1,
        acao: 'CHECK_OUT',
        modulo: 'visitas',
        entidade_id: 92,
        usuario_nome: 'Sistema',
        autor_tipo: 'sistema',
        autor_id: null,
        descricao: expect.stringContaining('encerrada automaticamente — nova visita'),
        detalhes: expect.objectContaining({ origem: 'encerramento_automatico', motivo: 'nova_visita', id_pessoa: 29 }),
      }),
    );
    expect((auditoria.registrar.mock.calls[0] as any[])[0].descricao).toContain('Vinícius Vilela');
  });

  it('entrada depois do fim da janela: a saída é a própria entrada (nunca antes de entrar)', async () => {
    const b = montar();
    const tarde = new Date(FIM_ONTEM.getTime() + 600_000);
    b.tabelas['visitas']!.find((x: any) => x.id === 92)!.data_entrada = tarde;
    await encerrarVencidasComEntrada(b.prisma, { idPessoa: 29, idApartamento: 6, agoraMs: AGORA });
    expect(b.tabelas['visitas']!.find((x: any) => x.id === 92)!.data_saida).toEqual(tarde);
  });

  it('nunca lança: falha do banco não impede a visita nova', async () => {
    const prisma = { visitas: { findMany: jest.fn(async () => { throw new Error('fora do ar'); }) } };
    await expect(encerrarVencidasComEntrada(prisma, { idPessoa: 29, idApartamento: 6 })).resolves.toEqual([]);
  });
});

/**
 * Liberar/Solicitar sobre a visita de ontem que ficou com entrada e sem saída (janela vencida):
 * recusava com "já está no condomínio. Dê baixa antes". Ela é fechada no fim da janela e a passagem
 * nova nasce como para uma visita encerrada.
 */
describe('visitaParaNovaPassagem — vencida com entrada e sem saída', () => {
  it('fecha a vencida e cria a passagem nova', async () => {
    const fim = new Date(Date.now() - 3600_000);
    const ref = { id: 92, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, data_hora_termino: fim, data_entrada: new Date(Date.now() - 7200_000), data_saida: null };
    const p = { visitas: { create: jest.fn(async () => ({ id: 99 })), update: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })), findMany: jest.fn(async () => []) } };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    await expect(visitaParaNovaPassagem(p, ref, { auditoria })).resolves.toBe(99);
    expect(p.visitas.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 92, data_saida: null }, data: expect.objectContaining({ data_saida: fim, liberado: 0, codigo_acesso: null }) }),
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ entidade_id: 92, acao: 'CHECK_OUT' }));
  });

  it('dentro e ainda vigente: continua recusando', async () => {
    const ref = { id: 92, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, data_hora_termino: new Date(Date.now() + 3600_000), data_entrada: new Date(Date.now() - 600_000), data_saida: null };
    const p = { visitas: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(async () => []) } };
    await expect(visitaParaNovaPassagem(p, ref)).rejects.toThrow('já está no condomínio');
    expect(p.visitas.updateMany).not.toHaveBeenCalled();
  });
});
