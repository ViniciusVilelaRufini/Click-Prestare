import { ConflictException, NotFoundException } from '@nestjs/common';
import { CrmAtendimentoController } from './crm-atendimento.controller';
import { DiagnosticoService, TEXTO_PRECISA_CONFIRMAR } from '../diagnostico/diagnostico.service';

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

describe('CrmAtendimentoController: correção que pede confirmação (I1, 20/12)', () => {
  async function comMotorReal() {
    const tabela = { create: jest.fn(async ({ data }: any) => data), updateMany: jest.fn(async () => ({ count: 1 })) };
    const motor = new DiagnosticoService({ diagnostico_Execucoes: tabela } as any, { registrar: jest.fn(async () => undefined) } as any);
    const tirarFotoDoAchado = jest.fn(async () => ({ ok: true, texto: 'Pronto: a foto saiu.' }));
    motor.registrar({
      id: 'pessoa', alvos: ['morador'],
      conferir: async () => ({
        rotulo: 'Ana', verificacoes: [], achados: [],
        correcoes: [{
          codigo: 'tirar_foto:31:pessoa:40', titulo: 'Tirar a foto de Carla Dias', autonomia: 'confirmar',
          confirmacao: 'A foto de Carla Dias sai do cadastro.', executar: (q: any) => tirarFotoDoAchado(3, 31, { tipo: 'pessoa', id: 40 }, q),
        }],
      }),
    });
    jest.spyOn(motor, 'execucaoDaConversa').mockResolvedValue(true);
    const ex = await motor.executar('pessoa', { idCondominio: 3, quem: { tipo: 'porteiro', id: 5, nome: 'Carlos' }, idConversa: 5 }, { tipo: 'morador', id: 7 });
    const servico: any = { porId: jest.fn(async () => CONVERSA), gravarSistema: jest.fn(async () => ({ id: 1 })), avisarConsole: jest.fn() };
    return { ctl: new CrmAtendimentoController(servico, { registrar: jest.fn() } as any, motor), tirarFotoDoAchado, idCorrecao: ex.correcoes[0].id };
  }

  it('operadora sem `confirmado` (CRM antigo) não tira a foto', async () => {
    const { ctl, tirarFotoDoAchado, idCorrecao } = await comMotorReal();
    await expect(ctl.corrigir(5, idCorrecao, ADMIN)).resolves.toEqual({ ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: 'oferecida' });
    expect(tirarFotoDoAchado).not.toHaveBeenCalled();
  });

  it('operadora com `confirmado: true` tira a foto', async () => {
    const { ctl, tirarFotoDoAchado, idCorrecao } = await comMotorReal();
    await expect(ctl.corrigir(5, idCorrecao, ADMIN, { confirmado: true })).resolves.toMatchObject({ ok: true, estado: 'aplicada' });
    expect(tirarFotoDoAchado).toHaveBeenCalledWith(3, 31, { tipo: 'pessoa', id: 40 }, { tipo: 'operadora', id: 7, nome: 'Ana Operadora' });
  });
});
