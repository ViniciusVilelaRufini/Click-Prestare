import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { DashboardPageComponent } from './dashboard-page.component';

// O template usa o DatePipe em 'pt'; o teste não carrega o app.config.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Revisão final (B1): Esc de verdade no document com a câmera aberta sobre o painel Liberar. A câmera registra o Esc
 * no document (fecharComEsc, camada 20), que roda antes do (window:keydown.escape) do dashboard: sem marcar o evento
 * como tratado, o dashboard fechava a gaveta junto e apagava o formulário.
 */
describe('Dashboard — Esc real com a câmera aberta no painel Liberar', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('o primeiro Esc fecha só a câmera; o segundo fecha a gaveta', () => {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const f = TestBed.createComponent(DashboardPageComponent);
    const c = f.componentInstance as any;
    c.ngOnInit = () => undefined;
    c.showLiberarModal.set(true);
    c.abaLiberar.set('novo');
    c.novoNome.set('Maria');
    c.cameraNovoAberta.set(true);
    f.detectChanges();
    expect(document.body.querySelector('app-facial-capture .fixed')).not.toBeNull();

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    f.detectChanges();
    expect(c.cameraNovoAberta()).toBe(false);
    expect(c.showLiberarModal()).toBe(true);
    expect(c.novoNome()).toBe('Maria');

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    f.detectChanges();
    expect(c.showLiberarModal()).toBe(false);
  });
});
