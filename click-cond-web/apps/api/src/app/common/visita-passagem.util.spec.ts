import { encerrarVencidasComEntrada, gerarPinUnicoVisita, visitaParaNovaPassagem } from './visita-passagem.util';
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

  it('confere as visitas em aberto E as liberadas com término no futuro (já saíram, voltam com o mesmo PIN)', async () => {
    const prisma = prismaCom(() => false);
    const antes = Date.now();
    const pin = await gerarPinUnicoVisita(prisma);
    expect(pin).toMatch(/^\d{6}$/);
    const where = prisma.visitas.findFirst.mock.calls[0][0].where;
    expect(where.codigo_acesso).toBe(pin);
    expect(where.OR).toEqual([{ data_saida: null }, { liberado: 1, data_hora_termino: { gt: expect.any(Date) } }]);
    expect(where.OR[1].data_hora_termino.gt.getTime()).toBeGreaterThanOrEqual(antes);
    expect(prisma.visitantes.findFirst).toHaveBeenCalledWith({ where: { codigo_acesso: pin, data_saida: null } });
  });

  it('PIN ocupado: sorteia outro', async () => {
    let n = 0;
    const prisma = prismaCom(() => n++ < 2);
    await gerarPinUnicoVisita(prisma);
    expect(prisma.visitas.findFirst).toHaveBeenCalledTimes(3);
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
