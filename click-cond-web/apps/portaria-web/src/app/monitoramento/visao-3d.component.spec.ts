import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CameraCalibrada, IdCamera } from './cena';
import { EstadoDoLugar } from './lugar-da-camera';
import { Visao3dComponent } from './visao-3d.component';

const cam = (giro: number): CameraCalibrada => ({ foco: 950, distorcao: -0.1, posicao: [0, 1.5, 0], giro, inclinacao: 0, rolagem: 0 });
const cameras = { facial: cam(0), webcam: cam(3) };
const mockLugar: Record<IdCamera, EstadoDoLugar> = { facial: 'conferindo', webcam: 'conferindo' };
let mockCarrega: () => Promise<void>;
let mockNovidades: { id: number; em: number; texto: string; aberta: boolean }[] = [];

// O three pede WebGL, que o jsdom não tem: o palco só diz onde as câmeras estão.
jest.mock('./palco-3d', () => ({
  Palco3d: class {
    carregar = () => mockCarrega();
    desenhar = () => undefined;
    fechar = () => undefined;
    escondidas = () => [];
    novidades = () => mockNovidades;
    viuNovidade = (id: number) => (mockNovidades = mockNovidades.map((n) => (n.id === id ? { ...n, aberta: false } : n)));
    ondeEstao = () => ({ facial: { estado: mockLugar.facial, camera: cameras.facial }, webcam: { estado: mockLugar.webcam, camera: cameras.webcam } });
  },
}));

describe('Visao3dComponent: câmera fora do lugar', () => {
  /** Quem pediu o próximo quadro: a visão 3D e também o Angular, que redesenha a tela por ele. */
  let pedidos: FrameRequestCallback[];
  let agora: number;

  beforeEach(() => {
    Object.assign(mockLugar, { facial: 'conferindo', webcam: 'conferindo' });
    mockCarrega = async () => undefined;
    pedidos = [];
    agora = 1_000;
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => pedidos.push(f));
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const montar = async () => {
    const f = TestBed.createComponent(Visao3dComponent);
    const entradas = {
      cena: { nome: 'Portaria', sala: { min: [0, 0, 0], max: [4, 3, 4] }, caixas: [], cameras, molde: { malha: '', textura: '' } },
      telaFacial: document.createElement('canvas'),
      telaWebcam: document.createElement('video'),
      noAr: { facial: true, webcam: true },
      rostos: { facial: [], webcam: [] },
      corpos: signal({ facial: null, webcam: null }),
    };
    for (const [nome, v] of Object.entries(entradas)) f.componentRef.setInput(nome, v);
    f.detectChanges();
    await new Promise((r) => setTimeout(r));
    /** Muda o que o palco conferiu, desenha um quadro e devolve os avisos na tela. */
    const avisos = (lugar: Partial<typeof mockLugar> = {}) => {
      Object.assign(mockLugar, lugar);
      agora += 100;
      pedidos.splice(0).forEach((p) => p(agora));
      f.detectChanges();
      return [...(f.nativeElement as HTMLElement).querySelectorAll('[data-teste="fora-do-lugar"]')].map((p) => p.textContent!.replace(/\s+/g, ' ').trim());
    };
    return { f, avisos };
  };

  it('conferindo ou no lugar, não avisa nada', async () => {
    const { avisos } = await montar();
    expect(avisos()).toEqual([]);
    expect(avisos({ facial: 'no_lugar', webcam: 'no_lugar' })).toEqual([]);
  });

  it.each<[IdCamera, RegExp, RegExp]>([
    ['facial', /terminal facial/i, /webcam/i],
    ['webcam', /webcam/i, /terminal facial/i],
  ])('avisa com o nome da câmera que saiu do lugar (%s) e some quando ela volta', async (id, nome, outra) => {
    const { avisos } = await montar();
    avisos({ facial: 'no_lugar', webcam: 'no_lugar' });
    const [aviso, ...resto] = avisos({ [id]: 'fora' });
    expect(resto).toEqual([]);
    expect(aviso).toMatch(nome);
    expect(aviso).not.toMatch(outra);
    expect(avisos({ [id]: 'no_lugar' })).toEqual([]);
  });

  it('as duas fora do lugar: um aviso para cada', async () => {
    const { avisos } = await montar();
    const dois = avisos({ facial: 'fora', webcam: 'fora' });
    expect(dois).toHaveLength(2);
    expect(dois.join()).toMatch(/terminal facial/i);
    expect(dois.join()).toMatch(/webcam/i);
  });

  it('câmera fora do ar não é câmera fora do lugar', async () => {
    const { f, avisos } = await montar();
    expect(avisos({ facial: 'no_lugar', webcam: 'fora' })).toHaveLength(1);
    f.componentRef.setInput('noAr', { facial: true, webcam: false });
    expect(avisos()).toEqual([]);
  });

  it('noLugar() só devolve a câmera conferida, com a posição de agora', async () => {
    const { f, avisos } = await montar();
    const c = f.componentInstance;
    expect(c.noLugar()).toEqual({});
    avisos({ facial: 'no_lugar' });
    expect(c.noLugar()).toEqual({ facial: cameras.facial });
    avisos({ facial: 'fora', webcam: 'no_lugar' });
    expect(c.noLugar()).toEqual({ webcam: cameras.webcam });
    avisos({ facial: 'no_lugar' });
    expect(c.noLugar()).toEqual(cameras);
  });

  it('sem WebGL, avisa que o 3D não abriu e não acusa câmera nenhuma', async () => {
    mockCarrega = () => Promise.reject(new Error('sem WebGL'));
    const { f, avisos } = await montar();
    expect(avisos({ facial: 'fora' })).toEqual([]);
    expect(f.componentInstance.estado()).toBe('erro');
  });

  it('o que mudou no local aparece com a hora de Brasília; "Já vi" tira o botão', async () => {
    mockNovidades = [{ id: 7, em: Date.UTC(2026, 11, 27, 23, 5), texto: 'Algo mudou perto de: mesa.', aberta: true }];
    const { f, avisos } = await montar();
    avisos();
    const painel = () => (f.nativeElement as HTMLElement).querySelector('[data-teste="novidades"]')!;
    expect(painel().textContent).toContain('20:05 · Algo mudou perto de: mesa.');
    painel().querySelector('button')!.click();
    avisos();
    expect(painel().querySelector('button')).toBeNull();
    mockNovidades = [];
  });
});
