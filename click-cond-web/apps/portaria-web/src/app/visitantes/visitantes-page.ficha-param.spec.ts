import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * 01/12: "Ficha completa" do dashboard (painéis expandidos) abre /visitantes?ficha=<id da visita> — a
 * tela abre o detalhe (a ficha de sempre) da pessoa dessa visita assim que a lista chega.
 */
describe('VisitantesPageComponent — ?ficha= abre o detalhe da visita', () => {
  let service: any;
  const pessoa = (id: number, extra: Partial<Pessoa> = {}) =>
    ({ id, id_pessoa: 2000000 + id, nome: `P${id}`, totalVisitas: 1, apartamentosVisitados: [], ...extra }) as unknown as Pessoa;

  function build(lista: Pessoa[]): VisitantesPageComponent {
    service = {
      listarPessoas: jest.fn(() => of(lista)),
      detalhes: jest.fn(() => of({ visitante: { id: 1 }, stats: {}, timeline: [] })),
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

  afterEach(() => TestBed.resetTestingModule());

  it('pedido antes da lista: abre quando a lista chega', () => {
    const tela = build([pessoa(4), pessoa(5)]);
    tela.pedirFicha(5);
    expect(service.detalhes).not.toHaveBeenCalled();
    tela.carregar();
    expect(service.detalhes).toHaveBeenCalledWith(5);
    expect((tela.detalhesLinha() as Pessoa).id).toBe(5);
  });

  it('lista já carregada: abre na hora; a visita pode ser outra unidade da mesma pessoa', () => {
    const tela = build([pessoa(4, { apartamentosVisitados: [{ id: 1, label: 'Apto 1', visitanteId: 77 }] as any })]);
    tela.carregar();
    tela.pedirFicha(77);
    expect(service.detalhes).toHaveBeenCalledWith(4);
  });

  it('visita que não está na lista: não abre nada (e não abre depois por engano)', () => {
    const tela = build([pessoa(4)]);
    tela.carregar();
    tela.pedirFicha(999);
    tela.carregar();
    expect(service.detalhes).not.toHaveBeenCalled();
  });
});
