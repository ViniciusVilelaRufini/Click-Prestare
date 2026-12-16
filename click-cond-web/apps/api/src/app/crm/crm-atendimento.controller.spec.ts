import { NotFoundException } from '@nestjs/common';
import { CrmAtendimentoController } from './crm-atendimento.controller';
import { CrmAdminGuard } from './crm-admin.guard';
import { CAUSAS_SUPORTE } from '../suporte-conversas/suporte-conversas.service';

const ADMIN: any = { sub: 7, nome: 'Ana Operadora', role: 'crm_admin' };
const CONVERSA = { id: 5, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 9, status: 'aberta', contexto: { rota: '/x' } };

function montar() {
  const servico: any = {
    listarParaCrm: jest.fn(async () => [{ id: 5 }]),
    contagem: jest.fn(async () => ({ abertas: 2, nao_lidas: 3 })),
    porId: jest.fn(async (): Promise<any> => CONVERSA),
    mensagens: jest.fn(async () => [{ id: 1, texto: 'oi' }]),
    enviar: jest.fn(async () => ({ id: 2, texto: 'ola' })),
    avisarConsole: jest.fn(),
    marcarLidas: jest.fn(async () => undefined),
    assumir: jest.fn(async () => ({ ...CONVERSA, status: 'em_atendimento' })),
    resolver: jest.fn(async () => ({ ...CONVERSA, status: 'resolvida' })),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { servico, auditoria, ctl: new CrmAtendimentoController(servico, auditoria, {} as any) };
}

describe('CrmAtendimentoController', () => {
  it('aplica CrmAdminGuard na classe', () => {
    expect(Reflect.getMetadata('__guards__', CrmAtendimentoController)).toContain(CrmAdminGuard);
  });

  it('GET causas devolve a lista fechada', () => {
    expect(montar().ctl.causas()).toEqual([...CAUSAS_SUPORTE]);
  });

  it('GET lista repassa filtro e limite (inválidos são ignorados)', async () => {
    const { ctl, servico } = montar();
    await ctl.listar('abertas', '20');
    expect(servico.listarParaCrm).toHaveBeenLastCalledWith({ status: 'abertas', limite: 20 });
    await ctl.listar('qualquer', 'abc');
    expect(servico.listarParaCrm).toHaveBeenLastCalledWith({ status: undefined, limite: undefined });
  });

  it('GET contagem', async () => {
    await expect(montar().ctl.contagem()).resolves.toEqual({ abertas: 2, nao_lidas: 3 });
  });

  it('GET :id devolve conversa e mensagens; inexistente -> 404', async () => {
    const { ctl, servico } = montar();
    await expect(ctl.detalhe(5)).resolves.toEqual({ conversa: CONVERSA, mensagens: [{ id: 1, texto: 'oi' }] });
    servico.porId.mockResolvedValue(null);
    await expect(ctl.detalhe(5)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resposta da operadora usa o operador do token e avisa o console de quem abriu', async () => {
    const { ctl, servico } = montar();
    await ctl.responder(5, { texto: 'ola' }, ADMIN);
    expect(servico.enviar).toHaveBeenCalledWith(5, { tipo: 'operadora', id: 7, nome: 'Ana Operadora' }, 'ola');
    expect(servico.avisarConsole).toHaveBeenCalledWith(CONVERSA);
  });

  it('responder em conversa inexistente -> 404 e não envia', async () => {
    const { ctl, servico } = montar();
    servico.porId.mockResolvedValue(null);
    await expect(ctl.responder(5, { texto: 'x' }, ADMIN)).rejects.toBeInstanceOf(NotFoundException);
    expect(servico.enviar).not.toHaveBeenCalled();
  });

  it('assumir e lidas usam o operador do token', async () => {
    const { ctl, servico } = montar();
    await ctl.assumir(5, ADMIN);
    expect(servico.assumir).toHaveBeenCalledWith(5, { id: 7, nome: 'Ana Operadora' });
    await ctl.lidas(5);
    expect(servico.marcarLidas).toHaveBeenCalledWith(5, 'operadora');
  });

  it('resolver audita no condomínio da conversa, sem texto de mensagem', async () => {
    const { ctl, servico, auditoria } = montar();
    await ctl.resolver(5, { causa: 'agente_local', como_resolveu: 'Reiniciei o agente' }, ADMIN);
    expect(servico.resolver).toHaveBeenCalledWith(5, { id: 7, nome: 'Ana Operadora' }, { causa: 'agente_local', como_resolveu: 'Reiniciei o agente' });
    const a = auditoria.registrar.mock.calls[0][0];
    expect(a).toMatchObject({
      id_condominio: 3, usuario_nome: 'Ana Operadora', autor_id: 7, autor_tipo: 'crm_admin',
      acao: 'SUPORTE_REMOTO', modulo: 'suporte-conversa', entidade_id: 5,
      descricao: 'Suporte Prestare encerrou o atendimento (causa: agente_local)',
    });
    expect(JSON.stringify(a)).not.toContain('Reiniciei');
    expect(JSON.stringify(a)).not.toContain('oi');
    expect(servico.avisarConsole).toHaveBeenCalledWith({ ...CONVERSA, status: 'resolvida' });
  });

  it('resolver que falha não audita', async () => {
    const { ctl, servico, auditoria } = montar();
    servico.resolver.mockRejectedValue(new Error('x'));
    await expect(ctl.resolver(5, { causa: 'outro', como_resolveu: 'abcde' }, ADMIN)).rejects.toThrow('x');
    expect(auditoria.registrar).not.toHaveBeenCalled();
    expect(servico.avisarConsole).not.toHaveBeenCalled();
  });
});
