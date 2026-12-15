import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AreasSociaisService } from './areas-sociais.service';
import { AreasSociaisController } from './areas-sociais.controller';
import { TenantAccessService } from '../auth/tenant-access.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { operadorComFake } from '../auth/testing/operador-com.fake';

/**
 * Detalhe da reserva no console (dono, 15/12): ao clicar no card da fila, o
 * porteiro/síndico vê a reserva inteira e o titular — nome, foto, contato e
 * os outros moradores da unidade. Mesmas travas da fila (operador + tenant) e
 * nada além do que a tela Moradores já mostra ao operador (sem CPF).
 */
describe('AreasSociaisService.getAgendamentoDetalhe — detalhe da reserva no console', () => {
  const porteiro: JwtPayload = { sub: 6, nome: 'João Junior', id_condominio: 2 } as any;
  const morador: JwtPayload = { sub: 5, typeAccess: 'Morador', user: { id: 5, typeAccess: 'Morador' } } as any;
  const porteiroOutroCond: JwtPayload = { sub: 7, nome: 'Outro', id_condominio: 9 } as any;

  const area = {
    id: 30, nome: 'Salão de festas', id_condominio: 2, capacidade: 40, precisa_autorizacao: 1,
    precisa_pagamento: 1, exige_confirmacao: 1, controle_acesso_facial: 1, limite_mensal_apto: 2,
    regras: 'Som até 22h.',
  };

  function reservaBd(over: Record<string, unknown> = {}) {
    return {
      id: 77, id_area_social: 30, id_user: 5, id_apartamento: 100, status: 'aprovado',
      data: new Date(Date.UTC(2026, 11, 20)), hora_de: new Date(1970, 0, 1, 18, 0), hora_ate: new Date(1970, 0, 1, 22, 0),
      convidados: 25, confirmada_em: null, lembrete_enviado_em: null,
      aprovado_por_nome: 'Síndica Ana', aprovado_em: new Date(Date.UTC(2026, 11, 15, 18, 0)),
      motivo_recusa: null, criado_por_nome: 'Portaria · João Junior',
      created_at: new Date(Date.UTC(2026, 11, 15, 17, 41)), updated_at: new Date(Date.UTC(2026, 11, 15, 18, 0)),
      area: { ...area },
      apartamento: { id: 100, bloco: 'A', apto: '106' },
      user: { id: 5, name: 'Maria Conta', email: 'conta@x.com', phone: '11900000000', photo: 'https://bucket/u5.jpg' },
      ...over,
    };
  }

  function build(opts: { reserva?: any; moradoresDoTitular?: any[]; vinculos?: any[]; foraDoCondominio?: boolean; flags?: Parameters<typeof operadorComFake>[0] } = {}) {
    const prisma: any = {
      isConnected: true,
      areas_Sociais_Agendamentos: {
        findUnique: jest.fn(async () => (opts.reserva === undefined ? reservaBd() : opts.reserva)),
      },
      moradores: {
        findMany: jest.fn(async () =>
          opts.moradoresDoTitular ?? [
            { id: 900, nome: 'Maria Silva', tipo: 'proprietario', bloco: 'A', apartamento: '106', telefone: '11988887777', email: 'maria@x.com', foto_pessoa: 'https://bucket/m900.jpg', documento: '12345678900', data_nascimento: new Date(1980, 1, 1) },
          ],
        ),
        count: jest.fn(async () => (opts.foraDoCondominio ? 1 : 0)),
      },
      apartamentos_Users: {
        findMany: jest.fn(async () =>
          opts.vinculos ?? [
            { id_user: 5, tipo: 'proprietario', user: { moradores: [{ id: 900, nome: 'Maria Silva', tipo: 'proprietario', bloco: 'A', apartamento: '106' }] } },
            { id_user: 8, tipo: 'dependente', user: { moradores: [{ id: 901, nome: 'Pedro Silva', tipo: 'dependente', bloco: 'A', apartamento: '106' }] } },
            // Vínculo sem cadastro neste condomínio: resíduo, fica de fora (como na lista de moradores).
            { id_user: 12, tipo: 'inquilino', user: { moradores: [] } },
          ],
        ),
        count: jest.fn(async () => 0),
      },
      sindicos_Condominios: { count: jest.fn(async () => 0), findFirst: jest.fn(async () => null) },
      funcionarios: { count: jest.fn(async () => 0), findFirst: jest.fn(async () => null) },
    };
    // Tenant real (posse pelo condomínio do token) + flags do funcionário do app pelo fake.
    const tenant = Object.assign(new TenantAccessService(prisma), operadorComFake(opts.flags ?? {}));
    const svc = new AreasSociaisService(prisma, {} as any, {} as any, {} as any, tenant);
    return { svc, prisma };
  }

  it('devolve a reserva, as regras do espaço, o titular e os outros moradores da unidade', async () => {
    const { svc } = build();
    const d: any = await svc.getAgendamentoDetalhe(77, porteiro);
    expect(d).toMatchObject({
      id: 77, nomeArea: 'Salão de festas', status: 'aprovado', bloco: 'A', apto: '106',
      horaDe: '18:00', horaAte: '22:00', convidados: 25,
      criado_por: 'Portaria · João Junior', aprovado_por_nome: 'Síndica Ana',
      exige_confirmacao: true,
    });
    expect(d.data_criacao).toMatch(/15\/12\/2026 às \d\d:41/);
    expect(d.area).toEqual({
      id: 30, nome: 'Salão de festas', capacidade: 40, precisa_autorizacao: true, precisa_pagamento: true,
      exige_confirmacao: true, facial_por_reserva: true, limite_mensal_apto: 2, regras: 'Som até 22h.',
    });
    expect(d.titular).toEqual({
      id_morador: 900, nome: 'Maria Silva', tipo: 'proprietario', telefone: '11988887777',
      email: 'maria@x.com', foto_pessoa: 'https://bucket/m900.jpg', vinculado_a_unidade: true,
    });
    expect(d.outros_moradores).toEqual([{ nome: 'Pedro Silva', tipo: 'dependente' }]);
    // Agendada pela portaria em nome da unidade: o titular não é quem pediu.
    expect(d.em_nome_da_unidade).toBe(true);
  });

  it('não entrega CPF, data de nascimento nem dados de acesso do morador', async () => {
    const { svc } = build();
    const texto = JSON.stringify(await svc.getAgendamentoDetalhe(77, porteiro));
    expect(texto).not.toContain('12345678900');
    expect(texto).not.toMatch(/documento|cpf|data_nascimento|tag_rfid|qrcode/);
  });

  it('reserva feita pelo próprio morador no app não vem marcada como "em nome da unidade"', async () => {
    const { svc } = build({ reserva: reservaBd({ criado_por_nome: 'Maria Conta' }) });
    const d: any = await svc.getAgendamentoDetalhe(77, porteiro);
    expect(d.em_nome_da_unidade).toBe(false);
  });

  it('sem e-mail/telefone/foto no cadastro daqui, usa os da conta só se ela não é de outro condomínio', async () => {
    const semContato = [{ id: 900, nome: 'Maria Silva', tipo: null, bloco: 'A', apartamento: '106', telefone: null, email: null, foto_pessoa: null }];
    const local = build({ moradoresDoTitular: semContato });
    const d1: any = await local.svc.getAgendamentoDetalhe(77, porteiro);
    expect(d1.titular).toMatchObject({ telefone: '11900000000', email: 'conta@x.com', foto_pessoa: 'https://bucket/u5.jpg', tipo: 'proprietario' });

    const compartilhada = build({ moradoresDoTitular: semContato, foraDoCondominio: true });
    const d2: any = await compartilhada.svc.getAgendamentoDetalhe(77, porteiro);
    expect(d2.titular).toMatchObject({ telefone: null, email: null, foto_pessoa: null });
  });

  it('titular sem cadastro de morador aqui (reserva no nome do operador): só o nome, fora da unidade', async () => {
    const { svc } = build({
      reserva: reservaBd({ id_user: 50, user: { id: 50, name: 'Síndica Ana', email: 'ana@x.com', phone: '1197', photo: null }, criado_por_nome: 'Síndica Ana' }),
      moradoresDoTitular: [],
    });
    const d: any = await svc.getAgendamentoDetalhe(77, porteiro);
    expect(d.titular).toEqual({
      id_morador: null, nome: 'Síndica Ana', tipo: null, telefone: null, email: null, foto_pessoa: null, vinculado_a_unidade: false,
    });
    expect(d.outros_moradores.map((m: any) => m.nome)).toEqual(['Maria Silva', 'Pedro Silva']);
  });

  it('dono que excluiu a conta (id_user nulo): titular nulo, a reserva continua', async () => {
    const { svc } = build({ reserva: reservaBd({ id_user: null, user: null }) });
    const d: any = await svc.getAgendamentoDetalhe(77, porteiro);
    expect(d.titular).toBeNull();
    expect(d.id).toBe(77);
  });

  it('recusa morador (não é ferramenta dele)', async () => {
    const { svc, prisma } = build();
    await expect(svc.getAgendamentoDetalhe(77, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.areas_Sociais_Agendamentos.findUnique).not.toHaveBeenCalled();
  });

  it('recusa operador de outro condomínio e não lê os moradores', async () => {
    const { svc, prisma } = build();
    await expect(svc.getAgendamentoDetalhe(77, porteiroOutroCond)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.moradores.findMany).not.toHaveBeenCalled();
    expect(prisma.apartamentos_Users.findMany).not.toHaveBeenCalled();
  });

  it('reserva inexistente: 404', async () => {
    const { svc } = build({ reserva: null });
    await expect(svc.getAgendamentoDetalhe(123, porteiro)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('permissões (regra F3-4 do dono, 11/12)', () => {
    const funcionarioApp: JwtPayload = { sub: 6, nome: 'Zelador', id_condominio: 2, typeAccess: 'Funcionario' } as any;
    const sindico: JwtPayload = { sub: 50, nome: 'Síndica Ana', id_condominio: 2, typeAccess: 'Sindico' } as any;

    it('funcionário do app sem a flag areas_sociais: 403, sem ler moradores', async () => {
      const { svc, prisma } = build({ flags: { apartamentos: true } });
      await expect(svc.getAgendamentoDetalhe(77, funcionarioApp)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.moradores.findMany).not.toHaveBeenCalled();
    });

    it('funcionário com areas_sociais mas sem apartamentos: detalhe sem telefone, e-mail e foto', async () => {
      const { svc } = build({ flags: { areas_sociais: true } });
      const d: any = await svc.getAgendamentoDetalhe(77, funcionarioApp);
      expect(d.titular).toMatchObject({ nome: 'Maria Silva', tipo: 'proprietario', telefone: null, email: null, foto_pessoa: null });
      expect(JSON.stringify(d)).not.toMatch(/11988887777|maria@x\.com|m900\.jpg|11900000000|conta@x\.com|u5\.jpg/);
      expect(d.outros_moradores).toEqual([{ nome: 'Pedro Silva', tipo: 'dependente' }]);
    });

    it('funcionário com areas_sociais e apartamentos: com contato e foto', async () => {
      const { svc } = build({ flags: { areas_sociais: true, apartamentos: true } });
      const d: any = await svc.getAgendamentoDetalhe(77, funcionarioApp);
      expect(d.titular).toMatchObject({ telefone: '11988887777', email: 'maria@x.com', foto_pessoa: 'https://bucket/m900.jpg' });
    });

    it.each([
      ['síndico', sindico],
      ['porteiro do console', porteiro],
    ])('%s continua vendo contato e foto (sem depender de flag)', async (_rotulo, token) => {
      const { svc } = build();
      const d: any = await svc.getAgendamentoDetalhe(77, token);
      expect(d.titular).toMatchObject({ telefone: '11988887777', email: 'maria@x.com', foto_pessoa: 'https://bucket/m900.jpg' });
    });
  });

  it('controller expõe GET agendamento/detalhe?id= e repassa id numérico e o token', async () => {
    const service: any = { getAgendamentoDetalhe: jest.fn(async () => ({ id: 77 })) };
    const ctrl = new AreasSociaisController(service);
    await ctrl.getAgendamentoDetalhe('77', porteiro);
    expect(service.getAgendamentoDetalhe).toHaveBeenCalledWith(77, porteiro);
  });
});
