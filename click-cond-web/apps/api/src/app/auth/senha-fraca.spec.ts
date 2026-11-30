import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { MSG_SENHA_FRACA, senhaFraca } from './senha-fraca.util';

describe('senhaFraca', () => {
  it.each(['curta', '1234567', 'admin123', '12345678', 'Senha123', 'PASSWORD', 'prestare123'])('recusa %s', (s) => {
    expect(senhaFraca(s)).toBe(true);
  });
  it('recusa senha igual ao login, sem diferenciar caixa', () => {
    expect(senhaFraca('joaoportaria', 'JoaoPortaria')).toBe(true);
  });
  it('aceita senha boa', () => {
    expect(senhaFraca('Nova#1234', 'joao')).toBe(false);
  });
});

describe('AuthService.changePassword — senha mínima 8 e comuns', () => {
  let hash: string;
  beforeAll(async () => { hash = await bcrypt.hash('atual', 4); });

  function build() {
    const prisma: any = {
      isConnected: true,
      users: { findUnique: jest.fn(async () => ({ id: 6, email: 'sind@x.com', password: hash })), update: jest.fn() },
      funcionarios_Portaria: { findUnique: jest.fn(async () => ({ id: 6, login: 'porteiro1', password: hash })), update: jest.fn() },
    };
    prisma.users.findFirst = jest.fn(async () => null);
    prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    return { svc: new AuthService(prisma, { sign: jest.fn(() => 't') } as any, {} as any), prisma };
  }
  const sessao: any = { sub: 6, nome: 'P', id_condominio: 1, tipo_sub: 'funcionario_portaria' };

  it.each(['1234567', 'admin123', '12345678', 'password'])('porteiro: %s vira 400 com a mensagem da regra', async (nova) => {
    const { svc, prisma } = build();
    await expect(svc.changePassword(6, 'atual', nova, undefined, sessao)).rejects.toThrow(MSG_SENHA_FRACA);
    expect(prisma.funcionarios_Portaria.update).not.toHaveBeenCalled();
  });

  it('porteiro: senha igual ao login é recusada', async () => {
    const { svc } = build();
    await expect(svc.changePassword(6, 'atual', 'Porteiro1', undefined, sessao)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('síndico: senha comum é recusada', async () => {
    const { svc, prisma } = build();
    await expect(svc.changePassword(6, 'atual', 'senha123', 'Sindico', sessao)).rejects.toThrow(MSG_SENHA_FRACA);
    expect(prisma.users.update).not.toHaveBeenCalled();
  });
});
