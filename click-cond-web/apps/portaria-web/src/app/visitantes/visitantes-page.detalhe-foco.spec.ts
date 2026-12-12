import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/** Cards do modal de detalhes abrem uma sub-tela (foco); Esc volta da sub-tela antes de fechar o modal. */
describe('VisitantesPageComponent — foco do detalhe', () => {
  const detalhes = {
    visitante: { id: 1, nome: 'Fulano', dias_semana: 'seg,qua', data_hora_inicio: null, data_hora_termino: '2099-12-31T02:59:59.000Z' },
    stats: {
      totalEntradas: 2, totalSaidas: 1, totalNegados: 1, primeiraVisita: null, ultimaVisita: null,
      acessosFaciais: 1, acessosPin: 1, tempoMedioMs: null, permanenciaCount: 0, apartamentosVisitados: [],
    },
    timeline: [],
  };

  function build(): VisitantesPageComponent {
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of([])), detalhes: jest.fn(() => of(detalhes)) } },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    return TestBed.createComponent(VisitantesPageComponent).componentInstance;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('abrirFoco e voltarFoco', () => {
    const t = build();
    t.abrirFoco({ tipo: 'entradas' });
    expect(t.detalheFoco()).toEqual({ tipo: 'entradas' });
    t.voltarFoco();
    expect(t.detalheFoco()).toBeNull();
  });

  it('fecharDetalhes e abrirDetalhes zeram o foco', () => {
    const t = build();
    t.abrirFoco({ tipo: 'saidas' });
    t.fecharDetalhes();
    expect(t.detalheFoco()).toBeNull();
    t.abrirFoco({ tipo: 'saidas' });
    t.abrirDetalhes({ id: 1, id_pessoa: 1, nome: 'F', totalVisitas: 1, apartamentosVisitados: [] } as any);
    expect(t.detalheFoco()).toBeNull();
  });

  it('Esc com foco aberto volta da sub-tela e mantém o modal', () => {
    const t = build();
    t.detalhesData.set(detalhes as any);
    t.abrirFoco({ tipo: 'recusas' });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.detalheFoco()).toBeNull();
    expect(t.detalhesData()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.detalhesData()).toBeNull();
  });

  it('diasPermitidosTexto: recorrente vira texto legível; sem dias vira null', () => {
    const t = build();
    expect(t.diasPermitidosTexto({ dias_semana: 'seg,qua', data_hora_inicio: '2026-12-01T13:00:00.000Z', data_hora_termino: '2099-12-31T02:59:59.000Z' } as any)).toBe('Seg, Qua');
    expect(t.diasPermitidosTexto({ dias_semana: null } as any)).toBeNull();
    expect(t.diasPermitidosTexto(null)).toBeNull();
  });
});
