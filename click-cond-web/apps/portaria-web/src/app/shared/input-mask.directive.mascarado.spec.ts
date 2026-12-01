import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { InputMaskDirective } from './input-mask.directive';

/**
 * Documento que veio mascarado da API (`***.***.*46-87`): a máscara de
 * digitação tirava os `*` e formatava os 4 dígitos restantes como um CPF pela
 * metade ("468.7"). O valor mascarado aparece como veio e, se o operador
 * mexer nele sem apagar a máscara, o modelo continua com `*` — o
 * `documentoParaEnvio` o descarta e nenhum pedaço vira o documento.
 */
@Component({
  standalone: true,
  imports: [FormsModule, InputMaskDirective],
  template: `<input appMask="cpfCnpj" [(ngModel)]="doc" />`,
})
class HostComponent {
  doc: string | null = '***.***.*46-87';
}

describe('InputMaskDirective — documento mascarado', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function montar() {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    return { fixture, input };
  }

  it('mostra o valor mascarado como veio, sem virar "468.7"', async () => {
    const { input } = await montar();
    expect(input.value).toBe('***.***.*46-87');
  });

  it('digitar sobre o mascarado não transforma o modelo num pedaço de CPF', async () => {
    const { fixture, input } = await montar();
    input.value = '***.***.*46-871';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.doc).toContain('*');
  });

  it('documento digitado do zero continua com a máscara de CPF', async () => {
    const { fixture, input } = await montar();
    input.value = '52998224725';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('529.982.247-25');
    expect(fixture.componentInstance.doc).toBe('529.982.247-25');
  });
});
