import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmService } from './confirm.service';
import { ConfirmHostComponent } from './confirm-host.component';
import { fecharComEsc } from './fechar-com-esc';

function esc() {
  const ev = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
  document.dispatchEvent(ev);
  return ev;
}

@Component({ selector: 'app-teste-esc', standalone: true, template: '' })
class TesteEscComponent {
  readonly gaveta = signal(true);
  readonly camera = signal(true);
  constructor() {
    fecharComEsc(() => this.gaveta(), () => this.gaveta.set(false));
    fecharComEsc(() => this.camera(), () => this.camera.set(false), 10);
  }
}

describe('fecharComEsc', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('fecha só a camada de cima por Esc (câmera antes do drawer)', () => {
    const f = TestBed.createComponent(TesteEscComponent);
    esc();
    expect(f.componentInstance.camera()).toBe(false);
    expect(f.componentInstance.gaveta()).toBe(true);
    esc();
    expect(f.componentInstance.gaveta()).toBe(false);
  });

  it('não faz nada com a camada fechada', () => {
    const f = TestBed.createComponent(TesteEscComponent);
    f.componentInstance.gaveta.set(false);
    f.componentInstance.camera.set(false);
    expect(() => esc()).not.toThrow();
  });

  it('com confirmação aberta, o Esc fecha só a confirmação e deixa o drawer', () => {
    TestBed.createComponent(ConfirmHostComponent); // host registra o Esc dele primeiro
    const f = TestBed.createComponent(TesteEscComponent);
    f.componentInstance.camera.set(false);
    const confirm = TestBed.inject(ConfirmService);
    const p = confirm.ask({ title: 't', message: 'm' });
    esc();
    expect(confirm.state()).toBeNull();
    expect(f.componentInstance.gaveta()).toBe(true);
    return expect(p).resolves.toBe(false);
  });

  it('para de ouvir quando o componente é destruído', () => {
    const f = TestBed.createComponent(TesteEscComponent);
    f.destroy();
    expect(() => esc()).not.toThrow();
    expect(f.componentInstance.gaveta()).toBe(true);
  });
});
