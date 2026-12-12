import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Facial direcionado a porteiros escolhidos (pedido do dono, 01/12: "a ligação daquele facial vai ser
 * somente para aquele login daquele porteiro"). Sem configuração = todos os porteiros (o de sempre).
 * Salvaguarda: nenhum escolhido com o console aberto → toca para todos os porteiros online e a chamada
 * fica marcada (porteiros_salvaguarda = 1).
 */
const AGORA = Date.UTC(2026, 11, 1, 17, 5, 0);
const SEGREDO = 'segredo-token-voz';

const P3 = { papel: 'portaria' as const, uid: 3, nome: 'Carlos Porteiro', idCondominio: 1 };
const P4 = { papel: 'portaria' as const, uid: 4, nome: 'Diana Porteira', idCondominio: 1 };

function montar(opts: { porteiros?: string | null; online?: number[]; cond?: Record<string, any> } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      {
        id: 1,
        nome: 'Residencial Teste',
        ativo: 1,
        interfone_contratado: 1,
        interfone_ativo: 1,
        interfone_toque_apto_s: 30,
        interfone_transferir: 1,
        interfone_toque_portaria_s: 45,
        ...opts.cond,
      },
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1 },
    ],
    apartamentos: [{ id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' }],
    users: [{ id: 7, name: 'Ana Morador', fcm_token: 'f7', interfone_receber: 1 }],
    apartamentos_Users: [{ id: 1, id_apto: 100, id_user: 7, vencimento: null }],
    facial_Devices: [
      {
        id: 12,
        id_condominio: 1,
        nome: 'Portão dos fundos',
        ativo: 1,
        fabricante: 'intelbras',
        ip: '10.0.0.5',
        porta: 80,
        interfone_habilitado: 1,
        interfone_senha: 'x',
        interfone_blocos: null,
        interfone_dtmf: null,
        interfone_porteiros: opts.porteiros ?? null,
      },
    ],
    funcionarios_Portaria: [
      { id: 3, nome: 'Carlos Porteiro', id_condominio: 1, ativo: 1 },
      { id: 4, nome: 'Diana Porteira', id_condominio: 1, ativo: 1 },
      { id: 5, nome: 'Ex Porteiro', id_condominio: 1, ativo: 0 },
      { id: 6, nome: 'Porteiro de outro prédio', id_condominio: 2, ativo: 1 },
    ],
  });
  const online = new Set(opts.online ?? [3, 4]);
  const push = {
    tocar: jest.fn(async () => ({ tocou: 1, semApp: 0, ids: [7] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
  };
  const voz = {
    portaria: jest.fn(async () => true),
    ia: jest.fn(async () => true),
    avisoIa: jest.fn(async () => true),
    dtmf: jest.fn(async () => true),
    encerrar: jest.fn(async () => true),
    pararEscuta: jest.fn(async () => true),
  };
  const realtime = {
    porteirosOnline: jest.fn(async () => online.size > 0),
    porteiroOnline: jest.fn(async (id: number) => online.has(id)),
    emitirPortaria: jest.fn(),
    emitirPorteiros: jest.fn(),
    centralOnline: jest.fn(async () => false),
    emitirCentral: jest.fn(),
  };
  const facial = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: true })),
    registrarAberturaExterna: jest.fn(async () => undefined),
  };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(banco.prisma, nucleo, push as any, voz as any, facial as any, { registrar: jest.fn() } as any);
  acoes.agora = () => AGORA;
  const chamadas = () => banco.tabelas['interfone_Chamadas'];
  /** Facial → unidade, ninguém atende → portaria. */
  const naPortaria = async () => {
    const r = await nucleo.novaChamadaFacial('fac-12', '106');
    if (!r.ok) throw new Error('chamada não criada');
    await nucleo.ociosos();
    await nucleo.evento(r.id, { evento: 'toque_esgotado' });
    await nucleo.ociosos();
    return r.id;
  };
  const toques = (m: jest.Mock) => m.mock.calls.filter((c: any[]) => c[1] === 'interfone:chamada');
  return { ...banco, realtime, voz, facial, nucleo, acoes, chamadas, naPortaria, toques, online };
}

const antes = { t: process.env['VOZ_TOKEN_SECRET'], u: process.env['VOZ_TURN_SECRET'] };
beforeEach(() => {
  process.env['VOZ_TOKEN_SECRET'] = SEGREDO;
  process.env['VOZ_TURN_SECRET'] = 'turn';
});
afterAll(() => {
  for (const [k, v] of [['VOZ_TOKEN_SECRET', antes.t], ['VOZ_TURN_SECRET', antes.u]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('roteamento da chamada do facial para os porteiros', () => {
  it('sem configuração: toca para todos os porteiros, como sempre (nem consulta porteiro por porteiro)', async () => {
    const m = montar();
    const id = await m.naPortaria();
    expect(m.toques(m.realtime.emitirPortaria)).toEqual([[1, 'interfone:chamada', expect.objectContaining({ id })]]);
    expect(m.realtime.emitirPorteiros).not.toHaveBeenCalled();
    expect(m.realtime.porteiroOnline).not.toHaveBeenCalled();
    expect(m.chamadas()[0]).toMatchObject({ porteiros_ids: null });
    expect(m.chamadas()[0].porteiros_salvaguarda ?? 0).toBe(0);
  });

  it('porteiros escolhidos com o console aberto: toca só neles e a chamada guarda a lista', async () => {
    const m = montar({ porteiros: '[3]' });
    const id = await m.naPortaria();
    expect(m.toques(m.realtime.emitirPortaria)).toHaveLength(0);
    expect(m.toques(m.realtime.emitirPorteiros)).toEqual([[[3], 'interfone:chamada', expect.objectContaining({ id, portao: 'Portão dos fundos' })]]);
    expect(m.chamadas()[0]).toMatchObject({ estado: 'portaria', porteiros_ids: '[3]', porteiros_salvaguarda: 0 });
  });

  it('salvaguarda: nenhum escolhido online → toca para todos os porteiros online e marca a chamada', async () => {
    const m = montar({ porteiros: '[3]', online: [4] });
    const id = await m.naPortaria();
    expect(m.realtime.emitirPorteiros).not.toHaveBeenCalled();
    expect(m.toques(m.realtime.emitirPortaria)).toEqual([[1, 'interfone:chamada', expect.objectContaining({ id })]]);
    expect(m.chamadas()[0]).toMatchObject({ estado: 'portaria', porteiros_ids: null, porteiros_salvaguarda: 1 });
  });

  it('porteiro desativado, excluído ou de outro condomínio sai da lista sozinho', async () => {
    const m = montar({ porteiros: '[5,3,99,6]' });
    await m.naPortaria();
    expect(m.toques(m.realtime.emitirPorteiros)).toEqual([[[3], 'interfone:chamada', expect.anything()]]);
    expect(m.chamadas()[0]).toMatchObject({ porteiros_ids: '[3]' });
  });

  it('todos os escolhidos saíram (desativados/excluídos): volta a ser todos, sem marcar salvaguarda', async () => {
    const m = montar({ porteiros: '[5,99]' });
    await m.naPortaria();
    expect(m.realtime.emitirPorteiros).not.toHaveBeenCalled();
    expect(m.toques(m.realtime.emitirPortaria)).toHaveLength(1);
    expect(m.chamadas()[0]).toMatchObject({ porteiros_ids: null });
    expect(m.chamadas()[0].porteiros_salvaguarda ?? 0).toBe(0);
  });

  it('ninguém online no condomínio: segue o caminho de antes (não há portaria para tocar)', async () => {
    const m = montar({ porteiros: '[3]', online: [] });
    const r = await m.nucleo.novaChamadaFacial('fac-12', '106');
    await m.nucleo.ociosos();
    await expect(m.nucleo.evento((r as any).id, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(m.realtime.emitirPorteiros).not.toHaveBeenCalled();
    expect(m.toques(m.realtime.emitirPortaria)).toHaveLength(0);
  });

  it('visitante disca a portaria no facial (facial_portaria): também vai só para os escolhidos', async () => {
    const m = montar({ porteiros: '[4]', cond: { central_contratada: 1, interfone_numero_portaria: '0' } });
    const r = await m.nucleo.novaChamadaFacial('fac-12', '0');
    await m.nucleo.ociosos();
    expect(r).toMatchObject({ ok: true, tipo: 'facial_portaria', estado: 'portaria' });
    expect(m.toques(m.realtime.emitirPorteiros)).toEqual([[[4], 'interfone:chamada', expect.objectContaining({ id: (r as any).id })]]);
    expect(m.toques(m.realtime.emitirPortaria)).toHaveLength(0);
    expect(m.chamadas()[0]).toMatchObject({ porteiros_ids: '[4]', porteiros_salvaguarda: 0 });
  });
});

describe('quem pode ver e agir na chamada direcionada (servidor, não só a tela)', () => {
  it('atender: o escolhido atende; outro porteiro do mesmo condomínio → 403', async () => {
    const m = montar({ porteiros: '[3]' });
    const id = await m.naPortaria();
    await expect(m.acoes.atender(id, P4)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.atender(id, P3)).resolves.toMatchObject({ id });
  });

  it('abrir, encerrar, foto e cadastro: outro porteiro → 403', async () => {
    const m = montar({ porteiros: '[3]' });
    const id = await m.naPortaria();
    await m.acoes.atender(id, P3);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(id, P4)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.encerrarPortaria(id, P4)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.fotoNaChamada(id, P4)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.abrir(id, P3)).resolves.toEqual({ ok: true });
  });

  it('salvaguarda: qualquer porteiro do condomínio atende', async () => {
    const m = montar({ porteiros: '[3]', online: [4] });
    const id = await m.naPortaria();
    await expect(m.acoes.atender(id, P4)).resolves.toMatchObject({ id });
  });

  it('sem configuração: qualquer porteiro do condomínio atende (como antes)', async () => {
    const m = montar();
    const id = await m.naPortaria();
    await expect(m.acoes.atender(id, P4)).resolves.toMatchObject({ id });
  });

  it('lista de hoje: a chamada em andamento direcionada não aparece para os outros porteiros (nem toca depois do F5)', async () => {
    const m = montar({ porteiros: '[3]' });
    const id = await m.naPortaria();
    expect((await m.acoes.hoje(1, 3)).map((c) => c.id)).toEqual([id]);
    expect(await m.acoes.hoje(1, 4)).toEqual([]);
    // Terminada, entra no histórico do dia de todos.
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 40 });
    expect((await m.acoes.hoje(1, 4)).map((c) => c.id)).toEqual([id]);
  });

  // Auditoria 12/12 (C14): GET /interfone/portaria/dia com a data de hoje devolvia a chamada em andamento a todos.
  it('lista de um dia com a data de hoje: mesma regra do /hoje (em andamento direcionada, só para os escolhidos)', async () => {
    const m = montar({ porteiros: '[3]' });
    const id = await m.naPortaria();
    const hoje = new Date(AGORA - 3 * 3_600_000).toISOString().slice(0, 10);
    expect((await m.acoes.dia(1, hoje, 3)).map((c) => c.id)).toEqual([id]);
    expect(await m.acoes.dia(1, hoje, 4)).toEqual([]);
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 40 });
    expect((await m.acoes.dia(1, hoje, 4)).map((c) => c.id)).toEqual([id]);
  });
});
