import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { FACIAIS_LIGAR } from './interfone.testing';
import { InterfoneApi } from './interfone.api';
import { InterfoneStore } from './interfone.store';
import { LigarFacialComponent } from './ligar-facial.component';

function storeFalso() {
  return {
    emChamada: signal<unknown>(null),
    discando: signal(false),
    atendendo: signal<number | null>(null),
    ligarFacial: jest.fn(() => Promise.resolve()),
  };
}

function render(api: { faciaisParaLigar: jest.Mock }, store = storeFalso()) {
  TestBed.configureTestingModule({
    imports: [LigarFacialComponent],
    providers: [
      { provide: InterfoneStore, useValue: store },
      { provide: InterfoneApi, useValue: api },
    ],
  });
  const fixture = TestBed.createComponent(LigarFacialComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const ligarPara = (nome: string) => el.querySelector(`button[aria-label="Ligar para ${nome}"]`) as HTMLButtonElement | null;
  return { fixture, el, store, ligarPara };
}

describe('LigarFacialComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.useRealTimers();
  });

  it('lista os faciais com o estado na central; LIGAR chama o store com o id e o nome', () => {
    const api = { faciaisParaLigar: jest.fn(() => of([...FACIAIS_LIGAR])) };
    const { el, store, ligarPara } = render(api);
    expect(el.textContent).toContain('Ligar para o facial');
    expect(el.textContent).toContain('Facial principal');
    expect(el.textContent).toContain('Conectado');
    expect(el.textContent).toContain('Desconectado');
    ligarPara('Facial principal')!.click();
    expect(store.ligarFacial).toHaveBeenCalledWith(12, 'Facial principal');
  });

  it('facial fora da central: LIGAR desabilitado, com o motivo', () => {
    const api = { faciaisParaLigar: jest.fn(() => of([...FACIAIS_LIGAR])) };
    const { store, ligarPara } = render(api);
    const b = ligarPara('Garagem')!;
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('title')).toBe('O facial não está conectado à central agora.');
    b.click();
    expect(store.ligarFacial).not.toHaveBeenCalled();
  });

  it('com chamada em andamento, discando ou atendendo: LIGAR desabilitado', () => {
    const api = { faciaisParaLigar: jest.fn(() => of([...FACIAIS_LIGAR])) };
    const { fixture, store, ligarPara } = render(api);
    expect(ligarPara('Facial principal')!.disabled).toBe(false);
    store.emChamada.set({ id: 1 });
    fixture.detectChanges();
    expect(ligarPara('Facial principal')!.disabled).toBe(true);
    store.emChamada.set(null);
    store.discando.set(true);
    fixture.detectChanges();
    expect(ligarPara('Facial principal')!.disabled).toBe(true);
  });

  it('sem facial configurado: diz que não há; erro na lista: avisa e tenta de novo', () => {
    const vazio = render({ faciaisParaLigar: jest.fn(() => of([])) });
    expect(vazio.el.querySelector('[data-teste="sem-faciais"]')?.textContent).toContain('Nenhum facial com interfone');
    TestBed.resetTestingModule();

    const api = { faciaisParaLigar: jest.fn() };
    api.faciaisParaLigar.mockReturnValueOnce(throwError(() => new Error('rede'))).mockReturnValueOnce(of([...FACIAIS_LIGAR]));
    const { fixture, el } = render(api);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Não foi possível carregar os faciais.');
    const tentar = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Tentar de novo')!;
    tentar.click();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toContain('Facial principal');
  });

  it('atualiza o estado na central a cada minuto (o timer grava em signal) e para ao destruir', () => {
    jest.useFakeTimers();
    const api = { faciaisParaLigar: jest.fn() };
    api.faciaisParaLigar
      .mockReturnValueOnce(of([...FACIAIS_LIGAR]))
      .mockReturnValueOnce(of([{ id: 13, nome: 'Garagem', registrado: true }, FACIAIS_LIGAR[1]]));
    const { fixture, ligarPara } = render(api);
    expect(ligarPara('Garagem')!.disabled).toBe(true);
    jest.advanceTimersByTime(60_000);
    fixture.detectChanges();
    expect(api.faciaisParaLigar).toHaveBeenCalledTimes(2);
    expect(ligarPara('Garagem')!.disabled).toBe(false);
    fixture.destroy();
    jest.advanceTimersByTime(120_000);
    expect(api.faciaisParaLigar).toHaveBeenCalledTimes(2);
  });
});
