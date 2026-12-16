import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { SuporteTelaController } from '../suporte-tela/suporte-tela.controller';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { CrmAdminGuard } from './crm-admin.guard';
import { CrmSuporteTelaController } from './crm-suporte-tela.controller';

const ana: any = { sub: 7, nome: 'Ana', role: 'crm_admin' };

function montar() {
  const servico: any = {
    acessoDireto: jest.fn(async (id: number) => (id === 3 ? true : null)),
    consoles: jest.fn(async () => [{ socketId: 's1', tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' }]),
    iniciarPelaPrestare: jest.fn(async () => ({ id: 1, status: 'ativa' })),
    listarAbertas: jest.fn(async () => [{ id: 1, status: 'pedida' }]),
    abrirVisor: jest.fn(async () => ({ id: 1, status: 'ativa' })),
    sinal: jest.fn(async () => ({ ok: true, teto_em: null })),
    ligarControle: jest.fn(async () => ({ id: 1, controle: true })),
    continuar: jest.fn(async () => ({ id: 1 })),
    encerrarPelaOperadora: jest.fn(async () => ({ id: 1, status: 'encerrada' })),
  };
  return { servico, ctrl: new CrmSuporteTelaController(servico) };
}

describe('CrmSuporteTelaController', () => {
  it('sob CrmAdminGuard e @SkipAudit (a auditoria é do serviço)', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, CrmSuporteTelaController)).toContain(CrmAdminGuard);
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, CrmSuporteTelaController)).toBe(true);
  });

  it('consoles: presença e a chave do síndico; condomínio inexistente → 404', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.consoles(3)).resolves.toEqual({ acesso_direto: true, consoles: [expect.objectContaining({ socketId: 's1' })] });
    await expect(ctrl.consoles(4)).rejects.toBeInstanceOf(NotFoundException);
    expect(servico.consoles).toHaveBeenCalledTimes(1);
  });

  it('iniciar repassa a operadora do token', async () => {
    const { ctrl, servico } = montar();
    await ctrl.iniciar(3, { socketId: 's1', idConversa: 40 }, ana);
    expect(servico.iniciarPelaPrestare).toHaveBeenCalledWith(3, { id: 7, nome: 'Ana' }, 's1', 40);
    await expect(ctrl.iniciar(3, {}, ana)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sessoes lista as abertas; condomínio inexistente → 404', async () => {
    const { ctrl } = montar();
    await expect(ctrl.sessoes(3)).resolves.toEqual([{ id: 1, status: 'pedida' }]);
    await expect(ctrl.sessoes(4)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('visor, sinal, controle, continuar e encerrar levam a operadora', async () => {
    const { ctrl, servico } = montar();
    await ctrl.visor(1, ana);
    await ctrl.sinal(1, ana);
    await ctrl.controle(1, { ligado: true }, ana);
    await ctrl.continuar(1, ana);
    await ctrl.encerrar(1, ana);
    const op = { id: 7, nome: 'Ana' };
    expect(servico.abrirVisor).toHaveBeenCalledWith(1, op);
    expect(servico.sinal).toHaveBeenCalledWith(1, op);
    expect(servico.ligarControle).toHaveBeenCalledWith(1, op, true);
    expect(servico.continuar).toHaveBeenCalledWith(1, op);
    // Só a dona da sessão encerra (a pedida sem operadora, qualquer uma): a regra é do serviço.
    expect(servico.encerrarPelaOperadora).toHaveBeenCalledWith(1, op);
  });

  describe('tela inteira do computador (forma B)', () => {
    const ajudante = { sessao: 2, usuario: 'porteiro', maquina: 'PORTARIA', livre: true, bloqueada: false, desde: '2026-12-16T11:00:00Z', versao: '1' };

    function montarPc(o: { liberada?: boolean; cap?: boolean | null; recebidoHaMs?: number; semTela?: boolean } = {}) {
      const base = montar();
      Object.assign(base.servico, {
        pcLiberada: jest.fn(async (id: number) => (id === 3 ? o.liberada ?? true : null)),
        iniciarPc: jest.fn(async () => ({ id: 9, forma: 'pc', status: 'ativa' })),
        definirPcLiberada: jest.fn(async (_id: number, ligado: boolean) => ({ pc_liberada: ligado })),
        listarAbertas: jest.fn(async () => [
          { id: 9, forma: 'pc', status: 'ativa', alvo_socket: 'pc:portaria:2' },
          { id: 1, forma: 'console', status: 'pedida', alvo_socket: 's1' },
        ]),
      });
      const bridge: any = {
        agenteFalaTela: jest.fn(async () => (o.cap === undefined ? true : o.cap)),
        getTelemetria: jest.fn(async () => ({
          recebido_em: new Date(Date.now() - (o.recebidoHaMs ?? 10_000)).toISOString(),
          ...(o.semTela ? {} : { tela: { ajudantes: [ajudante, { ...ajudante, sessao: 3, usuario: 'outro', livre: false }] } }),
        })),
      };
      return { ...base, bridge, ctrl: new CrmSuporteTelaController(base.servico, bridge) };
    }

    it('pcs: liberado, com capacidade e telemetria recente → lista com a sessão aberta de cada PC', async () => {
      const { ctrl } = montarPc();
      await expect(ctrl.pcs(3)).resolves.toEqual({
        acesso_direto: true,
        habilitada: true,
        agente_com_tela: true,
        pcs: [
          { sessao: 2, maquina: 'PORTARIA', usuario: 'porteiro', livre: true, bloqueada: false, desde: '2026-12-16T11:00:00Z', sessao_aberta: 9 },
          { sessao: 3, maquina: 'PORTARIA', usuario: 'outro', livre: false, bloqueada: false, desde: '2026-12-16T11:00:00Z', sessao_aberta: null },
        ],
      });
    });

    it('pcs: lista vazia com telemetria velha, sem capacidade, sem tela ou não liberado', async () => {
      await expect(montarPc({ recebidoHaMs: 4 * 60_000 }).ctrl.pcs(3)).resolves.toMatchObject({ pcs: [] });
      await expect(montarPc({ cap: false }).ctrl.pcs(3)).resolves.toMatchObject({ agente_com_tela: false, pcs: [] });
      await expect(montarPc({ cap: null }).ctrl.pcs(3)).resolves.toMatchObject({ agente_com_tela: false, pcs: [] });
      await expect(montarPc({ semTela: true }).ctrl.pcs(3)).resolves.toMatchObject({ pcs: [] });
      await expect(montarPc({ liberada: false }).ctrl.pcs(3)).resolves.toMatchObject({ habilitada: false, pcs: [] });
      await expect(montarPc().ctrl.pcs(4)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('iniciar-pc: acha o PC pela sessão na telemetria e repassa operadora, pedido e conversa', async () => {
      const { ctrl, servico } = montarPc();
      await expect(ctrl.iniciarPc(3, { sessao: 2, idSessaoPedida: 1, idConversa: 40 }, ana)).resolves.toMatchObject({ id: 9 });
      expect(servico.iniciarPc).toHaveBeenCalledWith(3, { id: 7, nome: 'Ana' }, { sessao: 2, maquina: 'PORTARIA', usuario: 'porteiro' }, { idSessaoPedida: 1, idConversa: 40 });
      await ctrl.iniciarPc(3, { sessao: 2 }, ana);
      expect(servico.iniciarPc).toHaveBeenLastCalledWith(3, { id: 7, nome: 'Ana' }, expect.anything(), { idSessaoPedida: null, idConversa: null });
    });

    it('iniciar-pc: sessão inválida ou pedido inválido → 400', async () => {
      const { ctrl, servico } = montarPc();
      for (const sessao of [undefined, 0, -1, 1.5, '2', 65536]) {
        await expect(ctrl.iniciarPc(3, { sessao } as any, ana)).rejects.toBeInstanceOf(BadRequestException);
      }
      await expect(ctrl.iniciarPc(3, { sessao: 2, idSessaoPedida: -3 } as any, ana)).rejects.toBeInstanceOf(BadRequestException);
      expect(servico.iniciarPc).not.toHaveBeenCalled();
    });

    it('iniciar-pc: condomínio inexistente ou PC fora da telemetria → 404; não liberado → 403', async () => {
      const { ctrl } = montarPc();
      await expect(ctrl.iniciarPc(4, { sessao: 2 }, ana)).rejects.toBeInstanceOf(NotFoundException);
      await expect(ctrl.iniciarPc(3, { sessao: 5 }, ana)).rejects.toBeInstanceOf(NotFoundException);
      await expect(montarPc({ recebidoHaMs: 4 * 60_000 }).ctrl.iniciarPc(3, { sessao: 2 }, ana)).rejects.toBeInstanceOf(NotFoundException);
      const erro: any = await montarPc({ liberada: false }).ctrl.iniciarPc(3, { sessao: 2 }, ana).catch((e) => e);
      expect(erro).toBeInstanceOf(ForbiddenException);
      expect(erro.message).toBe('tela inteira do computador não liberada neste condomínio');
      expect(erro.getResponse()).toMatchObject({ codigo: 'tela_pc_nao_liberada' });
    });

    it('PATCH pc-liberada: liga e desliga com a operadora do token; ligado não booleano → 400', async () => {
      const { ctrl, servico } = montarPc();
      await expect(ctrl.pcLiberada(3, { ligado: true }, ana)).resolves.toEqual({ pc_liberada: true });
      await expect(ctrl.pcLiberada(3, { ligado: false }, ana)).resolves.toEqual({ pc_liberada: false });
      expect(servico.definirPcLiberada).toHaveBeenNthCalledWith(1, 3, true, { id: 7, nome: 'Ana' });
      expect(servico.definirPcLiberada).toHaveBeenNthCalledWith(2, 3, false, { id: 7, nome: 'Ana' });
      for (const ligado of [1, 'true', undefined, null]) {
        await expect(ctrl.pcLiberada(3, { ligado } as any, ana)).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('PATCH pc-liberada: condomínio inexistente → 404 (do serviço)', async () => {
      const { ctrl, servico } = montarPc();
      servico.definirPcLiberada.mockRejectedValue(new NotFoundException('condomínio não encontrado'));
      await expect(ctrl.pcLiberada(4, { ligado: true }, ana)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('a rota pc-liberada só existe no controller do CRM (o console não tem)', () => {
      const rotasDe = (ctrl: any) =>
        Object.getOwnPropertyNames(ctrl.prototype)
          .map((m) => Reflect.getMetadata(PATH_METADATA, ctrl.prototype[m]))
          .filter((p) => typeof p === 'string');
      expect(rotasDe(CrmSuporteTelaController)).toContain('clientes/:id/pc-liberada');
      expect(rotasDe(SuporteTelaController).some((p: string) => /pc/.test(p))).toBe(false);
      expect(Reflect.getMetadata(GUARDS_METADATA, CrmSuporteTelaController)).toContain(CrmAdminGuard);
    });
  });

  it('controle sem booleano → 400', async () => {
    const { ctrl } = montar();
    await expect(ctrl.controle(1, { ligado: 1 as any }, ana)).rejects.toBeInstanceOf(BadRequestException);
  });
});
