import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import type { ChamadaIa } from './central-api';
import { CentralComIaComponent } from './central-com-ia.component';
import { CentralStore } from './central.store';
import { CHAMADA_IA } from './central.testing';

describe('CentralComIaComponent', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-28T13:12:40.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  function montar(lista: ChamadaIa[]) {
    const store = { comIa: signal<ChamadaIa[]>(lista) };
    TestBed.configureTestingModule({ imports: [CentralComIaComponent], providers: [{ provide: CentralStore, useValue: store }] });
    const f = TestBed.createComponent(CentralComIaComponent);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, store };
  }

  it('mostra condomínio, unidade, portão e há quanto tempo a IA está na conversa, e o tempo anda', () => {
    const { f, el } = montar([CHAMADA_IA, { ...CHAMADA_IA, id: 62, unidade: '', portao: null, ia_iniciada_em: '2026-11-28T13:12:35.000Z' }]);
    const itens = el.querySelectorAll('li');
    expect(itens).toHaveLength(2);
    expect(itens[0].textContent).toContain('Residencial Boa Vista');
    expect(itens[0].textContent).toContain('Bloco B · Apto 204');
    expect(itens[0].textContent).toContain('Portão social');
    expect(itens[0].querySelector('[data-teste="ha-quanto"]')!.textContent!.trim()).toBe('2 min');
    // Visitante que discou a portaria: sem unidade.
    expect(itens[1].textContent).toContain('Portaria');
    expect(itens[1].querySelector('[data-teste="ha-quanto"]')!.textContent!.trim()).toBe('agora');
    expect(el.querySelector('[data-teste="total-com-ia"]')!.textContent!.trim()).toBe('2');
    jest.advanceTimersByTime(30_000);
    f.detectChanges();
    expect(itens[1].querySelector('[data-teste="ha-quanto"]')!.textContent!.trim()).toBe('35 s');
  });

  it('sem chamada na IA, o bloco não aparece', () => {
    const { f, el, store } = montar([]);
    expect(el.querySelector('section')).toBeNull();
    store.comIa.set([CHAMADA_IA]);
    f.detectChanges();
    expect(el.querySelector('section')).not.toBeNull();
  });
});
