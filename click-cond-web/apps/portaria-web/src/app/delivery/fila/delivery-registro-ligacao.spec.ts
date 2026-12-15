import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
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

  it('I2: enquanto disca mostra "Ligando…" e o nome do portão (antes da API responder)', () => {
    montar();
    botao('Ligar para o facial · facial principal')!.click();
    itf.donoDaHospedagem.set('delivery');
    itf.discando.set(true);
    fixture.detectChanges();
    const estado = el.querySelector('[data-teste="estado-ligacao"]');
    expect(estado?.textContent?.trim()).toBe('Ligando…');
    expect(el.querySelector('[data-teste="portao-ligacao"]')?.textContent?.trim()).toBe('facial principal');
  });

  it('I2: chamando e em conversa com o tempo, e o portão da chamada', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    itf.chamadaHospedada.set({ id: 9, portao: 'Portão social' });
    itf.estado.set('conectando');
    fixture.detectChanges();
    expect(el.querySelector('[data-teste="estado-ligacao"]')?.textContent?.trim()).toBe('Chamando o facial…');
    expect(el.querySelector('[data-teste="portao-ligacao"]')?.textContent?.trim()).toBe('Portão social');
    itf.estado.set('em_chamada');
    itf.inicioConversa.set(Date.now() - 17_000);
    fixture.detectChanges();
    expect(el.querySelector('[data-teste="estado-ligacao"]')?.textContent?.trim()).toBe('Em conversa · 0:17');
  });

  it('I2: o tempo da conversa anda sozinho (relógio de 1 s só com a ligação)', () => {
    jest.useFakeTimers();
    try {
      montar();
      itf.donoDaHospedagem.set('delivery');
      itf.chamadaHospedada.set({ id: 9, portao: 'Portão social' });
      itf.inicioConversa.set(Date.now());
      fixture.detectChanges();
      expect(el.querySelector('[data-teste="estado-ligacao"]')?.textContent?.trim()).toBe('Em conversa · 0:00');
      jest.advanceTimersByTime(3_000);
      fixture.detectChanges();
      expect(el.querySelector('[data-teste="estado-ligacao"]')?.textContent?.trim()).toBe('Em conversa · 0:03');
    } finally {
      jest.useRealTimers();
    }
  });

  it('I2: sem ligação do Delivery não há linha de estado', () => {
    montar();
    expect(el.querySelector('[data-teste="estado-ligacao"]')).toBeNull();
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

  it('busca digitada pelo porteiro não é sobrescrita pelo nome da IA', () => {
    montar();
    store.buscaEntregadorRegistro.set('Jo');
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Jo');
  });

  it('a IA refina o próprio nome: Carlos -> Carlos Silva', () => {
    montar();
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    itf.nomeOuvidoHospedado.set('Carlos Silva');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Carlos Silva');
  });

  it('se o porteiro editou o que a IA escreveu, a IA não escreve de novo', () => {
    montar();
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    store.buscaEntregadorRegistro.set('Carl');
    itf.nomeOuvidoHospedado.set('Carlos Silva');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Carl');
  });

  it('400 de chamada inválida: o reenvio vai sem id_chamada_interfone', () => {
    montar();
    itf.idChamadaHospedadaParaVinculo.set(77);
    store.registro.id_apartamento = 1;
    store.registro.id_entregador = 5;
    api.registrarNaPortaria
      .mockReturnValueOnce(throwError(() => ({ status: 400, error: { message: 'Chamada do interfone inválida para esta entrega.' } })))
      .mockReturnValueOnce(of({ id: 9, status: 'CHEGOU' }));
    const enviar = () => (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    enviar();
    expect(api.registrarNaPortaria.mock.calls[0][0]).toHaveProperty('id_chamada_interfone', 77);
    expect(store.erroRegistro()).toBe('Não deu para ligar a foto da chamada a esta entrega. Registre de novo: ela entra sem a foto.');
    enviar();
    expect(api.registrarNaPortaria.mock.calls[1][0]).not.toHaveProperty('id_chamada_interfone');
  });

  it('erro comum do POST mantém a hospedagem (sem devolver nem concluir)', () => {
    montar();
    itf.idChamadaHospedadaParaVinculo.set(77);
    itf.donoDaHospedagem.set('delivery');
    store.registro.id_apartamento = 1;
    store.registro.id_entregador = 5;
    api.registrarNaPortaria.mockReturnValue(throwError(() => ({ status: 500, error: { message: 'Falhou' } })));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(itf.devolverAoPainelGlobal).not.toHaveBeenCalled();
    expect(itf.concluirHospedagemDelivery).not.toHaveBeenCalled();
  });

  it('registro com sucesso e ligação ainda viva: o formulário fecha e o destroy devolve ao painel global', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    itf.idChamadaHospedadaParaVinculo.set(77);
    store.registro.id_apartamento = 1;
    store.registro.id_entregador = 5;
    api.registrarNaPortaria.mockReturnValue(of({ id: 9, status: 'CHEGOU' }));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(store.registrando()).toBe(false);
    fixture.destroy();
    expect(itf.devolverAoPainelGlobal).toHaveBeenCalledWith(null);
  });
});
