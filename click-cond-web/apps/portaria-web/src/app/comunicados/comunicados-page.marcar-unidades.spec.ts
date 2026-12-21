import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { ComunicadosPageComponent } from './comunicados-page.component';
import { ComunicadosApi } from './comunicados.service';
import { AuthService } from '../auth/auth.service';
import { blocosDasUnidades, marcarUnidades, rotuloMarcarTodas } from './destinatarios-form';

/** "Marcar todas / Limpar / Marcar bloco X" na escolha de unidades do comunicado. */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const DESTINOS = {
  blocos: ['A', 'B'],
  unidades: [
    { id_apto: 11, rotulo: 'Bloco A - 101', bloco: 'A' },
    { id_apto: 12, rotulo: 'Bloco A - 102', bloco: ' a ' },
    { id_apto: 13, rotulo: 'Bloco B - 201', bloco: 'B' },
    { id_apto: 14, rotulo: '301', bloco: null },
  ],
};

describe('destinatarios-form — marcar unidades', () => {
  it('marcarUnidades junta sem repetir e mantém a ordem', () => {
    expect(marcarUnidades([13, 11], [11, 12, 12])).toEqual([13, 11, 12]);
  });

  it('blocosDasUnidades: um por bloco (sem caixa/espaço), na ordem, sem unidade sem bloco', () => {
    expect(blocosDasUnidades(DESTINOS.unidades)).toEqual([
      { bloco: 'A', ids: [11, 12] },
      { bloco: 'B', ids: [13] },
    ]);
  });

  it('rótulo: "Marcar todas" sem busca, "Marcar as N visíveis" com busca', () => {
    expect(rotuloMarcarTodas(4, false)).toBe('Marcar todas');
    expect(rotuloMarcarTodas(2, true)).toBe('Marcar as 2 visíveis');
    expect(rotuloMarcarTodas(1, true)).toBe('Marcar a 1 visível');
  });
});

describe('ComunicadosPageComponent — marcar unidades', () => {
  let api: Record<string, jest.Mock>;

  function render() {
    api = {
      list: jest.fn(() => of([])),
      acesso: jest.fn(() => of({ gerenciar: true })),
      destinos: jest.fn(() => of(DESTINOS)),
      create: jest.fn(() => of({ id: 9 })),
      update: jest.fn(() => of({ id: 9 })),
      get: jest.fn(),
    } as any;
    TestBed.configureTestingModule({
      imports: [ComunicadosPageComponent],
      providers: [
        provideRouter([]),
        { provide: ComunicadosApi, useValue: api },
        {
          provide: AuthService,
          useValue: {
            porteiroInfo: signal({ nome: 'S', turno: 'Síndico', id_condominio: 1 }),
            token: jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ComunicadosPageComponent);
    fixture.detectChanges();
    const comp = fixture.componentInstance;
    comp.abrirNovo();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const drawer = () => el.querySelector('.ps-drawer') as HTMLElement;
    botao(drawer(), 'Unidades').click();
    fixture.detectChanges();
    return { fixture, comp, drawer };
  }

  afterEach(() => TestBed.resetTestingModule());

  const botao = (raiz: HTMLElement, texto: string) =>
    Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement;
  const marcadas = (raiz: HTMLElement) =>
    Array.from(raiz.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-unidade]'))
      .filter((c) => c.checked)
      .map((c) => Number(c.dataset['unidade']));

  it('Marcar todas marca todas e Limpar desmarca', () => {
    const { fixture, comp, drawer } = render();
    botao(drawer(), 'Marcar todas').click();
    fixture.detectChanges();
    expect(comp.unidadesSel()).toEqual([11, 12, 13, 14]);
    expect(marcadas(drawer())).toEqual([11, 12, 13, 14]);
    botao(drawer(), 'Limpar').click();
    fixture.detectChanges();
    expect(comp.unidadesSel()).toEqual([]);
    expect(marcadas(drawer())).toEqual([]);
  });

  it('com busca, marca só as visíveis e diz isso no rótulo', () => {
    const { fixture, comp, drawer } = render();
    comp.filtroUnidade.set('bloco a');
    fixture.detectChanges();
    expect(botao(drawer(), 'Marcar todas')).toBeUndefined();
    botao(drawer(), 'Marcar as 2 visíveis').click();
    fixture.detectChanges();
    expect(comp.unidadesSel()).toEqual([11, 12]);
  });

  it('Marcar bloco X marca as unidades do bloco sem desmarcar as outras, e envia', () => {
    const { fixture, comp, drawer } = render();
    comp.alternarUnidade(14);
    botao(drawer(), 'Marcar bloco A').click();
    fixture.detectChanges();
    expect(comp.unidadesSel()).toEqual([14, 11, 12]);
    expect(botao(drawer(), 'Marcar bloco B')).toBeTruthy();
    comp.form = { titulo: 'Gás', descricao: '' };
    comp.salvar();
    expect(api['create'].mock.calls[0][0]).toMatchObject({ alvo: 'unidades', unidades: [14, 11, 12] });
  });

  it('recorte indisponível (edição sem o get): os botões não mexem', () => {
    const { comp } = render();
    comp.recorteIndisponivel.set('Falhou.');
    comp.marcarTodasVisiveis();
    comp.marcarBloco('A');
    expect(comp.unidadesSel()).toEqual([]);
  });
});
