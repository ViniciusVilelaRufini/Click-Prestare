import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub, TOKEN_SINDICO } from '../delivery.testing';
import { DeliveryRegistroComponent } from './delivery-registro.component';

describe('DeliveryRegistroComponent', () => {
  let store: DeliveryStore;
  let el: HTMLElement;
  let fixture: ReturnType<typeof TestBed.createComponent<DeliveryRegistroComponent>>;

  const botao = (texto: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;
  const digitar = (valor: string) => {
    const input = el.querySelector('input[aria-label="Unidade"]') as HTMLInputElement;
    input.value = valor;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return input;
  };
  const tecla = (input: HTMLInputElement, key: string) => {
    const ev = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
    input.dispatchEvent(ev);
    fixture.detectChanges();
    return ev;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DeliveryRegistroComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    store = TestBed.inject(DeliveryStore);
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.listUnidades.mockReturnValue(of([
      { id: 1, bloco: 'Bloco A', apto: '106' },
      { id: 2, bloco: 'Bloco B', apto: '202' },
    ]));
    store.abrirRegistro();
    fixture = TestBed.createComponent(DeliveryRegistroComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  it('digitar "a106" mostra a opção e Enter escolhe sem enviar o formulário', () => {
    const input = digitar('a106');
    const opcoes = el.querySelectorAll('[role="listbox"] [role="option"]');
    expect(opcoes).toHaveLength(1);
    expect(opcoes[0].textContent).toContain('Bloco A · Apto 106');
    const ev = tecla(input, 'Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(store.registro.id_apartamento).toBe(1);
    expect(store.buscaUnidade()).toBe('');
    expect(el.textContent).toContain('Bloco A · Apto 106');
    expect(botao('Trocar')).toBeTruthy();
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('setas movem a opção destacada e Enter escolhe a destacada', () => {
    const input = digitar('b');
    const opcoes = Array.from(el.querySelectorAll('[role="option"]'));
    expect(opcoes.length).toBeGreaterThan(0);
    tecla(input, 'ArrowDown');
    const ativo = input.getAttribute('aria-activedescendant');
    expect(ativo).toBeTruthy();
    expect(el.querySelector(`#${ativo}`)?.getAttribute('role')).toBe('option');
    tecla(input, 'Enter');
    expect(store.registro.id_apartamento).toBe(2);
  });

  it('Trocar volta para a busca', () => {
    store.escolherUnidade(1);
    fixture.detectChanges();
    botao('Trocar')!.click();
    fixture.detectChanges();
    expect(store.registro.id_apartamento).toBeNull();
    expect(el.querySelector('input[aria-label="Unidade"]')).toBeTruthy();
  });

  it('clicar "Rappi" grava a plataforma e marca o botão', () => {
    botao('Rappi')!.click();
    fixture.detectChanges();
    expect(store.registro.plataforma).toBe('Rappi');
    expect(botao('Rappi')!.getAttribute('aria-pressed')).toBe('true');
    expect(botao('iFood')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('"Outra" mostra o input de plataforma', () => {
    expect(el.querySelector('input[name="registroPlataformaOutra"]')).toBeNull();
    botao('Outra')!.click();
    fixture.detectChanges();
    expect(el.querySelector('input[name="registroPlataformaOutra"]')).toBeTruthy();
    expect(botao('Outra')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('plataforma fora da lista deixa "Outra" marcada', () => {
    store.registro.plataforma = 'Lalamove';
    fixture.detectChanges();
    expect(botao('Outra')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('"Morador busca na portaria" esconde a autorização e muda o botão', () => {
    expect(el.textContent).toContain('Pedir ao morador pelo app');
    botao('Morador busca na portaria')!.click();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Pedir ao morador pelo app');
    expect((el.querySelector('button[type="submit"]') as HTMLElement).textContent).toContain('Registrar e deixar na portaria');
  });

  it('"Morador já autorizou" muda o botão para liberar subida', () => {
    expect((el.querySelector('button[type="submit"]') as HTMLElement).textContent).toContain('Registrar e pedir autorização');
    botao('Morador já autorizou (ligação/interfone)')!.click();
    fixture.detectChanges();
    expect((el.querySelector('button[type="submit"]') as HTMLElement).textContent).toContain('Registrar e liberar subida');
  });
});

describe('DeliveryStore.abrirRegistro', () => {
  it('limpa a busca de unidade', () => {
    TestBed.configureTestingModule({
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    const store = TestBed.inject(DeliveryStore);
    store.buscaUnidade.set('a106');
    store.abrirRegistro();
    expect(store.buscaUnidade()).toBe('');
  });
});
