import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { SuporteTelaController } from './suporte-tela.controller';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const morador: any = { sub: 11, nome: 'Zé', id_condominio: 3, typeAccess: 'Morador', user: { id: 11, typeAccess: 'Morador' } };
const crm: any = { sub: 7, nome: 'Ana', role: 'crm_admin' };

const sessao = (o: any = {}) => ({
  id: 1, id_condominio: 3, alvo_tipo: 'funcionario_portaria', alvo_id: 5, alvo_socket: 'sock', status: 'pedida', ...o,
});

function montar() {
  const servico: any = {
    pedirPeloConsole: jest.fn(async () => sessao()),
    porId: jest.fn(async () => sessao()),
    encerrar: jest.fn(async () => sessao({ status: 'encerrada' })),
    atualDoConsole: jest.fn(async () => sessao()),
    acessoDireto: jest.fn(async () => true),
    definirAcessoDireto: jest.fn(async (_id: number, ligado: boolean) => ({ acesso_direto: ligado })),
  };
  return { servico, ctrl: new SuporteTelaController(servico) };
}

describe('SuporteTelaController (console)', () => {
  it('@SkipAudit no controller: a auditoria é feita pelo serviço', () => {
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, SuporteTelaController)).toBe(true);
  });

  it('morador, CRM e outro condomínio → 403', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.pedir(3, { socketId: 'sock' }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.pedir(3, { socketId: 'sock' }, crm)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.pedir(4, { socketId: 'sock' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.atual(3, 'sock', morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(servico.pedirPeloConsole).not.toHaveBeenCalled();
  });

  it('porteiro pede no próprio socket, com a conversa', async () => {
    const { ctrl, servico } = montar();
    await ctrl.pedir(3, { socketId: 'sock', idConversa: 40 }, porteiro);
    expect(servico.pedirPeloConsole).toHaveBeenCalledWith(3, { tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' }, 'sock', 40);
  });

  it('síndico também pode pedir', async () => {
    const { ctrl, servico } = montar();
    await ctrl.pedir(3, { socketId: 'sock' }, sindico);
    expect(servico.pedirPeloConsole).toHaveBeenCalledWith(3, { tipo: 'sindico', id: 9, nome: 'Marta' }, 'sock', null);
  });

  it('socketId ausente ou inválido → 400', async () => {
    const { ctrl } = montar();
    await expect(ctrl.pedir(3, {}, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctrl.pedir(3, { socketId: 'x'.repeat(65) }, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctrl.pedir(3, { socketId: 'sock', idConversa: 'a' as any }, porteiro)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('encerrar: a própria sessão encerra pela portaria', async () => {
    const { ctrl, servico } = montar();
    await ctrl.encerrar(3, 1, porteiro);
    expect(servico.encerrar).toHaveBeenCalledWith(1, 'porteiro', 'encerrada pela portaria', { tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' });
  });

  it('encerrar sessão de outro condomínio ou de outra pessoa → 404', async () => {
    const { ctrl, servico } = montar();
    servico.porId.mockResolvedValueOnce(sessao({ id_condominio: 8 }));
    await expect(ctrl.encerrar(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    servico.porId.mockResolvedValueOnce(sessao({ alvo_id: 6 }));
    await expect(ctrl.encerrar(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    servico.porId.mockResolvedValueOnce(sessao());
    await expect(ctrl.encerrar(3, 1, sindico)).rejects.toBeInstanceOf(NotFoundException);
    servico.porId.mockResolvedValueOnce(null);
    await expect(ctrl.encerrar(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(servico.encerrar).not.toHaveBeenCalled();
  });

  it('atual devolve a sessão do próprio socket e a chave do síndico', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.atual(3, 'sock', porteiro)).resolves.toEqual({ sessao: sessao(), acesso_direto: true });
    expect(servico.atualDoConsole).toHaveBeenCalledWith(3, 'sock');
  });

  it('atual não mostra sessão de outra pessoa no mesmo socket; sem socket devolve só a chave', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.atual(3, 'sock', sindico)).resolves.toEqual({ sessao: null, acesso_direto: true });
    await expect(ctrl.atual(3, undefined, porteiro)).resolves.toEqual({ sessao: null, acesso_direto: true });
    expect(servico.atualDoConsole).toHaveBeenCalledTimes(1);
  });

  it('chave: só o síndico liga/desliga', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.acessoDireto(3, { ligado: false }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.acessoDireto(4, { ligado: false }, sindico)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.acessoDireto(3, { ligado: false }, sindico)).resolves.toEqual({ acesso_direto: false });
    expect(servico.definirAcessoDireto).toHaveBeenCalledWith(3, false, { tipo: 'sindico', id: 9, nome: 'Marta' });
  });

  it('chave: ligado precisa ser booleano → 400', async () => {
    const { ctrl } = montar();
    await expect(ctrl.acessoDireto(3, { ligado: 'sim' as any }, sindico)).rejects.toBeInstanceOf(BadRequestException);
  });
});
