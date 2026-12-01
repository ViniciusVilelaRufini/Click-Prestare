import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ArrastavelDirective } from './arrastavel.directive';

@Component({
  standalone: true,
  imports: [ArrastavelDirective],
  template: `
    <div id="modal" psArrastavel>
      <div id="alca" data-arrastar>
        <h3 id="titulo">Capturando Foto</h3>
        <button id="fechar">x</button>
      </div>
      <div id="corpo">vídeo</div>
    </div>
  `,
})
class HostComponent {}

function ponteiro(alvo: Element, tipo: string, x: number, y: number, botao = 0) {
  const ev = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: botao });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  alvo.dispatchEvent(ev);
}

// Pedido do dono (01/12): poder segurar o bloco da câmera de captura e deixá-lo em outra posição.
describe('psArrastavel', () => {
  let fixture: ComponentFixture<HostComponent>;
  let modal: HTMLElement;
  let raiz: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    raiz = fixture.nativeElement;
    modal = raiz.querySelector('#modal')!;
    // Modal de 500x400 no centro de uma janela 1024x768.
    modal.getBoundingClientRect = () => ({ left: 262, top: 184, width: 500, height: 400, right: 762, bottom: 584, x: 262, y: 184, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  });

  it('arrasta pela alça (título): o deslocamento vai no translate', () => {
    ponteiro(raiz.querySelector('#titulo')!, 'pointerdown', 300, 200);
    ponteiro(modal, 'pointermove', 350, 230);
    expect(modal.style.translate).toBe('50px 30px');
    ponteiro(modal, 'pointerup', 350, 230);
    // Depois de soltar, mover o mouse não mexe mais.
    ponteiro(modal, 'pointermove', 500, 500);
    expect(modal.style.translate).toBe('50px 30px');
  });

  it('o segundo arrasto continua de onde parou', () => {
    ponteiro(raiz.querySelector('#alca')!, 'pointerdown', 300, 200);
    ponteiro(modal, 'pointermove', 320, 210);
    ponteiro(modal, 'pointerup', 320, 210);
    // O getBoundingClientRect real já incluiria o translate (20, 10).
    modal.getBoundingClientRect = () => ({ left: 282, top: 194, width: 500, height: 400, right: 782, bottom: 594, x: 282, y: 194, toJSON: () => ({}) }) as DOMRect;
    ponteiro(raiz.querySelector('#alca')!, 'pointerdown', 100, 100);
    ponteiro(modal, 'pointermove', 110, 120);
    expect(modal.style.translate).toBe('30px 30px');
  });

  it('não arrasta pelo botão de fechar nem pelo corpo (vídeo)', () => {
    ponteiro(raiz.querySelector('#fechar')!, 'pointerdown', 300, 200);
    ponteiro(modal, 'pointermove', 350, 230);
    expect(modal.style.translate).toBe('');
    ponteiro(raiz.querySelector('#corpo')!, 'pointerdown', 300, 300);
    ponteiro(modal, 'pointermove', 350, 330);
    expect(modal.style.translate).toBe('');
  });

  it('não deixa o modal sair da janela (a alça continua alcançável)', () => {
    ponteiro(raiz.querySelector('#titulo')!, 'pointerdown', 300, 200);
    // Para cima além do topo: o topo do modal para em 0.
    ponteiro(modal, 'pointermove', 300, -1000);
    expect(modal.style.translate).toBe('0px -184px');
    // Para a direita além da janela: sobram 48 px do modal visíveis.
    ponteiro(modal, 'pointermove', 5000, 200);
    expect(modal.style.translate).toBe('714px 0px');
  });

  it('botão direito não arrasta', () => {
    ponteiro(raiz.querySelector('#titulo')!, 'pointerdown', 300, 200, 2);
    ponteiro(modal, 'pointermove', 350, 230);
    expect(modal.style.translate).toBe('');
  });
});
