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

const varios = (tipo: any, de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => item(tipo, de + i, 'conversar'));

const painelBase = (): PainelSaude => ({
  geradoEm: '2026-12-16T12:00:00.000Z',
  ultimaVarreduraEm: '2026-12-16T07:30:00.000Z',
  varreduraLigada: true,
  grupos: [
    { tipo: 'rosto_erro', titulo: 'Rosto com erro no facial', total: 2, itens: [item('rosto_erro', 7), item('rosto_erro', 8)] },
    { tipo: 'pin_erro', titulo: 'PIN com problema no facial', total: 0, itens: [], naoVerificado: true },
    { tipo: 'aguardando_aceite', titulo: 'Aguardando o aceite da biometria no app', total: 25, itens: varios('aguardando_aceite', 1, 25) },
    { tipo: 'sem_app', titulo: 'Moradores sem o app no celular', total: 62, itens: varios('sem_app', 1, 50) },
  ],
});

const linha = (el: HTMLElement, tipo: string) => el.querySelector<HTMLButtonElement>(`[data-grupo="${tipo}"] [data-teste="saude-grupo-abrir"]`);
const itensDe = (el: HTMLElement, tipo: string) => el.querySelectorAll(`[data-grupo="${tipo}"] [data-item]`).length;
async function abrir(m: { el: HTMLElement; fixture: any }, tipo: string) {
  linha(m.el, tipo)!.click();
  await estabilizar(m.fixture);
}
function digitar(el: HTMLElement, texto: string) {
  const input = el.querySelector<HTMLInputElement>('[data-teste="saude-busca"]')!;
  input.value = texto;
  input.dispatchEvent(new Event('input'));
}

/** Sem `whenStable` (ele espera timers e trava com os timers falsos): só microtarefas e detecção. */
async function estabilizar(fixture: any) {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
    fixture.detectChanges();
  }
}

function montar(painel: PainelSaude = painelBase()) {
  const saude = {
    painel: jest.fn(() => of(painel)),
    consultar: jest.fn((_q: any) => of({ ...painel, grupos: [] } as PainelSaude)),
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
    const m = montar();
    const { fixture, el } = m;
    await estabilizar(fixture);
    await abrir(m, 'rosto_erro');
    const texto = el.textContent ?? '';
    expect(texto).toContain('Rosto com erro no facial');
    expect(texto).toContain('Morador 7 — 101');
    expect(texto).toContain('O rosto deu erro no facial.');
    expect(texto).toContain('Desde 16/12 às 07:05');
    expect(texto).toContain('PIN com problema no facial');
    expect(texto).toContain(TEXTO_NAO_VERIFICADO);
    expect(el.querySelector('[data-teste="saude-fotos"]')?.textContent).toContain('Fotos conferidas pela última vez em 16/12 às 04:30');
    expect(el.querySelectorAll('[data-grupo="pin_erro"] [data-teste="saude-resolver"]').length).toBe(0);
    expect(el.querySelector('[data-grupo="pin_erro"]')?.textContent).not.toMatch(/\b0\b/);
  });

  it('índice: grupos fechados por padrão, separados em "Precisa de ação" e "Pendências dos moradores"', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    const acao = m.el.querySelector('[data-secao="acao"]')!;
    const pend = m.el.querySelector('[data-secao="pendencias"]')!;
    expect(acao.textContent).toContain('Precisa de ação');
    expect(pend.textContent).toContain('Pendências dos moradores');
    expect(pend.textContent).toContain('Dependem do morador: aceitar a biometria ou instalar o app.');
    expect(Array.from(acao.querySelectorAll('[data-grupo]')).map((g) => g.getAttribute('data-grupo'))).toEqual(['rosto_erro', 'pin_erro']);
    expect(Array.from(pend.querySelectorAll('[data-grupo]')).map((g) => g.getAttribute('data-grupo'))).toEqual(['aguardando_aceite', 'sem_app']);
    expect(m.el.querySelectorAll('[data-item]').length).toBe(0);
    expect(linha(m.el, 'sem_app')!.textContent).toContain('62');
    expect(linha(m.el, 'sem_app')!.getAttribute('aria-expanded')).toBe('false');
    expect(acao.querySelector('[data-grupo="rosto_erro"] .ps-dot-danger')).not.toBeNull();
    expect(pend.querySelector('.ps-dot-danger')).toBeNull();
  });

  it('abrir um grupo mostra 10 itens; "Mostrar mais" soma 10; abrir outro fecha o primeiro', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    await abrir(m, 'aguardando_aceite');
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(10);
    expect(linha(m.el, 'aguardando_aceite')!.getAttribute('aria-expanded')).toBe('true');
    const mais = () => m.el.querySelector<HTMLButtonElement>('[data-grupo="aguardando_aceite"] [data-teste="saude-mais"]');
    expect(mais()!.textContent).toContain('faltam 15');
    mais()!.click();
    await estabilizar(m.fixture);
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(20);
    mais()!.click();
    await estabilizar(m.fixture);
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(25);
    expect(mais()).toBeNull();
    expect(m.saude.consultar).not.toHaveBeenCalled();
    await abrir(m, 'rosto_erro');
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(0);
    expect(itensDe(m.el, 'rosto_erro')).toBe(2);
    await abrir(m, 'rosto_erro');
    expect(m.el.querySelectorAll('[data-item]').length).toBe(0);
  });

  it('acabou o que veio no painel (50): busca o resto na API com tipo + desde', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.consultar.mockImplementation(() => of({ ...painelBase(), grupos: [
      { tipo: 'sem_app', titulo: 'Moradores sem o app no celular', total: 62, itens: varios('sem_app', 51, 62) },
    ] }));
    await abrir(m, 'sem_app');
    const mais = () => m.el.querySelector<HTMLButtonElement>('[data-grupo="sem_app"] [data-teste="saude-mais"]');
    for (let i = 0; i < 4; i++) {
      mais()!.click();
      await estabilizar(m.fixture);
    }
    expect(itensDe(m.el, 'sem_app')).toBe(50);
    expect(m.saude.consultar).not.toHaveBeenCalled();
    mais()!.click();
    await estabilizar(m.fixture);
    expect(m.saude.consultar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'sem_app', desde: 50 }));
    expect(itensDe(m.el, 'sem_app')).toBe(60);
    mais()!.click();
    await estabilizar(m.fixture);
    expect(itensDe(m.el, 'sem_app')).toBe(62);
    expect(mais()).toBeNull();
    expect(m.saude.consultar).toHaveBeenCalledTimes(1);
  });

  it('busca: debounce de 300 ms, chama a API com busca e mostra os resultados abertos; "Limpar busca" volta ao índice', async () => {
    jest.useFakeTimers();
    const m = montar();
    await estabilizar(m.fixture);
    m.saude.consultar.mockImplementation(() => of({ ...painelBase(), grupos: [
      { tipo: 'sem_app', titulo: 'Moradores sem o app no celular', total: 1, itens: [item('sem_app', 6)] },
    ] }));
    digitar(m.el, 'a');
    jest.advanceTimersByTime(400);
    expect(m.saude.consultar).not.toHaveBeenCalled();
    digitar(m.el, 'a1');
    jest.advanceTimersByTime(200);
    digitar(m.el, 'a106');
    jest.advanceTimersByTime(299);
    expect(m.saude.consultar).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(m.saude.consultar).toHaveBeenCalledTimes(1);
    expect(m.saude.consultar).toHaveBeenCalledWith({ busca: 'a106' });
    await estabilizar(m.fixture);
    const res = m.el.querySelector('[data-teste="saude-resultados"]')!;
    expect(res).not.toBeNull();
    expect(res.querySelectorAll('[data-item]').length).toBe(1);
    expect(res.textContent).toContain('Moradores sem o app no celular');
    expect(m.el.querySelector('[data-secao="acao"]')).toBeNull();
    m.el.querySelector<HTMLButtonElement>('[data-teste="saude-limpar-busca"]')!.click();
    await estabilizar(m.fixture);
    expect(m.el.querySelector('[data-teste="saude-resultados"]')).toBeNull();
    expect(m.el.querySelector('[data-secao="acao"]')).not.toBeNull();
    expect(m.el.querySelector<HTMLInputElement>('[data-teste="saude-busca"]')!.value).toBe('');
  });

  it('busca sem resultado avisa', async () => {
    jest.useFakeTimers();
    const m = montar();
    await estabilizar(m.fixture);
    digitar(m.el, 'ninguem');
    jest.advanceTimersByTime(300);
    await estabilizar(m.fixture);
    expect(m.el.querySelector('[data-teste="saude-sem-resultado"]')?.textContent).toContain('ninguem');
  });

  it('o refresh mantém o grupo aberto, os itens mostrados e a busca', async () => {
    jest.useFakeTimers();
    const m = montar();
    await estabilizar(m.fixture);
    await abrir(m, 'aguardando_aceite');
    m.el.querySelector<HTMLButtonElement>('[data-grupo="aguardando_aceite"] [data-teste="saude-mais"]')!.click();
    await estabilizar(m.fixture);
    jest.advanceTimersByTime(60_000);
    await estabilizar(m.fixture);
    expect(m.saude.painel).toHaveBeenCalledTimes(2);
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(20);
    window.dispatchEvent(new Event('focus'));
    await estabilizar(m.fixture);
    expect(itensDe(m.el, 'aguardando_aceite')).toBe(20);

    m.saude.consultar.mockImplementation(() => of({ ...painelBase(), grupos: [
      { tipo: 'sem_app', titulo: 'Moradores sem o app no celular', total: 1, itens: [item('sem_app', 6)] },
    ] }));
    digitar(m.el, 'a106');
    jest.advanceTimersByTime(300);
    await estabilizar(m.fixture);
    jest.advanceTimersByTime(60_000);
    await estabilizar(m.fixture);
    expect(m.saude.consultar).toHaveBeenCalledTimes(2);
    expect(m.saude.consultar).toHaveBeenLastCalledWith({ busca: 'a106' });
    expect(m.el.querySelector('[data-teste="saude-resultados"] [data-item]')).not.toBeNull();
    expect(m.el.querySelector<HTMLInputElement>('[data-teste="saude-busca"]')!.value).toBe('a106');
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
    await abrir(m, 'rosto_erro');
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
    await abrir(m, 'rosto_erro');
    m.saude.resolver.mockReturnValue(of({ acao: 'aplicada', ok: false, texto: 'ECONNRESET 192.168.0.20:37777 cgi-bin/faceInfo', idExecucao: 'a'.repeat(32) }));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.toast.error).toHaveBeenCalledWith('Não deu certo agora. Tente de novo ou peça ajuda no botão Ajuda.', expect.any(Number));
    expect(JSON.stringify(m.toast.error.mock.calls)).not.toMatch(/ECONNRESET|192\.168/);
  });

  it('Resolver chat chama o POST da conversa e abre o painel de ajuda', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    await abrir(m, 'rosto_erro');
    m.saude.resolver.mockReturnValue(of({ acao: 'chat', idExecucao: 'b'.repeat(32), rotulo: 'Morador 7 — 101' }));
    m.botoes()[1].click();
    await estabilizar(m.fixture);
    expect(m.saude.abrirConversaDiagnostico).toHaveBeenCalledWith('b'.repeat(32));
    expect(m.ajuda.carregar).toHaveBeenCalled();
    expect(m.ajuda.abrir).toHaveBeenCalled();
    expect(m.ajuda.carregar.mock.invocationCallOrder[0]).toBeGreaterThan(m.saude.abrirConversaDiagnostico.mock.invocationCallOrder[0]);
  });

  it('grupos rosto_duplicado e rosto_trocado aparecem em "Precisa de ação" (não em Pendências), com o título vindo da API', async () => {
    const base = painelBase();
    const m = montar({
      ...base,
      grupos: [
        { tipo: 'rosto_duplicado', titulo: 'Possível cadastro duplicado', total: 1, itens: [item('rosto_duplicado', 5, 'conversar')] },
        { tipo: 'rosto_trocado', titulo: 'Foto que parece de outra pessoa', total: 1, itens: [item('rosto_trocado', 6, 'conversar')] },
        ...base.grupos,
      ],
    });
    await estabilizar(m.fixture);
    const acao = m.el.querySelector('[data-secao="acao"]')!;
    const pend = m.el.querySelector('[data-secao="pendencias"]')!;
    const tipos = Array.from(acao.querySelectorAll('[data-grupo]')).map((g) => g.getAttribute('data-grupo'));
    expect(tipos).toEqual(expect.arrayContaining(['rosto_duplicado', 'rosto_trocado']));
    expect(pend.querySelector('[data-grupo="rosto_duplicado"]')).toBeNull();
    expect(pend.querySelector('[data-grupo="rosto_trocado"]')).toBeNull();
    expect(acao.textContent).toContain('Possível cadastro duplicado');
    expect(acao.textContent).toContain('Foto que parece de outra pessoa');
  });

  it('Resolver de item rosto_duplicado abre o "Pedir ajuda" com o diagnóstico (resposta chat)', async () => {
    const m = montar({
      ...painelBase(),
      grupos: [{ tipo: 'rosto_duplicado', titulo: 'Possível cadastro duplicado', total: 1, itens: [item('rosto_duplicado', 5, 'conversar')] }],
    });
    await estabilizar(m.fixture);
    await abrir(m, 'rosto_duplicado');
    m.saude.resolver.mockReturnValue(of({ acao: 'chat', idExecucao: 'c'.repeat(32), rotulo: 'Morador 5 — 101' }));
    m.botoes()[0].click();
    await estabilizar(m.fixture);
    expect(m.saude.abrirConversaDiagnostico).toHaveBeenCalledWith('c'.repeat(32));
    expect(m.ajuda.abrir).toHaveBeenCalled();
  });

  it('textoParaQue menciona "possível cadastro duplicado"', () => {
    const m = montar();
    expect(m.fixture.componentInstance.textoParaQue).toContain('possível cadastro duplicado');
  });

  it('404 vira toast "Esse item já foi resolvido" e recarrega', async () => {
    const m = montar();
    await estabilizar(m.fixture);
    await abrir(m, 'rosto_erro');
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
    await abrir(m, 'rosto_erro');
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
    await abrir(m, 'rosto_erro');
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
    await abrir(m, 'rosto_erro');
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
