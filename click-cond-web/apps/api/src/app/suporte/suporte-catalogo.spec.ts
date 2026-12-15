import { CATALOGO_SUPORTE, acaoDoCatalogo, descricaoAuditoria, PRAZO_EXECUCAO_MS, PRAZO_ENTREGA_MS } from './suporte-catalogo';

describe('CATALOGO_SUPORTE', () => {
  it('ids únicos', () => expect(new Set(CATALOGO_SUPORTE.map(a => a.id)).size).toBe(CATALOGO_SUPORTE.length));
  it('tem exatamente estas 15 ações', () => expect(CATALOGO_SUPORTE.map(a => a.id).sort()).toEqual([
    'agente.atualizar','agente.estado','agente.fila_ver','agente.registros','agente.reiniciar',
    'aparelho.abrir_porta_teste','aparelho.foto','aparelho.ping','rede.procurar',
    'aparelho.info','aparelho.relogio_acertar','aparelho.reiniciar','aparelho.diagnostico_listagem','conferencia.corrigir','conferencia.ver'].sort()));
  it('ações de aparelho da fase 2: só dahua, versão mínima, fila do aparelho', () => {
    for (const id of ['aparelho.info', 'aparelho.relogio_acertar', 'aparelho.reiniciar']) {
      expect(acaoDoCatalogo(id)).toMatchObject({ alvo: 'aparelho', marcas: ['dahua'], versaoMinimaAgente: '2026.12.15.1', executor: 'fila_aparelho' });
    }
    expect(acaoDoCatalogo('aparelho.reiniciar')!.confirmacao).toBe('digitar_nome');
    expect(acaoDoCatalogo('aparelho.relogio_acertar')!.confirmacao).toBe('simples');
    expect(acaoDoCatalogo('aparelho.info')!.natureza).toBe('le');
  });
  it('diagnóstico de listagem: só leitura, dahua, agente 2026.12.15.2, sem confirmação, fila do aparelho', () => {
    expect(acaoDoCatalogo('aparelho.diagnostico_listagem')).toMatchObject({
      alvo: 'aparelho', natureza: 'le', quemPode: ['operadora'], confirmacao: 'nenhuma',
      marcas: ['dahua'], versaoMinimaAgente: '2026.12.15.2', executor: 'fila_aparelho',
    });
    expect(descricaoAuditoria('aparelho.diagnostico_listagem', 'concluido', 'Portão')).toBe('Suporte Prestare testou a listagem do aparelho Portão');
  });
  it('marcas só nas ações de aparelho (agente e condomínio não têm marcas)', () =>
    CATALOGO_SUPORTE.filter(a => a.alvo !== 'aparelho').forEach(a => expect(a.marcas).toBeUndefined()));
  it('conferência: só dahua (face_id do Control iD é interno do aparelho)', () => {
    for (const id of ['conferencia.ver', 'conferencia.corrigir']) expect(acaoDoCatalogo(id)!.marcas).toEqual(['dahua']);
  });
  it('auditoria das ações da fase 2', () => {
    expect(descricaoAuditoria('aparelho.reiniciar', 'concluido', 'Portão')).toBe('Suporte Prestare reiniciou o aparelho Portão');
    expect(descricaoAuditoria('aparelho.relogio_acertar', 'concluido', 'Portão')).toBe('Suporte Prestare acertou o relógio do aparelho Portão');
    expect(descricaoAuditoria('aparelho.info', 'concluido', 'Portão')).toBe('Suporte Prestare consultou as informações do aparelho Portão');
    expect(descricaoAuditoria('aparelho.reiniciar', 'falhou', 'Portão', 'sem resposta')).toContain('(falhou: sem resposta)');
  });
  it('toda ação "age" pede confirmação', () =>
    CATALOGO_SUPORTE.filter(a => a.natureza === 'age').forEach(a => expect(a.confirmacao).not.toBe('nenhuma')));
  it('abrir porta pede digitar o nome', () => expect(acaoDoCatalogo('aparelho.abrir_porta_teste')!.confirmacao).toBe('digitar_nome'));
  it('fase 1: só a operadora pode pedir', () => CATALOGO_SUPORTE.forEach(a => expect(a.quemPode).toEqual(['operadora'])));
  it('executores', () => {
    expect(acaoDoCatalogo('agente.registros')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.reiniciar')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.fila_ver')!.executor).toBe('agente');
    expect(acaoDoCatalogo('agente.estado')!.executor).toBe('nuvem');
    expect(acaoDoCatalogo('aparelho.ping')!.executor).toBe('fila_aparelho');
  });
  it('id desconhecido → null', () => expect(acaoDoCatalogo('x.y')).toBeNull());
  it('só as ações aparelho.* e conferencia.* têm alvo aparelho', () =>
    CATALOGO_SUPORTE.forEach(a => expect(a.alvo === 'aparelho').toBe(/^(aparelho|conferencia)\./.test(a.id))));
  it('prazos do canal de agente', () => {
    expect(PRAZO_EXECUCAO_MS).toEqual({
      'agente.registros': 60_000, 'agente.reiniciar': 360_000, 'agente.fila_ver': 60_000, 'rede.procurar': 300_000,
      'conferencia.ver': 300_000, 'conferencia.corrigir': 300_000,
    });
    expect(PRAZO_ENTREGA_MS).toBe(120_000);
  });
  it('registros declara linhas, nivel e texto', () => {
    const args = acaoDoCatalogo('agente.registros')!.args!;
    expect(args.linhas).toMatchObject({ tipo: 'numero', padrao: 500, max: 5000 });
    expect(args.nivel).toMatchObject({ tipo: 'lista', opcoes: ['erro', 'aviso', 'tudo'], padrao: 'tudo' });
    expect(args.texto.tipo).toBe('texto');
  });
  it('conferência: ver lê sem confirmação, corrigir age com confirmação simples; nuvem, alvo aparelho', () => {
    expect(acaoDoCatalogo('conferencia.ver')).toMatchObject({ alvo: 'aparelho', natureza: 'le', confirmacao: 'nenhuma', executor: 'nuvem' });
    expect(acaoDoCatalogo('conferencia.corrigir')).toMatchObject({ alvo: 'aparelho', natureza: 'age', confirmacao: 'simples', executor: 'nuvem' });
  });
  it('auditoria da conferência em frase legível, com as contagens da correção', () => {
    expect(descricaoAuditoria('conferencia.ver', 'concluido', 'Portão')).toBe('Suporte Prestare conferiu os cadastros do aparelho Portão');
    expect(descricaoAuditoria('conferencia.corrigir', 'concluido', 'Portão', null, { regravadas: 2, removidas: 1 }))
      .toBe('Suporte Prestare corrigiu os cadastros do aparelho Portão (2 regravados, 1 removidos)');
    expect(descricaoAuditoria('conferencia.corrigir', 'concluido', 'Portão', null, { regravadas: 0, removidas: 0, recargaCompleta: true }))
      .toBe('Suporte Prestare corrigiu os cadastros do aparelho Portão (recarga completa iniciada, 0 removidos)');
    expect(descricaoAuditoria('conferencia.corrigir', 'concluido', 'Portão', null, { regravadas: 2, removidas: 1, revogadas: 3 }))
      .toBe('Suporte Prestare corrigiu os cadastros do aparelho Portão (2 regravados, 1 removidos, 3 revogados)');
    expect(descricaoAuditoria('conferencia.corrigir', 'falhou', 'Portão', 'falha ao remover as sobras', { regravadas: 2, removidas: 0, revogadas: 0 }))
      .toBe('Suporte Prestare pediu a correção dos cadastros do aparelho Portão (falhou: falha ao remover as sobras; 2 regravados, 0 removidos)');
    expect(descricaoAuditoria('conferencia.corrigir', 'concluido', 'Portão', null, { regravadas: 0, removidas: 1, sobrandoAguardandoTotal: 2 }))
      .toBe('Suporte Prestare corrigiu os cadastros do aparelho Portão (0 regravados, 1 removidos, 2 aguardando confirmação)');
    expect(descricaoAuditoria('conferencia.corrigir', 'falhou', 'Portão', 'agente offline'))
      .toBe('Suporte Prestare pediu a correção dos cadastros do aparelho Portão (falhou: agente offline)');
  });
});
