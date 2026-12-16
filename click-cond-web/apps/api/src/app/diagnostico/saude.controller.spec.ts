import { ForbiddenException } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { SaudeController } from './saude.controller';
import { DiagnosticoModule } from './diagnostico.module';
import { SaudeService } from './saude.service';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const morador: any = { sub: 11, nome: 'Zé', id_condominio: 3, typeAccess: 'Morador', user: { id: 11, typeAccess: 'Morador' } };
const crm: any = { sub: 1, role: 'crm_admin', nome: 'Op' };

function montar() {
  const saude: any = {
    levantar: jest.fn(async () => ({ geradoEm: 'x', ultimaVarreduraEm: null, grupos: [] })),
    resumo: jest.fn(async () => []),
  };
  return { saude, ctrl: new SaudeController(saude) };
}

describe('SaudeController (GET condominios/:id/saude e /resumo)', () => {
  it('porteiro e síndico → 200', async () => {
    const { ctrl, saude } = montar();
    await expect(ctrl.painel(3, porteiro)).resolves.toMatchObject({ grupos: [] });
    await expect(ctrl.painel(3, sindico)).resolves.toMatchObject({ grupos: [] });
    await expect(ctrl.resumo(3, porteiro)).resolves.toEqual([]);
    expect(saude.levantar).toHaveBeenCalledWith(3);
    expect(saude.resumo).toHaveBeenCalledWith(3);
  });

  it('morador → 403; CRM → 403; outro condomínio → 403', async () => {
    const { ctrl, saude } = montar();
    for (const u of [morador, crm]) {
      await expect(ctrl.painel(3, u)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.resumo(3, u)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(ctrl.painel(4, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.painel(4, sindico)).rejects.toBeInstanceOf(ForbiddenException);
    expect(saude.levantar).not.toHaveBeenCalled();
  });

  it('SkipAudit e Throttle de 60/min nas leituras', () => {
    for (const m of ['painel', 'resumo'] as const) {
      const fn = (SaudeController.prototype as any)[m];
      expect(Reflect.getMetadata(SKIP_AUDIT_KEY, fn)).toBe(true);
      const chaves = Reflect.getMetadataKeys(fn);
      expect(chaves.filter((k) => String(k).startsWith('THROTTLER:LIMIT')).map((k) => Reflect.getMetadata(k, fn))).toContain(60);
    }
  });

  it('registrado no DiagnosticoModule (controller e serviço)', () => {
    expect(Reflect.getMetadata('controllers', DiagnosticoModule)).toContain(SaudeController);
    expect(Reflect.getMetadata('providers', DiagnosticoModule)).toContain(SaudeService);
  });
});
