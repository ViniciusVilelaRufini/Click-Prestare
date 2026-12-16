import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TelaApi } from './tela-api.service';
import { TelaSocketService } from './tela-socket.service';
import {
  DECODIFICAR_QUADRO_PC, DUPLO_MS, MOVER_MS, PEDIR_COMPLETO_MS, ROLAR_MS, TEXTO_MS, TEXTO_PC_AGUARDANDO, TEXTO_PC_BLOQUEADA,
  TEXTO_PC_CONECTANDO, TEXTO_PORTEIRO_USANDO, USANDO_MS, VisorPcComponent,
} from './visor-pc.component';
import type { SessaoTela } from './tela.models';

const SESSAO: SessaoTela = {
  id: 7, id_condominio: 3, forma: 'pc', origem: 'prestare', id_conversa: null,
  alvo_tipo: 'funcionario_portaria', alvo_id: null, alvo_nome: 'PORTARIA-01 (porteiro)', alvo_socket: 'pc:portaria-01:1',
  operador_id: 1, operador_nome: 'Ana', status: 'ativa', controle: false,
  criada_em: '2026-12-16T12:00:00.000Z', inicio: '2026-12-16T12:00:00.000Z', teto_em: '2026-12-16T13:00:00.000Z',
  fim: null, encerrada_por: null, motivo_fim: null,
};

const meta = (extra: object = {}) => ({ sid: 7, seq: 1, x: 0, y: 0, w: 1280, h: 720, larg: 1280, alt: 720, completo: true, ...extra });

describe('VisorPcComponent', () => {
  let api: Record<string, jest.Mock>;
  let socket: { entrar: jest.Mock; sair: jest.Mock; comandoPc: jest.Mock; on: jest.Mock };
  let ouvintes: Record<string, (...a: any[]) => void>;
  let ctx: { drawImage: jest.Mock };
  let visivel: DocumentVisibilityState;
  let retangulo: { left: number; top: number; width: number; height: number };

  const flush = () => jest.advanceTimersByTimeAsync(0);

  async function render(opcoes: { sessao?: SessaoTela; entrada?: object; controleFalha?: boolean } = {}) {
    const sessao = opcoes.sessao ?? SESSAO;
    ouvintes = {};
    api = {
      sinal: jest.fn(() => of({ ok: true, teto_em: SESSAO.teto_em })),
      controle: jest.fn((_sid: number, ligado: boolean) =>
        opcoes.controleFalha ? throwError(() => ({ status: 409 })) : of({ ...SESSAO, controle: ligado })),
      continuar: jest.fn(() => of({ ...SESSAO, teto_em: '2026-12-16T14:00:00.000Z' })),
      encerrar: jest.fn(() => of({ ...SESSAO, status: 'encerrada' })),
    };
    socket = {
      entrar: jest.fn(async () => opcoes.entrada ?? { ok: true, estado: { sid: 7, status: 'ativa', controle: false, operadora: 'Ana', pc: 'conectado' } }),
      sair: jest.fn(),
      comandoPc: jest.fn(async () => ({ ok: true })),
      on: jest.fn((ev: string, cb: (...a: any[]) => void) => {
        ouvintes[ev] = cb;
        return () => delete ouvintes[ev];
      }),
    };
    ctx = { drawImage: jest.fn() };
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as any);
    jest.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ ...retangulo, right: retangulo.left + retangulo.width, bottom: retangulo.top + retangulo.height, x: retangulo.left, y: retangulo.top, toJSON: () => ({}) }) as DOMRect,
    );
    TestBed.configureTestingModule({
      imports: [VisorPcComponent],
      providers: [
        { provide: TelaApi, useValue: api },
        { provide: TelaSocketService, useValue: socket },
        { provide: DECODIFICAR_QUADRO_PC, useValue: async (buf: ArrayBuffer) => ({ buf, close: jest.fn() }) },
      ],
    });
    const fixture = TestBed.createComponent(VisorPcComponent);
    fixture.componentRef.setInput('sessao', sessao);
    const fechou = jest.fn();
    fixture.componentInstance.fechar.subscribe(fechou);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends Element>(sel: string) => el.querySelector(sel) as T;
    const canvas = () => q<HTMLCanvasElement>('[data-tela-pc]');
    const atualizar = async () => {
      await flush();
      fixture.detectChanges();
    };
    const quadro = async (m: object = meta(), buf: ArrayBuffer = new ArrayBuffer(10)) => {
      ouvintes['tela:quadro'](m, buf);
      await atualizar();
    };
    const mouse = async (tipo: string, init: MouseEventInit = {}) => {
      canvas().dispatchEvent(new MouseEvent(tipo, { bubbles: true, cancelable: true, ...init }));
      await atualizar();
    };
    const tecla = async (tipo: 'keydown' | 'keyup', init: KeyboardEventInit) => {
      const ev = new KeyboardEvent(tipo, { bubbles: true, cancelable: true, ...init });
      canvas().dispatchEvent(ev);
      await atualizar();
      return ev;
    };
    /** Abre com o quadro completo e o controle ligado (o visor liga sozinho). */
    const aoVivo = async () => {
      await quadro();
      expect(api.controle).toHaveBeenCalledWith(7, true);
      await atualizar();
    };
    const comandos = () => socket.comandoPc.mock.calls.map((c) => c[0]);
    return { fixture, el, q, canvas, quadro, mouse, tecla, aoVivo, comandos, atualizar, fechou };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-16T12:05:00.000Z') });
    visivel = 'visible';
    retangulo = { left: 100, top: 50, width: 640, height: 360 };
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visivel });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('entra na sala da sessão; sem quadro completo mostra "Conectando ao computador…"', async () => {
    const { q } = await render();
    expect(socket.entrar).toHaveBeenCalledWith(7);
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_CONECTANDO);
  });

  it('pc aguardando: "Esperando o computador responder (até 90 s)"', async () => {
    const { q } = await render({ entrada: { ok: true, estado: { sid: 7, status: 'ativa', controle: false, operadora: 'Ana', pc: 'aguardando' } } });
    expect(TEXTO_PC_AGUARDANDO).toBe('Esperando o computador responder (até 90 s)');
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_AGUARDANDO);
  });

  it('quadro completo desenha em x,y, dá o tamanho ao canvas e abre já em Controlar (uma vez)', async () => {
    const { canvas, quadro, q } = await render();
    // Retângulo antes do completo: não há base para desenhar.
    await quadro(meta({ completo: false, x: 10, y: 20, w: 5, h: 5 }));
    expect(ctx.drawImage).not.toHaveBeenCalled();
    await quadro();
    expect(canvas().width).toBe(1280);
    expect(canvas().height).toBe(720);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.objectContaining({ close: expect.any(Function) }), 0, 0);
    expect(q('[data-fase]')).toBeNull();
    expect(api.controle).toHaveBeenCalledTimes(1);
    expect(api.controle).toHaveBeenCalledWith(7, true);
    expect(q('[data-modo-controlar]').classList).toContain('is-active');
    await quadro(meta({ completo: false, x: 10, y: 20, w: 5, h: 5 }));
    expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.anything(), 10, 20);
    // Quadro de outra sessão é ignorado.
    await quadro(meta({ sid: 8, x: 3, y: 4 }));
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    await quadro();
    expect(api.controle).toHaveBeenCalledTimes(1);
  });

  it('controle recusado pelo servidor: fica em Ver com o aviso', async () => {
    const { quadro, q } = await render({ controleFalha: true });
    await quadro();
    expect(q('[data-modo-ver]').classList).toContain('is-active');
    expect(q('[data-aviso]').textContent).toContain('o visor ficou em Ver');
  });

  it('modo Ver: clique vira destacar, com x,y de 0 a 1 que não dependem do tamanho do canvas', async () => {
    const { quadro, mouse, comandos, q } = await render({ controleFalha: true });
    await quadro();
    await mouse('click', { clientX: 100 + 320, clientY: 50 + 90, detail: 1 });
    retangulo = { left: 0, top: 0, width: 1280, height: 720 };
    await mouse('click', { clientX: 640, clientY: 180, detail: 1 });
    expect(comandos()).toEqual([
      { sid: 7, tipo: 'destacar', x: 0.5, y: 0.25 },
      { sid: 7, tipo: 'destacar', x: 0.5, y: 0.25 },
    ]);
    expect(q('[data-marca]')).not.toBeNull();
    // No modo Ver, mover e teclado não saem.
    await mouse('mousemove', { clientX: 10, clientY: 10 });
    expect(comandos()).toHaveLength(2);
  });

  it('modo Controlar: clique esquerdo com o rótulo da janela sob o cursor, duplo, direito e mods', async () => {
    const { aoVivo, mouse, comandos, q, atualizar } = await render();
    await aoVivo();
    ouvintes['tela:cursor']({ sid: 7, x: 0.5, y: 0.5, processo: 'chrome.exe', titulo: 'Prestare — Portaria' });
    await atualizar();
    expect(q('[data-janela]').textContent).toContain('chrome.exe — Prestare — Portaria');
    expect(q('[data-cursor-pc]')).not.toBeNull();

    await mouse('click', { clientX: 100, clientY: 50, detail: 1 });
    expect(comandos()).toEqual([]);
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()).toEqual([{ sid: 7, tipo: 'clicar', x: 0, y: 0, botao: 'esquerdo', duplo: false, rotulo: 'chrome.exe — Prestare — Portaria' }]);

    socket.comandoPc.mockClear();
    await mouse('click', { clientX: 740, clientY: 410, detail: 1 });
    await mouse('click', { clientX: 740, clientY: 410, detail: 2 });
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()).toEqual([{ sid: 7, tipo: 'clicar', x: 1, y: 1, botao: 'esquerdo', duplo: true, rotulo: 'chrome.exe — Prestare — Portaria' }]);

    socket.comandoPc.mockClear();
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 230 });
    q('[data-tela-pc]').dispatchEvent(menu);
    await atualizar();
    expect(menu.defaultPrevented).toBe(true);
    expect(comandos()[0]).toMatchObject({ tipo: 'clicar', botao: 'direito', x: 0.5, y: 0.5 });

    socket.comandoPc.mockClear();
    await mouse('click', { clientX: 420, clientY: 230, detail: 1, ctrlKey: true, shiftKey: true });
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()[0]).toMatchObject({ tipo: 'clicar', mods: ['ctrl', 'shift'] });
  });

  it('rótulo do clique vai cortado em 80', async () => {
    const { aoVivo, mouse, comandos } = await render();
    await aoVivo();
    ouvintes['tela:cursor']({ sid: 7, x: 0.1, y: 0.1, processo: 'p'.repeat(60), titulo: 't'.repeat(60) });
    await mouse('click', { clientX: 100, clientY: 50, detail: 1 });
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()[0].rotulo).toHaveLength(80);
  });

  it('Destacar no modo Controlar: o próximo clique destaca', async () => {
    const { aoVivo, mouse, comandos, q, atualizar } = await render();
    await aoVivo();
    (q('[data-destacar]') as HTMLButtonElement).click();
    await atualizar();
    await mouse('click', { clientX: 420, clientY: 230, detail: 1 });
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()).toEqual([{ sid: 7, tipo: 'destacar', x: 0.5, y: 0.5 }]);
  });

  it('passar o mouse sem botão não envia mover (o cursor do porteiro fica com ele)', async () => {
    const { aoVivo, mouse, comandos } = await render();
    await aoVivo();
    for (let i = 0; i < 5; i++) await mouse('mousemove', { clientX: 100 + i * 10, clientY: 50, buttons: 0 });
    jest.advanceTimersByTime(MOVER_MS * 3);
    expect(comandos()).toEqual([]);
  });

  it('arrastar (botão apertado) manda mover, no máximo a cada 100 ms (o último ponto sai no fim da janela)', async () => {
    const { aoVivo, mouse, comandos } = await render();
    await aoVivo();
    for (let i = 0; i < 10; i++) await mouse('mousemove', { clientX: 100 + i * 10, clientY: 50, buttons: 1 });
    expect(comandos().filter((c) => c.tipo === 'mover')).toHaveLength(1);
    jest.advanceTimersByTime(MOVER_MS);
    const movers = comandos().filter((c) => c.tipo === 'mover');
    expect(movers).toHaveLength(2);
    expect(movers[1]).toEqual({ sid: 7, tipo: 'mover', x: 0.1406, y: 0 });
    expect(MOVER_MS).toBeGreaterThanOrEqual(100);
  });

  it('roda vira rolar: positivo = para baixo, agrupado e limitado a −20..20', async () => {
    const { aoVivo, canvas, comandos } = await render();
    await aoVivo();
    const roda = (deltaY: number, deltaMode = 0) => {
      const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, deltaMode, clientX: 420, clientY: 230 });
      canvas().dispatchEvent(ev);
      return ev;
    };
    expect(roda(100).defaultPrevented).toBe(true);
    roda(100);
    jest.advanceTimersByTime(ROLAR_MS);
    expect(comandos()).toEqual([{ sid: 7, tipo: 'rolar', x: 0.5, y: 0.5, delta: 2 }]);
    roda(-3, 1);
    jest.advanceTimersByTime(ROLAR_MS);
    expect(comandos()[1]).toMatchObject({ tipo: 'rolar', delta: -1 });
    roda(100_000);
    jest.advanceTimersByTime(ROLAR_MS);
    expect(comandos()[2]).toMatchObject({ tipo: 'rolar', delta: 20 });
  });

  it('teclado: tecla da lista sai com mods; caractere vai para o buffer de texto; fora da lista não sai', async () => {
    const { aoVivo, tecla, comandos } = await render();
    await aoVivo();
    const enter = await tecla('keydown', { key: 'Enter', code: 'Enter' });
    expect(enter.defaultPrevented).toBe(true);
    await tecla('keydown', { key: 'c', code: 'KeyC', ctrlKey: true });
    await tecla('keydown', { key: 'Tab', code: 'Tab', shiftKey: true });
    await tecla('keydown', { key: '-', code: 'Minus', ctrlKey: true });
    await tecla('keydown', { key: 'Enter', code: 'NumpadEnter' });
    expect(comandos()).toEqual([
      { sid: 7, tipo: 'tecla', tecla: 'Enter' },
      { sid: 7, tipo: 'tecla', tecla: 'KeyC', mods: ['ctrl'] },
      { sid: 7, tipo: 'tecla', tecla: 'Tab', mods: ['shift'] },
      // NumpadEnter vira Enter (Ctrl+- continua fora da lista)
      { sid: 7, tipo: 'tecla', tecla: 'Enter' },
    ]);
  });

  it('modificador sozinho só sai ao soltar sem outra tecla no meio', async () => {
    const { aoVivo, tecla, comandos } = await render();
    await aoVivo();
    await tecla('keydown', { key: 'Alt', code: 'AltLeft', altKey: true });
    expect(comandos()).toEqual([]);
    await tecla('keyup', { key: 'Alt', code: 'AltLeft' });
    expect(comandos()).toEqual([{ sid: 7, tipo: 'tecla', tecla: 'AltLeft' }]);
    await tecla('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    await tecla('keydown', { key: 'v', code: 'KeyV', ctrlKey: true });
    await tecla('keyup', { key: 'Control', code: 'ControlLeft' });
    expect(comandos().slice(1)).toEqual([{ sid: 7, tipo: 'tecla', tecla: 'KeyV', mods: ['ctrl'] }]);
  });

  it('texto agrupa os caracteres por 150 ms e corta em 200', async () => {
    const { aoVivo, tecla, comandos, canvas } = await render();
    await aoVivo();
    for (const c of 'Olá ') await tecla('keydown', { key: c, code: 'KeyX' });
    expect(comandos()).toEqual([]);
    jest.advanceTimersByTime(TEXTO_MS);
    expect(comandos()).toEqual([{ sid: 7, tipo: 'texto', texto: 'Olá ' }]);
    socket.comandoPc.mockClear();
    for (let i = 0; i < 250; i++) canvas().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'a', code: 'KeyA' }));
    expect(comandos()).toEqual([{ sid: 7, tipo: 'texto', texto: 'a'.repeat(200) }]);
    jest.advanceTimersByTime(TEXTO_MS);
    expect(comandos()[1]).toEqual({ sid: 7, tipo: 'texto', texto: 'a'.repeat(50) });
    // Tecla especial manda o texto pendente antes, na ordem.
    socket.comandoPc.mockClear();
    await tecla('keydown', { key: 'x', code: 'KeyX' });
    await tecla('keydown', { key: 'Enter', code: 'Enter' });
    expect(comandos()).toEqual([
      { sid: 7, tipo: 'texto', texto: 'x' },
      { sid: 7, tipo: 'tecla', tecla: 'Enter' },
    ]);
  });

  it('modo Ver não manda teclado', async () => {
    const { quadro, tecla, comandos } = await render({ controleFalha: true });
    await quadro();
    const ev = await tecla('keydown', { key: 'Enter', code: 'Enter' });
    await tecla('keydown', { key: 'a', code: 'KeyA' });
    jest.advanceTimersByTime(TEXTO_MS);
    expect(ev.defaultPrevented).toBe(false);
    expect(comandos()).toEqual([]);
  });

  it('colar e soltar arquivo no canvas não fazem nada', async () => {
    const { aoVivo, canvas, comandos } = await render();
    await aoVivo();
    const colar = new Event('paste', { bubbles: true, cancelable: true });
    canvas().dispatchEvent(colar);
    const soltar = new Event('drop', { bubbles: true, cancelable: true });
    canvas().dispatchEvent(soltar);
    expect(colar.defaultPrevented).toBe(true);
    expect(soltar.defaultPrevented).toBe(true);
    expect(comandos()).toEqual([]);
  });

  it('tela bloqueada: mostra o aviso; desbloqueou, some', async () => {
    const { aoVivo, q, atualizar } = await render();
    await aoVivo();
    ouvintes['tela:pc-estado']({ sid: 7, bloqueada: true });
    await atualizar();
    expect(TEXTO_PC_BLOQUEADA).toBe('Tela bloqueada ou janela de administrador aberta: o suporte não vê nem controla essa tela');
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_BLOQUEADA);
    ouvintes['tela:pc-estado']({ sid: 7, bloqueada: false });
    await atualizar();
    expect(q('[data-fase]')).toBeNull();
  });

  it('tela:estado sem pc mantém o último estado do ajudante', async () => {
    const { aoVivo, q, atualizar } = await render();
    await aoVivo();
    ouvintes['tela:estado']({ sid: 7, status: 'ativa', controle: true, operadora: 'Ana', pc: 'aguardando' });
    await atualizar();
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_AGUARDANDO);
    ouvintes['tela:estado']({ sid: 7, status: 'ativa', controle: false, operadora: 'Ana' });
    await atualizar();
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_AGUARDANDO);
    expect(q('[data-modo-ver]').classList).toContain('is-active');
  });

  it('um quadro recebido troca "aguardando" por "conectado" (aviso preso entre réplicas)', async () => {
    const { aoVivo, q, quadro, atualizar } = await render();
    await aoVivo();
    ouvintes['tela:estado']({ sid: 7, status: 'ativa', controle: true, operadora: 'Ana', pc: 'aguardando' });
    await atualizar();
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_AGUARDANDO);
    await quadro(meta({ seq: 2, completo: false, x: 10, y: 20, w: 5, h: 5 }));
    expect(q('[data-fase]')).toBeNull();
    // Bloqueada não vira conectado por um quadro: só o pc-estado do ajudante solta.
    ouvintes['tela:pc-estado']({ sid: 7, bloqueada: true });
    await quadro(meta({ seq: 3, completo: false, x: 10, y: 20, w: 5, h: 5 }));
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_BLOQUEADA);
  });

  it('porteiro usando o mouse/teclado (pc-estado local): aviso por ~2 s, sem mexer no estado do ajudante', async () => {
    const { aoVivo, q, atualizar } = await render();
    await aoVivo();
    expect(TEXTO_PORTEIRO_USANDO).toBe('O porteiro está usando o mouse/teclado; seus comandos esperam ele parar.');
    expect(USANDO_MS).toBe(2_000);
    expect(q('[data-porteiro-usando]')).toBeNull();
    ouvintes['tela:pc-estado']({ sid: 7, local: true, mouse: true, teclado: false });
    await atualizar();
    expect(q('[data-porteiro-usando]').textContent).toContain(TEXTO_PORTEIRO_USANDO);
    expect(q('[data-fase]')).toBeNull();
    expect(q('[data-ao-vivo]')).not.toBeNull();
    // Outro aviso no meio renova os 2 s.
    await jest.advanceTimersByTimeAsync(1_500);
    ouvintes['tela:pc-estado']({ sid: 7, local: true, mouse: false, teclado: true });
    await jest.advanceTimersByTimeAsync(1_500);
    await atualizar();
    expect(q('[data-porteiro-usando]')).not.toBeNull();
    await jest.advanceTimersByTimeAsync(600);
    await atualizar();
    expect(q('[data-porteiro-usando]')).toBeNull();
    // De outra sessão: ignorado.
    ouvintes['tela:pc-estado']({ sid: 8, local: true, mouse: true });
    await atualizar();
    expect(q('[data-porteiro-usando]')).toBeNull();
  });

  it('sinal a cada 30 s só com o visor visível', async () => {
    await render();
    jest.advanceTimersByTime(30_000);
    expect(api.sinal).toHaveBeenCalledTimes(1);
    visivel = 'hidden';
    jest.advanceTimersByTime(30_000);
    expect(api.sinal).toHaveBeenCalledTimes(1);
    visivel = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.sinal).toHaveBeenCalledTimes(2);
  });

  it('Encerrar encerra a sessão, sai da sala e fecha o visor', async () => {
    const { aoVivo, q, atualizar, fechou } = await render();
    await aoVivo();
    (q('[data-encerrar]') as HTMLButtonElement).click();
    await atualizar();
    expect(api.encerrar).toHaveBeenCalledWith(7);
    expect(socket.sair).toHaveBeenCalledWith(7);
    expect(fechou).toHaveBeenCalled();
    jest.advanceTimersByTime(60_000);
    expect(api.sinal).not.toHaveBeenCalled();
  });

  it('sessão encerrada pelo porteiro mostra o motivo e para de mandar', async () => {
    const { aoVivo, q, atualizar, mouse, comandos } = await render();
    await aoVivo();
    ouvintes['tela:estado']({ sid: 7, status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'encerrada no computador' });
    await atualizar();
    expect(q('[data-fase]').textContent).toContain('encerrada no computador');
    await mouse('click', { clientX: 420, clientY: 230, detail: 1 });
    jest.advanceTimersByTime(DUPLO_MS);
    expect(comandos()).toEqual([]);
    expect(socket.sair).toHaveBeenCalledWith(7);
  });

  it('Continuar renova o teto', async () => {
    const { q, atualizar } = await render();
    (q('[data-continuar]') as HTMLButtonElement).click();
    await atualizar();
    expect(api.continuar).toHaveBeenCalledWith(7);
    expect(q('[data-teto]').textContent).toContain('11:00');
  });

  it('fechar o visor com o controle ligado desliga o controle e sai da sala', async () => {
    const { aoVivo, q, atualizar, fechou } = await render();
    await aoVivo();
    (q('[data-fechar]') as HTMLButtonElement).click();
    await atualizar();
    expect(api.controle).toHaveBeenLastCalledWith(7, false);
    expect(socket.sair).toHaveBeenCalledWith(7);
    expect(fechou).toHaveBeenCalled();
  });

  // ------------------------------------------------------------ revisão T7-8

  describe('quadro completo perdido (o tela:quadro vai volatile)', () => {
    it('salto de seq pede um completo de novo (tela:entrar), no máximo a cada 5 s, até ele chegar', async () => {
      const { aoVivo, quadro } = await render();
      await aoVivo();
      jest.advanceTimersByTime(PEDIR_COMPLETO_MS);
      expect(socket.entrar).toHaveBeenCalledTimes(1);
      await quadro(meta({ seq: 2, completo: false, w: 5, h: 5 }));
      expect(socket.entrar).toHaveBeenCalledTimes(1);
      await quadro(meta({ seq: 4, completo: false, w: 5, h: 5 }));
      expect(socket.entrar).toHaveBeenCalledTimes(2);
      await quadro(meta({ seq: 6, completo: false, w: 5, h: 5 }));
      expect(socket.entrar).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(PEDIR_COMPLETO_MS);
      expect(socket.entrar).toHaveBeenCalledTimes(3);
      await quadro(meta({ seq: 7 }));
      await jest.advanceTimersByTimeAsync(3 * PEDIR_COMPLETO_MS);
      expect(socket.entrar).toHaveBeenCalledTimes(3);
    });

    it('nenhum quadro completo em 5 s desde o pedido: pede de novo', async () => {
      await render();
      expect(socket.entrar).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(PEDIR_COMPLETO_MS - 1);
      expect(socket.entrar).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(socket.entrar).toHaveBeenCalledTimes(2);
      expect(socket.entrar).toHaveBeenLastCalledWith(7);
    });

    it('quadro completo descarta os parciais que ainda estavam na fila', async () => {
      const { aoVivo, atualizar } = await render();
      await aoVivo();
      ctx.drawImage.mockClear();
      const p1 = new ArrayBuffer(1);
      const p2 = new ArrayBuffer(2);
      const c = new ArrayBuffer(3);
      ouvintes['tela:quadro'](meta({ seq: 2, completo: false, x: 1, y: 1, w: 5, h: 5 }), p1);
      ouvintes['tela:quadro'](meta({ seq: 3, completo: false, x: 2, y: 2, w: 5, h: 5 }), p2);
      ouvintes['tela:quadro'](meta({ seq: 4 }), c);
      await atualizar();
      await atualizar();
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
      expect(ctx.drawImage).toHaveBeenCalledWith(expect.objectContaining({ buf: c }), 0, 0);
    });
  });

  it('tela bloqueada: nenhum comando sai (nem destacar, nem teclado)', async () => {
    const { aoVivo, mouse, tecla, comandos, q, atualizar } = await render();
    await aoVivo();
    ouvintes['tela:pc-estado']({ sid: 7, bloqueada: true });
    await atualizar();
    await mouse('click', { clientX: 420, clientY: 230, detail: 1 });
    await mouse('contextmenu', { clientX: 420, clientY: 230 });
    await mouse('mousemove', { clientX: 430, clientY: 240, buttons: 1 });
    await tecla('keydown', { code: 'Enter', key: 'Enter' });
    await tecla('keydown', { code: 'KeyA', key: 'a' });
    jest.advanceTimersByTime(1000);
    expect(comandos()).toEqual([]);
    expect(q('[data-fase]').textContent).toContain(TEXTO_PC_BLOQUEADA);
  });

  describe('teclas', () => {
    it('NumpadEnter vira Enter; fora da lista vale o key (setas e Delete do numpad sem NumLock)', async () => {
      const { aoVivo, tecla, comandos } = await render();
      await aoVivo();
      await tecla('keydown', { code: 'NumpadEnter', key: 'Enter' });
      await tecla('keydown', { code: 'Numpad8', key: 'ArrowUp' });
      await tecla('keydown', { code: 'NumpadDecimal', key: 'Delete' });
      expect(comandos()).toEqual([
        { sid: 7, tipo: 'tecla', tecla: 'Enter' },
        { sid: 7, tipo: 'tecla', tecla: 'ArrowUp' },
        { sid: 7, tipo: 'tecla', tecla: 'Delete' },
      ]);
    });

    it('no Mac, Cmd vira ctrl (Cmd+C → Ctrl+C), não win', async () => {
      const plataforma = jest.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
      const { aoVivo, tecla, comandos } = await render();
      await aoVivo();
      await tecla('keydown', { code: 'KeyC', key: 'c', metaKey: true });
      expect(comandos()).toEqual([{ sid: 7, tipo: 'tecla', tecla: 'KeyC', mods: ['ctrl'] }]);
      plataforma.mockRestore();
    });

    it('fora do Mac, a tecla Windows continua win', async () => {
      const plataforma = jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
      const { aoVivo, tecla, comandos } = await render();
      await aoVivo();
      await tecla('keydown', { code: 'KeyE', key: 'e', metaKey: true });
      expect(comandos()).toEqual([{ sid: 7, tipo: 'tecla', tecla: 'KeyE', mods: ['win'] }]);
      plataforma.mockRestore();
    });
  });

  describe('canvas acompanha a área do visor', () => {
    it('ResizeObserver na área: ajusta quando ela muda; desliga ao sair', async () => {
      const observadores: Array<{ cb: () => void; observe: jest.Mock; disconnect: jest.Mock }> = [];
      (globalThis as any).ResizeObserver = class {
        observe = jest.fn();
        disconnect = jest.fn();
        constructor(public cb: () => void) {
          observadores.push(this as any);
        }
      };
      try {
        const { fixture, aoVivo } = await render();
        await aoVivo();
        expect(observadores).toHaveLength(1);
        expect(observadores[0].observe).toHaveBeenCalledWith((fixture.componentInstance as any).areaRef.nativeElement);
        const ajustar = jest.spyOn(fixture.componentInstance as any, 'ajustar');
        observadores[0].cb();
        expect(ajustar).toHaveBeenCalled();
        fixture.destroy();
        expect(observadores[0].disconnect).toHaveBeenCalled();
      } finally {
        delete (globalThis as any).ResizeObserver;
      }
    });

    it('sem ResizeObserver: cai no resize da janela', async () => {
      delete (globalThis as any).ResizeObserver;
      const { fixture, aoVivo } = await render();
      await aoVivo();
      const ajustar = jest.spyOn(fixture.componentInstance as any, 'ajustar');
      window.dispatchEvent(new Event('resize'));
      expect(ajustar).toHaveBeenCalled();
    });
  });
});
