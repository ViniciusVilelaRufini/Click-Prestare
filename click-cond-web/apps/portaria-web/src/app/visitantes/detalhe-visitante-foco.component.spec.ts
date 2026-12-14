import { TestBed } from '@angular/core/testing';
import { DetalheVisitanteFocoComponent } from './detalhe-visitante-foco.component';
import { DetalheFoco } from './detalhe-visitante.util';
import { VisitanteDetalhes } from './visitantes.service';

describe('DetalheVisitanteFocoComponent', () => {
  const D = {
    visitante: {
      id: 1, nome: 'Maria Souza', id_apartamento: 10, blocoAptoAtual: 'Bloco A - 101',
      criadoPor: 'Portaria X', data_hora_inicio: '2026-12-01T10:00:00.000Z', data_hora_termino: null,
      codigo_acesso: '482913', temPinAtivo: true, data_entrada: null, data_saida: null,
      dias_semana: 'seg,ter', vaga: null, created_at: '2026-12-01T09:00:00.000Z',
    },
    stats: {
      totalEntradas: 2, totalSaidas: 1, totalNegados: 1, primeiraVisita: null, ultimaVisita: null,
      acessosFaciais: 2, acessosPin: 1, tempoMedioMs: 3_600_000, permanenciaCount: 1,
      apartamentosVisitados: [
        { id: 10, blocoApto: 'Bloco A - 101', visitas: 1, autorizadoPor: 'Joao' },
        { id: 20, blocoApto: 'Bloco B - 202', visitas: 1, autorizadoPor: 'Ana' },
      ],
    },
    timeline: [
      { evento: 'entrada', timestamp: '2026-12-01T10:00:00.000Z', metodo: 'facial', metodoLabel: 'Facial', terminalNome: 'Terminal Hall', idApartamento: 10, blocoApto: 'Bloco A - 101', idVisitanteRegistro: 1 },
      { evento: 'saida', timestamp: '2026-12-01T11:00:00.000Z', metodo: 'facial', metodoLabel: 'Facial', terminalNome: 'Terminal Hall', idApartamento: 10, blocoApto: 'Bloco A - 101', idVisitanteRegistro: 1 },
      { evento: 'entrada', timestamp: '2026-12-02T10:00:00.000Z', metodo: 'pin', metodoLabel: 'PIN', terminalNome: 'Terminal Garagem', idApartamento: 20, blocoApto: 'Bloco B - 202', idVisitanteRegistro: 2 },
      { evento: 'negado', timestamp: '2026-12-03T10:00:00.000Z', metodo: 'facial', metodoLabel: 'Facial', terminalNome: 'Terminal Hall', idApartamento: 10, blocoApto: 'Bloco A - 101', idVisitanteRegistro: 1, observacao: 'Fora da janela' },
    ],
  } as unknown as VisitanteDetalhes;

  function build(foco: DetalheFoco, dados: VisitanteDetalhes = D, prestador = false, dias: string | null = null) {
    TestBed.configureTestingModule({ imports: [DetalheVisitanteFocoComponent] });
    const f = TestBed.createComponent(DetalheVisitanteFocoComponent);
    f.componentRef.setInput('dados', dados);
    f.componentRef.setInput('foco', foco);
    f.componentRef.setInput('prestador', prestador);
    f.componentRef.setInput('diasPermitidos', dias);
    f.detectChanges();
    return f;
  }
  const txt = (f: any) => f.nativeElement.textContent as string;

  afterEach(() => TestBed.resetTestingModule());

  it('entradas lista 2 itens com o terminal', () => {
    const f = build({ tipo: 'entradas' });
    expect(f.nativeElement.querySelectorAll('[data-evento]').length).toBe(2);
    expect(txt(f)).toContain('Terminal Garagem');
  });

  it('permanencia mostra o par em aberto', () => {
    const f = build({ tipo: 'permanencia' });
    expect(txt(f)).toContain('Em aberto');
    expect(txt(f)).toContain('1 h');
  });

  it('apartamento mostra só eventos daquele apto', () => {
    const f = build({ tipo: 'apartamento', idApartamento: 20 });
    expect(f.nativeElement.querySelectorAll('[data-evento]').length).toBe(1);
    expect(txt(f)).toContain('Ana');
  });

  it('autorizacao mostra PIN ativo e nunca o código', () => {
    const f = build({ tipo: 'autorizacao' });
    expect(txt(f)).toContain('PIN ativo');
    expect(txt(f)).not.toContain('482913');
  });

  // 14/12: a terceira categoria (interfone) no KPI e no painel de lista.
  it('metodo conta e lista as entradas pelo interfone', () => {
    const comInterfone = {
      ...D,
      timeline: [
        ...(D.timeline as any[]),
        { evento: 'entrada', timestamp: '2026-12-04T10:00:00.000Z', metodo: 'portaria_virtual', metodoLabel: 'Portaria virtual', idVisitanteRegistro: 3 },
        { evento: 'entrada', timestamp: '2026-12-05T10:00:00.000Z', metodo: 'morador_interfone', metodoLabel: 'Morador', idVisitanteRegistro: 4 },
      ],
    } as unknown as VisitanteDetalhes;
    const f = build({ tipo: 'metodo' }, comInterfone);
    expect(f.nativeElement.querySelector('[data-kpi-interfone]').textContent).toContain('2');
    expect(txt(f)).toContain('Entradas pelo interfone (2)');
    expect(txt(f)).toContain('Portaria virtual');
    expect(txt(f)).toContain('5 registros');
  });

  it('Voltar emite voltar', () => {
    const f = build({ tipo: 'entradas' });
    const spy = jest.fn();
    f.componentInstance.voltar.subscribe(spy);
    f.nativeElement.querySelector('button[aria-label="Voltar para o resumo"]').click();
    expect(spy).toHaveBeenCalled();
  });

  it('prestador sem recusas diz prestador', () => {
    const f = build({ tipo: 'recusas' }, { ...D, timeline: [] } as VisitanteDetalhes, true);
    expect(txt(f)).toContain('prestador');
  });

  it('mostra os dias já formatados e nunca o dias_semana cru', () => {
    for (const tipo of ['autorizacao', 'janela'] as const) {
      const f = build({ tipo }, D, false, 'Segunda a Sexta');
      expect(txt(f)).toContain('Segunda a Sexta');
      expect(txt(f)).not.toContain('seg,ter');
      TestBed.resetTestingModule();
    }
    const f = build({ tipo: 'janela' });
    expect(txt(f)).toContain('Todos os dias');
    expect(txt(f)).not.toContain('seg,ter');
  });
});
