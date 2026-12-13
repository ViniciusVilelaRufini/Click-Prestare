import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { formatDate } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import qrcode from 'qrcode-generator';
import { PassePageComponent } from './passe-page.component';
import { API_BASE } from '../shared/api.config';
import { ThemeService } from '../shared/theme.service';
import { appRoutes } from '../app.routes';

/**
 * Página que o VISITANTE abre pelo link do passe. Mostra o QR do código
 * dinâmico, que a API troca a cada 30 s, e nada além do que o visitante
 * precisa: primeiro nome, condomínio, unidade e validade.
 *
 * Tempo controlado pelo relógio falso do Jest (o ambiente de teste é sem zone,
 * então não há fakeAsync); a página usa só setTimeout/setInterval e Date.now.
 */

const TOKEN = 'b5.QUJDREVGR0g';
/** O token vai no corpo de um POST, nunca na URL (que cai em log de acesso). */
const URL_PASSE = { method: 'POST', url: `${API_BASE}/passes/publico` };

const CODIGO_1 = 'P1AAAAAAIDQRCMABTQCSPWDO5F3Q';
const CODIGO_2 = 'P1AAAAAAIDQRCMDS3DSX2WSX2IVM';

function resposta(codigo: string, troca_em_s: number) {
  return {
    nome: 'Joana',
    condominio: 'Residencial Demo',
    unidade: 'Apartamento 101 · Bloco A',
    valido_de: '2026-11-14T12:00:00.000Z',
    valido_ate: '2026-11-14T22:00:00.000Z',
    codigo,
    troca_em_s,
  };
}

/** O mesmo desenho que a página deve fazer: módulos escuros do QR em SVG. */
function caminhoEsperado(codigo: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(codigo, 'Alphanumeric');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
    }
  }
  return d;
}

let visibilidade: DocumentVisibilityState = 'visible';

function mudarVisibilidade(estado: DocumentVisibilityState) {
  visibilidade = estado;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('PassePageComponent — passe público do visitante', () => {
  let fixture: ComponentFixture<PassePageComponent>;
  let http: HttpTestingController;

  beforeAll(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilidade,
    });
  });

  beforeEach(() => {
    visibilidade = 'visible';
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    jest.useFakeTimers().setSystemTime(new Date('2026-11-14T15:00:05.000Z'));
  });

  afterEach(() => {
    fixture?.destroy();
    http?.verify();
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  function montar(
    params: Record<string, string> = { token: TOKEN },
    query: Record<string, string> = {},
    fragment: string | null = null,
  ) {
    TestBed.configureTestingModule({
      imports: [PassePageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap(params), queryParamMap: convertToParamMap(query), fragment },
          },
        },
        { provide: ThemeService, useValue: { isLight: signal(false) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PassePageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const desenhado = (el: HTMLElement) =>
    el.querySelector('svg[data-qr-passe] path')?.getAttribute('d') ?? null;

  function avancar(ms: number) {
    jest.advanceTimersByTime(ms);
    fixture.detectChanges();
  }

  function responder(corpo: unknown) {
    const req = http.expectOne(URL_PASSE);
    expect(req.request.body).toEqual({ token: TOKEN });
    req.flush(corpo);
    fixture.detectChanges();
  }

  it('lê o token do fragmento #passe= e o envia no corpo do POST, não na URL', () => {
    const el = montar({}, {}, `passe=${TOKEN}`);
    const req = http.expectOne(URL_PASSE);
    expect(req.request.url).not.toContain(TOKEN);
    expect(req.request.urlWithParams).not.toContain(TOKEN);
    expect(req.request.body).toEqual({ token: TOKEN });
    req.flush(resposta(CODIGO_1, 30));
    fixture.detectChanges();
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));
  });

  it.each([
    ['fragmento', {}, {}, `passe=${TOKEN}`],
    ['query (links antigos)', {}, { passe: TOKEN }, null],
    ['rota passe/:token', { token: TOKEN }, {}, null],
  ])('tira o token da barra de endereço lido por %s', (_n, params, query, fragment) => {
    history.replaceState(null, '', fragment ? `/#${fragment}` : `/?passe=${TOKEN}`);
    montar(params as Record<string, string>, query as Record<string, string>, fragment as string | null);
    expect(location.href).not.toContain(TOKEN);
    expect(location.pathname + location.search + location.hash).toBe('/#passe');
    responder(resposta(CODIGO_1, 30));
  });

  it('a aba recarregada em /#passe continua com o mesmo passe', () => {
    montar({}, {}, `passe=${TOKEN}`);
    responder(resposta(CODIGO_1, 30));
    fixture.destroy();
    TestBed.resetTestingModule();

    const el = montar({}, {}, 'passe');
    responder(resposta(CODIGO_2, 30));
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_2));
  });

  it('passe indisponível apaga a cópia da aba', () => {
    montar({}, {}, `passe=${TOKEN}`);
    http.expectOne(URL_PASSE).flush({ message: 'Passe indisponível.' }, { status: 404, statusText: 'Not Found' });
    expect(sessionStorage.getItem('prestare_passe_token')).toBeNull();
  });

  describe('QR do facial', () => {
    const NUMERO = '482913705518';
    const caminhoNumerico = (n: string) => {
      const qr = qrcode(0, 'M');
      qr.addData(n, 'Numeric');
      qr.make();
      const lado = qr.getModuleCount();
      let d = '';
      for (let r = 0; r < lado; r++) for (let c = 0; c < lado; c++) if (qr.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
      return d;
    };
    const facial = (el: HTMLElement) => el.querySelector('svg[data-qr-facial] path')?.getAttribute('d') ?? null;

    it('com P1 e QR do facial mostra os dois, cada um com o seu desenho e o texto do facial', () => {
      const el = montar();
      responder({ ...resposta(CODIGO_1, 25), qr_facial: NUMERO });
      expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));
      expect(facial(el)).toBe(caminhoNumerico(NUMERO));
      expect(el.textContent).toContain('Mostre este QR para a câmera do facial');
      // o número não aparece em texto
      expect(el.textContent).not.toContain(NUMERO);
    });

    it('só com QR do facial (sem codigo) mostra apenas o QR do facial, sem contagem nem busca periódica de código', () => {
      const el = montar();
      const { codigo, ...sem } = resposta(CODIGO_1, 25) as any;
      responder({ ...sem, qr_facial: NUMERO });
      expect(desenhado(el)).toBeNull();
      expect(el.querySelector('[data-qr-passe]')).toBeNull();
      expect(facial(el)).toBe(caminhoNumerico(NUMERO));
      expect(el.textContent).toContain('Mostre este QR para a câmera do facial');
      expect(el.textContent).not.toContain('Novo código em');
      expect(el.textContent).not.toContain('Mostre este QR no leitor da portaria');
      expect(el.textContent).toContain('Joana');
    });

    it('sem qr_facial a página é a de sempre', () => {
      const el = montar();
      responder(resposta(CODIGO_1, 25));
      expect(el.querySelector('[data-qr-facial]')).toBeNull();
      expect(el.textContent).not.toContain('câmera do facial');
    });
  });

  it('desenha o QR com o código recebido e mostra nome, condomínio e unidade', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 25));

    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));
    const texto = el.textContent ?? '';
    expect(texto).toContain('Joana');
    expect(texto).toContain('Residencial Demo');
    expect(texto).toContain('Apartamento 101 · Bloco A');
    expect(texto).toContain('Novo código em 25 s');
    // O código vai só no QR; em texto viraria algo fácil de copiar e repassar.
    expect(texto).not.toContain(CODIGO_1);
  });

  it('o QR fica em fundo branco com margem e pelo menos 240 px, também no tema escuro', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 25));
    const moldura = el.querySelector('[data-qr-moldura]') as HTMLElement;
    expect(moldura.style.background).toMatch(/#fff|rgb\(255, 255, 255\)/);
    expect(moldura.style.minWidth).toBe('240px');
    const svg = el.querySelector('svg[data-qr-passe]') as SVGElement;
    const qr = qrcode(0, 'M');
    qr.addData(CODIGO_1, 'Alphanumeric');
    qr.make();
    const lado = qr.getModuleCount() + 8; // 4 módulos de margem de cada lado
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${lado} ${lado}`);
  });

  it('a barra abaixo do QR encolhe na proporção dos segundos até o próximo código (de 30 s)', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 30));
    const barra = () => el.querySelector('[data-qr-contagem] > div') as HTMLElement;

    expect(el.querySelector('[data-qr-contagem]')?.getAttribute('aria-hidden')).toBe('true');
    expect(barra().style.width).toBe('100%');
    avancar(15_000);
    expect(el.textContent).toContain('Novo código em 15 s');
    expect(barra().style.width).toBe('50%');
    avancar(6_000);
    expect(barra().style.width).toBe('30%');
  });

  it('a barra parte da fração que falta quando o código chega no meio do ciclo', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 6));
    const barra = el.querySelector('[data-qr-contagem] > div') as HTMLElement;
    expect(barra.style.width).toBe('20%');
    avancar(6_000);
    expect((el.querySelector('[data-qr-contagem] > div') as HTMLElement).style.width).toBe('0%');
    http.expectOne(URL_PASSE).flush(resposta(CODIGO_2, 30));
  });

  it('busca de novo quando a contagem chega a zero', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 7));

    avancar(6_999);
    http.expectNone(URL_PASSE);
    expect(el.textContent).toContain('Novo código em 1 s');

    avancar(1);
    responder(resposta(CODIGO_2, 30));
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_2));
  });

  it('sem chegar a zero, busca de novo a cada 25 s, não antes', () => {
    montar();
    responder(resposta(CODIGO_1, 30));

    avancar(24_999);
    http.expectNone(URL_PASSE);
    avancar(1);
    responder(resposta(CODIGO_1, 5));
  });

  it('busca imediatamente ao voltar ao primeiro plano (Review Focus 5)', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 30));

    mudarVisibilidade('hidden');
    avancar(10_000);
    http.expectNone(URL_PASSE);

    // O navegador pausou os temporizadores por muito tempo: o relógio andou
    // sem o setTimeout disparar. Ao voltar, o QR velho não pode reaparecer.
    jest.setSystemTime(Date.now() + 5 * 60_000);
    mudarVisibilidade('visible');
    fixture.detectChanges();
    expect(desenhado(el)).toBeNull();

    responder(resposta(CODIGO_2, 12));
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_2));
  });

  it('voltar ao primeiro plano com uma busca em andamento não dispara outra', () => {
    montar();
    mudarVisibilidade('hidden');
    mudarVisibilidade('visible');
    responder(resposta(CODIGO_1, 30));
    http.expectNone(URL_PASSE);
  });

  it('404 mostra "Passe indisponível" e não busca mais', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 3));
    avancar(3_000);
    http.expectOne(URL_PASSE).flush({ message: 'Passe indisponível.' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(el.textContent).toContain('Passe indisponível');
    expect(desenhado(el)).toBeNull();

    avancar(5 * 60_000);
    mudarVisibilidade('hidden');
    mudarVisibilidade('visible');
    http.expectNone(URL_PASSE);
  });

  it('link sem token mostra "Passe indisponível" sem chamar a API', () => {
    const el = montar({}, {});
    http.expectNone(() => true);
    expect(el.textContent).toContain('Passe indisponível');
  });

  it('sem rede, esconde o QR depois de 30 s do último código', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 30));

    avancar(25_000);
    http.expectOne(URL_PASSE).error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(el.textContent).toContain('Sem conexão. Tentando de novo…');
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));

    // Nova tentativa 5 s depois; ainda dentro dos 30 s do último código.
    avancar(5_000);
    http.expectOne(URL_PASSE).error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));

    avancar(1_000);
    expect(desenhado(el)).toBeNull();
    expect(el.textContent).toContain('Sem conexão. Tentando de novo…');

    // A conexão volta: o QR reaparece com o código novo.
    avancar(4_000);
    responder(resposta(CODIGO_2, 30));
    expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_2));
    expect(el.textContent).not.toContain('Sem conexão');
  });

  it('não faz requisição para nenhum host além de API_BASE', () => {
    const el = montar();
    responder(resposta(CODIGO_1, 2));
    avancar(2_000);
    responder(resposta(CODIGO_2, 30));

    const outras = http.match((req) => !req.url.startsWith(`${API_BASE}/`));
    expect(outras).toHaveLength(0);
    // Nem imagem nem link para fora: o token está na URL desta página.
    el.querySelectorAll('img').forEach((img) => expect(img.getAttribute('src')).toMatch(/^\//));
    el.querySelectorAll('a[href]').forEach((a) => expect(a.getAttribute('href')).toMatch(/^\/(?!\/)/));
  });

  it('pede ao navegador para não mandar a URL (com o token) como referer', () => {
    montar();
    responder(resposta(CODIGO_1, 30));
    const meta = document.head.querySelector('meta[name="referrer"]');
    expect(meta?.getAttribute('content')).toBe('no-referrer');
  });

  describe('fora da janela da visita', () => {
    const naoBuscaMais = () => {
      avancar(10 * 60_000);
      mudarVisibilidade('hidden');
      mudarVisibilidade('visible');
      http.expectNone(URL_PASSE);
    };

    it('visita vencida: "Este passe está fora da validade.", sem QR, e não busca mais', () => {
      const el = montar();
      responder({ ...resposta(CODIGO_1, 30), valido_de: '2026-11-14T10:00:00.000Z', valido_ate: '2026-11-14T14:59:00.000Z' });

      expect(el.textContent).toContain('Este passe está fora da validade.');
      expect(desenhado(el)).toBeNull();
      expect(el.querySelector('[data-qr-moldura]')).toBeNull();
      naoBuscaMais();
    });

    it('visita que ainda não começou (mais de 15 min): avisa a partir de quando vale, sem QR, e não busca', () => {
      const el = montar();
      const de = '2026-11-14T15:20:06.000Z'; // agora + 15 min + 1 s
      responder({ ...resposta(CODIGO_1, 30), valido_de: de, valido_ate: '2026-11-14T22:00:00.000Z' });

      expect(el.textContent).toContain('Este passe ainda não começou a valer.');
      expect(el.textContent).toContain(`Válido a partir de ${formatDate(de, "dd/MM 'às' HH:mm", 'en-US')}`);
      expect(desenhado(el)).toBeNull();
      avancar(60_000);
      mudarVisibilidade('hidden');
      mudarVisibilidade('visible');
      http.expectNone(URL_PASSE);
    });

    it('a menos de 15 min do início o QR já aparece', () => {
      const el = montar();
      responder({ ...resposta(CODIGO_1, 30), valido_de: '2026-11-14T15:14:00.000Z' });
      expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));
      expect(el.textContent).not.toContain('ainda não começou');
    });

    it('chegada a 15 min do início: a página volta a buscar e mostra o QR', () => {
      const el = montar();
      responder({ ...resposta(CODIGO_1, 30), valido_de: '2026-11-14T15:20:05.000Z' });
      // 15:00:05 + 15 min = 15:15:05 → faltam 5 min para começar a valer.
      expect(el.textContent).toContain('ainda não começou');
      avancar(5 * 60_000 - 1);
      http.expectNone(URL_PASSE);
      avancar(1);
      responder({ ...resposta(CODIGO_2, 30), valido_de: '2026-11-14T15:20:05.000Z' });
      expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_2));
    });

    it('a visita vence com a página aberta: o QR some e a busca para', () => {
      const el = montar();
      responder({ ...resposta(CODIGO_1, 10), valido_ate: '2026-11-14T15:00:08.000Z' });
      expect(desenhado(el)).toBe(caminhoEsperado(CODIGO_1));

      avancar(4_000);
      expect(el.textContent).toContain('Este passe está fora da validade.');
      expect(desenhado(el)).toBeNull();
      naoBuscaMais();
    });
  });

  it('para de buscar ao sair da página', () => {
    montar();
    responder(resposta(CODIGO_1, 5));
    fixture.destroy();
    jest.advanceTimersByTime(60_000);
    mudarVisibilidade('hidden');
    mudarVisibilidade('visible');
    http.expectNone(URL_PASSE);
  });
});

describe('PassePageComponent — rotas públicas', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function navegar(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(appRoutes),
        { provide: ThemeService, useValue: { isLight: signal(false) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const http = TestBed.inject(HttpTestingController);
    const component = await harness.navigateByUrl(url, PassePageComponent);
    return { component, http };
  }

  beforeEach(() => sessionStorage.clear());

  it('abre o passe pela raiz com #passe= (o link gerado; o fragmento não vai ao servidor)', async () => {
    const { component, http } = await navegar(`/#passe=${TOKEN}`);
    const req = http.expectOne(URL_PASSE);
    expect(req.request.body).toEqual({ token: TOKEN });
    req.flush(resposta(CODIGO_1, 30));
    expect(component).toBeInstanceOf(PassePageComponent);
  });

  it('a raiz com #passe (token já tirado da barra) continua abrindo o passe da aba', async () => {
    sessionStorage.setItem('prestare_passe_token', TOKEN);
    const { component, http } = await navegar('/#passe');
    expect(http.expectOne(URL_PASSE).request.body).toEqual({ token: TOKEN });
    expect(component).toBeInstanceOf(PassePageComponent);
  });

  it('abre o passe pela raiz com ?passe= (links antigos)', async () => {
    const { component, http } = await navegar(`/?passe=${TOKEN}`);
    http.expectOne(URL_PASSE).flush(resposta(CODIGO_1, 30));
    expect(component).toBeInstanceOf(PassePageComponent);
  });

  it('abre o passe por /passe/:token', async () => {
    const { component, http } = await navegar(`/passe/${TOKEN}`);
    http.expectOne(URL_PASSE).flush(resposta(CODIGO_1, 30));
    expect(component).toBeInstanceOf(PassePageComponent);
  });
});
