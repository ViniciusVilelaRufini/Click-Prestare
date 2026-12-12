import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * Cadastro pelo interfone com validade "hoje": `dias_semana` = o dia de hoje só para a liberação
 * sobreviver à saída até 23:59. Na tela isso é uma visita de um dia, não "Visitante recorrente", e
 * o "Editar pessoa" não pode mostrar só "Ter" marcado — nem apagar o dia ao salvar sem mexer.
 */
describe('VisitantesPageComponent — visita de um dia com dias_semana', () => {
  let service: any;

  function build(): VisitantesPageComponent {
    service = {
      listarPessoas: jest.fn(() => of([])),
      atualizarPessoa: jest.fn(() => of({ ok: true, atualizados: 1 })),
      novaVisitaPessoa: jest.fn(() => of({ id: 1 })),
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
    return TestBed.createComponent(VisitantesPageComponent).componentInstance;
  }

  const agora = new Date();
  // Dia de hoje em Brasília (UTC-3, sem horário de verão): início às 00:00:01, fim às 23:59:59.
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
  const inicio = new Date(`${ymd}T00:00:01-03:00`).toISOString();
  const fimDoDia = new Date(`${ymd}T23:59:59-03:00`).toISOString();

  const doInterfone = {
    id: 1000020,
    id_pessoa: 2000020,
    nome: 'QA_Interfone',
    doc_identificacao: '',
    is_prestador: 0,
    is_visitante: 1,
    tag_rfid: null,
    bloqueado: 0,
    dias_semana: 'ter',
    dias_semana_inicio: inicio,
    dias_semana_termino: fimDoDia,
    categorias: 'Portaria virtual',
    foto_pessoa: null,
    foto_documento: null,
    data_hora_inicio: inicio,
    data_hora_termino: fimDoDia,
    apartamentosVisitados: [],
  } as unknown as Pessoa;

  const recorrente = { ...doInterfone, dias_semana: 'seg,qua', dias_semana_termino: '2099-12-31T02:59:59.000Z' } as unknown as Pessoa;

  it('tipo é "Visitante", não "Visitante recorrente"; a lista não mostra o dia como recorrência', () => {
    const tela = build();
    expect(tela.tipoPessoa(doInterfone)).toBe('Visitante');
    expect(tela.diasRecorrentes(doInterfone)).toBeNull();
    expect(tela.tipoPessoa(recorrente)).toBe('Visitante recorrente');
    expect(tela.diasRecorrentes(recorrente)).toBe('seg,qua');
  });

  it('editar: seletor sem dias marcados e aviso "Visita de hoje (até 23:59) — sem recorrência"', () => {
    const tela = build();
    tela.abrirEditar(doInterfone);
    expect(tela.diasSemanaSelecionados()).toEqual([]);
    expect(tela.avisoVisitaUmDia()).toBe('Visita de hoje (até 23:59) — sem recorrência');
  });

  it('salvar sem mexer nos dias NÃO envia dias_semana (a liberação na saída continua)', () => {
    const tela = build();
    tela.abrirEditar(doInterfone);
    tela.novo.nome = 'QA_Interfone Novo';
    tela.salvar();
    const [, dto] = service.atualizarPessoa.mock.calls[0];
    expect(dto).not.toHaveProperty('dias_semana');
  });

  it('marcar dias de propósito vale como recorrência (envia os dias)', () => {
    const tela = build();
    tela.abrirEditar(doInterfone);
    tela.toggleDiaSemana('seg');
    tela.toggleDiaSemana('qua');
    expect(tela.avisoVisitaUmDia()).toBeNull();
    tela.salvar();
    expect(service.atualizarPessoa.mock.calls[0][1].dias_semana).toBe('seg,qua');
  });

  it('recorrente de verdade abre o editar com os dias marcados e sem aviso', () => {
    const tela = build();
    tela.abrirEditar(recorrente);
    expect(tela.diasSemanaSelecionados()).toEqual(['seg', 'qua']);
    expect(tela.avisoVisitaUmDia()).toBeNull();
  });

  it('nova visita para quem só teve a visita de um dia não herda o dia como recorrência', () => {
    const tela = build();
    tela.abrirNovaVisita(doInterfone);
    expect(tela.novo.dias_semana).toBe('');
  });

  it('fechar o formulário limpa o aviso', () => {
    const tela = build();
    tela.abrirEditar(doInterfone);
    tela.cancelarForm();
    expect(tela.avisoVisitaUmDia()).toBeNull();
  });
});
