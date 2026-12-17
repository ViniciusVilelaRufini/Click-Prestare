import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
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
    consultar: jest.fn(async () => ({ geradoEm: 'x', ultimaVarreduraEm: null, grupos: [{ tipo: 'sem_app' }] })),
    resumo: jest.fn(async () => []),
    lerVarredura: jest.fn(async () => ({ ligada: true, ultimaVarreduraEm: null })),
    definirVarredura: jest.fn(async (_id: number, ligada: boolean) => ({ ligada })),
    resolver: jest.fn(async () => ({ acao: 'chat', idExecucao: 'a'.repeat(32), rotulo: 'Zé — 101' })),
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

  describe('query opcional (tipo, busca, limite, desde)', () => {
    it('sem query (ou query vazia): a chamada antiga, sem consultar', async () => {
      const { ctrl, saude } = montar();
      await ctrl.painel(3, porteiro);
      await ctrl.painel(3, porteiro, {});
      await ctrl.painel(3, porteiro, { busca: ' a ', limite: '10', desde: '5' });
      await ctrl.painel(3, porteiro, { tipo: '', busca: '' });
      expect(saude.levantar).toHaveBeenCalledTimes(4);
      for (const c of saude.levantar.mock.calls) expect(c).toEqual([3]);
      expect(saude.consultar).not.toHaveBeenCalled();
    });

    it('tipo válido → consultar com os padrões (limite 50, desde 0)', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.painel(3, sindico, { tipo: 'sem_app' })).resolves.toMatchObject({ grupos: [{ tipo: 'sem_app' }] });
      expect(saude.consultar).toHaveBeenCalledWith(3, { tipo: 'sem_app', busca: undefined, limite: 50, desde: 0 });
    });

    it('busca de 2 letras ou mais vai aparada; acima de 60 é cortada', async () => {
      const { ctrl, saude } = montar();
      await ctrl.painel(3, porteiro, { busca: '  a106 ' });
      expect(saude.consultar).toHaveBeenLastCalledWith(3, { tipo: undefined, busca: 'a106', limite: 50, desde: 0 });
      await ctrl.painel(3, porteiro, { busca: 'x'.repeat(80) });
      expect(saude.consultar.mock.calls[1][1].busca).toBe('x'.repeat(60));
    });

    it.each([
      [{ limite: '500', desde: '20' }, 100, 20],
      [{ limite: '0', desde: '-5' }, 1, 0],
      [{ limite: 'abc', desde: 'xyz' }, 50, 0],
      [{ limite: '10.7', desde: '3.2' }, 10, 3],
    ])('números fora da faixa são limitados (%p)', async (q, limite, desde) => {
      const { ctrl, saude } = montar();
      await ctrl.painel(3, porteiro, { tipo: 'aguardando_aceite', ...q });
      expect(saude.consultar).toHaveBeenCalledWith(3, expect.objectContaining({ limite, desde }));
    });

    it.each([{ tipo: 'xyz' }, { tipo: ['sem_app', 'relogio'] }, { tipo: 'constructor' }, { busca: ['ana', 'bia'] }])(
      'tipo ou busca inválidos (%p) → 400', async (q) => {
        const { ctrl, saude } = montar();
        await expect(ctrl.painel(3, porteiro, q as any)).rejects.toBeInstanceOf(BadRequestException);
        expect(saude.consultar).not.toHaveBeenCalled();
        expect(saude.levantar).not.toHaveBeenCalled();
      },
    );

    it('com query continua só para portaria e síndico', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.painel(3, morador, { busca: 'ana' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.painel(4, porteiro, { tipo: 'sem_app' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(saude.consultar).not.toHaveBeenCalled();
    });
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

  describe('Resolver (POST condominios/:id/saude/resolver)', () => {
    it('porteiro: quem = porteiro com o id do funcionário; corpo vira a chave', async () => {
      const { ctrl, saude } = montar();
      await expect(ctrl.resolver(3, { tipo: 'rosto_erro', alvo_tipo: 'morador', alvo_id: 7 }, porteiro)).resolves.toMatchObject({ acao: 'chat' });
      expect(saude.resolver).toHaveBeenCalledWith(3, { tipo: 'rosto_erro', alvo: { tipo: 'morador', id: 7 } }, { tipo: 'porteiro', id: 5, nome: 'Carlos' });
    });

    it('síndico: quem = síndico com o id do usuário', async () => {
      const { ctrl, saude } = montar();
      await ctrl.resolver(3, { tipo: 'agente_offline', alvo_tipo: 'portaria', alvo_id: null }, sindico);
      expect(saude.resolver).toHaveBeenCalledWith(3, { tipo: 'agente_offline', alvo: { tipo: 'portaria', id: null } }, { tipo: 'sindico', id: 9, nome: 'Marta' });
    });

    it('morador → 403; CRM → 403; outro condomínio → 403', async () => {
      const { ctrl, saude } = montar();
      const corpo = { tipo: 'rosto_erro', alvo_tipo: 'morador', alvo_id: 7 };
      await expect(ctrl.resolver(3, corpo, morador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.resolver(3, corpo, crm)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(ctrl.resolver(4, corpo, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      expect(saude.resolver).not.toHaveBeenCalled();
    });

    it.each([
      [{ tipo: 'xyz', alvo_tipo: 'morador', alvo_id: 7 }],
      [{ tipo: 'rosto_erro', alvo_tipo: '', alvo_id: 7 }],
      [{ tipo: 'rosto_erro', alvo_tipo: 'morador', alvo_id: 'sete' }],
      [{ tipo: 'rosto_erro', alvo_tipo: 'morador', alvo_id: -1 }],
      [undefined],
    ])('corpo inválido (%p) → 400', async (corpo) => {
      const { ctrl, saude } = montar();
      await expect(ctrl.resolver(3, corpo as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
      expect(saude.resolver).not.toHaveBeenCalled();
    });

    it('item que sumiu → 404 do serviço passa adiante', async () => {
      const { ctrl, saude } = montar();
      saude.resolver.mockRejectedValue(new NotFoundException('Esse item já foi resolvido.'));
      await expect(ctrl.resolver(3, { tipo: 'rosto_erro', alvo_tipo: 'morador', alvo_id: 7 }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('Throttle de 20/min e SkipAudit (a auditoria SUPORTE_IA sai do motor)', () => {
      const fn = SaudeController.prototype.resolver;
      expect(Reflect.getMetadata(SKIP_AUDIT_KEY, fn)).toBe(true);
      const chaves = Reflect.getMetadataKeys(fn);
      expect(chaves.filter((k) => String(k).startsWith('THROTTLER:LIMIT')).map((k) => Reflect.getMetadata(k, fn))).toContain(20);
    });
  });
});
