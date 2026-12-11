import { ForbiddenException } from '@nestjs/common';
import { operadorComFake } from '../auth/testing/operador-com.fake';
import { VagasController } from './vagas.controller';

/** F1-1 (11/12): vaga pelo console grava liberado=1 + PIN; funcionário do app só com `cadastrar_visitante`. */
describe('VagasController — flag do funcionário do app', () => {
  const funcApp = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' } as any;
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Diurno' } as any;
  function montar(flags: Parameters<typeof operadorComFake>[0]) {
    const service: any = { liberar: jest.fn(async () => ({})), revogar: jest.fn(async () => ({})) };
    return { ctrl: new VagasController(service, operadorComFake(flags) as any), service };
  }
  it('SEM a flag: 403 em liberar e revogar', async () => {
    const { ctrl, service } = montar({});
    await expect(ctrl.liberar(1, 10, {}, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.revogar(1, 10, 5, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.liberar).not.toHaveBeenCalled();
    expect(service.revogar).not.toHaveBeenCalled();
  });
  it('COM a flag, e o porteiro do console: passam', async () => {
    const { ctrl, service } = montar({ cadastrar_visitante: true });
    await ctrl.liberar(1, 10, {}, funcApp);
    await ctrl.liberar(1, 10, {}, porteiro);
    expect(service.liberar).toHaveBeenCalledTimes(2);
  });
});
