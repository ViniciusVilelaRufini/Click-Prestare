import { CATALOGO_SUPORTE, acaoDoCatalogo, descricaoAuditoria, PRAZO_EXECUCAO_MS, PRAZO_ENTREGA_MS } from './suporte-catalogo';

describe('CATALOGO_SUPORTE', () => {
  it('ids únicos', () => expect(new Set(CATALOGO_SUPORTE.map(a => a.id)).size).toBe(CATALOGO_SUPORTE.length));
  it('tem exatamente estas ações (fase 1 + aparelho da fase 2)', () => expect(CATALOGO_SUPORTE.map(a => a.id).sort()).toEqual([
    'agente.atualizar','agente.estado','agente.fila_ver','agente.registros','agente.reiniciar',
    'aparelho.abrir_porta_teste','aparelho.foto','aparelho.ping','rede.procurar',
    'aparelho.info','aparelho.relogio_acertar','aparelho.reiniciar'].sort()));
  it('ações de aparelho da fase 2: só dahua, versão mínima, fila do aparelho', () => {
    for (const id of ['aparelho.info', 'aparelho.relogio_acertar', 'aparelho.reiniciar']) {
      expect(acaoDoCatalogo(id)).toMatchObject({ alvo: 'aparelho', marcas: ['dahua'], versaoMinimaAgente: '2026.12.15.1', executor: 'fila_aparelho' });
    }
    expect(acaoDoCatalogo('aparelho.reiniciar')!.confirmacao).toBe('digitar_nome');
    expect(acaoDoCatalogo('aparelho.relogio_acertar')!.confirmacao).toBe('simples');
    expect(acaoDoCatalogo('aparelho.info')!.natureza).toBe('le');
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
  it('só as ações aparelho.* têm alvo aparelho', () =>
    CATALOGO_SUPORTE.forEach(a => expect(a.alvo === 'aparelho').toBe(a.id.startsWith('aparelho.'))));
  it('prazos do canal de agente', () => {
    expect(PRAZO_EXECUCAO_MS).toEqual({ 'agente.registros': 60_000, 'agente.reiniciar': 360_000, 'agente.fila_ver': 60_000, 'rede.procurar': 300_000 });
    expect(PRAZO_ENTREGA_MS).toBe(120_000);
  });
  it('registros declara linhas, nivel e texto', () => {
    const args = acaoDoCatalogo('agente.registros')!.args!;
    expect(args.linhas).toMatchObject({ tipo: 'numero', padrao: 500, max: 5000 });
    expect(args.nivel).toMatchObject({ tipo: 'lista', opcoes: ['erro', 'aviso', 'tudo'], padrao: 'tudo' });
    expect(args.texto.tipo).toBe('texto');
  });
});
