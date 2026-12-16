import { BadRequestException } from '@nestjs/common';
import { CrmAdminGuard } from '../crm/crm-admin.guard';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { CrmDiagnosticoController } from './crm-diagnostico.controller';
import { DiagnosticoModule } from './diagnostico.module';
import { PlacarService } from './placar.service';

function montar() {
  const placar: any = {
    calcular: jest.fn(async (dias: number) => ({ periodo: { dias } })),
    daOcorrencia: jest.fn(async () => []),
  };
  return { placar, ctrl: new CrmDiagnosticoController(placar) };
}

describe('CrmDiagnosticoController (crm/diagnostico)', () => {
  it('CrmAdminGuard na classe e rota crm/diagnostico', () => {
    expect(Reflect.getMetadata('__guards__', CrmDiagnosticoController)).toContain(CrmAdminGuard);
    expect(Reflect.getMetadata('path', CrmDiagnosticoController)).toBe('crm/diagnostico');
    expect(Reflect.getMetadata('path', CrmDiagnosticoController.prototype.placar)).toBe('placar');
    expect(Reflect.getMetadata('path', CrmDiagnosticoController.prototype.ocorrencia)).toBe('ocorrencias/:id');
  });

  it('@SkipAudit nas leituras', () => {
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, CrmDiagnosticoController.prototype.placar)).toBe(true);
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, CrmDiagnosticoController.prototype.ocorrencia)).toBe(true);
  });

  it('placar: dias 7/30/90 (o resto vira 30) e id_condominio opcional', async () => {
    const { ctrl, placar } = montar();
    await ctrl.placar('7');
    await ctrl.placar('15');
    await ctrl.placar(undefined, '4');
    expect(placar.calcular.mock.calls).toEqual([[7, undefined], [30, undefined], [30, 4]]);
  });

  it.each(['abc', '0', '-2', '1.5'])('id_condominio inválido (%p) → 400', async (id) => {
    const { ctrl, placar } = montar();
    await expect(ctrl.placar('30', id)).rejects.toBeInstanceOf(BadRequestException);
    expect(placar.calcular).not.toHaveBeenCalled();
  });

  it('ocorrencias/:id lê as execuções do chamado', async () => {
    const { ctrl, placar } = montar();
    await ctrl.ocorrencia(500);
    expect(placar.daOcorrencia).toHaveBeenCalledWith(500);
  });

  it('registrado no DiagnosticoModule (controller e serviço)', () => {
    expect(Reflect.getMetadata('controllers', DiagnosticoModule)).toContain(CrmDiagnosticoController);
    expect(Reflect.getMetadata('providers', DiagnosticoModule)).toContain(PlacarService);
  });
});
