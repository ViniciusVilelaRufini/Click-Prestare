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
});
