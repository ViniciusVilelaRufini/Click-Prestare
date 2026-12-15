import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub, TOKEN_SINDICO, INTERFONE_INATIVO } from '../delivery.testing';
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
        ...INTERFONE_INATIVO,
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

  it('título diz "Entregador chegou"', () => {
    expect(el.querySelector('h2')!.textContent!.trim()).toBe('Entregador chegou');
  });

  it('o campo Unidade ganha foco quando o formulário abre', () => {
    expect(document.activeElement).toBe(el.querySelector('input[aria-label="Unidade"]'));
  });

  it('abrir de novo com o formulário já aberto devolve o foco à Unidade', () => {
    (el.querySelector('input[name="registroObservacao"]') as HTMLInputElement).focus();
    store.abrirRegistro();
    fixture.detectChanges();
    expect(document.activeElement).toBe(el.querySelector('input[aria-label="Unidade"]'));
  });

  it('Enter sem destaque escolhe a correspondência exata única mesmo com outras sugestões (A1 entre A10…A14)', () => {
    store.unidadesRegistro.set([
      { id: 1, bloco: 'Bloco A', apto: '1' },
      ...[10, 11, 12, 13, 14].map((n) => ({ id: n, bloco: 'Bloco A', apto: String(n) })),
    ]);
    fixture.detectChanges();
    const input = digitar('a1');
    expect(el.querySelectorAll('[role="option"]').length).toBeGreaterThan(1);
    const ev = tecla(input, 'Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(store.registro.id_apartamento).toBe(1);
  });

  it('Enter sem destaque e sem correspondência exata não escolhe nada', () => {
    store.unidadesRegistro.set([10, 11].map((n) => ({ id: n, bloco: 'Bloco A', apto: String(n) })));
    fixture.detectChanges();
    const input = digitar('a1');
    const ev = tecla(input, 'Enter');
    expect(ev.defaultPrevented).toBe(true);
    expect(store.registro.id_apartamento).toBeNull();
  });

  describe('mesmo número em vários blocos', () => {
    beforeEach(() => {
      store.unidadesRegistro.set([
        { id: 21, bloco: 'Bloco B', apto: '102' },
        { id: 22, bloco: 'Bloco C', apto: '102' },
        { id: 23, bloco: 'Bloco D', apto: '102' },
      ]);
      fixture.detectChanges();
    });

    it('"102" + Enter não escolhe nada e avisa para escolher na lista', () => {
      const input = digitar('102');
      const ev = tecla(input, 'Enter');
      expect(ev.defaultPrevented).toBe(true);
      expect(store.registro.id_apartamento).toBeNull();
      expect(el.textContent).toContain('Mais de uma unidade — escolha na lista');
    });

    it('o aviso some ao digitar de novo', () => {
      const input = digitar('102');
      tecla(input, 'Enter');
      digitar('c102');
      expect(el.textContent).not.toContain('Mais de uma unidade');
    });

    it('ArrowDown + Enter escolhe a primeira (B/102)', () => {
      const input = digitar('102');
      tecla(input, 'ArrowDown');
      tecla(input, 'Enter');
      expect(store.registro.id_apartamento).toBe(21);
    });

    it('"c102" + Enter escolhe C/102', () => {
      const input = digitar('c102');
      tecla(input, 'Enter');
      expect(store.registro.id_apartamento).toBe(22);
    });
  });

  describe('Enter no entregador não envia o formulário', () => {
    const ATIVO = (id: number, nome: string) => ({ id, nome, status: 'ATIVO', veiculos: [] }) as any;
    const buscaEntregador = () => el.querySelector('input[name="registroBuscaEntregador"]') as HTMLInputElement;
    const digitarEntregador = (valor: string) => {
      const input = buscaEntregador();
      input.value = valor;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      return input;
    };

    it('busca com um só entregador livre: Enter escolhe ele', () => {
      store.entregadores.set([ATIVO(7, 'Zeca'), ATIVO(8, 'Ana'), { ...ATIVO(9, 'Zeca Bloqueado'), status: 'BLOQUEADO' }]);
      fixture.detectChanges();
      const ev = tecla(digitarEntregador('zeca'), 'Enter');
      expect(ev.defaultPrevented).toBe(true);
      expect(store.registro.id_entregador).toBe(7);
      expect(store.salvandoRegistro()).toBe(false);
    });

    it('busca com mais de um entregador livre: Enter não escolhe nem envia', () => {
      const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
      store.entregadores.set([ATIVO(7, 'Zeca'), ATIVO(8, 'Zeca Silva')]);
      fixture.detectChanges();
      const ev = tecla(digitarEntregador('zeca'), 'Enter');
      expect(ev.defaultPrevented).toBe(true);
      expect(store.registro.id_entregador).toBeNull();
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
    });

    it('cadastro rápido: Enter salva o entregador em vez de enviar o formulário', async () => {
      const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
      api.criarEntregador.mockReturnValue(of({ id: 50, nome: 'Novo', status: 'ATIVO', veiculos: [] }));
      botao('Cadastrar novo entregador')!.click();
      fixture.detectChanges();
      await fixture.whenStable(); // o ngModel dentro do <form> se registra de forma assíncrona
      const nome = el.querySelector('input[name="rapidoNome"]') as HTMLInputElement;
      nome.value = 'Novo';
      nome.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      const ev = tecla(nome, 'Enter');
      expect(ev.defaultPrevented).toBe(true);
      expect(api.criarEntregador).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Novo' }));
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
      expect(store.registro.id_entregador).toBe(50);
    });

    it('cadastro rápido: Enter no telefone, na placa e no CPF ou RG também salva', () => {
      const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
      botao('Cadastrar novo entregador')!.click();
      fixture.detectChanges();
      for (const nome of ['rapidoTelefone', 'rapidoPlaca', 'rapidoDocumento']) {
        const ev = tecla(el.querySelector(`input[name="${nome}"]`) as HTMLInputElement, 'Enter');
        expect(ev.defaultPrevented).toBe(true);
      }
      // sem nome: o próprio cadastro avisa, nada é enviado
      expect(store.erroRegistro()).toBe('Informe o nome do entregador.');
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
    });
  });

  it('documento do entregador aparece mascarado na lista e no escolhido; a busca diz que acha por documento', () => {
    store.entregadores.set([{ id: 7, nome: 'Zeca', status: 'ATIVO', veiculos: [], telefone: null, documento: '52998224725' }]);
    fixture.detectChanges();
    expect((el.querySelector('input[name="registroBuscaEntregador"]') as HTMLInputElement).placeholder).toBe('Nome, placa, telefone ou documento');
    expect(el.textContent).toContain('***.***.*47-25');
    expect(el.textContent).not.toContain('52998224725');
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Zeca')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(store.registro.id_entregador).toBe(7);
    expect(el.textContent).toContain('***.***.*47-25');
    expect(el.textContent).not.toContain('529.982');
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
        ...INTERFONE_INATIVO,
      ],
    });
    const store = TestBed.inject(DeliveryStore);
    store.buscaUnidade.set('a106');
    store.abrirRegistro();
    expect(store.buscaUnidade()).toBe('');
  });
});
