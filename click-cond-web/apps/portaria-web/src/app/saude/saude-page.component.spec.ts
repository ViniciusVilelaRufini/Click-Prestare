import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { SaudePageComponent, TEXTO_ITEM_RESOLVIDO, TEXTO_NAO_VERIFICADO, TEXTO_VARREDURA_DESLIGADA, quandoBrasilia } from './saude-page.component';
import { PainelSaude, SaudeService } from './saude.service';
import { AjudaService } from '../ajuda/ajuda.service';
import { ToastService } from '../shared/toast.service';

const item = (tipo: any, id: number, acao: 'aplicar' | 'conversar' = 'aplicar') => ({
  chave: `${tipo}:morador:${id}`, tipo, titulo: `Morador ${id} — 101`, texto: 'O rosto deu erro no facial.',
  desde: '2026-12-16T10:05:00.000Z', alvo: { tipo: 'morador', id }, ficha: 'pessoa', acao,
});

const painelBase = (): PainelSaude => ({
  geradoEm: '2026-12-16T12:00:00.000Z',
  ultimaVarreduraEm: '2026-12-16T07:30:00.000Z',
  varreduraLigada: true,
  grupos: [
    { tipo: 'rosto_erro', titulo: 'Rosto com erro no facial', total: 2, itens: [item('rosto_erro', 7), item('rosto_erro', 8)] },
    { tipo: 'pin_erro', titulo: 'PIN com problema no facial', total: 0, itens: [], naoVerificado: true },
  ],
});

async function estabilizar(fixture: any) {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    await fixture.whenStable();
    fixture.detectChanges();
  }
}

function montar(painel: PainelSaude = painelBase()) {
  const saude = {
    painel: jest.fn(() => of(painel)),
    resolver: jest.fn(),
    abrirConversaDiagnostico: jest.fn(() => of({ id_conversa: 1 })),
  };
  const ajuda = { carregar: jest.fn(async () => undefined), abrir: jest.fn(async () => undefined) };
  const toast = { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() };
  TestBed.configureTestingModule({
    imports: [SaudePageComponent],
    providers: [
      provideRouter([]),
      { provide: SaudeService, useValue: saude },
      { provide: AjudaService, useValue: ajuda },
      { provide: ToastService, useValue: toast },
    ],
  });
  const fixture = TestBed.createComponent(SaudePageComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const botoes = () => Array.from(el.querySelectorAll<HTMLButtonElement>('[data-teste="saude-resolver"]'));
  return { fixture, el, saude, ajuda, toast, botoes };
}

describe('SaudePageComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  it('renderiza grupos e naoVerificado, com a última conferência das fotos', async () => {
    const { fixture, el } = montar();
    await estabilizar(fixture);
    const texto = el.textContent ?? '';
    expect(texto).toContain('Rosto com erro no facial');
    expect(texto).toContain('Morador 7 — 101');
    expect(texto).toContain('O rosto deu erro no facial.');
    expect(texto).toContain('Desde 16/12 às 07:05');
    expect(texto).toContain('PIN com problema no facial');
    expect(texto).toContain(TEXTO_NAO_VERIFICADO);
    expect(el.querySelector('[data-teste="saude-fotos"]')?.textContent).toContain('Fotos conferidas pela última vez em 16/12 às 04:30');
    expect(el.querySelectorAll('[data-grupo="pin_erro"] [data-teste="saude-resolver"]').length).toBe(0);
  });

  it('sem conferência: "Fotos ainda não conferidas"; varredura desligada: o aviso do síndico', async () => {
    const a = montar({ ...painelBase(), ultimaVarreduraEm: null });
    await estabilizar(a.fixture);
    expect(a.el.textContent).toContain('Fotos ainda não conferidas');
    TestBed.resetTestingModule();
    const b = montar({ ...painelBase(), varreduraLigada: false });
    await estabilizar(b.fixture);
    expect(b.el.querySelector('[data-teste="saude-varredura-desligada"]')?.textContent).toContain(TEXTO_VARREDURA_DESLIGADA);
    expect(b.el.querySelector('[data-teste="saude-fotos"]')).toBeNull();
  });

  it('Resolver aplicada mostra toast e recarrega', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(of({ acao: 'aplicada', ok: true, texto: 'Rosto enviado de novo ao facial.', idExecucao: 'a'.repeat(32) }));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.saude.resolver).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'rosto_erro', alvo: { tipo: 'morador', id: 7 } }));
    expect(m.toast.success).toHaveBeenCalledWith('Rosto enviado de novo ao facial.', expect.any(Number));
    expect(m.saude.painel).toHaveBeenCalledTimes(2);
    expect(m.saude.abrirConversaDiagnostico).not.toHaveBeenCalled();
  });

  // Revisão final: com ok:false o texto pode trazer o erro bruto do aparelho; o porteiro vê uma frase fixa.
  it('Resolver aplicada com falha mostra a frase fixa, nunca o texto da API', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(of({ acao: 'aplicada', ok: false, texto: 'ECONNRESET 192.168.0.20:37777 cgi-bin/faceInfo', idExecucao: 'a'.repeat(32) }));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.error).toHaveBeenCalledWith('Não deu certo agora. Tente de novo ou peça ajuda no botão Ajuda.', expect.any(Number));
    expect(JSON.stringify(m.toast.error.mock.calls)).not.toMatch(/ECONNRESET|192\.168/);
  });

  it('Resolver chat chama o POST da conversa e abre o painel de ajuda', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(of({ acao: 'chat', idExecucao: 'b'.repeat(32), rotulo: 'Morador 7 — 101' }));
    m.botoes()[1].click();
    await estabilizar(m.fixture);
    expect(m.saude.abrirConversaDiagnostico).toHaveBeenCalledWith('b'.repeat(32));
    expect(m.ajuda.carregar).toHaveBeenCalled();
    expect(m.ajuda.abrir).toHaveBeenCalled();
    expect(m.ajuda.carregar.mock.invocationCallOrder[0]).toBeGreaterThan(m.saude.abrirConversaDiagnostico.mock.invocationCallOrder[0]);
  });

  it('404 vira toast "Esse item já foi resolvido" e recarrega', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { message: 'Esse item já foi resolvido.' } })));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.info).toHaveBeenCalledWith(TEXTO_ITEM_RESOLVIDO, expect.any(Number));
    expect(m.saude.painel).toHaveBeenCalledTimes(2);
    expect(m.ajuda.abrir).not.toHaveBeenCalled();
  });

  it('404 ao abrir a conversa e 429 mostram frase fixa, nunca a message crua da API', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(of({ acao: 'chat', idExecucao: 'b'.repeat(32), rotulo: 'x' }));
    m.saude.abrirConversaDiagnostico.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 404, error: { message: 'Execução 123 do condomínio 9 não existe' } })));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.error).toHaveBeenCalledWith('Esse item já foi resolvido', expect.any(Number));
    m.toast.error.mockClear();
    m.saude.resolver.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 429, error: { message: 'ThrottlerException: 10 por 60000 ms' } })));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.error).toHaveBeenCalledWith('Muitas tentativas. Espere um pouco e tente de novo.', expect.any(Number));
    expect(JSON.stringify(m.toast.error.mock.calls)).not.toMatch(/Throttler|Execução 123/);
  });

  it('falha ao abrir a conversa não abre o painel e avisa', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.resolver.mockReturnValue(of({ acao: 'chat', idExecucao: 'b'.repeat(32), rotulo: 'x' }));
    m.saude.abrirConversaDiagnostico.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.error).toHaveBeenCalledWith('Não consegui abrir a conversa com o diagnóstico. Tente de novo.', expect.any(Number));
    expect(m.ajuda.abrir).not.toHaveBeenCalled();
  });

  it('clique duplo não manda duas vezes (e os botões ficam desabilitados enquanto roda)', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    const resposta = new Subject<any>();
    m.saude.resolver.mockReturnValue(resposta);
    m.botoes()[0].click();
    m.botoes()[0].click();
    m.botoes()[1].click();
    m.fixture.detectChanges();
    expect(m.saude.resolver).toHaveBeenCalledTimes(1);
    expect(m.botoes().every((b) => b.disabled)).toBe(true);
    expect(m.botoes()[0].textContent).toContain('Resolvendo…');
    resposta.next({ acao: 'aplicada', ok: true, texto: 'ok', idExecucao: 'a'.repeat(32) });
    resposta.complete();
    await estabilizar(m.fixture);
    expect(m.botoes().some((b) => b.disabled)).toBe(false);
  });

  it('atualiza a cada 60 s e ao voltar o foco da aba', async () => {
    jest.useFakeTimers();
    const m = montar();
    await Promise.resolve();
    await Promise.resolve();
    expect(m.saude.painel).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60_000);
    await Promise.resolve();
    expect(m.saude.painel).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    expect(m.saude.painel).toHaveBeenCalledTimes(3);
    m.fixture.destroy();
    jest.advanceTimersByTime(120_000);
    expect(m.saude.painel).toHaveBeenCalledTimes(3);
  });

  it('quandoBrasilia: DD/MM às HH:MM no horário de Brasília', () => {
    expect(quandoBrasilia('2026-12-16T03:07:00.000Z')).toBe('16/12 às 00:07');
    expect(quandoBrasilia(null)).toBe('');
    expect(quandoBrasilia('lixo')).toBe('');
  });
});
