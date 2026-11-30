import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfonePortariaController } from './interfone-portaria.controller';
import { verificarTokenVoz } from './token-voz';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Console liga para o facial (portaria_facial, 30/11): o porteiro chama o terminal facial do portão para
 * falar com quem está lá, vendo o vídeo, e pode abrir o portão (com motivo).
 */
const AGORA = Date.UTC(2026, 10, 30, 17, 5, 0);
const SEGREDO = 'segredo-token-voz';

const facial = (o: Record<string, any>) => ({
  id_condominio: 1,
  ativo: 1,
  fabricante: 'intelbras',
  ip: '10.0.0.5',
  porta: 80,
  interfone_habilitado: 1,
  interfone_senha: 'senha-sip',
  interfone_blocos: null,
  interfone_dtmf: null,
  interfone_registrado: 1,
  ...o,
});

function montar(opts: { cond?: Record<string, any> } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      { id: 1, nome: 'Residencial Teste', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_toque_portaria_s: 45, ...opts.cond },
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_toque_portaria_s: 45 },
    ],
    apartamentos: [{ id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' }],
    facial_Devices: [
      facial({ id: 12, nome: 'Portão social' }),
      facial({ id: 13, nome: 'Garagem', interfone_registrado: 0 }),
      facial({ id: 14, nome: 'Catraca sem interfone', interfone_habilitado: 0, interfone_senha: null, interfone_registrado: 0 }),
      facial({ id: 15, nome: 'Desativado', ativo: 0 }),
      facial({ id: 16, nome: 'Sem senha', interfone_senha: null }),
      facial({ id: 20, id_condominio: 2, nome: 'Outro prédio' }),
    ],
    funcionarios_Portaria: [
      { id: 3, nome: 'Carlos Porteiro', id_condominio: 1 },
      { id: 5, nome: 'Paulo Porteiro', id_condominio: 1 },
    ],
  });
  const push = {
    tocar: jest.fn(async () => ({ tocou: 0, semApp: 0, ids: [] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
    podemTocar: jest.fn(async () => []),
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
    porteirosOnline: jest.fn(async () => true),
    emitirPortaria: jest.fn(),
    centralOnline: jest.fn(async () => false),
    emitirCentral: jest.fn(),
  };
  const facialSvc = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: true })),
    registrarAberturaExterna: jest.fn(async () => undefined),
  };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(banco.prisma, nucleo, push as any, voz as any, facialSvc as any, auditoria as any);
  acoes.agora = () => AGORA;
  return { ...banco, push, voz, realtime, facial: facialSvc, auditoria, nucleo, acoes };
}

const CARLOS = { papel: 'portaria' as const, uid: 3, nome: 'Carlos Porteiro', idCondominio: 1 };
const PAULO = { papel: 'portaria' as const, uid: 5, nome: 'Paulo Porteiro', idCondominio: 1 };
const OUTRO_PREDIO = { papel: 'portaria' as const, uid: 4, nome: 'Outro', idCondominio: 2 };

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

describe('faciais para ligar (card "Ligar para o facial")', () => {
  it('só os faciais ativos do condomínio do porteiro com a conta SIP configurada, por nome, com o estado na central', async () => {
    const m = montar();
    await expect(m.acoes.faciaisParaLigar(CARLOS)).resolves.toEqual([
      { id: 13, nome: 'Garagem', registrado: false },
      { id: 12, nome: 'Portão social', registrado: true },
    ]);
  });

  it('módulo desligado → 403 modulo_desligado', async () => {
    const m = montar({ cond: { interfone_ativo: 0 } });
    await expect(m.acoes.faciaisParaLigar(CARLOS)).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
  });
});

describe('ligarFacial', () => {
  it('cria a portaria_facial tocando, com o facial e o porteiro; devolve o token de origem e audita', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({
      id: d.id,
      id_condominio: 1,
      tipo: 'portaria_facial',
      estado: 'chamando',
      id_facial: 12,
      id_porteiro_origem: 3,
      id_apartamento: null,
      destino: 'local',
    });
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toMatchObject({ cid: d.id, papel: 'origem', uid: 3 });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_LIGAR_FACIAL',
        modulo: 'interfone',
        id_condominio: 1,
        entidade_id: d.id,
        autor_id: 3,
        autor_tipo: 'funcionario_portaria',
        detalhes: { id_facial: 12 },
      }),
    );
    // Não toca nos consoles nem nos celulares: a ligação é do porteiro para o facial.
    expect(m.realtime.emitirPortaria).not.toHaveBeenCalled();
    expect(m.push.tocar).not.toHaveBeenCalled();
  });

  it('facial de outro condomínio → 403; inexistente → 404; sem interfone, sem senha ou desativado → 409; fora da central → 409 facial_offline', async () => {
    const m = montar();
    await expect(m.acoes.ligarFacial(CARLOS, 20)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.ligarFacial(CARLOS, 999)).rejects.toMatchObject({ status: 404 });
    for (const id of [14, 15, 16]) {
      await expect(m.acoes.ligarFacial(CARLOS, id)).rejects.toMatchObject({ status: 409, response: { motivo: 'facial_sem_interfone' } });
    }
    await expect(m.acoes.ligarFacial(CARLOS, 13)).rejects.toMatchObject({ status: 409, response: { motivo: 'facial_offline' } });
    expect(m.tabelas['interfone_Chamadas'] ?? []).toHaveLength(0);
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('porteiro de outro condomínio não liga para o facial deste', async () => {
    const m = montar();
    await expect(m.acoes.ligarFacial(OUTRO_PREDIO, 12)).rejects.toMatchObject({ status: 403 });
  });

  it('módulo desligado → 403 modulo_desligado', async () => {
    const m = montar({ cond: { interfone_ativo: 0 } });
    await expect(m.acoes.ligarFacial(CARLOS, 12)).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
  });

  it('clique duplo: o segundo pedido logo em seguida → 409 em_andamento', async () => {
    const m = montar();
    await m.acoes.ligarFacial(CARLOS, 12);
    await expect(m.acoes.ligarFacial(CARLOS, 12)).rejects.toMatchObject({ status: 409, response: { motivo: 'em_andamento' } });
  });

  it('o serviço de voz recebe a conta SIP do facial e o toque (sem monitores)', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    await expect(m.nucleo.dadosParaServico(d.id)).resolves.toMatchObject({
      id: d.id,
      tipo: 'portaria_facial',
      estado: 'chamando',
      toque_s: 30,
      conta_facial: 'fac12',
      monitores: [],
    });
  });

  it('chamada comum não leva conta_facial ao serviço', async () => {
    const m = montar();
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, created_at: new Date(AGORA) },
    });
    expect(await m.nucleo.dadosParaServico(c.id)).not.toHaveProperty('conta_facial');
  });
});

describe('na conversa com o facial', () => {
  async function atendida(m: ReturnType<typeof montar>) {
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    // O voz manda o `atendida` com o porteiro que ligou quando o facial atende.
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    return d.id;
  }

  it('o porteiro que ligou abre o portão do próprio facial; o motivo é obrigatório e vai para a auditoria', async () => {
    const m = montar();
    const id = await atendida(m);
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'portaria', atendida_por_id: 3, atendida_por_nome: 'Carlos Porteiro' });

    await expect(m.acoes.abrir(id, CARLOS)).rejects.toMatchObject({ status: 400, response: { motivo: 'motivo_obrigatorio' } });
    await expect(m.acoes.abrir(id, CARLOS, { codigo: 'xyz' as any })).rejects.toMatchObject({ status: 400, response: { motivo: 'motivo_invalido' } });
    await expect(m.acoes.abrir(id, CARLOS, { codigo: 'outro' })).rejects.toMatchObject({ status: 400, response: { motivo: 'motivo_obrigatorio' } });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();

    await expect(m.acoes.abrir(id, CARLOS, { codigo: 'entrega' })).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, { origem: 'interfone', tipoPessoa: 'visitante', nomePessoa: 'Interfone portaria' });
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ porta_aberta_por_nome: 'Carlos Porteiro', porta_aberta_como: 'agente' });
    expect(m.auditoria.registrar).toHaveBeenLastCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        autor_id: 3,
        autor_tipo: 'funcionario_portaria',
        entidade_id: id,
        descricao: 'Portão "Portão social" aberto pela portaria na ligação do console para o facial',
        detalhes: expect.objectContaining({ motivo: { codigo: 'entrega' }, papel: 'portaria', id_facial: 12 }),
      }),
    );
  });

  it('outro porteiro do prédio não abre; tocando ainda não abre', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    await expect(m.acoes.abrir(d.id, CARLOS, { codigo: 'entrega' })).resolves.toMatchObject({ ok: false, motivo: 'chamada_nao_atendida' });
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(d.id, PAULO, { codigo: 'entrega' })).resolves.toMatchObject({ ok: false, motivo: 'atendida_por_outro' });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('agente falhou e o facial tem DTMF → abre pelo DTMF da ligação', async () => {
    const m = montar();
    m.tabelas['facial_Devices'][0].interfone_dtmf = '#1';
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false } as any);
    const id = await atendida(m);
    await expect(m.acoes.abrir(id, CARLOS, { codigo: 'visitante_identificado' })).resolves.toEqual({ ok: true });
    expect(m.voz.dtmf).toHaveBeenCalledWith(id, '#1');
  });

  it('o cadastro do visitante (fluxo da chamada que chegou) não vale na ligação para o facial', async () => {
    const m = montar();
    const id = await atendida(m);
    const r = await m.acoes.cadastrarNaChamada(id, CARLOS, {
      nome: 'Érica', cpf: null, tipo: 'visita', id_apartamento: 100, consentimento_rosto: false, abrir: true,
      assistido: { nome: false, cpf: false }, foto_nova: false, confirmou_mesma_pessoa: false,
    } as any);
    expect(r).toEqual({ ok: false, motivo: 'sem_portao' });
  });

  it('ninguém "atende" a ligação para o facial pela rota de atender (morador nem porteiro)', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    await expect(m.acoes.atender(d.id, PAULO)).rejects.toMatchObject({ status: 409 });
  });

  it('encerrar: o porteiro que ligou encerra tocando e em conversa; outro porteiro do prédio não', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    await expect(m.acoes.encerrarPortaria(d.id, PAULO)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.encerrarPortaria(d.id, CARLOS)).resolves.toEqual({ ok: true });
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.encerrarPortaria(d.id, CARLOS)).resolves.toEqual({ ok: true });
    expect(m.voz.encerrar).toHaveBeenCalledTimes(2);
  });
});

describe('chamadas do dia e órfãs', () => {
  it('na lista do console aparece com o nome do facial no lugar da unidade', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await m.nucleo.evento(d.id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 15 });
    const [item] = await m.acoes.hoje(1);
    expect(item).toMatchObject({
      id: d.id,
      tipo: 'portaria_facial',
      unidade: 'Portão social',
      id_apartamento: null,
      resultado: 'atendida_portaria',
      atendida_por_nome: 'Carlos Porteiro',
    });
  });

  it('tocando além do toque + folga (o console nunca conectou): fechada como falha e o serviço encerra', async () => {
    const m = montar();
    const d = await m.acoes.ligarFacial(CARLOS, 12);
    m.nucleo.agora = () => AGORA + 30_000 + 25_000 + 1_000;
    await expect(m.nucleo.fecharOrfas()).resolves.toBe(1);
    await m.nucleo.ociosos();
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(m.voz.encerrar).toHaveBeenCalledWith(d.id);
  });

  it('ainda dentro do toque: não é órfã', async () => {
    const m = montar();
    await m.acoes.ligarFacial(CARLOS, 12);
    m.nucleo.agora = () => AGORA + 40_000;
    await expect(m.nucleo.fecharOrfas()).resolves.toBe(0);
  });
});

describe('rotas do porteiro', () => {
  const PORTEIRO: any = { sub: 3, nome: 'Carlos', id_condominio: 1, tipo_sub: 'funcionario_portaria' };
  const SINDICO: any = { sub: 9, nome: 'Síndico', id_condominio: 1, tipo_sub: 'sindico' };
  const QUEM = { papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 };

  function controller() {
    const a = {
      ligarFacial: jest.fn(async () => ({ id: 1 })),
      faciaisParaLigar: jest.fn(async () => []),
      abrir: jest.fn(async () => ({ ok: true })),
    };
    return { a, c: new InterfonePortariaController(a as any) };
  }

  it('ligar-facial e faciais repassam o porteiro do token; id inválido → 400; síndico → 403', async () => {
    const { a, c } = controller();
    await c.ligarFacial({ id_facial: 12 }, PORTEIRO);
    expect(a.ligarFacial).toHaveBeenCalledWith(QUEM, 12);
    expect(() => c.ligarFacial({ id_facial: 'x' as any }, PORTEIRO)).toThrow(/id_facial/);
    expect(() => c.ligarFacial({ id_facial: 12 }, SINDICO)).toThrow(/porteiro/);
    await c.faciais(PORTEIRO);
    expect(a.faciaisParaLigar).toHaveBeenCalledWith(QUEM);
    expect(() => c.faciais(SINDICO)).toThrow(/porteiro/);
  });

  it('abrir repassa o motivo do corpo (ligação para o facial); sem corpo, sem motivo', async () => {
    const { a, c } = controller();
    await c.abrir(7, PORTEIRO, { motivo: { codigo: 'entrega' } });
    expect(a.abrir).toHaveBeenCalledWith(7, QUEM, { codigo: 'entrega' });
    await c.abrir(8, PORTEIRO, undefined as any);
    expect(a.abrir).toHaveBeenLastCalledWith(8, QUEM, null);
  });
});
