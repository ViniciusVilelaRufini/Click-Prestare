import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject, of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';

/**
 * Abrir Visitantes disparava GET visitantes/pessoas 5 vezes seguidas: carga inicial,
 * timers e cada evento do socket (autorizado + checkin chegam juntos) recarregavam
 * sem olhar se já havia uma recarga a caminho.
 */
describe('VisitantesPageComponent — recargas coalescidas', () => {
  let respostas: Subject<Pessoa[]>[];
  let service: any;

  function montar(): VisitantesPageComponent {
    respostas = [];
    service = {
      listarPessoas: jest.fn(() => {
        const s = new Subject<Pessoa[]>();
        respostas.push(s);
        return s;
      }),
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
        { provide: RealtimeService, useValue: { connect: () => null, disconnect: jest.fn() } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    fixture.detectChanges(); // ngOnInit: 1ª carga, ainda sem resposta
    return fixture.componentInstance;
  }

  afterEach(() => jest.useRealTimers());

  it('três gatilhos silenciosos em 100 ms com a carga no ar viram uma só chamada', () => {
    jest.useFakeTimers();
    const tela = montar();
    expect(service.listarPessoas).toHaveBeenCalledTimes(1);
    tela.carregar(true);
    jest.advanceTimersByTime(50);
    tela.carregar(true);
    jest.advanceTimersByTime(50);
    tela.carregar(true);
    expect(service.listarPessoas).toHaveBeenCalledTimes(1);
    respostas[0].next([]);
    respostas[0].complete();
    expect(service.listarPessoas).toHaveBeenCalledTimes(1);
    tela.ngOnDestroy();
  });

  it('o callback depois de quem entrou na recarga é chamado com a lista', () => {
    jest.useFakeTimers();
    const tela = montar();
    const depois = jest.fn();
    tela.carregar(true, depois);
    respostas[0].next([]);
    expect(depois).toHaveBeenCalledWith([]);
    tela.ngOnDestroy();
  });

  it('recarga pedida por ação (não silenciosa) com outra no ar roda de novo ao fim, para não mostrar dado velho', () => {
    jest.useFakeTimers();
    const tela = montar();
    tela.carregar(); // depois de uma ação: precisa de dado posterior ao pedido em voo
    tela.carregar();
    expect(service.listarPessoas).toHaveBeenCalledTimes(1);
    respostas[0].next([]);
    respostas[0].complete();
    expect(service.listarPessoas).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });

  it('depois que a recarga termina, o próximo gatilho dispara outra chamada', () => {
    jest.useFakeTimers();
    const tela = montar();
    respostas[0].next([]);
    respostas[0].complete();
    tela.carregar(true);
    expect(service.listarPessoas).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });
});
