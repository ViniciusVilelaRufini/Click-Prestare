import { InterfoneService, dadosToqueParaApp, marcarMoradorRecusou, marcarResponsavelBloqueado, moradorRecusouNaChamada } from './interfone.service';
import { InterfoneVersaoAtendeuService } from './interfone-versao-atendeu.service';
import { InterfoneAcoesService, contextoAberturaDaPortaria, contextoAberturaDoMorador, contextoAberturaDoPedido } from './interfone-acoes.service';
import { verificarTokenVoz } from './token-voz';
import { criarBancoFalso } from './banco-falso.spec';

const AGORA = Date.UTC(2026, 10, 27, 17, 5, 0);
const SEGREDO = 'segredo-token-voz';

function montar(opts: { online?: boolean; dtmf?: string | null; cond?: Record<string, any> } = {}) {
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
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_transferir: 1, interfone_toque_portaria_s: 45 },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' },
      { id: 200, id_condominio: 1, apto: '201', bloco: 'A', interfone_ramal: '201' },
      { id: 900, id_condominio: 2, apto: '1', bloco: null, interfone_ramal: '1' },
    ],
    users: [
      { id: 7, name: 'Ana Morador', fcm_token: 'f7', interfone_receber: 1 },
      { id: 8, name: 'Bruno Morador', fcm_token: 'f8', interfone_receber: 1 },
      { id: 9, name: 'Carla Vizinha', fcm_token: 'f9', interfone_receber: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null },
      { id: 3, id_apto: 200, id_user: 9, vencimento: null },
    ],
    facial_Devices: [
      {
        id: 12,
        id_condominio: 1,
        nome: 'Portão social',
        ativo: 1,
        fabricante: 'intelbras',
        ip: '10.0.0.5',
        porta: 80,
        interfone_habilitado: 1,
        interfone_senha: 'x',
        interfone_blocos: null,
        interfone_dtmf: opts.dtmf ?? null,
      },
    ],
    funcionarios_Portaria: [
      { id: 3, nome: 'Carlos Porteiro', id_condominio: 1 },
      { id: 4, nome: 'Outro Porteiro', id_condominio: 2 },
    ],
  });
  const push = {
    tocar: jest.fn(async () => ({ tocou: 2, semApp: 0, ids: [7, 8] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
    podemTocar: jest.fn(async (ids: number[]) => ids.filter((i) => i === 7 || i === 8)),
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
    porteirosOnline: jest.fn(async () => opts.online ?? true),
    emitirPortaria: jest.fn(),
    centralOnline: jest.fn(async () => false),
    emitirCentral: jest.fn(),
  };
  const facial = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: true })),
    registrarAberturaExterna: jest.fn(async () => undefined),
  };
  const storage = { assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`) };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(
    banco.prisma,
    nucleo,
    push as any,
    voz as any,
    facial as any,
    auditoria as any,
    storage as any,
  );
  acoes.agora = () => AGORA;
  // Os testes conferem depois do que o núcleo e as ações disparam em segundo plano.
  const esperar = () => nucleo.ociosos();
  return { ...banco, push, voz, realtime, facial, auditoria, storage, nucleo, acoes, esperar };
}

const ANA = { papel: 'morador' as const, uid: 7, nome: 'Ana Morador' };
const BRUNO = { papel: 'morador' as const, uid: 8, nome: 'Bruno Morador' };
const CARLA = { papel: 'morador' as const, uid: 9, nome: 'Carla Vizinha' };
const PORTEIRO = { papel: 'portaria' as const, uid: 3, nome: 'Carlos Porteiro', idCondominio: 1 };
const PORTEIRO_OUTRO = { papel: 'portaria' as const, uid: 4, nome: 'Outro Porteiro', idCondominio: 2 };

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

async function chamadaFacial(m: ReturnType<typeof montar>) {
  const r = await m.nucleo.novaChamadaFacial('fac-12', '106');
  if (!r.ok) throw new Error('chamada não criada');
  return r.id;
}

describe('atender', () => {
  it('R-versao: o morador que atende grava a versão do interfone do aparelho (ausente = 0); porteiro não grava', async () => {
    const m = montar({ online: true });
    const versoes = new InterfoneVersaoAtendeuService();
    const acoes = new InterfoneAcoesService(
      m.prisma, m.nucleo, m.push as any, m.voz as any, m.facial as any, m.auditoria as any, m.storage as any,
      undefined, undefined, undefined, versoes,
    );
    acoes.agora = () => AGORA;
    const id = await chamadaFacial(m);
    await acoes.atender(id, ANA, 4);
    await expect(versoes.daChamada(id, 7)).resolves.toBe(4);
    const id2 = await chamadaFacial(m);
    await acoes.atender(id2, ANA);
    await expect(versoes.daChamada(id2, 7)).resolves.toBe(0);
    await versoes.gravar(id2, 7, 'quatro');
    await expect(versoes.daChamada(id2, 7)).resolves.toBe(0);
  });

  it('morador da unidade recebe os dados de entrada com token de 120 s do papel morador', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    const d = await m.acoes.atender(id, ANA);
    expect(d).toMatchObject({ id, wss: `wss://voz.prestarecondominios.com.br:8089/ws?t=${d.token}`, sip_uri: 'sip:entrar@voz.prestarecondominios.com.br' });
    expect(d.ice).toHaveLength(2);
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toEqual({ cid: id, papel: 'morador', uid: 7, nome: 'Ana Morador' });
  });

  it('atender não marca a chamada como atendida (quem marca é o serviço quando a mídia entra)', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.acoes.atender(id, ANA);
    expect(m.tabelas['interfone_Chamadas'][0].estado).toBe('chamando');
  });

  it('dois atender seguidos de moradores diferentes → o segundo 409 ja_atendida; o mesmo morador repete', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.acoes.atender(id, ANA);
    await expect(m.acoes.atender(id, BRUNO)).rejects.toMatchObject({ status: 409, response: { motivo: 'ja_atendida' } });
    await expect(m.acoes.atender(id, ANA)).resolves.toMatchObject({ id });
  });

  it('a reserva vence em 15 s e outro morador pode atender', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.acoes.atender(id, ANA);
    m.acoes.agora = () => AGORA + 15_001;
    await expect(m.acoes.atender(id, BRUNO)).resolves.toMatchObject({ id });
  });

  it('chamada encerrada → 409 encerrada; já atendida → 409 ja_atendida', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.atender(id, BRUNO)).rejects.toMatchObject({ status: 409, response: { motivo: 'ja_atendida' } });
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 3 });
    await expect(m.acoes.atender(id, BRUNO)).rejects.toMatchObject({ status: 409, response: { motivo: 'encerrada' } });
  });

  it('morador sem vínculo com a unidade → 403', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.atender(id, CARLA)).rejects.toMatchObject({ status: 403 });
  });

  it('chamada inexistente → 404', async () => {
    const m = montar();
    await expect(m.acoes.atender(999, ANA)).rejects.toMatchObject({ status: 404 });
  });

  it('chamada já na portaria: morador não atende mais (409); porteiro atende', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.atender(id, PORTEIRO)).rejects.toMatchObject({ status: 409 });
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject({ status: 409, response: { motivo: 'ja_atendida' } });
    const d = await m.acoes.atender(id, PORTEIRO);
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toMatchObject({ papel: 'portaria', uid: 3 });
  });

  it('porteiro de outro condomínio → 403', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await expect(m.acoes.atender(id, PORTEIRO_OUTRO)).rejects.toMatchObject({ status: 403 });
  });

  it('sem segredo de token configurado → 503 (falha fechado)', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    delete process.env['VOZ_TOKEN_SECRET'];
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject({ status: 503 });
  });
});

describe('recusar', () => {
  it('um recusa: nada muda; todos recusam → recusou e vai para a portaria', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.esperar();
    await expect(m.acoes.recusar(id, 7)).resolves.toEqual({ ok: true });
    expect(m.voz.portaria).not.toHaveBeenCalled();
    await m.acoes.recusar(id, 7); // repetido não conta duas vezes
    expect(m.voz.portaria).not.toHaveBeenCalled();
    await m.acoes.recusar(id, 8);
    expect(m.voz.portaria).toHaveBeenCalledWith(id);
    const c = m.tabelas['interfone_Chamadas'][0];
    expect(c).toMatchObject({ motivo_portaria: 'recusou', estado: 'portaria' });
    expect(JSON.parse(c.recusas)).toEqual([7, 8]);
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', expect.objectContaining({ id, motivo: 'recusou' }));
  });

  it('todos recusam sem porteiro online → encerra a chamada no serviço', async () => {
    const m = montar({ online: false });
    const id = await chamadaFacial(m);
    await m.esperar();
    await m.acoes.recusar(id, 7);
    await m.acoes.recusar(id, 8);
    expect(m.voz.portaria).not.toHaveBeenCalled();
    expect(m.voz.encerrar).toHaveBeenCalledWith(id);
  });

  it('sem vínculo → 403', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.recusar(id, 9)).rejects.toMatchObject({ status: 403 });
  });
});

describe('abrir', () => {
  async function atendidaPorAna(m: ReturnType<typeof montar>) {
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    return id;
  }

  it('por quem não atendeu → {ok:false} sem acionar nada', async () => {
    const m = montar();
    const id = await atendidaPorAna(m);
    await expect(m.acoes.abrir(id, BRUNO)).resolves.toMatchObject({ ok: false });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('chamada ainda tocando ou encerrada → recusado', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toMatchObject({ ok: false });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 9 });
    await expect(m.acoes.abrir(id, ANA)).resolves.toMatchObject({ ok: false });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('ok → aciona o facial da chamada, grava quem abriu e audita', async () => {
    const m = montar();
    const id = await atendidaPorAna(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      nomePessoa: 'Interfone Bloco A · Apto 106',
      refs: { origem: 'interfone_direto', id_chamada: id },
    });
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({
      porta_aberta_por_nome: 'Ana Morador',
      porta_aberta_como: 'agente',
      porta_aberta_em: new Date(AGORA),
    });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', modulo: 'interfone', id_condominio: 1, entidade_id: id, autor_id: 7, autor_tipo: 'user' }),
    );
  });

  it('pode repetir enquanto a chamada está atendida', async () => {
    const m = montar();
    const id = await atendidaPorAna(m);
    await m.acoes.abrir(id, ANA);
    m.acoes.agora = () => AGORA + 5_001;
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(2);
  });

  it('agente falhou com certeza de que nada foi enviado e o facial tem DTMF → abre pelo DTMF', async () => {
    const m = montar({ dtmf: '#1' });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const id = await atendidaPorAna(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.voz.dtmf).toHaveBeenCalledWith(id, '#1');
    expect(m.tabelas['interfone_Chamadas'][0].porta_aberta_como).toBe('dtmf');
  });

  // Grave 14/12: o relé pode ter disparado e a resposta se perdido (rede lenta no condomínio). O DTMF seria um
  // segundo pulso — em motor de botão único ele para ou inverte o portão. Não manda DTMF e diz que não confirmou.
  it.each([
    ['incerto', { ok: false, erro: 'Tempo esgotado: o agente local não respondeu.', incerto: true }],
    ['sem classificação', { ok: false, erro: 'socket hang up' }],
  ])('agente falhou (%s) e o facial tem DTMF → não manda DTMF; abertura_nao_confirmada; nada gravado', async (_n, falha) => {
    const m = montar({ dtmf: '#1' });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce(falha as any);
    const id = await atendidaPorAna(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'abertura_nao_confirmada' });
    expect(m.voz.dtmf).not.toHaveBeenCalled();
    expect(m.facial.registrarAberturaExterna).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'][0].porta_aberta_em).toBeNull();
    expect(m.tabelas['interfone_Chamadas'][0].porta_aberta_como ?? null).toBeNull();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('DTMF certo mas a ligação não aceitou o DTMF → falha_ao_abrir (nada abriu)', async () => {
    const m = montar({ dtmf: '#1' });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    m.voz.dtmf.mockResolvedValueOnce(false);
    const id = await atendidaPorAna(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'falha_ao_abrir' });
    expect(m.facial.registrarAberturaExterna).not.toHaveBeenCalled();
  });

  it('agente falhou sem DTMF → {ok:false, motivo} e nada gravado', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const id = await atendidaPorAna(m);
    const r = await m.acoes.abrir(id, ANA);
    expect(r.ok).toBe(false);
    expect(r.motivo).toBeTruthy();
    expect(m.tabelas['interfone_Chamadas'][0].porta_aberta_em).toBeNull();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('porteiro que atendeu abre; auditoria com autor funcionario_portaria', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(id, PORTEIRO)).resolves.toEqual({ ok: true });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ autor_id: 3, autor_tipo: 'funcionario_portaria' }));
  });
});

describe('facial_portaria (visitante discou a portaria) — porteiro do prédio', () => {
  async function chamadaPortaria(m: ReturnType<typeof montar>) {
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, motivo_portaria: 'portaria', created_at: new Date(AGORA - 10_000) },
    });
    return c.id as number;
  }

  it('porteiro atende facial_portaria', async () => {
    const m = montar();
    const id = await chamadaPortaria(m);
    const d = await m.acoes.atender(id, PORTEIRO);
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toMatchObject({ cid: id, papel: 'portaria', uid: 3 });
  });

  it('porteiro que atendeu abre o portão da facial_portaria (sem unidade) e audita', async () => {
    const m = montar();
    const id = await chamadaPortaria(m);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(id, PORTEIRO)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, { origem: 'interfone', tipoPessoa: 'visitante', nomePessoa: 'Interfone portaria', refs: { origem: 'interfone_direto', id_chamada: id } });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', autor_id: 3, autor_tipo: 'funcionario_portaria', id_condominio: 1, entidade_id: id }),
    );
  });

  it('porteiro não precisa de motivo para abrir (o motivo é da central)', async () => {
    const m = montar();
    const id = await chamadaPortaria(m);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(id, PORTEIRO, undefined)).resolves.toEqual({ ok: true });
  });

  it('porteiro de outro condomínio não atende facial_portaria', async () => {
    const m = montar();
    const id = await chamadaPortaria(m);
    await expect(m.acoes.atender(id, PORTEIRO_OUTRO)).rejects.toMatchObject({ status: 403 });
  });

  it('central em condomínio sem central contratada → 403 (atender e abrir)', async () => {
    const m = montar();
    const id = await chamadaPortaria(m);
    const op = { papel: 'central' as const, uid: 5, nome: 'Olga' };
    await expect(m.acoes.atender(id, op)).rejects.toMatchObject({ status: 403 });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'central', uid: 5 });
    await expect(m.acoes.abrir(id, op, { codigo: 'entrega' })).rejects.toMatchObject({ status: 403 });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });
});

describe('ligar', () => {
  it('ligarPortaria sem porteiro online → 409 portaria_indisponivel', async () => {
    const m = montar({ online: false });
    await expect(m.acoes.ligarPortaria(ANA, 100)).rejects.toMatchObject({ status: 409, response: { motivo: 'portaria_indisponivel' } });
  });

  it('ligarPortaria cria a chamada na portaria, avisa o console e devolve token de origem', async () => {
    const m = montar();
    const d = await m.acoes.ligarPortaria(ANA, 100);
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({
      tipo: 'unidade_portaria',
      estado: 'portaria',
      id_apartamento: 100,
      id_user_origem: 7,
      id_condominio: 1,
    });
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toEqual({ cid: d.id, papel: 'origem', uid: 7, nome: 'Ana Morador' });
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', {
      id: d.id,
      tipo: 'unidade_portaria',
      unidade: 'Bloco A · Apto 106',
      motivo: null,
      morador_nome: 'Ana Morador',
      foto_url: null,
    });
    // Uma chamada ativa por usuário.
    await expect(m.acoes.ligarPortaria(ANA, 100)).rejects.toMatchObject({ status: 409 });
    // O porteiro atende a ligação da unidade.
    await expect(m.acoes.atender(d.id, PORTEIRO)).resolves.toMatchObject({ id: d.id });
  });

  it('ligarPortaria sem vínculo → 403; módulo desligado → 403', async () => {
    const m = montar();
    await expect(m.acoes.ligarPortaria(CARLA, 100)).rejects.toMatchObject({ status: 403 });
    const m2 = montar({ cond: { interfone_ativo: 0 } });
    await expect(m2.acoes.ligarPortaria(ANA, 100)).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
  });

  it('ligarUnidade toca os moradores com portão "Portaria" e o morador atende', async () => {
    const m = montar();
    const d = await m.acoes.ligarUnidade(PORTEIRO, 100);
    await m.esperar();
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ tipo: 'portaria_unidade', estado: 'chamando', id_porteiro_origem: 3 });
    expect(m.push.tocar).toHaveBeenCalledWith(d.id, [7, 8], {
      tipo: 'portaria_unidade',
      unidade: 'Bloco A · Apto 106',
      portao: 'Portaria',
      condominio: 'Residencial Teste',
    });
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toMatchObject({ papel: 'origem', uid: 3 });
    await expect(m.acoes.atender(d.id, ANA)).resolves.toMatchObject({ id: d.id });
  });

  it('ligarUnidade de outro condomínio → 403; ninguém com app → 409 sem_app e chamada fechada', async () => {
    const m = montar();
    await expect(m.acoes.ligarUnidade(PORTEIRO, 900)).rejects.toMatchObject({ status: 403 });
    m.push.podemTocar.mockResolvedValueOnce([]);
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).rejects.toMatchObject({ status: 409, response: { motivo: 'sem_app' } });
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
  });
});

describe('consultas do app e do console', () => {
  it('historico: só quem tem vínculo, 30 dias, mais recente primeiro', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    m.tabelas['interfone_Chamadas'].push({
      ...m.tabelas['interfone_Chamadas'][0],
      id: 50,
      created_at: new Date(AGORA - 31 * 86_400_000),
    });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    m.tabelas['interfone_Chamadas'][0].porta_aberta_em = new Date(AGORA);
    m.tabelas['interfone_Chamadas'][0].foto = 'https://bucket/interfone/x.jpg';
    const h = await m.acoes.historico(8, 100);
    expect(h).toEqual([
      {
        id,
        tipo: 'facial_unidade',
        inicio: new Date(AGORA),
        resultado: null,
        // C15 (12/12): outro morador da unidade, só o primeiro nome (como no estado_rotulo).
        atendida_por_nome: 'Ana',
        foto_url: 'https://bucket/interfone/x.jpg?assinada=1',
        porta_aberta: true,
        // Redesenho 30/11 (contrato do app): campos novos, todos opcionais para o app antigo.
        titulo: 'Portão',
        origem: 'facial',
        estado_rotulo: 'Em andamento',
        estado_tom: 'neutro',
        nao_atendida: false,
        porta_aberta_em: new Date(AGORA).toISOString(),
        motivo: null,
        empresa: null,
        id_visita: null,
        pode_cadastrar: false,
        duracao_s: null,
      },
    ]);
    await expect(m.acoes.historico(9, 100)).rejects.toMatchObject({ status: 403 });
  });

  it('portaria virtual: o resumo da IA sai só no console (hoje e dia); o histórico do app não leva resumo nem transcrição', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    Object.assign(m.tabelas['interfone_Chamadas'][0], {
      created_at: new Date(AGORA),
      estado: 'encerrada',
      resultado: 'atendida_ia',
      atendida_por_tipo: 'ia',
      atendida_por_nome: 'Portaria virtual',
      ia_iniciada_em: new Date(AGORA),
      ia_resumo: 'Entregador do iFood; o morador autorizou.',
      ia_classificacao: 'normal',
      ia_transcricao: '[{"papel":"visitante","texto":"Entrega do iFood para o cento e seis","t_s":1}]',
      ia_metricas: '{"custo_usd":0.02}',
    });
    const esperado = expect.objectContaining({ id, resultado: 'atendida_ia', atendida_por_nome: 'Portaria virtual', ia_resumo: 'Entregador do iFood; o morador autorizou.' });
    const console = [await m.acoes.hoje(1), await m.acoes.dia(1, '2026-11-27')];
    for (const l of console) {
      expect(l).toEqual([esperado]);
      expect(JSON.stringify(l)).not.toContain('cento e seis');
      expect(JSON.stringify(l)).not.toContain('custo_usd');
    }
    const app = await m.acoes.historico(7, 100);
    expect(app).toEqual([expect.objectContaining({ id, resultado: 'atendida_ia' })]);
    expect(app[0]).not.toHaveProperty('ia_resumo');
    const json = JSON.stringify(app);
    for (const proibido of ['Entregador', 'cento e seis', 'custo_usd']) expect(json).not.toContain(proibido);
    // Nenhum campo da IA (a origem 'portaria_virtual' do redesenho 30/11 contém "ia_", por isso por chave).
    for (const chave of Object.keys(app[0])) expect(chave.startsWith('ia_')).toBe(false);
  });

  it('hoje e dia: o resumo da IA troca a unidade por extenso pelo rótulo "Bloco A · Apto 106"', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    Object.assign(m.tabelas['interfone_Chamadas'][0], {
      created_at: new Date(AGORA),
      ia_resumo: 'Vinícius de Lézbo Fini autorizado a entrar na unidade A cento e seis.',
    });
    const esperado = expect.objectContaining({ id, ia_resumo: 'Vinícius de Lézbo Fini autorizado a entrar em Bloco A · Apto 106.' });
    expect(await m.acoes.hoje(1)).toEqual([esperado]);
    expect(await m.acoes.dia(1, '2026-11-27')).toEqual([esperado]);
  });

  it('hoje: chamadas do dia do condomínio, com a unidade', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    const h = await m.acoes.hoje(1);
    expect(h).toEqual([
      expect.objectContaining({ id, unidade: 'Bloco A · Apto 106', porta_aberta: false, id_apartamento: 100, porta_aberta_por_nome: null }),
    ]);
    await expect(m.acoes.hoje(2)).resolves.toEqual([]);
  });

  describe('dia: chamadas de um dia anterior (console)', () => {
    /** AGORA = 27/11/2026 14:05 em Brasília. */
    async function comChamada() {
      const m = montar();
      const id = await chamadaFacial(m);
      m.tabelas['interfone_Chamadas'][0].created_at = new Date(AGORA);
      return { m, id };
    }

    it('traz as chamadas do dia pedido, com unidade e apartamento', async () => {
      const { m, id } = await comChamada();
      await expect(m.acoes.dia(1, '2026-11-27')).resolves.toEqual([
        expect.objectContaining({ id, unidade: 'Bloco A · Apto 106', id_apartamento: 100 }),
      ]);
      await expect(m.acoes.dia(1, '2026-11-26')).resolves.toEqual([]);
      await expect(m.acoes.dia(2, '2026-11-27')).resolves.toEqual([]);
    });

    it('o dia é o de Brasília: 23h30 de Brasília (02h30 UTC do dia seguinte) fica no próprio dia', async () => {
      const { m, id } = await comChamada();
      m.tabelas['interfone_Chamadas'][0].created_at = new Date(Date.UTC(2026, 10, 26, 2, 30));
      await expect(m.acoes.dia(1, '2026-11-25')).resolves.toEqual([expect.objectContaining({ id })]);
      await expect(m.acoes.dia(1, '2026-11-26')).resolves.toEqual([]);
    });

    it.each(['abc', '2026-13-45', '27/11/2026', ''])('data malformada %p é 400 com a mensagem de formato', async (data) => {
      const { m } = await comChamada();
      await expect(m.acoes.dia(1, data)).rejects.toThrow('Data inválida. Use AAAA-MM-DD.');
    });

    it('aceita até 30 dias atrás', async () => {
      const { m } = await comChamada();
      await expect(m.acoes.dia(1, '2026-10-28')).resolves.toEqual([]);
    });

    it.each(['2026-11-28', '2026-10-27', '27/11/2026', '2026-02-30', '', 'abc'])('data %p → 400', async (data) => {
      const { m } = await comChamada();
      await expect(m.acoes.dia(1, data)).rejects.toMatchObject({ status: 400 });
    });

    it('módulo desligado → 403', async () => {
      const { m } = await comChamada();
      m.tabelas['condominios'][0].interfone_ativo = 0;
      await expect(m.acoes.dia(1, '2026-11-27')).rejects.toMatchObject({ status: 403 });
    });
  });

  it('estadoParaApp: estado, unidade, portão e se fui eu que atendi; sem vínculo → 403', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toEqual({
      id,
      tipo: 'facial_unidade',
      estado: 'atendida',
      resultado: null,
      unidade: 'Bloco A · Apto 106',
      condominio: 'Residencial Teste',
      portao: 'Portão social',
      foto_url: null,
      atendida_por_mim: true,
      escuta: null,
      sugestao: null,
    });
    await expect(m.acoes.estadoParaApp(id, 8)).resolves.toMatchObject({ atendida_por_mim: false });
    await expect(m.acoes.estadoParaApp(id, 9)).rejects.toMatchObject({ status: 403 });
  });

  it('preferência: lê e grava interfone_receber', async () => {
    const m = montar();
    await expect(m.acoes.preferencia(7)).resolves.toEqual({ receber: true });
    await expect(m.acoes.definirPreferencia(7, false)).resolves.toEqual({ receber: false });
    expect(m.tabelas['users'].find((u: any) => u.id === 7).interfone_receber).toBe(0);
  });

  it('disponivel: vínculo em condomínio com o módulo ligado', async () => {
    const m = montar();
    await expect(m.acoes.disponivel(7)).resolves.toMatchObject({ ativo: true, unidades: [expect.objectContaining({ id_apartamento: 100 })] });
    const m2 = montar({ cond: { interfone_contratado: 0 } });
    await expect(m2.acoes.disponivel(7)).resolves.toEqual({ ativo: false, unidades: [] });
  });

  it('encerrar pela portaria: só do próprio condomínio', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO_OUTRO)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO)).resolves.toEqual({ ok: true });
    expect(m.voz.encerrar).toHaveBeenCalledWith(id);
  });
});

describe('correções da revisão 2', () => {
  it('todos que TOCARAM recusam (há um terceiro morador sem app) → portaria na hora', async () => {
    const m = montar();
    m.tabelas['users'].push({ id: 10, name: 'Sem App', fcm_token: null, interfone_receber: 1 });
    m.tabelas['apartamentos_Users'].push({ id: 9, id_apto: 100, id_user: 10, vencimento: null });
    const id = await chamadaFacial(m);
    await m.esperar();
    expect(JSON.parse(m.tabelas['interfone_Chamadas'][0].tocou_ids)).toEqual([7, 8]);
    await m.acoes.recusar(id, 7);
    expect(m.voz.portaria).not.toHaveBeenCalled();
    await m.acoes.recusar(id, 8);
    expect(m.voz.portaria).toHaveBeenCalledWith(id);
  });

  it('duas recusas ao mesmo tempo: nenhuma se perde', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.esperar();
    await Promise.all([m.acoes.recusar(id, 7), m.acoes.recusar(id, 8)]);
    expect(JSON.parse(m.tabelas['interfone_Chamadas'][0].recusas).sort()).toEqual([7, 8]);
    expect(m.voz.portaria).toHaveBeenCalledWith(id);
  });

  it('todos recusam sem portaria: grava recusada antes de encerrar; o encerrada do serviço é descartado (sem perdida)', async () => {
    const m = montar({ online: false });
    const id = await chamadaFacial(m);
    await m.esperar();
    m.voz.encerrar.mockImplementationOnce(async () => {
      expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'encerrada', resultado: 'recusada' });
      return true;
    });
    await m.acoes.recusar(id, 7);
    await m.acoes.recusar(id, 8);
    expect(m.voz.encerrar).toHaveBeenCalledWith(id);
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    await m.esperar();
    expect(m.tabelas['interfone_Chamadas'][0].resultado).toBe('recusada');
    expect(m.push.perdida).not.toHaveBeenCalled();
  });

  it('unidade com monitor ativo não entra em "todos recusaram" (o toque segue)', async () => {
    const m = montar();
    m.tabelas['interfone_Monitores'].push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Sala', senha: 'x', ativo: 1 });
    const id = await chamadaFacial(m);
    await m.esperar();
    await m.acoes.recusar(id, 7);
    await m.acoes.recusar(id, 8);
    expect(m.voz.portaria).not.toHaveBeenCalled();
    expect(m.voz.encerrar).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'][0].estado).toBe('chamando');
  });

  it('recusas que chegam antes de o toque gravar quem tocou são reavaliadas depois', async () => {
    const m = montar();
    let soltarToque!: () => void;
    m.push.tocar.mockImplementationOnce(
      () => new Promise((r) => (soltarToque = () => r({ tocou: 2, semApp: 0, ids: [7, 8] }))) as any,
    );
    const id = await chamadaFacial(m);
    await m.acoes.recusar(id, 7);
    await m.acoes.recusar(id, 8);
    expect(m.voz.portaria).not.toHaveBeenCalled();
    soltarToque();
    await m.esperar();
    expect(m.voz.portaria).toHaveBeenCalledWith(id);
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'recusou' });
  });

  it('todos recusam sem portaria, mas a chamada mudou antes da gravação: não pede ao serviço para encerrar', async () => {
    const m = montar({ online: false });
    const id = await chamadaFacial(m);
    await m.esperar();
    jest.spyOn(m.nucleo, 'encerrarComo').mockResolvedValueOnce(false);
    await m.acoes.recusar(id, 7);
    await m.acoes.recusar(id, 8);
    expect(m.voz.encerrar).not.toHaveBeenCalled();
  });

  it('a trava de ligar dura 5 s depois da resposta', async () => {
    const m = montar();
    await m.acoes.ligarUnidade(PORTEIRO, 100);
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).rejects.toMatchObject({ status: 409, response: { motivo: 'em_andamento' } });
    m.acoes.agora = () => AGORA + 5_001;
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).resolves.toMatchObject({ id: 2 });
  });

  it('reserva do morador não bloqueia o porteiro depois que a chamada vai para a portaria', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.acoes.atender(id, ANA);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await expect(m.acoes.atender(id, PORTEIRO)).resolves.toMatchObject({ id });
  });

  it('recusar pelo mesmo usuário que reservou libera a reserva', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await m.esperar();
    await m.acoes.atender(id, ANA);
    await expect(m.acoes.atender(id, BRUNO)).rejects.toMatchObject({ status: 409 });
    await m.acoes.recusar(id, 7);
    await expect(m.acoes.atender(id, BRUNO)).resolves.toMatchObject({ id });
  });

  it('foto assinada no estado, no histórico e em hoje', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    m.tabelas['interfone_Chamadas'][0].foto = 'https://bucket/interfone/x.jpg';
    const assinada = 'https://bucket/interfone/x.jpg?assinada=1';
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ foto_url: assinada });
    expect((await m.acoes.historico(7, 100))[0].foto_url).toBe(assinada);
    expect((await m.acoes.hoje(1))[0].foto_url).toBe(assinada);
  });

  it('vínculo com vencimento passado: atende, abre, vê histórico, liga para a portaria e vê o interfone', async () => {
    const m = montar();
    for (const v of m.tabelas['apartamentos_Users']) v.vencimento = new Date(Date.UTC(2026, 8, 1));
    await expect(m.acoes.disponivel(7)).resolves.toMatchObject({ ativo: true, unidades: [expect.objectContaining({ id_apartamento: 100 })] });
    const id = await chamadaFacial(m);
    await m.esperar();
    expect((m.push.tocar.mock.calls as any[])[0][1]).toEqual([7, 8]);
    await expect(m.acoes.atender(id, ANA)).resolves.toMatchObject({ id });
    await expect(m.acoes.historico(7, 100)).resolves.toHaveLength(1);
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ estado: expect.any(String) });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.abrir(id, ANA)).resolves.toMatchObject({ ok: true });
    const m2 = montar();
    for (const v of m2.tabelas['apartamentos_Users']) v.vencimento = new Date(Date.UTC(2026, 8, 1));
    await expect(m2.acoes.ligarPortaria(BRUNO, 100)).resolves.toMatchObject({ id: expect.any(Number) });
  });

  it('histórico do morador só a partir do vínculo dele', async () => {
    const m = montar();
    await chamadaFacial(m);
    m.tabelas['apartamentos_Users'].find((v: any) => v.id_user === 8).created_at = new Date(AGORA + 1000);
    await expect(m.acoes.historico(8, 100)).resolves.toEqual([]);
    await expect(m.acoes.historico(7, 100)).resolves.toHaveLength(1);
  });

  it('histórico: vínculo criado há 20 dias e atualizado há 2 (mudou de unidade) não mostra chamadas de 5 dias atrás', async () => {
    const m = montar();
    await chamadaFacial(m);
    m.tabelas['interfone_Chamadas'][0].created_at = new Date(AGORA - 5 * 86_400_000);
    const v = m.tabelas['apartamentos_Users'].find((x: any) => x.id_user === 8);
    v.created_at = new Date(AGORA - 20 * 86_400_000);
    v.updated_at = new Date(AGORA - 2 * 86_400_000);
    await expect(m.acoes.historico(8, 100)).resolves.toEqual([]);
  });

  it('M5: chamada de antes do vínculo (morador novo da unidade) → 404 no GET chamadas/:id; o morador antigo segue vendo', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    m.tabelas['interfone_Chamadas'][0].created_at = new Date(AGORA - 86_400_000);
    m.tabelas['apartamentos_Users'].find((v: any) => v.id_user === 8).created_at = new Date(AGORA - 3_600_000);
    await expect(m.acoes.estadoParaApp(id, 8)).rejects.toMatchObject({ status: 404 });
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ id });
    await expect(m.acoes.estadoParaApp(id, 9)).rejects.toMatchObject({ status: 403 });
  });

  it('M5: vínculo que mudou de unidade (updated_at) depois da chamada → 404; vencimento não conta', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    m.tabelas['interfone_Chamadas'][0].created_at = new Date(AGORA - 5 * 86_400_000);
    const v = m.tabelas['apartamentos_Users'].find((x: any) => x.id_user === 8);
    v.created_at = new Date(AGORA - 20 * 86_400_000);
    v.updated_at = new Date(AGORA - 2 * 86_400_000);
    v.vencimento = new Date(AGORA - 10 * 86_400_000);
    await expect(m.acoes.estadoParaApp(id, 8)).rejects.toMatchObject({ status: 404 });
    v.updated_at = null;
    await expect(m.acoes.estadoParaApp(id, 8)).resolves.toMatchObject({ id });
  });

  describe('abrir', () => {
    async function atendidaPorAna(m: ReturnType<typeof montar>) {
      const id = await chamadaFacial(m);
      await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
      return id;
    }

    it('só até 210 s depois de atendida', async () => {
      const m = montar();
      const id = await atendidaPorAna(m);
      m.acoes.agora = () => AGORA + 210_001;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'chamada_expirada' });
      expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    });

    it('no máximo 3 por chamada e 5 s entre aberturas', async () => {
      const m = montar();
      const id = await atendidaPorAna(m);
      let t = AGORA;
      m.acoes.agora = () => t;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
      t += 4_000;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
      t += 1_001;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
      t += 5_001;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
      t += 5_001;
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(3);
    });

    it('abertura por DTMF entra no histórico de acessos como sucesso', async () => {
      const m = montar({ dtmf: '#1' });
      m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
      const id = await atendidaPorAna(m);
      await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
      expect(m.facial.registrarAberturaExterna).toHaveBeenCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'visitante',
        nomePessoa: 'Interfone Bloco A · Apto 106',
        nota: 'DTMF',
        refs: { origem: 'interfone_direto', id_chamada: id },
      });
    });

    it('porteiro de outro condomínio → 403; ligação portaria↔unidade → sem_portao; morador que perdeu o vínculo → 403', async () => {
      const m = montar();
      const id = await chamadaFacial(m);
      await m.nucleo.evento(id, { evento: 'toque_esgotado' });
      await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
      await expect(m.acoes.abrir(id, PORTEIRO_OUTRO)).rejects.toMatchObject({ status: 403 });
      // Morador com o mesmo uid do porteiro não é quem atendeu.
      await expect(m.acoes.abrir(id, { papel: 'morador', uid: 3, nome: 'x' })).rejects.toMatchObject({ status: 403 });

      const d = await m.acoes.ligarUnidade(PORTEIRO, 100);
      await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'morador', uid: 7 });
      await expect(m.acoes.abrir(d.id, ANA)).resolves.toEqual({ ok: false, motivo: 'sem_portao' });

      const id2 = await atendidaPorAna(m);
      m.tabelas['apartamentos_Users'] = m.tabelas['apartamentos_Users'].filter((v: any) => v.id_user !== 7);
      await expect(m.acoes.abrir(id2, ANA)).rejects.toMatchObject({ status: 403 });
    });
  });

  it('encerrar pela portaria: só chamada na portaria, atendida por ele ou originada por ele', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO)).rejects.toMatchObject({ status: 403 }); // tocando no apto
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO)).rejects.toMatchObject({ status: 403 }); // conversa do morador
    const id2 = await chamadaFacial(m);
    await m.nucleo.evento(id2, { evento: 'toque_esgotado' });
    await expect(m.acoes.encerrarPortaria(id2, PORTEIRO)).resolves.toEqual({ ok: true });
    const d = await m.acoes.ligarUnidade(PORTEIRO, 100);
    await expect(m.acoes.encerrarPortaria(d.id, PORTEIRO)).resolves.toEqual({ ok: true });
  });

  it('encerrar não derruba a chamada na portaria que outro porteiro já reservou (atendendo)', async () => {
    const m = montar();
    const COLEGA = { papel: 'portaria' as const, uid: 5, nome: 'Colega Porteiro', idCondominio: 1 };
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await m.acoes.atender(id, COLEGA);
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO)).rejects.toMatchObject({ status: 403 });
    expect(m.voz.encerrar).not.toHaveBeenCalled();
    await expect(m.acoes.encerrarPortaria(id, COLEGA)).resolves.toEqual({ ok: true });
    // Reserva vencida (o colega sumiu): volta a ser de qualquer porteiro do condomínio.
    const id2 = await chamadaFacial(m);
    await m.nucleo.evento(id2, { evento: 'toque_esgotado' });
    await m.acoes.atender(id2, COLEGA);
    m.acoes.agora = () => AGORA + 16_000;
    await expect(m.acoes.encerrarPortaria(id2, PORTEIRO)).resolves.toEqual({ ok: true });
  });

  it('chamada nova grava created_at no segundo cheio (23:59:59.6 não vira o dia seguinte)', async () => {
    const m = montar();
    m.acoes.agora = () => AGORA + 600;
    const d = await m.acoes.ligarUnidade(PORTEIRO, 100);
    const c = m.tabelas['interfone_Chamadas'].find((x: any) => x.id === d.id);
    expect(new Date(c.created_at).getTime()).toBe(AGORA);
  });

  it('ligar com toque duplo cria uma chamada só', async () => {
    const m = montar();
    const r = await Promise.allSettled([m.acoes.ligarPortaria(ANA, 100), m.acoes.ligarPortaria(ANA, 100)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.find((x) => x.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    expect(m.tabelas['interfone_Chamadas']).toHaveLength(1);
    const u = await Promise.allSettled([m.acoes.ligarUnidade(PORTEIRO, 100), m.acoes.ligarUnidade(PORTEIRO, 100)]);
    expect(u.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });

  it('ligarUnidade não espera o push (APNs lento) e decide sem_app pelos aparelhos', async () => {
    const m = montar();
    m.push.tocar.mockImplementationOnce(() => new Promise(() => undefined) as any);
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).resolves.toMatchObject({ id: 1 });
    m.acoes.agora = () => AGORA + 5_001; // passa a trava de ligar
    m.push.podemTocar.mockResolvedValueOnce([]);
    await expect(m.acoes.ligarUnidade(PORTEIRO, 200)).rejects.toMatchObject({ status: 409, response: { motivo: 'sem_app' } });
    expect(m.tabelas['interfone_Chamadas'][1]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
  });
});

describe('C1: módulo desligado no condomínio → 403 em todas as rotas', () => {
  const DESLIGADOS: [string, Record<string, number>][] = [
    ['condomínio inativo', { ativo: 0 }],
    ['módulo não contratado', { interfone_contratado: 0 }],
    ['módulo desligado pelo síndico', { interfone_ativo: 0 }],
  ];

  /** Chamada criada com o módulo ligado; depois o condomínio 1 desliga. */
  async function comChamadaEDesliga(flags: Record<string, number>) {
    const m = montar();
    const id = await chamadaFacial(m);
    Object.assign(m.tabelas['condominios'][0], flags);
    return { m, id };
  }

  const recusado = { status: 403, response: { motivo: 'modulo_desligado' } };

  it.each(DESLIGADOS)('portaria (%s): hoje, atender, ligar, abrir e encerrar → 403', async (_, flags) => {
    const { m, id } = await comChamadaEDesliga(flags);
    await expect(m.acoes.hoje(1)).rejects.toMatchObject(recusado);
    await expect(m.acoes.atender(id, PORTEIRO)).rejects.toMatchObject(recusado);
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).rejects.toMatchObject(recusado);
    await expect(m.acoes.abrir(id, PORTEIRO)).rejects.toMatchObject(recusado);
    await expect(m.acoes.abrir(9999, PORTEIRO)).rejects.toMatchObject(recusado);
    await expect(m.acoes.encerrarPortaria(id, PORTEIRO)).rejects.toMatchObject(recusado);
    expect(m.voz.encerrar).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas']).toHaveLength(1);
  });

  it.each(DESLIGADOS)('app (%s): atender, ligar-portaria, abrir e histórico → 403', async (_, flags) => {
    const { m, id } = await comChamadaEDesliga(flags);
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject(recusado);
    await expect(m.acoes.ligarPortaria(ANA, 100)).rejects.toMatchObject(recusado);
    await expect(m.acoes.abrir(id, ANA)).rejects.toMatchObject(recusado);
    await expect(m.acoes.historico(7, 100)).rejects.toMatchObject(recusado);
    await expect(m.acoes.disponivel(7)).resolves.toEqual({ ativo: false, unidades: [] });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('módulo ligado: as mesmas rotas respondem (200)', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.hoje(1)).resolves.toHaveLength(1);
    await expect(m.acoes.historico(7, 100)).resolves.toHaveLength(1);
    await expect(m.acoes.atender(id, ANA)).resolves.toMatchObject({ id });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });

    const id2 = await chamadaFacial(m);
    await m.nucleo.evento(id2, { evento: 'toque_esgotado' });
    await expect(m.acoes.atender(id2, PORTEIRO)).resolves.toMatchObject({ id: id2 });
    await m.nucleo.evento(id2, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.abrir(id2, PORTEIRO)).resolves.toEqual({ ok: true });
    await expect(m.acoes.encerrarPortaria(id2, PORTEIRO)).resolves.toEqual({ ok: true });
    await expect(m.acoes.ligarUnidade(PORTEIRO, 100)).resolves.toMatchObject({ id: expect.any(Number) });
    await expect(m.acoes.ligarPortaria(ANA, 100)).resolves.toMatchObject({ id: expect.any(Number) });
  });

  it('condomínio de outro porteiro com o módulo ligado não libera quem está desligado', async () => {
    const m = montar({ cond: { interfone_ativo: 0 } });
    await expect(m.acoes.hoje(1)).rejects.toMatchObject(recusado);
    await expect(m.acoes.hoje(2)).resolves.toEqual([]);
  });
});

describe('M6: abrir reconfere o módulo antes de acionar o portão', () => {
  it.each([
    ['módulo desligado pelo síndico', { interfone_ativo: 0 }],
    ['contrato encerrado', { interfone_contratado: 0 }],
    ['condomínio desativado', { ativo: 0 }],
  ])('%s no meio da conversa: morador e porteiro não abrem; religado, abre', async (_, flags) => {
    const m = montar();
    const idMorador = await chamadaFacial(m);
    await m.nucleo.evento(idMorador, { evento: 'atendida', papel: 'morador', uid: 7 });
    const idPortaria = await chamadaFacial(m);
    await m.nucleo.evento(idPortaria, { evento: 'toque_esgotado' });
    await m.nucleo.evento(idPortaria, { evento: 'atendida', papel: 'portaria', uid: 3 });

    const cond = m.tabelas['condominios'][0];
    const antes = { ...cond };
    Object.assign(cond, flags);
    await expect(m.acoes.abrir(idMorador, ANA)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.abrir(idPortaria, PORTEIRO)).rejects.toMatchObject({ status: 403 });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(m.voz.dtmf).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
    expect(m.tabelas['interfone_Chamadas'].every((c: any) => c.porta_aberta_em === null)).toBe(true);

    // A recusa não gasta as 3 aberturas: religado dentro da janela, abre.
    Object.assign(cond, antes);
    await expect(m.acoes.abrir(idMorador, ANA)).resolves.toEqual({ ok: true });
    await expect(m.acoes.abrir(idPortaria, PORTEIRO)).resolves.toEqual({ ok: true });
  });
});

describe('portaria virtual (IA no portão): morador chamado pela IA e visão do app', () => {
  const ENV = 'IA_PORTAO_CONDOMINIOS';
  const envAntes = process.env[ENV];
  beforeEach(() => {
    process.env[ENV] = '1';
  });
  afterEach(() => {
    if (envAntes === undefined) delete process.env[ENV];
    else process.env[ENV] = envAntes;
  });
  const COM_IA = { central_contratada: 1, interfone_numero_portaria: '0', ia_portao_ativa: 1 };
  const AVISO_RECUSA = 'O morador não atendeu.';

  /** Chamada do facial para o 106 que ninguém atendeu e foi para a IA (sem porteiro no prédio). */
  async function naIa() {
    const m = montar({ online: false, cond: COM_IA });
    const id = await chamadaFacial(m);
    await m.esperar();
    await expect(m.nucleo.evento(id, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
    await m.esperar();
    const linha = m.tabelas['interfone_Chamadas'][0];
    expect(linha.estado).toBe('ia');
    return { m, id, linha };
  }

  /** A IA chamou o morador (o que o POST ia/chamar da Task 6 grava). */
  function iaChamou(linha: Record<string, any>, em = AGORA, tocou: number[] = [7, 8]) {
    Object.assign(linha, { ia_chamando_em: new Date(em), tocou_ids: JSON.stringify(tocou), recusas: null });
  }

  it('morador atende chamada em ia depois de chamado (dentro do toque + 5 s)', async () => {
    const { m, id, linha } = await naIa();
    // Antes de a IA chamar: não atende.
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject({ status: 409, response: { motivo: 'ja_atendida' } });
    iaChamou(linha);
    const d = await m.acoes.atender(id, ANA);
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toEqual({ cid: id, papel: 'morador', uid: 7, nome: 'Ana Morador' });
    // Toque do condomínio (30 s) + 5 s de folga.
    m.acoes.agora = () => AGORA + 35_000;
    await expect(m.acoes.atender(id, ANA)).resolves.toMatchObject({ id });
    m.acoes.agora = () => AGORA + 35_001;
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject({ status: 409 });
  });

  it('morador de outra unidade → 403; porteiro e central não pegam a chamada da IA', async () => {
    const { m, id, linha } = await naIa();
    iaChamou(linha);
    await expect(m.acoes.atender(id, CARLA)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.atender(id, PORTEIRO)).rejects.toMatchObject({ status: 409 });
    await expect(m.acoes.atender(id, { papel: 'central', uid: 5, nome: 'Olga' })).rejects.toMatchObject({ status: 409 });
  });

  it('recusa em ia avisa a IA e não encerra', async () => {
    const { m, id, linha } = await naIa();
    iaChamou(linha);
    await expect(m.acoes.recusar(id, 7)).resolves.toEqual({ ok: true });
    expect(m.voz.avisoIa).not.toHaveBeenCalled();
    await m.acoes.recusar(id, 8);
    expect(m.voz.avisoIa).toHaveBeenCalledTimes(1);
    expect(m.voz.avisoIa).toHaveBeenCalledWith(id, AVISO_RECUSA);
    expect(linha).toMatchObject({ estado: 'ia', ia_chamando_em: null });
    expect(m.voz.encerrar).not.toHaveBeenCalled();
    expect(m.voz.portaria).not.toHaveBeenCalled();
    // Recusado, o morador não entra mais.
    await expect(m.acoes.atender(id, ANA)).rejects.toMatchObject({ status: 409 });
  });

  it('morador atende no 29º s e a mídia entra depois de a API gravar ia → atendida aceito e abrir funciona', async () => {
    const m = montar({ online: false, cond: COM_IA });
    let t = AGORA;
    m.nucleo.agora = () => t;
    m.acoes.agora = () => t;
    const id = await chamadaFacial(m);
    await m.esperar();
    t = AGORA + 29_000;
    await expect(m.acoes.atender(id, ANA)).resolves.toMatchObject({ id });
    // O toque esgota antes de a mídia da Ana entrar: a API grava ia.
    t = AGORA + 30_000;
    await expect(m.nucleo.evento(id, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
    await m.esperar();
    expect(m.tabelas['interfone_Chamadas'][0].estado).toBe('ia');
    // O voz deixou a Ana entrar (chegou antes da resposta): vale o atendida.
    t = AGORA + 30_500;
    m.realtime.emitirCentral.mockClear();
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'morador', atendida_por_id: 7 });
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id });
    t = AGORA + 40_000;
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('porteiro atende no fim do toque da portaria e a mídia entra depois de a API gravar ia → atendida aceito e abrir funciona', async () => {
    const m = montar({ online: true, cond: COM_IA });
    const id = await chamadaFacial(m);
    await m.esperar();
    await expect(m.nucleo.evento(id, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    await expect(m.acoes.atender(id, PORTEIRO)).resolves.toMatchObject({ id });
    await expect(m.nucleo.evento(id, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'ia' });
    await m.esperar();
    expect(m.tabelas['interfone_Chamadas'][0].estado).toBe('ia');
    m.realtime.emitirCentral.mockClear();
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'portaria', atendida_por_id: 3 });
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id });
    await expect(m.acoes.abrir(id, PORTEIRO)).resolves.toEqual({ ok: true });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', autor_id: 3, autor_tipo: 'funcionario_portaria' }),
    );
  });

  it('recusa em ia antes de a IA chamar não conta (não grava nem avisa)', async () => {
    const { m, id, linha } = await naIa();
    const recusasAntes = linha.recusas;
    await expect(m.acoes.recusar(id, 7)).resolves.toEqual({ ok: true });
    expect(linha.recusas).toBe(recusasAntes);
    expect(m.voz.avisoIa).not.toHaveBeenCalled();
  });

  it('estadoParaApp de facial_portaria chamada pela IA → facial_unidade/chamando', async () => {
    const m = montar({ online: false, cond: COM_IA });
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1,
        tipo: 'facial_portaria',
        estado: 'ia',
        id_facial: 12,
        // Unidade que a IA identificou (Task 6 grava).
        id_apartamento: 100,
        motivo_portaria: 'portaria',
        destino: 'central',
        ia_iniciada_em: new Date(AGORA - 20_000),
        ia_chamando_em: new Date(AGORA),
        created_at: new Date(AGORA - 20_000),
      },
    });
    await expect(m.acoes.estadoParaApp(c.id, 7)).resolves.toEqual({
      id: c.id,
      tipo: 'facial_unidade',
      estado: 'chamando',
      resultado: null,
      unidade: 'Bloco A · Apto 106',
      condominio: 'Residencial Teste',
      portao: 'Portão social',
      foto_url: null,
      atendida_por_mim: false,
      escuta: null,
      sugestao: null,
    });
    // O push do toque mostra o mesmo tipo (o app atual só mostra "Abrir portão" em facial_unidade).
    expect(dadosToqueParaApp((await m.nucleo.carregar(c.id))!)).toEqual({
      tipo: 'facial_unidade',
      unidade: 'Bloco A · Apto 106',
      portao: 'Portão social',
      condominio: 'Residencial Teste',
    });
    // O morador de lá atende a facial_portaria chamada pela IA.
    await expect(m.acoes.atender(c.id, BRUNO)).resolves.toMatchObject({ id: c.id });
    // Passado o toque: o app vê o estado real (e para de tocar).
    m.acoes.agora = () => AGORA + 35_001;
    await expect(m.acoes.estadoParaApp(c.id, 7)).resolves.toMatchObject({ tipo: 'facial_unidade', estado: 'ia' });
  });

  it('estadoParaApp em ia sem morador chamado mostra ia (o app para de tocar); depois de atendida, atendida', async () => {
    const { m, id, linha } = await naIa();
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ tipo: 'facial_unidade', estado: 'ia' });
    iaChamou(linha);
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ estado: 'chamando' });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ estado: 'atendida', atendida_por_mim: true });
  });

  /** A IA chamou o responsável de plantão (Carla, sem vínculo com a unidade) numa chamada da portaria sem unidade. */
  async function responsavelChamado(o: { semUnidade?: boolean } = { semUnidade: true }) {
    const r = await naIa();
    Object.assign(r.linha, {
      ...(o.semUnidade ? { id_apartamento: null, tipo: 'facial_portaria' } : {}),
      ia_responsavel_motivo: 'condominio',
      ia_responsaveis_tocados: '[9]',
    });
    iaChamou(r.linha, AGORA, [9]);
    return r;
  }

  // Seg-pessoas (11/12), achado 6: o vínculo do responsável é reconferido no atender/abrir.
  it('responsável que perdeu o vínculo depois do toque não atende nem abre', async () => {
    const { m, id } = await responsavelChamado();
    const temVinculo = jest.fn(async () => false);
    (m.acoes as any).responsaveis = { temVinculo };
    await expect(m.acoes.atender(id, CARLA)).rejects.toThrow();
    await expect(m.acoes.abrir(id, CARLA)).rejects.toThrow();
    expect(temVinculo).toHaveBeenCalledWith(1, 9);
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('responsável com vínculo vigente segue atendendo', async () => {
    const { m, id } = await responsavelChamado();
    (m.acoes as any).responsaveis = { temVinculo: jest.fn(async () => true) };
    await expect(m.acoes.atender(id, CARLA)).resolves.toBeTruthy();
  });

  it('responsável de plantão: atende, vê a tela do portão (sem escuta) e abre; auditoria diz "responsável de plantão"', async () => {
    const { m, id } = await responsavelChamado();
    const d = await m.acoes.atender(id, CARLA);
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toEqual({ cid: id, papel: 'morador', uid: 9, nome: 'Carla Vizinha' });
    await expect(m.acoes.estadoParaApp(id, 9)).resolves.toMatchObject({
      tipo: 'facial_unidade',
      estado: 'chamando',
      unidade: 'Portaria — plantão',
      portao: 'Portão social',
      escuta: null,
      sugestao: null,
    });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 9 });
    await expect(m.acoes.estadoParaApp(id, 9)).resolves.toMatchObject({ estado: 'atendida', atendida_por_mim: true, escuta: null, sugestao: null });
    await expect(m.acoes.abrir(id, CARLA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        autor_id: 9,
        descricao: 'Portão "Portão social" aberto por Carla Vizinha (responsável de plantão, motivo condominio)',
        detalhes: expect.objectContaining({ responsavel_motivo: 'condominio' }),
      }),
    );
  });

  it('responsável abrindo: o evento de acesso diz que foi o plantão e quem abriu (F8)', async () => {
    const { m, id } = await responsavelChamado();
    await m.acoes.atender(id, CARLA);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 9 });
    await expect(m.acoes.abrir(id, CARLA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        nomePessoa: 'Interfone portaria — plantão: Carla Vizinha',
        refs: expect.objectContaining({ origem: 'interfone_direto', id_chamada: id }),
      }),
    );
  });

  it('responsável não lê a chamada encerrada (404); o morador da unidade segue lendo (F5)', async () => {
    const { m, id, linha } = await responsavelChamado({ semUnidade: false });
    await expect(m.acoes.estadoParaApp(id, 9)).resolves.toMatchObject({ estado: 'chamando' });
    linha.estado = 'encerrada';
    linha.encerrada_em = new Date(AGORA);
    await expect(m.acoes.estadoParaApp(id, 9)).rejects.toMatchObject({ status: 404 });
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ estado: 'encerrada' });
  });

  it('emergência com pessoa bloqueada: o estado do responsável e a auditoria do abrir levam a marca (F3)', async () => {
    const { m, id } = await responsavelChamado();
    await marcarResponsavelBloqueado((m.acoes as any).estadoComp, id);
    await expect(m.acoes.estadoParaApp(id, 9)).resolves.toMatchObject({ unidade: 'Portaria — plantão · pessoa bloqueada' });
    await m.acoes.atender(id, CARLA);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 9 });
    await expect(m.acoes.abrir(id, CARLA)).resolves.toEqual({ ok: true });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        descricao: expect.stringContaining('pessoa bloqueada'),
        detalhes: expect.objectContaining({ bloqueado: true }),
      }),
    );
  });

  // Achado C00 (12/12): o responsável decide com o mesmo contexto do porteiro — a recusa do morador vai ao
  // estado do app e à auditoria do abrir (a recusa continua "não atendeu" para o visitante).
  it('morador recusou nesta chamada: o estado do responsável e a auditoria do abrir levam a marca', async () => {
    const { m, id } = await responsavelChamado({ semUnidade: false });
    await marcarMoradorRecusou(m.nucleo.estadoComp, id);
    const comMarca: any = await m.acoes.estadoParaApp(id, 9);
    expect(comMarca.unidade).toMatch(/ · morador recusou$/);
    // O morador da unidade não vê marca nenhuma.
    const doMorador: any = await m.acoes.estadoParaApp(id, 7);
    expect(doMorador.unidade).not.toMatch(/recusou/);
    await m.acoes.atender(id, CARLA);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 9 });
    await expect(m.acoes.abrir(id, CARLA)).resolves.toEqual({ ok: true });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        descricao: expect.stringContaining('morador recusou'),
        detalhes: expect.objectContaining({ morador_recusou: true }),
      }),
    );
  });

  it('chamada que veio da recusa do toque da unidade (motivo recusou): a marca vale sem a gravação', async () => {
    const { m, id, linha } = await responsavelChamado({ semUnidade: false });
    linha.motivo_portaria = 'recusou';
    const r: any = await m.acoes.estadoParaApp(id, 9);
    expect(r.unidade).toMatch(/ · morador recusou$/);
  });

  // Revisão 12/12: a recusa de UM morador já marca (sem esperar "todos recusaram"); a do responsável não.
  it('recusar de um morador no toque da IA ou no facial da unidade grava a marca; o responsável recusando não', async () => {
    const { m, id, linha } = await naIa();
    iaChamou(linha);
    await m.acoes.recusar(id, 7);
    expect(await moradorRecusouNaChamada(m.nucleo.estadoComp, { id })).toBe(true);
    // O 8 não recusou: a chamada segue com o toque da IA valendo.
    expect(linha.ia_chamando_em).not.toBeNull();

    const f = montar();
    const idFacial = await chamadaFacial(f);
    await f.esperar();
    await f.acoes.recusar(idFacial, 8);
    expect(await moradorRecusouNaChamada(f.nucleo.estadoComp, { id: idFacial })).toBe(true);

    const r = await responsavelChamado();
    await r.m.acoes.recusar(r.id, 9);
    expect(await moradorRecusouNaChamada(r.m.nucleo.estadoComp, { id: r.id })).toBe(false);
  });

  it('responsável não cadastra nem tira foto (403); quem não foi tocado como responsável → 403 no atender e no estado', async () => {
    const { m, id } = await responsavelChamado();
    await m.acoes.atender(id, CARLA);
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'morador', uid: 9 });
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, CARLA, {} as any)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.tirarFotoPeloMorador(id, CARLA)).rejects.toMatchObject({ status: 403 });

    const outro = await responsavelChamado();
    await expect(outro.m.acoes.atender(outro.id, ANA)).rejects.toMatchObject({ status: 403 });
    await expect(outro.m.acoes.estadoParaApp(outro.id, 7)).rejects.toMatchObject({ status: 403 });
  });

  it('sem o motivo gravado (o chamar do morador zerou), a lista de tocados não dá acesso', async () => {
    const { m, id, linha } = await responsavelChamado();
    linha.ia_responsavel_motivo = null;
    await expect(m.acoes.atender(id, CARLA)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.estadoParaApp(id, 9)).rejects.toMatchObject({ status: 403 });
  });

  it('responsável só atende o toque da IA: fora da janela → 409', async () => {
    const { m, id } = await responsavelChamado();
    m.acoes.agora = () => AGORA + 35_001;
    await expect(m.acoes.atender(id, CARLA)).rejects.toMatchObject({ status: 409 });
  });

  it('recusa da rodada de responsáveis avisa a IA com "O responsável não atendeu."', async () => {
    const { m, id } = await responsavelChamado();
    await expect(m.acoes.recusar(id, 9)).resolves.toEqual({ ok: true });
    expect(m.voz.avisoIa).toHaveBeenCalledWith(id, 'O responsável não atendeu.');
    expect(m.voz.avisoIa).not.toHaveBeenCalledWith(id, AVISO_RECUSA);
  });

  it('fim do toque da IA para o responsável (push.fim); chamada perdida vai só aos moradores da unidade', async () => {
    const semUnidade = await responsavelChamado();
    await semUnidade.m.nucleo.evento(semUnidade.id, { evento: 'ia_toque_esgotado' });
    await semUnidade.m.esperar();
    expect(semUnidade.m.push.fim).toHaveBeenLastCalledWith(semUnidade.id, [9]);

    const { m, id } = await responsavelChamado({ semUnidade: false });
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    await m.esperar();
    expect(m.push.fim).toHaveBeenLastCalledWith(id, expect.arrayContaining([7, 8, 9]));
    expect(m.push.perdida).toHaveBeenCalledWith(id, [7, 8], expect.any(String));
  });

  it('visão do app sem IA: facial_portaria sem unidade e chamadas comuns ficam como estão', async () => {
    const m = montar();
    const id = await chamadaFacial(m);
    await expect(m.acoes.estadoParaApp(id, 7)).resolves.toMatchObject({ tipo: 'facial_unidade', estado: 'chamando' });
    const semUnidade = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, created_at: new Date(AGORA) },
    });
    expect(dadosToqueParaApp((await m.nucleo.carregar(semUnidade.id))!)).toMatchObject({ tipo: 'facial_portaria', unidade: '' });
    const d = await m.acoes.ligarUnidade(PORTEIRO, 100);
    expect(dadosToqueParaApp((await m.nucleo.carregar(d.id))!)).toMatchObject({ tipo: 'portaria_unidade', portao: 'Portaria' });
  });
});

describe('cadastro pelo porteiro que atendeu (console): cadastrar, cadastrar e abrir, foto, parar escuta', () => {
  const CARLOS = { papel: 'portaria' as const, uid: 3, nome: 'Carlos', idCondominio: 1 };
  const OUTRO_DO_PREDIO = { papel: 'portaria' as const, uid: 5, nome: 'Paulo', idCondominio: 1 };
  const CORPO = {
    nome: 'Érica',
    cpf: null,
    tipo: 'visita' as const,
    id_apartamento: null,
    consentimento_rosto: false,
    abrir: true,
    assistido: { nome: true, cpf: false },
    foto_nova: false,
    confirmou_mesma_pessoa: false,
  };
  const OK_CADASTRO = { ok: true as const, idVisita: 70, idPessoa: 5, nomePessoa: 'Érica', tipoPessoa: 'visitante' as const, pin: '123456' };

  function montarCadastro() {
    const m = montar();
    const cadastro = {
      cadastrarPelaPortaria: jest.fn(async (): Promise<any> => OK_CADASTRO),
      pessoaPeloCpf: jest.fn(async (): Promise<any> => ({ nome: 'Vinicius Vilela Rufini', foto: 'https://arquivos.exemplo/visitantes/v.jpg', bloqueado: false, nomeBate: true })),
      buscarPessoasParaCadastro: jest.fn(async (): Promise<any[]> => [
        { id: 2000022, nome: 'Erika Vilela', tipo: 'visitante', foto: 'https://arquivos.exemplo/visitantes/e.jpg', cpf_mascarado: '***.***.*47-25', bloqueado: false, ultima_unidade: { id: 100, rotulo: 'Bloco A · Apto 106' } },
        { id: 2000030, nome: 'Erika Souza', tipo: 'prestador', foto: null, cpf_mascarado: null, bloqueado: false, ultima_unidade: null },
      ]),
    };
    const fotos = { fotoDoRosto: jest.fn(async (): Promise<any> => ({ ok: true })) };
    // Bancada 01/12: a entrega liberada vai para o Delivery (DeliveryService tem spec própria).
    const delivery = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criado: true })) };
    const encomendas = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criada: true })) };
    const acoes = new InterfoneAcoesService(
      m.prisma,
      m.nucleo,
      m.push as any,
      m.voz as any,
      m.facial as any,
      m.auditoria as any,
      m.storage as any,
      cadastro as any,
      fotos as any,
      undefined,
      undefined,
      delivery as any,
      encomendas as any,
    );
    acoes.agora = () => AGORA;
    return { ...m, acoes, cadastro, fotos, delivery, encomendas };
  }

  /** facial_unidade que foi para a portaria e o porteiro (uid 3) atendeu. */
  async function atendidaPeloPorteiro(m: ReturnType<typeof montarCadastro>, uid = 3) {
    const id = await chamadaFacial(m);
    await m.nucleo.evento(id, { evento: 'toque_esgotado' });
    await m.nucleo.evento(id, { evento: 'atendida', papel: 'portaria', uid });
    return id;
  }

  it('cadastrar e abrir: cadastra, abre com o nome da Pessoa e a marca da portaria, marca a entrada e para a escuta', async () => {
    const m = montarCadastro();
    await m.prisma.visitas.create({ data: { id: 70, id_condominio: 1, id_apartamento: 100, data_entrada: null } });
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({ ok: true, id_visita: 70, pin: '123456', aberto: true });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledWith({
      idChamada: id,
      idCondominio: 1,
      idApartamento: 100,
      nome: 'Érica',
      cpf: null,
      tipo: 'visita',
      consentimentoRosto: false,
      porteiro: { uid: 3, nome: 'Carlos' },
      assistido: { nome: true, cpf: false },
      fotoNova: false,
      confirmouMesmaPessoa: false,
    });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      idPessoa: 5,
      nomePessoa: 'Érica',
      credencial: `interfone:portaria:${id}`,
      refs: { origem: 'portaria_interfone', id_chamada: id, id_pessoa_ref: 5, id_visita: expect.any(Number) },
    });
    // Bancada 30/11 (chamada 64): a auditoria diz quem entrou e para qual unidade (não "sem unidade").
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', descricao: 'Portão "Portão social" aberto pelo interfone pela portaria — Érica (Bloco A · Apto 106)' }),
    );
    expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toEqual(new Date(AGORA));
    await m.esperar();
    expect(m.voz.pararEscuta).toHaveBeenCalledWith(id);
  });

  describe('pessoas já cadastradas para o porteiro escolher (pedido do dono, 02/12)', () => {
    it('porteiro que atendeu: repassa o condomínio da chamada e o termo; fotos assinadas; CPF só mascarado', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await expect(m.acoes.pessoasParaCadastro(id, CARLOS, 'Erika')).resolves.toEqual([
        { id: 2000022, nome: 'Erika Vilela', tipo: 'visitante', foto_url: 'https://arquivos.exemplo/visitantes/e.jpg?assinada=1', cpf_mascarado: '***.***.*47-25', bloqueado: false, ultima_unidade: { id: 100, rotulo: 'Bloco A · Apto 106' } },
        { id: 2000030, nome: 'Erika Souza', tipo: 'prestador', foto_url: null, cpf_mascarado: null, bloqueado: false, ultima_unidade: null },
      ]);
      expect(m.cadastro.buscarPessoasParaCadastro).toHaveBeenCalledWith(1, 'Erika');
    });

    it('outro porteiro atendeu → 403; porteiro de outro condomínio → 403; chamada inexistente → 404; nada consultado', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m, 5);
      await expect(m.acoes.pessoasParaCadastro(id, CARLOS, 'Erika')).rejects.toMatchObject({ status: 403 });
      await expect(m.acoes.pessoasParaCadastro(id, PORTEIRO_OUTRO, 'Erika')).rejects.toMatchObject({ status: 403 });
      await expect(m.acoes.pessoasParaCadastro(999, CARLOS, 'Erika')).rejects.toMatchObject({ status: 404 });
      expect(m.cadastro.buscarPessoasParaCadastro).not.toHaveBeenCalled();
    });

    it('fora da janela do cadastro (5 min depois do fim): lista vazia sem consultar', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 30 });
      m.acoes.agora = () => AGORA + 6 * 60_000;
      await expect(m.acoes.pessoasParaCadastro(id, CARLOS, 'Erika')).resolves.toEqual([]);
      expect(m.cadastro.buscarPessoasParaCadastro).not.toHaveBeenCalled();
    });

    it('cadastrar com id_pessoa: repassa a Pessoa escolhida ao cadastro', async () => {
      const m = montarCadastro();
      await m.prisma.visitas.create({ data: { id: 70, id_condominio: 1, id_apartamento: 100, data_entrada: null } });
      const id = await atendidaPeloPorteiro(m);
      await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false, id_pessoa: 2000022 });
      expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledWith(expect.objectContaining({ idPessoa: 2000022, cpf: null }));
    });
  });

  describe('pessoa pelo CPF (pedido do dono, 30/11: quem já tem foto não precisa tirar outra)', () => {
    it('porteiro que atendeu: encontrada, com o nome, a foto assinada e o bloqueio', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '529.982.247-25', 'vinicius rufini')).resolves.toEqual({
        encontrada: true,
        nome: 'Vinicius Vilela Rufini',
        foto_url: 'https://arquivos.exemplo/visitantes/v.jpg?assinada=1',
        bloqueado: false,
        nome_bate: true,
      });
      expect(m.cadastro.pessoaPeloCpf).toHaveBeenCalledWith(1, '529.982.247-25', 'vinicius rufini');
    });

    it('I4: porteiro (console) vê nome e foto do cadastro mesmo com nome vazio ou que não bate; bloqueado e nome_bate seguem', async () => {
      const m = montarCadastro();
      m.cadastro.pessoaPeloCpf.mockResolvedValueOnce({ nome: 'Vinicius Vilela Rufini', foto: 'https://arquivos.exemplo/visitantes/v.jpg', bloqueado: true, nomeBate: false });
      const id = await atendidaPeloPorteiro(m);
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '529.982.247-25', '')).resolves.toEqual({
        encontrada: true,
        nome: 'Vinicius Vilela Rufini',
        foto_url: 'https://arquivos.exemplo/visitantes/v.jpg?assinada=1',
        bloqueado: true,
        nome_bate: false,
      });
    });

    it('R-cpf3: toda consulta grava auditoria com o hash do CPF, nunca o CPF', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await m.acoes.pessoaPeloCpf(id, CARLOS, '529.982.247-25', 'vinicius rufini');
      m.cadastro.pessoaPeloCpf.mockResolvedValueOnce(null);
      await m.acoes.pessoaPeloCpf(id, CARLOS, '52998224725', '');
      const regs = (m.auditoria.registrar.mock.calls as any[]).map((c) => c[0]).filter((r) => r.acao === 'INTERFONE_CPF_CONSULTA');
      expect(regs).toHaveLength(2);
      expect(regs[0]).toMatchObject({ id_condominio: 1, modulo: 'interfone', entidade_id: id, autor_id: CARLOS.uid, autor_tipo: 'funcionario_portaria' });
      expect(regs[0].detalhes).toMatchObject({ encontrada: true, nome_bate: true });
      expect(regs[1].detalhes).toMatchObject({ encontrada: false });
      // O mesmo CPF (com ou sem pontuação) dá o mesmo hash; o CPF nunca aparece.
      expect(regs[0].detalhes.hash_consulta).toMatch(/^[0-9a-f]{32}$/);
      expect(regs[0].detalhes.hash_consulta).toBe(regs[1].detalhes.hash_consulta);
      const tudo = JSON.stringify(regs);
      expect(tudo).not.toContain('52998224725');
      expect(tudo).not.toContain('529.982.247-25');
    });

    it('M8: sem segredo configurado a auditoria registra só a ação, sem hash (nunca um segredo fixo do código)', async () => {
      const guardado = { a: process.env['AUDITORIA_HASH_SECRET'], j: process.env['JWT_SECRET'], v: process.env['VOZ_TOKEN_SECRET'] };
      delete process.env['AUDITORIA_HASH_SECRET'];
      delete process.env['JWT_SECRET'];
      delete process.env['VOZ_TOKEN_SECRET'];
      try {
        const m = montarCadastro();
        const id = await atendidaPeloPorteiro(m);
        await m.acoes.pessoaPeloCpf(id, CARLOS, '529.982.247-25', 'vinicius rufini');
        const regs = (m.auditoria.registrar.mock.calls as any[]).map((c) => c[0]).filter((r) => r.acao === 'INTERFONE_CPF_CONSULTA');
        expect(regs).toHaveLength(1);
        expect(regs[0].detalhes).not.toHaveProperty('hash_consulta');
        expect(JSON.stringify(regs)).not.toContain('52998224725');
      } finally {
        if (guardado.a !== undefined) process.env['AUDITORIA_HASH_SECRET'] = guardado.a;
        if (guardado.j !== undefined) process.env['JWT_SECRET'] = guardado.j;
        if (guardado.v !== undefined) process.env['VOZ_TOKEN_SECRET'] = guardado.v;
      }
    });

    it('nada achado (CPF inválido, sem Pessoa ou mais de uma): { encontrada: false }', async () => {
      const m = montarCadastro();
      m.cadastro.pessoaPeloCpf.mockResolvedValueOnce(null);
      const id = await atendidaPeloPorteiro(m);
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '111', '')).resolves.toEqual({ encontrada: false });
    });

    it('outro porteiro atendeu → 403; porteiro de outro condomínio → 403; chamada inexistente → 404; nada consultado', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m, 5);
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '52998224725', '')).rejects.toMatchObject({ status: 403 });
      await expect(m.acoes.pessoaPeloCpf(id, PORTEIRO_OUTRO, '52998224725', '')).rejects.toMatchObject({ status: 403 });
      await expect(m.acoes.pessoaPeloCpf(999, CARLOS, '52998224725', '')).rejects.toMatchObject({ status: 404 });
      expect(m.cadastro.pessoaPeloCpf).not.toHaveBeenCalled();
    });

    it('chamada encerrada há mais de 5 min: { encontrada: false } sem consultar', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 30 });
      m.acoes.agora = () => AGORA + 2 * 60_000;
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '52998224725', '')).resolves.toMatchObject({ encontrada: true });
      m.acoes.agora = () => AGORA + 6 * 60_000;
      await expect(m.acoes.pessoaPeloCpf(id, CARLOS, '52998224725', '')).resolves.toEqual({ encontrada: false });
      expect(m.cadastro.pessoaPeloCpf).toHaveBeenCalledTimes(1);
    });
  });

  it('cadastrar (sem abrir): cadastra, não abre e para a escuta', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false })).resolves.toEqual({ ok: true, id_visita: 70, pin: '123456', aberto: null });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    await m.esperar();
    expect(m.voz.pararEscuta).toHaveBeenCalledWith(id);
  });

  it('bloqueado: não abre, { ok: false, motivo: "pessoa_bloqueada" }', async () => {
    const m = montarCadastro();
    m.cadastro.cadastrarPelaPortaria.mockResolvedValueOnce({ ok: false, motivo: 'pessoa_bloqueada' });
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'pessoa_bloqueada' });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    await m.esperar();
    expect(m.voz.pararEscuta).not.toHaveBeenCalled();
  });

  it('cadastro indisponível (503) propaga e libera a trava', async () => {
    const m = montarCadastro();
    m.cadastro.cadastrarPelaPortaria.mockRejectedValueOnce(Object.assign(new Error('cadastro_indisponivel'), { status: 503 }));
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).rejects.toMatchObject({ status: 503 });
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toMatchObject({ ok: true });
  });

  it('outro porteiro, morador ou central atendeu: atendida_por_outro, nada cadastrado', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m, 5);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });

    const doMorador = await chamadaFacial(m);
    await m.nucleo.evento(doMorador, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(m.acoes.cadastrarNaChamada(doMorador, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });

    const daCentral = await chamadaFacial(m);
    await m.nucleo.evento(daCentral, { evento: 'toque_esgotado' });
    await m.prisma.interfone_Chamadas.updateMany({
      where: { id: daCentral },
      data: { estado: 'atendida', atendida_por_tipo: 'central', atendida_por_id: 3, atendida_em: new Date(AGORA) },
    });
    await expect(m.acoes.cadastrarNaChamada(daCentral, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });
    expect(m.cadastro.cadastrarPelaPortaria).not.toHaveBeenCalled();
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('porteiro de outro condomínio → 403; chamada inexistente → 404', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, PORTEIRO_OUTRO, CORPO)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.cadastrarNaChamada(999, CARLOS, CORPO)).rejects.toMatchObject({ status: 404 });
    expect(m.cadastro.cadastrarPelaPortaria).not.toHaveBeenCalled();
  });

  it('chamada encerrada há 2 min: Cadastrar funciona; Cadastrar e abrir → chamada_nao_atendida; há 6 min → chamada_expirada', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 30 });
    expect(m.tabelas['interfone_Chamadas'][0].estado).toBe('encerrada');

    m.acoes.agora = () => AGORA + 2 * 60_000;
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'chamada_nao_atendida' });
    expect(m.cadastro.cadastrarPelaPortaria).not.toHaveBeenCalled();
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false })).resolves.toEqual({ ok: true, id_visita: 70, pin: '123456', aberto: null });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledTimes(1);
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();

    m.acoes.agora = () => AGORA + 6 * 60_000;
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false })).resolves.toEqual({ ok: false, motivo: 'chamada_expirada' });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledTimes(1);
  });

  it('visitante desligou no teto de 180 s antes do clique: Cadastrar ainda funciona até 5 min do fim', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    m.nucleo.agora = () => AGORA + 180_000;
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 180 });
    m.acoes.agora = () => AGORA + 180_000 + 4 * 60_000;
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false })).resolves.toMatchObject({ ok: true, id_visita: 70 });
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'chamada_nao_atendida' });
  });

  it('facial_portaria sem id_apartamento → unidade_obrigatoria; unidade de outro condomínio → unidade_obrigatoria', async () => {
    const m = montarCadastro();
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, motivo_portaria: 'portaria', created_at: new Date(AGORA - 10_000) },
    });
    await m.nucleo.evento(c.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.cadastrarNaChamada(c.id, CARLOS, CORPO)).resolves.toEqual({ ok: false, motivo: 'unidade_obrigatoria' });
    await expect(m.acoes.cadastrarNaChamada(c.id, CARLOS, { ...CORPO, id_apartamento: 900 })).resolves.toEqual({ ok: false, motivo: 'unidade_obrigatoria' });
    expect(m.cadastro.cadastrarPelaPortaria).not.toHaveBeenCalled();
    await expect(m.acoes.cadastrarNaChamada(c.id, CARLOS, { ...CORPO, id_apartamento: 200 })).resolves.toMatchObject({ ok: true });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledWith(expect.objectContaining({ idApartamento: 200 }));
    // facial_portaria: a unidade escolhida pelo porteiro vai para a auditoria da abertura.
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', descricao: 'Portão "Portão social" aberto pelo interfone pela portaria — Érica (Bloco A · Apto 201)' }),
    );
  });

  // Auditoria 12/12 (C13): só o AUTORIZAR do morador (InterfonePedidosService) fixa a unidade da
  // chamada sem unidade. O cadastro do porteiro não: ele pode cadastrar para mais de uma unidade na
  // mesma chamada, e cada abertura sai com a unidade da visita ("o mais recente vence").
  it('facial_portaria: cadastro do porteiro não fixa a unidade da chamada', async () => {
    const m = montarCadastro();
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, motivo_portaria: 'portaria', created_at: new Date(AGORA - 10_000) },
    });
    await m.nucleo.evento(c.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
    await expect(m.acoes.cadastrarNaChamada(c.id, CARLOS, { ...CORPO, id_apartamento: 200, abrir: false })).resolves.toMatchObject({ ok: true });
    expect((await m.prisma.interfone_Chamadas.findUnique({ where: { id: c.id } }))?.id_apartamento ?? null).toBeNull();
  });

  it('facial_unidade ignora o id_apartamento do corpo e usa o da chamada', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, id_apartamento: 200, abrir: false });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledWith(expect.objectContaining({ idApartamento: 100 }));
  });

  it('entrega: nada cadastrado; abre com tipoPessoa entregador', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'João iFood', tipo: 'entrega' })).resolves.toEqual({
      ok: true,
      id_visita: null,
      pin: null,
      aberto: true,
    });
    expect(m.cadastro.cadastrarPelaPortaria).not.toHaveBeenCalled();
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'entregador',
      idPessoa: null,
      nomePessoa: 'João iFood',
      credencial: `interfone:portaria:${id}`,
      refs: { origem: 'portaria_interfone', id_chamada: id, id_pessoa_ref: null, id_visita: undefined },
    });
    m.acoes.agora = () => AGORA + 6_000;
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, tipo: 'entrega', abrir: false })).resolves.toEqual({
      ok: true,
      id_visita: null,
      pin: null,
      aberto: null,
    });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('bancada 01/12: entrega aberta pelo porteiro vai para o Delivery (unidade da chamada, o porteiro que liberou); sem abrir, não', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'João iFood', tipo: 'entrega', abrir: false });
    await m.nucleo.ociosos();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'João iFood', tipo: 'entrega' });
    await m.nucleo.ociosos();
    expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledTimes(1);
    expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledWith({
      idChamada: id,
      idCondominio: 1,
      idApartamento: 100,
      empresa: null,
      nomeEntregador: 'João iFood',
      canal: 'chamada_portaria',
      liberadoPor: { tipo: 'portaria', nome: 'Carlos' },
    });
  });

  it('destino escolhido pelo porteiro vale sobre a empresa: "João iFood" + encomenda → Encomendas; "Mercado Livre" + delivery → Delivery; sem destino, automático', async () => {
    const cadastra = async (nome: string, destino?: 'delivery' | 'encomenda') => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome, tipo: 'entrega', ...(destino ? { destino_entrega: destino } : {}) });
      await m.nucleo.ociosos();
      return { m, id };
    };
    const a = await cadastra('João iFood', 'encomenda');
    expect(a.m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(a.m.encomendas.registrarEntregaDoInterfone).toHaveBeenCalledWith(expect.objectContaining({ idChamada: a.id, destino: 'encomenda' }));
    const b = await cadastra('Pedro Mercado Livre', 'delivery');
    expect(b.m.encomendas.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(b.m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledWith(expect.objectContaining({ idChamada: b.id, destino: 'delivery' }));
    const c = await cadastra('João iFood');
    expect(c.m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledTimes(1);
    expect(c.m.delivery.registrarEntregaDoInterfone.mock.calls[0][0]).not.toHaveProperty('destino');
  });

  it('dono 01/12: o porteiro libera "Rodrigo Correios" → Encomendas, não Delivery', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'Rodrigo Correios', tipo: 'entrega' });
    await m.nucleo.ociosos();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(m.encomendas.registrarEntregaDoInterfone).toHaveBeenCalledWith(
      expect.objectContaining({ idChamada: id, nomeEntregador: 'Rodrigo Correios', canal: 'chamada_portaria', liberadoPor: { tipo: 'portaria', nome: 'Carlos' } }),
    );
  });

  it('bancada 01/12: entrega cujo portão não abriu não vai para o Delivery; visita nunca vai', async () => {
    const m = montarCadastro();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'João iFood', tipo: 'entrega' })).resolves.toMatchObject({ aberto: false });
    const v = montarCadastro();
    await v.acoes.cadastrarNaChamada(await atendidaPeloPorteiro(v), CARLOS, CORPO);
    await m.nucleo.ociosos();
    await v.nucleo.ociosos();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(v.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
  });

  it('portão não abriu (agente fora): cadastro fica, aberto false e motivo_abrir', async () => {
    const m = montarCadastro();
    await m.prisma.visitas.create({ data: { id: 70, id_condominio: 1, id_apartamento: 100, data_entrada: null } });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, CORPO)).resolves.toEqual({
      ok: true,
      id_visita: 70,
      pin: '123456',
      aberto: false,
      motivo_abrir: 'falha_ao_abrir',
    });
    expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toBeNull();
  });

  it('clique duplo: o segundo cadastro da mesma chamada em andamento → 409 cadastro_em_andamento; depois libera', async () => {
    const m = montarCadastro();
    let soltar!: (v: any) => void;
    m.cadastro.cadastrarPelaPortaria.mockImplementationOnce(() => new Promise((r) => (soltar = r)));
    const id = await atendidaPeloPorteiro(m);
    const primeiro = m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false });
    const segundo = m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false });
    await expect(segundo).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'cadastro_em_andamento' }) });
    soltar(OK_CADASTRO);
    await expect(primeiro).resolves.toMatchObject({ ok: true, id_visita: 70 });
    expect(m.cadastro.cadastrarPelaPortaria).toHaveBeenCalledTimes(1);
    await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, abrir: false })).resolves.toMatchObject({ ok: true });
  });

  it('foto: só quem atendeu, chamada atendida; devolve foto_url da chamada depois de fotoDoRosto ok; motivo do rosto repassado', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    m.fotos.fotoDoRosto.mockImplementationOnce(async () => {
      await m.prisma.interfone_Chamadas.updateMany({ where: { id }, data: { foto: 'https://b/interfone/9.jpg' } });
      return { ok: true };
    });
    await expect(m.acoes.fotoNaChamada(id, CARLOS)).resolves.toEqual({ ok: true, foto_url: 'https://b/interfone/9.jpg?assinada=1' });
    expect(m.fotos.fotoDoRosto).toHaveBeenCalledWith(id);

    m.fotos.fotoDoRosto.mockResolvedValueOnce({ ok: false, motivo: 'sem_rosto' });
    await expect(m.acoes.fotoNaChamada(id, CARLOS)).resolves.toEqual({ ok: false, motivo: 'sem_rosto' });

    await expect(m.acoes.fotoNaChamada(id, OUTRO_DO_PREDIO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });
    await m.nucleo.evento(id, { evento: 'encerrada', resultado: 'atendida_portaria', duracao_s: 30 });
    await expect(m.acoes.fotoNaChamada(id, CARLOS)).resolves.toEqual({ ok: false, motivo: 'chamada_nao_atendida' });
    expect(m.fotos.fotoDoRosto).toHaveBeenCalledTimes(2);
  });

  it('pararEscuta: só quem atendeu; repassa ao voz', async () => {
    const m = montarCadastro();
    const id = await atendidaPeloPorteiro(m);
    await expect(m.acoes.pararEscuta(id, OUTRO_DO_PREDIO)).resolves.toEqual({ ok: false });
    expect(m.voz.pararEscuta).not.toHaveBeenCalled();
    await expect(m.acoes.pararEscuta(id, CARLOS)).resolves.toEqual({ ok: true });
    expect(m.voz.pararEscuta).toHaveBeenCalledWith(id);
    m.voz.pararEscuta.mockResolvedValueOnce(false);
    await expect(m.acoes.pararEscuta(id, CARLOS)).resolves.toEqual({ ok: false });
    await expect(m.acoes.pararEscuta(id, PORTEIRO_OUTRO)).rejects.toMatchObject({ status: 403 });
  });

  /**
   * Produção 01/12 15:55 (Boa Vista, chamada 182): o porteiro atendeu a facial_portaria, clicou "Cadastrar"
   * (sem abrir) e 4 s depois "Abrir portão" à parte. O evento saiu "Interfone portaria" (interfone_direto,
   * sem pessoa nem visita) e a auditoria "sem unidade". A abertura à parte agora sai com a Pessoa da visita
   * cadastrada NESTA chamada, a unidade dela e a entrada marcada.
   */
  describe('produção 01/12 (chamada 182): "Cadastrar" sem abrir e o "Abrir portão" à parte depois', () => {
    const JOAO = { ok: true as const, idVisita: 70, idPessoa: 5, nomePessoa: 'João Cléber', tipoPessoa: 'prestador' as const, pin: '123456' };
    const PRESTADOR = { ...CORPO, nome: 'João Cléber', tipo: 'servico' as const, id_apartamento: 100, abrir: false };

    async function comJoao(m: ReturnType<typeof montarCadastro>) {
      await m.prisma.pessoas.create({ data: { id: 5, id_condominio: 1, nome: 'João Cléber', tipo_pessoa: 'prestador' } });
      await m.prisma.visitas.create({ data: { id: 70, id_condominio: 1, id_apartamento: 100, id_pessoa: 5, is_prestador: 1, data_entrada: null } });
      m.cadastro.cadastrarPelaPortaria.mockResolvedValue(JOAO);
    }

    /** facial_portaria (o visitante discou a portaria: a chamada não tem unidade) atendida pelo porteiro 3. */
    async function facialPortaria(m: ReturnType<typeof montarCadastro>) {
      const c = await m.prisma.interfone_Chamadas.create({
        data: { id_condominio: 1, tipo: 'facial_portaria', estado: 'portaria', id_facial: 12, motivo_portaria: 'portaria', created_at: new Date(AGORA - 10_000) },
      });
      await m.nucleo.evento(c.id, { evento: 'atendida', papel: 'portaria', uid: 3 });
      return c.id as number;
    }

    it('facial_portaria: o cadastro fica na chamada; o abrir depois sai com o prestador, a marca da portaria, a unidade da visita e marca a entrada', async () => {
      const m = montarCadastro();
      await comJoao(m);
      const id = await facialPortaria(m);
      await expect(m.acoes.cadastrarNaChamada(id, CARLOS, PRESTADOR)).resolves.toEqual({ ok: true, id_visita: 70, pin: '123456', aberto: null });
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBe(70);
      expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();

      m.acoes.agora = () => AGORA + 4_000;
      await expect(m.acoes.abrir(id, CARLOS)).resolves.toEqual({ ok: true });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'prestador',
        idPessoa: 5,
        nomePessoa: 'João Cléber',
        credencial: `interfone:portaria:${id}`,
        refs: { origem: 'portaria_interfone', id_chamada: id, id_pessoa_ref: 5, id_visita: 70 },
      });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'INTERFONE_ABRIR',
          autor_id: 3,
          autor_tipo: 'funcionario_portaria',
          descricao: 'Portão "Portão social" aberto pelo interfone pela portaria — João Cléber (Bloco A · Apto 106)',
          detalhes: expect.objectContaining({ id_visita: 70 }),
        }),
      );
      expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toEqual(new Date(AGORA + 4_000));
    });

    it('cadastrar e abrir cujo portão não abriu (agente fora): o "Abrir portão" seguinte sai com a pessoa e marca a entrada', async () => {
      const m = montarCadastro();
      await comJoao(m);
      m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
      const id = await atendidaPeloPorteiro(m);
      await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...PRESTADOR, abrir: true })).resolves.toMatchObject({ aberto: false });
      expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toBeNull();

      m.acoes.agora = () => AGORA + 6_000;
      await expect(m.acoes.abrir(id, CARLOS)).resolves.toEqual({ ok: true });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, expect.objectContaining({
        tipoPessoa: 'prestador',
        nomePessoa: 'João Cléber',
        refs: { origem: 'portaria_interfone', id_chamada: id, id_pessoa_ref: 5, id_visita: 70 },
      }));
      expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toEqual(new Date(AGORA + 6_000));
    });

    it('dois cadastros na mesma chamada: o mais recente vence', async () => {
      const m = montarCadastro();
      await comJoao(m);
      await m.prisma.pessoas.create({ data: { id: 6, id_condominio: 1, nome: 'Maria Souza', tipo_pessoa: 'visitante' } });
      await m.prisma.visitas.create({ data: { id: 71, id_condominio: 1, id_apartamento: 200, id_pessoa: 6, is_prestador: 0, data_entrada: null } });
      const id = await facialPortaria(m);
      await m.acoes.cadastrarNaChamada(id, CARLOS, PRESTADOR);
      m.cadastro.cadastrarPelaPortaria.mockResolvedValueOnce({ ...JOAO, idVisita: 71, idPessoa: 6, nomePessoa: 'Maria Souza', tipoPessoa: 'visitante' });
      await m.acoes.cadastrarNaChamada(id, CARLOS, { ...PRESTADOR, nome: 'Maria Souza', tipo: 'visita', id_apartamento: 200 });
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBe(71);

      await m.acoes.abrir(id, CARLOS);
      expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ tipoPessoa: 'visitante', idPessoa: 6, nomePessoa: 'Maria Souza' }));
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'INTERFONE_ABRIR', descricao: 'Portão "Portão social" aberto pelo interfone pela portaria — Maria Souza (Bloco A · Apto 201)' }),
      );
      expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toBeNull();
    });

    it('visita de outro condomínio na chamada: nunca usada — abertura genérica, como sem cadastro, e nada marcado', async () => {
      const m = montarCadastro();
      await m.prisma.pessoas.create({ data: { id: 9, id_condominio: 2, nome: 'Fulano de Outro', tipo_pessoa: 'visitante' } });
      await m.prisma.visitas.create({ data: { id: 90, id_condominio: 2, id_apartamento: 900, id_pessoa: 9, is_prestador: 0, data_entrada: null } });
      const id = await facialPortaria(m);
      await m.prisma.interfone_Chamadas.updateMany({ where: { id }, data: { id_visita_cadastro: 90 } });
      await expect(m.acoes.abrir(id, CARLOS)).resolves.toEqual({ ok: true });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'visitante',
        nomePessoa: 'Interfone portaria',
        refs: { origem: 'interfone_direto', id_chamada: id },
      });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'INTERFONE_ABRIR', descricao: 'Portão "Portão social" aberto pelo interfone (sem unidade)' }),
      );
      expect(m.tabelas['visitas'].find((v) => v.id === 90)?.data_entrada).toBeNull();
    });

    it('sem cadastro na chamada: abertura genérica, como hoje', async () => {
      const m = montarCadastro();
      const id = await facialPortaria(m);
      await expect(m.acoes.abrir(id, CARLOS)).resolves.toEqual({ ok: true });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'visitante',
        nomePessoa: 'Interfone portaria',
        refs: { origem: 'interfone_direto', id_chamada: id },
      });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'INTERFONE_ABRIR', descricao: 'Portão "Portão social" aberto pelo interfone (sem unidade)' }),
      );
    });

    /**
     * Produção 01/12 16:57 (chamada 185): depois do "Cadastrar e abrir", cada "Abrir portão" à parte gerou de
     * novo "<visitante> entrou" (Acessos_Facial 120 e 121). O cadastro da chamada vale para UMA abertura.
     */
    it('produção 01/12 (chamada 185): "Cadastrar e abrir" consome o cadastro — os "Abrir portão" seguintes saem genéricos e não remarcam a entrada', async () => {
      const m = montarCadastro();
      await comJoao(m);
      const id = await facialPortaria(m);
      await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...PRESTADOR, abrir: true })).resolves.toMatchObject({ ok: true, aberto: true });
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBeNull();
      expect(m.tabelas['visitas'].find((v) => v.id === 70)?.data_entrada).toEqual(new Date(AGORA));

      // O visitante saiu e voltou a tocar? Não importa: a abertura avulsa não é dele.
      await m.prisma.visitas.updateMany({ where: { id: 70 }, data: { data_saida: new Date(AGORA + 1_000) } });
      m.acoes.agora = () => AGORA + 13_000;
      await expect(m.acoes.abrir(id, CARLOS)).resolves.toEqual({ ok: true });
      expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'visitante',
        nomePessoa: 'Interfone portaria',
        refs: { origem: 'interfone_direto', id_chamada: id },
      });
      expect(m.tabelas['visitas'].find((v) => v.id === 70)).toMatchObject({ data_entrada: new Date(AGORA), data_saida: new Date(AGORA + 1_000) });
    });

    it('produção 01/12 (chamada 185): "Cadastrar" + "Abrir portão" à parte — só a primeira abertura sai com a pessoa; cadastro novo volta a preencher', async () => {
      const m = montarCadastro();
      await comJoao(m);
      const id = await facialPortaria(m);
      await m.acoes.cadastrarNaChamada(id, CARLOS, PRESTADOR);
      m.acoes.agora = () => AGORA + 6_000;
      await m.acoes.abrir(id, CARLOS);
      expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, expect.objectContaining({ nomePessoa: 'João Cléber', idPessoa: 5 }));
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBeNull();

      m.acoes.agora = () => AGORA + 12_000;
      await m.acoes.abrir(id, CARLOS);
      expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, expect.objectContaining({ nomePessoa: 'Interfone portaria', refs: { origem: 'interfone_direto', id_chamada: id } }));

      await m.acoes.cadastrarNaChamada(id, CARLOS, PRESTADOR);
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBe(70);
    });

    it('produção 01/12 (chamada 185): CPF de outra Pessoa — devolve o motivo e a dica, nada fica na chamada e o portão não abre', async () => {
      const m = montarCadastro();
      m.cadastro.cadastrarPelaPortaria.mockResolvedValueOnce({ ok: false, motivo: 'cpf_de_outra_pessoa', dicaNome: 'V******* V. R.' });
      const id = await facialPortaria(m);
      await expect(m.acoes.cadastrarNaChamada(id, CARLOS, { ...PRESTADOR, abrir: true })).resolves.toEqual({
        ok: false,
        motivo: 'cpf_de_outra_pessoa',
        dica_nome: 'V******* V. R.',
      });
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBeNull();
      expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    });

    it('entrega (ninguém cadastrado) não grava cadastro na chamada', async () => {
      const m = montarCadastro();
      const id = await atendidaPeloPorteiro(m);
      await m.acoes.cadastrarNaChamada(id, CARLOS, { ...CORPO, nome: 'João iFood', tipo: 'entrega', abrir: false });
      expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBeNull();
    });
  });
});

describe('contexto da abertura: refs tipadas do evento de acesso', () => {
  it('contextoAberturaDaPortaria leva origem portaria_interfone, id_chamada, id_pessoa_ref e id_visita', () => {
    expect(contextoAberturaDaPortaria(7, { tipoPessoa: 'visitante', idPessoa: 5, nome: 'Érica', idVisita: 9 })).toMatchObject({
      credencial: 'interfone:portaria:7',
      refs: { origem: 'portaria_interfone', id_chamada: 7, id_pessoa_ref: 5, id_visita: 9 },
    });
  });

  it('contextoAberturaDoMorador leva morador_interfone', () => {
    expect(contextoAberturaDoMorador(7, { tipoPessoa: 'visitante', idPessoa: 5, nome: 'Érica', idVisita: 9 })).toMatchObject({
      credencial: 'interfone:morador:7',
      refs: { origem: 'morador_interfone', id_chamada: 7, id_pessoa_ref: 5, id_visita: 9 },
    });
  });

  it('contextoAberturaDoPedido: visitante → portaria_virtual com id_pedido, id_chamada, id_visita; entrega → sem pessoa', () => {
    const p = { id: 3, id_chamada: 7, nome_falado: 'Carlos', tipo: 'visita', empresa: null };
    expect(contextoAberturaDoPedido(p, { id: 5, nome: 'Carlos Souza', tipo_pessoa: 'visitante' }, 9).refs).toEqual({
      origem: 'portaria_virtual', id_pedido: 3, id_chamada: 7, id_pessoa_ref: 5, id_visita: 9,
    });
    expect(contextoAberturaDoPedido({ ...p, tipo: 'entrega', empresa: 'iFood' }, null).refs).toEqual({ origem: 'portaria_virtual', id_pedido: 3, id_chamada: 7 });
  });
});
