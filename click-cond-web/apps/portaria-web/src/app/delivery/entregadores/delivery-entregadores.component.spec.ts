import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { ATENDIMENTOS, DeliveryApiStub, TOKEN_SINDICO } from '../delivery.testing';
import { DeliveryEntregadoresComponent } from './delivery-entregadores.component';

describe('DeliveryEntregadoresComponent', () => {
  function montar(turno: string) {
    TestBed.configureTestingModule({
      imports: [DeliveryEntregadoresComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno }), token: turno === 'Síndico' ? TOKEN_SINDICO : null } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    const store = TestBed.inject(DeliveryStore);
    store.entregadores.set([ATENDIMENTOS[0].entregador!]);
    const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
    fixture.detectChanges();
    return { fixture, store };
  }

  it('host renderiza como bloco para respeitar o espaçamento do casco', () => {
    const { fixture } = montar('Síndico');
    expect(fixture.nativeElement.classList.contains('block')).toBe(true);
  });

  it('lista com selo de bloqueado e formulário de novo cadastro', () => {
    const { fixture } = montar('Síndico');
    const texto = fixture.nativeElement.textContent;
    expect(texto).toContain('João Motoboy');
    expect(texto).toContain('Bloqueado');
    expect(texto).toContain('ABC1D23');
    expect(texto).toContain('Novo entregador');
  });

  it('síndico alterna o formulário para edição no mesmo lugar', () => {
    const { fixture, store } = montar('Síndico');
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.includes('Editar'))!.click();
    fixture.detectChanges();
    expect(store.entregadorEmEdicao()?.id).toBe(20);
    expect(fixture.nativeElement.textContent).toContain('Editar entregador');
    expect(fixture.nativeElement.textContent).not.toContain('Novo entregador');
  });

  // 11/12 (pedido do dono): o porteiro também cadastra entregador.
  it('porteiro vê o formulário Novo entregador', () => {
    const { fixture } = montar('Admin');
    const texto = fixture.nativeElement.textContent;
    expect(texto).toContain('Novo entregador');
    expect(texto).not.toContain('Cadastro de entregadores é feito pelo síndico.');
  });

  it('porteiro não vê edição do entregador bloqueado', () => {
    const { fixture } = montar('Noturno');
    const botoes = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
    expect(botoes.some((b) => b.textContent?.includes('Editar'))).toBe(false);
  });

  it('pesquisar mostra o resultado filtrado sem encolher a lista da store', () => {
    const { fixture, store } = montar('Síndico');
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    const outro = { id: 31, nome: 'Maria Moto', status: 'ATIVO' as const, veiculos: [] };
    store.entregadores.set([ATENDIMENTOS[0].entregador!, outro]);
    api.listEntregadores.mockReturnValueOnce(of([outro]));
    fixture.detectChanges();
    const campo: HTMLInputElement = fixture.nativeElement.querySelector('input');
    campo.value = 'mar';
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Maria Moto');
    expect(fixture.nativeElement.textContent).not.toContain('João Motoboy');
    expect(store.entregadores().length).toBe(2);
    fixture.destroy();
    expect(store.entregadoresBusca()).toBeNull();
  });
});

describe('DeliveryEntregadoresComponent — CPF ou RG (15/12)', () => {
  function montar() {
    TestBed.configureTestingModule({
      imports: [DeliveryEntregadoresComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    const store = TestBed.inject(DeliveryStore);
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.entregadores.set([{ id: 7, nome: 'Zeca', status: 'ATIVO', telefone: null, documento: '52998224725', veiculos: [] }]);
    const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, store, api, el };
  }
  const digitar = async (fixture: any, input: HTMLInputElement, v: string) => {
    input.value = v;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
  };

  it('a lista mostra o documento mascarado; a pesquisa fala em documento', () => {
    const { el } = montar();
    expect(el.textContent).toContain('***.***.*47-25');
    expect(el.textContent).not.toContain('52998224725');
    expect((el.querySelector('header input') as HTMLInputElement).placeholder).toBe('Pesquisar por nome, telefone, placa ou documento');
  });

  it('novo entregador manda o CPF ou RG digitado', async () => {
    const { fixture, store, api, el } = montar();
    await fixture.whenStable();
    api.criarEntregador.mockReturnValue(of({ id: 8, nome: 'Ana', status: 'ATIVO', veiculos: [] }));
    await digitar(fixture, el.querySelector('input[name="novoNome"]') as HTMLInputElement, 'Ana');
    await digitar(fixture, el.querySelector('input[name="novoDocumento"]') as HTMLInputElement, '12.345.678-X');
    store.criarEntregador();
    expect(api.criarEntregador.mock.calls[0][0]).toMatchObject({ nome: 'Ana', documento: '12.345.678-X' });
  });

  it('edição mostra o documento mascarado; salvar sem mexer não manda o mascarado; trocar manda o novo', async () => {
    const { fixture, store, api, el } = montar();
    api.atualizarEntregador.mockReturnValue(of({ id: 7, nome: 'Zeca', status: 'ATIVO', veiculos: [] }));
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Editar')) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const campo = el.querySelector('input[name="editarDocumento"]') as HTMLInputElement;
    expect(campo.value).toBe('***.***.*47-25');
    store.salvarEntregador();
    expect(api.atualizarEntregador.mock.calls[0][1].documento).toBeUndefined();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Editar')) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    await digitar(fixture, el.querySelector('input[name="editarDocumento"]') as HTMLInputElement, '111.444.777-35');
    store.salvarEntregador();
    expect(api.atualizarEntregador.mock.calls[1][1].documento).toBe('111.444.777-35');
  });
});

describe('DeliveryEntregadoresComponent — trocar o documento mascarado (revisão 15/12)', () => {
  function montar() {
    TestBed.configureTestingModule({
      imports: [DeliveryEntregadoresComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    const store = TestBed.inject(DeliveryStore);
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.atualizarEntregador.mockReturnValue(of({ id: 7, nome: 'Zeca', status: 'ATIVO', veiculos: [] }));
    store.entregadores.set([{ id: 7, nome: 'Zeca', status: 'ATIVO', telefone: null, documento: '***.***.*47-25', veiculos: [] }]);
    const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    return { fixture, store, api, el };
  }
  async function editar(fixture: any, el: HTMLElement) {
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Editar')) as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return el.querySelector('input[name="editarDocumento"]') as HTMLInputElement;
  }
  const tecla = (i: HTMLInputElement, key: string) => i.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  it('com o mascarado no campo mostra a dica; a primeira tecla limpa e o digitado vai para a API', async () => {
    const { fixture, store, api, el } = montar();
    const campo = await editar(fixture, el);
    expect(el.textContent).toContain('Deixe como está para manter; apague para trocar');
    tecla(campo, 'Tab');
    expect(campo.value).toBe('***.***.*47-25');
    tecla(campo, '1');
    expect(campo.value).toBe('');
    expect(store.entregadorEmEdicao()!.documento).toBe('');
    campo.value = '111.444.777-35';
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.textContent).not.toContain('Deixe como está para manter');
    store.salvarEntregador();
    expect(api.atualizarEntregador.mock.calls[0][1].documento).toBe('111.444.777-35');
  });

  it('Backspace no mascarado apaga tudo (salvar sem documento limpa o cadastro)', async () => {
    const { fixture, store, api, el } = montar();
    const campo = await editar(fixture, el);
    tecla(campo, 'Backspace');
    expect(campo.value).toBe('');
    store.salvarEntregador();
    expect(api.atualizarEntregador.mock.calls[0][1].documento).toBe('');
  });
});
