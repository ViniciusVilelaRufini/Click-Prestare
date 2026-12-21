import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { ComunicadosPageComponent } from './comunicados-page.component';
import { ComunicadosApi } from './comunicados.service';
import { AuthService } from '../auth/auth.service';

/** Pendências da revisão: acessibilidade dos painéis, erros antigos, troca de condomínio e contagem do cartão. */
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const DESTINOS = { blocos: ['A', 'B'], unidades: [{ id_apto: 11, rotulo: 'Bloco A - 101', bloco: 'A' }] };
const NOVO = {
  id: 5, titulo: 'Obra', descricao: 'x', created_at: '2026-12-01T10:00:00', alvo: 'blocos',
  exige_ciencia: 0, anexos: null, destinos_resumo: 'Bloco A',
  leitura: { unidades_total: 12, unidades_leram: 7, unidades_cientes: 0 },
};
const PAINEL = {
  unidades_total: 12, unidades_leram: 9, unidades_cientes: 0,
  leram: [{ id_apto: 11, unidade: 'Bloco A - 101', leitor: 'Ana', lido_em: '01/12/2026 10:05', ciente_em: null }],
  faltam: [{ id_apto: 13, unidade: 'Bloco A - 103' }],
};

describe('ComunicadosPageComponent — pendências', () => {
  let api: Record<string, jest.Mock>;
  let porteiroInfo: ReturnType<typeof signal<any>>;

  function render(extra: Record<string, jest.Mock> = {}) {
    api = {
      list: jest.fn(() => of([NOVO])),
      acesso: jest.fn(() => of({ gerenciar: true })),
      destinos: jest.fn(() => of(DESTINOS)),
      leituras: jest.fn(() => of(PAINEL)),
      lembrete: jest.fn(() => of({ enviados: 3 })),
      update: jest.fn(() => of({ id: 5 })),
      get: jest.fn(() => of({ ...NOVO, blocos: ['A'], unidades: [] })),
      ...extra,
    } as any;
    porteiroInfo = signal({ nome: 'S', turno: 'Síndico', id_condominio: 1 });
    TestBed.configureTestingModule({
      imports: [ComunicadosPageComponent],
      providers: [
        provideRouter([]),
        { provide: ComunicadosApi, useValue: api },
        { provide: AuthService, useValue: { porteiroInfo, token: jwt({ sub: 7, nome: 'S', id_condominio: 1, typeAccess: 'Sindico' }) } },
      ],
    });
    const fixture = TestBed.createComponent(ComunicadosPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, comp: fixture.componentInstance };
  }

  afterEach(() => {
    document.body.innerHTML = '';
    TestBed.resetTestingModule();
  });

  const botao = (raiz: ParentNode, texto: string) =>
    Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement;
  const painel = (el: HTMLElement) => el.querySelector('[data-painel-leituras]') as HTMLElement | null;

  describe('acessibilidade', () => {
    it('painel de leituras: aria-modal, foco para dentro, Esc fecha e o foco volta ao botão', () => {
      const { fixture, el } = render();
      const abrir = botao(el, 'Ver leituras');
      abrir.focus();
      abrir.click();
      fixture.detectChanges();
      const p = painel(el)!;
      expect(p.getAttribute('aria-modal')).toBe('true');
      expect(p.contains(document.activeElement)).toBe(true);
      p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(painel(el)).toBeNull();
      expect(document.activeElement).toBe(abrir);
    });

    it('drawer do formulário: aria-modal, foco para dentro e Esc fecha', () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      fixture.detectChanges();
      const d = el.querySelector('.ps-drawer') as HTMLElement;
      expect(d.getAttribute('aria-modal')).toBe('true');
      expect(d.contains(document.activeElement)).toBe(true);
      const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      d.dispatchEvent(esc);
      fixture.detectChanges();
      expect(esc.defaultPrevented).toBe(true);
      expect(comp.showForm).toBe(false);
    });

    it('área do input de arquivo tem a classe do anel de foco', () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      fixture.detectChanges();
      expect(el.querySelector('input[type=file]')!.parentElement!.classList).toContain('ps-anexo-drop');
    });
  });

  it('erro antigo de destinos não aparece ao reabrir o formulário', () => {
    const lento = new Subject<any>();
    const { fixture, comp } = render({ destinos: jest.fn(() => lento) });
    comp.abrirNovo();
    comp.escolherAlvo('blocos');
    comp.cancelar();
    comp.abrirNovo();
    lento.error({ status: 500, error: { message: 'Falha antiga' } });
    fixture.detectChanges();
    expect(comp.destinosErro()).toBeNull();
  });

  describe('edição com o get falhando', () => {
    it('bloqueia o recorte, mostra o erro e deixa salvar só título/texto sem alvo', () => {
      const { fixture, el, comp } = render({
        get: jest.fn(() => throwError(() => ({ status: 500, error: { message: 'Falha ao ler destinatários' } }))),
      });
      comp.abrirEditar(NOVO as any);
      fixture.detectChanges();
      const d = el.querySelector('.ps-drawer') as HTMLElement;
      expect(d.textContent).toContain('Falha ao ler destinatários');
      expect(botao(d, 'Todo o condomínio').disabled).toBe(true);
      expect(botao(d, 'Blocos').disabled).toBe(true);
      expect(botao(d, 'Unidades').disabled).toBe(true);
      expect(d.querySelector('[aria-label="Blocos"]')).toBeNull();
      comp.escolherAlvo('todos'); // mesmo por código, não troca o recorte
      expect(comp.alvo()).toBe('blocos');
      comp.form = { titulo: 'Novo título', descricao: 'x' };
      comp.salvar();
      const corpo = api['update'].mock.calls[0][1];
      expect(corpo).toMatchObject({ titulo: 'Novo título' });
      expect(corpo).not.toHaveProperty('alvo');
    });
  });

  it('"Todo o condomínio" durante o carregamento do recorte não bloqueia o salvar', () => {
    const lento = new Subject<any>();
    const { comp } = render({ get: jest.fn(() => lento) });
    comp.abrirEditar(NOVO as any);
    comp.escolherAlvo('todos');
    comp.salvar();
    expect(api['update']).toHaveBeenCalled();
    expect(api['update'].mock.calls[0][1]).toMatchObject({ alvo: 'todos' });
  });

  it('segue bloqueando o salvar enquanto carrega e o alvo é blocos', () => {
    const lento = new Subject<any>();
    const { comp } = render({ get: jest.fn(() => lento) });
    comp.abrirEditar(NOVO as any);
    comp.salvar();
    expect(api['update']).not.toHaveBeenCalled();
  });

  it('trocar de condomínio com painel e formulário abertos fecha os dois', () => {
    const { fixture, el, comp } = render();
    botao(el, 'Ver leituras').click();
    fixture.detectChanges();
    expect(comp.leiturasDe()).not.toBeNull();
    comp.abrirNovo();
    expect(comp.showForm).toBe(true);
    porteiroInfo.set({ nome: 'S', turno: 'Síndico', id_condominio: 2 });
    fixture.detectChanges();
    expect(comp.showForm).toBe(false);
    expect(comp.leiturasDe()).toBeNull();
  });

  it('troca de condomínio fecha o formulário e renderiza sem detectChanges manual', async () => {
    const { fixture, el, comp } = render();
    fixture.autoDetectChanges(true);
    comp.abrirNovo();
    await fixture.whenStable();
    expect(el.querySelector('.ps-drawer')).not.toBeNull();
    porteiroInfo.set({ nome: 'S', turno: 'Síndico', id_condominio: 2 });
    await fixture.whenStable();
    expect(comp.showForm).toBe(false);
    expect(el.querySelector('.ps-drawer')).toBeNull();
  });

  it('a primeira emissão do condomínio (sessão chegando) não fecha o formulário', async () => {
    const { fixture, comp } = render();
    porteiroInfo.set(null);
    fixture.detectChanges();
    comp.abrirNovo();
    expect(comp.showForm).toBe(true);
    porteiroInfo.set({ nome: 'S', turno: 'Síndico', id_condominio: 1 });
    fixture.detectChanges();
    expect(comp.showForm).toBe(true);
  });

  describe('contagem "Lido por" do cartão', () => {
    it('abrir o painel atualiza a contagem do cartão', () => {
      const { fixture, el } = render();
      expect(el.querySelector('article')!.textContent).toContain('Lido por 7 de 12');
      botao(el, 'Ver leituras').click();
      fixture.detectChanges();
      expect(el.querySelector('article')!.textContent).toContain('Lido por 9 de 12');
    });

    it('depois de lembrar, recarrega as leituras e atualiza o cartão', () => {
      const leituras = jest.fn()
        .mockReturnValueOnce(of(PAINEL))
        .mockReturnValueOnce(of({ ...PAINEL, unidades_leram: 10 }));
      const { fixture, el } = render({ leituras });
      botao(el, 'Ver leituras').click();
      fixture.detectChanges();
      botao(painel(el)!, 'Lembrar quem não leu').click();
      fixture.detectChanges();
      expect(leituras).toHaveBeenCalledTimes(2);
      expect(el.querySelector('article')!.textContent).toContain('Lido por 10 de 12');
      expect(painel(el)!.textContent).toContain('Lembrete enviado para 3 pessoa(s).');
    });
  });
});
