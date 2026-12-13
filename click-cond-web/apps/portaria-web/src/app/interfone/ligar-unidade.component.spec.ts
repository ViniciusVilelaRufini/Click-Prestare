import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { HOJE } from './interfone.testing';
import { InterfoneStore } from './interfone.store';
import { LigarUnidadeComponent } from './ligar-unidade.component';

function storeFalso() {
  return {
    hoje: signal(HOJE),
    emChamada: signal<unknown>(null),
    discando: signal(false),
    atendendo: signal<number | null>(null),
    ligar: jest.fn(() => Promise.resolve()),
  };
}

describe('LigarUnidadeComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('busca a unidade e LIGAR chama o store com o id e o rótulo', async () => {
    jest.useFakeTimers();
    try {
      const store = storeFalso();
      const aptos = { list: jest.fn(() => of([{ id: 10, bloco: 'A', apto: '101' }])) };
      TestBed.configureTestingModule({
        imports: [LigarUnidadeComponent],
        providers: [
          { provide: InterfoneStore, useValue: store },
          { provide: ApartamentosApi, useValue: aptos },
        ],
      });
      const fixture = TestBed.createComponent(LigarUnidadeComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector('input') as HTMLInputElement;
      input.value = '101';
      input.dispatchEvent(new Event('input'));
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      expect(aptos.list).toHaveBeenCalledWith('101');
      const ligar = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ligar')!;
      expect(el.textContent).toContain('Bloco A · Apto 101');
      ligar.click();
      expect(store.ligar).toHaveBeenCalledWith(10, 'Bloco A · Apto 101');

      store.emChamada.set({ id: 1 });
      fixture.detectChanges();
      expect(ligar.disabled).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('busca: "Buscando…" já na digitação, erro sem "nenhuma encontrada" e a mesma busca pode ir de novo', () => {
    jest.useFakeTimers();
    try {
      const aptos = { list: jest.fn() };
      aptos.list.mockReturnValueOnce(throwError(() => new Error('rede')));
      aptos.list.mockReturnValueOnce(of([{ id: 10, bloco: 'A', apto: '101' }]));
      TestBed.configureTestingModule({
        imports: [LigarUnidadeComponent],
        providers: [
          { provide: InterfoneStore, useValue: storeFalso() },
          { provide: ApartamentosApi, useValue: aptos },
        ],
      });
      const fixture = TestBed.createComponent(LigarUnidadeComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector('input') as HTMLInputElement;
      const digitar = (v: string) => {
        input.value = v;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };

      digitar('101');
      expect(el.querySelector('[data-teste="estado-busca"]')?.textContent).toContain('Buscando…');
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      expect(el.querySelector('[role="alert"]')?.textContent).toContain('Não foi possível buscar as unidades.');
      expect(el.textContent).not.toContain('Nenhuma unidade ou morador encontrado.');

      digitar('101');
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      expect(aptos.list).toHaveBeenCalledTimes(2);
      const ligar = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ligar')!;
      expect(ligar.getAttribute('aria-label')).toBe('Ligar para Bloco A · Apto 101');
    } finally {
      jest.useRealTimers();
    }
  });

  function montarSemBusca(hoje = HOJE) {
    const store = storeFalso();
    store.hoje.set(hoje);
    TestBed.configureTestingModule({
      imports: [LigarUnidadeComponent],
      providers: [
        { provide: InterfoneStore, useValue: store },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
      ],
    });
    const fixture = TestBed.createComponent(LigarUnidadeComponent);
    fixture.detectChanges();
    return { fixture, store, el: fixture.nativeElement as HTMLElement };
  }

  it('busca vazia mostra as unidades mais chamadas hoje e liga com um clique', () => {
    const { el, store, fixture } = montarSemBusca([
      { ...HOJE[0], id: 1 },
      { ...HOJE[0], id: 2 },
      { ...HOJE[0], id: 3, unidade: 'Bloco B · Apto 201', id_apartamento: 200 },
    ]);
    const sec = el.querySelector('[data-teste="frequentes"]') as HTMLElement;
    expect(sec.textContent).toContain('Mais chamadas hoje');
    expect(sec.textContent).toContain('2 chamadas');
    expect(sec.textContent).toContain('1 chamada');
    (sec.querySelector('button') as HTMLButtonElement).click();
    expect(store.ligar).toHaveBeenCalledWith(100, 'Bloco A · Apto 106');

    const input = el.querySelector('input') as HTMLInputElement;
    input.value = '10';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelector('[data-teste="frequentes"]')).toBeNull();
  });

  it('sem chamadas hoje mostra a dica de busca', () => {
    const { el } = montarSemBusca([]);
    expect(el.querySelector('[data-teste="frequentes"]')).toBeNull();
    expect(el.querySelector('[data-teste="dica-ligar"]')?.textContent).toContain('Digite o bloco');
  });
});

describe('LigarUnidadeComponent: unidade vaga', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('unidade sem morador mostra "sem morador com app" e o LIGAR desabilitado com tooltip; com morador segue ligando', () => {
    jest.useFakeTimers();
    try {
      const store = storeFalso();
      const aptos = {
        list: jest.fn(() =>
          of([
            { id: 10, bloco: 'B', apto: '104', qtdMoradores: 0 },
            { id: 11, bloco: 'B', apto: '105', qtdMoradores: 2 },
          ]),
        ),
      };
      TestBed.configureTestingModule({
        imports: [LigarUnidadeComponent],
        providers: [
          { provide: InterfoneStore, useValue: store },
          { provide: ApartamentosApi, useValue: aptos },
        ],
      });
      const fixture = TestBed.createComponent(LigarUnidadeComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const input = el.querySelector('input') as HTMLInputElement;
      input.value = 'B';
      input.dispatchEvent(new Event('input'));
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      const botoes = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Ligar');
      expect(botoes[0].disabled).toBe(true);
      expect(botoes[0].title).toBe('Unidade sem morador com app');
      expect(el.textContent).toContain('sem morador com app');
      expect(botoes[1].disabled).toBe(false);
      botoes[0].click();
      expect(store.ligar).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('LigarUnidadeComponent: busca pelo nome do morador', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('mostra o morador achado embaixo da unidade e LIGAR liga para a unidade dele', () => {
    jest.useFakeTimers();
    try {
      const store = storeFalso();
      const aptos = {
        list: jest.fn(() => of([{ id: 10, bloco: 'A', apto: '101', qtdMoradores: 2, moradoresEncontrados: ['Vinícius Rufini'] }])),
      };
      TestBed.configureTestingModule({
        imports: [LigarUnidadeComponent],
        providers: [
          { provide: InterfoneStore, useValue: store },
          { provide: ApartamentosApi, useValue: aptos },
        ],
      });
      const fixture = TestBed.createComponent(LigarUnidadeComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect((el.querySelector('input') as HTMLInputElement).placeholder).toBe('Bloco, apartamento ou morador');
      const input = el.querySelector('input') as HTMLInputElement;
      input.value = 'vinicius';
      input.dispatchEvent(new Event('input'));
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      expect(aptos.list).toHaveBeenCalledWith('vinicius');
      expect(el.querySelector('[data-teste="moradores-encontrados"]')?.textContent).toContain('Vinícius Rufini');
      const ligar = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Ligar')!;
      expect(ligar.getAttribute('aria-label')).toBe('Ligar para Bloco A · Apto 101 (Vinícius Rufini)');
      ligar.click();
      expect(store.ligar).toHaveBeenCalledWith(10, 'Bloco A · Apto 101');
    } finally {
      jest.useRealTimers();
    }
  });
});
