import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ComunicadosPageComponent } from './comunicados-page.component';
import { ComunicadosApi } from './comunicados.service';
import { AuthService } from '../auth/auth.service';
import { conferirArquivos, montarDestinatarios, nomeDoAnexo, anexosDaString } from './destinatarios-form';

/**
 * Comunicado segmentado no console: "Todo o condomínio | Blocos | Unidades",
 * anexos conferidos antes de enviar e edição do recorte.
 */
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
    { id_apto: 12, rotulo: 'Bloco B - 201', bloco: 'B' },
    { id_apto: 13, rotulo: '301', bloco: null },
  ],
};

function arquivo(nome: string, tipo: string, tamanho: number, conteudo = '%PDF-1.4'): File {
  const f = new File([conteudo], nome, { type: tipo });
  Object.defineProperty(f, 'size', { value: tamanho });
  return f;
}

async function esperar(cond: () => boolean) {
  for (let i = 0; i < 50 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
}

describe('ComunicadosPageComponent — recorte e anexos', () => {
  let api: Record<string, jest.Mock>;

  function render(lista: any[] = [], extra: Partial<Record<string, jest.Mock>> = {}) {
    api = {
      list: jest.fn(() => of(lista)),
      acesso: jest.fn(() => of({ gerenciar: true })),
      destinos: jest.fn(() => of(DESTINOS)),
      create: jest.fn(() => of({ id: 9 })),
      update: jest.fn(() => of({ id: 9 })),
      get: jest.fn(),
      ...extra,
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
    return { fixture, el: fixture.nativeElement as HTMLElement, comp: fixture.componentInstance };
  }

  afterEach(() => TestBed.resetTestingModule());

  const drawer = (el: HTMLElement) => el.querySelector('.ps-drawer') as HTMLElement;
  const botao = (raiz: HTMLElement, texto: string) =>
    Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement;

  it('o formulário mostra Todo o condomínio | Blocos | Unidades', () => {
    const { fixture, el, comp } = render();
    comp.abrirNovo();
    fixture.detectChanges();
    const d = drawer(el);
    expect(botao(d, 'Todo o condomínio')).toBeTruthy();
    expect(botao(d, 'Blocos')).toBeTruthy();
    expect(botao(d, 'Unidades')).toBeTruthy();
  });

  it('todo o condomínio: envia alvo "todos" sem blocos nem unidades', () => {
    const { comp } = render();
    comp.abrirNovo();
    comp.form = { titulo: 'Piscina', descricao: 'Fechada' };
    comp.salvar();
    const corpo = api['create'].mock.calls[0][0];
    expect(corpo).toMatchObject({ titulo: 'Piscina', descricao: 'Fechada', alvo: 'todos', exige_ciencia: false });
    expect(corpo).not.toHaveProperty('blocos');
    expect(corpo).not.toHaveProperty('unidades');
    expect(corpo).not.toHaveProperty('anexos');
  });

  it('blocos: escolhe pelos destinos (sem "(sem bloco)") e só envia blocos', () => {
    const { fixture, el, comp } = render();
    comp.abrirNovo();
    fixture.detectChanges();
    botao(drawer(el), 'Blocos').click();
    fixture.detectChanges();
    expect(api['destinos']).toHaveBeenCalledTimes(1);
    expect(drawer(el).textContent).not.toContain('sem bloco');
    // Marca unidades antes, troca para blocos: as unidades não vão.
    comp.alternarUnidade(11);
    botao(drawer(el), 'B').click();
    fixture.detectChanges();
    comp.form = { titulo: 'Água', descricao: '' };
    comp.exigeCiencia.set(true);
    comp.salvar();
    const corpo = api['create'].mock.calls[0][0];
    expect(corpo).toMatchObject({ alvo: 'blocos', blocos: ['B'], exige_ciencia: true });
    expect(corpo).not.toHaveProperty('unidades');
  });

  it('unidades: lista os rótulos dos destinos e só envia unidades', () => {
    const { fixture, el, comp } = render();
    comp.abrirNovo();
    fixture.detectChanges();
    comp.alternarBloco('A');
    botao(drawer(el), 'Unidades').click();
    fixture.detectChanges();
    expect(drawer(el).textContent).toContain('Bloco B - 201');
    const caixa = drawer(el).querySelector('input[type="checkbox"][data-unidade="12"]') as HTMLInputElement;
    caixa.click();
    fixture.detectChanges();
    comp.form = { titulo: 'Gás', descricao: '' };
    comp.salvar();
    const corpo = api['create'].mock.calls[0][0];
    expect(corpo).toMatchObject({ alvo: 'unidades', unidades: [12] });
    expect(corpo).not.toHaveProperty('blocos');
  });

  it('blocos sem escolha: avisa no drawer e não envia', () => {
    const { fixture, el, comp } = render();
    comp.abrirNovo();
    comp.escolherAlvo('blocos');
    comp.form = { titulo: 'Água', descricao: '' };
    comp.salvar();
    fixture.detectChanges();
    expect(api['create']).not.toHaveBeenCalled();
    expect(drawer(el).textContent).toContain('Escolha pelo menos um bloco.');
  });

  it('400 da API no recorte: mostra a mensagem dela dentro do drawer', () => {
    const { fixture, el, comp } = render([], {
      create: jest.fn(() => throwError(() => ({ status: 400, error: { message: 'Bloco não encontrado neste condomínio.' } }))),
    });
    comp.abrirNovo();
    comp.escolherAlvo('blocos');
    comp.alternarBloco('A');
    comp.form = { titulo: 'Água', descricao: '' };
    comp.salvar();
    fixture.detectChanges();
    expect(comp.showForm).toBe(true);
    expect(drawer(el).textContent).toContain('Bloco não encontrado neste condomínio.');
  });

  it('destinos falhou: mostra a mensagem e Todo o condomínio segue funcionando', () => {
    const { fixture, el, comp } = render([], {
      destinos: jest.fn(() => throwError(() => ({ status: 500, error: { message: 'Falha interna' } }))),
    });
    comp.abrirNovo();
    comp.escolherAlvo('unidades');
    fixture.detectChanges();
    expect(drawer(el).textContent).toContain('Falha interna');
    comp.escolherAlvo('todos');
    comp.form = { titulo: 'Aviso', descricao: '' };
    comp.salvar();
    expect(api['create']).toHaveBeenCalled();
  });

  describe('anexos', () => {
    it('lê PDF e imagem e envia como data URL', async () => {
      const { comp } = render();
      comp.abrirNovo();
      comp.adicionarArquivos([arquivo('ata.pdf', 'application/pdf', 1000), arquivo('foto.png', 'image/png', 2000, 'png')]);
      await esperar(() => comp.anexos().every((a) => !!a.dataUrl));
      expect(comp.anexos().map((a) => a.nome)).toEqual(['ata.pdf', 'foto.png']);
      comp.form = { titulo: 'Com anexo', descricao: '' };
      comp.salvar();
      const corpo = api['create'].mock.calls[0][0];
      expect(corpo.anexos).toHaveLength(2);
      expect(corpo.anexos[0]).toMatch(/^data:application\/pdf;base64,/);
      expect(corpo.anexos[1]).toMatch(/^data:image\/png;base64,/);
    });

    it('mais de 5: recusa antes de enviar', () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      const seis = Array.from({ length: 6 }, (_, i) => arquivo(`a${i}.pdf`, 'application/pdf', 100));
      comp.adicionarArquivos(seis);
      fixture.detectChanges();
      expect(comp.anexos()).toHaveLength(0);
      expect(drawer(el).textContent).toContain('Anexe no máximo 5 arquivos.');
    });

    it('tipo fora (docx): recusa com a mensagem', () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      comp.adicionarArquivos([arquivo('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 100)]);
      fixture.detectChanges();
      expect(comp.anexos()).toHaveLength(0);
      expect(drawer(el).textContent).toContain('Anexo deve ser PDF ou imagem.');
    });

    it('acima de 10 MB: recusa com a mensagem', () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      comp.adicionarArquivos([arquivo('grande.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)]);
      fixture.detectChanges();
      expect(comp.anexos()).toHaveLength(0);
      expect(drawer(el).textContent).toContain('Anexo acima de 10 MB.');
    });

    it('soma acima de 25 MB: recusa com a mensagem', async () => {
      const { fixture, el, comp } = render();
      comp.abrirNovo();
      comp.adicionarArquivos([arquivo('a.pdf', 'application/pdf', 9 * 1024 * 1024), arquivo('b.pdf', 'application/pdf', 9 * 1024 * 1024)]);
      await esperar(() => comp.anexos().every((a) => !!a.dataUrl));
      comp.adicionarArquivos([arquivo('c.pdf', 'application/pdf', 8 * 1024 * 1024)]);
      fixture.detectChanges();
      expect(comp.anexos()).toHaveLength(2);
      expect(drawer(el).textContent).toContain('Os anexos juntos passam de 25 MB.');
    });

    it('funções puras: limites e montagem', () => {
      expect(conferirArquivos([{ name: 'x.webp', type: '', size: 10 }], 0, 0)).toBeNull();
      expect(conferirArquivos([{ name: 'x.gif', type: 'image/gif', size: 10 }], 0, 0)).toBe('Anexo deve ser PDF ou imagem.');
      expect(conferirArquivos([{ name: 'x.pdf', type: 'application/pdf', size: 10 }], 5, 0)).toBe('Anexe no máximo 5 arquivos.');
      expect(montarDestinatarios('unidades', ['A'], [1])).toEqual({ alvo: 'unidades', unidades: [1] });
      expect(montarDestinatarios('todos', ['A'], [1])).toEqual({ alvo: 'todos' });
      expect(anexosDaString(' https://b/c/x.pdf?sig=1 ; https://b/c/y.png ')).toEqual(['https://b/c/x.pdf?sig=1', 'https://b/c/y.png']);
      expect(anexosDaString(null)).toEqual([]);
      expect(nomeDoAnexo('https://b/comunicados/ata%20final.pdf?X-Amz=1')).toBe('ata final.pdf');
    });
  });

  describe('edição', () => {
    const gravado = {
      id: 5, titulo: 'Obra', descricao: 'x', created_at: '2026-12-01T10:00:00',
      alvo: 'blocos', exige_ciencia: 1, anexos: 'https://b/comunicados/a.pdf?sig=1;https://b/comunicados/b.png?sig=2',
      destinos_resumo: 'Bloco A',
    };

    it('carrega o recorte pelo get e, sem mexer, não reenvia alvo nem anexos', () => {
      const { comp } = render([gravado], {
        get: jest.fn(() => of({ ...gravado, blocos: ['A'], unidades: [] })),
      });
      comp.abrirEditar(gravado as any);
      expect(api['get']).toHaveBeenCalledWith(5);
      expect(comp.alvo()).toBe('blocos');
      expect(comp.blocosSel()).toEqual(['A']);
      expect(comp.exigeCiencia()).toBe(true);
      expect(comp.anexos().map((a) => a.nome)).toEqual(['a.pdf', 'b.png']);
      comp.salvar();
      const [id, corpo] = api['update'].mock.calls[0];
      expect(id).toBe(5);
      expect(corpo).not.toHaveProperty('alvo');
      expect(corpo).not.toHaveProperty('anexos');
      expect(corpo.exige_ciencia).toBe(true);
    });

    it('tirar um anexo gravado: envia a lista com o que ficou; tirar todos envia []', () => {
      const { comp } = render([gravado], { get: jest.fn(() => of({ ...gravado, blocos: ['A'], unidades: [] })) });
      comp.abrirEditar(gravado as any);
      comp.removerAnexo(0);
      comp.salvar();
      expect(api['update'].mock.calls[0][1].anexos).toEqual(['https://b/comunicados/b.png?sig=2']);
      comp.abrirEditar(gravado as any);
      comp.removerAnexo(0);
      comp.removerAnexo(0);
      comp.salvar();
      expect(api['update'].mock.calls[1][1].anexos).toEqual([]);
    });

    it('mudar o recorte: envia o novo alvo', () => {
      const { comp } = render([gravado], { get: jest.fn(() => of({ ...gravado, blocos: ['A'], unidades: [] })) });
      comp.abrirEditar(gravado as any);
      comp.escolherAlvo('todos');
      comp.salvar();
      expect(api['update'].mock.calls[0][1]).toMatchObject({ alvo: 'todos' });
    });

    it('API antiga (sem alvo/anexos): edita como hoje, sem get', () => {
      const antigo = { id: 1, titulo: 'Aviso', descricao: 'Texto', created_at: '2026-10-05T14:30:00' };
      const { comp } = render([antigo]);
      comp.abrirEditar(antigo as any);
      expect(api['get']).not.toHaveBeenCalled();
      expect(comp.alvo()).toBe('todos');
      comp.salvar();
      const corpo = api['update'].mock.calls[0][1];
      expect(corpo).toMatchObject({ titulo: 'Aviso', descricao: 'Texto' });
      expect(corpo).not.toHaveProperty('alvo');
      expect(corpo).not.toHaveProperty('anexos');
    });
  });
});
