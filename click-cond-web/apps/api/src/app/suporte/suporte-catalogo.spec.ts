import { CATALOGO_SUPORTE, acaoDoCatalogo, PRAZO_EXECUCAO_MS, PRAZO_ENTREGA_MS } from './suporte-catalogo';

describe('CATALOGO_SUPORTE', () => {
  it('ids únicos', () => expect(new Set(CATALOGO_SUPORTE.map(a => a.id)).size).toBe(CATALOGO_SUPORTE.length));
  it('fase 1 tem exatamente estas ações', () => expect(CATALOGO_SUPORTE.map(a => a.id).sort()).toEqual([
    'agente.atualizar','agente.estado','agente.fila_ver','agente.registros','agente.reiniciar',
    'aparelho.abrir_porta_teste','aparelho.foto','aparelho.ping','rede.procurar'].sort()));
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
