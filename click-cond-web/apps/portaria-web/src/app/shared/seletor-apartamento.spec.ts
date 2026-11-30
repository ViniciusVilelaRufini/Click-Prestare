import { TestBed } from '@angular/core/testing';
import { SeletorApartamentoComponent } from './seletor-apartamento.component';

const APTOS = [
  { id: 1, bloco: 'A', apto: '101' },
  { id: 2, bloco: 'B', apto: '104' },
  { id: 3, bloco: 'B', apto: '201' },
];

function montar(valor: number | null = 0) {
  const f = TestBed.createComponent(SeletorApartamentoComponent);
  f.componentRef.setInput('apartamentos', APTOS);
  f.componentRef.setInput('valor', valor);
  const escolhidos: number[] = [];
  f.componentInstance.valorChange.subscribe((v) => escolhidos.push(v));
  f.detectChanges();
  const input = f.nativeElement.querySelector('input') as HTMLInputElement;
  return { f, input, escolhidos };
}

describe('SeletorApartamentoComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('filtra por "b 104" e escolhe a unidade', () => {
    const { f, input, escolhidos } = montar();
    input.dispatchEvent(new Event('focus'));
    f.detectChanges();
    input.value = 'b 104';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    const opcoes = Array.from(f.nativeElement.querySelectorAll('[role=option]')) as HTMLElement[];
    expect(opcoes).toHaveLength(1);
    opcoes[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(escolhidos).toEqual([2]);
  });

  it('mostra a unidade escolhida fora de foco', () => {
    const { input } = montar(2);
    expect(input.value).toContain('104');
  });

  it('Enter escolhe o primeiro da busca; Esc fecha só a lista', () => {
    const { f, input, escolhidos } = montar();
    input.dispatchEvent(new Event('focus'));
    input.value = '201';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    input.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(f.componentInstance.aberto()).toBe(false);
    input.dispatchEvent(new Event('focus'));
    input.value = '201';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(escolhidos).toEqual([3]);
  });

  it('marca o campo como inválido', () => {
    const { f, input } = montar();
    f.componentRef.setInput('invalido', true);
    f.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.className).toContain('border-rose-500');
  });

  const tecla = (el: Element, key: string) => {
    const ev = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
    el.dispatchEvent(ev);
    return ev;
  };

  it('foco + Enter com a busca vazia não emite nada (nem com unidade já escolhida)', () => {
    const { f, input, escolhidos } = montar(2);
    input.dispatchEvent(new Event('focus'));
    f.detectChanges();
    tecla(input, 'Enter');
    expect(escolhidos).toEqual([]);
  });

  it('setas movem o destaque, Enter escolhe o destacado e há aria-activedescendant/controls/listbox/option', () => {
    const { f, input, escolhidos } = montar();
    input.dispatchEvent(new Event('focus'));
    f.detectChanges();
    tecla(input, 'ArrowDown');
    tecla(input, 'ArrowDown');
    f.detectChanges();
    const lista = f.nativeElement.querySelector('[role=listbox]') as HTMLElement;
    expect(input.getAttribute('aria-controls')).toBe(lista.id);
    const opcoes = Array.from(lista.querySelectorAll('[role=option]')) as HTMLElement[];
    expect(input.getAttribute('aria-activedescendant')).toBe(opcoes[1].id);
    expect(opcoes[1].getAttribute('aria-selected')).toBe('true');
    // ↑ a partir do 2º item vai ao 1º; ↑ de novo dá a volta para o último (id 3).
    tecla(input, 'ArrowUp');
    tecla(input, 'ArrowUp');
    f.detectChanges();
    tecla(input, 'Enter');
    expect(escolhidos).toEqual([3]);
  });

  it('mousedown no container da lista (barra de rolagem) é cancelado, para o campo não perder o foco', () => {
    const { f, input } = montar();
    input.dispatchEvent(new Event('focus'));
    f.detectChanges();
    const lista = f.nativeElement.querySelector('[role=listbox]') as HTMLElement;
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    lista.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
