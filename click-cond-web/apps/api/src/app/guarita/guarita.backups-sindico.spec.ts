import { operadorComFake } from '../auth/testing/operador-com.fake';
import { ForbiddenException } from '@nestjs/common';
import { GuaritaController } from './guarita.controller';

/** Varredura 30/11: listar e baixar cópia de segurança do Guarita é do síndico. */
describe('GuaritaController — backups só do síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any; // turno livre não vale como papel
const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico', turno: 'Síndico' } as any;
  function montar() {
    const importacao: any = {
      listarBackups: jest.fn(async () => []),
      baixarBackup: jest.fn(async () => ({})),
    };
    const ctrl = new GuaritaController(importacao, {} as any, {} as any, {} as any, {} as any, operadorComFake() as any);
    return { importacao, ctrl };
  }
  const acoes: Array<[string, (c: GuaritaController, u: any) => unknown]> = [
    ['listarBackups', (c, u) => c.listarBackups(1, 2, u)],
    ['baixarBackup', (c, u) => c.baixarBackup(1, 2, 3, u)],
  ];
  it.each(acoes)('porteiro recebe 403 em %s', async (metodo, chamar) => {
    const { ctrl, importacao } = montar();
    await expect(Promise.resolve().then(() => chamar(ctrl, porteiro))).rejects.toBeInstanceOf(ForbiddenException);
    expect(importacao[metodo]).not.toHaveBeenCalled();
  });
  it.each(acoes)('síndico passa em %s', async (metodo, chamar) => {
    const { ctrl, importacao } = montar();
    await chamar(ctrl, sindico);
    expect(importacao[metodo]).toHaveBeenCalled();
  });
});
