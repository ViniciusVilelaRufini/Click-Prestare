import { TestBed } from '@angular/core/testing';
import { DeliveryAlertasService, SinalDelivery } from './delivery-alertas.service';

describe('DeliveryAlertasService', () => {
  let tocar: jest.Mock;
  let s: DeliveryAlertasService;

  beforeEach(() => {
    jest.useFakeTimers();
    tocar = jest.fn();
    TestBed.configureTestingModule({ providers: [{ provide: SinalDelivery, useValue: { tocar } }] });
    s = TestBed.inject(DeliveryAlertasService);
  });
  afterEach(() => jest.useRealTimers());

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

  it('AGENDADA não conta em pendentes', () => {
    s.aplicarResumo({ AGENDADA: 5 });
    expect(s.pendentes()).toBe(0);
  });

  it('soma CHEGOU, AGUARDANDO_AUTORIZACAO, AUTORIZADA e RETIRADA_NA_PORTARIA', () => {
    s.aplicarResumo({ CHEGOU: 1, AGUARDANDO_AUTORIZACAO: 2, AUTORIZADA: 3, RETIRADA_NA_PORTARIA: 4 });
    expect(s.pendentes()).toBe(10);
  });
});
