import { ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import {
  ConsoleAberto,
  MOTIVO_CHAVE_DESLIGADA,
  PRESENCA_VAZIA,
  SuporteTelaService,
  TEXTO_COMECOU,
  TEXTO_ENCERRADA,
  TransicaoTela,
} from './suporte-tela.service';
import {
  MOTIVO_PC_ATENDIDO,
  MOTIVO_PC_BLOQUEADA,
  MOTIVO_PC_ENCERROU,
  MOTIVO_PC_NAO_RESPONDEU,
  TEXTO_PC_COMECOU,
  TEXTO_PC_NAO_LIBERADA,
  MOTIVO_PC_CAIU,
  PC_DESCONECTADO_MS,
  CODIGO_ACESSO_DIRETO_DESLIGADO,
  CODIGO_PC_NAO_LIBERADA,
  chavePcPendente,
  hashTokenPc,
  REENTREGA_PC_MIN_MS,
} from './tela-pc';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const MIN = 60_000;

/** Casa um `where` simples do Prisma (igualdade e `{ in: [...] }`) com a linha. */
function casa(linha: any, where: any = {}): boolean {
  return Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && Array.isArray(v.in)) return v.in.includes(linha[k]);
    return linha[k] === v;
  });
}

/** Prisma falso em memória: só o que o serviço usa de suporte_Telas e Condominios. */
function montar(opcoes: { acessoDireto?: number; pcLiberada?: number; consoles?: ConsoleAberto[]; semCondominio?: boolean } = {}) {
  const telas: any[] = [];
  let proximo = 1;
  const condominio = { id: 3, tela_acesso_direto: opcoes.acessoDireto ?? 1, tela_pc_liberada: opcoes.pcLiberada ?? 1 };
  const suporte_Telas = {
    findFirst: jest.fn(async ({ where }: any) => telas.find((t) => casa(t, where)) ?? null),
    findMany: jest.fn(async ({ where }: any = {}) => telas.filter((t) => casa(t, where))),
    create: jest.fn(async ({ data }: any) => {
      const linha = {
        id: proximo++, forma: 'console', id_conversa: null, alvo_id: null, operador_id: null, operador_nome: null,
        status: 'pedida', controle: 0, criada_em: new Date(), inicio: null, teto_em: null, fim: null,
        encerrada_por: null, motivo_fim: null, ...data,
      };
      telas.push(linha);
      return { ...linha };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const alvo = telas.filter((t) => casa(t, where));
      alvo.forEach((t) => Object.assign(t, data));
      return { count: alvo.length };
    }),
  };
  const condominios = {
    findFirst: jest.fn(async ({ where }: any) => (opcoes.semCondominio || where.id !== condominio.id ? null : { ...condominio })),
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (opcoes.semCondominio || where.id !== condominio.id) return { count: 0 };
      Object.assign(condominio, data);
      return { count: 1 };
    }),
  };
  const prisma: any = { suporte_Telas, condominios };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const conversa = { id: 40, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5 };
  const conversas: any = {
    porId: jest.fn(async (id: number) => (id === 40 ? { ...conversa } : id === 41 ? { ...conversa, id: 41, id_condominio: 8 } : null)),
    gravarSistema: jest.fn(async () => ({ id: 1 })),
    avisarConsole: jest.fn(),
  };
  const consoles: ConsoleAberto[] = opcoes.consoles ?? [
    { socketId: 'sock-porteiro', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos', rota: '/portaria', desde: AGORA.toISOString() },
    { socketId: 'sock-sindico', tipo: 'sindico', id: 9, nome: 'Marta', rota: '/painel', desde: AGORA.toISOString() },
  ];
  const presenca = {
    listar: jest.fn(async (id: number) => (id === 3 ? consoles : [])),
    existe: jest.fn(async (id: number, s: string) => id === 3 && consoles.some((c) => c.socketId === s)),
  };
  const servico = new SuporteTelaService(prisma, auditoria, conversas, presenca);
  const transicoes: TransicaoTela[] = [];
  servico.transicoes$.subscribe((t) => transicoes.push(t));
  return { telas, condominio, prisma, auditoria, conversas, presenca, servico, transicoes };
}

const porteiro = { tipo: 'funcionario_portaria' as const, id: 5, nome: 'Carlos' };
const ana = { id: 7, nome: 'Ana' };
const bia = { id: 8, nome: 'Bia' };

describe('SuporteTelaService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('presença padrão (antes do gateway): nenhum console e nenhum socket', async () => {
    await expect(PRESENCA_VAZIA.listar(3)).resolves.toEqual([]);
    await expect(PRESENCA_VAZIA.existe(3, 'x')).resolves.toBe(false);
  });

  describe('pedirPeloConsole', () => {
    it('cria a sessão pedida no próprio console, emite e audita', async () => {
      const { servico, transicoes, auditoria, telas } = montar();
      const s = await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
      expect(s).toMatchObject({
        id: 1, id_condominio: 3, status: 'pedida', origem: 'porteiro', forma: 'console', controle: false,
        alvo_tipo: 'funcionario_portaria', alvo_id: 5, alvo_nome: 'Carlos', alvo_socket: 'sock-porteiro', id_conversa: 40,
      });
      expect(telas).toHaveLength(1);
      expect(transicoes).toEqual([
        { sid: 1, idCondominio: 3, alvoSocketId: 'sock-porteiro', status: 'pedida', controle: false, operadora: null, forma: 'console' },
      ]);
      expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({
        id_condominio: 3, acao: 'SUPORTE_REMOTO', modulo: 'suporte-tela', entidade_id: 1,
        autor_id: 5, autor_tipo: 'funcionario_portaria',
      });
    });

    it('segundo pedido do mesmo console devolve a sessão aberta (uma por console)', async () => {
      const { servico, telas, transicoes } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      const s = await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      expect(s.id).toBe(1);
      expect(telas).toHaveLength(1);
      expect(transicoes).toHaveLength(1);
    });

    it('socket que não está aberto, de outro condomínio ou de outra pessoa → 404', async () => {
      const { servico } = montar();
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-nada')).rejects.toBeInstanceOf(NotFoundException);
      await expect(servico.pedirPeloConsole(4, porteiro, 'sock-porteiro')).rejects.toBeInstanceOf(NotFoundException);
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-sindico')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('conversa de outro condomínio ou de outra pessoa → 404', async () => {
      const { servico } = montar();
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 41)).rejects.toBeInstanceOf(NotFoundException);
      await expect(servico.pedirPeloConsole(3, { tipo: 'sindico', id: 9, nome: 'Marta' }, 'sock-sindico', 40)).rejects.toBeInstanceOf(NotFoundException);
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 99)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('com a chave desligada o porteiro continua podendo pedir', async () => {
      const { servico } = montar({ acessoDireto: 0 });
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-porteiro')).resolves.toMatchObject({ status: 'pedida' });
    });
  });

  describe('abrirVisor', () => {
    it('pedida → ativa com a operadora, teto de 60 min, mensagem de sistema no chat', async () => {
      const { servico, transicoes, conversas, auditoria } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
      const s = await servico.abrirVisor(1, ana);
      expect(s).toMatchObject({ status: 'ativa', operador_id: 7, operador_nome: 'Ana', controle: false });
      expect(s.inicio).toEqual(AGORA);
      expect(s.teto_em).toEqual(new Date(AGORA.getTime() + 60 * MIN));
      expect(transicoes[1]).toEqual({ sid: 1, idCondominio: 3, alvoSocketId: 'sock-porteiro', status: 'ativa', controle: false, operadora: 'Ana', forma: 'console' });
      expect(conversas.gravarSistema).toHaveBeenCalledWith(40, TEXTO_COMECOU);
      expect(conversas.avisarConsole).toHaveBeenCalled();
      expect(auditoria.registrar.mock.calls[1][0]).toMatchObject({ autor_id: 7, autor_tipo: 'crm_admin', modulo: 'suporte-tela' });
    });

    it('a mesma operadora reabre o visor (F5) sem nova transição', async () => {
      const { servico, transicoes } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.abrirVisor(1, ana);
      await expect(servico.abrirVisor(1, ana)).resolves.toMatchObject({ status: 'ativa' });
      expect(transicoes).toHaveLength(2);
    });

    it('outra operadora numa sessão ativa de outra pessoa → 409', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.abrirVisor(1, ana);
      await expect(servico.abrirVisor(1, bia)).rejects.toBeInstanceOf(ConflictException);
    });

    it('sessão encerrada → 409; inexistente → 404', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.encerrar(1, 'porteiro', 'encerrada pela portaria');
      await expect(servico.abrirVisor(1, ana)).rejects.toBeInstanceOf(ConflictException);
      await expect(servico.abrirVisor(99, ana)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('iniciarPelaPrestare', () => {
    it('cria a sessão já ativa, origem prestare', async () => {
      const { servico, transicoes, auditoria } = montar();
      const s = await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro');
      expect(s).toMatchObject({ status: 'ativa', origem: 'prestare', operador_id: 7, operador_nome: 'Ana', alvo_id: 5, alvo_nome: 'Carlos' });
      expect(transicoes).toEqual([{ sid: 1, idCondominio: 3, alvoSocketId: 'sock-porteiro', status: 'ativa', controle: false, operadora: 'Ana', forma: 'console' }]);
      expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    });

    it('chave do síndico desligada → 403 com a mensagem; nada é criado', async () => {
      const { servico, telas } = montar({ acessoDireto: 0 });
      const erro: any = await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro').catch((e) => e);
      expect(erro).toBeInstanceOf(ForbiddenException);
      expect(erro.message).toBe('o síndico desligou o acesso direto');
      expect(telas).toHaveLength(0);
    });

    it('chave desligada mas o porteiro pediu: entra na sessão pedida', async () => {
      const { servico, telas } = montar({ acessoDireto: 0 });
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await expect(servico.iniciarPelaPrestare(3, ana, 'sock-porteiro')).resolves.toMatchObject({ id: 1, status: 'ativa', origem: 'porteiro' });
      expect(telas).toHaveLength(1);
    });

    it('console já com sessão ativa de outra operadora → 409; da mesma → devolve a sessão', async () => {
      const { servico } = montar();
      await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro');
      await expect(servico.iniciarPelaPrestare(3, bia, 'sock-porteiro')).rejects.toBeInstanceOf(ConflictException);
      await expect(servico.iniciarPelaPrestare(3, ana, 'sock-porteiro')).resolves.toMatchObject({ id: 1 });
    });

    it('condomínio inexistente, console fechado ou conversa de outro condomínio → 404', async () => {
      await expect(montar({ semCondominio: true }).servico.iniciarPelaPrestare(3, ana, 'sock-porteiro')).rejects.toBeInstanceOf(NotFoundException);
      const { servico } = montar();
      await expect(servico.iniciarPelaPrestare(3, ana, 'sock-nada')).rejects.toBeInstanceOf(NotFoundException);
      await expect(servico.iniciarPelaPrestare(3, ana, 'sock-porteiro', 41)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('o síndico desliga a chave entre a 1ª leitura e o create: relida dentro do lock → 403, nada criado', async () => {
      const { servico, telas, condominio, prisma } = montar();
      const original = prisma.condominios.findFirst.getMockImplementation();
      prisma.condominios.findFirst.mockImplementation(async (args: any) => {
        const r = await original(args);
        condominio.tela_acesso_direto = 0; // desligou logo depois da 1ª leitura
        return r;
      });
      const erro: any = await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro').catch((e) => e);
      expect(erro).toBeInstanceOf(ForbiddenException);
      expect(erro.message).toBe('o síndico desligou o acesso direto');
      expect(telas).toHaveLength(0);
      expect(prisma.condominios.findFirst).toHaveBeenCalledTimes(2);
    });

    it('conversa aberta por outra pessoa (não o console alvo): a sessão nasce sem conversa', async () => {
      const { servico, conversas } = montar();
      // A conversa 40 é do porteiro 5; o alvo aqui é o console do síndico 9.
      const s = await servico.iniciarPelaPrestare(3, ana, 'sock-sindico', 40);
      expect(s.id_conversa).toBeNull();
      expect(conversas.gravarSistema).not.toHaveBeenCalled();
    });

    it('conversa aberta pelo próprio console alvo: a sessão fica com a conversa', async () => {
      const { servico, conversas } = montar();
      const s = await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro', 40);
      expect(s.id_conversa).toBe(40);
      expect(conversas.gravarSistema).toHaveBeenCalledWith(40, TEXTO_COMECOU);
    });
  });

  describe('encerrar', () => {
    it('encerra, emite com motivo, audita e avisa o chat; a segunda vez não faz nada', async () => {
      const { servico, transicoes, conversas, auditoria } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
      await servico.abrirVisor(1, ana);
      const s = await servico.encerrar(1, 'porteiro', 'encerrada pela portaria', porteiro);
      expect(s).toMatchObject({ status: 'encerrada', encerrada_por: 'porteiro', motivo_fim: 'encerrada pela portaria' });
      expect(s.fim).toEqual(AGORA);
      expect(transicoes[2]).toEqual({
        sid: 1, idCondominio: 3, alvoSocketId: 'sock-porteiro', status: 'encerrada', controle: false, operadora: 'Ana', forma: 'console', motivo: 'encerrada pela portaria',
      });
      expect(conversas.gravarSistema).toHaveBeenLastCalledWith(40, TEXTO_ENCERRADA);
      const nAuditorias = auditoria.registrar.mock.calls.length;
      await expect(servico.encerrar(1, 'operadora', 'de novo', ana)).resolves.toMatchObject({ status: 'encerrada', encerrada_por: 'porteiro' });
      expect(transicoes).toHaveLength(3);
      expect(auditoria.registrar.mock.calls.length).toBe(nAuditorias);
    });

    it('depois de encerrar o console pode pedir de novo (nova sessão)', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.encerrar(1, 'porteiro', 'x');
      await expect(servico.pedirPeloConsole(3, porteiro, 'sock-porteiro')).resolves.toMatchObject({ id: 2, status: 'pedida' });
    });

    it('sessão inexistente → 404', async () => {
      await expect(montar().servico.encerrar(9, 'operadora', 'x', ana)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('encerrarPelaOperadora (CRM: só a dona da sessão)', () => {
    it('a dona encerra (por operadora, motivo do suporte)', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.abrirVisor(1, ana);
      await expect(servico.encerrarPelaOperadora(1, ana)).resolves.toMatchObject({ status: 'encerrada', encerrada_por: 'operadora' });
    });

    it('outra operadora → 409 e a sessão segue ativa', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.abrirVisor(1, ana);
      await expect(servico.encerrarPelaOperadora(1, bia)).rejects.toBeInstanceOf(ConflictException);
      expect((await servico.porId(1))!.status).toBe('ativa');
    });

    it('pedida sem operadora: qualquer operadora encerra', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await expect(servico.encerrarPelaOperadora(1, bia)).resolves.toMatchObject({ status: 'encerrada', encerrada_por: 'operadora' });
    });

    it('a pedida virou de outra operadora no meio do caminho → 409, sem encerrar', async () => {
      const { servico, prisma, telas } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      // Ana abre o visor entre a leitura de Bia e o update condicional.
      const original = prisma.suporte_Telas.findFirst.getMockImplementation();
      prisma.suporte_Telas.findFirst.mockImplementationOnce(async (a: any) => {
        const r = await original(a);
        Object.assign(telas[0], { status: 'ativa', operador_id: 7, operador_nome: 'Ana' });
        return r;
      });
      await expect(servico.encerrarPelaOperadora(1, bia)).rejects.toBeInstanceOf(ConflictException);
      expect(telas[0].status).toBe('ativa');
    });

    it('já encerrada devolve como está; inexistente → 404', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await servico.encerrar(1, 'porteiro', 'x');
      await expect(servico.encerrarPelaOperadora(1, bia)).resolves.toMatchObject({ status: 'encerrada', encerrada_por: 'porteiro' });
      await expect(servico.encerrarPelaOperadora(9, bia)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('trocarSocket (F5/reconexão do console)', () => {
    it('move a sessão aberta do socket antigo para o novo', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await expect(servico.trocarSocket(1, 'sock-porteiro', 'sock-novo')).resolves.toMatchObject({ alvo_socket: 'sock-novo' });
      await expect(servico.atualDoConsole(3, 'sock-novo')).resolves.toMatchObject({ id: 1 });
    });

    it('socket antigo que não confere ou sessão encerrada → null', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await expect(servico.trocarSocket(1, 'outro', 'sock-novo')).resolves.toBeNull();
      await servico.encerrar(1, 'porteiro', 'x');
      await expect(servico.trocarSocket(1, 'sock-porteiro', 'sock-novo')).resolves.toBeNull();
    });
  });

  describe('sinal, controle e continuar (só a operadora da sessão ativa)', () => {
    async function ativa() {
      const m = montar();
      await m.servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await m.servico.abrirVisor(1, ana);
      return m;
    }

    it('ligarControle liga e desliga, emite e audita; repetir não emite', async () => {
      const { servico, transicoes, auditoria } = await ativa();
      await expect(servico.ligarControle(1, ana, true)).resolves.toMatchObject({ controle: true });
      expect(transicoes[2]).toMatchObject({ status: 'ativa', controle: true, operadora: 'Ana', forma: 'console' });
      expect(auditoria.registrar.mock.calls.at(-1)[0].descricao).toMatch(/ligou o controle/);
      await servico.ligarControle(1, ana, true);
      expect(transicoes).toHaveLength(3);
      await expect(servico.ligarControle(1, ana, false)).resolves.toMatchObject({ controle: false });
      expect(transicoes[3]).toMatchObject({ controle: false });
      expect(auditoria.registrar.mock.calls.at(-1)[0].descricao).toMatch(/desligou o controle/);
    });

    it('outra operadora → 409 em sinal, controle e continuar', async () => {
      const { servico } = await ativa();
      await expect(servico.sinal(1, bia)).rejects.toBeInstanceOf(ConflictException);
      await expect(servico.ligarControle(1, bia, true)).rejects.toBeInstanceOf(ConflictException);
      await expect(servico.continuar(1, bia)).rejects.toBeInstanceOf(ConflictException);
    });

    it('sessão ainda pedida → 409 (abrir o visor antes)', async () => {
      const { servico } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      await expect(servico.ligarControle(1, ana, true)).rejects.toBeInstanceOf(ConflictException);
    });

    it('continuar renova o teto em 60 min a partir de agora', async () => {
      const { servico } = await ativa();
      jest.setSystemTime(new Date(AGORA.getTime() + 50 * MIN));
      const s = await servico.continuar(1, ana);
      expect(s.teto_em).toEqual(new Date(AGORA.getTime() + 110 * MIN));
    });
  });

  describe('tick', () => {
    it('pedida sem resposta há mais de 15 min expira', async () => {
      const { servico, transicoes } = montar();
      await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
      jest.setSystemTime(new Date(AGORA.getTime() + 14 * MIN));
      await servico.tick();
      expect((await servico.porId(1))!.status).toBe('pedida');
      jest.setSystemTime(new Date(AGORA.getTime() + 16 * MIN));
      await servico.tick();
      const s = (await servico.porId(1))!;
      expect(s).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor' });
      expect(transicoes.at(-1)).toMatchObject({ status: 'encerrada', motivo: s.motivo_fim });
    });

    it('ativa sem sinal do visor há 10 min encerra; com sinal recente continua', async () => {
      const { servico } = montar();
      await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro');
      jest.setSystemTime(new Date(AGORA.getTime() + 8 * MIN));
      await servico.sinal(1, ana);
      jest.setSystemTime(new Date(AGORA.getTime() + 17 * MIN));
      await servico.tick();
      expect((await servico.porId(1))!.status).toBe('ativa');
      jest.setSystemTime(new Date(AGORA.getTime() + 19 * MIN));
      await servico.tick();
      expect((await servico.porId(1))!).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor' });
    });

    it('ativa acima do teto encerra mesmo com sinal', async () => {
      const { servico } = montar();
      await servico.iniciarPelaPrestare(3, ana, 'sock-porteiro');
      for (let m = 5; m <= 60; m += 5) {
        jest.setSystemTime(new Date(AGORA.getTime() + m * MIN));
        await servico.sinal(1, ana);
      }
      await servico.tick();
      expect((await servico.porId(1))!.status).toBe('ativa');
      jest.setSystemTime(new Date(AGORA.getTime() + 61 * MIN));
      await servico.sinal(1, ana).catch(() => undefined);
      await servico.tick();
      expect((await servico.porId(1))!).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor' });
    });
  });

  describe('chave do síndico', () => {
    const sindico = { tipo: 'sindico' as const, id: 9, nome: 'Marta' };

    it('desligar grava, audita e encerra só as sessões abertas de origem prestare', async () => {
      const { servico, condominio, auditoria, telas } = montar({
        consoles: [
          { socketId: 'a', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' },
          { socketId: 'b', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' },
        ],
      });
      await servico.iniciarPelaPrestare(3, ana, 'a');
      await servico.pedirPeloConsole(3, porteiro, 'b');
      await servico.abrirVisor(2, bia);
      const r = await servico.definirAcessoDireto(3, false, sindico);
      expect(r).toEqual({ acesso_direto: false });
      expect(condominio.tela_acesso_direto).toBe(0);
      expect(telas[0]).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor', motivo_fim: MOTIVO_CHAVE_DESLIGADA });
      expect(telas[1].status).toBe('ativa');
      expect(auditoria.registrar.mock.calls.some((c: any) => /desligou/.test(c[0].descricao) && c[0].autor_tipo === 'user')).toBe(true);
      await expect(servico.acessoDireto(3)).resolves.toBe(false);
    });

    it('ligar de novo grava 1; condomínio inexistente → 404', async () => {
      const { servico, condominio } = montar({ acessoDireto: 0 });
      await expect(servico.definirAcessoDireto(3, true, sindico)).resolves.toEqual({ acesso_direto: true });
      expect(condominio.tela_acesso_direto).toBe(1);
      await expect(servico.definirAcessoDireto(4, true, sindico)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('listarAbertas devolve pedidas e ativas do condomínio', async () => {
    const { servico } = montar({
      consoles: [
        { socketId: 'a', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' },
        { socketId: 'b', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' },
        { socketId: 'c', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' },
      ],
    });
    await servico.pedirPeloConsole(3, porteiro, 'a');
    await servico.iniciarPelaPrestare(3, ana, 'b');
    await servico.pedirPeloConsole(3, porteiro, 'c');
    await servico.encerrar(3, 'porteiro', 'x');
    const l = await servico.listarAbertas(3);
    expect(l.map((s) => [s.id, s.status])).toEqual([[1, 'pedida'], [2, 'ativa']]);
  });

  describe('tela inteira do computador (forma B)', () => {
    const alvoPc = { sessao: 2, maquina: 'PORTARIA', usuario: 'porteiro' };
    /** Memória do EstadoCompartilhado (sem banco nos testes). */
    const memoria = (servico: SuporteTelaService): Map<string, { valor: string; expiraEm: number }> => (servico as any).estado.memoria;

    describe('iniciarPc', () => {
      it('chave ligada: cria a sessão ativa de PC, põe o início na fila do poll, emite com forma pc e audita', async () => {
        const { servico, transicoes, auditoria, telas } = montar();
        const s = await servico.iniciarPc(3, ana, alvoPc);
        expect(s).toMatchObject({
          id: 1, forma: 'pc', origem: 'prestare', status: 'ativa', alvo_tipo: 'pc', alvo_id: 2,
          alvo_socket: 'pc:portaria:2', alvo_nome: 'PORTARIA (porteiro)', operador_id: 7, operador_nome: 'Ana', controle: false,
        });
        expect(s.inicio).toEqual(AGORA);
        expect(s.teto_em).toEqual(new Date(AGORA.getTime() + 60 * MIN));
        expect(telas).toHaveLength(1);
        expect(transicoes).toEqual([
          { sid: 1, idCondominio: 3, alvoSocketId: 'pc:portaria:2', status: 'ativa', controle: false, operadora: 'Ana', forma: 'pc' },
        ]);
        expect(auditoria.registrar).toHaveBeenCalledTimes(1);
        expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({
          acao: 'SUPORTE_REMOTO', modulo: 'suporte-tela', autor_tipo: 'crm_admin', autor_id: 7, entidade_id: 1,
          descricao: 'Suporte da Prestare (Ana) entrou na tela inteira do computador PORTARIA (porteiro)',
        });
        expect(JSON.parse(memoria(servico).get(chavePcPendente(3))!.valor)).toEqual([1]);
      });

      it('chave do síndico desligada e sem pedido do porteiro → 403; nada criado', async () => {
        const { servico, telas } = montar({ acessoDireto: 0 });
        const erro: any = await servico.iniciarPc(3, ana, alvoPc).catch((e) => e);
        expect(erro).toBeInstanceOf(ForbiddenException);
        expect(erro.message).toBe(MOTIVO_CHAVE_DESLIGADA);
        // código estável para o CRM (o texto pode mudar)
        expect(erro.getResponse()).toMatchObject({ codigo: CODIGO_ACESSO_DIRETO_DESLIGADO, message: MOTIVO_CHAVE_DESLIGADA });
        expect(telas).toHaveLength(0);
      });

      it('com o pedido do porteiro: aceita com a chave desligada, herda origem e conversa e encerra o pedido sem aviso duplicado', async () => {
        const { servico, telas, conversas, transicoes } = montar({ acessoDireto: 0 });
        await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
        const s = await servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 });
        expect(s).toMatchObject({ id: 2, forma: 'pc', origem: 'porteiro', id_conversa: 40, status: 'ativa' });
        expect(telas[0]).toMatchObject({ status: 'encerrada', motivo_fim: MOTIVO_PC_ATENDIDO });
        const textos = conversas.gravarSistema.mock.calls.map((c: any) => c[1]);
        expect(textos).toEqual([TEXTO_PC_COMECOU]);
        expect(transicoes.find((t) => t.sid === 1 && t.status === 'encerrada')).toMatchObject({ forma: 'console', motivo: MOTIVO_PC_ATENDIDO });
      });

      it('pedido já ativo da mesma operadora: aceita e o console segue ativo', async () => {
        const { servico, telas } = montar({ acessoDireto: 0 });
        await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
        await servico.abrirVisor(1, ana);
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 })).resolves.toMatchObject({ origem: 'porteiro', id_conversa: 40 });
        expect(telas[0].status).toBe('ativa');
      });

      it('pedido de outro condomínio, encerrado, de PC ou da Prestare → 404', async () => {
        const { servico, telas } = montar({ acessoDireto: 1 });
        await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
        telas[0].id_condominio = 8;
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 })).rejects.toBeInstanceOf(NotFoundException);
        telas[0].id_condominio = 3;
        telas[0].status = 'encerrada';
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 })).rejects.toBeInstanceOf(NotFoundException);
        Object.assign(telas[0], { status: 'pedida', origem: 'prestare' });
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 })).rejects.toBeInstanceOf(NotFoundException);
        Object.assign(telas[0], { origem: 'porteiro', forma: 'pc' });
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 })).rejects.toBeInstanceOf(NotFoundException);
        await expect(servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 99 })).rejects.toBeInstanceOf(NotFoundException);
        expect(telas).toHaveLength(1);
      });

      it('mesma tela já aberta: a mesma operadora recebe a sessão; outra → 409', async () => {
        const { servico, telas, transicoes } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await expect(servico.iniciarPc(3, ana, { ...alvoPc, maquina: 'portaria' })).resolves.toMatchObject({ id: 1 });
        await expect(servico.iniciarPc(3, bia, alvoPc)).rejects.toBeInstanceOf(ConflictException);
        expect(telas).toHaveLength(1);
        expect(transicoes).toHaveLength(1);
        // Outra sessão do Windows no mesmo PC é outro alvo.
        await expect(servico.iniciarPc(3, bia, { ...alvoPc, sessao: 3 })).resolves.toMatchObject({ id: 2, alvo_socket: 'pc:portaria:3' });
      });

      it('sessão já aberta e o ajudante nunca conectou: o início volta à fila do poll (sem esperar o tick de 90 s)', async () => {
        const { servico, auditoria, transicoes, telas } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await expect(servico.pegarIniciosPc(3)).resolves.toHaveLength(1);
        // Reabrir logo em seguida (duplo clique, ajudante ainda subindo): NÃO reentrega — um token novo apagaria o
        // do ajudante que está abrindo a faixa, e ele cairia no handshake.
        await expect(servico.iniciarPc(3, ana, alvoPc)).resolves.toMatchObject({ id: 1 });
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
        // Passado o tempo de o ajudante subir sem nunca conectar: reabrir reentrega.
        telas[0].inicio = new Date(Date.now() - REENTREGA_PC_MIN_MS - 1_000);
        await expect(servico.iniciarPc(3, ana, alvoPc)).resolves.toMatchObject({ id: 1 });
        expect(JSON.parse(memoria(servico).get(chavePcPendente(3))!.valor)).toEqual([1]);
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([expect.objectContaining({ sid: 1, sessao: 2 })]);
        // Reabrir não audita nem emite de novo.
        expect(auditoria.registrar).toHaveBeenCalledTimes(1);
        expect(transicoes).toHaveLength(1);
        // Ajudante já conectou (mesmo que tenha caído depois): não volta à fila.
        await servico.marcarAjudante(1, true, { socket: 'sock-pc' });
        await servico.iniciarPc(3, ana, alvoPc);
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
        await servico.marcarAjudante(1, false, { socket: 'sock-pc' });
        await servico.iniciarPc(3, ana, alvoPc);
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
      });

      it('condomínio não liberado: 403 com e sem pedido do porteiro', async () => {
        const { servico, telas } = montar({ pcLiberada: 0 });
        const erro: any = await servico.iniciarPc(3, ana, alvoPc).catch((e) => e);
        expect(erro).toBeInstanceOf(ForbiddenException);
        expect(erro.message).toBe(TEXTO_PC_NAO_LIBERADA);
        await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro');
        const erro2: any = await servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 }).catch((e) => e);
        expect(erro2).toBeInstanceOf(ForbiddenException);
        expect(erro2.message).toBe(TEXTO_PC_NAO_LIBERADA);
        expect(erro.getResponse()).toMatchObject({ codigo: CODIGO_PC_NAO_LIBERADA });
        expect(erro2.getResponse()).toMatchObject({ codigo: CODIGO_PC_NAO_LIBERADA, statusCode: 403 });
        expect(telas.filter((t) => t.forma === 'pc')).toHaveLength(0);
        expect(telas[0].status).toBe('pedida');
      });

      it('liberação desligada entre a 1ª leitura e o create: relida dentro do lock → 403', async () => {
        const { servico, telas, condominio, prisma } = montar();
        const original = prisma.condominios.findFirst.getMockImplementation();
        prisma.condominios.findFirst.mockImplementationOnce(async (args: any) => {
          const r = await original(args);
          condominio.tela_pc_liberada = 0;
          return r;
        });
        const erro: any = await servico.iniciarPc(3, ana, alvoPc).catch((e) => e);
        expect(erro).toBeInstanceOf(ForbiddenException);
        expect(erro.message).toBe(TEXTO_PC_NAO_LIBERADA);
        expect(telas).toHaveLength(0);
      });

      it('condomínio inexistente ou sessão do Windows inválida → 404', async () => {
        await expect(montar({ semCondominio: true }).servico.iniciarPc(3, ana, alvoPc)).rejects.toBeInstanceOf(NotFoundException);
        const { servico } = montar();
        for (const sessao of [0, -1, 1.5, NaN]) {
          await expect(servico.iniciarPc(3, ana, { ...alvoPc, sessao })).rejects.toBeInstanceOf(NotFoundException);
        }
      });
    });

    describe('token do ajudante (pegarIniciosPc / conectarAjudante)', () => {
      it('entregue uma vez, com o token na hora; o servidor guarda só o hash', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        const inicios = await servico.pegarIniciosPc(3);
        expect(inicios).toEqual([{ sid: 1, sessao: 2, operadora: 'Ana', controle: false, token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) }]);
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
        const token = inicios[0].token;
        const mem = memoria(servico);
        for (const [chave, l] of mem) {
          expect(chave).not.toContain(token);
          expect(l.valor).not.toContain(token);
        }
        expect(mem.has(`suporte-tela:pc-token:${hashTokenPc(token)}`)).toBe(true);
        // Validade: até o teto + 5 min.
        expect(mem.get(`suporte-tela:pc-token:${hashTokenPc(token)}`)!.expiraEm).toBe(AGORA.getTime() + 65 * MIN);
      });

      it('conectar: token certo → sid e condomínio; errado, mal formado ou de sessão encerrada → null', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        const [{ token }] = await servico.pegarIniciosPc(3);
        await expect(servico.conectarAjudante(token)).resolves.toEqual({ sid: 1, idCondominio: 3 });
        await expect(servico.conectarAjudante('A'.repeat(43))).resolves.toBeNull();
        await expect(servico.conectarAjudante('curto')).resolves.toBeNull();
        await expect(servico.conectarAjudante(undefined as any)).resolves.toBeNull();
        await servico.encerrarPelaOperadora(1, ana);
        await expect(servico.conectarAjudante(token)).resolves.toBeNull();
      });

      it('encerrar apaga o token e o marcador', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        const [{ token }] = await servico.pegarIniciosPc(3);
        await servico.marcarAjudante(1, true, { socket: 'sock-pc' });
        await servico.encerrar(1, 'operadora', 'x', ana);
        const chaves = [...memoria(servico).keys()];
        expect(chaves.filter((k) => k.startsWith('suporte-tela:pc-'))).toEqual([]);
        await expect(servico.conectarAjudante(token)).resolves.toBeNull();
      });

      it('sessão encerrada antes do poll não é entregue', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.encerrarPelaOperadora(1, ana);
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
      });

      it('condomínio não liberado: pegarIniciosPc → [] (nem token)', async () => {
        const { servico, condominio } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        condominio.tela_pc_liberada = 0;
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
        expect([...memoria(servico).keys()].some((k) => k.startsWith('suporte-tela:pc-token:'))).toBe(false);
      });

      it('erro ao ler a fila → []', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        jest.spyOn((servico as any).estado, 'obter').mockRejectedValueOnce(new Error('banco fora'));
        await expect(servico.pegarIniciosPc(3)).resolves.toEqual([]);
      });

      it('continuar renova a validade do token', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        const [{ token }] = await servico.pegarIniciosPc(3);
        jest.setSystemTime(new Date(AGORA.getTime() + 50 * MIN));
        await servico.continuar(1, ana);
        expect(memoria(servico).get(`suporte-tela:pc-token:${hashTokenPc(token)}`)!.expiraEm).toBe(AGORA.getTime() + 115 * MIN);
        await expect(servico.conectarAjudante(token)).resolves.toEqual({ sid: 1, idCondominio: 3 });
      });
    });

    describe('marcador do ajudante e tick', () => {
      it('PC que nunca conectou em 90 s é encerrado; o que conectou continua', async () => {
        const { servico, telas } = montar({
          consoles: [{ socketId: 'a', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' }],
        });
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.iniciarPc(3, ana, { ...alvoPc, sessao: 3 });
        await servico.marcarAjudante(2, true, { socket: 'sock-pc' });
        jest.setSystemTime(new Date(AGORA.getTime() + 89_000));
        await servico.tick();
        expect(telas.map((t) => t.status)).toEqual(['ativa', 'ativa']);
        jest.setSystemTime(new Date(AGORA.getTime() + 91_000));
        await servico.tick();
        expect(telas[0]).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor', motivo_fim: MOTIVO_PC_NAO_RESPONDEU });
        expect(telas[1].status).toBe('ativa');
      });

      it('desconectou depois de conectar: o tick não encerra por "nunca conectou" (a graça do socket decide)', async () => {
        const { servico, telas } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        jest.setSystemTime(new Date(AGORA.getTime() + 60_000));
        await servico.marcarAjudante(1, true, { socket: 'sock-pc' });
        await servico.marcarAjudante(1, false, { socket: 'sock-pc' });
        jest.setSystemTime(new Date(AGORA.getTime() + 2 * MIN));
        await servico.tick();
        expect(telas[0].status).toBe('ativa');
        await expect(servico.estadoAjudante(1)).resolves.toMatchObject({ conectado: false, socket: 'sock-pc' });
      });

      it('ajudante desconectado há mais de 90 s (a réplica da graça morreu): o tick encerra "o computador desconectou"', async () => {
        const { servico, telas } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.marcarAjudante(1, true, { socket: 'sock-pc' });
        await servico.marcarAjudante(1, false, { socket: 'sock-pc' });
        jest.setSystemTime(new Date(AGORA.getTime() + PC_DESCONECTADO_MS - 1_000));
        await servico.tick();
        expect(telas[0].status).toBe('ativa');
        // reconectou dentro do prazo: nada
        await servico.marcarAjudante(1, true, { socket: 'sock-pc-2' });
        jest.setSystemTime(new Date(AGORA.getTime() + 3 * PC_DESCONECTADO_MS));
        await servico.tick();
        expect(telas[0].status).toBe('ativa');
        await servico.marcarAjudante(1, false, { socket: 'sock-pc-2' });
        jest.setSystemTime(new Date(AGORA.getTime() + 4 * PC_DESCONECTADO_MS + 1_000));
        await servico.tick();
        expect(telas[0]).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor', motivo_fim: MOTIVO_PC_CAIU });
      });

      it('a desconexão de um socket velho não apaga a marca do socket novo', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.marcarAjudante(1, true, { socket: 'velho' });
        await servico.marcarAjudante(1, true, { socket: 'novo' });
        await servico.marcarAjudante(1, false, { socket: 'velho' });
        await expect(servico.estadoAjudante(1)).resolves.toMatchObject({ conectado: true, socket: 'novo' });
      });

      it('bloqueada fica no marcador', async () => {
        const { servico } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.marcarAjudante(1, true, { socket: 's', bloqueada: true });
        await expect(servico.estadoAjudante(1)).resolves.toMatchObject({ conectado: true, bloqueada: true });
        await expect(servico.estadoAjudante(9)).resolves.toBeNull();
      });

      it('PC acima do teto encerra mesmo conectado', async () => {
        const { servico, telas } = montar();
        await servico.iniciarPc(3, ana, alvoPc);
        await servico.marcarAjudante(1, true, { socket: 's' });
        jest.setSystemTime(new Date(AGORA.getTime() + 61 * MIN));
        await servico.tick();
        expect(telas[0]).toMatchObject({ status: 'encerrada', encerrada_por: 'servidor' });
      });
    });

    it('encerrarPeloPc: por porteiro, motivo do computador', async () => {
      const { servico } = montar();
      await servico.iniciarPc(3, ana, alvoPc);
      await expect(servico.encerrarPeloPc(1)).resolves.toMatchObject({ status: 'encerrada', encerrada_por: 'porteiro', motivo_fim: MOTIVO_PC_ENCERROU });
    });

    it('a chave do síndico desligada encerra a sessão de PC da Prestare', async () => {
      const { servico, telas } = montar();
      await servico.iniciarPc(3, ana, alvoPc);
      await servico.definirAcessoDireto(3, false, { tipo: 'sindico', id: 9, nome: 'Marta' });
      expect(telas[0]).toMatchObject({ status: 'encerrada', motivo_fim: MOTIVO_CHAVE_DESLIGADA });
    });

    describe('definirPcLiberada (interruptor do CRM)', () => {
      it('liga: grava e audita uma vez como crm_admin; repetir não audita', async () => {
        const { servico, condominio, auditoria } = montar({ pcLiberada: 0 });
        await expect(servico.pcLiberada(3)).resolves.toBe(false);
        await expect(servico.definirPcLiberada(3, true, ana)).resolves.toEqual({ pc_liberada: true });
        expect(condominio.tela_pc_liberada).toBe(1);
        expect(auditoria.registrar).toHaveBeenCalledTimes(1);
        expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({
          id_condominio: 3, acao: 'SUPORTE_REMOTO', modulo: 'suporte-tela', autor_tipo: 'crm_admin', autor_id: 7, usuario_nome: 'Ana',
          descricao: 'Suporte da Prestare (Ana) liberou a tela inteira do computador neste condomínio',
        });
        await servico.definirPcLiberada(3, true, ana);
        expect(auditoria.registrar).toHaveBeenCalledTimes(1);
        await expect(servico.pcLiberada(3)).resolves.toBe(true);
      });

      it('desliga: audita e encerra as sessões de PC abertas (de qualquer origem), sem mexer nas de console', async () => {
        const { servico, telas, auditoria } = montar({ acessoDireto: 0 });
        await servico.pedirPeloConsole(3, porteiro, 'sock-porteiro', 40);
        await servico.abrirVisor(1, ana);
        await servico.iniciarPc(3, ana, alvoPc, { idSessaoPedida: 1 });
        await expect(servico.definirPcLiberada(3, false, bia)).resolves.toEqual({ pc_liberada: false });
        expect(telas[1]).toMatchObject({ forma: 'pc', origem: 'porteiro', status: 'encerrada', encerrada_por: 'servidor', motivo_fim: MOTIVO_PC_BLOQUEADA });
        expect(telas[0]).toMatchObject({ forma: 'console', status: 'ativa' });
        expect(auditoria.registrar.mock.calls.some((c: any) => c[0].descricao === 'Suporte da Prestare (Bia) bloqueou a tela inteira do computador neste condomínio')).toBe(true);
      });

      it('condomínio inexistente → 404', async () => {
        const { servico } = montar({ semCondominio: true });
        await expect(servico.definirPcLiberada(3, true, ana)).rejects.toBeInstanceOf(NotFoundException);
        await expect(servico.pcLiberada(3)).resolves.toBeNull();
      });
    });
  });
});
