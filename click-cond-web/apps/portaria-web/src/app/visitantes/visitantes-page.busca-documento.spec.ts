import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * Depois da máscara a lista só traz os 4 últimos dígitos do CPF: digitar "453"
 * não acharia mais ninguém no filtro local. Termo com 3+ dígitos vai ao
 * servidor (debounce de 300 ms) e o resultado é mesclado ao filtro de nome.
 */
describe('Visitantes — busca por documento no servidor', () => {
  let service: any;
  let tela: VisitantesPageComponent;
  const bia = {
    id: 1, id_pessoa: 10, nome: 'Bia', doc_identificacao: '***.***.*88-52',
    is_prestador: 0, is_visitante: 1, apartamentosVisitados: [],
  } as unknown as Pessoa;
  const caio = { ...bia, id: 2, id_pessoa: 11, nome: 'Caio', doc_identificacao: '***.***.*11-22' } as unknown as Pessoa;

  beforeEach(() => {
    jest.useFakeTimers();
    service = {
      // Sem termo: a lista toda (sem a Bia, p.ex. fora do recorte); com termo: a que casa no servidor.
      listarPessoas: jest.fn((termo?: string) => of(termo ? [bia] : [caio])),
    };
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    tela = fixture.componentInstance;
    tela.ngOnInit();
    fixture.detectChanges();
    service.listarPessoas.mockClear();
  });
  afterEach(() => {
    tela.ngOnDestroy();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it("digitar '453' chama listarPessoas('453') só depois de 300 ms e mostra a pessoa", () => {
    tela.search.set('453');
    TestBed.tick?.();
    jest.advanceTimersByTime(299);
    expect(service.listarPessoas).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(service.listarPessoas).toHaveBeenCalledWith('453');
    expect(tela.pessoasFiltradas().map((p) => p.nome)).toEqual(['Bia']);
  });

  it("'453.466' vai ao servidor com o texto digitado", () => {
    tela.search.set('453.466');
    TestBed.tick?.();
    jest.advanceTimersByTime(300);
    expect(service.listarPessoas).toHaveBeenCalledWith('453.466');
    expect(tela.pessoasFiltradas().map((p) => p.nome)).toEqual(['Bia']);
  });

  it('o filtro local de nome continua somado ao do servidor', () => {
    tela.search.set('453');
    TestBed.tick?.();
    jest.advanceTimersByTime(300);
    tela.search.set('caio');
    TestBed.tick?.();
    jest.advanceTimersByTime(300);
    expect(tela.pessoasFiltradas().map((p) => p.nome)).toEqual(['Caio']);
  });

  it('2 dígitos não chamam o servidor', () => {
    tela.search.set('45');
    TestBed.tick?.();
    jest.advanceTimersByTime(1000);
    expect(service.listarPessoas).not.toHaveBeenCalled();
  });
});
