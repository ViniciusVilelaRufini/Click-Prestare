import { BadRequestException } from '@nestjs/common';
import { MobileAuthService } from './mobile-auth.service';
import { createHash } from 'crypto';
import * as bcrypt from 'bcrypt';

describe('Recuperação de Senha Segura via Deep Link (F2)', () => {
  let service: MobileAuthService;
  let prisma: any;
  let mail: any;
  let auditoria: { registrar: jest.Mock };

  beforeEach(() => {
    prisma = {
      isConnected: true,
      users: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      sindicos_Condominios: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      moradores: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      credenciais_Acesso: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      apartamentos_Users: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      funcionarios_Portaria: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      redefinicoes_Senha: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 1 }),
      },
    };

    mail = {
      sendResetPasswordLink: jest.fn().mockResolvedValue(undefined),
      sendResetPasswordCode: jest.fn().mockResolvedValue(true),
      sendForgotPassword: jest.fn().mockResolvedValue(undefined),
    };

    auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
    service = new MobileAuthService(
      prisma,
      { sign: jest.fn().mockReturnValue('mock-jwt-token') } as any,
      mail,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      auditoria as any,
    );
  });

  describe('solicitarRedefinicaoSenha', () => {
    it('retorna mensagem genérica de sucesso quando e-mail não existe (anti-enumeração)', async () => {
      prisma.users.findFirst.mockResolvedValue(null);

      const res = await service.solicitarRedefinicaoSenha('inexistente@exemplo.com', 'sindico');

      expect(res.success).toBe(true);
      expect(res.message).toContain('Se o e-mail estiver cadastrado');
      expect(prisma.users.update).not.toHaveBeenCalled();
      expect(mail.sendResetPasswordLink).not.toHaveBeenCalled();
      expect(prisma.redefinicoes_Senha.create).not.toHaveBeenCalled();
    });

    it('NÃO altera a senha no momento da solicitação para Síndico', async () => {
      prisma.users.findFirst.mockResolvedValue({
        id: 10,
        login: 'sindico@exemplo.com',
        sindicos: [{ id: 1, name: 'Síndico Teste', id_condominio: 2 }],
      });
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });
      prisma.redefinicoes_Senha.create.mockResolvedValue({ id: 1 });

      const res = await service.solicitarRedefinicaoSenha('sindico@exemplo.com', 'sindico', '192.168.1.1');

      expect(res.success).toBe(true);
      expect(prisma.users.update).not.toHaveBeenCalled(); // Senha NÃO deve ser alterada aqui!
      expect(prisma.redefinicoes_Senha.updateMany).toHaveBeenCalledWith({
        where: { id_conta: 10, papel: 'sindico', usado_em: null },
        data: { usado_em: expect.any(Date) },
      });
      expect(prisma.redefinicoes_Senha.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id_conta: 10,
          papel: 'sindico',
          token_hash: expect.any(String),
          expira_em: expect.any(Date),
          ip: '192.168.1.1',
        }),
      });

      // Aguarda despacho do setImmediate (timing attack neutralization)
      await new Promise((r) => setImmediate(r));
      expect(mail.sendResetPasswordLink).toHaveBeenCalledWith(
        'sindico@exemplo.com',
        expect.any(String),
        'Síndico',
      );
    });

    it('solicita redefinição com sucesso para Morador', async () => {
      prisma.moradores.findFirst.mockResolvedValue({ id: 5, email: 'morador@exemplo.com' });
      prisma.users.findFirst.mockResolvedValue({ id: 20, login: 'morador@exemplo.com' });
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });
      prisma.redefinicoes_Senha.create.mockResolvedValue({ id: 2 });

      const res = await service.solicitarRedefinicaoSenha('morador@exemplo.com', 'morador');

      expect(res.success).toBe(true);
      expect(prisma.users.update).not.toHaveBeenCalled();

      await new Promise((r) => setImmediate(r));
      expect(mail.sendResetPasswordLink).toHaveBeenCalledWith(
        'morador@exemplo.com',
        expect.any(String),
        'Morador',
      );
    });

    it('solicita redefinição com sucesso para Funcionário', async () => {
      prisma.funcionarios_Portaria.findFirst.mockResolvedValue({
        id: 30,
        login: 'porteiro@exemplo.com',
        id_condominio: 2,
      });
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });
      prisma.redefinicoes_Senha.create.mockResolvedValue({ id: 3 });

      const res = await service.solicitarRedefinicaoSenha('porteiro@exemplo.com', 'funcionario');

      expect(res.success).toBe(true);
      expect(prisma.funcionarios_Portaria.update).not.toHaveBeenCalled();

      await new Promise((r) => setImmediate(r));
      expect(mail.sendResetPasswordLink).toHaveBeenCalledWith(
        'porteiro@exemplo.com',
        expect.any(String),
        'Funcionário',
      );
    });

    it('limita a 3 solicitações por hora por conta e papel para prevenir spam na caixa de entrada', async () => {
      prisma.users.findFirst.mockResolvedValue({
        id: 10,
        login: 'sindico@exemplo.com',
        sindicos: [{ id: 1, name: 'Síndico Teste', id_condominio: 2 }],
      });
      prisma.redefinicoes_Senha.count.mockResolvedValue(3); // Já atingiu 3 na última hora

      const res = await service.solicitarRedefinicaoSenha('sindico@exemplo.com', 'sindico');

      expect(res.success).toBe(true);
      expect(prisma.redefinicoes_Senha.count).toHaveBeenCalledWith({
        where: {
          id_conta: 10,
          papel: 'sindico',
          criado_em: { gte: expect.any(Date) },
        },
      });
      expect(prisma.redefinicoes_Senha.create).not.toHaveBeenCalled();

      await new Promise((r) => setImmediate(r));
      expect(mail.sendResetPasswordLink).not.toHaveBeenCalled();
    });
  });

  describe('confirmarRedefinicaoSenha', () => {
    it('rejeita requisições sem token ou sem nova senha', async () => {
      await expect(service.confirmarRedefinicaoSenha('', 'nova123')).rejects.toThrow(BadRequestException);
      await expect(service.confirmarRedefinicaoSenha('tokenValido', '')).rejects.toThrow(BadRequestException);
    });

    it('rejeita senha com menos de 6 caracteres', async () => {
      await expect(service.confirmarRedefinicaoSenha('tokenValido', '12345')).rejects.toThrow(
        /mínimo 6 caracteres/i,
      );
    });

    it('funcionário e síndico: recusa senha fraca (8+ e não comum) sem gastar o link', async () => {
      for (const papel of ['funcionario', 'sindico']) {
        prisma.redefinicoes_Senha.updateMany.mockClear();
        prisma.redefinicoes_Senha.findFirst.mockResolvedValue({ id: 7, papel, id_conta: 1 });
        for (const fraca of ['abcdef', 'admin123', '1234567']) {
          await expect(service.confirmarRedefinicaoSenha('tokenValido', fraca)).rejects.toThrow(
            /pelo menos 8 caracteres/i,
          );
        }
        // o link continua valendo: a recusa vem antes de marcá-lo como usado
        expect(prisma.redefinicoes_Senha.updateMany).not.toHaveBeenCalled();
      }
    });

    it('morador (só app) continua aceitando senha de 6 caracteres', async () => {
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({ id: 7, papel: 'morador', id_conta: 1 });
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });
      // chega até a conferência do token (inválido no mock), sem cair na regra de senha fraca
      await expect(service.confirmarRedefinicaoSenha('tokenValido', 'abcdef')).rejects.toThrow(
        /inválido ou expirado/i,
      );
    });

    it('rejeita token inválido ou não encontrado', async () => {
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.confirmarRedefinicaoSenha('tokenInvalido', 'novaSenha123')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejeita token já utilizado ou expirado', async () => {
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.confirmarRedefinicaoSenha('tokenExpirado', 'novaSenha123')).rejects.toThrow(
        /inválido ou expirado/i,
      );
    });

    it('impede uso concorrente do mesmo token via updateMany atômico (race condition)', async () => {
      const rawToken = 'token-duplo-clique';
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');

      // Simula que outra requisição já usou o token uma fração de segundo antes
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.confirmarRedefinicaoSenha(rawToken, 'NovaSenha@123')).rejects.toThrow(
        /inválido ou expirado/i,
      );
      expect(prisma.redefinicoes_Senha.updateMany).toHaveBeenCalledWith({
        where: {
          OR: [
            { token_hash: tokenHash },
            { reset_token_hash: tokenHash },
          ],
          usado_em: null,
          expira_em: { gt: expect.any(Date) },
        },
        data: {
          usado_em: expect.any(Date),
        },
      });
      expect(prisma.users.update).not.toHaveBeenCalled();
    });

    it('redefine senha de Morador com hash bcrypt e grava auditoria com dados do morador', async () => {
      const rawToken = 'segredo-32-bytes-aleatorio';
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');

      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 1 });
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 101,
        papel: 'morador',
        id_conta: 55,
        token_hash: tokenHash,
        expira_em: new Date(Date.now() + 15 * 60 * 1000),
        usado_em: new Date(),
        ip: '189.10.20.30',
      });
      prisma.moradores.findFirst.mockResolvedValue({
        id_condominio: 15,
        nome: 'Morador João',
        email: 'joao@morador.com',
      });

      prisma.users.update.mockResolvedValue({ id: 55 });
      prisma.moradores.findMany.mockResolvedValue([{ id: 3, id_condominio: 15 }]);
      // Também mora em outra unidade de outro condomínio: a redefinição fica nos dois.
      prisma.apartamentos_Users.findMany.mockResolvedValue([{ apartamento: { id_condominio: 16 } }]);

      const res = await service.confirmarRedefinicaoSenha(rawToken, 'MinhaNovaSenha@2026');

      // R6: o segredo do QR do app e os passes da carteira emitidos antes caem com os tokens.
      expect(prisma.moradores.findMany).toHaveBeenCalledWith({ where: { id_user: 55 }, select: { id: true } });
      expect(prisma.credenciais_Acesso.updateMany).toHaveBeenCalledWith({
        where: { tipo_pessoa: 'morador', id_pessoa: { in: [3] }, revogada_em: null },
        data: { revogada_em: expect.any(Date) },
      });

      expect(res.success).toBe(true);
      expect(prisma.users.update).toHaveBeenCalledWith({
        where: { id: 55 },
        data: {
          password: expect.stringMatching(/^\$2[aby]\$/),
          // Derruba os tokens emitidos antes da redefinição (JwtStrategy compara o iat).
          senha_alterada_em: expect.any(Date),
          sessao_versao: { increment: 1 },
        },
      });

      // Valida que a senha salva realmente corresponde à nova senha via bcrypt
      const savedHash = prisma.users.update.mock.calls[0][0].data.password;
      const isMatch = await bcrypt.compare('MinhaNovaSenha@2026', savedHash);
      expect(isMatch).toBe(true);

      // Auditoria pelo AuditoriaService em cada condomínio do vínculo, sem o IP do pedido do código.
      const linhas = auditoria.registrar.mock.calls.map((c: any[]) => c[0]);
      expect(linhas).toEqual([
        expect.objectContaining({
          id_condominio: 15,
          usuario_nome: 'Morador João',
          usuario_email: 'joao@morador.com',
          autor_id: 55,
          autor_tipo: 'user',
          acao: 'UPDATE',
          modulo: 'auth',
          entidade_id: 55,
          descricao: 'Senha redefinida pelo link de e-mail',
        }),
        expect.objectContaining({ id_condominio: 16, entidade_id: 55 }),
      ]);
      for (const l of linhas) expect(l.ip).toBeUndefined();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('redefine senha de Funcionário com hash bcrypt na tabela Funcionarios_Portaria e grava auditoria', async () => {
      const rawToken = 'token-porteiro';
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');

      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 1 });
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 102,
        papel: 'funcionario',
        id_conta: 77,
        token_hash: tokenHash,
        expira_em: new Date(Date.now() + 15 * 60 * 1000),
        usado_em: new Date(),
        ip: '200.50.60.70',
      });

      prisma.funcionarios_Portaria.findFirst.mockResolvedValue({
        id: 77,
        id_condominio: 8,
        nome: 'Porteiro Marcos',
        login: 'porteiro_marcos',
        email: 'marcos@portaria.com',
      });
      prisma.funcionarios_Portaria.update.mockResolvedValue({ id: 77 });

      const res = await service.confirmarRedefinicaoSenha(rawToken, 'SenhaFortePorteiro123');

      expect(res.success).toBe(true);
      expect(prisma.funcionarios_Portaria.update).toHaveBeenCalledWith({
        where: { id: 77 },
        data: {
          password: expect.stringMatching(/^\$2[aby]\$/),
        },
      });
      expect(auditoria.registrar.mock.calls.map((c: any[]) => c[0])).toEqual([
        expect.objectContaining({
          id_condominio: 8,
          usuario_nome: 'Porteiro Marcos',
          usuario_email: 'marcos@portaria.com',
          autor_id: 77,
          autor_tipo: 'funcionario_portaria',
          entidade_id: 77,
        }),
      ]);
      expect(auditoria.registrar.mock.calls[0][0].ip).toBeUndefined();
    });

    it('redefine senha de Síndico e registra id_condominio real na auditoria', async () => {
      const rawToken = 'token-sindico';
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');

      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 1 });
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 103,
        papel: 'sindico',
        id_conta: 10,
        token_hash: tokenHash,
        expira_em: new Date(Date.now() + 15 * 60 * 1000),
        usado_em: new Date(),
        ip: '177.10.20.30',
      });
      // Síndico de dois condomínios: antes só o primeiro ganhava a linha.
      prisma.sindicos_Condominios.findMany.mockResolvedValue([{ id_condominio: 99 }, { id_condominio: 100 }]);
      prisma.users.findUnique.mockResolvedValue({ name: 'Síndico Fernando', email: 'fernando@sindico.com' });
      prisma.users.update.mockResolvedValue({ id: 10 });

      const res = await service.confirmarRedefinicaoSenha(rawToken, 'SenhaSuperSegura2026!');

      // Síndico que também mora no condomínio: as credenciais de morador da conta caem (R6).
      expect(prisma.moradores.findMany).toHaveBeenCalledWith({ where: { id_user: 10 }, select: { id: true } });

      expect(res.success).toBe(true);
      expect(prisma.users.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          password: expect.stringMatching(/^\$2[aby]\$/),
          // Derruba os tokens emitidos antes da redefinição (JwtStrategy compara o iat).
          senha_alterada_em: expect.any(Date),
          sessao_versao: { increment: 1 },
        },
      });
      expect(auditoria.registrar.mock.calls.map((c: any[]) => c[0])).toEqual([
        expect.objectContaining({
          id_condominio: 99,
          usuario_nome: 'Síndico Fernando',
          usuario_email: 'fernando@sindico.com',
          entidade_id: 10,
          modulo: 'auth',
        }),
        expect.objectContaining({ id_condominio: 100, entidade_id: 10 }),
      ]);
    });

    it('redefinição por código: descrição diz código; conta sem vínculo não grava (nunca id_condominio 0)', async () => {
      const rawToken = 'reset-do-codigo';
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 104, papel: 'morador', id_conta: 56, token_hash: 'outro', reset_token_hash: tokenHash,
        expira_em: new Date(Date.now() + 60_000), usado_em: new Date(), ip: '1.1.1.1',
      });
      prisma.moradores.findFirst.mockResolvedValue(null);
      prisma.users.findUnique.mockResolvedValue({ name: 'Sem Vinculo', email: 'sv@x.com' });
      prisma.users.update.mockResolvedValue({ id: 56 });

      await service.confirmarRedefinicaoSenha(rawToken, 'OutraSenha#2026');
      expect(auditoria.registrar).not.toHaveBeenCalled();

      prisma.moradores.findMany.mockResolvedValue([{ id: 4, id_condominio: 21 }]);
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 105, papel: 'morador', id_conta: 56, token_hash: 'outro', reset_token_hash: tokenHash,
        expira_em: new Date(Date.now() + 60_000), usado_em: new Date(), ip: '1.1.1.1',
      });
      await service.confirmarRedefinicaoSenha(rawToken, 'OutraSenha#2026');
      expect(auditoria.registrar.mock.calls.map((c: any[]) => [c[0].id_condominio, c[0].descricao])).toEqual([
        [21, 'Senha redefinida por código de e-mail'],
      ]);
    });

    describe('funcionário com conta de app (Users pelo mesmo login)', () => {
      const prepara = (contas: { sindicos?: number; moradores?: number; unidades?: number; equipeFora?: number }) => {
        const rawToken = 'token-porteiro-app';
        const tokenHash = createHash('sha256').update(rawToken).digest('hex');
        prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
          id: 110, papel: 'funcionario', id_conta: 77, token_hash: tokenHash,
          expira_em: new Date(Date.now() + 15 * 60 * 1000), usado_em: new Date(), ip: '1.2.3.4',
        });
        prisma.funcionarios_Portaria.findFirst.mockResolvedValue({
          id: 77, id_condominio: 8, nome: 'Porteiro Marcos', login: 'marcos@portaria.com', email: 'marcos@portaria.com',
        });
        prisma.funcionarios_Portaria.update.mockResolvedValue({ id: 77 });
        prisma.users.findFirst.mockResolvedValue({ id: 300, login: 'marcos@portaria.com', password: '$2b$04$antiga' });
        prisma.sindicos = { count: jest.fn().mockResolvedValue(0) };
        prisma.sindicos_Condominios.count = jest.fn().mockResolvedValue(contas.sindicos ?? 0);
        prisma.moradores.count = jest.fn().mockResolvedValue(contas.moradores ?? 0);
        prisma.apartamentos_Users.count = jest.fn().mockResolvedValue(contas.unidades ?? 0);
        prisma.funcionarios = { count: jest.fn().mockResolvedValue(contas.equipeFora ?? 0), findFirst: jest.fn().mockResolvedValue(null) };
        return rawToken;
      };

      it('conta só da equipe deste condomínio: Users recebe a nova senha e senha_alterada_em', async () => {
        const rawToken = prepara({});

        await service.confirmarRedefinicaoSenha(rawToken, 'SenhaNovaPorteiro1');

        expect(prisma.users.update).toHaveBeenCalledWith({
          where: { id: 300 },
          data: { password: expect.stringMatching(/^\$2[aby]\$/), senha_alterada_em: expect.any(Date) },
        });
        const hashPortaria = prisma.funcionarios_Portaria.update.mock.calls[0][0].data.password;
        expect(prisma.users.update.mock.calls[0][0].data.password).toBe(hashPortaria);
      });

      it('conta com outros papéis (morador): só senha_alterada_em, a senha da conta não muda', async () => {
        const rawToken = prepara({ moradores: 1 });

        await service.confirmarRedefinicaoSenha(rawToken, 'SenhaNovaPorteiro1');

        expect(prisma.users.update).toHaveBeenCalledWith({
          where: { id: 300 },
          data: { senha_alterada_em: expect.any(Date) },
        });
      });
    });

  });

  describe('Recuperação de Senha por Código de 6 Dígitos no App Mobile', () => {
    it('solicitarCodigoRedefinicao: gera código de 6 dígitos, hash bcrypt, ticket_id e envia e-mail para morador', async () => {
      mail.sendResetPasswordCode = jest.fn().mockResolvedValue(undefined);
      prisma.users.findFirst.mockResolvedValue({
        id: 55,
        login: 'morador@click.com',
        moradores: [{ id: 12, nome: 'João Morador', id_condominio: 3 }],
      });
      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 0 });
      prisma.redefinicoes_Senha.create.mockResolvedValue({ id: 201 });

      const res = await service.solicitarCodigoRedefinicao('morador@click.com', 'morador', '189.100.86.130');

      expect(res.success).toBe(true);
      expect(res.ticket_id).toBeDefined();
      expect(res.email_masked).toBe('mo****@click.com');
      expect(res.expira_em_segundos).toBe(600);

      expect(prisma.redefinicoes_Senha.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id_conta: 55,
          papel: 'morador',
          ticket_id: expect.any(String),
          codigo_hash: expect.stringMatching(/^\$2[aby]\$/),
          tentativas: 0,
          expira_em: expect.any(Date),
          ip: '189.100.86.130',
        }),
      });
    });

    it('solicitarCodigoRedefinicao: retorna sucesso fictício quando conta não existe (anti-timing e anti-enumeração)', async () => {
      prisma.users.findFirst.mockResolvedValue(null);

      const res = await service.solicitarCodigoRedefinicao('fantasma@click.com', 'morador');

      expect(res.success).toBe(true);
      expect(res.ticket_id).toBeDefined();
      expect(res.email_masked).toBe('fa****@click.com');
      expect(prisma.redefinicoes_Senha.create).not.toHaveBeenCalled();
    });

    it('validarCodigoRedefinicao: lança erro se ticket não existir ou estiver expirado', async () => {
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue(null);

      await expect(service.validarCodigoRedefinicao('ticket-invalido', '123456')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('validarCodigoRedefinicao: bloqueia (resposta igual às demais falhas) se tentativas >= 5', async () => {
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 301,
        ticket_id: 'ticket-123',
        tentativas: 5,
        codigo_hash: await bcrypt.hash('123456', 10),
      });

      await expect(service.validarCodigoRedefinicao('ticket-123', '123456')).rejects.toThrow(
        'Código incorreto ou expirado. Confira o código ou solicite um novo.',
      );
    });

    it('validarCodigoRedefinicao: incrementa tentativas (sem informar o restante) se código incorreto', async () => {
      const hash = await bcrypt.hash('654321', 10);
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 302,
        ticket_id: 'ticket-123',
        tentativas: 1,
        codigo_hash: hash,
      });

      await expect(service.validarCodigoRedefinicao('ticket-123', '000000')).rejects.toThrow(
        'Código incorreto ou expirado. Confira o código ou solicite um novo.',
      );

      // A tentativa é reservada (condicional ao limite) antes do bcrypt.
      expect(prisma.redefinicoes_Senha.updateMany).toHaveBeenCalledWith({
        where: { id: 302, usado_em: null, tentativas: { lt: 5 }, expira_em: { gt: expect.any(Date) } },
        data: { tentativas: { increment: 1 } },
      });
    });

    it('validarCodigoRedefinicao: emite reset_token quando código de 6 dígitos estiver correto', async () => {
      const hash = await bcrypt.hash('889900', 10);
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 303,
        ticket_id: 'ticket-correto',
        tentativas: 0,
        codigo_hash: hash,
      });
      const res = await service.validarCodigoRedefinicao('ticket-correto', '889900');

      expect(res.success).toBe(true);
      expect(res.reset_token).toBeDefined();
      expect(prisma.redefinicoes_Senha.updateMany).toHaveBeenCalledWith({
        where: { id: 303, usado_em: null },
        data: expect.objectContaining({
          verificado_em: expect.any(Date),
          reset_token_hash: expect.any(String),
        }),
      });
    });

    it('confirmarRedefinicaoSenha: aceita reset_token gerado pelo código e retorna payload de auto-login', async () => {
      const resetToken = 'reset-token-valido-123';
      const resetTokenHash = createHash('sha256').update(resetToken).digest('hex');

      prisma.redefinicoes_Senha.updateMany.mockResolvedValue({ count: 1 });
      prisma.redefinicoes_Senha.findFirst.mockResolvedValue({
        id: 401,
        papel: 'morador',
        id_conta: 77,
        reset_token_hash: resetTokenHash,
        token_hash: null,
        expira_em: new Date(Date.now() + 10 * 60 * 1000),
      });
      prisma.users.findUnique.mockResolvedValue({ id: 77, name: 'Morador Logado', email: 'morador@click.com', photo: '' });
      prisma.moradores.findFirst.mockResolvedValue({ id: 10, nome: 'Morador Logado', id_condominio: 5 });
      prisma.users.update.mockResolvedValue({ id: 77 });

      const res = await service.confirmarRedefinicaoSenha(resetToken, 'NovaSenha@2026', 'morador');

      expect(res.success).toBe(true);
      expect(res.token).toBeDefined();
      expect(res.user).toBeDefined();
      expect(res.user.nome).toBe('Morador Logado');
      expect(prisma.users.update).toHaveBeenCalled();
    });
  });
});

