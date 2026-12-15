import { DashboardService } from './dashboard.service';
import { formatarApto } from '../common/formatar-apto.util';

/** Eventos de delivery entram em "Últimos eventos" com tipo 'Delivery'. */
describe('DashboardService — summary() eventos de delivery', () => {
  async function resumo(eventos: any[]) {
    delete process.env['PESSOAS_MIGRATION_ENABLED'];
    const vazio = { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) };
    const prisma: any = {
      isConnected: true,
      visitantes: vazio, visitas: vazio, pessoas: vazio, prestadores_servico: vazio, ocorrencias: vazio,
      encomendas: vazio, comunicados: vazio, apartamentos: vazio, moradores: vazio,
      acessos_Facial: vazio, auditLog: vazio, facial_Devices: vazio,
      deliveryEventos: { findMany: jest.fn(async () => eventos) },
    };
    const antes = Date.now();
    const r = await new DashboardService(prisma).summary(1);
    return { r, prisma, antes, depois: Date.now() };
  }

  it('evento CHEGOU vira item Delivery com descrição e detalhes', async () => {
    const created_at = new Date('2026-12-15T12:00:00Z');
    const { r, prisma, antes, depois } = await resumo([
      {
        id: 9, id_atendimento: 4, status_novo: 'CHEGOU', autor_nome: 'Maria', created_at,
        atendimento: { id: 4, estabelecimento: 'iFood', apartamento: { bloco: 'Bloco A', apto: '106' } },
      },
    ]);
    const item: any = r.ultimosEventos.find((e: any) => e.tipo === 'Delivery');
    const apto = formatarApto('106', 'Bloco A');
    expect(item.descricao).toBe('iFood — Chegou — ' + apto);
    expect(item.quando).toBe(created_at.toISOString());
    expect(item.detalhes).toEqual({ id: 4, nome: 'iFood', blocoApto: apto, status: 'CHEGOU', autorizadoPor: 'Maria' });
    const arg = prisma.deliveryEventos.findMany.mock.calls[0][0];
    expect(arg.take).toBe(15);
    // Só os últimos 7 dias: o painel mostra o recente e a consulta não varre o histórico inteiro.
    expect(arg.where).toEqual({ atendimento: { id_condominio: 1 }, created_at: { gte: expect.any(Date) } });
    const seteDias = 7 * 24 * 3600_000;
    expect(arg.where.created_at.gte.getTime()).toBeGreaterThanOrEqual(antes - seteDias);
    expect(arg.where.created_at.gte.getTime()).toBeLessThanOrEqual(depois - seteDias);
  });

  it('sem estabelecimento usa "Entrega"; sem eventos não quebra', async () => {
    const { r } = await resumo([
      {
        id: 1, id_atendimento: 2, status_novo: 'AUTORIZADA', autor_nome: null, created_at: new Date(),
        atendimento: { id: 2, estabelecimento: null, apartamento: { bloco: 'A', apto: '1' } },
      },
    ]);
    expect((r.ultimosEventos.find((e: any) => e.tipo === 'Delivery') as any).descricao).toMatch(/^Entrega — Liberada — /);
    expect((await resumo([])).r.ultimosEventos.some((e: any) => e.tipo === 'Delivery')).toBe(false);
  });
});
