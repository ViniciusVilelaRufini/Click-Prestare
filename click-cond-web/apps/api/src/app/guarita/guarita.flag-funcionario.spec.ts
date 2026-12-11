import { ForbiddenException } from '@nestjs/common';
import { operadorComFake } from '../auth/testing/operador-com.fake';
import { GuaritaController } from './guarita.controller';

/** G1 (11/12): funcionário do app só cadastra/vincula controle no Guarita com a flag `apartamentos`. */
describe('GuaritaController — mutações exigem a flag do funcionário do app', () => {
  const funcApp = { sub: 20, nome: 'Faxineira', typeAccess: 'Funcionario' } as any;
  function montar(flags: Parameters<typeof operadorComFake>[0]) {
    const captura: any = { abrir: jest.fn(async () => ({})), confirmar: jest.fn(async () => ({})) };
    const operacoes: any = { vincularManual: jest.fn(async () => ({})), vincular: jest.fn(async () => ({})) };
    const ctrl = new GuaritaController({} as any, operacoes, {} as any, {} as any, captura, operadorComFake(flags) as any);
    return { ctrl, captura };
  }
  it('SEM a flag: 403 em abrir captura, confirmar e vincular', async () => {
    const { ctrl, captura } = montar({});
    await expect(ctrl.abrirCaptura(1, 2, { id_veiculo: 3 }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.confirmarCaptura(1, 2, { serial_hex: 'AA' }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.vincular(1, 2, 3, { id_veiculo: 4 }, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(captura.abrir).not.toHaveBeenCalled();
    expect(captura.confirmar).not.toHaveBeenCalled();
  });
  it('COM a flag: abre a captura e confirma', async () => {
    const { ctrl, captura } = montar({ apartamentos: true });
    await ctrl.abrirCaptura(1, 2, { id_veiculo: 3 }, funcApp);
    await ctrl.confirmarCaptura(1, 2, { serial_hex: 'AA' }, funcApp);
    expect(captura.abrir).toHaveBeenCalled();
    expect(captura.confirmar).toHaveBeenCalled();
  });
});
