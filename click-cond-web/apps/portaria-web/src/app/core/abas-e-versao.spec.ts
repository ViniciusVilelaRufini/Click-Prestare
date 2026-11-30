import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { AvisosConsoleComponent } from '../shared/avisos-console.component';
import { AbasConsoleService } from './abas-console.service';
import { INTERVALO_VERSAO_MS, pacotePrincipal, VersaoNovaService } from './versao-nova.service';

/** Canal falso: entrega a mensagem a todas as outras instâncias do mesmo nome, de forma síncrona. */
class CanalFalso {
  static todos: CanalFalso[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  constructor(public nome: string) {
    CanalFalso.todos.push(this);
  }
  postMessage(data: unknown) {
    for (const c of CanalFalso.todos) if (c !== this && c.nome === this.nome) c.onmessage?.({ data });
  }
  close() {
    CanalFalso.todos = CanalFalso.todos.filter((c) => c !== this);
  }
}

describe('AbasConsoleService — outra aba do console', () => {
  beforeEach(() => {
    CanalFalso.todos = [];
    (globalThis as any).BroadcastChannel = CanalFalso;
  });
  afterEach(() => {
    delete (globalThis as any).BroadcastChannel;
    TestBed.resetTestingModule();
  });

  const novaAba = () => TestBed.runInInjectionContext(() => new AbasConsoleService());

  it('usa o canal "prestare-console" e avisa as duas abas quando a segunda abre', () => {
    const a = novaAba();
    const b = novaAba();
    a.iniciar();
    expect(a.outraAba()).toBe(false); // sozinha
    b.iniciar();
    expect(CanalFalso.todos.every((c) => c.nome === 'prestare-console')).toBe(true);
    expect(a.outraAba()).toBe(true);
    expect(b.outraAba()).toBe(true); // a resposta "aqui" da primeira
  });

  it('quando a outra aba fecha, o aviso some', () => {
    const a = novaAba();
    const b = novaAba();
    a.iniciar();
    b.iniciar();
    b.parar();
    expect(a.outraAba()).toBe(false);
  });

  it('navegador sem BroadcastChannel: nunca avisa e não quebra', () => {
    delete (globalThis as any).BroadcastChannel;
    const a = novaAba();
    expect(() => a.iniciar()).not.toThrow();
    expect(a.outraAba()).toBe(false);
  });
});

describe('VersaoNovaService — versão nova disponível', () => {
  const html = (main: string) => `<html><script src="${main}" type="module"></script></html>`;

  function servir(...respostas: string[]) {
    const fila = [...respostas];
    const fetchFalso = jest.fn().mockImplementation(async () => ({ ok: true, text: async () => fila.shift() ?? '' }));
    (globalThis as any).fetch = fetchFalso;
    return fetchFalso;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    document.head.innerHTML = '<script src="main-AAA111.js"></script>';
  });
  afterEach(() => {
    jest.useRealTimers();
    document.head.innerHTML = '';
    delete (globalThis as any).fetch;
  });

  it('extrai o main-*.js do HTML', () => {
    expect(pacotePrincipal(html('main-ZX81_a.js'))).toBe('main-ZX81_a.js');
    expect(pacotePrincipal('<html>sem pacote</html>')).toBeNull();
  });

  it('a cada 5 minutos busca /index.html sem cache e compara o main-*.js', async () => {
    const fetchFalso = servir(html('main-AAA111.js'), html('main-BBB222.js'));
    const v = new VersaoNovaService();
    v.iniciar();
    expect(INTERVALO_VERSAO_MS).toBe(5 * 60_000);

    await jest.advanceTimersByTimeAsync(INTERVALO_VERSAO_MS);
    expect(fetchFalso).toHaveBeenCalledWith('/index.html', { cache: 'no-store' });
    expect(v.disponivel()).toBe(false); // mesmo hash que o carregado

    await jest.advanceTimersByTimeAsync(INTERVALO_VERSAO_MS);
    expect(v.disponivel()).toBe(true); // hash mudou
    v.parar();
  });

  it('erro de rede não acusa versão nova', async () => {
    (globalThis as any).fetch = jest.fn().mockRejectedValue(new Error('offline'));
    const v = new VersaoNovaService();
    v.iniciar();
    await jest.advanceTimersByTimeAsync(INTERVALO_VERSAO_MS);
    expect(v.disponivel()).toBe(false);
    v.parar();
  });
});

describe('AvisosConsoleComponent — faixas', () => {
  const logado = signal(true);

  function montar() {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { isLoggedIn: logado } },
        { provide: VersaoNovaService, useValue: { disponivel: signal(false), iniciar: jest.fn(), parar: jest.fn(), recarregar: jest.fn() } },
        { provide: AbasConsoleService, useValue: { outraAba: signal(false), iniciar: jest.fn(), parar: jest.fn() } },
      ],
    });
    const f = TestBed.createComponent(AvisosConsoleComponent);
    f.detectChanges();
    return {
      f,
      versao: TestBed.inject(VersaoNovaService) as any,
      abas: TestBed.inject(AbasConsoleService) as any,
      texto: () => (f.nativeElement as HTMLElement).textContent ?? '',
    };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('versão nova: "Nova versão disponível — Recarregar"', () => {
    const { f, versao, texto } = montar();
    expect(texto()).not.toContain('Nova versão disponível');
    versao.disponivel.set(true);
    f.detectChanges();
    expect(texto()).toContain('Nova versão disponível');
    const botao = (f.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    expect(botao.textContent).toContain('Recarregar');
    botao.click();
    expect(versao.recarregar).toHaveBeenCalled();
  });

  it('M2: a conferência de versão só roda com sessão aberta (páginas públicas ficam de fora)', () => {
    logado.set(false);
    const { versao } = montar();
    expect(versao.iniciar).not.toHaveBeenCalled();
    logado.set(true);
    TestBed.tick();
    expect(versao.iniciar).toHaveBeenCalled();
  });

  it('outra aba: "O console está aberto em outra aba" (só com sessão aberta)', () => {
    const { f, abas, texto } = montar();
    abas.outraAba.set(true);
    f.detectChanges();
    expect(texto()).toContain('O console está aberto em outra aba');
    logado.set(false);
    f.detectChanges();
    expect(texto()).not.toContain('O console está aberto em outra aba');
    logado.set(true);
  });
});
