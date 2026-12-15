import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { DeliveryApi } from './delivery.service';
import { DeliveryAlertasService, SinalDelivery } from './delivery-alertas.service';

describe('DeliveryAlertasService', () => {
  let tocar: jest.Mock;
  let s: DeliveryAlertasService;
  let info: { id_condominio: number } | null;
  let resumo: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    tocar = jest.fn();
    info = { id_condominio: 1 };
    resumo = jest.fn(() => of({ ativos: {} }));
    TestBed.configureTestingModule({
      providers: [
        { provide: SinalDelivery, useValue: { tocar } },
        { provide: AuthService, useValue: { porteiroInfo: () => info } },
        { provide: DeliveryApi, useValue: { resumo } },
      ],
    });
    s = TestBed.inject(DeliveryAlertasService);
  });
  afterEach(() => {
    s.parar();
    jest.useRealTimers();
  });

  /** Próximas leituras do resumo (uma por chamada). */
  function proximas(...lista: Record<string, number>[]) {
    for (const ativos of lista) resumo.mockReturnValueOnce(of({ ativos }));
  }

  it('primeira leitura não toca e conta os pendentes', () => {
    s.aplicarResumo({ CHEGOU: 1 });
    expect(tocar).toHaveBeenCalledTimes(0);
    expect(s.pendentes()).toBe(1);
  });

  it('toca quando CHEGOU ou AUTORIZADA sobe', () => {
    s.aplicarResumo({ CHEGOU: 1 });
    s.aplicarResumo({ CHEGOU: 2 });
    expect(tocar).toHaveBeenCalledTimes(1);
    s.aplicarResumo({ CHEGOU: 2, AUTORIZADA: 1 });
    expect(tocar).toHaveBeenCalledTimes(2);
    s.aplicarResumo({ CHEGOU: 2, AUTORIZADA: 1 });
    expect(tocar).toHaveBeenCalledTimes(2);
  });

  it('ação local silencia por 8 s', () => {
    s.aplicarResumo({ CHEGOU: 1 });
    s.aplicarResumo({ CHEGOU: 2 });
    s.aplicarResumo({ CHEGOU: 2, AUTORIZADA: 1 });
    s.marcarAcaoLocal();
    s.aplicarResumo({ CHEGOU: 3, AUTORIZADA: 1 });
    expect(tocar).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(8_001);
    s.aplicarResumo({ CHEGOU: 4, AUTORIZADA: 1 });
    expect(tocar).toHaveBeenCalledTimes(3);
  });

  it('ação local: a próxima leitura, mesmo 12 s depois, só refaz a base; a seguinte vinda de fora toca', () => {
    s.aplicarResumo({ CHEGOU: 1 });
    s.marcarAcaoLocal();
    jest.advanceTimersByTime(12_000);
    s.aplicarResumo({ CHEGOU: 1, AUTORIZADA: 1 });
    expect(tocar).not.toHaveBeenCalled();
    s.aplicarResumo({ CHEGOU: 1, AUTORIZADA: 2 });
    expect(tocar).toHaveBeenCalledTimes(1);
  });

  it('atualizarAgora consulta na hora e, depois da ação local, só refaz a base', () => {
    proximas({ CHEGOU: 1 }, { CHEGOU: 1, AUTORIZADA: 1 }, { CHEGOU: 1, AUTORIZADA: 2 });
    s.iniciar();
    expect(resumo).toHaveBeenCalledTimes(1);
    s.marcarAcaoLocal();
    jest.advanceTimersByTime(9_000); // PATCH demorado: o silêncio de 8 s já passou
    s.atualizarAgora();
    expect(resumo).toHaveBeenCalledTimes(2);
    expect(s.pendentes()).toBe(2);
    expect(tocar).not.toHaveBeenCalled();
    jest.advanceTimersByTime(20_000); // leitura periódica com novidade de fora
    expect(tocar).toHaveBeenCalledTimes(1);
  });

  it('atualizarAgora sem o acompanhamento iniciado não consulta', () => {
    s.atualizarAgora();
    expect(resumo).not.toHaveBeenCalled();
  });

  it('resposta atrasada de uma leitura mais antiga é ignorada (não vira base velha)', () => {
    const lenta = new Subject<{ ativos: Record<string, number> }>();
    proximas({ CHEGOU: 1 });
    s.iniciar();
    resumo.mockReturnValueOnce(lenta); // leitura periódica que demora
    jest.advanceTimersByTime(20_000);
    proximas({ CHEGOU: 2 });
    s.marcarAcaoLocal();
    s.atualizarAgora(); // já com a ação do porteiro
    lenta.next({ ativos: { CHEGOU: 1 } }); // chega depois, com o estado de antes
    expect(s.pendentes()).toBe(2);
    proximas({ CHEGOU: 2 });
    jest.advanceTimersByTime(20_000);
    expect(tocar).not.toHaveBeenCalled();
  });

  it('troca de condomínio zera base e contador; a primeira leitura do novo não toca', () => {
    proximas({ CHEGOU: 3 }, { CHEGOU: 1 }, { CHEGOU: 2 });
    s.iniciar();
    expect(s.pendentes()).toBe(3);
    info = { id_condominio: 2 };
    jest.advanceTimersByTime(20_000);
    expect(tocar).not.toHaveBeenCalled();
    expect(s.pendentes()).toBe(1);
    jest.advanceTimersByTime(20_000);
    expect(tocar).toHaveBeenCalledTimes(1);
  });

  it('resposta do condomínio anterior que chega depois da troca é descartada', () => {
    const lenta = new Subject<{ ativos: Record<string, number> }>();
    proximas({ CHEGOU: 1 });
    s.iniciar();
    resumo.mockReturnValueOnce(lenta);
    jest.advanceTimersByTime(20_000);
    info = { id_condominio: 2 };
    proximas({ CHEGOU: 5 });
    jest.advanceTimersByTime(20_000);
    lenta.next({ ativos: { CHEGOU: 9 } });
    expect(s.pendentes()).toBe(5);
    expect(tocar).not.toHaveBeenCalled();
  });

  it('AGENDADA não conta em pendentes', () => {
    s.aplicarResumo({ AGENDADA: 5 });
    expect(s.pendentes()).toBe(0);
  });

  it('soma CHEGOU, AGUARDANDO_AUTORIZACAO, AUTORIZADA e RETIRADA_NA_PORTARIA', () => {
    s.aplicarResumo({ CHEGOU: 1, AGUARDANDO_AUTORIZACAO: 2, AUTORIZADA: 3, RETIRADA_NA_PORTARIA: 4 });
    expect(s.pendentes()).toBe(10);
  });
});

describe('SinalDelivery', () => {
  const original = (globalThis as { AudioContext?: unknown }).AudioContext;
  let instancias: ContextoFalso[];

  class ContextoFalso {
    state: 'suspended' | 'running' = 'suspended';
    currentTime = 0;
    destination = {};
    osciladores = 0;
    resume = jest.fn(() => {
      this.state = 'running';
      return Promise.resolve();
    });
    constructor() {
      instancias.push(this);
    }
    createOscillator() {
      this.osciladores++;
      return { frequency: { value: 0 }, connect: (g: unknown) => g, start: jest.fn(), stop: jest.fn() };
    }
    createGain() {
      return { gain: { value: 0 }, connect: (d: unknown) => d };
    }
  }

  beforeEach(() => {
    instancias = [];
    (globalThis as { AudioContext?: unknown }).AudioContext = ContextoFalso;
  });
  afterEach(() => {
    (globalThis as { AudioContext?: unknown }).AudioContext = original;
  });

  it('contexto suspenso: chama resume() e toca quando ele volta', async () => {
    const sinal = new SinalDelivery();
    sinal.tocar();
    const ctx = instancias[0];
    expect(ctx.resume).toHaveBeenCalled();
    expect(ctx.osciladores).toBe(0);
    await Promise.resolve();
    expect(ctx.osciladores).toBe(2);
    sinal.descartar();
  });

  it('vários avisos com o contexto suspenso tocam uma vez só quando ele volta', async () => {
    const sinal = new SinalDelivery();
    sinal.tocar();
    const ctx = instancias[0];
    ctx.state = 'suspended';
    sinal.tocar();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.osciladores).toBe(2);
    sinal.descartar();
  });

  it('contexto rodando toca na hora', () => {
    const sinal = new SinalDelivery();
    document.dispatchEvent(new Event('pointerdown')); // cria o contexto dentro do gesto
    const ctx = instancias[0];
    ctx.state = 'running';
    sinal.tocar();
    expect(ctx.osciladores).toBe(2);
    sinal.descartar();
  });

  it('o primeiro gesto na página destrava o áudio, uma vez só', async () => {
    const sinal = new SinalDelivery();
    document.dispatchEvent(new Event('pointerdown'));
    expect(instancias).toHaveLength(1);
    expect(instancias[0].resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    document.dispatchEvent(new Event('keydown'));
    expect(instancias[0].resume).toHaveBeenCalledTimes(1);
    sinal.descartar();
  });
});
