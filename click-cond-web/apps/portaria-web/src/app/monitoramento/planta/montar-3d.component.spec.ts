import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfirmService } from '../../shared/confirm.service';
import { noQuadroDaCamera } from '../cena';
import { Desenho, NoChao, desenhoVazio } from './desenho';
import { Montar3dComponent } from './montar-3d.component';

const real = { foco: 900, distorcao: 0, posicao: [0.3, 2.8, 0.3] as [number, number, number], giro: 0.75, inclinacao: -0.5, rolagem: 0, alto: 720 };
const comArea = (): Desenho => ({ ...desenhoVazio(), revisao: 3, areas: [{ id: 'a1', nome: 'Garagem', andar: 0, x: 0, z: 0, larg: 8, fundo: 7 }] });

describe('Montar o 3D', () => {
  const perguntar = jest.fn();
  const montar = (inicial: Desenho | null) => {
    TestBed.configureTestingModule({ imports: [Montar3dComponent], providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ConfirmService, useValue: { ask: perguntar } }] });
    const f = TestBed.createComponent(Montar3dComponent);
    const plantas = { enderecos: () => ({}), buscar: async () => undefined, enviar: async () => ({ id: 'b'.repeat(16), larg: 1000, alto: 500 }) };
    const tela = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    for (const [k, v] of Object.entries({ inicial, plantas, rota: '/api/condominios/1/monitoramento/3d', cameras: [{ id: '7', nome: 'Entrada' }], fonte: () => tela })) f.componentRef.setInput(k, v);
    f.detectChanges();
    return f;
  };
  const texto = (f: { nativeElement: HTMLElement }, t: string) => f.nativeElement.querySelector(`[data-teste=${t}]`)?.textContent?.trim();
  beforeEach(() => {
    perguntar.mockReset();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  it('desenha, dá nome, acerta o tamanho e salva', async () => {
    const f = montar(null);
    const c = f.componentInstance;
    await c.colocarPlanta({ files: [new File(['x'], 'p.png')], value: '' } as never);
    expect(c.desenho().andares[0].planta).toEqual({ id: 'b'.repeat(16), larg: 30, alto: 15 });
    c.novaArea({ x: 0, z: 0, larg: 10, fundo: 6 });
    c.trocarArea({ id: 'a1', nome: 'Hall' });
    c.usar('ponto');
    c.tocouPlanta([0, 0]);
    c.tocouPlanta([1.6, 0]);
    f.detectChanges();
    c.aplicarMedida(); // porta comum: 0,80 m
    expect(c.desenho().areas[0]).toMatchObject({ nome: 'Hall', larg: 5, fundo: 3 });
    const p = c.salvar();
    const r = TestBed.inject(HttpTestingController).expectOne('/api/condominios/1/monitoramento/3d/desenho');
    expect(r.request.method).toBe('PUT');
    r.flush({ ...c.desenho(), revisao: 1 });
    await p;
    expect([c.desenho().revisao, c.mudado()]).toEqual([1, false]);
  });

  it('quatro pontos encaixam a câmera e ela é salva', async () => {
    const f = montar(comArea());
    const c = f.componentInstance;
    expect(c.etapa()).toBe('cameras');
    c.abrirCamera({ id: '7', nome: 'Entrada' });
    f.detectChanges();
    c.congelar();
    const chao: NoChao[] = [[3, 2], [6, 3], [6, 6], [2, 5]];
    for (const [x, z] of chao) {
      expect(c.ferramentaDaVez()).toBe('mover'); // a planta só aceita ponto depois da imagem
      c.tocouPlanta([9, 9]);
      c.meio.set(noQuadroDaCamera([x, 0, z], real));
      c.tocouPlanta([x, z]);
    }
    expect(c.recado()).toBe('');
    expect(c.encaixado()!.posicao[1]).toBeCloseTo(2.8, 0);
    expect(c.contornos().length).toBeGreaterThan(0);
    c.ficouCerto({ id: '7', nome: 'Entrada' });
    const r = TestBed.inject(HttpTestingController).expectOne((q) => q.url.endsWith('/desenho'));
    expect(Object.keys(r.request.body.encaixes)).toEqual(['7']);
    r.flush({ ...r.request.body, revisao: 4 });
    await Promise.resolve();
    f.detectChanges();
    expect(texto(f, 'lista-cameras')).toContain('Encaixada: Garagem, a 2,');
  });

  it('pontos trocados: explica e não deixa salvar a câmera errada', () => {
    const f = montar(comArea());
    const c = f.componentInstance;
    c.abrirCamera({ id: '7', nome: 'Entrada' });
    const chao: NoChao[] = [[3, 2], [6, 3], [6, 6], [2, 5]];
    chao.forEach(([x, z], i) => {
      c.meio.set(noQuadroDaCamera([x, 0, z], real));
      c.tocouPlanta(chao[[2, 0, 1, 3][i]]);
    });
    f.detectChanges();
    expect(texto(f, 'recado')).toBeTruthy();
    expect(f.nativeElement.querySelector('[data-teste=ficou-certo]')).toBeNull();
    c.desfazer();
    expect(c.pares()).toHaveLength(3);
  });

  it('erro ao salvar mostra o motivo e não perde o trabalho; sair pergunta antes', async () => {
    const f = montar(comArea());
    const c = f.componentInstance;
    const fechou = jest.fn();
    c.fechou.subscribe(fechou);
    c.trocarArea({ id: 'a1', nome: 'Pátio' });
    const p = c.salvar();
    TestBed.inject(HttpTestingController).expectOne((q) => q.url.endsWith('/desenho')).flush({ message: 'O 3D foi alterado em outro computador.' }, { status: 409, statusText: 'x' });
    await p;
    expect(c.recado()).toContain('outro computador');
    expect([c.mudado(), c.desenho().areas[0].nome]).toEqual([true, 'Pátio']);
    perguntar.mockResolvedValueOnce(false);
    await c.sair();
    expect(fechou).not.toHaveBeenCalled();
    perguntar.mockResolvedValueOnce(true);
    await c.sair();
    expect(fechou).toHaveBeenCalled();
  });
});
