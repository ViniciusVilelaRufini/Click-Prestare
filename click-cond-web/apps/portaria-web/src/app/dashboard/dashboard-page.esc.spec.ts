import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';

/**
 * Revisão final (W7): com a confirmação aberta por cima do modal, o Esc é da
 * confirmação (o confirm-host marca o evento com preventDefault). O painel
 * ouvia o Esc na window sem olhar isso e fechava o modal "Liberar" junto.
 */
describe('DashboardPageComponent — Esc já tratado não fecha o modal', () => {
  function build(): any {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    return TestBed.createComponent(DashboardPageComponent).componentInstance;
  }

  it('Esc com defaultPrevented mantém o modal Liberar aberto', () => {
    const tela = build();
    tela.showLiberarModal.set(true);
    tela.onEscapePressed({ defaultPrevented: true } as KeyboardEvent);
    expect(tela.showLiberarModal()).toBe(true);
  });

  it('Esc comum fecha o modal Liberar', () => {
    const tela = build();
    tela.showLiberarModal.set(true);
    tela.onEscapePressed({ defaultPrevented: false } as KeyboardEvent);
    expect(tela.showLiberarModal()).toBe(false);
  });

  it('Esc com a câmera do cadastro novo aberta fecha só a câmera', () => {
    const tela = build();
    tela.showLiberarModal.set(true);
    tela.cameraNovoAberta.set(true);
    tela.onEscapePressed({ defaultPrevented: false } as KeyboardEvent);
    expect(tela.cameraNovoAberta()).toBe(false);
    expect(tela.showLiberarModal()).toBe(true);
  });
});
