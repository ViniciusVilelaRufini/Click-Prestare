import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';

/** A webcam abre de dentro do drawer do morador (z-index 51): scrim e janela precisam ficar acima. */
describe('MoradoresPageComponent — modal da câmera acima do drawer', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('scrim em z-[60] e janela em z-[61]', async () => {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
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
