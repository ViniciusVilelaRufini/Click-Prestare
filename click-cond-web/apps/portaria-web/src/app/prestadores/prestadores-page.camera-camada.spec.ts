import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/** A webcam abre de dentro do drawer do prestador (z-index 51): scrim e janela precisam ficar acima. */
describe('PrestadoresPageComponent — modal da câmera acima do drawer', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('scrim em z-[60] e janela em z-[61]', async () => {
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        { provide: PrestadoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'X', turno: 'Diurno', id_condominio: 1 }), token: '' } },
      ],
    });
    const fixture = TestBed.createComponent(PrestadoresPageComponent);
    await fixture.whenStable();
    fixture.componentInstance.activeCamera.set('pessoa');
    await fixture.whenStable();
    const video = fixture.nativeElement.querySelector('#webcam-preview') as HTMLElement;
    expect(video).toBeTruthy();
    const modal = video.closest('.ps-modal') as HTMLElement;
    expect(modal.className).toContain('z-[61]');
    const scrim = modal.previousElementSibling as HTMLElement;
    expect(scrim.className).toContain('ps-scrim');
    expect(scrim.className).toContain('z-[60]');
  });
});
