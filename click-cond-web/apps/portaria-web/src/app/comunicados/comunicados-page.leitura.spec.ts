import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ComunicadosPageComponent } from './comunicados-page.component';
import { ComunicadosApi } from './comunicados.service';
import { AuthService } from '../auth/auth.service';

/** Cartão com recorte, clipe e contagem de leitura; painel "Ver leituras" e lembrete. */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const NOVO = {
  id: 5,
  titulo: 'Obra no bloco A',
  descricao: 'Barulho das 8h às 17h',
  created_at: '2026-12-01T10:00:00',
  alvo: 'blocos',
  exige_ciencia: 1,
  anexos: 'https://b/comunicados/a.pdf?sig=1',
  destinos_resumo: 'Bloco A',
  leitura: { unidades_total: 12, unidades_leram: 7, unidades_cientes: 4 },
};
const ANTIGO = { id: 1, titulo: 'Aviso', descricao: 'Texto', created_at: '2026-10-05T14:30:00' };

const PAINEL = {
  unidades_total: 3,
  unidades_leram: 2,
  unidades_cientes: 1,
  leram: [
    { id_apto: 11, unidade: 'Bloco A - 101', leitor: 'Ana', lido_em: '01/12/2026 10:05', ciente_em: '01/12/2026 10:06' },
    { id_apto: 12, unidade: 'Bloco A - 102', leitor: 'Bruno', lido_em: '01/12/2026 11:00', ciente_em: null },
  ],
  faltam: [{ id_apto: 13, unidade: 'Bloco A - 103' }],
};

describe('ComunicadosPageComponent — leitura e lembrete', () => {
  let api: Record<string, jest.Mock>;

  function render(lista: any[], opts: { gerenciar?: boolean; token?: string; extra?: Record<string, jest.Mock> } = {}) {
    api = {
      list: jest.fn(() => of(lista)),
      acesso: jest.fn(() => of({ gerenciar: opts.gerenciar ?? true })),
      leituras: jest.fn(() => of(PAINEL)),
      lembrete: jest.fn(() => of({ enviados: 3 })),
      ...(opts.extra ?? {}),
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
            token: opts.token ?? jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ComunicadosPageComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, comp: fixture.componentInstance };
  }

  afterEach(() => TestBed.resetTestingModule());

  const botao = (raiz: ParentNode, texto: string) =>
    Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;
  const painel = (el: HTMLElement) => el.querySelector('[data-painel-leituras]') as HTMLElement | null;

  it('cartão mostra o recorte, o clipe do anexo e "Lido por X de Y unidades"', () => {
    const { el } = render([NOVO]);
    const card = el.querySelector('article') as HTMLElement;
    expect(card.textContent).toContain('Bloco A');
    expect(card.querySelector('[data-clipe]')).toBeTruthy();
    expect(card.querySelector('a[href="https://b/comunicados/a.pdf?sig=1"]')).toBeTruthy();
    expect(card.textContent).toContain('Lido por 7 de 12 unidades');
    expect(card.textContent).toContain('4 cientes');
  });

  it('API antiga (sem os campos): cartão como hoje, sem clipe, contagem nem Ver leituras', () => {
    const { el } = render([ANTIGO]);
    const card = el.querySelector('article') as HTMLElement;
    expect(card.textContent).toContain('Aviso');
    expect(card.textContent).toContain('Texto');
    expect(card.querySelector('[data-clipe]')).toBeNull();
    expect(card.textContent).not.toContain('Lido por');
    expect(card.textContent).not.toContain('Todo o condomínio');
    expect(botao(card, 'Ver leituras')).toBeUndefined();
  });

  it('"Ver leituras" abre o painel com "Leram" e "Faltam"', () => {
    const { fixture, el } = render([NOVO]);
    botao(el, 'Ver leituras')!.click();
    fixture.detectChanges();
    expect(api['leituras']).toHaveBeenCalledWith(5);
    const p = painel(el)!;
    expect(p).toBeTruthy();
    expect(p.textContent).toContain('Leram');
    expect(p.textContent).toContain('Faltam');
    expect(p.textContent).toContain('Ana');
    expect(p.textContent).toContain('Bloco A - 101');
    expect(p.textContent).toContain('Bloco A - 103');
    expect(p.textContent).toContain('2 de 3 unidades');
  });

  it('erro ao abrir o painel: mostra a mensagem da API dentro dele', () => {
    const { fixture, el } = render([NOVO], {
      extra: { leituras: jest.fn(() => throwError(() => ({ status: 404, error: { message: 'Comunicado 5 não encontrado' } }))) },
    });
    botao(el, 'Ver leituras')!.click();
    fixture.detectChanges();
    expect(painel(el)!.textContent).toContain('Comunicado 5 não encontrado');
  });

  it('"Lembrar quem não leu": sucesso mostra quantas pessoas', () => {
    const { fixture, el } = render([NOVO]);
    botao(el, 'Ver leituras')!.click();
    fixture.detectChanges();
    botao(painel(el)!, 'Lembrar quem não leu')!.click();
    fixture.detectChanges();
    expect(api['lembrete']).toHaveBeenCalledWith(5);
    expect(painel(el)!.textContent).toContain('Lembrete enviado para 3 pessoa(s).');
  });

  it.each([
    [409, 'Já foi enviado um lembrete nas últimas 24 horas.'],
    [400, 'Todas as unidades já leram.'],
    [400, 'Ninguém para lembrar: as unidades que faltam não têm o app com notificações ligadas.'],
  ])('lembrete com %s: mostra a mensagem da API', (status, message) => {
    const { fixture, el } = render([NOVO], {
      extra: { lembrete: jest.fn(() => throwError(() => ({ status, error: { message } }))) },
    });
    botao(el, 'Ver leituras')!.click();
    fixture.detectChanges();
    botao(painel(el)!, 'Lembrar quem não leu')!.click();
    fixture.detectChanges();
    expect(painel(el)!.textContent).toContain(message);
  });

  it('quem não gerencia (gerenciar=false): vê a contagem, mas não o painel nem o lembrete', () => {
    const { el, comp } = render([NOVO], {
      gerenciar: false,
      token: jwt({ sub: 20, nome: 'Func', id_condominio: 1, typeAccess: 'Funcionario' }),
    });
    expect(el.textContent).toContain('Lido por 7 de 12 unidades');
    expect(botao(el, 'Ver leituras')).toBeUndefined();
    comp.abrirLeituras(NOVO as any);
    expect(api['leituras']).not.toHaveBeenCalled();
    expect(painel(el)).toBeNull();
    expect(botao(el, 'Lembrar quem não leu')).toBeUndefined();
  });
});
