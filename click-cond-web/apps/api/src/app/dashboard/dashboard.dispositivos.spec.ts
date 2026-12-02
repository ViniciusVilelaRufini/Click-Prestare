import { ForbiddenException } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { consultarDispositivos } from './dispositivos-dashboard';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { registrarBatimentoVoz } from '../interfone/batimento-voz';

/**
 * GET /condominios/:id/dashboard/dispositivos (01/12): o cartão "Dispositivos" do console troca o antigo
 * "Funcionários cadastrados" e abre um painel com faciais, antenas (leitores que não são facial) e o
 * interfone. O estado online/offline é o mesmo da tela de Terminais (heartbeat do Agente Local via
 * AgentBridgeService); "último sinal" vem de `agente_dispositivos_estado`.
 */
describe('Dispositivos do dashboard — exige operador', () => {
  it('morador é recusado', () => {
    const service: any = { dispositivos: jest.fn(async () => ({})) };
    const ctrl = new DashboardController(service);
    expect(() => ctrl.dispositivos(1, { sub: 50, nome: 'QA morador', typeAccess: 'Morador' } as any)).toThrow(ForbiddenException);
    expect(service.dispositivos).not.toHaveBeenCalled();
  });

  it('porteiro vê os dispositivos do condomínio da rota', async () => {
    const service: any = { dispositivos: jest.fn(async () => ({})) };
    const ctrl = new DashboardController(service);
    await ctrl.dispositivos(4, { sub: 3, nome: 'QA porteiro', id_condominio: 4 } as any);
    expect(service.dispositivos).toHaveBeenCalledWith(4);
  });
});

describe('consultarDispositivos()', () => {
  const AGORA = new Date('2026-12-01T18:00:00.000Z');
  const ENV_COM_IA = { IA_PORTAO_CONDOMINIOS: '1' };

  const device = (extra: Record<string, unknown>) => ({
    id: 1, nome: 'Facial', tipo: 'facial', fabricante: 'intelbras', modelo: 'SS 3530', ativo: 1, ...extra,
  });

  function build(opts: {
    devices?: any[];
    sip?: any[];
    estados?: any[];
    ultimos?: Record<number, any>;
    condominio?: any;
  } = {}) {
    const prisma: any = {
      isConnected: true,
      facial_Devices: {
        findMany: jest.fn(async (args: any) => (args?.where?.interfone_habilitado ? opts.sip ?? [] : opts.devices ?? [])),
      },
      agente_Dispositivos_Estado: { findMany: jest.fn(async () => opts.estados ?? []) },
      acessos_Facial: { findFirst: jest.fn(async (args: any) => opts.ultimos?.[args.where.id_device] ?? null) },
      condominios: {
        findUnique: jest.fn(async () =>
          opts.condominio ?? { interfone_contratado: 1, interfone_ativo: 1, central_contratada: 1, ia_portao_ativa: 1 },
        ),
      },
    };
    return prisma;
  }

  const agente = (online: Record<number, boolean | null>, polls: Record<number, number> = {}) => ({
    isOnline: (id: number) => polls[id] != null && AGORA.getTime() - polls[id] < 45_000,
    isDeviceOnline: (id: number) => (id in online ? online[id] : null),
    lastSeenAt: (id: number) => polls[id] ?? null,
  });

  it('sem banco: estrutura vazia (o console não quebra)', async () => {
    const r = await consultarDispositivos({ isConnected: false } as any, undefined, 1, AGORA, {});
    expect(r.resumo).toEqual({ total: 0, online: 0, offline: 0, semSinal: 0 });
    expect(r.faciais).toEqual([]);
    expect(r.antenas).toEqual([]);
    expect(r.interfone.central).toEqual({ estado: 'desconhecido', ultimoEm: null });
  });

  it('separa faciais de antenas, só do condomínio da rota, e conta online/offline/sem sinal dos ativos', async () => {
    const prisma = build({
      devices: [
        device({ id: 1, nome: 'Portão social', tipo: 'facial' }),
        device({ id: 2, nome: 'Garagem', tipo: '' }),
        device({ id: 3, nome: 'Antena UHF', tipo: 'tag_reader', fabricante: 'controlid', modelo: null }),
        device({ id: 4, nome: 'Catraca', tipo: 'catraca' }),
        device({ id: 5, nome: 'Velho', tipo: 'facial', ativo: 0 }),
      ],
    });
    const r = await consultarDispositivos(prisma, agente({ 1: true, 2: false, 3: true }), 7, AGORA, {});

    expect(prisma.facial_Devices.findMany.mock.calls[0][0].where).toEqual({ id_condominio: 7 });
    expect(r.faciais.map((d) => d.nome)).toEqual(['Garagem', 'Portão social', 'Velho']);
    expect(r.antenas.map((d) => [d.nome, d.tipoRotulo])).toEqual([
      ['Antena UHF', 'Leitor de tag (RFID/UHF)'],
      ['Catraca', 'Catraca'],
    ]);
    const porId = Object.fromEntries([...r.faciais, ...r.antenas].map((d) => [d.id, d.estado]));
    expect(porId).toEqual({ 1: 'online', 2: 'offline', 3: 'online', 4: 'sem_sinal', 5: 'desativado' });
    // Desativado não entra na conta do cartão.
    expect(r.resumo).toEqual({ total: 4, online: 2, offline: 1, semSinal: 1 });
  });

  it('último sinal: online = último reporte; offline = quando caiu; sem reporte = null', async () => {
    const prisma = build({
      devices: [device({ id: 1, nome: 'A' }), device({ id: 2, nome: 'B' }), device({ id: 3, nome: 'C' })],
      estados: [
        { id_device: 1, ultimo_poll_em: new Date('2026-12-01T17:59:58Z'), aparelho_online: 1, aparelho_status_em: new Date('2026-12-01T17:59:40Z'), offline_desde: null },
        { id_device: 2, ultimo_poll_em: new Date('2026-12-01T17:59:58Z'), aparelho_online: 0, aparelho_status_em: new Date('2026-12-01T17:59:50Z'), offline_desde: new Date('2026-12-01T17:20:00Z') },
      ],
    });
    const r = await consultarDispositivos(prisma, agente({ 1: true, 2: false }, { 1: AGORA.getTime() - 2_000, 2: AGORA.getTime() - 2_000 }), 1, AGORA, {});
    const [a, b, c] = r.faciais;
    expect(a).toEqual(expect.objectContaining({ id: 1, ultimoSinal: '2026-12-01T17:59:40.000Z', offlineDesde: null, agenteConectado: true }));
    expect(b).toEqual(expect.objectContaining({ id: 2, ultimoSinal: '2026-12-01T17:20:00.000Z', offlineDesde: '2026-12-01T17:20:00.000Z' }));
    expect(c).toEqual(expect.objectContaining({ id: 3, ultimoSinal: null, agenteConectado: false }));
    expect(prisma.agente_Dispositivos_Estado.findMany.mock.calls[0][0].where).toEqual({ id_device: { in: [1, 2, 3] } });
    expect(r.agente).toEqual({ conectado: true, ultimoSinal: new Date(AGORA.getTime() - 2_000).toISOString() });
  });

  it('último evento de acesso de cada dispositivo (o mais recente gravado)', async () => {
    const prisma = build({
      devices: [device({ id: 1 }), device({ id: 3, tipo: 'tag_reader', nome: 'Antena' })],
      ultimos: {
        1: { timestamp: new Date('2026-12-01T17:30:00Z'), evento: 'entrada', nome_pessoa: 'Ana' },
      },
    });
    const r = await consultarDispositivos(prisma, agente({}), 1, AGORA, {});
    expect(r.faciais[0].ultimoEvento).toEqual({ quando: '2026-12-01T17:30:00.000Z', evento: 'entrada', nome: 'Ana', foto: null });
    expect(r.antenas[0].ultimoEvento).toBeNull();
    const args = prisma.acessos_Facial.findFirst.mock.calls[0][0];
    expect(args.where).toEqual({ id_device: 1, id_condominio: 1 });
    expect(args.orderBy).toEqual({ id: 'desc' });
  });

  it('sem o serviço do agente, usa o reporte gravado no banco (janela de 60 s)', async () => {
    const prisma = build({
      devices: [device({ id: 1, nome: 'A' }), device({ id: 2, nome: 'B' })],
      estados: [
        { id_device: 1, ultimo_poll_em: new Date('2026-12-01T17:59:58Z'), aparelho_online: 1, aparelho_status_em: new Date('2026-12-01T17:59:40Z'), offline_desde: null },
        { id_device: 2, ultimo_poll_em: new Date('2026-12-01T17:00:00Z'), aparelho_online: 1, aparelho_status_em: new Date('2026-12-01T17:00:00Z'), offline_desde: null },
      ],
    });
    const r = await consultarDispositivos(prisma, undefined, 1, AGORA, {});
    expect(r.faciais.map((d) => [d.id, d.estado, d.agenteConectado])).toEqual([
      [1, 'online', true],
      [2, 'sem_sinal', false],
    ]);
  });

  it('central de voz: lê o último batimento do estado compartilhado (ok / sem sinal > 2 min / desconhecido)', async () => {
    const estado = new EstadoCompartilhado(null);
    const semBatimento = await consultarDispositivos(build(), agente({}), 1, AGORA, {}, estado);
    expect(semBatimento.interfone.central).toEqual({ estado: 'desconhecido', ultimoEm: null });

    await registrarBatimentoVoz(estado, AGORA.getTime() - 40_000);
    const ok = await consultarDispositivos(build(), agente({}), 1, AGORA, {}, estado);
    expect(ok.interfone.central).toEqual({ estado: 'ok', ultimoEm: '2026-12-01T17:59:20.000Z' });

    await registrarBatimentoVoz(estado, AGORA.getTime() - 5 * 60_000);
    const parado = await consultarDispositivos(build(), agente({}), 1, AGORA, {}, estado);
    expect(parado.interfone.central).toEqual({ estado: 'sem_sinal', ultimoEm: '2026-12-01T17:55:00.000Z' });

    // Sem banco, nada é lido.
    const semBanco = await consultarDispositivos({ isConnected: false } as any, undefined, 1, AGORA, {}, estado);
    expect(semBanco.interfone.central.estado).toBe('desconhecido');
  });

  it('último acesso traz a foto: o rosto aprovado da chamada; senão a foto da pessoa', async () => {
    const prisma = build({
      devices: [device({ id: 1, nome: 'A' }), device({ id: 2, nome: 'B' }), device({ id: 3, nome: 'C' })],
      ultimos: {
        1: { timestamp: new Date('2026-12-01T17:30:00Z'), evento: 'entrada', nome_pessoa: 'Ana', morador: { foto_pessoa: 'https://f/ana.jpg' } },
        2: { timestamp: new Date('2026-12-01T17:31:00Z'), evento: 'entrada', nome_pessoa: 'Bia', visitante: { foto_pessoa: ' ' }, chamada: { foto: 'https://f/cham.jpg' } },
        3: { timestamp: new Date('2026-12-01T17:32:00Z'), evento: 'negado', nome_pessoa: 'Desconhecido' },
      },
    });
    const r = await consultarDispositivos(prisma, agente({}), 1, AGORA, {});
    expect(r.faciais.map((d) => d.ultimoEvento?.foto)).toEqual(['https://f/ana.jpg', 'https://f/cham.jpg', null]);
    const sel = prisma.acessos_Facial.findFirst.mock.calls[0][0].select;
    expect(sel).toEqual(expect.objectContaining({
      morador: { select: { foto_pessoa: true } },
      visitante: { select: { foto_pessoa: true } },
      prestador: { select: { foto_pessoa: true } },
      chamada: { select: { foto: true } },
    }));
  });

  it('interfone: faciais com conta SIP (conectado/desconectado), central sem batimento, IA pelo condomínio', async () => {
    const prisma = build({
      sip: [
        { id: 1, nome: 'Portão social', interfone_registrado: 1, interfone_registrado_em: new Date('2026-12-01T10:00:00Z') },
        { id: 2, nome: 'Garagem', interfone_registrado: 0, interfone_registrado_em: null },
      ],
    });
    const r = await consultarDispositivos(prisma, agente({}), 1, AGORA, ENV_COM_IA);
    const sipWhere = prisma.facial_Devices.findMany.mock.calls.find((c: any[]) => c[0].where.interfone_habilitado)[0];
    expect(sipWhere.where).toEqual(expect.objectContaining({ id_condominio: 1, ativo: 1, interfone_habilitado: 1, interfone_senha: { not: null } }));
    // A senha SIP nunca é lida.
    expect(sipWhere.select.interfone_senha).toBeUndefined();
    expect(r.interfone.moduloAtivo).toBe(true);
    expect(r.interfone.faciais).toEqual([
      { id: 2, nome: 'Garagem', conectado: false, conectadoEm: null },
      { id: 1, nome: 'Portão social', conectado: true, conectadoEm: '2026-12-01T10:00:00.000Z' },
    ]);
    expect(r.interfone.central).toEqual({ estado: 'desconhecido', ultimoEm: null });
    expect(r.interfone.portariaVirtual).toEqual({ ativa: true });
  });

  it('IA desligada quando o condomínio não está na lista, não contratou a central ou a chave está desligada', async () => {
    const semLista = await consultarDispositivos(build(), agente({}), 1, AGORA, {});
    expect(semLista.interfone.portariaVirtual.ativa).toBe(false);
    const semChave = await consultarDispositivos(
      build({ condominio: { interfone_contratado: 1, interfone_ativo: 1, central_contratada: 1, ia_portao_ativa: 0 } }),
      agente({}), 1, AGORA, ENV_COM_IA,
    );
    expect(semChave.interfone.portariaVirtual.ativa).toBe(false);
    const semModulo = await consultarDispositivos(
      build({ condominio: { interfone_contratado: 0, interfone_ativo: 1, central_contratada: 0, ia_portao_ativa: 0 } }),
      agente({}), 1, AGORA, ENV_COM_IA,
    );
    expect(semModulo.interfone.moduloAtivo).toBe(false);
  });

  it('não devolve credenciais do aparelho', async () => {
    const prisma = build({ devices: [device({ id: 1, api_password: 'segredo', api_user: 'admin', webhook_token: 'tok', ip: '10.0.0.2' })] });
    const r = await consultarDispositivos(prisma, agente({}), 1, AGORA, {});
    const texto = JSON.stringify(r);
    expect(texto).not.toContain('segredo');
    expect(texto).not.toContain('tok');
    expect(prisma.facial_Devices.findMany.mock.calls[0][0].select).toEqual(
      expect.not.objectContaining({ api_password: expect.anything() }),
    );
  });
});
