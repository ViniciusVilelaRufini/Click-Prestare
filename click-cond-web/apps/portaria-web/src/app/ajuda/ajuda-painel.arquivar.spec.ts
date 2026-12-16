import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { RealtimeStub } from '../interfone/interfone.testing';
import { ColetorErros } from './coletor-erros';
import { AjudaBotaoComponent } from './ajuda-botao.component';
import { cabeColunaAjuda } from './ajuda-painel.component';
import { ConfirmService } from '../shared/confirm.service';
import { GuiaService } from './guia/guia.service';

const BASE = /\/condominios\/7\/suporte\/conversas/;
const conversa = (extra: object = {}) => ({ id: 5, status: 'aberta', atendente_nome: null, ...extra });
const msg = (id: number, autor_tipo: string, texto: string, lida_em: string | null = null) => ({
  id, id_conversa: 5, autor_tipo, autor_nome: autor_tipo, tipo: 'texto', texto, criada_em: '2026-12-15T12:00:00Z', lida_em,
});

describe('Ajuda — nova conversa, arquivar, limpar tela, arquivadas', () => {
  let http: HttpTestingController;
  let rt: RealtimeStub;
  let fixture: ComponentFixture<AjudaBotaoComponent>;
  let el: HTMLElement;
  let info: ReturnType<typeof signal<any>>;

  const q = <T extends HTMLElement>(t: string) => el.querySelector(`[data-teste="${t}"]`) as T | null;
  const assentar = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
  };
  const req = (metodo: string, url: RegExp): TestRequest =>
    http.expectOne((r) => r.method === metodo && url.test(r.urlWithParams));

  async function montar(atual: unknown = null) {
    info = signal<any>({ id: 1, id_condominio: 7 });
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: info } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores?x=1#topo' } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
  }

  async function abrirPainel(atual: unknown = null) {
    await montar(atual);
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    if (atual) {
      // abrir() recarrega /atual e marca as lidas
      req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
      await assentar();
      const lidas = http.match((r) => /\/lidas$/.test(r.url));
      lidas.forEach((l) => l.flush({ ok: true }));
      await assentar();
    } else {
      req('GET', /\/atual\?com_arquivadas=1$/).flush(null);
      await assentar();
    }
  }

  const clicar = async (t: string) => {
    q<HTMLButtonElement>(t)!.click();
    await assentar();
  };
  const menu = async (item: string) => {
    await clicar('ajuda-menu');
    await clicar(item);
  };
  const ATUAL = () => ({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'olá')], nao_lidas: 0 });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  const abrirComLargura = async (largura: number, chamadaPx = 0) => {
    Object.defineProperty(window, 'innerWidth', { value: largura, configurable: true });
    const raiz = document.documentElement.style;
    raiz.removeProperty('--ajuda-coluna');
    if (chamadaPx) raiz.setProperty('--chamada-coluna', `${chamadaPx}px`); else raiz.removeProperty('--chamada-coluna');
    await montar(null);
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(null);
    await assentar();
  };

  it('coluna: cabe (1440 sem chamada) publica --ajuda-coluna (360px) e fechar remove', async () => {
    const raiz = document.documentElement.style;
    await abrirComLargura(1440);
    expect(raiz.getPropertyValue('--ajuda-coluna')).toBe('360px');
    expect(q('ajuda-painel')!.className).toContain('ps-ajuda-painel');
    await clicar('ajuda-fechar');
    expect(q('ajuda-painel')).toBeNull();
    expect(raiz.getPropertyValue('--ajuda-coluna')).toBe('');
  });

  it('sobreposta: não cabe (1366 com a coluna do interfone de 380px) não publica --ajuda-coluna nem usa a classe de coluna', async () => {
    const raiz = document.documentElement.style;
    await abrirComLargura(1366, 380);
    expect(raiz.getPropertyValue('--ajuda-coluna')).toBe('');
    expect(q('ajuda-painel')!.className).not.toContain('ps-ajuda-painel');
    expect(q('ajuda-painel')!.className).toContain('right-[var(--chamada-coluna,0px)]');
    raiz.removeProperty('--chamada-coluna');
  });

  it('sobreposta (>= 900): publica --ajuda-sobreposta (360px) para a faixa do suporte descontar; fechar remove', async () => {
    const raiz = document.documentElement.style;
    raiz.removeProperty('--ajuda-sobreposta');
    await abrirComLargura(1366, 380);
    expect(raiz.getPropertyValue('--ajuda-sobreposta')).toBe('360px');
    await clicar('ajuda-fechar');
    expect(raiz.getPropertyValue('--ajuda-sobreposta')).toBe('');
    raiz.removeProperty('--chamada-coluna');
  });

  it('coluna e celular (< 900, tela cheia) não publicam --ajuda-sobreposta', async () => {
    const raiz = document.documentElement.style;
    raiz.removeProperty('--ajuda-sobreposta');
    await abrirComLargura(1440);
    expect(raiz.getPropertyValue('--ajuda-sobreposta')).toBe('');
    TestBed.resetTestingModule();
    await abrirComLargura(390);
    expect(raiz.getPropertyValue('--ajuda-sobreposta')).toBe('');
    expect(raiz.getPropertyValue('--ajuda-coluna')).toBe('');
  });

  it('o painel começa abaixo da faixa do suporte (--tela-faixa): o ✕ nunca fica por baixo dela', async () => {
    await abrirComLargura(390);
    const painel = q('ajuda-painel')!;
    expect(painel.className).toContain('top-[var(--tela-faixa,0px)]');
    expect(painel.className).not.toMatch(/(^|\s)top-0(\s|$)/);
  });

  it('regra: cabeColunaAjuda = janela − 248 − 360 − chamada ≥ 720', () => {
    expect(cabeColunaAjuda(1328, 0)).toBe(true);
    expect(cabeColunaAjuda(1327, 0)).toBe(false);
    expect(cabeColunaAjuda(1708, 380)).toBe(true);
    expect(cabeColunaAjuda(1366, 380)).toBe(false);
  });

  it('o menu "⋯" renderiza as 4 ações', async () => {
    await abrirPainel(ATUAL());
    expect(q('ajuda-menu-lista')).toBeNull();
    await clicar('ajuda-menu');
    expect(q('ajuda-menu-nova')!.textContent).toContain('Nova conversa');
    expect(q('ajuda-menu-arquivar')!.textContent).toContain('Arquivar');
    expect(q('ajuda-menu-limpar')!.textContent).toContain('Limpar tela');
    expect(q('ajuda-menu-arquivadas')!.textContent).toContain('Arquivadas');
  });

  it('Arquivar: POST /:id/arquivar, painel vazio e a próxima mensagem abre conversa nova (POST /)', async () => {
    await abrirPainel(ATUAL());
    await menu('ajuda-menu-arquivar');
    const r = req('POST', /conversas\/5\/arquivar$/);
    r.flush({ conversa: conversa({ status: 'resolvida' }), mensagem: { id: 3 } });
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(0);
    expect(q('ajuda-atendente')).toBeNull();
    const t = q<HTMLTextAreaElement>('ajuda-texto')!;
    t.value = 'outro assunto';
    t.dispatchEvent(new Event('input'));
    await assentar();
    await clicar('ajuda-enviar');
    const abrir = req('POST', /conversas$/);
    expect(abrir.request.body.texto).toBe('outro assunto');
    abrir.flush({ conversa: conversa({ id: 6 }), mensagens: [msg(9, 'porteiro', 'outro assunto')] });
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(1);
  });

  it('Nova conversa também arquiva a atual e esvazia o painel', async () => {
    await abrirPainel(ATUAL());
    await menu('ajuda-menu-nova');
    req('POST', /conversas\/5\/arquivar$/).flush({ conversa: conversa(), mensagem: null });
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(0);
  });

  it('em_atendimento: pede confirmação; recusada não arquiva, aceita arquiva', async () => {
    await abrirPainel({ ...ATUAL(), conversa: conversa({ status: 'em_atendimento' }) });
    const confirma = TestBed.inject(ConfirmService);
    const ask = jest.spyOn(confirma, 'ask').mockResolvedValueOnce(false);
    await menu('ajuda-menu-arquivar');
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ message: 'Um atendente da Prestare está nesta conversa. Arquivar mesmo assim?' }));
    http.expectNone((r) => /arquivar$/.test(r.url));
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(2);

    ask.mockResolvedValueOnce(true);
    await menu('ajuda-menu-nova');
    req('POST', /conversas\/5\/arquivar$/).flush({ conversa: conversa(), mensagem: null });
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(0);
  });

  it('conversa aberta (IA) arquiva sem pedir confirmação', async () => {
    await abrirPainel(ATUAL());
    const ask = jest.spyOn(TestBed.inject(ConfirmService), 'ask');
    await menu('ajuda-menu-arquivar');
    expect(ask).not.toHaveBeenCalled();
    req('POST', /conversas\/5\/arquivar$/).flush({ conversa: conversa(), mensagem: null });
  });

  it('Limpar tela: POST /:id/limpar e a tela fica vazia; mensagem nova volta a aparecer', async () => {
    await abrirPainel(ATUAL());
    await menu('ajuda-menu-limpar');
    req('POST', /conversas\/5\/limpar$/).flush({ limpa_ate_id: 2 });
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(0);
    rt.emitir('suporte:mensagem', { id_conversa: 5 });
    await assentar();
    // sem mensagem conhecida: busca sem cursor (a API filtra pelo limpa_ate_id)
    req('GET', /conversas\/5\/mensagens$/).flush([msg(7, 'ia', 'nova resposta')]);
    await assentar();
    http.match(() => true).forEach((r) => r.flush(null));
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(1);
  });

  it('o passo a passo em andamento não é parado por Arquivar nem por Limpar tela', async () => {
    await abrirPainel(ATUAL());
    const parar = jest.spyOn(TestBed.inject(GuiaService), 'parar');
    await menu('ajuda-menu-limpar');
    req('POST', /conversas\/5\/limpar$/).flush({ limpa_ate_id: 2 });
    await assentar();
    await menu('ajuda-menu-arquivar');
    req('POST', /conversas\/5\/arquivar$/).flush({ conversa: conversa(), mensagem: null });
    await assentar();
    expect(parar).not.toHaveBeenCalled();
  });

  it('Arquivadas (N): lista, abrir um item mostra só leitura (sem campo de envio) e "Voltar" volta', async () => {
    await abrirPainel(ATUAL());
    await menu('ajuda-menu-arquivadas');
    req('GET', /conversas\/arquivadas$/).flush([
      { id: 3, criada_em: '2026-12-14T10:00:00Z', arquivada_em: '2026-12-14T11:00:00Z', resumo: 'A câmera não abre' },
      { id: 2, criada_em: '2026-12-13T10:00:00Z', arquivada_em: '2026-12-13T11:00:00Z', resumo: 'Sem internet' },
    ]);
    await assentar();
    const itens = el.querySelectorAll('[data-teste="ajuda-arquivada-item"]');
    expect(itens).toHaveLength(2);
    expect(itens[0].textContent).toContain('A câmera não abre');

    (itens[0] as HTMLButtonElement).click();
    await assentar();
    req('GET', /conversas\/3\/mensagens$/).flush([msg(30, 'porteiro', 'A câmera não abre'), msg(31, 'ia', 'Vou verificar')]);
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(2);
    expect(q('ajuda-texto')).toBeNull();
    expect(q('ajuda-enviar')).toBeNull();
    expect(q('ajuda-somente-leitura')).not.toBeNull();

    await clicar('ajuda-voltar');
    expect(el.querySelectorAll('[data-teste="ajuda-arquivada-item"]')).toHaveLength(2);
    await clicar('ajuda-voltar');
    expect(q('ajuda-texto')).not.toBeNull();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(2);

    await clicar('ajuda-menu');
    expect(q('ajuda-menu-arquivadas')!.textContent).toContain('Arquivadas (2)');
  });
});
