import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { DETECTOR_ROSTO } from '../shared/rosto-guia/detector-rosto';
import { AvisosMonitoramentoService } from './avisos/avisos.service';
import { LeituraCorpos } from './corpo';
import { DETECTOR_CORPO } from './detector-corpo';
import { FonteFacial } from './fonte-facial';
import { FonteWebcam } from './fonte-webcam';
import { MonitoramentoPageComponent } from './monitoramento-page.component';

jest.mock('./recorte-rosto', () => ({
  ...jest.requireActual('./recorte-rosto'),
  recortarRosto: () => ({ width: 10, height: 10, toDataURL: () => 'data:image/jpeg;base64,/9j/' }),
  nitidezDoRecorte: () => 100,
}));

// O three só existe como módulo ES e pede WebGL: a visão 3D é conferida no navegador.
jest.mock('./visao-3d.component', () => {
  const { Component } = jest.requireActual('@angular/core');
  class Visao3dComponent { quemVe() { return null; } }
  return { Visao3dComponent: Component({ selector: 'app-visao-3d', standalone: true, template: '' })(Visao3dComponent) ?? Visao3dComponent };
});

jest.mock('./planta/visao-planta.component', () => {
  const { Component } = jest.requireActual('@angular/core');
  class VisaoPlantaComponent {}
  return { VisaoPlantaComponent: Component({ selector: 'app-visao-planta', standalone: true, template: '' })(VisaoPlantaComponent) ?? VisaoPlantaComponent };
});

describe('MonitoramentoPageComponent', () => {
  let token: string | null = null;
  let rostos: number;
  let corpos: number | null;
  const fechar = jest.fn();
  const pararDeOuvir = jest.fn();
  let doFacial: (e: unknown) => void;

  const montar = () => {
    TestBed.configureTestingModule({
      imports: [MonitoramentoPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RealtimeService, useValue: { on: (_: string, cb: (e: unknown) => void) => { doFacial = cb; return pararDeOuvir; } } },
        { provide: AuthService, useValue: { token, porteiroInfo: () => ({ id_condominio: 1 }) } },
        {
          provide: DETECTOR_CORPO,
          useValue: async () => (corpos === null ? null : { analisar: () => ({ corpos: Array(corpos).fill({}) }) as unknown as LeituraCorpos, fechar }),
        },
        {
          provide: DETECTOR_ROSTO,
          useValue: async () => ({
            analisarVideo: () => ({
              rostos: Array.from({ length: rostos }, () => ({ esq: 0.1, topo: 0.1, larg: 0.2, alt: 0.2, confianca: 0.9, giro: 0 })),
              brilho: null,
              nitidez: null,
            }),
          }),
        },
      ],
    });
    const f = TestBed.createComponent(MonitoramentoPageComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    rostos = 0;
    corpos = null;
    fechar.mockClear();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); // o jsdom não desenha
    jest.spyOn(FonteFacial.prototype, 'iniciar').mockImplementation(function (this: FonteFacial) { this.estado.set('ao_vivo'); });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('abre o facial sozinho e só liga a webcam quando a pessoa pede', () => {
    const webcam = jest.spyOn(FonteWebcam.prototype, 'iniciar').mockResolvedValue(true);
    const el: HTMLElement = montar().nativeElement;
    expect(el.querySelector('[data-teste=resumo]')!.textContent).toContain('1 de 2 ao vivo');
    expect(webcam).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('[data-teste=ligar-webcam]')!.click();
    expect(webcam).toHaveBeenCalledTimes(1);
  });

  it('registra quem chegou, e câmera caindo não conta como saída', async () => {
    const f = montar();
    const c = f.componentInstance;
    await jest.advanceTimersByTimeAsync(0);
    rostos = 1;
    await jest.advanceTimersByTimeAsync(900);
    expect(c.movimentos().map((m) => m.texto)).toEqual(['Chegou alguém: 1 pessoa em frente']);
    c.facial.estado.set('sem_sinal');
    await jest.advanceTimersByTimeAsync(5_000);
    expect(c.movimentos()).toHaveLength(1);
    expect(c.rostos().facial).toEqual([]);
  });

  it('conta quem está de costas (corpo sem rosto) e fecha os detectores ao sair', async () => {
    corpos = 1;
    const f = montar();
    const c = f.componentInstance;
    await jest.advanceTimersByTimeAsync(1_500);
    expect(c.contagem()).toEqual({ facial: 1, webcam: 0 });
    expect(c.movimentos().map((m) => m.texto)).toEqual(['Chegou alguém: 1 pessoa em frente']);
    f.destroy();
    expect(fechar).toHaveBeenCalledTimes(3);
  });

  const texto = (el: HTMLElement, t: string) => el.querySelector(`[data-teste=${t}]`)!.textContent!.replace(/\s+/g, ' ').trim();
  const joao = { chave: 'morador:1', tipo: 'morador', nome: 'João Silva', unidade: { bloco: null, apto: '12' } };

  it('lista quem está na câmera, abre o rosto no clique e fecha no Esc', async () => {
    const f = montar();
    const el: HTMLElement = f.nativeElement;
    expect(texto(el, 'no-local')).toBe('Ninguém nas câmeras agora.');
    rostos = 1;
    await jest.advanceTimersByTimeAsync(900);
    f.detectChanges();
    expect(texto(el, 'total-no-local')).toBe('1 pessoa');
    el.querySelector<HTMLButtonElement>('[data-teste=no-local] button')!.click();
    f.detectChanges();
    expect(texto(el, 'rosto-titulo')).toBe('Pessoa');
    expect(texto(el, 'rosto-situacao')).toBe('Ao vivo');
    rostos = 0;
    jest.advanceTimersByTime(4_000); // síncrono: o painel redesenha a cada quadro e o assíncrono espera de verdade em cada um
    f.detectChanges();
    expect(texto(el, 'rosto-situacao')).toContain('Saiu das câmeras. Melhor imagem');
    jest.advanceTimersByTime(61_000);
    f.detectChanges();
    expect(el.querySelector('[data-teste=rosto-titulo]')).toBeNull(); // a imagem não fica guardada

    rostos = 1;
    await jest.advanceTimersByTimeAsync(900);
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-teste=no-local] button')!.click();
    f.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('[data-teste=rosto-titulo]')).toBeNull();
  });

  it('com a busca ligada, manda só o recorte e mostra o nome', async () => {
    const f = montar();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/condominios/1/monitoramento/identificar')).flush({ ligado: true });
    rostos = 1;
    await jest.advanceTimersByTimeAsync(900);
    const pedido = http.expectOne((r) => r.method === 'POST');
    expect(pedido.request.body).toEqual({ foto: 'data:image/jpeg;base64,/9j/' });
    pedido.flush({ estado: 'certo', pessoa: joao });
    await jest.advanceTimersByTimeAsync(5_000);
    f.detectChanges();
    expect(texto(f.nativeElement, 'no-local')).toContain('João Silva · Apto 12');
    expect(f.componentInstance.movimentos()[0].texto).toBe('João Silva · Apto 12');
    http.expectNone((r) => r.method === 'POST');
  });

  it('API antiga ou busca desligada: nenhum rosto sai do navegador, e o facial ainda dá o nome', async () => {
    const f = montar();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/identificar')).flush('', { status: 404, statusText: 'x' });
    rostos = 1;
    await jest.advanceTimersByTimeAsync(3_000);
    http.expectNone((r) => r.method === 'POST');
    doFacial({ id_device: 1, unico: true, em: new Date().toISOString(), pessoa: joao });
    f.detectChanges();
    expect(texto(f.nativeElement, 'no-local')).toContain('João Silva · Apto 12');
    f.destroy();
    expect(pararDeOuvir).toHaveBeenCalled();
  });

  it('sair da tela para as duas câmeras', () => {
    const facial = jest.spyOn(FonteFacial.prototype, 'parar');
    const webcam = jest.spyOn(FonteWebcam.prototype, 'parar');
    montar().destroy();
    expect(facial).toHaveBeenCalled();
    expect(webcam).toHaveBeenCalled();
  });

  describe('3D como módulo', () => {
    const cena = { nome: 'Portaria', sala: {}, caixas: [], cameras: {} };
    const responder = async (corpo: unknown) => {
      TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/condominios/1/monitoramento/3d')).flush(corpo as object);
      await jest.advanceTimersByTimeAsync(0);
    };
    const botao = (el: HTMLElement, t: string) => el.querySelector<HTMLButtonElement>(`[data-teste=${t}]`);
    const liberar = jest.fn();
    let n = 0;
    beforeEach(() => {
      liberar.mockClear();
      Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: liberar });
    });
    const baixar = async () => {
      const http = TestBed.inject(HttpTestingController);
      for (const q of ['malha', 'textura']) http.expectOne((r) => r.url.endsWith(`/3d/v1/${q}`)).flush(new Blob(['x']));
      await jest.advanceTimersByTimeAsync(0);
    };

    it('sem o módulo não há botões, mesmo com o 3D lembrado neste computador', async () => {
      localStorage.setItem('prestare.monitoramento.vista', '3d');
      const f = montar();
      await responder({ contratado: false, versao: null, cena: null });
      f.detectChanges();
      expect(botao(f.nativeElement, 'ver-3d')).toBeNull();
      expect(f.componentInstance.vista()).toBe('cameras');
    });

    it('API fora do ar: segue com as câmeras', async () => {
      const f = montar();
      TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/monitoramento/3d')).flush(null, { status: 503, statusText: 'x' });
      await jest.advanceTimersByTimeAsync(0);
      f.detectChanges();
      expect(botao(f.nativeElement, 'ver-3d')).toBeNull();
      expect(botao(f.nativeElement, 'cameras')!.classList).not.toContain('fora-da-vista');
    });

    it('abre o 3D sem desligar as câmeras, lembra a escolha e volta ao clicar em uma câmera', async () => {
      const f = montar();
      const el: HTMLElement = f.nativeElement;
      await responder({ contratado: true, versao: 'v1', cena });
      f.detectChanges();
      TestBed.inject(HttpTestingController).expectNone((r) => r.url.includes('/3d/v1/')); // só baixa quando abre
      const video = el.querySelector('video');
      botao(el, 'ver-3d')!.click();
      await baixar();
      f.detectChanges();
      expect(f.componentInstance.cena()!.molde.malha).toMatch(/^blob:/);
      expect(el.querySelector('video')).toBe(video);
      expect(botao(el, 'cameras')!.classList).toContain('fora-da-vista');
      expect(localStorage.getItem('prestare.monitoramento.vista')).toBe('3d');
      f.componentInstance.verCamera('webcam');
      f.detectChanges();
      expect(botao(el, 'cameras')!.classList).not.toContain('fora-da-vista');
      botao(el, 'ver-3d')!.click();
      TestBed.inject(HttpTestingController).expectNone((r) => r.url.includes('/3d/v1/')); // não baixa de novo
      f.destroy();
      expect(liberar).toHaveBeenCalledTimes(2);
    });

    it('sair com o molde baixando não deixa nada na memória', async () => {
      localStorage.setItem('prestare.monitoramento.vista', '3d');
      const f = montar();
      await responder({ contratado: true, versao: 'v1', cena });
      f.destroy();
      await baixar();
      expect(liberar).toHaveBeenCalledTimes(2);
    });

    it('contratado e ainda sem molde: avisa; falha ao baixar: deixa tentar de novo', async () => {
      const f = montar();
      await responder({ contratado: true, versao: null, cena: null });
      f.detectChanges();
      botao(f.nativeElement, 'ver-3d')!.click();
      f.detectChanges();
      expect(texto(f.nativeElement, 'sem-3d')).toContain('ainda não foi montado');
      f.componentInstance.situacao3d.set({ contratado: true, versao: 'v1', cena: cena as never });
      void f.componentInstance.carregarCena();
      for (const r of TestBed.inject(HttpTestingController).match((q) => q.url.includes('/3d/v1/'))) if (!r.cancelled) r.flush(new Blob(), { status: 500, statusText: 'x' });
      await jest.advanceTimersByTimeAsync(0);
      f.detectChanges();
      expect(texto(f.nativeElement, 'sem-3d')).toContain('Tentar de novo');
    });

    const area = { id: 'a1', nome: 'Garagem', andar: 0, x: 0, z: 0, larg: 9, fundo: 6 };
    const desenho = { revisao: 1, andares: [{ nome: 'Térreo', planta: null }], areas: [area], encaixes: {} };

    it('só o síndico vê "Montar o 3D"', async () => {
      for (const [papel, ve] of [['Sindico', true], ['Funcionario', false]] as const) {
        token = `x.${btoa(JSON.stringify({ typeAccess: papel }))}.x`;
        const f = montar();
        await responder({ contratado: true, versao: null, cena: null, desenho: null });
        f.detectChanges();
        expect(!!botao(f.nativeElement, 'montar-3d')).toBe(ve);
        TestBed.resetTestingModule();
      }
      token = null;
    });

    it('clicar no boneco abre a câmera que vê a pessoa, com o nome dela, e o Esc fecha', async () => {
      const f = montar();
      const c = f.componentInstance;
      jest.spyOn(c as never as { visaoPlanta: () => unknown }, 'visaoPlanta').mockReturnValue({ quemVe: () => ({ camera: 'facial', caixa: { esq: 0.1, dir: 0.3, topo: 0.1, base: 0.9 } }) });
      c.noLocal.set([{ id: 1, desde: 0, titulo: 'Ana', identidade: { nivel: 'certo' }, rastros: [{ id: 1, camera: 'facial', cabeca: { x: 0.2, y: 0.2, larg: 0.1 } }] }] as never);
      c.verPessoa(7);
      f.detectChanges();
      jest.advanceTimersByTime(100);
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      expect(texto(el, 'camera-titulo')).toBe('Terminal facial');
      expect(el.querySelector('app-camera-painel')?.textContent).toContain('Ana');
      expect(texto(el, 'camera-situacao')).toContain('Ao vivo');
      expect(el.querySelector('app-camera-painel')?.textContent).toContain('Ver rosto');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      f.detectChanges();
      expect(el.querySelector('app-camera-painel')).toBeNull();
    });

    it('com a planta montada mostra a planta; com os dois, o molde e a escolha', async () => {
      const f = montar();
      const c = f.componentInstance;
      await responder({ contratado: true, versao: null, cena: null, desenho });
      botao(f.nativeElement, 'ver-3d')?.click();
      f.detectChanges();
      c.mostrar('3d');
      f.detectChanges();
      expect(c.modelo()).toBe('planta');
      expect(botao(f.nativeElement, 'planta-3d')).not.toBeNull();
      expect(botao(f.nativeElement, 'sem-3d')).toBeNull();
      c.situacao3d.set({ contratado: true, versao: 'v1', cena: cena as never, desenho });
      expect(c.modelo()).toBe('molde');
      c.trocarModelo();
      expect(c.modelo()).toBe('planta');
    });

    it('as câmeras IP do cadastro aparecem ao lado das outras', () => {
      const f = montar();
      TestBed.inject(AvisosMonitoramentoService).cadastro.set({ pode_editar: false, areas: [], faciais: [], cameras: [{ id: 7, tipo: 'ip', nome: 'Garagem' }, { id: 8, tipo: 'facial', nome: 'F' }] as never });
      f.detectChanges();
      expect(f.nativeElement.querySelector('[data-camera="7"] canvas')).not.toBeNull();
      expect(f.nativeElement.querySelector('[data-camera="8"]')).toBeNull();
      expect(texto(f.nativeElement, 'resumo')).toContain('de 3 ao vivo');
    });
  });
});
