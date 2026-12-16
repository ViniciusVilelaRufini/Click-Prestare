import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MoradoresService } from './moradores.service';

/**
 * IA de diagnóstico, entrega 3 (R4): "enviar link de senha" pela correção só roda no modo link. Conta que
 * nunca entrou no app, cadastro sem conta ou de outro condomínio é recusado antes de qualquer escrita: a
 * senha inicial continua sendo coisa do botão "Enviar acesso" da tela Moradores.
 */
describe('MoradoresService.enviarLinkAcesso', () => {
  const ADULTO = new Date('1980-04-19');
  const JA_ENTROU = { email: 'bia@x.com', login: 'bia@x.com', password: '$2b$hash', senha_alterada_em: new Date('2026-10-01') };
  const NUNCA_ENTROU = {
    email: 'bia@x.com', login: 'bia@x.com', password: '$2b$hash', senha_alterada_em: null, fcm_token: null,
    is_sindico: 0, is_funcionario: 0, _count: { devices: 0, sindicos: 0, sindicosCondominios: 0, funcionarios: 0 },
  };
  const OPERADOR: any = { sub: 3, nome: 'Zé', typeAccess: 'Portaria', id_condominio: 1 };

  function harness(opts: { morador?: Record<string, unknown>; conta?: Record<string, unknown> | null } = {}) {
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn().mockResolvedValue(opts.conta === undefined ? { ...JA_ENTROU } : opts.conta),
        findFirst: jest.fn().mockResolvedValue({ id: 77, ...JA_ENTROU }),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ id: 51 }),
      },
      moradores: {
        update: jest.fn().mockResolvedValue({}),
        count: jest.fn(async ({ where }: any) => (where?.email ? 1 : 0)),
      },
      redefinicoes_Senha: { count: jest.fn().mockResolvedValue(0) },
      funcionarios_Portaria: { count: jest.fn().mockResolvedValue(0) },
      sindicos_Condominios: { count: jest.fn().mockResolvedValue(0) },
      funcionarios: { count: jest.fn().mockResolvedValue(0) },
      apartamentos_Users: { count: jest.fn().mockResolvedValue(0) },
    };
    const mail: any = { sendWelcomeMorador: jest.fn().mockResolvedValue({}), sendWelcomeMoradorExisting: jest.fn() };
    const auditoria: any = { registrar: jest.fn().mockResolvedValue({}) };
    const mobileAuth: any = { enviarLinkDefinirSenhaOperador: jest.fn().mockResolvedValue(undefined) };
    const service = new MoradoresService(prisma, mail, {} as any, {} as any, auditoria, {} as any, undefined, mobileAuth);
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 5, nome: 'Bia', email: 'bia@x.com', id_user: 50, id_condominio: 1, data_nascimento: ADULTO,
      ...opts.morador,
    } as any);
    jest.spyOn(service as any, 'carregarContextoMorador').mockResolvedValue(null);
    return { service, prisma, mail, mobileAuth, auditoria };
  }

  const semEfeito = (h: ReturnType<typeof harness>) => {
    expect(h.prisma.users.update).not.toHaveBeenCalled();
    expect(h.prisma.users.create).not.toHaveBeenCalled();
    expect(h.prisma.moradores.update).not.toHaveBeenCalled();
    expect(h.mail.sendWelcomeMorador).not.toHaveBeenCalled();
    expect(h.mail.sendWelcomeMoradorExisting).not.toHaveBeenCalled();
    expect(h.mobileAuth.enviarLinkDefinirSenhaOperador).not.toHaveBeenCalled();
    expect(h.auditoria.registrar).not.toHaveBeenCalled();
  };

  it('enviarLinkAcesso: conta que nunca entrou → recusa sem users.update, sem e-mail e sem moradores.update', async () => {
    const h = harness({ conta: { ...NUNCA_ENTROU } });
    const p = h.service.enviarLinkAcesso(5, 1, OPERADOR);
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(p).rejects.toThrow(
      "Este morador ainda não entrou no app: use 'Enviar acesso' na tela Moradores (ele recebe a senha inicial).",
    );
    semEfeito(h);
  });

  it('enviarLinkAcesso: conta sem login → recusa (seria a senha inicial)', async () => {
    const h = harness({ conta: { ...NUNCA_ENTROU, login: null } });
    await expect(h.service.enviarLinkAcesso(5, 1, OPERADOR)).rejects.toBeInstanceOf(BadRequestException);
    semEfeito(h);
  });

  it('enviarLinkAcesso: conta que já usou o app → enviarLinkDefinirSenhaOperador chamado', async () => {
    const h = harness();
    const r = await h.service.enviarLinkAcesso(5, 1, OPERADOR);
    expect(r).toMatchObject({ ok: true, modo: 'link' });
    expect(h.mobileAuth.enviarLinkDefinirSenhaOperador).toHaveBeenCalledWith(50);
    expect(h.prisma.users.update).not.toHaveBeenCalled();
    expect(h.mail.sendWelcomeMorador).not.toHaveBeenCalled();
    expect(h.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'STATUS', usuario_nome: 'Zé' }));
  });

  it('enviarLinkAcesso: cadastro sem id_user → recusa e não procura conta pelo e-mail', async () => {
    const h = harness({ morador: { id_user: null } });
    const p = h.service.enviarLinkAcesso(5, 1, OPERADOR);
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(p).rejects.toThrow("Este morador ainda não tem conta no app: use 'Enviar acesso' na tela Moradores.");
    expect(h.prisma.users.findFirst).not.toHaveBeenCalled();
    expect(h.prisma.users.findUnique).not.toHaveBeenCalled();
    semEfeito(h);
  });

  it('enviarLinkAcesso: outro condomínio → 404', async () => {
    const h = harness({ morador: { id_condominio: 2 } });
    await expect(h.service.enviarLinkAcesso(5, 1, OPERADOR)).rejects.toBeInstanceOf(NotFoundException);
    expect(h.prisma.users.findUnique).not.toHaveBeenCalled();
    semEfeito(h);
  });

  it('enviarLinkAcesso: menor de idade segue recusado como no Enviar acesso', async () => {
    const h = harness({ morador: { data_nascimento: new Date(Date.now() - 10 * 365 * 86_400_000) } });
    await expect(h.service.enviarLinkAcesso(5, 1, OPERADOR)).rejects.toBeInstanceOf(BadRequestException);
    semEfeito(h);
  });

  it('sendCredentials sem a opção continua mandando a senha inicial a quem nunca entrou', async () => {
    const h = harness({ conta: { ...NUNCA_ENTROU } });
    await expect(h.service.sendCredentials(5, OPERADOR)).resolves.toMatchObject({ modo: 'senha' });
    expect(h.prisma.users.update).toHaveBeenCalled();
    expect(h.mail.sendWelcomeMorador).toHaveBeenCalled();
  });
});
