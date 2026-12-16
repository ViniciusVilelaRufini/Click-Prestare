import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { RealtimeStub } from '../interfone/interfone.testing';
import { AjudaBotaoComponent } from './ajuda-botao.component';
import { DIGITANDO_MAX_MS } from './ajuda-painel.component';
import { ordenarVerificacoes } from './ajuda.service';

const conversa = (extra: object = {}) => ({ id: 5, status: 'aberta', atendente_nome: null, ia_ativa: 1, pediu_atendente_em: null, ...extra });
const msg = (id: number, autor_tipo: string, texto: string, extra: object = {}) => ({
  id, id_conversa: 5, autor_tipo, autor_nome: autor_tipo, tipo: 'texto', texto, dados: null,
  criada_em: '2026-12-15T12:00:00Z', lida_em: null, ...extra,
});
const v = (codigo: string, estado: string) => ({ codigo, titulo: codigo, estado, texto: `t-${codigo}` });
const diag = (id: number, verificacoes: object[], correcoes: object[] = []) =>
  msg(id, 'ia', 'Olhei aqui.', {
    tipo: 'diagnostico',
    dados: JSON.stringify({ execucao: { id: 'ex1', ficha: 'pessoa', rotulo: 'Paulo', achados: [], verificacoes, correcoes } }),
  });

describe('Ajuda — revisão final', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<AjudaBotaoComponent>;
  let el: HTMLElement;

  const q = <T extends HTMLElement>(t: string) => el.querySelector(`[data-teste="${t}"]`) as T | null;
  const todos = (t: string) => Array.from(el.querySelectorAll(`[data-teste="${t}"]`)) as HTMLElement[];
  const assentar = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
  };
  const req = (metodo: string, url: RegExp): TestRequest => http.expectOne((r) => r.method === metodo && url.test(r.urlWithParams));
  const clicar = async (t: string) => {
    q<HTMLButtonElement>(t)!.click();
    await assentar();
  };
  const digitar = async (texto: string) => {
    const t = q<HTMLTextAreaElement>('ajuda-texto')!;
    t.value = texto;
    t.dispatchEvent(new Event('input'));
    await assentar();
  };

  async function abrirPainel(atual: any, turno: string | null = 'Manhã') {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal<any>({ id: 1, id_condominio: 7, turno }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores', navigateByUrl: jest.fn() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    document.body.appendChild(el);
    fixture.detectChanges();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    http.match((r) => /\/lidas$/.test(r.url)).forEach((l) => l.flush({ ok: true }));
    await assentar();
  }

  afterEach(() => {
    jest.useRealTimers();
    el?.remove();
    TestBed.resetTestingModule();
  });

  describe('verificações: problemas primeiro, até 7 e "ver todas (N)"', () => {
    it('ordenarVerificacoes: problema e alerta antes, ordem original dentro de cada grupo', () => {
      const r = ordenarVerificacoes([v('a', 'ok'), v('b', 'alerta'), v('c', 'nao_verificado'), v('d', 'problema'), v('e', 'nao_se_aplica'), v('f', 'problema')] as any);
      expect(r.map((x) => x.codigo)).toEqual(['b', 'd', 'f', 'a', 'c', 'e']);
    });

    it('9 verificações com o problema no fim: mostra 7 com o problema no topo; "ver todas (9)" expande na mensagem', async () => {
      const lista = [v('a', 'ok'), v('b', 'ok'), v('c', 'ok'), v('d', 'ok'), v('e', 'nao_se_aplica'), v('f', 'ok'), v('g', 'ok'), v('h', 'nao_verificado'), v('i', 'problema')];
      await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'x'), diag(2, lista)], nao_lidas: 0 });
      let linhas = todos('ajuda-diag-linha').map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
      expect(linhas).toHaveLength(7);
      expect(linhas[0]).toBe('✗t-i');
      expect(q('ajuda-diag-ver-todas')!.textContent).toContain('ver todas (9)');
      await clicar('ajuda-diag-ver-todas');
      linhas = todos('ajuda-diag-linha').map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
      expect(linhas).toHaveLength(9);
      expect(linhas.at(-1)).toBe('—h: não consegui verificar');
      expect(q('ajuda-diag-ver-todas')).toBeNull();
    });

    it('até 7 verificações: sem botão "ver todas"', async () => {
      await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'x'), diag(2, [v('a', 'ok'), v('b', 'alerta')])], nao_lidas: 0 });
      expect(todos('ajuda-diag-linha')).toHaveLength(2);
      expect(q('ajuda-diag-ver-todas')).toBeNull();
    });
  });

  it('guia só síndico: porteiro vê "o síndico faz isso" sem "Mostrar na tela"; síndico vê o botão', async () => {
    const guia = { id: 'ex1.foto_no_balcao', codigo: 'foto_no_balcao', titulo: 'Tirar a foto agora (passo a passo)', autonomia: 'guia', soSindico: true, roteiroId: 'cadastrar-foto-facial-funcionario', estado: 'oferecida' };
    const atual = { conversa: conversa(), mensagens: [msg(1, 'porteiro', 'x'), diag(2, [v('foto', 'problema')], [guia])], nao_lidas: 0 };
    await abrirPainel(atual, 'Manhã');
    expect(q('ajuda-correcao-guia')).toBeNull();
    expect(q('ajuda-correcao-sindico')!.textContent).toContain('Tirar a foto agora (passo a passo): o síndico faz isso');
    el.remove();
    TestBed.resetTestingModule();
    await abrirPainel(atual, 'Síndico');
    expect(q('ajuda-correcao-guia')).not.toBeNull();
    expect(q('ajuda-correcao-sindico')).toBeNull();
  });

  it('envio com 409 (arquivada em outra aba): zera a conversa e o próximo envio abre conversa nova', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'olá')], nao_lidas: 0 });
    await digitar('mais uma');
    await clicar('ajuda-enviar');
    req('POST', /conversas\/5\/mensagens$/).flush({ message: 'conversa arquivada' }, { status: 409, statusText: 'Conflict' });
    await assentar();
    expect(todos('ajuda-mensagem')).toHaveLength(0);
    expect(q('ajuda-encerrada')).toBeNull();
    expect(q<HTMLTextAreaElement>('ajuda-texto')!.value).toBe('mais uma');
    await clicar('ajuda-enviar');
    const abrir = req('POST', /conversas$/);
    expect(abrir.request.body.texto).toBe('mais uma');
    abrir.flush({ conversa: conversa({ id: 6 }), mensagens: [msg(9, 'porteiro', 'mais uma', { id_conversa: 6 })] });
    await assentar();
    expect(todos('ajuda-mensagem')).toHaveLength(1);
  });

  it('"Arquivadas (N)" mostra o N do GET /atual desde o início, sem outra chamada', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0, arquivadas: 3 });
    await clicar('ajuda-menu');
    expect(q('ajuda-menu-arquivadas')!.textContent).toContain('Arquivadas (3)');
    http.expectNone((r) => /arquivadas$/.test(r.url));
  });

  it('"Arquivadas (N)" também sem conversa atual (conversa: null)', async () => {
    await abrirPainel({ conversa: null, mensagens: [], nao_lidas: 0, arquivadas: 2 });
    await clicar('ajuda-menu');
    expect(q('ajuda-menu-arquivadas')!.textContent).toContain('Arquivadas (2)');
  });

  describe('menu "⋯"', () => {
    const ATUAL = () => ({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });

    it('fecha com Esc', async () => {
      await abrirPainel(ATUAL());
      await clicar('ajuda-menu');
      expect(q('ajuda-menu-lista')).not.toBeNull();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await assentar();
      expect(q('ajuda-menu-lista')).toBeNull();
    });

    it('fecha com clique fora; clique no botão "⋯" alterna', async () => {
      await abrirPainel(ATUAL());
      await clicar('ajuda-menu');
      expect(q('ajuda-menu-lista')).not.toBeNull();
      q('ajuda-mensagens')!.click();
      await assentar();
      expect(q('ajuda-menu-lista')).toBeNull();
      await clicar('ajuda-menu');
      expect(q('ajuda-menu-lista')).not.toBeNull();
      await clicar('ajuda-menu');
      expect(q('ajuda-menu-lista')).toBeNull();
    });

    it('na lista de arquivadas (e numa arquivada aberta) só mostra "Voltar" e "Nova conversa"', async () => {
      await abrirPainel(ATUAL());
      await clicar('ajuda-menu');
      await clicar('ajuda-menu-arquivadas');
      req('GET', /conversas\/arquivadas$/).flush([{ id: 3, criada_em: '2026-12-14T10:00:00Z', arquivada_em: '2026-12-14T11:00:00Z', resumo: 'A câmera' }]);
      await assentar();
      await clicar('ajuda-menu');
      const itens = Array.from(q('ajuda-menu-lista')!.querySelectorAll('[role="menuitem"]')).map((b) => b.textContent!.trim());
      expect(itens).toEqual(['Voltar', 'Nova conversa']);
      await clicar('ajuda-menu-voltar');
      expect(q('ajuda-arquivadas')).toBeNull();
      expect(q('ajuda-texto')).not.toBeNull();

      await clicar('ajuda-menu');
      await clicar('ajuda-menu-arquivadas');
      req('GET', /conversas\/arquivadas$/).flush([{ id: 3, criada_em: '2026-12-14T10:00:00Z', arquivada_em: '2026-12-14T11:00:00Z', resumo: 'A câmera' }]);
      await assentar();
      await clicar('ajuda-arquivada-item');
      req('GET', /conversas\/3\/mensagens$/).flush([msg(30, 'porteiro', 'A câmera', { id_conversa: 3 })]);
      await assentar();
      await clicar('ajuda-menu');
      const itens2 = Array.from(q('ajuda-menu-lista')!.querySelectorAll('[role="menuitem"]')).map((b) => b.textContent!.trim());
      expect(itens2).toEqual(['Voltar', 'Nova conversa']);
    });
  });

  it('resposta do envio que chega depois de "Nova conversa" é descartada', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'olá')], nao_lidas: 0 });
    await digitar('ainda aí?');
    await clicar('ajuda-enviar');
    const envio = req('POST', /conversas\/5\/mensagens$/);
    await clicar('ajuda-menu');
    await clicar('ajuda-menu-nova');
    req('POST', /conversas\/5\/arquivar$/).flush({ conversa: conversa({ status: 'resolvida' }), mensagem: { id: 4 } });
    await assentar();
    envio.flush(msg(3, 'porteiro', 'ainda aí?'));
    await assentar();
    expect(todos('ajuda-mensagem')).toHaveLength(0);
  });

  it('"Verificando…" dura o turno de diagnóstico inteiro (50 s)', async () => {
    expect(DIGITANDO_MAX_MS).toBe(50_000);
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'não entra')], nao_lidas: 0 });
    jest.advanceTimersByTime(46_000);
    await assentar();
    expect(q('ajuda-digitando')!.textContent).toContain('Verificando…');
    jest.advanceTimersByTime(5_000);
    await assentar();
    expect(q('ajuda-digitando')).toBeNull();
  });
});
