import { JwtService } from '@nestjs/jwt';
import { Subject } from 'rxjs';
import { JwtStrategy } from '../auth/jwt.strategy';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SUPORTE_TELA } from '../suporte-tela/suporte-tela.token';
import type { SessaoTela, TransicaoTela } from '../suporte-tela/suporte-tela.service';
import { MOTIVO_PC_CAIU } from '../suporte-tela/tela-pc';
import { RealtimeGateway } from './realtime.gateway';
import { GRACA_CONSOLE_MS, salaTela } from './tela.gateway-parte';
import { MAX_QUADRO_BYTES, SEM_JANELA, salaTelaPc } from './tela-pc.gateway-parte';

/**
 * Task 3 da forma B: o ajudante do PC no socket (token curto), quadros e cursor para a operadora, comandos de
 * mouse e teclado para o ajudante, transições e a graça de 30 s.
 */

const jwt = new JwtService({ secret: 'test' });
const tokenAna = jwt.sign({ sub: 7, nome: 'Ana', role: 'crm_admin' });
const tokenBia = jwt.sign({ sub: 8, nome: 'Bia', role: 'crm_admin' });
const tokenPorteiro = jwt.sign({ sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria' });
const TOKEN_PC = 'k'.repeat(43);

function sessaoPc(p: Partial<SessaoTela> = {}): SessaoTela {
  return {
    id: 12, id_condominio: 3, forma: 'pc', origem: 'prestare', id_conversa: null,
    alvo_tipo: 'pc', alvo_id: 2, alvo_nome: 'PORTARIA (porteiro)', alvo_socket: 'pc:portaria:2',
    operador_id: 7, operador_nome: 'Ana', status: 'ativa', controle: false,
    criada_em: new Date(), inicio: new Date(), teto_em: null, fim: null, encerrada_por: null, motivo_fim: null,
    ...p,
  };
}

function montar() {
  const sessoes = new Map<number, SessaoTela>();
  const transicoes = new Subject<TransicaoTela>();
  let marca: any = null;
  const servico: any = {
    transicoes$: transicoes.asObservable(),
    definirPresenca: jest.fn(),
    porId: jest.fn(async (id: number) => (sessoes.has(id) ? { ...sessoes.get(id)! } : null)),
    atualDoConsole: jest.fn(async () => null),
    trocarSocket: jest.fn(async () => null),
    encerrar: jest.fn(async (id: number, por: string, motivo: string) => {
      const s = sessoes.get(id)!;
      Object.assign(s, { status: 'encerrada', encerrada_por: por, motivo_fim: motivo });
      return { ...s };
    }),
    encerrarPeloPc: jest.fn(async (id: number) => ({ ...sessoes.get(id)!, status: 'encerrada' })),
    conectarAjudante: jest.fn(async (t: string) => {
      const s = sessoes.get(12);
      return t === TOKEN_PC && s && s.status === 'ativa' ? { sid: 12, idCondominio: 3 } : null;
    }),
    marcarAjudante: jest.fn(async (_sid: number, conectado: boolean, extra: any = {}) => {
      if (!conectado && marca?.conectado && extra.socket && marca.socket !== extra.socket) return;
      marca = { conectado, socket: extra.socket ?? marca?.socket ?? null, em: Date.now(), ...(extra.bloqueada !== undefined ? { bloqueada: extra.bloqueada } : {}) };
    }),
    estadoAjudante: jest.fn(async () => marca),
  };
  // Uma função só para os dois: o comando de PC usa a obrigatória (a falha propaga), o resto a comum.
  const registrar = jest.fn(async (_d?: any) => undefined);
  const auditoria: any = { registrar, registrarObrigatorio: registrar };
  const strategy = { validate: jest.fn(async (p: any) => p) };
  const moduleRef: any = {
    get: jest.fn((tok: unknown) => {
      if (tok === JwtStrategy) return strategy;
      if (tok === SUPORTE_TELA) return servico;
      if (tok === AuditoriaService) return auditoria;
      throw new Error('não registrado');
    }),
  };
  const prisma: any = { isConnected: true, crm_Admins: { findFirst: jest.fn(async ({ where }: any) => ([7, 8].includes(where.id) ? { id: where.id } : null)) } };
  const gw = new RealtimeGateway(jwt, moduleRef, prisma);
  const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  (gw as any).logger = logger;
  (gw as any).tela.logger = logger;
  (gw as any).telaPc.logger = logger;

  const emitidos: Array<{ para: string | string[]; evento: string; dados: any; extra?: any; volatile?: boolean }> = [];
  const saidas: string[] = [];
  const derrubadas: string[] = [];
  const rooms = new Map<string, Set<string>>();
  const sockets = new Map<string, any>();
  let remotos: any[] = [];
  const emissor = (para: string | string[], volatile = false) => ({
    emit: (evento: string, dados: any, extra?: any) => emitidos.push({ para, evento, dados, ...(extra !== undefined ? { extra } : {}), ...(volatile ? { volatile } : {}) }),
  });
  (gw as any).server = {
    to: jest.fn((para: string | string[]) => ({ ...emissor(para), volatile: emissor(para, true) })),
    in: jest.fn((sala: string) => ({
      socketsLeave: (s: string) => saidas.push(`${sala}>${s}`),
      disconnectSockets: () => derrubadas.push(sala),
      fetchSockets: async () => remotos,
    })),
    of: () => ({ adapter: { rooms } }),
    sockets: { sockets },
  };
  gw.onModuleInit();
  return {
    gw, sessoes, transicoes, servico, auditoria, emitidos, saidas, derrubadas, rooms, sockets, logger,
    marca: () => marca,
    definirRemotos: (r: any[]) => (remotos = r),
  };
}

let seq = 0;
function socket(m: ReturnType<typeof montar>, auth: Record<string, unknown>, id = `sock-${++seq}`): any {
  const s: any = {
    id,
    handshake: { auth, query: {} },
    data: {},
    connected: true,
    disconnected: false,
    join: jest.fn((sala: string) => {
      if (!m.rooms.has(sala)) m.rooms.set(sala, new Set());
      m.rooms.get(sala)!.add(id);
    }),
    leave: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(() => {
      s.disconnected = true;
      for (const ids of m.rooms.values()) ids.delete(id);
      m.sockets.delete(id);
    }),
  };
  m.sockets.set(id, s);
  return s;
}

async function ajudante(m: ReturnType<typeof montar>, id?: string) {
  const s = socket(m, { tela_pc: TOKEN_PC }, id);
  await m.gw.handleConnection(s);
  return s;
}

async function crm(m: ReturnType<typeof montar>, token = tokenAna) {
  const s = socket(m, { token });
  await m.gw.handleConnection(s);
  return s;
}

const meta = (p: Record<string, unknown> = {}) => ({ sid: 12, seq: 1, x: 0, y: 0, w: 100, h: 50, larg: 1280, alt: 720, completo: true, ...p });

describe('RealtimeGateway — tela inteira do computador (ajudante do PC)', () => {
  describe('handshake com auth.tela_pc', () => {
    it('token válido: entra só na sala tela-pc:<sid>, marca conectado e avisa operadora e ajudante', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-1');
      expect(a.disconnect).not.toHaveBeenCalled();
      expect(a.join.mock.calls).toEqual([[salaTelaPc(12)]]);
      expect(a.data.pc).toEqual({ sid: 12, idCondominio: 3 });
      expect(a.data.token).toBeUndefined();
      expect(m.servico.marcarAjudante).toHaveBeenCalledWith(12, true, { socket: 'pc-1', bloqueada: false });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:estado', dados: expect.objectContaining({ sid: 12, status: 'ativa', pc: 'conectado' }) });
      expect(a.emit).toHaveBeenCalledWith('tela:estado', expect.objectContaining({ sid: 12, controle: false, operadora: 'Ana', pc: 'conectado' }));
    });

    it('token inválido ou sessão não ativa: desconectado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ status: 'encerrada' }));
      const a = await ajudante(m);
      expect(a.disconnect).toHaveBeenCalledWith(true);
      const b = socket(m, { tela_pc: 'outro' });
      await m.gw.handleConnection(b);
      expect(b.disconnect).toHaveBeenCalledWith(true);
      expect(b.join).not.toHaveBeenCalled();
    });

    it('a conexão nova derruba a anterior, que cai sem marcar desconexão nem abrir graça', async () => {
      jest.useFakeTimers();
      try {
        const m = montar();
        m.sessoes.set(12, sessaoPc());
        const velho = await ajudante(m, 'velho');
        const novo = await ajudante(m, 'novo');
        expect(velho.disconnect).toHaveBeenCalledWith(true);
        expect(m.derrubadas).toContain(salaTelaPc(12));
        await m.gw.handleDisconnect(velho);
        expect(m.servico.marcarAjudante).not.toHaveBeenCalledWith(12, false, expect.anything());
        expect(m.marca()).toMatchObject({ conectado: true, socket: 'novo' });
        await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
        expect(m.servico.encerrar).not.toHaveBeenCalled();
        expect(novo.disconnect).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('a reconferência dos JWT ignora o ajudante (sem data.token)', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      (m.gw as any).server.sockets = { sockets: new Map([['a', a]]) };
      await m.gw.reconferirConexoes();
      expect(a.disconnect).not.toHaveBeenCalled();
    });
  });

  describe('tela:quadro', () => {
    it('quadro válido vai (volatile) para a sala da operadora com o buffer', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      const buf = Buffer.from([1, 2, 3]);
      await expect(m.gw.telaQuadro(a, [meta(), buf])).resolves.toEqual({ ok: true });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:quadro', dados: meta(), extra: buf, volatile: true });
    });

    it('de outro sid, de sessão encerrada, de socket que não é ajudante ou fora do formato: descartado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      const op = await crm(m);
      const buf = Buffer.from([1]);
      await expect(m.gw.telaQuadro(a, [meta({ sid: 13 }), buf])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(op, [meta(), buf])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, meta())).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, [meta(), 'texto'])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, [meta({ larg: 1281 }), buf])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, [meta({ x: 1200, w: 100 }), buf])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, [meta({ seq: -1 }), buf])).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaQuadro(a, [meta({ completo: 'sim' }), buf])).resolves.toMatchObject({ ok: false });
      expect(m.emitidos.filter((e) => e.evento === 'tela:quadro')).toEqual([]);
      // Encerrada (transição nesta réplica limpa o cache): descarta e derruba o ajudante.
      m.sessoes.get(12)!.status = 'encerrada';
      m.transicoes.next({ sid: 12, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'encerrada', controle: false, operadora: 'Ana', forma: 'pc' });
      await expect(m.gw.telaQuadro(a, [meta(), buf])).resolves.toMatchObject({ ok: false });
      expect(a.disconnect).toHaveBeenCalledWith(true);
    });

    it('limites: mais de 1 MB ou mais de 8 por segundo são descartados', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      await expect(m.gw.telaQuadro(a, [meta(), Buffer.alloc(MAX_QUADRO_BYTES + 1)])).resolves.toMatchObject({ ok: false });
      const b = await ajudante(m);
      const r = [];
      for (let i = 0; i < 9; i++) r.push(await m.gw.telaQuadro(b, [meta({ seq: i }), Buffer.from([i + 1])]));
      expect(r.filter((x) => x.ok)).toHaveLength(8);
      expect(r[8]).toMatchObject({ ok: false });
    });

    it('o marcador é renovado pelos quadros no máximo a cada 10 s', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00Z') });
      try {
        const m = montar();
        m.sessoes.set(12, sessaoPc());
        const a = await ajudante(m);
        m.servico.marcarAjudante.mockClear();
        await m.gw.telaQuadro(a, [meta(), Buffer.from([1])]);
        expect(m.servico.marcarAjudante).not.toHaveBeenCalled();
        jest.setSystemTime(new Date('2026-12-16T12:00:11Z'));
        await m.gw.telaQuadro(a, [meta(), Buffer.from([1])]);
        await m.gw.telaQuadro(a, [meta(), Buffer.from([1])]);
        expect(m.servico.marcarAjudante).toHaveBeenCalledTimes(1);
        expect(m.servico.marcarAjudante).toHaveBeenCalledWith(12, true, { socket: a.id });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('cursor, estado do PC e encerrar pela faixa', () => {
    it('cursor válido vai volatile com processo e título limpos; fora de 0..1 é descartado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      await expect(m.gw.telaCursor(a, { sid: 12, x: 0.5, y: 0.25, processo: 'chrome.exe', titulo: 'Portaria\n- Prestare' })).resolves.toEqual({ ok: true });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:cursor', dados: { sid: 12, x: 0.5, y: 0.25, processo: 'chrome.exe', titulo: 'Portaria - Prestare' }, volatile: true });
      await expect(m.gw.telaCursor(a, { sid: 12, x: 1.5, y: 0 })).resolves.toMatchObject({ ok: false });
    });

    it('pc-estado bloqueada: aviso à operadora, estado bloqueada e marcador', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      await expect(m.gw.telaPcEstado(a, { sid: 12, bloqueada: true })).resolves.toEqual({ ok: true });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:pc-estado', dados: { sid: 12, bloqueada: true } });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:estado', dados: expect.objectContaining({ pc: 'bloqueada' }) });
      expect(m.marca()).toMatchObject({ conectado: true, bloqueada: true });
      await expect(m.gw.telaPcEstado(a, { sid: 12, bloqueada: 'sim' })).resolves.toMatchObject({ ok: false });
    });

    it('pc-estado local: aviso "porteiro usando" à operadora (volatile), sem mexer no estado nem no marcador', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      m.emitidos.length = 0;
      m.servico.marcarAjudante.mockClear();
      await expect(m.gw.telaPcEstado(a, { sid: 12, local: true, mouse: true, teclado: 'x' })).resolves.toEqual({ ok: true });
      expect(m.emitidos).toEqual([
        { para: salaTela(12), evento: 'tela:pc-estado', dados: { sid: 12, local: true, mouse: true, teclado: false }, volatile: true },
      ]);
      expect(m.servico.marcarAjudante).not.toHaveBeenCalled();
      // De outra sessão, de quem não é ajudante, ou sem local nem bloqueada: recusado.
      await expect(m.gw.telaPcEstado(a, { sid: 13, local: true })).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaPcEstado(a, { sid: 12, local: 'sim' })).resolves.toMatchObject({ ok: false });
      const op = await crm(m);
      await expect(m.gw.telaPcEstado(op, { sid: 12, local: true })).resolves.toMatchObject({ ok: false });
    });

    it('encerrar-pc: só a sessão do próprio ajudante', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m);
      await expect(m.gw.telaEncerrarPc(a, { sid: 13 })).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaEncerrarPc(a, { sid: 12 })).resolves.toEqual({ ok: true });
      expect(m.servico.encerrarPeloPc).toHaveBeenCalledWith(12);
      const op = await crm(m);
      await expect(m.gw.telaEncerrarPc(op, { sid: 12 })).resolves.toMatchObject({ ok: false });
    });
  });

  describe('tela:comando-pc (operadora → ajudante)', () => {
    it('sem o controle: clicar, tecla e texto recusados; destacar passa e é auditado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: false }));
      const op = await crm(m);
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'clicar', x: 0.1, y: 0.2 })).resolves.toMatchObject({ ok: false, erro: 'controle desligado' });
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'tecla', tecla: 'Enter' })).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'texto', texto: 'a' })).resolves.toMatchObject({ ok: false });
      expect(m.auditoria.registrar).not.toHaveBeenCalled();
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'destacar', x: 0.4, y: 0.6, extra: 'x' })).resolves.toEqual({ ok: true });
      expect(m.emitidos).toContainEqual({ para: salaTelaPc(12), evento: 'tela:comando-pc', dados: { sid: 12, tipo: 'destacar', x: 0.4, y: 0.6 } });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        id_condominio: 3, acao: 'SUPORTE_REMOTO', modulo: 'suporte-tela', entidade_id: 12, autor_id: 7, autor_tipo: 'crm_admin',
        detalhes: { sessao: 12, evento: 'comando_pc', tipo: 'destacar', x: 40, y: 60 },
      }));
    });

    it('mover não audita; texto audita só o tamanho; tecla com modificadores pelo nome', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'mover', x: 0.5, y: 0.5 })).resolves.toEqual({ ok: true });
      expect(m.auditoria.registrar).not.toHaveBeenCalled();
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'texto', texto: 'senha123' })).resolves.toEqual({ ok: true });
      expect(m.emitidos).toContainEqual({ para: salaTelaPc(12), evento: 'tela:comando-pc', dados: { sid: 12, tipo: 'texto', texto: 'senha123' } });
      const aud = m.auditoria.registrar.mock.calls[0][0];
      expect(JSON.stringify(aud)).not.toContain('senha123');
      expect(aud.detalhes).toEqual({ sessao: 12, evento: 'comando_pc', tipo: 'texto', caracteres: 8 });
      expect(aud.descricao).toBe('Suporte da Prestare (Ana) digitou 8 caracteres na tela do computador PORTARIA (porteiro)');
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'tecla', tecla: 'KeyC', mods: ['ctrl'] })).resolves.toEqual({ ok: true });
      expect(m.auditoria.registrar.mock.calls[1][0].descricao).toMatch(/apertou a tecla Ctrl\+KeyC/);
    });

    it('clique: auditado com posição e janela; sem rótulo válido, "janela não identificada"', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      await m.gw.telaComandoPc(op, { sid: 12, tipo: 'clicar', x: 0.25, y: 0.5, rotulo: 'chrome.exe — Portaria' });
      expect(m.emitidos).toContainEqual({ para: salaTelaPc(12), evento: 'tela:comando-pc', dados: { sid: 12, tipo: 'clicar', x: 0.25, y: 0.5, botao: 'esquerdo', duplo: false } });
      const a1 = m.auditoria.registrar.mock.calls[0][0];
      expect(a1.descricao).toBe('Suporte da Prestare (Ana) clicou em «chrome.exe — Portaria» na tela do computador PORTARIA (porteiro)');
      expect(a1.detalhes).toMatchObject({ x: 25, y: 50, botao: 'esquerdo', duplo: false, janela: 'chrome.exe — Portaria' });
      for (const rotulo of [undefined, '', 'x'.repeat(81), 5]) {
        await m.gw.telaComandoPc(op, { sid: 12, tipo: 'clicar', x: 0.1, y: 0.1, botao: 'direito', duplo: true, rotulo });
      }
      for (const c of m.auditoria.registrar.mock.calls.slice(1)) {
        expect(c[0].detalhes.janela).toBe(SEM_JANELA);
        expect(c[0].descricao).toMatch(/clicou duas vezes com o botão direito em «janela não identificada»/);
      }
    });

    it('rolar é auditado no máximo uma vez a cada 10 s', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00Z') });
      try {
        const m = montar();
        m.sessoes.set(12, sessaoPc({ controle: true }));
        const op = await crm(m);
        for (let i = 0; i < 5; i++) await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'rolar', x: 0.5, y: 0.5, delta: -3 })).resolves.toEqual({ ok: true });
        expect(m.auditoria.registrar).toHaveBeenCalledTimes(1);
        jest.setSystemTime(new Date('2026-12-16T12:00:11Z'));
        await m.gw.telaComandoPc(op, { sid: 12, tipo: 'rolar', x: 0.5, y: 0.5, delta: 3 });
        expect(m.auditoria.registrar).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('inválidos: tecla fora da lista, modificador desconhecido, delta fora de −20..20, texto longo, ponto fora de 0..1, tipo desconhecido', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      const ruins = [
        { tipo: 'tecla', tecla: 'PrintScreen' },
        { tipo: 'tecla', tecla: 'a' },
        { tipo: 'tecla', tecla: 'KeyA', mods: ['super'] },
        { tipo: 'rolar', x: 0.5, y: 0.5, delta: 21 },
        { tipo: 'rolar', x: 0.5, y: 0.5, delta: NaN },
        { tipo: 'texto', texto: 'x'.repeat(201) },
        { tipo: 'texto', texto: '' },
        { tipo: 'clicar', x: 1.2, y: 0.5 },
        { tipo: 'clicar', x: 0.5, y: 0.5, botao: 'lateral' },
        { tipo: 'mover', x: Infinity, y: 0 },
        { tipo: 'apagar' },
      ];
      for (const r of ruins) await expect(m.gw.telaComandoPc(op, { sid: 12, ...r })).resolves.toMatchObject({ ok: false, erro: 'comando inválido' });
      expect(m.emitidos.filter((e) => e.evento === 'tela:comando-pc')).toEqual([]);
      expect(m.auditoria.registrar).not.toHaveBeenCalled();
    });

    it('outra operadora, socket de console, sessão de console ou encerrada → recusado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      m.sessoes.set(13, sessaoPc({ id: 13, forma: 'console', controle: true }));
      m.sessoes.set(14, sessaoPc({ id: 14, status: 'encerrada', controle: true }));
      const bia = await crm(m, tokenBia);
      await expect(m.gw.telaComandoPc(bia, { sid: 12, tipo: 'mover', x: 0, y: 0 })).resolves.toMatchObject({ ok: false });
      const porteiro = socket(m, { token: tokenPorteiro });
      await m.gw.handleConnection(porteiro);
      await expect(m.gw.telaComandoPc(porteiro, { sid: 12, tipo: 'mover', x: 0, y: 0 })).resolves.toMatchObject({ ok: false, erro: 'só o CRM' });
      const ana = await crm(m);
      await expect(m.gw.telaComandoPc(ana, { sid: 13, tipo: 'mover', x: 0, y: 0 })).resolves.toMatchObject({ ok: false });
      await expect(m.gw.telaComandoPc(ana, { sid: 14, tipo: 'mover', x: 0, y: 0 })).resolves.toMatchObject({ ok: false });
      expect(m.emitidos.filter((e) => e.evento === 'tela:comando-pc')).toEqual([]);
    });

    it('no máximo 40 comandos por segundo por socket', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      const r = [];
      for (let i = 0; i < 41; i++) r.push(await m.gw.telaComandoPc(op, { sid: 12, tipo: 'mover', x: 0.5, y: 0.5 }));
      expect(r.filter((x) => x.ok)).toHaveLength(40);
      expect(r[40]).toMatchObject({ ok: false, erro: 'comandos demais' });
    });

    it('auditoria fora do ar: o comando auditado NÃO vai ao ajudante e a operadora recebe o motivo; mover segue', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      m.auditoria.registrar.mockRejectedValue(new Error('banco fora'));
      for (const c of [
        { sid: 12, tipo: 'clicar', x: 0.1, y: 0.2 },
        { sid: 12, tipo: 'texto', texto: 'oi' },
        { sid: 12, tipo: 'tecla', tecla: 'Enter' },
        { sid: 12, tipo: 'destacar', x: 0.1, y: 0.2 },
        { sid: 12, tipo: 'rolar', x: 0.1, y: 0.2, delta: 1 },
      ]) {
        await expect(m.gw.telaComandoPc(op, c)).resolves.toEqual({ ok: false, erro: 'auditoria indisponível: comando não enviado' });
      }
      expect(m.emitidos.filter((e) => e.evento === 'tela:comando-pc')).toEqual([]);
      expect(m.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/auditoria/i));
      // mover não é auditado: segue
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'mover', x: 0.5, y: 0.5 })).resolves.toEqual({ ok: true });
      // rolar recusado não gastou a janela de 10 s: com a auditoria de volta, o próximo audita e vai
      m.auditoria.registrar.mockResolvedValue(undefined);
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'rolar', x: 0.1, y: 0.2, delta: 1 })).resolves.toEqual({ ok: true });
      expect(m.auditoria.registrar).toHaveBeenLastCalledWith(expect.objectContaining({ descricao: expect.stringMatching(/rolou/) }));
    });

    it('sessão encerrada zera o limitador de comandos da operadora (a próxima sessão começa livre)', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      await m.gw.telaEntrar(op, { sid: 12 });
      for (let i = 0; i < 40; i++) await m.gw.telaComandoPc(op, { sid: 12, tipo: 'mover', x: 0.5, y: 0.5 });
      await expect(m.gw.telaComandoPc(op, { sid: 12, tipo: 'mover', x: 0.5, y: 0.5 })).resolves.toMatchObject({ erro: 'comandos demais' });
      m.sessoes.get(12)!.status = 'encerrada';
      m.transicoes.next({ sid: 12, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'encerrada', controle: false, operadora: 'Ana', forma: 'pc' });
      m.sessoes.set(13, sessaoPc({ id: 13, controle: true }));
      await expect(m.gw.telaComandoPc(op, { sid: 13, tipo: 'mover', x: 0.5, y: 0.5 })).resolves.toEqual({ ok: true });
    });

    it('tela:comando da forma A numa sessão de PC é recusado', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc({ controle: true }));
      const op = await crm(m);
      await expect(m.gw.telaComando(op, { sid: 12, tipo: 'clicar', alvo: 3 })).resolves.toMatchObject({ ok: false });
      expect(m.emitidos.filter((e) => e.evento === 'tela:comando')).toEqual([]);
    });
  });

  describe('entrar e transições', () => {
    it('entrar numa sessão de PC: sala da operadora, quadro completo pedido à sala do ajudante, estado do ajudante', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const op = await crm(m);
      await expect(m.gw.telaEntrar(op, { sid: 12 })).resolves.toMatchObject({ ok: true, estado: { sid: 12, status: 'ativa', pc: 'aguardando' } });
      expect(op.join).toHaveBeenCalledWith(salaTela(12));
      expect(m.emitidos).toContainEqual({ para: salaTelaPc(12), evento: 'tela:quadro-pedido', dados: { sid: 12 } });
      expect(m.emitidos.some((e) => e.para === 'pc:portaria:2')).toBe(false);
      await ajudante(m);
      await expect(m.gw.telaEntrar(op, { sid: 12 })).resolves.toMatchObject({ ok: true, estado: { pc: 'conectado' } });
    });

    it('transição de PC vai à operadora e ao ajudante; encerrada esvazia a sala e derruba o ajudante', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      await ajudante(m);
      m.emitidos.length = 0;
      m.transicoes.next({ sid: 12, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'ativa', controle: true, operadora: 'Ana', forma: 'pc' });
      expect(m.emitidos).toEqual([
        { para: [salaTela(12), salaTelaPc(12)], evento: 'tela:estado', dados: { sid: 12, status: 'ativa', controle: true, operadora: 'Ana', pc: 'conectado' } },
      ]);
      m.transicoes.next({ sid: 12, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'encerrada', controle: false, operadora: 'Ana', forma: 'pc', motivo: 'x' });
      expect(m.emitidos[1]).toEqual({ para: [salaTela(12), salaTelaPc(12)], evento: 'tela:estado', dados: { sid: 12, status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'x' } });
      expect(m.saidas).toEqual([`${salaTela(12)}>${salaTela(12)}`]);
      expect(m.derrubadas).toContain(salaTelaPc(12));
    });
  });

  describe('desconexão do ajudante e graça de 30 s', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('sem volta em 30 s: encerra com servidor/"o computador desconectou"; a operadora vê "aguardando"', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-a');
      a.disconnect();
      await m.gw.handleDisconnect(a);
      expect(m.servico.marcarAjudante).toHaveBeenLastCalledWith(12, false, { socket: 'pc-a' });
      expect(m.emitidos).toContainEqual({ para: salaTela(12), evento: 'tela:estado', dados: expect.objectContaining({ pc: 'aguardando' }) });
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS - 1_000);
      expect(m.servico.encerrar).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(m.servico.encerrar).toHaveBeenCalledWith(12, 'servidor', MOTIVO_PC_CAIU);
    });

    it('voltou nesta réplica dentro da graça: não encerra', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-a');
      a.disconnect();
      await m.gw.handleDisconnect(a);
      await ajudante(m, 'pc-b');
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
      expect(m.servico.encerrar).not.toHaveBeenCalled();
    });

    it('voltou em outra réplica: o adaptador acha o socket, ou o marcador diz conectado por outro socket', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-a');
      a.disconnect();
      await m.gw.handleDisconnect(a);
      m.definirRemotos([{ id: 'remoto' }]);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS);
      expect(m.servico.encerrar).not.toHaveBeenCalled();

      const m2 = montar();
      m2.sessoes.set(12, sessaoPc());
      const b = await ajudante(m2, 'pc-a');
      b.disconnect();
      await m2.gw.handleDisconnect(b);
      await m2.servico.marcarAjudante(12, true, { socket: 'pc-outra-replica' });
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS);
      expect(m2.servico.encerrar).not.toHaveBeenCalled();
    });

    it('já reconectou por outra réplica antes de este cair: sem "aguardando", sem marcar e sem graça', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-a');
      // A outra réplica aceitou o socket novo e gravou a marca antes de esta ver a queda.
      await m.servico.marcarAjudante(12, true, { socket: 'pc-outra-replica' });
      m.emitidos.length = 0;
      m.servico.marcarAjudante.mockClear();
      a.disconnect();
      await m.gw.handleDisconnect(a);
      expect(m.emitidos.filter((e) => e.evento === 'tela:estado')).toEqual([]);
      expect(m.servico.marcarAjudante).not.toHaveBeenCalled();
      // Mesmo que a marca suma depois, nenhuma graça foi aberta por esta réplica.
      m.servico.estadoAjudante.mockResolvedValue(null);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
      expect(m.servico.encerrar).not.toHaveBeenCalled();
    });

    it('sessão já encerrada quando o ajudante cai: sem graça', async () => {
      const m = montar();
      m.sessoes.set(12, sessaoPc());
      const a = await ajudante(m, 'pc-a');
      m.sessoes.get(12)!.status = 'encerrada';
      m.transicoes.next({ sid: 12, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'encerrada', controle: false, operadora: 'Ana', forma: 'pc' });
      a.disconnect();
      await m.gw.handleDisconnect(a);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
      expect(m.servico.encerrar).not.toHaveBeenCalled();
      expect(m.servico.marcarAjudante).not.toHaveBeenCalledWith(12, false, expect.anything());
    });
  });
});
