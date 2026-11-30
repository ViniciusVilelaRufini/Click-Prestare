import { registerLocaleData } from '@angular/common';
import { signal, ɵfindLocaleData } from '@angular/core';
import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';
import { VisitantesService } from '../visitantes/visitantes.service';

// O template usa o DatePipe em 'pt'; o teste não carrega o app.config.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Painel "Liberar visitante": a lista vem com o CPF mascarado, então quem
 * digita os 3 primeiros dígitos só acha a pessoa se o termo for ao servidor.
 */
describe('Dashboard — Liberar visitante acha por dígitos do documento', () => {
  it("'453' é procurado no servidor e a pessoa (com documento mascarado) aparece", () => {
    const tela = Object.create(DashboardPageComponent.prototype) as any;
    const bia = { id: 1, id_pessoa: 10, nome: 'Bia', doc_identificacao: '***.***.*88-52' };
    const service = { listarPessoas: jest.fn(() => of([bia])) };
    Object.assign(tela, {
      buscaPessoa: signal('453'),
      pessoasEncontradas: signal([]),
      carregandoPessoas: signal(false),
      erroLiberar: signal(null),
      visitantesService: service,
      network: { getFriendlyErrorMessage: (_e: any, p: string) => p },
    });
    tela.onPesquisarPessoa();
    expect(service.listarPessoas).toHaveBeenCalledWith('453');
    expect(tela.pessoasEncontradas()).toEqual([bia]);
    expect(tela.pessoasEncontradas()[0].doc_identificacao).not.toContain('45346648852');
  });
});

/**
 * Modal "Registrar baixa" (revisão final W2): a lista de quem está dentro vem
 * com o CPF mascarado, e o filtro local só achava pelos 4 finais. Com 3+
 * dígitos o termo vai ao servidor e quem ele achar (e está dentro) aparece.
 */
describe('Dashboard — Registrar baixa acha por dígitos do documento', () => {

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("'453' (3 primeiros dígitos) acha quem está dentro com o CPF mascarado", () => {
    const bia = { id: 1, id_pessoa: 10, nome: 'Bia', doc_identificacao: '***.***.*88-52', noLocal: true };
    const ze = { id: 2, id_pessoa: 11, nome: 'Zé', doc_identificacao: '***.***.*11-22', noLocal: true };
    const listarPessoas = jest.fn((termo?: string) => of(termo === '453' ? [bia] : [bia, ze]));
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: VisitantesService, useValue: { listarPessoas } },
      ],
    });
    const tela = TestBed.createComponent(DashboardPageComponent).componentInstance as any;
    tela.pessoasNoLocal.set([bia, ze]);
    tela.onBuscaBaixa('453');
    expect(tela.filtradasBaixa()).toEqual([]);
    jest.advanceTimersByTime(300);
    expect(listarPessoas).toHaveBeenCalledWith('453');
    expect(tela.filtradasBaixa().map((p: any) => p.nome)).toEqual(['Bia']);
  });
});
