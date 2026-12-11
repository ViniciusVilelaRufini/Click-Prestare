import { InterfoneSindicoController } from '../interfone/interfone-sindico.controller';

/** Console (síndico): "Alarmes de hoje" na seção Responsáveis de plantão. */
describe('GET interfone/plantao/alarmes-do-dia', () => {
  const SINDICO: any = { sub: 50, nome: 'Síndica Sara', id_condominio: 1, typeAccess: 'Sindico' };
  const PORTEIRO: any = { sub: 3, nome: 'Carlos', id_condominio: 1, tipo_sub: 'funcionario_portaria', turno: 'Síndico' };
  const MORADOR_APP: any = { sub: 7, nome: 'Ana', typeAccess: 'Morador' };

  it('só síndico; chama doDia com o condomínio do token', async () => {
    const lista = [{ id: 1, toques: [] }];
    const alarmes: any = { doDia: jest.fn(async () => lista) };
    const c = new InterfoneSindicoController({} as any, {} as any, alarmes);
    for (const u of [PORTEIRO, MORADOR_APP]) {
      expect(() => c.alarmesDoDia(u)).toThrow();
    }
    expect(alarmes.doDia).not.toHaveBeenCalled();
    await expect(c.alarmesDoDia(SINDICO)).resolves.toBe(lista);
    expect(alarmes.doDia).toHaveBeenCalledWith(1);
  });
});
