import { DashboardController } from './dashboard.controller';
import { operadorComFake } from '../auth/testing/operador-com.fake';

/** M4 (11/12): funcionário do app sem `cadastrar_visitante` não vê rosto/documento dos visitantes no painel. */
describe('DashboardController — fotos de visitante exigem a flag', () => {
  const funcApp: any = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' };
  const porteiro: any = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Diurno' };
  const evento = { tipo: 'Visitante', detalhes: { nome: 'Ana', documento: '***.***.*88-52', fotoPessoa: 'https://x/f.jpg' } };
  function montar(flags: Parameters<typeof operadorComFake>[0]) {
    const service: any = {
      summary: jest.fn(async () => ({ ultimosEventos: [evento] })),
      movimentoHoje: jest.fn(async () => ({ eventos: [], fotos: { p1: 'https://x/f.jpg' } })),
    };
    const tenant: any = { ...operadorComFake(flags), recorteOcorrenciasPrivadas: jest.fn(async () => null) };
    return new DashboardController(service, tenant);
  }

  it('SEM a flag: painel e movimento sem foto nem documento', async () => {
    const ctrl = montar({});
    const r: any = await ctrl.get(1, funcApp);
    expect(r.ultimosEventos[0].detalhes).toEqual({ nome: 'Ana' });
    const m: any = await ctrl.movimentoHoje(1, funcApp);
    expect(m.fotos).toEqual({});
  });

  it('COM a flag, e o porteiro do console: com foto', async () => {
    const r: any = await montar({ cadastrar_visitante: true }).get(1, funcApp);
    expect(r.ultimosEventos[0].detalhes.fotoPessoa).toBe('https://x/f.jpg');
    const p: any = await montar({}).get(1, porteiro);
    expect(p.ultimosEventos[0].detalhes.fotoPessoa).toBe('https://x/f.jpg');
  });
});
