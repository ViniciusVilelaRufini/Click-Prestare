import { InterfoneAppController } from './interfone-app.controller';
import { InterfonePortariaController } from './interfone-portaria.controller';

describe('controllers do interfone (app e portaria)', () => {
  function acoesFalsas() {
    const fn = () => jest.fn(async () => ({ ok: true }));
    return {
      disponivel: fn(), estadoParaApp: fn(), atender: fn(), recusar: fn(), abrir: fn(), ligarPortaria: fn(),
      historico: fn(), preferencia: fn(), definirPreferencia: fn(), ligarUnidade: fn(), encerrarPortaria: fn(), hoje: fn(), dia: fn(),
      cadastrarNaChamada: fn(), fotoNaChamada: fn(), pararEscuta: fn(), pessoaPeloCpf: fn(), pessoasParaCadastro: fn(),
    };
  }
  const MORADOR: any = { sub: 7, nome: 'Ana', typeAccess: 'Morador' };
  const PORTEIRO: any = { sub: 3, nome: 'Carlos', id_condominio: 1, tipo_sub: 'funcionario_portaria' };
  const SINDICO_CONSOLE: any = { sub: 9, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' };

  it('app: repassa o morador do token; token de porteiro é recusado', async () => {
    const a = acoesFalsas();
    const c = new InterfoneAppController(a as any);
    await c.atender(5, MORADOR);
    expect(a.atender).toHaveBeenCalledWith(5, { papel: 'morador', uid: 7, nome: 'Ana' }, undefined);
    // R-versao: a versão do interfone do aparelho vai junto.
    await c.atender(5, MORADOR, { interfone_versao: 4 });
    expect(a.atender).toHaveBeenLastCalledWith(5, { papel: 'morador', uid: 7, nome: 'Ana' }, 4);
    expect(() => c.atender(5, PORTEIRO)).toThrow(/aplicativo/);
  });

  it('app: corpo inválido → 400', () => {
    const c = new InterfoneAppController(acoesFalsas() as any);
    expect(() => c.ligarPortaria({ id_apartamento: 'x' as any }, MORADOR)).toThrow(/id_apartamento/);
    expect(() => c.definirPreferencia({ receber: 'sim' as any }, MORADOR)).toThrow(/receber/);
  });

  it('portaria: só porteiro (síndico no console e morador → 403)', async () => {
    const a = acoesFalsas();
    const c = new InterfonePortariaController(a as any);
    await c.atender(5, PORTEIRO);
    expect(a.atender).toHaveBeenCalledWith(5, { papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 });
    expect(() => c.atender(5, SINDICO_CONSOLE)).toThrow(/porteiro/);
    expect(() => c.hoje(MORADOR)).toThrow(/porteiro/);
    await c.hoje(PORTEIRO);
    // O id do porteiro vai junto: a chamada direcionada a outro porteiro fica fora da lista dele.
    expect(a.hoje).toHaveBeenCalledWith(1, 3);
  });

  it('app: pedido do portão — GET e responder repassam o morador do token; decisão inválida → 400', async () => {
    const p = { paraApp: jest.fn(async () => ({ id: 5 })), responder: jest.fn(async () => ({ id: 5 })) };
    const c = new InterfoneAppController(acoesFalsas() as any, p as any);
    await c.pedido(5, MORADOR);
    expect(p.paraApp).toHaveBeenCalledWith(5, 7);
    await c.responderPedido(5, { decisao: 'negar', mensagem: 'Já desço' }, MORADOR);
    expect(p.responder).toHaveBeenCalledWith(5, 7, 'negar', 'Já desço');
    await c.responderPedido(5, { decisao: 'autorizar' }, MORADOR);
    expect(p.responder).toHaveBeenLastCalledWith(5, 7, 'autorizar', undefined);
    expect(() => c.responderPedido(5, { decisao: 'abrir' as any }, MORADOR)).toThrow(/decisao/);
    expect(() => c.responderPedido(5, undefined as any, MORADOR)).toThrow(/decisao/);
    expect(() => c.responderPedido(5, { decisao: 'negar', mensagem: 12 as any }, MORADOR)).toThrow(/mensagem/);
    expect(() => c.responderPedido(5, { decisao: 'autorizar' }, PORTEIRO)).toThrow(/aplicativo/);
    expect(() => c.pedido(5, PORTEIRO)).toThrow(/aplicativo/);
    expect(p.responder).toHaveBeenCalledTimes(2);
  });

  it('portaria: dia repassa o condomínio do token e a data', async () => {
    const a = acoesFalsas();
    const c = new InterfonePortariaController(a as any);
    expect(() => c.dia(MORADOR, '2026-11-27')).toThrow(/porteiro/);
    await c.dia(PORTEIRO, '2026-11-27');
    // C14 (12/12): o id do porteiro vai junto, como no /hoje (a data de hoje não fura porteiros_ids).
    expect(a.dia).toHaveBeenCalledWith(1, '2026-11-27', 3);
  });
  it('portaria: cadastro, foto e parar escuta repassam o porteiro do token; síndico e morador → 403; corpo inválido → 400 antes do serviço', async () => {
    const a = acoesFalsas();
    const c = new InterfonePortariaController(a as any);
    const QUEM = { papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 };
    await c.cadastro(9, { nome: 'Érica', tipo: 'visita', abrir: true }, PORTEIRO);
    expect(a.cadastrarNaChamada).toHaveBeenCalledWith(9, QUEM, expect.objectContaining({ nome: 'Érica', tipo: 'visita', abrir: true, cpf: null }));
    await c.foto(9, PORTEIRO);
    expect(a.fotoNaChamada).toHaveBeenCalledWith(9, QUEM);
    await c.pararEscuta(9, PORTEIRO);
    expect(a.pararEscuta).toHaveBeenCalledWith(9, QUEM);

    for (const u of [SINDICO_CONSOLE, MORADOR]) {
      expect(() => c.cadastro(9, { nome: 'Érica', tipo: 'visita' }, u)).toThrow(/porteiro/);
      expect(() => c.foto(9, u)).toThrow(/porteiro/);
      expect(() => c.pararEscuta(9, u)).toThrow(/porteiro/);
    }
    let status: number | undefined;
    try {
      c.cadastro(9, { nome: 'Érica', tipo: 'morador' }, PORTEIRO);
    } catch (e: any) {
      status = e.getStatus();
    }
    expect(status).toBe(400);
    expect(a.cadastrarNaChamada).toHaveBeenCalledTimes(1);
    expect(a.fotoNaChamada).toHaveBeenCalledTimes(1);
    expect(a.pararEscuta).toHaveBeenCalledTimes(1);
  });

  it('portaria: pessoa-pelo-cpf repassa o porteiro do token e o CPF; síndico e morador → 403; sem @Audit (CPF fora da auditoria)', async () => {
    const a = acoesFalsas();
    const c = new InterfonePortariaController(a as any);
    await c.pessoaPeloCpf(9, { cpf: '529.982.247-25', nome: 'Vinicius' }, PORTEIRO);
    expect(a.pessoaPeloCpf).toHaveBeenCalledWith(9, { papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 }, '529.982.247-25', 'Vinicius');
    await c.pessoaPeloCpf(9, { cpf: 123 as any, nome: 5 as any }, PORTEIRO);
    expect(a.pessoaPeloCpf).toHaveBeenLastCalledWith(9, expect.anything(), '', '');
    for (const u of [SINDICO_CONSOLE, MORADOR]) expect(() => c.pessoaPeloCpf(9, { cpf: '52998224725' }, u)).toThrow(/porteiro/);
    expect(a.pessoaPeloCpf).toHaveBeenCalledTimes(2);
    const { SKIP_AUDIT_KEY } = await import('../common/interceptors/skip-audit.decorator');
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, InterfonePortariaController.prototype.pessoaPeloCpf)).toBe(true);
  });

  it('portaria: pessoas para o cadastro (pedido do dono, 02/12) repassa o porteiro do token e o termo (até 60 letras); síndico e morador → 403', async () => {
    const a = acoesFalsas();
    const c = new InterfonePortariaController(a as any);
    await c.pessoasParaCadastro(9, 'Erika', PORTEIRO);
    expect(a.pessoasParaCadastro).toHaveBeenCalledWith(9, { papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 }, 'Erika');
    await c.pessoasParaCadastro(9, 'x'.repeat(200), PORTEIRO);
    expect(a.pessoasParaCadastro).toHaveBeenLastCalledWith(9, expect.anything(), 'x'.repeat(60));
    await c.pessoasParaCadastro(9, undefined as any, PORTEIRO);
    expect(a.pessoasParaCadastro).toHaveBeenLastCalledWith(9, expect.anything(), '');
    for (const u of [SINDICO_CONSOLE, MORADOR]) expect(() => c.pessoasParaCadastro(9, 'Erika', u)).toThrow(/porteiro/);
  });
});
