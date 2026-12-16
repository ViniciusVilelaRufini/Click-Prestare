import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { CrmApi } from '../crm.service';
import { CrmStore } from '../crm.store';
import { DiagnosticoCrmApi } from '../diagnostico.service';
import { ToastService } from '../../shared/toast.service';
import type { ExecucaoDoChamado, Ocorrencia } from '../crm.models';
import { CrmChamadosComponent } from './crm-chamados.component';

const CHAMADO = (id: number, origem: string | null): Ocorrencia => ({
  id,
  descricao: 'Facial Entrada está offline (sistema)',
  resposta: null,
  resposta_at: null,
  status: 'Pendente',
  created_at: '2026-12-16T10:00:00.000Z',
  categoria: { nome: 'Facial offline' },
  condominio: { nome: 'Boa Vista' },
  criadoPor: null,
  origem,
});

const EXECUCAO: ExecucaoDoChamado = {
  id: 'e1',
  ficha: 'aparelhos',
  rotulo: '',
  verificacoes: [
    { codigo: 'agente', titulo: 'Computador da portaria', estado: 'ok', texto: 'Computador da portaria respondendo.' },
    { codigo: 'online:7', titulo: 'Entrada: comunicação', estado: 'problema', texto: 'Facial Entrada está offline.' },
    { codigo: 'relogio:7', titulo: 'Entrada: relógio', estado: 'nao_verificado', texto: '' },
  ],
  achados: ['Facial Entrada está offline.'],
  correcoes: [
    { id: 'c1', codigo: 'atualizar_agente', titulo: 'Atualizar o programa da portaria', autonomia: 'sozinha', soSindico: false, estado: 'aplicada', texto: 'Programa atualizado.' },
    { id: 'c2', codigo: 'reiniciar_aparelho:7', titulo: 'Reiniciar o aparelho', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' },
    { id: 'c3', codigo: 'acertar_relogio:7', titulo: 'Acertar o relógio do aparelho', autonomia: 'confirmar', soSindico: false, estado: 'falhou', texto: 'não deu certo agora' },
  ],
  duracaoMs: 900,
  criadaEm: '2026-12-16T13:05:00.000Z',
  origem: 'chamado',
  resolveu: null,
  voltouEm: null,
};

describe('CrmChamadosComponent: diagnóstico automático no modal', () => {
  let diag: { daOcorrencia: jest.Mock; placar: jest.Mock };

  function render(daOcorrencia: jest.Mock = jest.fn(() => of([EXECUCAO]))) {
    diag = { daOcorrencia, placar: jest.fn() };
    TestBed.configureTestingModule({
      imports: [CrmChamadosComponent],
      providers: [
        { provide: CrmApi, useValue: { getOcorrencias: jest.fn(() => of([])), listMessages: jest.fn(() => of([])) } },
        { provide: DiagnosticoCrmApi, useValue: diag },
        { provide: CrmStore, useValue: { clientes: signal([]), carregar: jest.fn() } },
        { provide: ToastService, useValue: { trigger: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(CrmChamadosComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const abrir = (o: Ocorrencia) => {
      fixture.componentInstance.abrirRespostaOcorrencia(o);
      fixture.detectChanges();
    };
    return { fixture, el, abrir, q: <T extends Element>(s: string) => el.querySelector(s) as T, qa: (s: string) => Array.from(el.querySelectorAll(s)) };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('modal de chamado de sistema busca e mostra o diagnóstico', () => {
    const { abrir, q, qa, fixture } = render();
    abrir(CHAMADO(41, 'sistema'));
    expect(diag.daOcorrencia).toHaveBeenCalledWith(41);
    const bloco = q('[data-diag-chamado]');
    expect(bloco.textContent).toContain('Diagnóstico automático');
    const linhas = qa('[data-diag-chamado] [data-diag-linha]').map((l) => l.textContent?.replace(/\s+/g, ' ').trim());
    // Problema primeiro (mesma ordem do Atendimento), com o mesmo símbolo.
    expect(linhas[0]).toContain('✗');
    expect(linhas[0]).toContain('Facial Entrada está offline.');
    expect(linhas.some((l) => l?.includes('✓') && l.includes('Computador da portaria respondendo.'))).toBe(true);
    expect(linhas.some((l) => l?.includes('não consegui verificar'))).toBe(true);
    expect(q('[data-diag-chamado] [data-diag-achado]').textContent).toContain('Facial Entrada está offline.');
    const corr = qa('[data-diag-chamado] [data-correcao-resultado]').map((c) => c.textContent ?? '');
    expect(corr.some((c) => c.includes('✓ feito') && c.includes('Programa atualizado.'))).toBe(true);
    expect(corr.some((c) => c.includes('Reiniciar o aparelho'))).toBe(true);
    expect(corr.some((c) => c.includes('não deu certo agora'))).toBe(true);
    // Sem botões de correção: o chamado não tem conversa.
    expect(q('[data-diag-chamado] button')).toBeNull();
    // Reabrir outro chamado de sistema refaz a busca; resposta antiga que chegue depois é descartada.
    const lenta = new Subject<ExecucaoDoChamado[]>();
    diag.daOcorrencia.mockReturnValueOnce(lenta).mockReturnValueOnce(of([]));
    abrir(CHAMADO(42, 'sistema'));
    abrir(CHAMADO(43, 'sistema'));
    lenta.next([EXECUCAO]);
    fixture.detectChanges();
    expect(q('[data-diag-chamado]').textContent).toContain('Nenhum diagnóstico');
  });

  it('chamado de usuário não busca', () => {
    const { abrir, q } = render();
    abrir(CHAMADO(50, 'portaria'));
    abrir(CHAMADO(51, null));
    expect(diag.daOcorrencia).not.toHaveBeenCalled();
    expect(q('[data-diag-chamado]')).toBeNull();
  });

  it('erro ao buscar o diagnóstico mostra aviso no bloco', () => {
    const { abrir, q } = render(jest.fn(() => throwError(() => new Error('x'))));
    abrir(CHAMADO(41, 'sistema'));
    expect(q('[data-diag-chamado]').textContent).toContain('Não foi possível carregar o diagnóstico');
  });
});
