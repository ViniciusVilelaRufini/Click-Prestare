import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * Gaveta "Nova visita para <pessoa>" (reaproveita foto e documento):
 * - o operador escolhe os dias da semana da visita recorrente (mesmo seletor
 *   do cadastro; nenhum dia = todos os dias) e eles vão no corpo da API;
 * - o documento já cadastrado aparece mascarado e somente leitura — antes o
 *   `***.***.*46-87` da lista passava pela máscara de digitação e virava "468.7";
 * - salvar nunca manda nome/documento: o CPF da pessoa não muda.
 */
describe('Visitantes — Nova visita: dias da semana e documento reaproveitado', () => {
  let service: any;
  afterEach(() => TestBed.resetTestingModule());

  function build() {
    service = {
      listarPessoas: jest.fn(() => of([])),
      novaVisitaPessoa: jest.fn(() => of({})),
      create: jest.fn(() => of({})),
      buscarPessoa: jest.fn(() => of(null)),
    };
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    return { fixture, tela: fixture.componentInstance };
  }

  const caio = {
    id: 77,
    id_pessoa: 7,
    nome: 'Caio Garcia',
    doc_identificacao: '***.***.*46-87',
    is_prestador: 0,
    is_visitante: 1,
    bloqueado: 0,
    foto_pessoa: null,
    foto_documento: null,
    dias_semana: null,
    apartamentosVisitados: [],
  } as unknown as Pessoa;

  /** Janela de vários dias (recorrente exige término a mais de 24 h). */
  function janelaLonga(tela: VisitantesPageComponent) {
    tela.novo.id_apartamento = 101;
    tela.novo.data_hora_inicio = '2030-01-01T08:00';
    tela.novo.data_hora_termino = '2030-02-01T18:00';
  }

  it('manda os dias marcados na gaveta para a API', () => {
    const { tela } = build();
    tela.abrirNovaVisita(caio);
    janelaLonga(tela);
    tela.toggleDiaSemana('seg');
    tela.toggleDiaSemana('qua');
    tela.salvar();
    expect(service.novaVisitaPessoa).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id_apartamento: 101, dias_semana: 'seg,qua' }),
    );
  });

  it('nenhum dia marcado = todos os dias: manda vazio (não herda os antigos)', () => {
    const { tela } = build();
    tela.abrirNovaVisita({ ...caio, dias_semana: 'seg,ter,qua' } as Pessoa);
    janelaLonga(tela);
    tela.aplicarPresetDias('nenhum');
    tela.salvar();
    expect(service.novaVisitaPessoa).toHaveBeenCalledWith(7, expect.objectContaining({ dias_semana: '' }));
  });

  // Produção 17/12/2026 (quinta): Pessoa 2000043, visita 1000128 de um dia só na quarta
  // (13:37:48 UTC → 02:59:59 UTC = 10:37 → 23:59:59 de Brasília, dias_semana='qua').
  // A nova visita de quinta não pode herdar o 'qua': ficaria fora do dia e o facial a revoga.
  describe('visita de um dia que vai até 23:59 de Brasília (visita 1000128)', () => {
    const pessoa2000043 = {
      ...caio,
      id: 1000128,
      id_pessoa: 2000043,
      dias_semana: 'qua',
      dias_semana_inicio: '2026-12-16T13:37:48.000Z',
      dias_semana_termino: '2026-12-17T02:59:59.000Z',
      data_hora_inicio: '2026-12-16T13:37:48.000Z',
      data_hora_termino: '2026-12-17T02:59:59.000Z',
    } as unknown as Pessoa;

    it('abre sem dias marcados e salva com dias_semana vazio (todos os dias)', () => {
      const { tela } = build();
      tela.abrirNovaVisita(pessoa2000043);
      expect(tela.diasSemanaSelecionados()).toEqual([]);
      tela.novo.id_apartamento = 101;
      tela.salvar();
      expect(service.novaVisitaPessoa).toHaveBeenCalledWith(2000043, expect.objectContaining({ dias_semana: '' }));
    });

    it('API antiga (sem dias_semana_inicio/termino): mesma coisa pela janela da visita principal', () => {
      const { tela } = build();
      const { dias_semana_inicio: _i, dias_semana_termino: _t, ...semOrigem } = pessoa2000043 as any;
      tela.abrirNovaVisita(semOrigem as Pessoa);
      expect(tela.diasSemanaSelecionados()).toEqual([]);
    });
  });

  it('salvar a nova visita não manda nome nem documento (o CPF da pessoa não muda)', () => {
    const { tela } = build();
    tela.abrirNovaVisita(caio);
    janelaLonga(tela);
    // Mesmo que o campo tenha virado o pedaço "468.7" (bug antigo), nada de identidade sai.
    tela.novo.doc_identificacao = '468.7';
    tela.salvar();
    const corpo = service.novaVisitaPessoa.mock.calls[0][1];
    expect(corpo).not.toHaveProperty('doc_identificacao');
    expect(corpo).not.toHaveProperty('nome');
  });

  it('sair do documento na Nova visita não busca pessoa pelo valor mascarado', () => {
    const { tela } = build();
    tela.abrirNovaVisita(caio);
    tela.verificarPessoaExistente();
    expect(service.buscarPessoa).not.toHaveBeenCalled();
  });

  it('a gaveta mostra o documento mascarado, somente leitura, e o seletor de dias para visitante', async () => {
    const { fixture, tela } = build();
    tela.abrirNovaVisita(caio);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const doc = el.querySelector('[data-campo="doc"]') as HTMLInputElement;
    expect(doc.value).toBe('***.***.*46-87');
    expect(doc.readOnly).toBe(true);
    const chips = Array.from(el.querySelectorAll('[data-dias-semana] .ps-dia-chip')).map((b) => b.textContent?.trim());
    expect(chips).toEqual(['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']);
  });

  it('marcar um dia na gaveta reflete no chip (aria-pressed)', async () => {
    const { fixture, tela } = build();
    tela.abrirNovaVisita(caio);
    fixture.detectChanges();
    await fixture.whenStable();
    const seg = fixture.nativeElement.querySelector('[data-dias-semana] .ps-dia-chip') as HTMLButtonElement;
    seg.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(tela.novo.dias_semana).toBe('seg');
    expect(seg.getAttribute('aria-pressed')).toBe('true');
  });

  it('o cadastro normal de visitante também tem o seletor e manda os dias', async () => {
    const { fixture, tela } = build();
    tela.abrirNovo();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('[data-dias-semana] .ps-dia-chip').length).toBe(7);
  });
});
