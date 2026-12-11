import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';

/**
 * Decisão do dono (11/12): a Pessoa criada pela portaria virtual guarda o CPF dito à IA com
 * `doc_origem = 'ia'`. A lista mostra o documento como sempre e, ao lado, o selo "informado à IA".
 */
describe('VisitantesPageComponent — selo do CPF informado à IA', () => {
  afterEach(() => TestBed.resetTestingModule());

  const base = {
    foto_pessoa: null, foto_documento: null, is_visitante: 1, is_prestador: 0, face_id: null, face_sync_status: null,
    noLocal: false, temPinAtivo: false, statusLabel: 'Histórico', liberado: 0, totalVisitas: 1, visitasAnteriores: 0,
    apartamentosVisitados: [], id_apartamento: 106, apartamentoAtual: null, data_entrada: null, data_saida: null,
  };
  const daIa = { ...base, id: 9, id_pessoa: 90, nome: 'Xavier Rocha', doc_identificacao: '***.***.*47-25', doc_origem: 'ia' } as unknown as Pessoa;
  const deGente = { ...base, id: 10, id_pessoa: 91, nome: 'Yara Souza', doc_identificacao: '***.***.*88-52', doc_origem: null } as unknown as Pessoa;

  async function montar(lista: Pessoa[]) {
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of(lista)), detalhes: jest.fn(() => of(null)) } },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: RealtimeService, useValue: { connect: () => null, disconnect: jest.fn() } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('mostra o selo ao lado do documento só na Pessoa com doc_origem ia', async () => {
    const el = await montar([daIa, deGente]);
    const selos = Array.from(el.querySelectorAll('[data-testid="selo-doc-ia"]'));
    expect(selos).toHaveLength(1);
    expect(selos[0].textContent?.trim()).toBe('informado à IA');
    const linha = selos[0].closest('tr');
    expect(linha?.textContent).toContain('Xavier Rocha');
    expect(linha?.textContent).toContain('***.***.*47-25');
  });
});
