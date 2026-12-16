import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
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

  it('controle sem booleano → 400', async () => {
    const { ctrl } = montar();
    await expect(ctrl.controle(1, { ligado: 1 as any }, ana)).rejects.toBeInstanceOf(BadRequestException);
  });
});
