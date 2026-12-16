import { BadRequestException, ForbiddenException } from '@nestjs/common';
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
    lerVarredura: jest.fn(async () => ({ ligada: true, ultimaVarreduraEm: null })),
    definirVarredura: jest.fn(async (_id: number, ligada: boolean) => ({ ligada })),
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

  describe('varredura (GET e PATCH condominios/:id/saude/varredura)', () => {
    it('GET: porteiro e síndico leem', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.lerVarredura(3, porteiro)).resolves.toEqual({ ligada: true, ultimaVarreduraEm: null });
      await expect(ctrl.lerVarredura(3, sindico)).resolves.toEqual({ ligada: true, ultimaVarreduraEm: null });
      expect(saude.lerVarredura).toHaveBeenCalledWith(3);
      await expect(ctrl.lerVarredura(3, morador)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('PATCH: síndico desliga', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.definirVarredura(3, { ligada: false }, sindico)).resolves.toEqual({ ligada: false });
      expect(saude.definirVarredura).toHaveBeenCalledWith(3, false, { id: 9, nome: 'Marta' });
    });

    it('porteiro PATCH → 403', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.definirVarredura(3, { ligada: false }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      expect(saude.definirVarredura).not.toHaveBeenCalled();
    });

    it('outro condomínio → 403', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.definirVarredura(4, { ligada: false }, sindico)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.lerVarredura(4, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      expect(saude.definirVarredura).not.toHaveBeenCalled();
    });

    it.each([undefined, 'false', 0, 1, null])('ligada não booleano (%p) → 400', async (ligada) => {
      const { ctrl, saude } = montar();
      await expect(ctrl.definirVarredura(3, { ligada } as any, sindico)).rejects.toBeInstanceOf(BadRequestException);
      expect(saude.definirVarredura).not.toHaveBeenCalled();
    });

    it('PATCH tem SkipAudit (a auditoria CONFIG sai do serviço)', () => {
      expect(Reflect.getMetadata(SKIP_AUDIT_KEY, SaudeController.prototype.definirVarredura)).toBe(true);
    });
  });
});
