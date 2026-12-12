import { operadorComFake } from '../auth/testing/operador-com.fake';
import { ForbiddenException } from '@nestjs/common';
import { MoradoresController } from './moradores.controller';
import { MoradoresService } from './moradores.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * `condominios/:idCondominio/moradores` é o console da portaria: cadastro do
 * prédio inteiro, com nome, CPF, telefone, e-mail e unidade. O TenantGuard
 * confere o condomínio da rota, mas morador também pertence a ele.
 *
 * A rota mais crítica era `POST /link-user`, que nem recebia o usuário
 * autenticado. Ela cria a linha em Apartamentos_Users — a tabela pela qual
 * TODO o isolamento do sistema decide de quem é cada apartamento. Um morador
 * vinculava a si mesmo a qualquer unidade e passava a enxergar visitantes,
 * financeiro e histórico do vizinho: uma chave-mestra que anulava as demais
 * regras, por mais corretas que fossem.
 */
describe('Console de moradores — exige operador', () => {
  const morador: JwtPayload = { sub: 10, nome: 'Morador', typeAccess: 'Morador' };
  const sindico: JwtPayload = { sub: 11, nome: 'Síndico', typeAccess: 'Sindico' };
  const porteiro: JwtPayload = { sub: 12, nome: 'Porteiro', id_condominio: 1 };

  function build(flags: Parameters<typeof operadorComFake>[0] = {}) {
    const service: any = {
      findAll: jest.fn(async () => []),
      findOne: jest.fn(async () => ({ id: 5, id_condominio: 1 })),
      atividade: jest.fn(async () => ({})),
      exportExcel: jest.fn(async () => Buffer.from('')),
      listSindicosCondominio: jest.fn(async () => []),
      importBulk: jest.fn(async () => ({ ok: true })),
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      remove: jest.fn(async () => ({ success: true })),
      linkExistingUser: jest.fn(async () => ({ ok: true })),
      sendCredentials: jest.fn(async () => ({ ok: true })),
    };
    const tenant: any = {
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
      ...operadorComFake(flags),
    };
    return { ctrl: new MoradoresController(service, tenant), service };
  }

  it('NEGA morador vincular usuário a apartamento (escalada de privilégio)', () => {
    const { ctrl, service } = build();
    expect(() => ctrl.linkUser(1, { id_user: 10, id_apartamento: 99 }, morador))
      .toThrow(ForbiddenException);
    expect(service.linkExistingUser).not.toHaveBeenCalled();
  });

  it('NEGA morador listar o cadastro do prédio', () => {
    const { ctrl, service } = build();
    expect(() => ctrl.list(1, morador)).toThrow(ForbiddenException);
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('NEGA morador exportar a planilha de moradores', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.exportExcel(1, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.exportExcel).not.toHaveBeenCalled();
  });

  it('NEGA morador abrir a ficha de outro morador', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.get(5, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findOne).not.toHaveBeenCalled();
  });

  it('NEGA morador ver o dossiê de atividade de outro morador', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.atividade(5, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.atividade).not.toHaveBeenCalled();
  });

  it('NEGA morador criar, editar e remover morador', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.create(1, { nome: 'X' } as any, morador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.update(1, 5, { nome: 'X' }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.remove(1, 5, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('NEGA morador importar moradores em massa', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.importBulk(1, { linhas: [] }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.importBulk).not.toHaveBeenCalled();
  });

  it('NEGA morador disparar credenciais de acesso de outro', async () => {
    const { ctrl, service } = build();
    await expect(ctrl.sendCredentials(1, 5, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.sendCredentials).not.toHaveBeenCalled();
  });

  describe('quem opera o console continua passando', () => {
    it('porteiro da portaria-web lista e vincula', async () => {
      const { ctrl, service } = build();
      await ctrl.list(1, porteiro);
      // varredura 30/11: vincular usuário é do síndico (ver moradores.link-user-sindico.spec.ts); o porteiro só lista.
      ctrl.linkUser(1, { id_user: 10, id_apartamento: 3 }, sindico);
      expect(service.findAll).toHaveBeenCalled();
      expect(service.linkExistingUser).toHaveBeenCalled();
    });

    it('síndico do app envia credenciais (única rota daqui que o app usa)', async () => {
      const { ctrl, service } = build();
      await ctrl.sendCredentials(1, 5, sindico);
      expect(service.sendCredentials).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('espera o service e propaga a falha em vez de responder ok', async () => {
      const { ctrl, service } = build();
      service.remove = jest.fn(async () => {
        throw new Error('constraint');
      });
      await expect(ctrl.remove(1, 5, sindico)).rejects.toThrow('constraint');
    });
  });

  describe('dono 12/12: porteiro de turno não remove, não importa e não exporta', () => {
    it('porteiro → 403 nas três, sem chamar o service', async () => {
      const { ctrl, service } = build();
      await expect(ctrl.remove(1, 5, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.importBulk(1, { linhas: [] }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.exportExcel(1, porteiro, undefined, 'Conferência')).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.remove).not.toHaveBeenCalled();
      expect(service.importBulk).not.toHaveBeenCalled();
      expect(service.exportExcel).not.toHaveBeenCalled();
    });

    it('porteiro continua cadastrando e editando', async () => {
      const { ctrl, service } = build();
      await ctrl.create(1, { nome: 'X', id_apartamento: 2 } as any, porteiro);
      await ctrl.update(1, 5, { nome: 'Y' }, porteiro);
      expect(service.create).toHaveBeenCalled();
      expect(service.update).toHaveBeenCalled();
    });

    it('síndico remove, importa e exporta', async () => {
      const { ctrl, service } = build();
      await ctrl.remove(1, 5, sindico);
      await ctrl.importBulk(1, { linhas: [] }, sindico);
      await ctrl.exportExcel(1, sindico, undefined, 'Conferência');
      expect(service.remove).toHaveBeenCalled();
      expect(service.importBulk).toHaveBeenCalled();
      expect(service.exportExcel).toHaveBeenCalled();
    });
  });
});

describe('F4-1: funcionário do app só mexe em morador com a flag apartamentos', () => {
  const funcApp: JwtPayload = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' };
  function build(flags: Parameters<typeof operadorComFake>[0]) {
    const service: any = {
      findOne: jest.fn(async () => ({ id: 5, id_condominio: 1 })),
      importBulk: jest.fn(async () => ({ ok: true })),
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      remove: jest.fn(async () => ({ success: true })),
      sendCredentials: jest.fn(async () => ({ ok: true })),
      revelarDocumento: jest.fn(async () => ({ documento: 'x' })),
    };
    const tenant: any = {
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
      ...operadorComFake(flags),
    };
    return { ctrl: new MoradoresController(service, tenant), service };
  }

  it('SEM a flag: 403 em criar, editar, remover, importar, enviar credenciais e ver documento', async () => {
    const { ctrl, service } = build({});
    await expect(ctrl.create(1, { nome: 'X', id_apartamento: 2 } as any, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.update(1, 5, { email: 'x@x' }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.remove(1, 5, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.importBulk(1, { linhas: [] }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.sendCredentials(1, 5, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.revelarDocumento(1, 5, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    for (const m of ['create', 'update', 'remove', 'importBulk', 'sendCredentials', 'revelarDocumento']) {
      expect(service[m]).not.toHaveBeenCalled();
    }
  });

  it('COM a flag: passa', async () => {
    const { ctrl, service } = build({ apartamentos: true });
    await ctrl.create(1, { nome: 'X' } as any, funcApp);
    await ctrl.update(1, 5, { nome: 'Y' }, funcApp);
    await ctrl.remove(1, 5, funcApp);
    await ctrl.sendCredentials(1, 5, funcApp);
    await ctrl.revelarDocumento(1, 5, funcApp);
    await ctrl.importBulk(1, { linhas: [] }, funcApp);
    expect(service.create).toHaveBeenCalled();
    expect(service.update).toHaveBeenCalled();
    expect(service.remove).toHaveBeenCalled();
    expect(service.sendCredentials).toHaveBeenCalled();
    expect(service.revelarDocumento).toHaveBeenCalled();
    expect(service.importBulk).toHaveBeenCalled();
  });
});

describe('MoradoresService.linkExistingUser — defesa em profundidade', () => {
  it('recusa mesmo se algum chamador futuro esquecer a checagem no controller', async () => {
    const svc = new MoradoresService({} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(
      svc.linkExistingUser(1, { id_user: 10, id_apartamento: 3 }, { sub: 10, nome: 'M', typeAccess: 'Morador' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
