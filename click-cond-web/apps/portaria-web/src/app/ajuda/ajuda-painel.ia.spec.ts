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
import { GuiaService } from './guia/guia.service';

const conversa = (extra: object = {}) => ({ id: 5, status: 'aberta', atendente_nome: null, ia_ativa: 1, pediu_atendente_em: null, ...extra });
const msg = (id: number, autor_tipo: string, texto: string, extra: object = {}) => ({
  id, id_conversa: 5, autor_tipo, autor_nome: autor_tipo === 'ia' ? 'Assistente Prestare' : autor_tipo, tipo: 'texto', texto,
  dados: null, criada_em: '2026-12-15T12:00:00Z', lida_em: null, ...extra,
});
// A API devolve `dados` como texto JSON.
const guiaMsg = (id: number, roteiro_id: string) =>
  msg(id, 'ia', 'Vou te mostrar na tela, passo a passo.', { tipo: 'guia', dados: JSON.stringify({ roteiro_id }) });

describe('Ajuda — Assistente Prestare (IA) e passo a passo', () => {
  let http: HttpTestingController;
  let rt: RealtimeStub;
  let fixture: ComponentFixture<AjudaBotaoComponent>;
  let el: HTMLElement;
  let guia: GuiaService;

  const q = <T extends HTMLElement>(t: string) => el.querySelector(`[data-teste="${t}"]`) as T | null;
  const assentar = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    fixture.detectChanges();
  };
  const req = (metodo: string, url: RegExp): TestRequest =>
    http.expectOne((r) => r.method === metodo && url.test(r.urlWithParams));

  async function abrirPainel(atual: unknown) {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal<any>({ id: 1, id_condominio: 7 }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores', navigateByUrl: jest.fn() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    guia = TestBed.inject(GuiaService);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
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

  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
    sessionStorage.clear();
  });

  it('painel fechado: resposta da IA e mensagem de guia contam como não lidas; abrir zera e marca como lidas', async () => {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal<any>({ id: 1, id_condominio: 7 }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/moradores', navigateByUrl: jest.fn() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    const atual = {
      conversa: conversa(),
      mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'Olá!'), guiaMsg(3, 'cadastrar-visitante'), msg(4, 'ia', 'lida', { lida_em: '2026-12-15T12:01:00Z' })],
      nao_lidas: 2,
    };
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    expect(q('ajuda-contador')!.textContent!.trim()).toBe('2');

    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(atual);
    await assentar();
    req('POST', /conversas\/5\/lidas$/).flush({ ok: true });
    await assentar();
    // Fechar de novo não traz o contador de volta (as respostas da IA ficaram lidas).
    q<HTMLButtonElement>('ajuda-fechar')!.click();
    await assentar();
    expect(q('ajuda-contador')).toBeNull();
  });

  it('balão da IA tem rótulo próprio e texto literal', async () => {
    const html = '<b>negrito</b>';
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', html)], nao_lidas: 0 });
    const ia = q('ajuda-mensagem-ia')!;
    expect(ia.textContent).toContain('Assistente Prestare (IA)');
    const bolha = ia.querySelector('[data-teste="ajuda-mensagem"]')!;
    expect(bolha.textContent).toBe(html);
    expect(bolha.querySelector('b')).toBeNull();
    expect(q('ajuda-guia-comecar')).toBeNull();
  });

  it('mensagem de guia: "Começar o passo a passo" inicia o roteiro e fecha o painel; roteiro desconhecido não tem botão', async () => {
    await abrirPainel({
      conversa: conversa(),
      mensagens: [msg(1, 'porteiro', 'como cadastro visitante?'), guiaMsg(2, 'nao-existe'), guiaMsg(3, 'cadastrar-visitante')],
      nao_lidas: 0,
    });
    // a mensagem já existia ao abrir: não começa sozinha
    expect(guia.ativo()).toBe(false);
    const botoes = el.querySelectorAll('[data-teste="ajuda-guia-comecar"]');
    expect(botoes).toHaveLength(1);
    (botoes[0] as HTMLButtonElement).click();
    await assentar();
    expect(guia.roteiro()?.id).toBe('cadastrar-visitante');
    expect(guia.indice()).toBe(0);
    expect(q('ajuda-painel')).toBeNull();
    expect(q('ajuda-botao')).not.toBeNull();
  });

  it('guia novo chegando com o painel aberto começa sozinho', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'como recebo encomenda?')], nao_lidas: 0 });
    rt.emitir('suporte:mensagem', { id_conversa: 5 });
    await assentar();
    req('GET', /conversas\/5\/mensagens\?depois=1$/).flush([guiaMsg(2, 'receber-encomenda')]);
    await assentar();
    http.match((r) => /\/atual$/.test(r.url)).forEach((r) => r.flush(null));
    await assentar();
    expect(guia.roteiro()?.id).toBe('receber-encomenda');
    expect(q('ajuda-painel')).toBeNull();
  });

  it('dados como objeto também vale; texto JSON inválido não mostra botão', async () => {
    await abrirPainel({
      conversa: conversa(),
      mensagens: [
        msg(1, 'ia', 'a', { tipo: 'guia', dados: { roteiro_id: 'dar-baixa-saida' } }),
        msg(2, 'ia', 'b', { tipo: 'guia', dados: '{quebrado' }),
      ],
      nao_lidas: 0,
    });
    const botoes = el.querySelectorAll('[data-teste="ajuda-guia-comecar"]');
    expect(botoes).toHaveLength(1);
    (botoes[0] as HTMLButtonElement).click();
    await assentar();
    expect(guia.roteiro()?.id).toBe('dar-baixa-saida');
  });

  it('"Falar com atendente" chama a rota nova e some; o aviso é só a mensagem "sistema" da API', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'Olá!')], nao_lidas: 0 });
    q<HTMLButtonElement>('ajuda-atendente')!.click();
    await assentar();
    const r = req('POST', /conversas\/5\/atendente$/);
    expect(r.request.body).toEqual({});
    r.flush(conversa({ ia_ativa: 0, pediu_atendente_em: '2026-12-15T12:01:00Z' }));
    await assentar();
    req('GET', /conversas\/5\/mensagens\?depois=2$/).flush([msg(3, 'sistema', 'Um atendente da Prestare foi chamado')]);
    await assentar();
    expect(q('ajuda-atendente')).toBeNull();
    expect(q('ajuda-atendente-chamado')).toBeNull();
    expect(el.textContent!.split('Um atendente da Prestare foi chamado')).toHaveLength(2); // uma vez só
  });

  it('sem IA ativa não mostra "Falar com atendente" nem "digitando"', async () => {
    await abrirPainel({ conversa: conversa({ ia_ativa: 0 }), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    expect(q('ajuda-atendente')).toBeNull();
    expect(q('ajuda-digitando')).toBeNull();
    expect(q('ajuda-enviada')).not.toBeNull();
  });

  it('"Assistente está digitando…" enquanto a IA não responde, no máximo 25 s', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'o facial não abre')], nao_lidas: 0 });
    expect(q('ajuda-digitando')!.textContent).toContain('Assistente está digitando…');
    expect(q('ajuda-enviada')).toBeNull();
    await jest.advanceTimersByTimeAsync(DIGITANDO_MAX_MS - 1000);
    await assentar();
    expect(q('ajuda-digitando')).not.toBeNull();
    await jest.advanceTimersByTimeAsync(1000);
    await assentar();
    expect(q('ajuda-digitando')).toBeNull();
    expect(q('ajuda-enviada')).not.toBeNull();
  });

  it('a resposta da IA tira o "digitando"', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    expect(q('ajuda-digitando')).not.toBeNull();
    rt.emitir('suporte:mensagem', { id_conversa: 5 });
    await assentar();
    req('GET', /conversas\/5\/mensagens\?depois=1$/).flush([msg(2, 'ia', 'Olá! Como posso ajudar?')]);
    await assentar();
    expect(q('ajuda-digitando')).toBeNull();
    expect(q('ajuda-mensagem-ia')).not.toBeNull();
    http.match(() => true).forEach((r) => r.flush(null));
  });
});
