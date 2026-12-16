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

const BASE = /\/condominios\/7\/suporte\/conversas/;
const conversa = (extra: object = {}) => ({ id: 5, status: 'aberta', atendente_nome: null, ...extra });
const msg = (id: number, autor_tipo: string, texto: string, lida_em: string | null = null) => ({
  id, id_conversa: 5, autor_tipo, autor_nome: autor_tipo, tipo: 'texto', texto, criada_em: '2026-12-15T12:00:00Z', lida_em,
});

describe('Ajuda (botão + painel)', () => {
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

  async function digitarEEnviar(texto: string) {
    const t = q<HTMLTextAreaElement>('ajuda-texto')!;
    t.value = texto;
    t.dispatchEvent(new Event('input'));
    await assentar();
    q<HTMLButtonElement>('ajuda-enviar')!.click();
    await assentar();
  }

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('painel fechado: o botão mostra o contador de não lidas vindo de GET /atual', async () => {
    await montar({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'operadora', 'olá')], nao_lidas: 1 });
    expect(q('ajuda-botao')!.textContent).toContain('Ajuda');
    expect(q('ajuda-contador')!.textContent!.trim()).toBe('1');
    http.verify();
  });

  it('o aviso "Mensagem enviada" some quando a última mensagem é da operadora', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    expect(q('ajuda-enviada')).not.toBeNull();
    TestBed.resetTestingModule();
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'operadora', 'olá')], nao_lidas: 1 });
    expect(q('ajuda-enviada')).toBeNull();
  });

  it('primeira mensagem faz POST / com rota e erros; as seguintes, POST /:id/mensagens', async () => {
    await abrirPainel();
    TestBed.inject(ColetorErros).registrar('GET /api/x → 500');
    await digitarEEnviar('A câmera não abre');
    const abrir = req('POST', /conversas$/);
    expect(abrir.request.body.texto).toBe('A câmera não abre');
    expect(abrir.request.body.contexto.rota).toBe('/moradores');
    expect(abrir.request.body.contexto.erros).toEqual(['GET /api/x → 500']);
    expect(abrir.request.body.contexto.agente_online).toBeNull();
    abrir.flush({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'A câmera não abre')] });
    await assentar();
    expect(q('ajuda-enviada')!.textContent).toContain('Mensagem enviada — o suporte da Prestare vai responder aqui');

    await digitarEEnviar('Segue sem abrir');
    const seguinte = req('POST', /conversas\/5\/mensagens$/);
    expect(seguinte.request.body).toEqual({ texto: 'Segue sem abrir' });
    seguinte.flush(msg(2, 'porteiro', 'Segue sem abrir'));
    await assentar();
    expect(el.querySelectorAll('[data-teste="ajuda-mensagem"]')).toHaveLength(2);
    http.verify();
  });

  it('evento suporte:mensagem da conversa atual busca depois do último id; de outro id, ignora', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(4, 'porteiro', 'e aí')], nao_lidas: 0 });
    rt.emitir('suporte:mensagem', { id_conversa: 99 });
    await assentar();
    http.expectNone((r) => /mensagens/.test(r.url));
    rt.emitir('suporte:mensagem', { id_conversa: 5 });
    await assentar();
    const r = req('GET', /conversas\/5\/mensagens\?depois=4$/);
    r.flush([msg(6, 'operadora', 'Já vou olhar')]);
    await assentar();
    expect(el.textContent).toContain('Já vou olhar');
    http.match((x) => /\/lidas$/.test(x.url)).forEach((l) => l.flush({ ok: true }));
  });

  it('sem socket e com painel aberto: consulta a cada 5 s; painel fechado não consulta', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    await montar({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    rt.conectado.set(false);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(15000);
    http.expectNone((r) => /mensagens/.test(r.url)); // fechado

    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    await assentar();
    await jest.advanceTimersByTimeAsync(5000);
    req('GET', /conversas\/5\/mensagens\?depois=1$/).flush([msg(2, 'operadora', 'chegou')]);
    await assentar();
    expect(el.textContent).toContain('chegou');
    await jest.advanceTimersByTimeAsync(5000);
    req('GET', /conversas\/5\/mensagens\?depois=2$/).flush([]);
    http.match((x) => /\/lidas$/.test(x.url)).forEach((l) => l.flush({ ok: true }));
  });

  it('suporte resolveu: evento + /atual null (ou status resolvida) mostra "Atendimento encerrado"', async () => {
    for (const atualDepois of [null, { conversa: conversa({ status: 'resolvida' }), mensagens: [], nao_lidas: 0 }]) {
      await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
      rt.emitir('suporte:mensagem', { id_conversa: 5 });
      await assentar();
      req('GET', /conversas\/5\/mensagens\?depois=1$/).flush([]);
      await assentar();
      req('GET', /\/atual\?com_arquivadas=1$/).flush(atualDepois);
      await assentar();
      expect(q('ajuda-encerrada')!.textContent).toContain('Atendimento encerrado');
      TestBed.resetTestingModule();
    }
  });

  it('a consulta de 5 s para quando o painel fecha', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    rt.conectado.set(false);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(5000);
    req('GET', /conversas\/5\/mensagens\?depois=1$/).flush([]);
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    await assentar();
    q<HTMLButtonElement>('ajuda-fechar')!.click();
    await assentar();
    await jest.advanceTimersByTimeAsync(20000);
    http.expectNone(() => true);
  });

  it('sem condomínio na sessão não faz pedido e esconde o botão', async () => {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal(null) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/' } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    await assentar();
    http.expectNone(() => true);
    expect(q('ajuda-botao')).toBeNull();
  });

  it('mensagem com HTML aparece como texto literal', async () => {
    const xss = '<img src=x onerror=alert(1)>';
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'operadora', xss)], nao_lidas: 1 });
    const bolha = q('ajuda-mensagem')!;
    expect(bolha.textContent).toBe(xss);
    expect(bolha.querySelector('img')).toBeNull();
  });

  it('conversa resolvida: mostra "Atendimento encerrado" e a próxima mensagem abre conversa nova', async () => {
    await abrirPainel({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi')], nao_lidas: 0 });
    await digitarEEnviar('mais uma');
    req('POST', /conversas\/5\/mensagens$/).flush({ message: 'conversa resolvida' }, { status: 400, statusText: 'Bad Request' });
    await assentar();
    expect(q('ajuda-encerrada')!.textContent).toContain('Atendimento encerrado');
    expect(q<HTMLTextAreaElement>('ajuda-texto')!.value).toBe('mais uma');

    q<HTMLButtonElement>('ajuda-enviar')!.click();
    await assentar();
    const nova = req('POST', /conversas$/);
    nova.flush({ conversa: conversa({ id: 6 }), mensagens: [{ ...msg(9, 'porteiro', 'mais uma'), id_conversa: 6 }] });
    await assentar();
    expect(q('ajuda-encerrada')).toBeNull();
  });

  it('429 mostra a mensagem da API', async () => {
    await abrirPainel();
    await digitarEEnviar('spam');
    req('POST', /conversas$/).flush({ message: 'muitas mensagens, aguarde um minuto' }, { status: 429, statusText: 'Too Many Requests' });
    await assentar();
    expect(q('ajuda-erro')!.textContent).toContain('muitas mensagens, aguarde um minuto');
  });

  it('403 em /atual esconde o botão', async () => {
    TestBed.configureTestingModule({
      imports: [AjudaBotaoComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: signal({ id_condominio: 7 }) } },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: Router, useValue: { url: '/' } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AjudaBotaoComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    req('GET', /\/atual\?com_arquivadas=1$/).flush({ message: 'x' }, { status: 403, statusText: 'Forbidden' });
    await assentar();
    expect(q('ajuda-botao')).toBeNull();
  });
  it('botão fechado usa z-45 (abaixo de scrim, gavetas e toast) e o painel aberto z-190', async () => {
    await montar();
    expect(q('ajuda-botao')!.className).toContain('z-[45]');
    expect(q('ajuda-botao')!.className).not.toContain('z-[180]');
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(null);
    await assentar();
    expect(q('ajuda-painel')!.className).toContain('z-[190]');
  });

  it('troca de sessão (A -> B) zera mensagens e contador e busca /atual de novo; logout zera sem pedido', async () => {
    await montar({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'segredo do A'), msg(2, 'operadora', 'resposta')], nao_lidas: 1 });
    expect(q('ajuda-contador')!.textContent!.trim()).toBe('1');
    info.set({ id: 2, id_condominio: 8 });
    fixture.detectChanges();
    await assentar();
    const r = http.expectOne((x) => x.method === 'GET' && /\/condominios\/8\/suporte\/conversas\/atual$/.test(x.url));
    expect(q('ajuda-contador')).toBeNull();
    r.flush(null);
    await assentar();
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    http.expectOne((x) => /\/condominios\/8\/.*\/atual$/.test(x.url)).flush(null);
    await assentar();
    expect(el.textContent).not.toContain('segredo do A');
    expect(q('ajuda-mensagem')).toBeNull();

    info.set(null);
    fixture.detectChanges();
    await assentar();
    http.expectNone(() => true);
    expect(q('ajuda-botao')).toBeNull();
    expect(q('ajuda-painel')).toBeNull();
  });

  it('/atual devolve resolvida com resposta não lida: mostra mensagens + "Atendimento encerrado" e marca como lidas ao abrir', async () => {
    const resolvida = { conversa: conversa({ status: 'resolvida' }), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'operadora', 'resolvi')], nao_lidas: 1 };
    await montar(resolvida);
    expect(q('ajuda-contador')!.textContent!.trim()).toBe('1');
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(resolvida);
    await assentar();
    expect(q('ajuda-encerrada')).not.toBeNull();
    expect(el.textContent).toContain('resolvi');
    req('POST', /conversas\/5\/lidas$/).flush({ ok: true });
    await assentar();
    expect(q('ajuda-contador')).toBeNull();
    // a próxima mensagem abre conversa nova
    await digitarEEnviar('de novo');
    expect(req('POST', /conversas$/).request.body.texto).toBe('de novo');
  });

  it('conversa que encerra com resposta não lida: ao abrir o painel o contador zera e POST /lidas sai', async () => {
    await montar({ conversa: conversa(), mensagens: [msg(1, 'porteiro', 'oi'), msg(2, 'operadora', 'ok')], nao_lidas: 1 });
    rt.emitir('suporte:mensagem', { id_conversa: 5 });
    await assentar();
    req('GET', /conversas\/5\/mensagens\?depois=2$/).flush([]);
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(null);
    await assentar();
    expect(q('ajuda-contador')!.textContent!.trim()).toBe('1');
    q<HTMLButtonElement>('ajuda-botao')!.click();
    await assentar();
    req('GET', /\/atual\?com_arquivadas=1$/).flush(null);
    await assentar();
    req('POST', /conversas\/5\/lidas$/).flush({ ok: true });
    await assentar();
    expect(q('ajuda-encerrada')).not.toBeNull();
  });
});
