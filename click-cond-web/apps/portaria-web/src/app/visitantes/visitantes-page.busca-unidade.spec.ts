import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * Revisão final (W4): a busca de Visitantes só olhava o texto do rótulo
 * ("Bloco B · Apto 104"), então "b104" ou "b 104" não achavam ninguém. Agora
 * usa a mesma busca de unidade das outras telas (`casaUnidade`).
 */
describe('Visitantes — busca por unidade', () => {
  let tela: VisitantesPageComponent;
  const pessoa = (id: number, nome: string, label: string) =>
    ({
      id, id_pessoa: id + 100, nome, doc_identificacao: null, is_prestador: 0, is_visitante: 1,
      apartamentosVisitados: [{ id: id + 1000, label }],
    }) as unknown as Pessoa;
  const bia = pessoa(1, 'Bia', 'Bloco B · Apto 104');
  const caio = pessoa(2, 'Caio', 'Bloco C · Apto 104');
  const duda = pessoa(3, 'Duda', 'Apto 205');

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of([bia, caio, duda])) } },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    tela = fixture.componentInstance;
    tela.ngOnInit();
    fixture.detectChanges();
  });
  afterEach(() => {
    tela.ngOnDestroy();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  const nomes = (t: string) => {
    tela.search.set(t);
    return tela.pessoasFiltradas().map((p) => p.nome);
  };

  it.each(['b104', 'b 104', 'Bloco B 104'])('"%s" acha só o 104 do bloco B', (t) => {
    expect(nomes(t)).toEqual(['Bia']);
  });

  it('"Apto 205" (sem bloco) continua achável', () => {
    expect(nomes('205')).toEqual(['Duda']);
  });

  it('"Ap" sozinho não lista todo mundo', () => {
    expect(nomes('Ap')).toEqual([]);
  });
});
