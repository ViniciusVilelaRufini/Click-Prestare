import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';

// O jest não carrega os locales ESM do Angular; basta um 'pt' para o date pipe do cabeçalho.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/** Atalho "Entregador chegou" e aba Delivery nos últimos eventos. */
describe('DashboardPageComponent — Delivery', () => {
  function build() {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(DashboardPageComponent);
    return { fixture, tela: fixture.componentInstance as any };
  }
  function comDados(tela: any, ultimosEventos: any[]) {
    tela.data.set({
      visitantesAtivos: 0, prestadoresAtivos: 0, ocorrenciasPendentes: 0, encomendasAguardando: 0,
      comunicadosRecentes: 0, totalApartamentos: 0, totalMoradores: 0, ultimosEventos,
    });
    tela.loading.set(false);
  }
  const evDelivery = {
    tipo: 'Delivery',
    descricao: 'iFood — Aguardando autorização — A·12',
    quando: new Date().toISOString(),
    detalhes: { id: 7, nome: 'Entregador', blocoApto: 'A·12', status: 'Aguardando', autorizadoPor: null },
  };

  it('mostra o atalho "Entregador chegou" apontando para o registro', () => {
    const { fixture, tela } = build();
    comDados(tela, []);
    fixture.detectChanges();
    const a: HTMLAnchorElement | null = Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('a.ps-qb'))
      .find(x => x.textContent?.includes('Entregador chegou')) ?? null;
    expect(a).not.toBeNull();
    expect(a!.getAttribute('href')).toContain('/delivery');
    expect(a!.getAttribute('href')).toContain('registrar=1');
    expect(a!.textContent).toContain('Registrar delivery sem aviso');
  });

  it('a aba Delivery filtra e mostra a descrição', () => {
    const { fixture, tela } = build();
    comDados(tela, [
      { tipo: 'Visitante', descricao: 'Fulano', quando: new Date().toISOString(), detalhes: {} }, evDelivery]);
    fixture.detectChanges();
    const aba = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(b => b.textContent?.trim() === 'Delivery');
    expect(aba).toBeTruthy();
    aba!.click();
    fixture.detectChanges();
    expect(tela.eventosFiltrados().map((e: any) => e.tipo)).toEqual(['Delivery']);
    expect(fixture.nativeElement.textContent).toContain('iFood — Aguardando autorização — A·12');
  });

  it('clicar num evento Delivery abre aquela entrega em /delivery, sem abrir o modal', () => {
    const { tela } = build();
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    tela.abrirDetalhes(evDelivery);
    expect(nav).toHaveBeenCalledWith(['/delivery'], { queryParams: { atendimento: 7 } });
    expect(tela.eventoSelecionado()).toBeNull();
  });

  it('evento Delivery sem id vai para /delivery sem parâmetro', () => {
    const { tela } = build();
    const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    tela.abrirDetalhes({ ...evDelivery, detalhes: {} });
    expect(nav).toHaveBeenCalledWith(['/delivery']);
  });

  it('o selo e a cor do evento Delivery são neutros', () => {
    const { tela } = build();
    expect(tela.direcaoLabel(undefined, 'Delivery')).toBe('Delivery');
    expect(tela.tipoColor(evDelivery)).toBe('');
  });
});
