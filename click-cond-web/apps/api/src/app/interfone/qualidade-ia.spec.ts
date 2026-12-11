import { BadRequestException } from '@nestjs/common';
import { agregarQualidadeIa, lerDias, lerIdCondominio, LIMITE_LINHAS, QualidadeIaService } from './qualidade-ia.service';
import type { LinhaChamadaIa, LinhaPedidoIa } from './qualidade-ia.service';

/*
 * Painel de qualidade da IA (CRM, 11/12): só contagens e médias por condomínio — nunca nome de
 * visitante, CPF, transcrição ou nome de responsável (LGPD).
 */

const ch = (p: Partial<LinhaChamadaIa> & { id: number }): LinhaChamadaIa => ({
  id_condominio: 1,
  resultado: null,
  atendida_por_tipo: null,
  atendida_por_id: null,
  ia_responsavel_motivo: null,
  ia_responsaveis_tocados: null,
  ia_classificacao: null,
  ia_metricas: null,
  ...p,
});

const t0 = new Date('2026-12-10T12:00:00Z');
const seg = (s: number) => new Date(t0.getTime() + s * 1000);
const pd = (p: Partial<LinhaPedidoIa> & { id_chamada: number }): LinhaPedidoIa => ({
  estado: 'pendente',
  created_at: t0,
  respondido_em: null,
  ...p,
});

const NOMES = new Map([
  [1, 'Boa Vista'],
  [2, 'Jardins'],
]);

describe('agregarQualidadeIa', () => {
  it('sem chamadas: zeros e médias null (sem divisão por zero)', () => {
    const r = agregarQualidadeIa([], [], NOMES);
    expect(r.condominios).toEqual([]);
    expect(r.total).toEqual({
      chamadas_ia: 0,
      resolvidas_ia: 0,
      atendidas_por_humano: 0,
      abandonos: 0,
      pedidos: { total: 0, autorizados: 0, negados: 0, expirados: 0, pendentes: 0 },
      tempo_medio_decisao_s: null,
      responsavel: { chamadas: 0, atendidas: 0, por_motivo: { emergencia: 0, condominio: 0, sem_resposta: 0, pedido_do_visitante: 0 } },
      urgentes: 0,
      suspeitas: 0,
      custo_usd: 0,
      latencia_p50_ms_media: null,
      eco: { chamadas_com_corte: 0, cortado_ms_medio: null },
    });
  });

  it('resultado, atendimento humano, abandonos e classificação', () => {
    const r = agregarQualidadeIa(
      [
        ch({ id: 1, resultado: 'atendida_ia', atendida_por_tipo: 'ia', ia_classificacao: 'normal' }),
        ch({ id: 2, resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 10 }),
        ch({ id: 3, resultado: 'atendida_portaria', atendida_por_tipo: 'portaria', atendida_por_id: 5 }),
        ch({ id: 4, resultado: 'atendida_central', atendida_por_tipo: 'central', atendida_por_id: 2, ia_classificacao: 'urgente' }),
        ch({ id: 5, resultado: 'cancelada', ia_classificacao: 'suspeita' }),
        ch({ id: 6, resultado: 'nao_atendida', ia_classificacao: 'suspeita' }),
        ch({ id: 7, resultado: 'falha' }),
        ch({ id: 8, resultado: null }),
      ],
      [],
      NOMES,
    );
    expect(r.total).toMatchObject({
      chamadas_ia: 8,
      resolvidas_ia: 1,
      atendidas_por_humano: 3,
      abandonos: 2,
      urgentes: 1,
      suspeitas: 2,
    });
  });

  it('pedidos por estado e tempo médio de decisão só dos respondidos', () => {
    const r = agregarQualidadeIa(
      [ch({ id: 1 }), ch({ id: 2 })],
      [
        pd({ id_chamada: 1, estado: 'autorizado', respondido_em: seg(10) }),
        pd({ id_chamada: 1, estado: 'negado', respondido_em: seg(30) }),
        pd({ id_chamada: 2, estado: 'expirado' }),
        pd({ id_chamada: 2, estado: 'pendente' }),
        // Pedido de chamada fora do conjunto (não deveria vir; ignora).
        pd({ id_chamada: 99, estado: 'autorizado', respondido_em: seg(1000) }),
      ],
      NOMES,
    );
    expect(r.total.pedidos).toEqual({ total: 4, autorizados: 1, negados: 1, expirados: 1, pendentes: 0 + 1 });
    expect(r.total.tempo_medio_decisao_s).toBe(20);
  });

  it('pedidos sem resposta: tempo médio null; relógio torto (resposta antes do pedido) não entra', () => {
    const r = agregarQualidadeIa(
      [ch({ id: 1 })],
      [pd({ id_chamada: 1, estado: 'expirado' }), pd({ id_chamada: 1, estado: 'autorizado', respondido_em: seg(-5) })],
      NOMES,
    );
    expect(r.total.tempo_medio_decisao_s).toBeNull();
    expect(r.total.pedidos.autorizados).toBe(1);
  });

  it('responsável: motivo, emergência e atendido só quando quem atendeu está entre os tocados', () => {
    const r = agregarQualidadeIa(
      [
        // Emergência: o responsável 40 atendeu.
        ch({ id: 1, ia_responsavel_motivo: 'emergencia', ia_responsaveis_tocados: '[40,41]', atendida_por_tipo: 'morador', atendida_por_id: 40 }),
        // Condomínio: ninguém atendeu.
        ch({ id: 2, ia_responsavel_motivo: 'condominio', ia_responsaveis_tocados: '[40]' }),
        // Sem resposta: atendeu um morador que não foi tocado como responsável.
        ch({ id: 3, ia_responsavel_motivo: 'sem_resposta', ia_responsaveis_tocados: '[41]', atendida_por_tipo: 'morador', atendida_por_id: 10 }),
        // Pedido do visitante: atendido pela portaria com id igual ao de um tocado (outra tabela, não conta).
        ch({ id: 4, ia_responsavel_motivo: 'pedido_do_visitante', ia_responsaveis_tocados: '[5]', atendida_por_tipo: 'portaria', atendida_por_id: 5 }),
        // JSON inválido de tocados: chamada conta, atendida não.
        ch({ id: 5, ia_responsavel_motivo: 'emergencia', ia_responsaveis_tocados: '{lixo', atendida_por_tipo: 'morador', atendida_por_id: 40 }),
        // Sem motivo: tocados sobrando não contam como chamada de responsável.
        ch({ id: 6, ia_responsaveis_tocados: '[40]', atendida_por_tipo: 'morador', atendida_por_id: 40 }),
      ],
      [],
      NOMES,
    );
    expect(r.total.responsavel).toEqual({
      chamadas: 5,
      atendidas: 1,
      por_motivo: { emergencia: 2, condominio: 1, sem_resposta: 1, pedido_do_visitante: 1 },
    });
  });

  it('métricas: custo somado, p50 e eco médios; JSON inválido ou campos errados ignorados', () => {
    const r = agregarQualidadeIa(
      [
        ch({ id: 1, ia_metricas: JSON.stringify({ custo_usd: 0.03, latencia_ms: { p50: 900 }, eco: { cortes: 2, cortado_ms: 340 } }) }),
        ch({ id: 2, ia_metricas: JSON.stringify({ custo_usd: 0.01, latencia_ms: { p50: 1100 }, eco: { cortes: 0, cortado_ms: 0 } }) }),
        ch({ id: 3, ia_metricas: '{não é json' }),
        ch({ id: 4, ia_metricas: JSON.stringify({ custo_usd: 'caro', latencia_ms: { p50: -1 }, eco: { cortes: 1, cortado_ms: 'x' } }) }),
        ch({ id: 5, ia_metricas: JSON.stringify([1, 2]) }),
        ch({ id: 6, ia_metricas: 'null' }),
        ch({ id: 7, ia_metricas: JSON.stringify({ custo_usd: 0.02, eco: { cortes: 3, cortado_ms: 160 } }) }),
      ],
      [],
      NOMES,
    );
    expect(r.total.custo_usd).toBeCloseTo(0.06, 10);
    expect(r.total.latencia_p50_ms_media).toBe(1000);
    // Cortes em 1, 4 e 7; cortado_ms válido só em 1 e 7.
    expect(r.total.eco).toEqual({ chamadas_com_corte: 3, cortado_ms_medio: 250 });
  });

  it('sem métricas válidas: latência e eco médios null, custo 0', () => {
    const r = agregarQualidadeIa([ch({ id: 1, ia_metricas: '{}' }), ch({ id: 2 })], [], NOMES);
    expect(r.total.custo_usd).toBe(0);
    expect(r.total.latencia_p50_ms_media).toBeNull();
    expect(r.total.eco).toEqual({ chamadas_com_corte: 0, cortado_ms_medio: null });
  });

  it('multi-condomínio: cada um com o seu, total soma tudo; mais chamadas primeiro', () => {
    const r = agregarQualidadeIa(
      [
        ch({ id: 1, id_condominio: 1, resultado: 'atendida_ia' }),
        ch({ id: 2, id_condominio: 2, resultado: 'cancelada' }),
        ch({ id: 3, id_condominio: 2, resultado: 'atendida_ia' }),
        ch({ id: 4, id_condominio: 3 }),
      ],
      [pd({ id_chamada: 1, estado: 'autorizado', respondido_em: seg(8) }), pd({ id_chamada: 3, estado: 'negado', respondido_em: seg(4) })],
      NOMES,
    );
    expect(r.condominios.map((c) => [c.id_condominio, c.nome, c.chamadas_ia])).toEqual([
      [2, 'Jardins', 2],
      [1, 'Boa Vista', 1],
      [3, 'Condomínio 3', 1],
    ]);
    const jardins = r.condominios[0];
    expect(jardins).toMatchObject({ resolvidas_ia: 1, abandonos: 1, pedidos: { total: 1, negados: 1 }, tempo_medio_decisao_s: 4 });
    expect(r.condominios[1]).toMatchObject({ pedidos: { total: 1, autorizados: 1 }, tempo_medio_decisao_s: 8 });
    expect(r.total).toMatchObject({ chamadas_ia: 4, resolvidas_ia: 2, abandonos: 1, pedidos: { total: 2 }, tempo_medio_decisao_s: 6 });
  });

  it('a resposta nunca carrega dado pessoal (só contagens)', () => {
    const r = agregarQualidadeIa(
      [ch({ id: 1, ia_responsavel_motivo: 'emergencia', ia_responsaveis_tocados: '[40]', atendida_por_tipo: 'morador', atendida_por_id: 40 })],
      [pd({ id_chamada: 1, estado: 'autorizado', respondido_em: seg(3) })],
      NOMES,
    );
    const texto = JSON.stringify(r);
    expect(texto).not.toContain('40');
    expect(texto).not.toMatch(/nome_falado|transcri|cpf|documento/i);
  });
});

describe('lerDias / lerIdCondominio', () => {
  const motivo = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return ((e as BadRequestException).getResponse() as any).motivo;
    }
    return 'não lançou';
  };

  it('dias: padrão 7, inteiro de 1 a 90', () => {
    expect(lerDias(undefined)).toBe(7);
    expect(lerDias('')).toBe(7);
    expect(lerDias('1')).toBe(1);
    expect(lerDias('90')).toBe(90);
    for (const v of ['0', '91', '-1', '7.5', 'abc', '1e1', ' 7']) expect(motivo(() => lerDias(v))).toBe('dias_invalido');
  });

  it('id_condominio: opcional, inteiro positivo', () => {
    expect(lerIdCondominio(undefined)).toBeNull();
    expect(lerIdCondominio('')).toBeNull();
    expect(lerIdCondominio('12')).toBe(12);
    for (const v of ['0', '-3', 'x', '1.5']) expect(motivo(() => lerIdCondominio(v))).toBe('id_condominio_invalido');
  });
});

describe('QualidadeIaService', () => {
  function banco(chamadas: any[], pedidos: any[], condominios: any[]) {
    return {
      interfone_Chamadas: { findMany: jest.fn(async () => chamadas) },
      interfone_Pedidos: { findMany: jest.fn(async () => pedidos) },
      condominios: { findMany: jest.fn(async () => condominios) },
    } as any;
  }
  const AGORA = new Date('2026-12-11T03:00:00Z');

  it('consulta pelo período (índice de ia_iniciada_em), select enxuto e sem dado pessoal', async () => {
    const prisma = banco([ch({ id: 1, id_condominio: 1, resultado: 'atendida_ia' })], [pd({ id_chamada: 1, estado: 'autorizado' })], [{ id: 1, nome: 'Boa Vista' }]);
    const s = new QualidadeIaService(prisma);
    const r = await s.qualidade({ dias: 7, idCondominio: null, agora: AGORA });

    expect(r.periodo).toEqual({ inicio: '2026-12-04T03:00:00.000Z', fim: '2026-12-11T03:00:00.000Z', dias: 7 });
    const a = prisma.interfone_Chamadas.findMany.mock.calls[0][0];
    expect(a.where).toEqual({ ia_iniciada_em: { gte: new Date('2026-12-04T03:00:00Z'), lte: AGORA } });
    expect(Object.keys(a.select)).not.toEqual(expect.arrayContaining(['ia_transcricao']));
    for (const k of ['ia_transcricao', 'ia_resumo', 'atendida_por_nome', 'foto']) expect(a.select[k]).toBeUndefined();
    const p = prisma.interfone_Pedidos.findMany.mock.calls[0][0];
    for (const k of ['nome_falado', 'nome_ouvido', 'documento', 'respondido_por_nome', 'foto']) expect(p.select[k]).toBeUndefined();
    expect(p.where).toEqual({ origem: 'ia', chamada: a.where });
    expect(r.condominios).toHaveLength(1);
    expect(r.total.chamadas_ia).toBe(1);
  });

  it('filtro por condomínio vai no where; condomínio sem chamadas aparece zerado', async () => {
    const prisma = banco([], [], [{ id: 2, nome: 'Jardins' }]);
    const s = new QualidadeIaService(prisma);
    const r = await s.qualidade({ dias: 30, idCondominio: 2, agora: AGORA });
    expect(prisma.interfone_Chamadas.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 2 });
    // Sem chamadas não consulta pedidos.
    expect(prisma.interfone_Pedidos.findMany).not.toHaveBeenCalled();
    expect(r.condominios).toEqual([expect.objectContaining({ id_condominio: 2, nome: 'Jardins', chamadas_ia: 0, tempo_medio_decisao_s: null })]);
    expect(r.total.chamadas_ia).toBe(0);
  });

  it('M5: pede no máximo LIMITE_LINHAS+1 linhas, mais recentes primeiro, e marca truncado=false quando cabe', async () => {
    const prisma = banco([ch({ id: 1, id_condominio: 1 })], [], [{ id: 1, nome: 'A' }]);
    const r = await new QualidadeIaService(prisma).qualidade({ dias: 90, idCondominio: null, agora: AGORA });
    const a = prisma.interfone_Chamadas.findMany.mock.calls[0][0];
    expect(a.take).toBe(LIMITE_LINHAS + 1);
    expect(a.orderBy).toEqual({ ia_iniciada_em: 'desc' });
    expect(r.truncado).toBe(false);
  });

  it('M5: passou do teto → descarta a sobra, truncado=true e os pedidos só desde a chamada mais antiga lida', async () => {
    const linhas = Array.from({ length: LIMITE_LINHAS + 1 }, (_, i) => ({
      ...ch({ id: i + 1, id_condominio: 1, resultado: 'atendida_ia' }),
      ia_iniciada_em: new Date(AGORA.getTime() - (i + 1) * 1000),
    }));
    const prisma = banco(linhas, [], [{ id: 1, nome: 'A' }]);
    const r = await new QualidadeIaService(prisma).qualidade({ dias: 90, idCondominio: null, agora: AGORA });
    expect(r.truncado).toBe(true);
    expect(r.total.chamadas_ia).toBe(LIMITE_LINHAS);
    const p = prisma.interfone_Pedidos.findMany.mock.calls[0][0];
    expect(p.where.chamada.ia_iniciada_em.gte).toEqual(new Date(AGORA.getTime() - LIMITE_LINHAS * 1000));
    expect(p.take).toBeGreaterThan(0);
  });

  it('condomínio filtrado inexistente: lista vazia', async () => {
    const s = new QualidadeIaService(banco([], [], []));
    const r = await s.qualidade({ dias: 7, idCondominio: 999, agora: AGORA });
    expect(r.condominios).toEqual([]);
  });
});
