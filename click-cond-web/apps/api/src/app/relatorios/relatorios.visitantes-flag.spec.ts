import { ForbiddenException } from '@nestjs/common';
import { RelatoriosController } from './relatorios.controller';
import { operadorComFake } from '../auth/testing/operador-com.fake';

/** M4 (11/12): relatório e histórico de visitantes exigem `cadastrar_visitante` do funcionário do app. */
describe('RelatoriosController — dados de visitante para o funcionário do app', () => {
  const funcApp: any = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' };
  function montar(flags: Parameters<typeof operadorComFake>[0]) {
    const service: any = {
      generate: jest.fn(async () => ({ buffer: Buffer.from(''), mime: 'application/pdf', filename: 'r.pdf' })),
      getEventos: jest.fn(async () => ({ items: [{ detalhes: { nome: 'Ana', fotoPessoa: 'https://x/f.jpg' } }], total: 1 })),
    };
    const tenant: any = { ...operadorComFake(flags), recorteOcorrenciasPrivadas: jest.fn(async () => null) };
    return { ctrl: new RelatoriosController(service, undefined, tenant), service };
  }
  const res: any = { setHeader: jest.fn(), send: jest.fn(), end: jest.fn(), status: jest.fn(() => res) };

  it('SEM a flag: 403 no relatório de visitantes e histórico sem foto', async () => {
    const { ctrl, service } = montar({});
    await expect(ctrl.download(1, res, funcApp, 'visitantes', 'pdf')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.generate).not.toHaveBeenCalled();
    const r: any = await ctrl.getEventos(1, funcApp);
    expect(r.items[0].detalhes).toEqual({ nome: 'Ana' });
  });

  it('COM a flag: histórico com foto', async () => {
    const { ctrl } = montar({ cadastrar_visitante: true });
    const r: any = await ctrl.getEventos(1, funcApp);
    expect(r.items[0].detalhes.fotoPessoa).toBe('https://x/f.jpg');
  });
});
