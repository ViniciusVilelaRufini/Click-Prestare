import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ToastService } from '../../shared/toast.service';
import { TelaApi } from './tela-api.service';
import { TelaSocketService } from './tela-socket.service';
import { CRIAR_REPLAY } from './replay.tipos';
import { VisorTelaComponent } from './visor-tela.component';
import type { SessaoTela } from './tela.models';

const SESSAO: SessaoTela = {
  id: 7, id_condominio: 3, forma: 'console', origem: 'prestare', id_conversa: null,
  alvo_tipo: 'funcionario_portaria', alvo_id: 9, alvo_nome: 'Carlos', alvo_socket: 'sock-1',
  operador_id: 1, operador_nome: 'Ana', status: 'ativa', controle: false,
  criada_em: '2026-12-16T12:00:00.000Z', inicio: '2026-12-16T12:00:00.000Z', teto_em: '2026-12-16T13:00:00.000Z',
  fim: null, encerrada_por: null, motivo_fim: null,
};

const SNAP = JSON.stringify([
  { type: 4, timestamp: 1000, data: { width: 1280, height: 720, href: 'x' } },
  { type: 2, timestamp: 1001, data: { node: {} } },
]);

describe('VisorTelaComponent', () => {
  let api: Record<string, jest.Mock>;
  let socket: { entrar: jest.Mock; sair: jest.Mock; comando: jest.Mock; on: jest.Mock; pedirSnapshot: jest.Mock };
  let ouvintes: Record<string, (d: any) => void>;
  let replay: Record<string, jest.Mock>;
  let visivel: DocumentVisibilityState;

  const flush = () => jest.advanceTimersByTimeAsync(0);

  async function render(sessao: SessaoTela = SESSAO, entrada?: object) {
    ouvintes = {};
    api = {
      sinal: jest.fn(() => of({ ok: true, teto_em: SESSAO.teto_em })),
      controle: jest.fn((_sid: number, ligado: boolean) => of({ ...SESSAO, controle: ligado })),
      continuar: jest.fn(() => of({ ...SESSAO, teto_em: '2026-12-16T14:00:00.000Z' })),
      encerrar: jest.fn(() => of({ ...SESSAO, status: 'encerrada' })),
    };
    socket = {
      entrar: jest.fn(async () => entrada ?? { ok: true, estado: { sid: 7, status: 'ativa', controle: sessao.controle, operadora: 'Ana' } }),
      sair: jest.fn(),
      pedirSnapshot: jest.fn(async () => ({ ok: true })),
      comando: jest.fn(async () => ({ ok: true })),
      on: jest.fn((ev: string, cb: (d: any) => void) => {
        ouvintes[ev] = cb;
        return () => delete ouvintes[ev];
      }),
    };
    replay = {
      montar: jest.fn(),
      adicionar: jest.fn(),
      ajustar: jest.fn(),
      alvoEm: jest.fn(() => ({ id: 42, campo: null })),
      destruir: jest.fn(),
    };
    TestBed.configureTestingModule({
      imports: [VisorTelaComponent],
      providers: [
        { provide: TelaApi, useValue: api },
        { provide: TelaSocketService, useValue: socket },
        { provide: CRIAR_REPLAY, useValue: async () => replay },
        { provide: ToastService, useValue: { trigger: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(VisorTelaComponent);
    fixture.componentRef.setInput('sessao', sessao);
    const fechou = jest.fn();
    fixture.componentInstance.fechar.subscribe(fechou);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const q = <T extends Element>(sel: string) => el.querySelector(sel) as T;
    const clicar = async (sel: string, init: MouseEventInit = {}) => {
      q<HTMLElement>(sel).dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
      await flush();
      fixture.detectChanges();
    };
    const snapshot = async () => {
      ouvintes['tela:snapshot']({ sid: 7, parte: 0, total: 1, dados: SNAP });
      await flush();
      fixture.detectChanges();
    };
    return { fixture, el, q, clicar, snapshot, fechou };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-16T12:05:00.000Z') });
    visivel = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visivel });
  });
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('entra na sala da sessão e monta o replay quando o snapshot chega', async () => {
    const { q, snapshot } = await render();
    expect(socket.entrar).toHaveBeenCalledWith(7);
    expect(q('[data-fase]').textContent).toContain('Aguardando a tela');
    await snapshot();
    expect(replay.montar).toHaveBeenCalledTimes(1);
    const [host, eventos] = replay.montar.mock.calls[0];
    expect(host).toBe(q('[data-host]'));
    expect(eventos.map((e: any) => e.type)).toEqual([4, 2]);
    expect(q('[data-camada]')).not.toBeNull();
    // Eventos depois do snapshot vão direto para o replay.
    ouvintes['tela:eventos']({ sid: 7, lote: [{ type: 3, timestamp: 1500, data: {} }] });
    expect(replay.adicionar).toHaveBeenCalledWith({ type: 3, timestamp: 1500, data: {} });
    // Evento de outra sessão é ignorado.
    ouvintes['tela:eventos']({ sid: 8, lote: [{ type: 3, timestamp: 1600, data: {} }] });
    expect(replay.adicionar).toHaveBeenCalledTimes(1);
  });

  it('eventos que chegam antes do snapshot vão junto na montagem', async () => {
    const { snapshot } = await render();
    ouvintes['tela:eventos']({ sid: 7, lote: JSON.stringify([{ type: 3, timestamp: 1002, data: {} }]) });
    await snapshot();
    expect(replay.montar.mock.calls[0][2]).toEqual([{ type: 3, timestamp: 1002, data: {} }]);
  });

  it('sala recusada mostra o erro', async () => {
    const { q } = await render(SESSAO, { ok: false, erro: 'sessão não está ativa' });
    expect(q('[data-fase]').textContent).toContain('sessão não está ativa');
    expect(q('[data-camada]')).toBeNull();
  });

  it('abre já em Controlar: ao aparecer a tela liga o controle (uma vez só); clique vira clicar', async () => {
    const { clicar, snapshot, q } = await render();
    await snapshot();
    expect(api.controle).toHaveBeenCalledTimes(1);
    expect(api.controle).toHaveBeenCalledWith(7, true);
    expect(q('[data-modo-controlar]').classList).toContain('is-active');
    expect(q('[data-modo-texto]').textContent).toContain('Controlando');
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'clicar', alvo: 42 });
    // Snapshot novo (remontagem) não liga de novo quem passou para Ver.
    await clicar('[data-modo-ver]');
    await snapshot();
    expect(api.controle).toHaveBeenCalledTimes(2);
    expect(api.controle).toHaveBeenLastCalledWith(7, false);
  });

  it('abre em Controlar: já ligado não chama a API; recusa do servidor deixa em Ver com o aviso', async () => {
    const r1 = await render({ ...SESSAO, controle: true });
    await r1.snapshot();
    expect(api.controle).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const r2 = await render();
    api.controle.mockReturnValue(throwError(() => ({ status: 0 })));
    await r2.snapshot();
    expect(r2.q('[data-modo-ver]').classList).toContain('is-active');
    expect(r2.q('[data-aviso]').textContent).toContain('Não foi possível ligar o controle; o visor ficou em Ver.');
  });

  it('replay divergiu (nó que não existe, erro, relógio parado): pede snapshot novo, no máximo um a cada 10 s', async () => {
    const { snapshot } = await render();
    await snapshot();
    const divergir = (replay as any).aoDivergir as (m: string) => void;
    expect(typeof divergir).toBe('function');
    divergir('replay parado');
    divergir('Node with id 9 not found');
    expect(socket.pedirSnapshot).toHaveBeenCalledTimes(1);
    expect(socket.pedirSnapshot).toHaveBeenCalledWith(7);
    await jest.advanceTimersByTimeAsync(10_000);
    divergir('replay parado');
    expect(socket.pedirSnapshot).toHaveBeenCalledTimes(2);
  });

  it('snapshot com pedaço perdido não segura os eventos para sempre: descarta, aplica e pede outro', async () => {
    const { snapshot } = await render();
    await snapshot();
    ouvintes['tela:snapshot']({ sid: 7, parte: 0, total: 2, dados: '[' });
    ouvintes['tela:eventos']({ sid: 7, lote: [{ type: 3, timestamp: 2000, data: {} }] });
    expect(replay.adicionar).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(15_001);
    ouvintes['tela:eventos']({ sid: 7, lote: [{ type: 3, timestamp: 2100, data: {} }] });
    expect(replay.adicionar.mock.calls.map((c) => c[0].timestamp)).toEqual([2000, 2100]);
    expect(socket.pedirSnapshot).toHaveBeenCalledWith(7);
  });

  it('modo ver: clique vira destacar no nó sob o ponto', async () => {
    const { clicar, snapshot } = await render();
    await snapshot();
    await clicar('[data-modo-ver]');
    await clicar('[data-camada]', { clientX: 30, clientY: 40 });
    expect(replay.alvoEm).toHaveBeenCalledWith(30, 40);
    expect(socket.comando).toHaveBeenCalledWith({ sid: 7, tipo: 'destacar', alvo: 42 });
  });

  it('modo controlar: liga o controle, clique vira clicar e o botão Destacar vale para o próximo clique', async () => {
    const { clicar, snapshot, q } = await render();
    await snapshot();
    await clicar('[data-modo-ver]');
    await clicar('[data-modo-controlar]');
    expect(api.controle).toHaveBeenCalledWith(7, true);
    expect(q('[data-modo-controlar]').classList).toContain('is-active');
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'clicar', alvo: 42 });
    await clicar('[data-destacar]');
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'destacar', alvo: 42 });
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'clicar', alvo: 42 });
    await clicar('[data-modo-ver]');
    expect(api.controle).toHaveBeenLastCalledWith(7, false);
  });

  it('teclado no modo controlar: digitar no campo clicado, só ao parar de digitar ou no Enter (não por tecla)', async () => {
    const { clicar, snapshot, q, fixture } = await render({ ...SESSAO, controle: true });
    await snapshot();
    replay.alvoEm.mockReturnValue({ id: 55, campo: { rotulo: 'Nome do visitante', senha: false } });
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'clicar', alvo: 55 });
    const campo = q<HTMLInputElement>('[data-campo-texto]');
    expect(campo).not.toBeNull();
    expect(q('[data-campo]').textContent).toContain('Nome do visitante');
    for (const v of ['J', 'Jo', 'Joã', 'João']) {
      campo.value = v;
      campo.dispatchEvent(new Event('input'));
      await jest.advanceTimersByTimeAsync(200);
    }
    expect(socket.comando).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1500);
    expect(socket.comando).toHaveBeenCalledTimes(2);
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'digitar', alvo: 55, valor: 'João' });
    // Enter manda na hora; mesmo valor não repete.
    campo.value = 'João Silva';
    campo.dispatchEvent(new Event('input'));
    campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'digitar', alvo: 55, valor: 'João Silva' });
    campo.dispatchEvent(new Event('change'));
    await jest.advanceTimersByTimeAsync(2000);
    expect(socket.comando).toHaveBeenCalledTimes(3);
    fixture.detectChanges();
  });

  it('campo de senha: a operadora não digita', async () => {
    const { clicar, snapshot, q } = await render({ ...SESSAO, controle: true });
    await snapshot();
    replay.alvoEm.mockReturnValue({ id: 56, campo: { rotulo: 'senha', senha: true } });
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(q('[data-campo-texto]')).toBeNull();
    expect(q('[data-aviso]').textContent).toContain('senha');
  });

  it('sinal a cada 30 s só com o visor visível', async () => {
    await render();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(api.sinal).toHaveBeenCalledTimes(1);
    visivel = 'hidden';
    await jest.advanceTimersByTimeAsync(60_000);
    expect(api.sinal).toHaveBeenCalledTimes(1);
    visivel = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(api.sinal).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(api.sinal).toHaveBeenCalledTimes(3);
    expect(api.sinal).toHaveBeenCalledWith(7);
  });

  it('Continuar renova o teto', async () => {
    const { clicar, q } = await render();
    await clicar('[data-continuar]');
    expect(api.continuar).toHaveBeenCalledWith(7);
    expect(q('[data-teto]').textContent).toContain('11:00');
  });

  it('Encerrar encerra a sessão, sai da sala e fecha o visor', async () => {
    const { clicar, fechou } = await render();
    await clicar('[data-encerrar]');
    expect(api.encerrar).toHaveBeenCalledWith(7);
    expect(socket.sair).toHaveBeenCalledWith(7);
    expect(fechou).toHaveBeenCalled();
  });

  it('Fechar o visor não encerra a sessão', async () => {
    const { clicar, fechou } = await render();
    await clicar('[data-fechar]');
    expect(api.encerrar).not.toHaveBeenCalled();
    expect(socket.sair).toHaveBeenCalledWith(7);
    expect(fechou).toHaveBeenCalled();
  });

  it('estado encerrado pelo porteiro/servidor para tudo e mostra o motivo', async () => {
    const { snapshot, fixture, q } = await render();
    await snapshot();
    ouvintes['tela:estado']({ sid: 7, status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'encerrada pelo porteiro' });
    fixture.detectChanges();
    expect(q('[data-fase]').textContent).toContain('encerrada pelo porteiro');
    expect(replay.destruir).toHaveBeenCalled();
    expect(socket.sair).toHaveBeenCalledWith(7);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(api.sinal).not.toHaveBeenCalled();
  });

  it('estado com controle desligado de fora volta ao modo ver', async () => {
    const { fixture, q } = await render({ ...SESSAO, controle: true });
    expect(q('[data-modo-controlar]').classList).toContain('is-active');
    ouvintes['tela:estado']({ sid: 7, status: 'ativa', controle: false, operadora: 'Ana' });
    fixture.detectChanges();
    expect(q('[data-modo-ver]').classList).toContain('is-active');
  });

  it('o comando leva o rótulo do alvo (para a auditoria), no destacar e no clicar', async () => {
    const { clicar, snapshot } = await render();
    await snapshot();
    await clicar('[data-modo-ver]');
    replay.alvoEm.mockReturnValue({ id: 42, campo: null, rotulo: 'Abrir cadastro' });
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'destacar', alvo: 42, rotulo: 'Abrir cadastro' });
    await clicar('[data-modo-controlar]');
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'clicar', alvo: 42, rotulo: 'Abrir cadastro' });
  });

  it('digitar leva o rótulo do campo, nunca o valor no rótulo', async () => {
    const { clicar, snapshot, q } = await render({ ...SESSAO, controle: true });
    await snapshot();
    replay.alvoEm.mockReturnValue({ id: 55, campo: { rotulo: 'Nome do visitante', senha: false }, rotulo: 'Nome do visitante' });
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    const campo = q<HTMLInputElement>('[data-campo-texto]');
    campo.value = 'Maria';
    campo.dispatchEvent(new Event('input'));
    campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(socket.comando).toHaveBeenLastCalledWith({ sid: 7, tipo: 'digitar', alvo: 55, valor: 'Maria', rotulo: 'Nome do visitante' });
  });

  it('abrir o mesmo campo de novo esquece o último valor: digitar o mesmo texto vai outra vez', async () => {
    const { clicar, snapshot, q, fixture } = await render({ ...SESSAO, controle: true });
    await snapshot();
    replay.alvoEm.mockReturnValue({ id: 55, campo: { rotulo: 'Nome', senha: false } });
    const digitar = async (v: string) => {
      const campo = q<HTMLInputElement>('[data-campo-texto]');
      campo.value = v;
      campo.dispatchEvent(new Event('input'));
      campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await flush();
      fixture.detectChanges();
    };
    await clicar('[data-camada]', { clientX: 5, clientY: 6 });
    await digitar('abc');
    await clicar('[data-camada]', { clientX: 5, clientY: 6 }); // o porteiro pode ter mudado o campo nesse meio tempo
    await digitar('abc');
    expect(socket.comando.mock.calls.filter(([c]: any) => c.tipo === 'digitar')).toHaveLength(2);
  });

  it('fechar com ✕ com o controle ligado desliga o controle (best-effort); sem controle não chama', async () => {
    const r1 = await render({ ...SESSAO, controle: true });
    await r1.clicar('[data-fechar]');
    expect(api.controle).toHaveBeenCalledWith(7, false);
    expect(r1.fechou).toHaveBeenCalled();
    TestBed.resetTestingModule();
    const r2 = await render();
    await r2.clicar('[data-fechar]');
    expect(api.controle).not.toHaveBeenCalled();
  });

  it('fechar com ✕: erro ao desligar o controle não impede fechar', async () => {
    const { clicar, fechou } = await render({ ...SESSAO, controle: true });
    api.controle.mockReturnValue(throwError(() => ({ status: 0 })));
    await clicar('[data-fechar]');
    expect(fechou).toHaveBeenCalled();
  });

  it('20 s sem snapshot: avisa que o console não está enviando a tela; com snapshot, não', async () => {
    const r1 = await render();
    await jest.advanceTimersByTimeAsync(19_000);
    r1.fixture.detectChanges();
    expect(r1.q('[data-fase]').textContent).toContain('Aguardando a tela');
    await jest.advanceTimersByTimeAsync(1_500);
    r1.fixture.detectChanges();
    expect(r1.q('[data-fase]').textContent).toContain('O console não está enviando a tela.');
    // O snapshot chega depois: a tela aparece normalmente.
    await r1.snapshot();
    expect(r1.q('[data-fase]')).toBeNull();
    TestBed.resetTestingModule();
    const r2 = await render();
    await r2.snapshot();
    await jest.advanceTimersByTimeAsync(30_000);
    r2.fixture.detectChanges();
    expect(r2.q('[data-fase]')).toBeNull();
    expect(r2.el.textContent).not.toContain('não está enviando');
  });

  it('erro do controle aparece no aviso', async () => {
    const { clicar, q } = await render();
    api.controle.mockReturnValue(throwError(() => ({ status: 409, error: { message: 'sessão não é sua' } })));
    await clicar('[data-modo-controlar]');
    expect(q('[data-aviso]').textContent).toContain('sessão não é sua');
  });
});
