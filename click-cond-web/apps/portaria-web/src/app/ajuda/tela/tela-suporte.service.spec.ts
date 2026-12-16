import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { RealtimeService } from '../../shared/realtime.service';
import { FaixaTelaComponent } from './faixa-tela.component';
import {
  CARREGAR_GRAVADOR, CHAVE_SID, CHECKOUT_MS, ESPERA_FAIXA_MS, FuncaoGravar, LOTE_MS, MAX_LOTE, PEDACO_SNAPSHOT, SNAPSHOT_ROTA_MS, RETOMAR_INTERVALO_MS, SELETOR_BLOQUEADO,
  TelaSuporteService,
} from './tela-suporte.service';

/** RealtimeService falso: guarda os ouvintes, as emissões e responde os acks como o teste mandar. */
class RealtimeFalso {
  readonly conectado = signal(true);
  socketId: string | null = 'sock-1';
  readonly ouvintes = new Map<string, Set<(d: any) => void>>();
  readonly emitidos: { ev: string; dados: any }[] = [];
  respostaRetomar: (sid: number) => unknown = () => ({ ok: true });
  on = jest.fn((ev: string, cb: (d: any) => void) => {
    if (!this.ouvintes.has(ev)) this.ouvintes.set(ev, new Set());
    this.ouvintes.get(ev)!.add(cb);
    return () => this.ouvintes.get(ev)?.delete(cb);
  });
  anunciarConsole = jest.fn(async (_rota: string) => (this.conectado() ? this.socketId : null));
  emitir = jest.fn((ev: string, dados: any) => {
    if (!this.conectado()) return false;
    this.emitidos.push({ ev, dados });
    return true;
  });
  emitirComAck = jest.fn(async (ev: string, dados: any) => (ev === 'tela:retomar' ? this.respostaRetomar(dados.sid) : null));
  disconnect = jest.fn();
  /** O servidor manda um evento para o console. */
  servidor(ev: string, dados: unknown) {
    this.ouvintes.get(ev)?.forEach((cb) => cb(dados));
  }
  de(ev: string) {
    return this.emitidos.filter((e) => e.ev === ev).map((e) => e.dados);
  }
}

/** rrweb falso: o record() emite Meta + FullSnapshot na hora (como o de verdade) e guarda as opções. */
function gravadorFalso() {
  const nos = new Map<number, Node>();
  const parar = jest.fn();
  const estado = { opcoes: null as any, faixaNaHoraDeGravar: false };
  const snapshot = (extra = '') => {
    estado.opcoes.emit({ type: 4, timestamp: 1, data: { href: 'x' } });
    estado.opcoes.emit({ type: 2, timestamp: 1, data: { node: { id: 1 }, extra } });
  };
  const record = jest.fn((opcoes: any) => {
    estado.opcoes = opcoes;
    estado.faixaNaHoraDeGravar = !!document.querySelector('[data-tela-faixa][data-status="ativa"]');
    snapshot();
    return parar;
  }) as unknown as FuncaoGravar & jest.Mock;
  (record as any).takeFullSnapshot = jest.fn(() => snapshot());
  (record as any).mirror = { getNode: jest.fn((id: number) => nos.get(id) ?? null) };
  return { record, parar, estado, nos, snapshot };
}

const ESTADO = (extra: object = {}) => ({ sid: 9, status: 'ativa', controle: false, operadora: 'Ana', ...extra });

describe('TelaSuporteService + faixa (suporte vê a tela do console)', () => {
  let rt: RealtimeFalso;
  let http: HttpTestingController;
  let svc: TelaSuporteService;
  let fixture: ComponentFixture<FaixaTelaComponent> | null;
  let grav: ReturnType<typeof gravadorFalso>;
  let carregar: jest.Mock;
  let rotas: Subject<unknown>;
  let info: ReturnType<typeof signal<any>>;
  /** Quem pediu para ser avisado antes do logout (AuthService.aoSair). */
  let saidas: Array<() => void>;

  const faixa = () => document.querySelector('[data-teste="faixa-tela"]') as HTMLElement | null;
  const textoFaixa = () => document.querySelector('[data-teste="faixa-tela-texto"]')?.textContent?.trim() ?? null;
  const assentar = async () => {
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      TestBed.tick();
    }
  };

  function configurar() {
    rt = new RealtimeFalso();
    grav = gravadorFalso();
    carregar = jest.fn(async () => grav.record);
    rotas = new Subject();
    info = signal<any>({ id: 1, id_condominio: 7 });
    saidas = [];
    const aoSair = (cb: () => void) => {
      saidas.push(cb);
      return () => (saidas = saidas.filter((x) => x !== cb));
    };
    TestBed.configureTestingModule({
      imports: [FaixaTelaComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: info, token: 'tok', aoSair } },
        { provide: RealtimeService, useValue: rt },
        { provide: Router, useValue: { url: '/moradores?cpf=1#x', events: rotas } },
        { provide: CARREGAR_GRAVADOR, useValue: carregar },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(TelaSuporteService);
  }

  async function montarFaixa() {
    fixture = TestBed.createComponent(FaixaTelaComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await assentar();
  }

  beforeEach(() => {
    sessionStorage.clear();
    fixture = null;
    configurar();
  });

  afterEach(() => {
    fixture?.destroy();
    fixture?.nativeElement.remove();
    TestBed.resetTestingModule();
    jest.useRealTimers();
    document.body.textContent = '';
  });

  it('a faixa liga o serviço: o console se anuncia só com o caminho da rota (e a cada troca de tela)', async () => {
    await montarFaixa();
    expect(rt.anunciarConsole).toHaveBeenCalledWith('/moradores');
    rotas.next(new NavigationEnd(1, '/visitantes', '/visitantes'));
    expect(rt.anunciarConsole).toHaveBeenCalledTimes(2);
    expect(carregar).not.toHaveBeenCalled();
  });

  it('sem a faixa montada o console não se anuncia nem grava, mesmo com estado ativo', async () => {
    jest.useFakeTimers();
    svc.ligar(); // ligado à mão, sem a faixa na tela
    rt.servidor('tela:estado', ESTADO());
    await jest.advanceTimersByTimeAsync(ESPERA_FAIXA_MS + 100);
    expect(grav.record).not.toHaveBeenCalled();
    expect(rt.de('tela:snapshot')).toHaveLength(0);
  });

  it('pedida: faixa "Aguardando…" com Encerrar, sem gravar', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO({ status: 'pedida', operadora: null }));
    await assentar();
    expect(textoFaixa()).toBe('Aguardando o suporte da Prestare…');
    expect(document.querySelector('[data-teste="faixa-tela-encerrar"]')).not.toBeNull();
    expect(grav.record).not.toHaveBeenCalled();
  });

  describe('encaixe da faixa (não tampa Ajuda, coluna da chamada nem avisos)', () => {
    const raiz = () => document.documentElement.style;
    const area = () => document.querySelector('[data-teste="faixa-tela-area"]') as HTMLElement | null;

    it('área fixa no topo que desconta a coluna da chamada e a Ajuda (coluna ou sobreposta); só a faixa recebe clique', async () => {
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO({ status: 'pedida', operadora: null }));
      await assentar();
      const a = area()!;
      expect(a.classList).toContain('fixed');
      expect(a.classList).toContain('top-0');
      expect(a.classList).toContain('left-0');
      expect(a.classList).toContain('justify-center');
      expect(a.classList).toContain('pointer-events-none');
      const right = a.style.right.replace(/\s+/g, '');
      expect(right).toContain('var(--chamada-coluna,0px)');
      expect(right).toContain('var(--ajuda-coluna,0px)');
      expect(right).toContain('var(--ajuda-sobreposta,0px)');
      expect(a.contains(faixa())).toBe(true);
      expect(faixa()!.classList).toContain('pointer-events-auto');
      expect(faixa()!.classList).not.toContain('-translate-x-1/2');
    });

    it('publica --tela-faixa com a altura enquanto aparece e volta a 0 quando some', async () => {
      raiz().removeProperty('--tela-faixa');
      await montarFaixa();
      expect(raiz().getPropertyValue('--tela-faixa')).toBe('0px');
      rt.servidor('tela:estado', ESTADO());
      await assentar();
      const altura = parseInt(raiz().getPropertyValue('--tela-faixa'), 10);
      expect(altura).toBeGreaterThan(0);
      rt.servidor('tela:estado', ESTADO({ status: 'encerrada' }));
      await assentar();
      expect(faixa()).toBeNull();
      expect(raiz().getPropertyValue('--tela-faixa')).toBe('0px');
      fixture!.destroy();
      fixture = null;
      expect(raiz().getPropertyValue('--tela-faixa')).toBe('');
    });
  });

  it('ativa: a faixa aparece ANTES de gravar; máscara e bloqueios passados; snapshot vai em pedaços', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    expect(textoFaixa()).toBe('Suporte da Prestare (Ana) está vendo esta tela');
    expect(grav.record).toHaveBeenCalledTimes(1);
    expect(grav.estado.faixaNaHoraDeGravar).toBe(true);
    expect(grav.estado.opcoes).toEqual(
      expect.objectContaining({ maskAllInputs: true, maskInputOptions: { password: true }, blockSelector: SELETOR_BLOQUEADO }),
    );
    expect(SELETOR_BLOQUEADO).toBe('video, canvas, [data-guia-livre], [data-tela-bloqueado]');
    const partes = rt.de('tela:snapshot');
    expect(partes).toHaveLength(1);
    expect(partes[0]).toEqual(expect.objectContaining({ sid: 9, parte: 0, total: 1 }));
    expect(JSON.parse(partes[0].dados).map((e: any) => e.type)).toEqual([4, 2]);
    expect(JSON.parse(sessionStorage.getItem(CHAVE_SID)!)).toEqual({ sid: 9, chave: '1:7' });
  });

  it('snapshot grande é cortado em partes de até 256 KB, que remontam o JSON', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    rt.emitidos.length = 0;
    grav.estado.opcoes.emit({ type: 4, timestamp: 2, data: {} });
    grav.estado.opcoes.emit({ type: 2, timestamp: 2, data: { grande: 'x'.repeat(PEDACO_SNAPSHOT * 2) } });
    const partes = rt.de('tela:snapshot');
    expect(partes.length).toBe(3);
    expect(partes.every((p: any) => p.total === 3 && p.dados.length <= PEDACO_SNAPSHOT)).toBe(true);
    expect(JSON.parse(partes.map((p: any) => p.dados).join('')).length).toBe(2);
  });

  it('eventos vão em lotes de 200 ms', async () => {
    jest.useFakeTimers();
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    grav.estado.opcoes.emit({ type: 3, timestamp: 5, data: { source: 1 } });
    grav.estado.opcoes.emit({ type: 3, timestamp: 6, data: { source: 2 } });
    expect(rt.de('tela:eventos')).toHaveLength(0);
    jest.advanceTimersByTime(LOTE_MS);
    expect(rt.de('tela:eventos')).toEqual([{ sid: 9, lote: [expect.objectContaining({ timestamp: 5 }), expect.objectContaining({ timestamp: 6 })] }]);
  });

  describe('o replay da operadora nunca congela em silêncio', () => {
    async function gravando() {
      jest.useFakeTimers();
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO());
      await jest.advanceTimersByTimeAsync(0);
      await assentar();
      expect(rt.de('tela:snapshot')).toHaveLength(1);
      rt.emitidos.length = 0;
    }

    it('lote grande (troca de rota com tabela) sai em vários envios, cada um até MAX_LOTE, na ordem', async () => {
      await gravando();
      const terco = 'x'.repeat(Math.floor(MAX_LOTE / 3));
      for (let i = 0; i < 5; i++) grav.estado.opcoes.emit({ type: 3, timestamp: 10 + i, data: { terco } });
      await jest.advanceTimersByTimeAsync(LOTE_MS);
      const lotes = rt.de('tela:eventos');
      expect(lotes.length).toBeGreaterThan(1);
      expect(lotes.every((l: any) => JSON.stringify(l.lote).length <= MAX_LOTE + 1_000)).toBe(true);
      expect(lotes.flatMap((l: any) => l.lote.map((e: any) => e.timestamp))).toEqual([10, 11, 12, 13, 14]);
      expect((grav.record as any).takeFullSnapshot).not.toHaveBeenCalled();
    });

    it('um evento sozinho acima do teto não é descartado em silêncio: vira snapshot completo novo', async () => {
      await gravando();
      grav.estado.opcoes.emit({ type: 3, timestamp: 10, data: { n: 'antes' } });
      grav.estado.opcoes.emit({ type: 3, timestamp: 11, data: { gigante: 'x'.repeat(MAX_LOTE + 1) } });
      await jest.advanceTimersByTimeAsync(LOTE_MS);
      expect((grav.record as any).takeFullSnapshot).toHaveBeenCalledWith(true);
      expect(rt.de('tela:snapshot')).toHaveLength(1);
      expect(rt.de('tela:eventos')).toEqual([]);
    });

    it('pedaço do lote que não sai (sem conexão no meio): o próximo envio começa por um snapshot novo', async () => {
      await gravando();
      const metade = 'x'.repeat(Math.floor(MAX_LOTE / 2) + 10);
      grav.estado.opcoes.emit({ type: 3, timestamp: 10, data: { metade } });
      grav.estado.opcoes.emit({ type: 3, timestamp: 11, data: { metade } });
      rt.emitir.mockImplementationOnce(() => false);
      await jest.advanceTimersByTimeAsync(LOTE_MS);
      expect(rt.de('tela:eventos')).toEqual([]);
      grav.estado.opcoes.emit({ type: 3, timestamp: 12, data: {} });
      await jest.advanceTimersByTimeAsync(LOTE_MS);
      expect((grav.record as any).takeFullSnapshot).toHaveBeenCalledTimes(1);
      expect(rt.de('tela:snapshot')).toHaveLength(1);
    });

    it('troca de rota gravando: snapshot completo novo quando a tela assenta (trocas seguidas = um só)', async () => {
      await gravando();
      rotas.next(new NavigationEnd(1, '/visitantes', '/visitantes'));
      await jest.advanceTimersByTimeAsync(SNAPSHOT_ROTA_MS / 2);
      rotas.next(new NavigationEnd(2, '/prestadores', '/prestadores'));
      await jest.advanceTimersByTimeAsync(SNAPSHOT_ROTA_MS - 1);
      expect((grav.record as any).takeFullSnapshot).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect((grav.record as any).takeFullSnapshot).toHaveBeenCalledTimes(1);
      expect(rt.de('tela:snapshot')).toHaveLength(1);
    });

    it('troca de rota depois de encerrar: nada sai', async () => {
      await gravando();
      rotas.next(new NavigationEnd(1, '/visitantes', '/visitantes'));
      rt.servidor('tela:estado', ESTADO({ status: 'encerrada' }));
      await jest.advanceTimersByTimeAsync(SNAPSHOT_ROTA_MS * 2);
      expect((grav.record as any).takeFullSnapshot).not.toHaveBeenCalled();
      expect(rt.de('tela:snapshot')).toHaveLength(0);
    });

    it('checkout do rrweb a cada 60 s, com as mesmas máscaras', () => {
      expect(CHECKOUT_MS).toBe(60_000);
      return gravando().then(() => {
        expect(grav.estado.opcoes).toEqual(
          expect.objectContaining({ checkoutEveryNms: CHECKOUT_MS, maskAllInputs: true, blockSelector: SELETOR_BLOQUEADO }),
        );
      });
    });
  });

  it('controle ligado: a faixa diz "controlando"', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    const el = faixa();
    rt.servidor('tela:estado', ESTADO({ controle: true }));
    await assentar();
    expect(textoFaixa()).toBe('Suporte da Prestare (Ana) está controlando esta tela');
    expect(faixa()).toBe(el); // o mesmo elemento: a gravação não para
    expect(grav.record).toHaveBeenCalledTimes(1);
  });

  it('Encerrar para a gravação e os comandos NA HORA, antes da resposta do REST', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO({ controle: true }));
    await assentar();
    const botao = document.createElement('button');
    document.body.appendChild(botao);
    const clique = jest.fn();
    botao.addEventListener('click', clique);
    grav.nos.set(50, botao);

    (document.querySelector('[data-teste="faixa-tela-encerrar"]') as HTMLButtonElement).click();
    expect(grav.parar).toHaveBeenCalledTimes(1); // antes do flush do POST
    rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 50 });
    expect(clique).not.toHaveBeenCalled();
    // O servidor ainda não sabe: um estado ativo atrasado não religa nada.
    rt.servidor('tela:estado', ESTADO({ controle: true }));
    await assentar();
    expect(faixa()).toBeNull();
    expect(grav.record).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHAVE_SID)).toBeNull();

    http.expectOne((r) => r.method === 'POST' && /\/condominios\/7\/suporte\/tela\/9\/encerrar$/.test(r.url)).flush({});
  });

  it('encerrada pelo servidor: para de gravar e a faixa some', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    rt.servidor('tela:estado', ESTADO({ status: 'encerrada', motivo: 'teto de 60 min' }));
    await assentar();
    expect(grav.parar).toHaveBeenCalledTimes(1);
    expect(faixa()).toBeNull();
  });

  describe('comandos', () => {
    let botao: HTMLButtonElement;
    let campo: HTMLInputElement;
    let clique: jest.Mock;
    let input: jest.Mock;

    async function ativar(controle: boolean) {
      await montarFaixa();
      botao = document.createElement('button');
      campo = document.createElement('input');
      document.body.append(botao, campo);
      clique = jest.fn();
      input = jest.fn();
      botao.addEventListener('click', clique);
      campo.addEventListener('input', input);
      grav.nos.set(50, botao);
      grav.nos.set(51, campo);
      rt.servidor('tela:estado', ESTADO({ controle }));
      await assentar();
    }

    it('com controle: clicar chama click() e digitar dispara input no nó do mirror', async () => {
      await ativar(true);
      rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 50 });
      rt.servidor('tela:comando', { sid: 9, tipo: 'digitar', alvo: 51, valor: 'Bloco B' });
      expect(clique).toHaveBeenCalledTimes(1);
      expect(input).toHaveBeenCalledTimes(1);
      expect(campo.value).toBe('Bloco B');
    });

    it('sem controle: clicar, digitar e rolar são ignorados; destacar vale', async () => {
      await ativar(false);
      rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 50 });
      rt.servidor('tela:comando', { sid: 9, tipo: 'digitar', alvo: 51, valor: 'x' });
      expect(clique).not.toHaveBeenCalled();
      expect(campo.value).toBe('');
      rt.servidor('tela:comando', { sid: 9, tipo: 'destacar', alvo: 50 });
      expect(document.querySelector('[data-tela-destaque]')).not.toBeNull();
    });

    it('outra sessão, nó inexistente ou sessão só pedida: ignorado', async () => {
      await ativar(true);
      rt.servidor('tela:comando', { sid: 10, tipo: 'clicar', alvo: 50 });
      rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 999 });
      rt.servidor('tela:comando', { sid: 9, tipo: 'apagar', alvo: 50 });
      expect(clique).not.toHaveBeenCalled();
      rt.servidor('tela:estado', ESTADO({ status: 'pedida', controle: true }));
      await assentar();
      rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 50 });
      expect(clique).not.toHaveBeenCalled();
    });

    it('link externo é bloqueado', async () => {
      await ativar(true);
      const a = document.createElement('a');
      a.href = 'https://exemplo.com';
      const abriu = jest.fn((e: Event) => e.preventDefault());
      a.addEventListener('click', abriu);
      document.body.appendChild(a);
      grav.nos.set(60, a);
      rt.servidor('tela:comando', { sid: 9, tipo: 'clicar', alvo: 60 });
      expect(abriu).not.toHaveBeenCalled();
    });
  });

  describe('snapshot pedido pela operadora', () => {
    it('pedido antes do estado ativo: nada sai; ao ficar ativa com a faixa, o snapshot inicial responde', async () => {
      await montarFaixa();
      rt.servidor('tela:snapshot-pedido', { sid: 9 });
      expect(rt.de('tela:snapshot')).toHaveLength(0);
      rt.servidor('tela:estado', ESTADO({ status: 'pedida' }));
      await assentar();
      rt.servidor('tela:snapshot-pedido', { sid: 9 });
      expect(rt.de('tela:snapshot')).toHaveLength(0);
      rt.servidor('tela:estado', ESTADO());
      await assentar();
      expect(rt.de('tela:snapshot')).toHaveLength(1);
    });

    it('gravando: cada pedido gera um snapshot completo novo', async () => {
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO());
      await assentar();
      rt.servidor('tela:snapshot-pedido', { sid: 9 });
      expect((grav.record as any).takeFullSnapshot).toHaveBeenCalledTimes(1);
      expect(rt.de('tela:snapshot')).toHaveLength(2);
      rt.servidor('tela:snapshot-pedido', { sid: 10 }); // outra sessão
      expect(rt.de('tela:snapshot')).toHaveLength(2);
    });

    it('snapshot interno do rrweb com algo pendente: sai só ele (sem lote velho antes nem snapshot velho depois)', async () => {
      jest.useFakeTimers();
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO());
      await jest.advanceTimersByTimeAsync(0);
      await assentar();
      expect(rt.de('tela:snapshot')).toHaveLength(1);
      // Sem conexão: o lote não sai e o próximo envio precisa de snapshot novo.
      rt.conectado.set(false);
      grav.estado.opcoes.emit({ type: 3, timestamp: 2, data: { n: 'perdido' } });
      await jest.advanceTimersByTimeAsync(LOTE_MS);
      rt.conectado.set(true);
      grav.estado.opcoes.emit({ type: 3, timestamp: 3, data: { n: 'antigo' } });
      // O rrweb tira um snapshot por conta própria (checkout) antes do próximo lote.
      grav.snapshot('interno');
      await jest.advanceTimersByTimeAsync(LOTE_MS * 2);
      const snaps = rt.de('tela:snapshot').slice(1).map((p: any) => JSON.parse(p.dados));
      expect(snaps).toHaveLength(1);
      expect(snaps[0][1].data.extra).toBe('interno');
      expect((grav.record as any).takeFullSnapshot).not.toHaveBeenCalled();
      expect(rt.de('tela:eventos')).toEqual([]);
    });
  });

  describe('logout com sessão aberta', () => {
    it('avisa a API (encerrar) antes de o token sair', async () => {
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO());
      await assentar();
      expect(saidas).toHaveLength(1);
      saidas.forEach((cb) => cb());
      expect(grav.parar).toHaveBeenCalled();
      expect(svc.sessao()).toBeNull();
      await assentar();
      expect(faixa()).toBeNull();
      http.expectOne((r) => r.method === 'POST' && /\/condominios\/7\/suporte\/tela\/9\/encerrar$/.test(r.url)).flush({});
    });

    it('sem sessão aberta, o logout não chama a API da tela', async () => {
      await montarFaixa();
      saidas.forEach((cb) => cb());
      http.expectNone((r) => /suporte\/tela/.test(r.url));
    });
  });

  describe('pedir pelo chat', () => {
    it('anuncia o console, espera o ack e só então pede com o id do socket', async () => {
      await montarFaixa();
      rt.anunciarConsole.mockClear();
      const p = svc.pedir(5);
      await assentar();
      expect(rt.anunciarConsole).toHaveBeenCalledTimes(1);
      const req = http.expectOne((r) => r.method === 'POST' && /\/condominios\/7\/suporte\/tela\/pedir$/.test(r.url));
      expect(req.request.body).toEqual({ socketId: 'sock-1', idConversa: 5 });
      req.flush({ id: 9, status: 'pedida', controle: 0, operador_nome: null });
      await expect(p).resolves.toBe(true);
      await assentar();
      expect(textoFaixa()).toBe('Aguardando o suporte da Prestare…');
    });

    it('sem a faixa montada não pede nem se anuncia', async () => {
      await expect(svc.pedir(5)).resolves.toBe(false);
      expect(rt.anunciarConsole).not.toHaveBeenCalled();
      http.expectNone(() => true);
    });

    it('sem o ack do console:onde não pede', async () => {
      await montarFaixa();
      rt.anunciarConsole.mockResolvedValueOnce(null);
      await expect(svc.pedir(5)).resolves.toBe(false);
      http.expectNone(() => true);
      expect(svc.erroPedido()).toMatch(/Sem conexão/);
    });
  });

  describe('F5 e reconexão', () => {
    it('com o sid guardado: anuncia, retoma e manda snapshot novo quando ativa', async () => {
      sessionStorage.setItem(CHAVE_SID, JSON.stringify({ sid: 9, chave: '1:7' }));
      rt.respostaRetomar = () => ({ ok: true, estado: ESTADO() });
      await montarFaixa();
      expect(rt.emitirComAck).toHaveBeenCalledWith('tela:retomar', { sid: 9 });
      expect(rt.anunciarConsole.mock.invocationCallOrder[0]).toBeLessThan(rt.emitirComAck.mock.invocationCallOrder[0]);
      await assentar();
      expect(textoFaixa()).toBe('Suporte da Prestare (Ana) está vendo esta tela');
      expect(rt.de('tela:snapshot').length).toBeGreaterThanOrEqual(1);
    });

    it('sid de outra pessoa no storage é ignorado', async () => {
      sessionStorage.setItem(CHAVE_SID, JSON.stringify({ sid: 9, chave: '2:7' }));
      await montarFaixa();
      expect(rt.emitirComAck).not.toHaveBeenCalled();
    });

    it('socket antigo ainda aberto: tenta de novo a cada 5 s até o ack ok', async () => {
      jest.useFakeTimers();
      sessionStorage.setItem(CHAVE_SID, JSON.stringify({ sid: 9, chave: '1:7' }));
      let vezes = 0;
      rt.respostaRetomar = () => (++vezes < 3 ? { ok: false, erro: 'a sessão está em outra aba aberta' } : { ok: true, estado: ESTADO({ status: 'pedida' }) });
      await montarFaixa();
      expect(vezes).toBe(1);
      await jest.advanceTimersByTimeAsync(RETOMAR_INTERVALO_MS);
      expect(vezes).toBe(2);
      await jest.advanceTimersByTimeAsync(RETOMAR_INTERVALO_MS);
      expect(vezes).toBe(3);
      await assentar();
      expect(textoFaixa()).toBe('Aguardando o suporte da Prestare…');
      await jest.advanceTimersByTimeAsync(RETOMAR_INTERVALO_MS * 3);
      expect(vezes).toBe(3);
    });

    it('sessão que não existe mais: limpa o sid guardado', async () => {
      sessionStorage.setItem(CHAVE_SID, JSON.stringify({ sid: 9, chave: '1:7' }));
      rt.respostaRetomar = () => ({ ok: false, erro: 'sessão não encontrada' });
      await montarFaixa();
      await assentar();
      expect(sessionStorage.getItem(CHAVE_SID)).toBeNull();
      expect(faixa()).toBeNull();
    });

    it('reconexão do socket com sessão ativa: retoma no socket novo', async () => {
      await montarFaixa();
      rt.servidor('tela:estado', ESTADO());
      await assentar();
      rt.socketId = 'sock-2';
      rt.servidor('connect', undefined);
      await assentar();
      expect(rt.emitirComAck).toHaveBeenCalledWith('tela:retomar', { sid: 9 });
    });
  });

  it('logout (troca de sessão) para a gravação na hora', async () => {
    await montarFaixa();
    rt.servidor('tela:estado', ESTADO());
    await assentar();
    info.set(null);
    await assentar();
    expect(grav.parar).toHaveBeenCalled();
    expect(faixa()).toBeNull();
  });
});
