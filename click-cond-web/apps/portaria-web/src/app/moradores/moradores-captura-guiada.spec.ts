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
import { FotoVereditoService } from '../shared/foto-veredito.service';
import * as compress from '../shared/image-compress.util';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from '../shared/rosto-guia/detector-rosto';
import { QuadroAnalisado } from '../shared/rosto-guia/dica-rosto';
import { INTERVALO_GUIA_MS } from '../shared/rosto-guia/guia-rosto.component';

const TEXTO = 'A foto pode não funcionar no facial. Usar mesmo assim?';
const LONGE: QuadroAnalisado = {
  rostos: [{ esq: 0.45, topo: 0.35, larg: 0.1, alt: 0.12, confianca: 0.9, giro: 0 }],
  brilho: 120,
  nitidez: 100,
};
const DOIS: QuadroAnalisado = {
  rostos: [
    { esq: 0.35, topo: 0.25, larg: 0.3, alt: 0.35, confianca: 0.9, giro: 0 },
    { esq: 0, topo: 0, larg: 0.2, alt: 0.2, confianca: 0.9, giro: 0 },
  ],
  brilho: 120,
  nitidez: 100,
};
const FOTO_WEBCAM = 'data:image/jpeg;base64,V0VCQ0FN';
const FOTO_UPLOAD = 'data:image/jpeg;base64,VVBMT0FE';

/** Entrega A, Task 8: dicas na webcam e conferência no upload (só a foto de rosto). */
describe('MoradoresPageComponent — captura guiada da foto de rosto', () => {
  let detector: DetectorRostoNavegador;
  let confirmSpy: jest.SpyInstance;
  const ImageOriginal = window.Image;
  const getContextOriginal = HTMLCanvasElement.prototype.getContext;
  const toDataUrlOriginal = HTMLCanvasElement.prototype.toDataURL;

  beforeEach(() => {
    jest.useFakeTimers();
    detector = { analisarVideo: jest.fn(() => LONGE), analisarImagem: jest.fn(() => DOIS), fechar: jest.fn() };
    confirmSpy = jest.spyOn(window, 'confirm');
    // jsdom não desenha: canvas e <img> de mentira para a captura e o upload.
    HTMLCanvasElement.prototype.getContext = jest.fn(() => ({ drawImage: jest.fn() })) as never;
    HTMLCanvasElement.prototype.toDataURL = jest.fn(() => FOTO_WEBCAM);
    class ImagemQueAbre {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    (window as unknown as { Image: unknown }).Image = ImagemQueAbre;
    jest.spyOn(compress, 'compressImage').mockResolvedValue(FOTO_UPLOAD);

    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: FotoVereditoService, useValue: { conferir: jest.fn(() => of({ estado: 'boa', texto: 'ok' })) } },
        { provide: DETECTOR_ROSTO, useValue: () => Promise.resolve(detector) },
      ],
    });
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    jest.restoreAllMocks();
    HTMLCanvasElement.prototype.getContext = getContextOriginal;
    HTMLCanvasElement.prototype.toDataURL = toDataUrlOriginal;
    (window as unknown as { Image: unknown }).Image = ImageOriginal;
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function abrirWebcam(tipo: 'pessoa' | 'documento') {
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    const tela = fixture.componentInstance;
    tela.activeCamera.set(tipo);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    fixture.detectChanges();
    return { fixture, tela, el: fixture.nativeElement as HTMLElement };
  }

  function eventoArquivo() {
    const input = document.createElement('input');
    input.type = 'file';
    const file = new File(['x'], 'foto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file] });
    Object.defineProperty(input, 'value', { value: 'C:\\fakepath\\foto.jpg', writable: true });
    return { target: input, input };
  }

  async function esperar() {
    for (let i = 0; i < 10; i++) await jest.advanceTimersByTimeAsync(5);
  }

  it('webcam de rosto mostra a dica ao vivo', async () => {
    const { el, tela } = await abrirWebcam('pessoa');
    expect(el.querySelector('#webcam-preview')?.parentElement?.querySelector('app-guia-rosto')).not.toBeNull();
    expect(el.textContent).toContain('Chegue mais perto');
    expect(tela.dicaWebcam).toBe('chegue_mais_perto');
  });

  it('moradores: captura da webcam com dica "chegue_mais_perto" e recusa → foto não muda e a câmera segue aberta', async () => {
    confirmSpy.mockReturnValue(false);
    const { tela } = await abrirWebcam('pessoa');
    tela.capturarFoto();
    expect(confirmSpy).toHaveBeenCalledWith(TEXTO);
    expect(tela.fotoPessoaBase64()).toBeNull();
    expect(tela.activeCamera()).toBe('pessoa');
  });

  it('moradores: captura da webcam com dica ruim e aceite → usa a foto e fecha', async () => {
    confirmSpy.mockReturnValue(true);
    const { tela } = await abrirWebcam('pessoa');
    tela.capturarFoto();
    expect(confirmSpy).toHaveBeenCalledWith(TEXTO);
    expect(tela.fotoPessoaBase64()).toBe(FOTO_WEBCAM);
    expect(tela.activeCamera()).toBeNull();
  });

  it('moradores: foto de documento nunca pergunta', async () => {
    confirmSpy.mockReturnValue(false);
    const { tela, el } = await abrirWebcam('documento');
    expect(el.querySelector('[data-guia-rosto]')).toBeNull();
    expect(detector.analisarVideo).not.toHaveBeenCalled();
    tela.dicaWebcam = 'chegue_mais_perto'; // mesmo com dica velha
    tela.capturarFoto();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(tela.fotoDocumentoBase64()).toBe(FOTO_WEBCAM);

    const { target } = eventoArquivo();
    tela.onFileSelectedImage({ target }, 'documento');
    await esperar();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(detector.analisarImagem).not.toHaveBeenCalled();
  });

  it('moradores: upload de rosto com duas pessoas e recusa → foto não entra e o input é limpo', async () => {
    confirmSpy.mockReturnValue(false);
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    const tela = fixture.componentInstance;
    const { target, input } = eventoArquivo();
    tela.onFileSelectedImage({ target }, 'pessoa');
    await esperar();
    expect(detector.analisarImagem).toHaveBeenCalled();
    expect(confirmSpy).toHaveBeenCalledWith(TEXTO);
    expect(tela.fotoPessoaBase64()).toBeNull();
    expect(input.value).toBe('');
  });

  it('moradores: upload de rosto com duas pessoas e aceite → foto entra', async () => {
    confirmSpy.mockReturnValue(true);
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    const tela = fixture.componentInstance;
    const { target } = eventoArquivo();
    tela.onFileSelectedImage({ target }, 'pessoa');
    await esperar();
    expect(tela.fotoPessoaBase64()).toBe(FOTO_UPLOAD);
    expect(tela.novo.foto_pessoa).toBe(FOTO_UPLOAD);
  });
});
