import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DiagnosticoService, TEXTO_PRECISA_CONFIRMAR } from '../diagnostico/diagnostico.service';
import { SuporteConversasController } from './suporte-conversas.controller';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const conv = (o: any = {}) => ({ id: 1, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'aberta', ...o });
const EXEC = 'abc123';

function montar(execucaoOk = true) {
  const servico: any = {
    porId: jest.fn(async () => conv()),
    gravarSistema: jest.fn(async () => ({ id: 1 })),
    avisarConsole: jest.fn(),
  };
  const diagnostico: any = {
    execucaoDaConversa: jest.fn(async () => execucaoOk),
    corrigir: jest.fn(async () => ({ ok: true, texto: 'Reenviado.', estado: 'aplicada' })),
    marcarResolveu: jest.fn(async () => undefined),
  };
  return { servico, diagnostico, ctrl: new SuporteConversasController(servico, { registrar: jest.fn() } as any, diagnostico as DiagnosticoService) };
}

describe('SuporteConversasController: correções e "Resolveu?"', () => {
  it('porteiro confirma: corrige como porteiro, grava mensagem de sistema e avisa o console', async () => {
    const { ctrl, servico, diagnostico } = montar();
    const r = await ctrl.corrigir(3, 1, `${EXEC}.reenviar`, porteiro);
    expect(r).toEqual({ ok: true, texto: 'Reenviado.', estado: 'aplicada' });
    expect(diagnostico.execucaoDaConversa).toHaveBeenCalledWith(EXEC, 3, 1);
    expect(diagnostico.corrigir).toHaveBeenCalledWith(`${EXEC}.reenviar`, { idCondominio: 3, idConversa: 1, quem: { tipo: 'porteiro', id: 5, nome: 'Carlos' } });
    expect(servico.gravarSistema).toHaveBeenCalledWith(1, 'Reenviado.');
    expect(servico.avisarConsole).toHaveBeenCalled();
  });

  it('síndico confirma como sindico', async () => {
    const { ctrl, diagnostico, servico } = montar();
    servico.porId.mockResolvedValue(conv({ aberta_por_tipo: 'sindico', aberta_por_id: 9 }));
    await ctrl.corrigir(3, 1, `${EXEC}.x`, sindico);
    expect(diagnostico.corrigir.mock.calls[0][1].quem).toEqual({ tipo: 'sindico', id: 9, nome: 'Marta' });
  });

  it('porteiro de outra conversa → 404, sem corrigir', async () => {
    const { ctrl, servico, diagnostico } = montar();
    servico.porId.mockResolvedValue(conv({ aberta_por_id: 6 }));
    await expect(ctrl.corrigir(3, 1, `${EXEC}.reenviar`, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('execução de outra conversa → 404, sem corrigir', async () => {
    const { ctrl, diagnostico } = montar(false);
    await expect(ctrl.corrigir(3, 1, `${EXEC}.reenviar`, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('correção soSindico pelo porteiro → 403 do serviço e nada é gravado', async () => {
    const { ctrl, diagnostico, servico } = montar();
    diagnostico.corrigir.mockRejectedValue(new ForbiddenException('Só o síndico pode confirmar essa correção.'));
    await expect(ctrl.corrigir(3, 1, `${EXEC}.so_sind`, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    expect(servico.gravarSistema).not.toHaveBeenCalled();
  });

  it('resolveu grava true/false e 404 em execução alheia', async () => {
    const { ctrl, diagnostico } = montar();
    await ctrl.resolveu(3, 1, EXEC, { resolveu: true }, porteiro);
    expect(diagnostico.marcarResolveu).toHaveBeenCalledWith(EXEC, 3, true);
    await ctrl.resolveu(3, 1, EXEC, { resolveu: false }, porteiro);
    expect(diagnostico.marcarResolveu).toHaveBeenLastCalledWith(EXEC, 3, false);
    diagnostico.execucaoDaConversa.mockResolvedValue(false);
    await expect(ctrl.resolveu(3, 1, EXEC, { resolveu: true }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('conversa arquivada → 409 em correção e em "Resolveu?", sem tocar no motor', async () => {
    const { ctrl, servico, diagnostico } = montar();
    servico.porId.mockResolvedValue(conv({ status: 'resolvida', arquivada_em: new Date() }));
    await expect(ctrl.corrigir(3, 1, `${EXEC}.reenviar`, porteiro)).rejects.toBeInstanceOf(ConflictException);
    await expect(ctrl.resolveu(3, 1, EXEC, { resolveu: true }, porteiro)).rejects.toBeInstanceOf(ConflictException);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
    expect(diagnostico.marcarResolveu).not.toHaveBeenCalled();
    expect(servico.gravarSistema).not.toHaveBeenCalled();
  });
});

describe('SuporteConversasController: correção que pede confirmação (I1, 20/12)', () => {
  /** Motor real (prisma falso) com uma ficha que oferece "Tirar a foto" com texto de confirmação. */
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
          confirmacao: 'A foto de Carla Dias sai do cadastro.', executar: (q: any) => tirarFotoDoAchado(1, 31, { tipo: 'pessoa', id: 40 }, q),
        }],
      }),
    });
    jest.spyOn(motor, 'execucaoDaConversa').mockResolvedValue(true);
    const ex = await motor.executar('pessoa', { idCondominio: 3, quem: { tipo: 'porteiro', id: 5, nome: 'Carlos' }, idConversa: 1 }, { tipo: 'morador', id: 7 });
    const servico: any = { porId: jest.fn(async () => conv()), gravarSistema: jest.fn(async () => ({ id: 1 })), avisarConsole: jest.fn() };
    const ctrl = new SuporteConversasController(servico, { registrar: jest.fn() } as any, motor);
    return { ctrl, tirarFotoDoAchado, idCorrecao: ex.correcoes[0].id };
  }

  it('POST sem `confirmado` (aba antiga do console) não tira a foto e pede para recarregar', async () => {
    const { ctrl, tirarFotoDoAchado, idCorrecao } = await comMotorReal();
    const r = await ctrl.corrigir(3, 1, idCorrecao, porteiro);
    expect(r).toEqual({ ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: 'oferecida' });
    const r2 = await ctrl.corrigir(3, 1, idCorrecao, porteiro, { confirmado: 'true' } as any);
    expect(r2.ok).toBe(false);
    expect(tirarFotoDoAchado).not.toHaveBeenCalled();
  });

  it('POST com `confirmado: true` (depois da caixa) tira a foto', async () => {
    const { ctrl, tirarFotoDoAchado, idCorrecao } = await comMotorReal();
    await expect(ctrl.corrigir(3, 1, idCorrecao, porteiro, { confirmado: true })).resolves.toMatchObject({ ok: true, estado: 'aplicada' });
    expect(tirarFotoDoAchado).toHaveBeenCalledWith(1, 31, { tipo: 'pessoa', id: 40 }, { tipo: 'porteiro', id: 5, nome: 'Carlos' });
  });
});
