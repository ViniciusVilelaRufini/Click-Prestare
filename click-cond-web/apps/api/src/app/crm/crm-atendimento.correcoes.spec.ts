import { ConflictException, NotFoundException } from '@nestjs/common';
import { CrmAtendimentoController } from './crm-atendimento.controller';

const ADMIN: any = { sub: 7, nome: 'Ana Operadora', role: 'crm_admin' };
const CONVERSA = { id: 5, id_condominio: 3, status: 'aberta' };

function montar(execucaoOk = true) {
  const servico: any = {
    porId: jest.fn(async (): Promise<any> => CONVERSA),
    gravarSistema: jest.fn(async () => ({ id: 1 })),
    avisarConsole: jest.fn(),
  };
  const diagnostico: any = {
    execucaoDaConversa: jest.fn(async () => execucaoOk),
    corrigir: jest.fn(async () => ({ ok: true, texto: 'Feito.', estado: 'aplicada' })),
  };
  return { servico, diagnostico, ctl: new CrmAtendimentoController(servico, { registrar: jest.fn() } as any, diagnostico) };
}

describe('CrmAtendimentoController: confirmar correção', () => {
  it('operadora confirma com quem.tipo=operadora no condomínio da conversa', async () => {
    const { ctl, servico, diagnostico } = montar();
    const r = await ctl.corrigir(5, 'abc.reenviar', ADMIN);
    expect(r.ok).toBe(true);
    expect(diagnostico.execucaoDaConversa).toHaveBeenCalledWith('abc', 3, 5);
    expect(diagnostico.corrigir).toHaveBeenCalledWith('abc.reenviar', {
      idCondominio: 3, idConversa: 5, quem: { tipo: 'operadora', id: 7, nome: 'Ana Operadora' },
    });
    expect(servico.gravarSistema).toHaveBeenCalledWith(5, 'Feito.');
    expect(servico.avisarConsole).toHaveBeenCalledWith(CONVERSA);
  });

  it('execução que não é da conversa → 404', async () => {
    const { ctl, diagnostico } = montar(false);
    await expect(ctl.corrigir(5, 'abc.reenviar', ADMIN)).rejects.toBeInstanceOf(NotFoundException);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('conversa inexistente → 404', async () => {
    const { ctl, servico } = montar();
    servico.porId.mockResolvedValue(null);
    await expect(ctl.corrigir(9, 'abc.x', ADMIN)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('conversa arquivada pela portaria → 409, sem corrigir nem gravar', async () => {
    const { ctl, servico, diagnostico } = montar();
    servico.porId.mockResolvedValue({ ...CONVERSA, status: 'resolvida', arquivada_em: new Date() });
    await expect(ctl.corrigir(5, 'abc.reenviar', ADMIN)).rejects.toBeInstanceOf(ConflictException);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
    expect(servico.gravarSistema).not.toHaveBeenCalled();
  });
});
