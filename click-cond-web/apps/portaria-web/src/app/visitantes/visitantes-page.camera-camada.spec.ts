import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * A câmera abre de dentro do drawer "Registrar nova visita" (z-index 51). O scrim
 * padrão (50) deixava a janela da webcam por baixo dele; precisa da camada 60,
 * a mesma dos outros modais da tela.
 */
describe('VisitantesPageComponent — modal da câmera acima do drawer', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('o scrim da webcam usa a camada z-[60]', async () => {
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of([])) } },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    const fixture = TestBed.createComponent(VisitantesPageComponent);
    await fixture.whenStable();
    fixture.componentInstance.activeCamera.set('pessoa');
    await fixture.whenStable();
    const video = fixture.nativeElement.querySelector('#webcam-preview') as HTMLElement;
    expect(video).toBeTruthy();
    const scrim = video.closest('.ps-scrim') as HTMLElement;
    expect(scrim.className).toContain('z-[60]');
  });
});
