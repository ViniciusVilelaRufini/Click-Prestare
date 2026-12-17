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
import { FotoVereditoService } from '../shared/foto-veredito.service';
import * as compress from '../shared/image-compress.util';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from '../shared/rosto-guia/detector-rosto';

const FOTO = 'data:image/jpeg;base64,Tk9WQQ==';

/** Entrega A, revisão: "Trocar foto" do editar acesso também é foto de rosto. */
describe('PrestadoresPageComponent — Trocar foto do acesso passa pela conferência', () => {
  let confirmSpy: jest.SpyInstance;
  const ImageOriginal = window.Image;

  beforeEach(() => {
    confirmSpy = jest.spyOn(window, 'confirm');
    jest.spyOn(compress, 'compressImage').mockResolvedValue(FOTO);
    class ImagemQueAbre {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    (window as unknown as { Image: unknown }).Image = ImagemQueAbre;
    const detector: DetectorRostoNavegador = {
      analisarVideo: jest.fn(),
      analisarImagem: jest.fn(() => ({ rostos: [], brilho: null, nitidez: null })), // sem rosto
      fechar: jest.fn(),
    };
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
        { provide: FotoVereditoService, useValue: { conferir: jest.fn(() => of({ estado: 'boa', texto: 'ok' })) } },
        { provide: DETECTOR_ROSTO, useValue: () => Promise.resolve(detector) },
      ],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    (window as unknown as { Image: unknown }).Image = ImageOriginal;
    TestBed.resetTestingModule();
  });

  function evento() {
    const input = document.createElement('input');
    input.type = 'file';
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] });
    Object.defineProperty(input, 'value', { value: 'C:\fakepath\f.jpg', writable: true });
    return { target: input, input };
  }

  async function esperar() {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  }

  it('sem rosto + recusa → a foto do acesso não muda e o input é limpo', async () => {
    confirmSpy.mockReturnValue(false);
    const tela = TestBed.createComponent(PrestadoresPageComponent).componentInstance;
    const { target, input } = evento();
    tela.onFotoAcessoSelecionada({ target });
    await esperar();
    expect(confirmSpy).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
    expect(tela.editAcessoFoto()).toBeNull();
    expect(tela.editAcessoForm.foto_pessoa).toBeUndefined();
    expect(input.value).toBe('');
  });

  it('sem rosto + aceite → a foto do acesso entra', async () => {
    confirmSpy.mockReturnValue(true);
    const tela = TestBed.createComponent(PrestadoresPageComponent).componentInstance;
    tela.onFotoAcessoSelecionada(evento());
    await esperar();
    expect(tela.editAcessoFoto()).toBe(FOTO);
    expect(tela.editAcessoForm.foto_pessoa).toBe(FOTO);
  });
});
