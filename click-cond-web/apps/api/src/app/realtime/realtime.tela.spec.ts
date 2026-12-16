import { JwtService } from '@nestjs/jwt';
import { Subject } from 'rxjs';
import { JwtStrategy } from '../auth/jwt.strategy';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SUPORTE_TELA } from '../suporte-tela/suporte-tela.token';
import type { SessaoTela, TransicaoTela } from '../suporte-tela/suporte-tela.service';
import { RealtimeGateway } from './realtime.gateway';
import { CONSOLE_TTL_MS, GRACA_CONSOLE_MS, MOTIVO_CONSOLE_FECHOU, chaveConsoles, salaTela } from './tela.gateway-parte';

/**
 * Task 2 do acesso remoto à tela do console: presença dos consoles, operadora do CRM no socket e a sala
 * `tela:<sid>` (repasse console → operadora e comandos operadora → console).
 */

const jwt = new JwtService({ secret: 'test' });
const tokenPorteiro = jwt.sign({ sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria' });
const tokenOutroPorteiro = jwt.sign({ sub: 6, nome: 'Duda', id_condominio: 3, tipo_sub: 'funcionario_portaria' });
const tokenSindico = jwt.sign({ sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico' });
const tokenPorteiroOutroCond = jwt.sign({ sub: 15, nome: 'Edu', id_condominio: 4, tipo_sub: 'funcionario_portaria' });
const tokenAna = jwt.sign({ sub: 7, nome: 'Ana', role: 'crm_admin' });
const tokenBia = jwt.sign({ sub: 8, nome: 'Bia', role: 'crm_admin' });
const tokenInativa = jwt.sign({ sub: 99, nome: 'Zé', role: 'crm_admin' });

function sessao(p: Partial<SessaoTela> = {}): SessaoTela {
  return {
    id: 1, id_condominio: 3, forma: 'console', origem: 'porteiro', id_conversa: null,
    alvo_tipo: 'funcionario_portaria', alvo_id: 5, alvo_nome: 'Carlos', alvo_socket: 'sock-a',
    operador_id: 7, operador_nome: 'Ana', status: 'ativa', controle: false,
    criada_em: new Date(), inicio: new Date(), teto_em: null, fim: null, encerrada_por: null, motivo_fim: null,
    ...p,
  };
}

function montar(opcoes: { bancoComErro?: boolean } = {}) {
  const sessoes = new Map<number, SessaoTela>();
  const transicoes = new Subject<TransicaoTela>();
  const servico: any = {
    transicoes$: transicoes.asObservable(),
    definirPresenca: jest.fn(),
    porId: jest.fn(async (id: number) => (sessoes.has(id) ? { ...sessoes.get(id)! } : null)),
    atualDoConsole: jest.fn(async (idCond: number, socketId: string) => {
      const s = [...sessoes.values()].find((x) => x.id_condominio === idCond && x.alvo_socket === socketId && x.status !== 'encerrada');
      return s ? { ...s } : null;
    }),
    encerrar: jest.fn(async (id: number, por: string, motivo: string) => {
      const s = sessoes.get(id)!;
      Object.assign(s, { status: 'encerrada', encerrada_por: por, motivo_fim: motivo });
      return { ...s };
    }),
    trocarSocket: jest.fn(async (id: number, antigo: string, novo: string) => {
      const s = sessoes.get(id);
      if (!s || s.alvo_socket !== antigo || s.status === 'encerrada') return null;
      s.alvo_socket = novo;
      return { ...s };
    }),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const strategy = { validate: jest.fn(async (p: any) => p) };
  const moduleRef: any = {
    get: jest.fn((tok: unknown) => {
      if (tok === JwtStrategy) return strategy;
      if (tok === SUPORTE_TELA) return servico;
      if (tok === AuditoriaService) return auditoria;
      throw new Error('não registrado');
    }),
  };
  const admins = new Set([7, 8]);
  const prisma: any = {
    isConnected: true,
    crm_Admins: {
      findFirst: jest.fn(async ({ where }: any) => {
        if (opcoes.bancoComErro) throw new Error('banco fora');
        return where.ativo === 1 && admins.has(where.id) ? { id: where.id } : null;
      }),
    },
  };
  const gw = new RealtimeGateway(jwt, moduleRef, prisma);
  (gw as any).logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  (gw as any).tela.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };

  const emitidos: Array<{ para: string | string[]; evento: string; dados: any }> = [];
  const saidas: string[] = [];
  (gw as any).server = {
    to: jest.fn((para: string | string[]) => ({ emit: (evento: string, dados: any) => emitidos.push({ para, evento, dados }) })),
    in: jest.fn((sala: string) => ({ socketsLeave: (s: string) => saidas.push(`${sala}>${s}`) })),
    of: () => ({ adapter: { rooms: new Map() } }),
  };
  gw.onModuleInit();
  return { gw, sessoes, transicoes, servico, auditoria, prisma, admins, emitidos, saidas };
}

let seq = 0;
function socket(token: string, id = `sock-${++seq}`): any {
  return {
    id,
    handshake: { auth: { token }, query: {} },
    data: {},
    connected: true,
    disconnected: false,
    join: jest.fn(),
    leave: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(),
  };
}

async function conectar(gw: RealtimeGateway, token: string, id?: string, rota: string | null = '/portaria') {
  const s = socket(token, id);
  await gw.handleConnection(s);
  if (rota !== null && s.data?.console) await gw.consoleOnde(s, { rota });
  return s;
}

describe('RealtimeGateway — tela do console', () => {
  describe('handshake do CRM (crm_admin)', () => {
    it('admin ativo conecta sem entrar em sala nenhuma (nem de condomínio)', async () => {
      const { gw } = montar();
      const s = await conectar(gw, tokenAna);
      expect(s.disconnect).not.toHaveBeenCalled();
      expect(s.join).not.toHaveBeenCalled();
      expect(s.data.crm).toEqual({ id: 7, nome: 'Ana' });
      expect(s.data.console).toBeUndefined();
    });

    it('admin desativado é recusado; banco com erro também (fail-closed)', async () => {
      const { gw } = montar();
      const s = await conectar(gw, tokenInativa);
      expect(s.disconnect).toHaveBeenCalledWith(true);
      const { gw: gw2 } = montar({ bancoComErro: true });
      const s2 = await conectar(gw2, tokenAna);
      expect(s2.disconnect).toHaveBeenCalledWith(true);
    });

    it('admin desativado depois de conectar cai na reconferência', async () => {
      const { gw, admins } = montar();
      const s = await conectar(gw, tokenAna);
      (gw as any).server.sockets = { sockets: new Map([['a', s]]) };
      await gw.reconferirConexoes();
      expect(s.disconnect).not.toHaveBeenCalled();
      admins.delete(7);
      await gw.reconferirConexoes();
      expect(s.disconnect).toHaveBeenCalledWith(true);
    });
  });

  describe('tela:entrar (só a dona da sessão ativa)', () => {
    it('a operadora entra só na sala da sessão dela e o console é chamado a mandar um snapshot novo', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao());
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaEntrar(ana, { sid: 1 })).resolves.toMatchObject({ ok: true, estado: { sid: 1, status: 'ativa', controle: false, operadora: 'Ana' } });
      expect(ana.join).toHaveBeenCalledWith(salaTela(1));
      expect(emitidos).toContainEqual({ para: 'sock-a', evento: 'tela:snapshot-pedido', dados: { sid: 1 } });
    });

    it('outra operadora é recusada', async () => {
      const { gw, sessoes } = montar();
      sessoes.set(1, sessao());
      const bia = await conectar(gw, tokenBia);
      await expect(gw.telaEntrar(bia, { sid: 1 })).resolves.toMatchObject({ ok: false });
      expect(bia.join).not.toHaveBeenCalled();
    });

    it('sessão pedida, encerrada ou inexistente é recusada', async () => {
      const { gw, sessoes } = montar();
      sessoes.set(1, sessao({ status: 'pedida', operador_id: null, operador_nome: null }));
      sessoes.set(2, sessao({ id: 2, status: 'encerrada' }));
      const ana = await conectar(gw, tokenAna);
      for (const sid of [1, 2, 3, 'x']) await expect(gw.telaEntrar(ana, { sid })).resolves.toMatchObject({ ok: false });
      expect(ana.join).not.toHaveBeenCalled();
    });

    it('socket de console não entra na sala da sessão', async () => {
      const { gw, sessoes } = montar();
      sessoes.set(1, sessao());
      const s = await conectar(gw, tokenPorteiro, 'sock-a');
      await expect(gw.telaEntrar(s, { sid: 1 })).resolves.toMatchObject({ ok: false });
      expect(s.join).not.toHaveBeenCalledWith(salaTela(1));
    });
  });

  describe('repasse do console para a operadora', () => {
    it('lote do console alvo da sessão ativa vai para a sala da sessão', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await expect(gw.telaEventos(alvo, { sid: 1, lote: [{ type: 3 }] })).resolves.toEqual({ ok: true });
      expect(emitidos).toContainEqual({ para: salaTela(1), evento: 'tela:eventos', dados: { sid: 1, lote: [{ type: 3 }] } });
    });

    it('evento de socket que não é o alvo é descartado (outro porteiro, CRM, outro condomínio)', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao());
      const outro = await conectar(gw, tokenOutroPorteiro, 'sock-b');
      const ana = await conectar(gw, tokenAna);
      const fora = await conectar(gw, tokenPorteiroOutroCond, 'sock-a');
      for (const s of [outro, ana, fora]) {
        await expect(gw.telaEventos(s, { sid: 1, lote: [{ type: 3 }] })).resolves.toEqual({ ok: false });
        await expect(gw.telaSnapshot(s, { sid: 1, parte: 0, total: 1, dados: 'x' })).resolves.toEqual({ ok: false });
      }
      expect(emitidos.filter((e) => e.evento === 'tela:eventos' || e.evento === 'tela:snapshot')).toEqual([]);
    });

    it('sessão ainda pedida: nada sai (a gravação só vale ativa)', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao({ status: 'pedida', operador_id: null }));
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await expect(gw.telaEventos(alvo, { sid: 1, lote: [] })).resolves.toEqual({ ok: false });
      expect(emitidos).toEqual([]);
    });

    it('snapshot em pedaços: repassa válido, recusa parte fora do total ou pedaço grande demais', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await expect(gw.telaSnapshot(alvo, { sid: 1, parte: 1, total: 2, dados: 'abc' })).resolves.toEqual({ ok: true });
      expect(emitidos).toContainEqual({ para: salaTela(1), evento: 'tela:snapshot', dados: { sid: 1, parte: 1, total: 2, dados: 'abc' } });
      await expect(gw.telaSnapshot(alvo, { sid: 1, parte: 2, total: 2, dados: 'abc' })).resolves.toEqual({ ok: false });
      await expect(gw.telaSnapshot(alvo, { sid: 1, parte: 0, total: 1, dados: 'x'.repeat(300_001) })).resolves.toEqual({ ok: false });
      await expect(gw.telaSnapshot(alvo, { sid: 1, parte: 0, total: 1, dados: 5 })).resolves.toEqual({ ok: false });
    });

    it('mantém a ordem por socket: o 2º lote não passa o 1º mesmo se a leitura da sessão dele voltar antes', async () => {
      const { gw, sessoes, servico, emitidos } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      // 1ª leitura lenta, 2ª rápida (sem fila, o lote B sairia antes do A).
      let soltar!: () => void;
      const lenta = new Promise<void>((r) => (soltar = r));
      const original = servico.porId.getMockImplementation();
      servico.porId
        .mockImplementationOnce(async (id: number) => {
          await lenta;
          return original(id);
        })
        .mockImplementationOnce(async (id: number) => original(id));
      const a = gw.telaEventos(alvo, { sid: 1, lote: ['A'] });
      const b = gw.telaSnapshot(alvo, { sid: 1, parte: 0, total: 1, dados: 'B' });
      await Promise.resolve();
      await Promise.resolve();
      soltar();
      await Promise.all([a, b]);
      const ordem = emitidos.filter((e) => e.evento === 'tela:eventos' || e.evento === 'tela:snapshot').map((e) => e.evento);
      expect(ordem).toEqual(['tela:eventos', 'tela:snapshot']);
    });

    it('um lote que falha não trava a fila do socket', async () => {
      const { gw, sessoes, servico, emitidos } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      servico.porId.mockImplementationOnce(async () => {
        throw new Error('banco fora');
      });
      await expect(gw.telaEventos(alvo, { sid: 1, lote: ['A'] })).resolves.toEqual({ ok: false });
      await expect(gw.telaEventos(alvo, { sid: 1, lote: ['B'] })).resolves.toEqual({ ok: true });
      expect(emitidos.filter((e) => e.evento === 'tela:eventos').map((e) => e.dados.lote)).toEqual([['B']]);
    });

    it('depois de encerrada (transição nesta réplica) o lote não sai mais', async () => {
      const { gw, sessoes, transicoes, emitidos } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await gw.telaEventos(alvo, { sid: 1, lote: [] });
      sessoes.get(1)!.status = 'encerrada';
      transicoes.next({ sid: 1, idCondominio: 3, alvoSocketId: 'sock-a', status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'x' });
      emitidos.length = 0;
      await expect(gw.telaEventos(alvo, { sid: 1, lote: [] })).resolves.toEqual({ ok: false });
      expect(emitidos).toEqual([]);
    });
  });

  describe('tela:comando (operadora → console)', () => {
    it('clicar ou digitar sem o controle ligado é recusado (sem emitir e sem auditar)', async () => {
      const { gw, sessoes, emitidos, auditoria } = montar();
      sessoes.set(1, sessao({ controle: false }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 12 })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'digitar', alvo: 12, valor: 'a' })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'rolar', alvo: 12 })).resolves.toMatchObject({ ok: false });
      expect(emitidos).toEqual([]);
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    it('destacar vale no modo ver: vai só para o console alvo e é auditado', async () => {
      const { gw, sessoes, emitidos, auditoria } = montar();
      sessoes.set(1, sessao({ controle: false }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'destacar', alvo: 12, valor: 'ignorado' })).resolves.toEqual({ ok: true });
      expect(emitidos).toEqual([{ para: 'sock-a', evento: 'tela:comando', dados: { sid: 1, tipo: 'destacar', alvo: 12 } }]);
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          id_condominio: 3, acao: 'SUPORTE_REMOTO', modulo: 'suporte-tela', entidade_id: 1, autor_id: 7, autor_tipo: 'crm_admin',
          usuario_nome: 'Ana', detalhes: { sessao: 1, evento: 'comando', tipo: 'destacar', alvo: 12 },
        }),
      );
    });

    it('digitar com o controle ligado leva o valor ao console, mas a auditoria nunca grava o texto', async () => {
      const { gw, sessoes, emitidos, auditoria } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'digitar', alvo: 30, valor: 'segredo123' })).resolves.toEqual({ ok: true });
      expect(emitidos).toEqual([{ para: 'sock-a', evento: 'tela:comando', dados: { sid: 1, tipo: 'digitar', alvo: 30, valor: 'segredo123' } }]);
      expect(JSON.stringify(auditoria.registrar.mock.calls)).not.toContain('segredo123');
      expect(auditoria.registrar.mock.calls[0][0].detalhes).toEqual({ sessao: 1, evento: 'comando', tipo: 'digitar', alvo: 30 });
    });

    it('clicar e rolar com controle ligado', async () => {
      const { gw, sessoes, emitidos } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4 })).resolves.toEqual({ ok: true });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'rolar', alvo: 4, valor: { x: 0, y: 300 } })).resolves.toEqual({ ok: true });
      expect(emitidos.map((e) => e.dados)).toEqual([
        { sid: 1, tipo: 'clicar', alvo: 4 },
        { sid: 1, tipo: 'rolar', alvo: 4, valor: { x: 0, y: 300 } },
      ]);
    });

    it('o rótulo do que foi clicado vai para a auditoria (detalhes e descrição), limpo e sem ir ao console', async () => {
      const { gw, sessoes, emitidos, auditoria } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4, rotulo: 'Salvar\r\n  morador' })).resolves.toEqual({ ok: true });
      const reg = auditoria.registrar.mock.calls[0][0];
      expect(reg.detalhes).toEqual({ sessao: 1, evento: 'comando', tipo: 'clicar', alvo: 4, rotulo: 'Salvar morador' });
      expect(reg.descricao).toBe('Suporte da Prestare (Ana) clicou em «Salvar morador» na tela do console');
      expect(emitidos[0].dados).toEqual({ sid: 1, tipo: 'clicar', alvo: 4 });
    });

    it('rótulo inválido (não texto, vazio ou maior que 80) é ignorado; o comando segue', async () => {
      const { gw, sessoes, auditoria } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      for (const rotulo of [42, '   ', 'x'.repeat(81), { a: 1 }]) {
        await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4, rotulo })).resolves.toEqual({ ok: true });
      }
      for (const [reg] of auditoria.registrar.mock.calls) {
        expect(reg.detalhes).toEqual({ sessao: 1, evento: 'comando', tipo: 'clicar', alvo: 4 });
        expect(reg.descricao).toBe('Suporte da Prestare (Ana) clicou na tela do console');
      }
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4, rotulo: 'y'.repeat(80) })).resolves.toEqual({ ok: true });
      expect(auditoria.registrar.mock.calls.at(-1)[0].detalhes.rotulo).toBe('y'.repeat(80));
    });

    it('digitar com rótulo: descrição diz o campo, nunca o valor', async () => {
      const { gw, sessoes, auditoria } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      await gw.telaComando(ana, { sid: 1, tipo: 'digitar', alvo: 30, valor: 'segredo123', rotulo: 'Nome do visitante' });
      const reg = auditoria.registrar.mock.calls[0][0];
      expect(reg.descricao).toBe('Suporte da Prestare (Ana) digitou no campo «Nome do visitante» na tela do console');
      expect(JSON.stringify(reg)).not.toContain('segredo123');
    });

    it('outra operadora, console, tipo ou alvo inválido → recusado', async () => {
      const { gw, sessoes, emitidos, auditoria } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const bia = await conectar(gw, tokenBia);
      const ana = await conectar(gw, tokenAna);
      const cons = await conectar(gw, tokenPorteiro, 'sock-a');
      await expect(gw.telaComando(bia, { sid: 1, tipo: 'clicar', alvo: 4 })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(cons, { sid: 1, tipo: 'clicar', alvo: 4 })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'navegar', alvo: 4 })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: -1 })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: '4' })).resolves.toMatchObject({ ok: false });
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'digitar', alvo: 4, valor: 'x'.repeat(5_001) })).resolves.toMatchObject({ ok: false });
      expect(emitidos).toEqual([]);
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    it('controle desligado agora (outra réplica) vale na hora: o comando relê a sessão', async () => {
      const { gw, sessoes } = montar();
      sessoes.set(1, sessao({ controle: true }));
      const ana = await conectar(gw, tokenAna);
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4 })).resolves.toEqual({ ok: true });
      sessoes.get(1)!.controle = false;
      await expect(gw.telaComando(ana, { sid: 1, tipo: 'clicar', alvo: 4 })).resolves.toMatchObject({ ok: false });
    });
  });

  describe('tela:estado (transições do serviço)', () => {
    it('vai para a sala da sessão e para o console alvo; encerrada esvazia a sala', async () => {
      const { gw, transicoes, emitidos, saidas, servico } = montar();
      expect(servico.definirPresenca).toHaveBeenCalledWith((gw as any).tela);
      transicoes.next({ sid: 1, idCondominio: 3, alvoSocketId: 'sock-a', status: 'ativa', controle: true, operadora: 'Ana' });
      expect(emitidos).toEqual([
        { para: [salaTela(1), 'sock-a'], evento: 'tela:estado', dados: { sid: 1, status: 'ativa', controle: true, operadora: 'Ana' } },
      ]);
      expect(saidas).toEqual([]);
      transicoes.next({ sid: 1, idCondominio: 3, alvoSocketId: 'sock-a', status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'teto de 60 min' });
      expect(emitidos[1]).toEqual({
        para: [salaTela(1), 'sock-a'], evento: 'tela:estado', dados: { sid: 1, status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'teto de 60 min' },
      });
      expect(saidas).toEqual([`${salaTela(1)}>${salaTela(1)}`]);
    });
  });

  describe('presença dos consoles', () => {
    it('só aparece depois do console:onde, com tipo e id do JWT; rota sem query', async () => {
      const { gw } = montar();
      const s = await conectar(gw, tokenPorteiro, 'sock-a', null);
      await expect((gw as any).tela.listar(3)).resolves.toEqual([]);
      await expect(gw.consoleOnde(s, { rota: '/portaria/visitantes?cpf=123#x' })).resolves.toEqual({ ok: true });
      const lista = await (gw as any).tela.listar(3);
      expect(lista).toEqual([
        { socketId: 'sock-a', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos', rota: '/portaria/visitantes', desde: expect.any(String) },
      ]);
      await gw.consoleOnde(s, { rota: '/encomendas' });
      const depois = await (gw as any).tela.listar(3);
      expect(depois[0]).toMatchObject({ rota: '/encomendas', desde: lista[0].desde });
      await expect((gw as any).tela.existe(3, 'sock-a')).resolves.toBe(true);
      await expect((gw as any).tela.existe(4, 'sock-a')).resolves.toBe(false);
      await expect((gw as any).tela.listar(4)).resolves.toEqual([]);
    });

    it('síndico aparece como sindico com o Users.id; CRM e operador da central não têm console', async () => {
      const { gw } = montar();
      await conectar(gw, tokenSindico, 'sock-s');
      const ana = await conectar(gw, tokenAna);
      await expect(gw.consoleOnde(ana, { rota: '/x' })).resolves.toEqual({ ok: false });
      await expect((gw as any).tela.listar(3)).resolves.toEqual([expect.objectContaining({ socketId: 'sock-s', tipo: 'sindico', id: 9, nome: 'Marta' })]);
    });

    it('desconectar tira o console da presença', async () => {
      const { gw } = montar();
      const s = await conectar(gw, tokenPorteiro, 'sock-a');
      await gw.handleDisconnect(s);
      await expect((gw as any).tela.listar(3)).resolves.toEqual([]);
    });

    it('com Redis: grava por condomínio com validade e junta os consoles das outras réplicas', async () => {
      const { gw } = montar();
      const hash: Record<string, string> = {
        'sock-remoto': JSON.stringify({ socketId: 'sock-remoto', idCondominio: 3, tipo: 'sindico', id: 9, nome: 'Marta', rota: '/painel', desde: '2026-12-16T10:00:00.000Z', expira: Date.now() + 10_000 }),
        'sock-velho': JSON.stringify({ socketId: 'sock-velho', idCondominio: 3, tipo: 'sindico', id: 9, nome: 'Marta', rota: '/', desde: '2026-12-16T09:00:00.000Z', expira: Date.now() - 1 }),
      };
      const redis: any = {
        isReady: true,
        hSet: jest.fn(async (k: string, f: string, v: string) => { hash[f] = v; return 1; }),
        hGetAll: jest.fn(async () => ({ ...hash })),
        hDel: jest.fn(async () => 1),
        pExpire: jest.fn(async () => 1),
      };
      (gw as any).tela.usarRedis(redis);
      await conectar(gw, tokenPorteiro, 'sock-a');
      expect(redis.hSet).toHaveBeenCalledWith(chaveConsoles(3), 'sock-a', expect.any(String));
      expect(JSON.parse(redis.hSet.mock.calls[0][2])).toMatchObject({ socketId: 'sock-a', tipo: 'funcionario_portaria', id: 5, expira: expect.any(Number) });
      expect(redis.pExpire).toHaveBeenCalledWith(chaveConsoles(3), 2 * CONSOLE_TTL_MS);
      const lista = await (gw as any).tela.listar(3);
      expect(lista.map((c: any) => c.socketId).sort()).toEqual(['sock-a', 'sock-remoto']);
      expect(lista.find((c: any) => c.socketId === 'sock-remoto')).not.toHaveProperty('expira');
      expect(redis.hDel).toHaveBeenCalledWith(chaveConsoles(3), ['sock-velho']);
      await expect((gw as any).tela.existe(3, 'sock-remoto')).resolves.toBe(true);
    });

    it('Redis fora do ar: vale só a presença local', async () => {
      const { gw } = montar();
      const redis: any = { isReady: false, hSet: jest.fn(), hGetAll: jest.fn(), hDel: jest.fn(), pExpire: jest.fn() };
      (gw as any).tela.usarRedis(redis);
      await conectar(gw, tokenPorteiro, 'sock-a');
      await expect((gw as any).tela.listar(3)).resolves.toEqual([expect.objectContaining({ socketId: 'sock-a' })]);
      expect(redis.hGetAll).not.toHaveBeenCalled();
    });
  });

  describe('desconexão do console alvo e graça de 30 s', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('sem volta em 30 s, o serviço encerra com servidor/console_fechou', async () => {
      const { gw, sessoes, servico } = montar();
      sessoes.set(1, sessao());
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await gw.handleDisconnect(alvo);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS - 1_000);
      expect(servico.encerrar).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(servico.encerrar).toHaveBeenCalledWith(1, 'servidor', MOTIVO_CONSOLE_FECHOU);
      expect(MOTIVO_CONSOLE_FECHOU).toBe('console_fechou');
    });

    it('a pedida também encerra quando o console some', async () => {
      const { gw, sessoes, servico } = montar();
      sessoes.set(1, sessao({ status: 'pedida', operador_id: null, operador_nome: null }));
      const alvo = await conectar(gw, tokenPorteiro, 'sock-a');
      await gw.handleDisconnect(alvo);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS);
      expect(servico.encerrar).toHaveBeenCalledWith(1, 'servidor', MOTIVO_CONSOLE_FECHOU);
    });

    it('o console volta (F5) dentro da graça com tela:retomar: a sessão passa para o socket novo e não encerra', async () => {
      const { gw, sessoes, servico, emitidos } = montar();
      sessoes.set(1, sessao());
      const velho = await conectar(gw, tokenPorteiro, 'sock-a');
      await gw.handleDisconnect(velho);
      const novo = await conectar(gw, tokenPorteiro, 'sock-a2');
      await expect(gw.telaRetomar(novo, { sid: 1 })).resolves.toMatchObject({ ok: true, estado: { sid: 1, status: 'ativa' } });
      expect(servico.trocarSocket).toHaveBeenCalledWith(1, 'sock-a', 'sock-a2');
      expect(novo.emit).toHaveBeenCalledWith('tela:estado', expect.objectContaining({ sid: 1, status: 'ativa' }));
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
      expect(servico.encerrar).not.toHaveBeenCalled();
      // O socket novo agora é o alvo: o lote dele passa.
      await expect(gw.telaEventos(novo, { sid: 1, lote: [] })).resolves.toEqual({ ok: true });
      expect(emitidos.some((e) => e.evento === 'tela:eventos')).toBe(true);
    });

    it('retomar: outra pessoa, outro condomínio, sem console:onde ou com o socket antigo ainda aberto → recusado', async () => {
      const { gw, sessoes, servico } = montar();
      sessoes.set(1, sessao());
      const velho = await conectar(gw, tokenPorteiro, 'sock-a');
      const outro = await conectar(gw, tokenOutroPorteiro, 'sock-b');
      await expect(gw.telaRetomar(outro, { sid: 1 })).resolves.toMatchObject({ ok: false });
      // Socket antigo ainda aberto (outra aba): não rouba a sessão.
      const aba = await conectar(gw, tokenPorteiro, 'sock-c');
      await expect(gw.telaRetomar(aba, { sid: 1 })).resolves.toMatchObject({ ok: false });
      await gw.handleDisconnect(velho);
      const semOnde = await conectar(gw, tokenPorteiro, 'sock-d', null);
      await expect(gw.telaRetomar(semOnde, { sid: 1 })).resolves.toMatchObject({ ok: false });
      const fora = await conectar(gw, tokenPorteiroOutroCond, 'sock-e');
      await expect(gw.telaRetomar(fora, { sid: 1 })).resolves.toMatchObject({ ok: false });
      expect(servico.trocarSocket).not.toHaveBeenCalled();
    });

    it('socket de console que nunca mandou console:onde desconecta sem consultar a sessão', async () => {
      const { gw, servico } = montar();
      const s = await conectar(gw, tokenPorteiro, 'sock-y', null);
      await gw.handleDisconnect(s);
      expect(servico.atualDoConsole).not.toHaveBeenCalled();
    });

    it('console que não é alvo de sessão nenhuma desconecta sem agendar nada', async () => {
      const { gw, servico } = montar();
      const s = await conectar(gw, tokenPorteiro, 'sock-z');
      await gw.handleDisconnect(s);
      await jest.advanceTimersByTimeAsync(GRACA_CONSOLE_MS * 2);
      expect(servico.encerrar).not.toHaveBeenCalled();
    });
  });
});
