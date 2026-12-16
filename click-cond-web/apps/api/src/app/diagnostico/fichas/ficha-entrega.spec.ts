import { FichaEntrega } from './ficha-entrega';
import { ALCANCAVEL_PELO_AVISO } from '../../encomendas/encomendas.service';
import { ContextoFicha, QuemAge } from '../diagnostico.tipos';

const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const minAtras = (m: number) => new Date(Date.now() - m * 60_000);

interface Op {
  encomenda?: any | null;
  apto?: any | null;
  moradores?: number;
  comApp?: number;
  delivery?: any | null;
  eventos?: any[];
  notificar?: jest.Mock;
}

function montar(o: Op = {}) {
  const enc = o.encomenda === undefined
    ? { id: 5, status: 'Aguardando', notificado: 0, notificado_em: null, destinatario_apto: '204', destinatario_bloco: 'A', id_condominio: 1 }
    : o.encomenda;
  const prisma: any = {
    encomendas: { findFirst: jest.fn().mockResolvedValue(enc) },
    apartamentos: { findFirst: jest.fn().mockResolvedValue(o.apto === undefined ? { id: 3, apto: '204', bloco: 'A' } : o.apto) },
    users: {
      count: jest.fn().mockImplementation(async (a: any) => (a.where.notif_encomendas ? o.comApp ?? 0 : o.moradores ?? 2)),
    },
    deliveryAtendimentos: { findFirst: jest.fn().mockResolvedValue(o.delivery ?? null) },
    deliveryEventos: { findMany: jest.fn().mockResolvedValue(o.eventos ?? []) },
  };
  const encomendas: any = { notificar: o.notificar ?? jest.fn().mockResolvedValue({ avisados: 2 }) };
  return { ficha: new FichaEntrega(prisma, encomendas), prisma, encomendas };
}
const codigos = (r: any) => r.correcoes.map((c: any) => c.codigo);
const verif = (r: any, c: string) => r.verificacoes.find((v: any) => v.codigo === c);

describe('FichaEntrega', () => {
  it('declara id e alvos', () => {
    const { ficha } = montar();
    expect(ficha.id).toBe('entrega');
    expect(ficha.alvos).toEqual(['encomenda', 'delivery']);
  });

  it('encomenda nunca avisada com app na unidade: oferece reenviar_aviso', async () => {
    const { ficha, prisma } = montar({ comApp: 1 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(verif(r, 'aviso').estado).toBe('problema');
    expect(r.achados).toContain('A encomenda nunca foi avisada ao morador.');
    expect(codigos(r)).toContain('reenviar_aviso');
    expect(r.correcoes.find((c) => c.codigo === 'reenviar_aviso')?.autonomia).toBe('confirmar');
    expect(prisma.encomendas.findFirst.mock.calls[0][0].where).toEqual({ id: 5, id_condominio: 1 });
  });

  it('sem app na unidade: sem reenviar, manda avisar pelo interfone', async () => {
    const { ficha } = montar({ comApp: 0 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(codigos(r)).not.toContain('reenviar_aviso');
    expect(r.achados).toContain('Ninguém da unidade tem o app; avise pelo interfone.');
    expect(verif(r, 'app_unidade').estado).toBe('problema');
  });

  it('já retirada: sem reenviar', async () => {
    const { ficha } = montar({ encomenda: { id: 5, status: 'Retirada', notificado: 1, notificado_em: minAtras(60), destinatario_apto: '204', destinatario_bloco: 'A', id_condominio: 1 }, comApp: 2 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(codigos(r)).not.toContain('reenviar_aviso');
    expect(verif(r, 'aviso').estado).toBe('nao_se_aplica');
  });

  it('unidade inexistente: guia corrigir_unidade com o roteiro certo', async () => {
    const { ficha } = montar({ apto: null, moradores: 0, comApp: 0 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(verif(r, 'unidade').estado).toBe('problema');
    const c = r.correcoes.find((x) => x.codigo === 'corrigir_unidade');
    expect(c?.autonomia).toBe('guia');
    expect(c?.roteiroId).toBe('corrigir-unidade-encomenda');
    expect(codigos(r)).toContain('escalar');
  });

  it('app_unidade não traz nomes nem dados pessoais', async () => {
    const { ficha } = montar({ comApp: 1, moradores: 3 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(verif(r, 'app_unidade').texto).toBe('1 de 3 moradores da unidade podem receber o aviso de encomendas.');
  });

  it('executar reenviar_aviso chama notificar com operador do condomínio', async () => {
    const { ficha, encomendas } = montar({ comApp: 1 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    const res = await r.correcoes.find((c) => c.codigo === 'reenviar_aviso')!.executar!({ tipo: 'sindico', id: 77, nome: 'Rita' });
    expect(res.ok).toBe(true);
    expect(encomendas.notificar).toHaveBeenCalledWith(5, expect.objectContaining({ nome: 'Rita', id_condominio: 1 }));
  });

  it('executar reenviar_aviso com status mudado: recusa sem notificar', async () => {
    const { ficha, encomendas, prisma } = montar({ comApp: 1 });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    prisma.encomendas.findFirst.mockResolvedValue({ status: 'Retirada' });
    const res = await r.correcoes.find((c) => c.codigo === 'reenviar_aviso')!.executar!(ia);
    expect(res).toEqual({ ok: false, texto: 'A encomenda não está mais aguardando retirada.' });
    expect(encomendas.notificar).not.toHaveBeenCalled();
  });

  it('executar: notificar que lança vira ok=false, sem lançar', async () => {
    const { ficha } = montar({ comApp: 1, notificar: jest.fn().mockRejectedValue(new Error('boom')) });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    const res = await r.correcoes.find((c) => c.codigo === 'reenviar_aviso')!.executar!(ia);
    expect(res.ok).toBe(false);
  });

  it('encomenda de outro condomínio / inexistente: não encontrada', async () => {
    const { ficha } = montar({ encomenda: null });
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 99 });
    expect(r.achados[0]).toBe('Não encontrei essa encomenda neste condomínio.');
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('falha de consulta nunca lança: nao_verificado', async () => {
    const { ficha, prisma } = montar();
    prisma.encomendas.findFirst.mockRejectedValue(new Error('db'));
    const r = await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(r.verificacoes[0].estado).toBe('nao_verificado');
  });

  it('delivery parado há 15 min aguardando autorização: alerta', async () => {
    const { ficha, prisma } = montar({
      delivery: { id: 8, status: 'AGUARDANDO_AUTORIZACAO', id_apartamento: 3, created_at: minAtras(30), updated_at: minAtras(15), chegou_em: minAtras(20) },
      eventos: [
        { status_novo: 'AGUARDANDO_AUTORIZACAO', created_at: minAtras(15) },
        { status_novo: 'CHEGOU', created_at: minAtras(20) },
      ],
      comApp: 1,
    });
    const r = await ficha.conferir(ctx, { tipo: 'delivery', id: 8 });
    expect(verif(r, 'status').estado).toBe('alerta');
    expect(verif(r, 'autorizacao').estado).toBe('alerta');
    expect(verif(r, 'linha_do_tempo').texto).toContain('Entregador chegou');
    expect(codigos(r)).toEqual(['liberar_entrega', 'escalar']);
    expect(r.correcoes[0]).toMatchObject({ autonomia: 'guia', roteiroId: 'liberar-entrega-delivery' });
    expect(prisma.deliveryEventos.findMany.mock.calls[0][0].take).toBe(3);
    expect(prisma.deliveryAtendimentos.findFirst.mock.calls[0][0].where).toEqual({ id: 8, id_condominio: 1 });
  });

  it('rótulos identificam o alvo (unidade, situação, plataforma) sem descrição livre; escalar é "Falar com atendente"', async () => {
    const a = montar({ encomenda: { id: 5, status: 'Aguardando', descricao: 'Caixa Amazon', recebido_em: new Date('2026-12-15T15:00:00Z'), notificado: 0, notificado_em: null, destinatario_apto: '106', destinatario_bloco: 'A', id_condominio: 1 }, comApp: 0 });
    const r = await a.ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(r.rotulo).toBe('Encomenda — A 106, aguardando desde 15/12');
    expect(verif(r, 'app_unidade').texto).toBe('Ninguém da unidade recebe o aviso (app ou WhatsApp).');
    expect(r.correcoes.find((c: any) => c.codigo === 'escalar')?.titulo).toBe('Falar com atendente');
    const b = montar({
      delivery: { id: 8, status: 'AGUARDANDO_AUTORIZACAO', id_apartamento: 3, created_at: minAtras(3), updated_at: minAtras(2), chegou_em: minAtras(3), estabelecimento: 'Pizzaria', entregador: { plataforma: 'iFood' } },
      apto: { id: 3, apto: '106', bloco: 'A' }, comApp: 1,
    });
    const d = await b.ficha.conferir(ctx, { tipo: 'delivery', id: 8 });
    expect(d.rotulo).toBe('Delivery iFood — A 106');
  });

  it('delivery recente: sem alerta, e nunca oferece executar', async () => {
    const { ficha } = montar({
      delivery: { id: 8, status: 'AGUARDANDO_AUTORIZACAO', id_apartamento: 3, created_at: minAtras(3), updated_at: minAtras(2), chegou_em: minAtras(3) },
      eventos: [{ status_novo: 'AGUARDANDO_AUTORIZACAO', created_at: minAtras(2) }],
      comApp: 1,
    });
    const r = await ficha.conferir(ctx, { tipo: 'delivery', id: 8 });
    expect(verif(r, 'autorizacao').estado).toBe('ok');
    expect(r.correcoes.every((c) => !c.executar)).toBe(true);
  });

  it('"pode receber" usa a regra do aviso (token ou telefone), não Users_Devices', async () => {
    const { ficha, prisma } = montar({ comApp: 1 });
    await ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    const w = prisma.users.count.mock.calls.map((c: any) => c[0].where).find((x: any) => x.notif_encomendas);
    expect(w.AND).toEqual([ALCANCAVEL_PELO_AVISO]);
    expect(JSON.stringify(w)).not.toContain('devices');
    expect(JSON.stringify(ALCANCAVEL_PELO_AVISO)).toContain('phone');
    expect(JSON.stringify(ALCANCAVEL_PELO_AVISO)).toContain('fcm_token');
  });

  it('corrigir_unidade só para Aguardando/Esperando', async () => {
    const retirada = { id: 5, status: 'Retirada', notificado: 1, notificado_em: minAtras(60), destinatario_apto: '999', destinatario_bloco: 'A', id_condominio: 1 };
    const r1 = await montar({ encomenda: retirada, apto: null, moradores: 0 }).ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(codigos(r1)).not.toContain('corrigir_unidade');
    const r2 = await montar({ encomenda: { ...retirada, status: 'Esperando' }, apto: null, moradores: 0 }).ficha.conferir(ctx, { tipo: 'encomenda', id: 5 });
    expect(codigos(r2)).toContain('corrigir_unidade');
  });

  it('delivery parado sem eventos conta desde chegou_em, não updated_at', async () => {
    const { ficha } = montar({
      delivery: { id: 8, status: 'CHEGOU', id_apartamento: 3, created_at: minAtras(60), updated_at: minAtras(1), chegou_em: minAtras(30) },
      eventos: [], comApp: 1,
    });
    const r = await ficha.conferir(ctx, { tipo: 'delivery', id: 8 });
    expect(verif(r, 'status').estado).toBe('alerta');
    expect(verif(r, 'status').texto).toContain('30 min');
  });
});
