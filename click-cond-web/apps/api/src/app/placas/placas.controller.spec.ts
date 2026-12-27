import { ForbiddenException } from '@nestjs/common';
import { PlacasController } from './placas.controller';

it('morador não vê nem altera placas', () => {
  const svc: any = { recentes: jest.fn(), consultar: jest.fn(), ligar: jest.fn(), desligar: jest.fn() };
  const c = new PlacasController(svc);
  const morador: any = { user: { id: 1 }, tipo: 'morador' };
  for (const f of [() => c.recentes(1, morador), () => c.consultar(1, 'ABC1D23', morador), () => c.ligar(1, {}, morador), () => c.desligar(1, 'ABC1D23', morador)]) {
    expect(f).toThrow(ForbiddenException);
  }
  for (const f of Object.values(svc)) expect(f).not.toHaveBeenCalled();
});
