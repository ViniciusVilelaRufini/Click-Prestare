import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { InterfoneApi } from '../../interfone/interfone.api';
import { InterfoneStore } from '../../interfone/interfone.store';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub, TOKEN_SINDICO, interfoneFalso } from '../delivery.testing';
import { DeliveryRegistroComponent } from './delivery-registro.component';

describe('DeliveryRegistroComponent: ligar para o facial', () => {
  let store: DeliveryStore;
  let api: DeliveryApiStub;
  let itf: ReturnType<typeof interfoneFalso>;
  let el: HTMLElement;
  let fixture: ReturnType<typeof TestBed.createComponent<DeliveryRegistroComponent>>;
  const botao = (t: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === t) as HTMLButtonElement | undefined;

  function montar(faciais = [{ id: 1, nome: 'facial principal', registrado: true }]) {
    itf = interfoneFalso(true);
    TestBed.configureTestingModule({
      imports: [DeliveryRegistroComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        { provide: InterfoneStore, useValue: itf },
        { provide: InterfoneApi, useValue: { faciaisParaLigar: jest.fn(() => of(faciais)) } },
      ],
    });
    store = TestBed.inject(DeliveryStore);
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.listUnidades.mockReturnValue(of([{ id: 1, bloco: 'Bloco A', apto: '106' }]));
    store.abrirRegistro();
    fixture = TestBed.createComponent(DeliveryRegistroComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
  }

  it('com o módulo ativo mostra "Ligar para o facial · nome"; clicar liga', () => {
    montar();
    const b = botao('Ligar para o facial · facial principal')!;
    expect(b).toBeTruthy();
    b.click();
    expect(itf.ligarFacialNoDelivery).toHaveBeenCalledWith(1, 'facial principal');
  });

  it('sem o módulo não mostra', () => {
    montar();
    itf.ativo.set(false);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Ligar para o facial');
  });

  it('na ligação do Delivery aparecem vídeo, Abrir portão, Mudo e Encerrar', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    itf.chamadaHospedada.set({ id: 9, portao: 'facial principal' });
    fixture.detectChanges();
    expect(el.querySelector('video')).toBeTruthy();
    expect(itf.espelharVideo).toHaveBeenCalledWith(el.querySelector('video'));
    botao('Abrir portão')!.click();
    botao('Mudo')!.click();
    botao('Encerrar')!.click();
    expect(itf.abrir).toHaveBeenCalled();
    expect(itf.alternarMudo).toHaveBeenCalled();
    expect(itf.encerrar).toHaveBeenCalled();
  });

  it('nome ouvido preenche a busca do entregador, mas não troca quem já foi escolhido', () => {
    montar();
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Carlos');
    store.buscaEntregadorRegistro.set('');
    store.entregadores.set([{ id: 5, nome: 'Zé', status: 'ATIVO', veiculos: [] } as never]);
    store.escolherEntregadorRegistro(5);
    itf.nomeOuvidoHospedado.set('Marcos');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('');
  });

  it('registrar com chamada ligada manda id_chamada_interfone e conclui a hospedagem', () => {
    montar();
    itf.idChamadaHospedadaParaVinculo.set(77);
    store.registro.id_apartamento = 1;
    store.registro.id_entregador = 5;
    api.registrarNaPortaria.mockReturnValue(of({ id: 9, status: 'CHEGOU' }));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(api.registrarNaPortaria).toHaveBeenCalledWith(expect.objectContaining({ id_chamada_interfone: 77 }));
    expect(itf.concluirHospedagemDelivery).toHaveBeenCalled();
  });

  it('registrar sem chamada não manda id_chamada_interfone', () => {
    montar();
    store.registro.id_apartamento = 1;
    store.registro.id_entregador = 5;
    api.registrarNaPortaria.mockReturnValue(of({ id: 9, status: 'CHEGOU' }));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(api.registrarNaPortaria.mock.calls[0][0]).not.toHaveProperty('id_chamada_interfone');
  });

  it('Cancelar sem ligação do Delivery não mexe no painel global', () => {
    montar();
    botao('Cancelar')!.click();
    expect(itf.devolverAoPainelGlobal).not.toHaveBeenCalled();
  });

  it('Cancelar com a ligação do Delivery viva devolve ao painel global', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    botao('Cancelar')!.click();
    expect(itf.devolverAoPainelGlobal).toHaveBeenCalledWith(null);
  });
});
