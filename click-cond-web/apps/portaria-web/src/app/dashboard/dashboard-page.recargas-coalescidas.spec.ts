import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { DashboardPageComponent } from './dashboard-page.component';
import { DashboardApi } from './dashboard.service';
import { VisitantesService } from '../visitantes/visitantes.service';

// O jest não carrega os locales ESM do Angular; basta um locale 'pt' para o date pipe do cabeçalho.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * O dashboard (atualizado a cada 4 s) e a lista "Na portaria" (30 s) empilhavam GETs quando a API
 * demorava, e a volta da aba somava mais um: agora um pedido no ar absorve os gatilhos seguintes.
 */
describe('DashboardPageComponent — recargas coalescidas', () => {
  let dash: Subject<any>[];
  let pessoas: Subject<any[]>[];
  let api: { get: jest.Mock; dispositivos: jest.Mock };
  let visitantes: { listarPessoas: jest.Mock };

  function montar(): DashboardPageComponent {
    dash = [];
    pessoas = [];
    // O cartão "Dispositivos" (01/12) tem GET próprio, fora da coalescência do dashboard.
    api = { get: jest.fn(() => { const s = new Subject<any>(); dash.push(s); return s; }), dispositivos: jest.fn(() => new Subject<any>()) };
    visitantes = { listarPessoas: jest.fn(() => { const s = new Subject<any[]>(); pessoas.push(s); return s; }) };
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: DashboardApi, useValue: api },
        { provide: VisitantesService, useValue: visitantes },
      ],
    });
    // Sem renderizar o template: o que importa aqui são os pedidos do ngOnInit e dos timers.
    const tela = TestBed.createComponent(DashboardPageComponent).componentInstance;
    tela.ngOnInit();
    return tela;
  }

  afterEach(() => { jest.useRealTimers(); TestBed.resetTestingModule(); });

  it('timer de 4 s e volta da aba com o GET no ar não abrem outros pedidos', () => {
    jest.useFakeTimers();
    const tela = montar();
    expect(api.get).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(8_000); // dois ciclos do timer sem resposta
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.get).toHaveBeenCalledTimes(1);
    dash[0].next({
      visitantesAtivos: 0, prestadoresAtivos: 0, ocorrenciasPendentes: 0, encomendasAguardando: 0,
      comunicadosRecentes: 0, totalApartamentos: 0, totalMoradores: 0, ultimosEventos: [],
    });
    dash[0].complete();
    jest.advanceTimersByTime(4_000);
    expect(api.get).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });

  it('lista "Na portaria" com o GET no ar não empilha outro', () => {
    jest.useFakeTimers();
    const tela = montar();
    expect(visitantes.listarPessoas).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60_000);
    expect(visitantes.listarPessoas).toHaveBeenCalledTimes(1);
    pessoas[0].next([]);
    pessoas[0].complete();
    jest.advanceTimersByTime(30_000);
    expect(visitantes.listarPessoas).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });
  const resumo = (v: number) => ({
    visitantesAtivos: v, prestadoresAtivos: 0, ocorrenciasPendentes: 0, encomendasAguardando: 0,
    comunicadosRecentes: 0, totalApartamentos: 0, totalMoradores: 0, ultimosEventos: [],
  });

  it('ação com o GET do timer no ar: roda de novo ao fim e o painel fica com o dado pós-ação', () => {
    jest.useFakeTimers();
    const tela = montar();
    (tela as any).load(true); // check-in/out/liberar logo após o POST
    expect(api.get).toHaveBeenCalledTimes(1);
    dash[0].next(resumo(1)); // resposta anterior à ação
    dash[0].complete();
    expect(api.get).toHaveBeenCalledTimes(2);
    dash[1].next(resumo(2));
    dash[1].complete();
    expect(tela.data()?.visitantesAtivos).toBe(2);
    expect(api.get).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });

  it('erro no GET em voo libera a flag: o próximo gatilho pede de novo', () => {
    jest.useFakeTimers();
    const tela = montar();
    dash[0].error(new Error('falha'));
    (tela as any).load(true);
    expect(api.get).toHaveBeenCalledTimes(2);
    tela.ngOnDestroy();
  });
});
