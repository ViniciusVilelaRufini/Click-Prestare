import { ChangeDetectorRef } from '@angular/core';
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

  describe('I1: foto da entrada', () => {
    /** Ligação do Delivery em conversa, com o cadastro escondido aberto e vinculável. */
    function emConversa(id = 77) {
      itf.donoDaHospedagem.set('delivery');
      itf.chamadaHospedada.set({ id, portao: 'facial principal' });
      itf.emChamada.set({ id });
      itf.cadastroHospedado.set({ chamada: { id }, mensagem: null, concluido: false });
      itf.idChamadaHospedadaParaVinculo.set(id);
      itf.estado.set('em_chamada');
      fixture.detectChanges();
    }
    function formularioOk() {
      store.registro.id_apartamento = 1;
      store.registro.id_entregador = 5;
      api.registrarNaPortaria.mockReturnValue(of({ id: 9, status: 'CHEGOU' }));
    }
    const enviar = () => (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    const esperar = () => new Promise((r) => setTimeout(r, 0));

    it('"Tirar foto" nos controles da ligação chama a foto da ligação do Delivery', async () => {
      montar();
      emConversa();
      botao('Tirar foto')!.click();
      expect(itf.tirarFotoNoDelivery).toHaveBeenCalled();
      await esperar();
      fixture.detectChanges();
      expect(el.querySelector('[data-teste="foto-ligacao"]')?.textContent).toContain('Foto tirada.');
    });

    it('"Tirar foto" desabilitado tirando foto ou fora da conversa; o erro da foto aparece', () => {
      montar();
      emConversa();
      itf.fotografando.set(true);
      fixture.detectChanges();
      expect(botao('Tirando foto…')!.disabled).toBe(true);
      itf.fotografando.set(false);
      itf.estado.set('conectando');
      fixture.detectChanges();
      expect(botao('Tirar foto')!.disabled).toBe(true);
      itf.cadastroHospedado.set({ chamada: { id: 77 }, mensagem: { tipo: 'erro', texto: 'O facial não respondeu. Tente de novo.' }, concluido: false });
      fixture.detectChanges();
      expect(el.querySelector('[data-teste="foto-ligacao"]')?.textContent).toContain('O facial não respondeu. Tente de novo.');
    });

    it('registrar com a ligação viva e sem foto: tira a foto antes do POST', async () => {
      montar();
      emConversa();
      formularioOk();
      let soltar!: (v: unknown) => void;
      itf.tirarFotoNoDelivery.mockReturnValueOnce(new Promise((r) => (soltar = r)));
      enviar();
      expect(itf.tirarFotoNoDelivery).toHaveBeenCalledTimes(1);
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
      enviar(); // clique duplo esperando a foto: nada de novo
      expect(itf.tirarFotoNoDelivery).toHaveBeenCalledTimes(1);
      soltar({ ok: true, foto_url: 'x' });
      await esperar();
      expect(api.registrarNaPortaria).toHaveBeenCalledTimes(1);
      expect(api.registrarNaPortaria).toHaveBeenCalledWith(expect.objectContaining({ id_chamada_interfone: 77 }));
    });

    it('Cancelar enquanto espera a foto: nada é registrado', async () => {
      montar();
      emConversa();
      formularioOk();
      let soltar!: (v: unknown) => void;
      itf.tirarFotoNoDelivery.mockReturnValueOnce(new Promise((r) => (soltar = r)));
      enviar();
      botao('Cancelar')!.click();
      soltar({ ok: true, foto_url: 'x' });
      await esperar();
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
    });

    it('a foto falhou: registra assim mesmo', async () => {
      montar();
      emConversa();
      formularioOk();
      itf.tirarFotoNoDelivery.mockReturnValueOnce(Promise.reject(new Error('falhou')));
      enviar();
      await esperar();
      expect(api.registrarNaPortaria).toHaveBeenCalledTimes(1);
    });

    it('a foto não respondeu em 3 s: registra assim mesmo', async () => {
      jest.useFakeTimers();
      try {
        montar();
        emConversa();
        formularioOk();
        itf.tirarFotoNoDelivery.mockReturnValueOnce(new Promise(() => undefined));
        enviar();
        await jest.advanceTimersByTimeAsync(2_900);
        expect(api.registrarNaPortaria).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        expect(api.registrarNaPortaria).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    it('foto já tirada nesta ligação: não tira de novo ao registrar', async () => {
      montar();
      emConversa();
      formularioOk();
      botao('Tirar foto')!.click();
      await esperar();
      itf.tirarFotoNoDelivery.mockClear();
      enviar();
      expect(itf.tirarFotoNoDelivery).not.toHaveBeenCalled();
      expect(api.registrarNaPortaria).toHaveBeenCalledTimes(1);
    });

    it('formulário incompleto: não tira foto (mostra o erro e para)', () => {
      montar();
      emConversa();
      enviar();
      expect(itf.tirarFotoNoDelivery).not.toHaveBeenCalled();
      expect(store.erroRegistro()).toBe('Escolha a unidade da entrega.');
    });

    it('ligação terminada (sem conversa): registra direto, sem foto', () => {
      montar();
      emConversa();
      itf.chamadaHospedada.set(null);
      itf.emChamada.set(null);
      formularioOk();
      enviar();
      expect(itf.tirarFotoNoDelivery).not.toHaveBeenCalled();
      expect(api.registrarNaPortaria).toHaveBeenCalledWith(expect.objectContaining({ id_chamada_interfone: 77 }));
    });
  });

  it('nome ouvido preenche a busca do entregador, mas não troca quem já foi escolhido', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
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

  describe('M5: nome ouvido no cadastro rápido', () => {
    it('a busca da IA não acha ninguém: o nome vai para o "Nome" do cadastro rápido, sem abrir', () => {
      montar();
      itf.donoDaHospedagem.set('delivery');
      store.entregadores.set([{ id: 5, nome: 'Zé', status: 'ATIVO', veiculos: [] } as never]);
      itf.nomeOuvidoHospedado.set('Carlos');
      fixture.detectChanges();
      expect(store.cadastroRapido.nome).toBe('Carlos');
      expect(store.cadastrandoNoRegistro()).toBe(false);
      botao('Cadastrar novo entregador')!.click();
      fixture.detectChanges();
      return fixture.whenStable().then(() => {
        expect((el.querySelector('input[name="rapidoNome"]') as HTMLInputElement).value).toBe('Carlos');
      });
    });

    it('a busca acha o entregador: o cadastro rápido fica vazio', () => {
      montar();
      itf.donoDaHospedagem.set('delivery');
      store.entregadores.set([{ id: 5, nome: 'Carlos Souza', status: 'ATIVO', veiculos: [] } as never]);
      itf.nomeOuvidoHospedado.set('Carlos');
      fixture.detectChanges();
      expect(store.cadastroRapido.nome).toBe('');
    });

    it('o que o porteiro digitou no cadastro rápido não é sobrescrito; o nome refinado pela IA, sim', () => {
      montar();
      itf.donoDaHospedagem.set('delivery');
      itf.nomeOuvidoHospedado.set('Carlos');
      fixture.detectChanges();
      itf.nomeOuvidoHospedado.set('Carlos Silva');
      fixture.detectChanges();
      expect(store.cadastroRapido.nome).toBe('Carlos Silva');
      store.cadastroRapido.nome = 'Carlos S.';
      itf.nomeOuvidoHospedado.set('Carlos Silveira');
      fixture.detectChanges();
      expect(store.cadastroRapido.nome).toBe('Carlos S.');
    });

    it('a busca não é a da IA (o porteiro digitou): o cadastro rápido não recebe o nome', () => {
      montar();
      itf.donoDaHospedagem.set('delivery');
      store.buscaEntregadorRegistro.set('Jo');
      itf.nomeOuvidoHospedado.set('Carlos');
      fixture.detectChanges();
      expect(store.cadastroRapido.nome).toBe('');
    });
  });

  it('busca digitada pelo porteiro não é sobrescrita pelo nome da IA', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    store.buscaEntregadorRegistro.set('Jo');
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Jo');
  });

  it('a IA refina o próprio nome: Carlos -> Carlos Silva', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
    itf.nomeOuvidoHospedado.set('Carlos');
    fixture.detectChanges();
    itf.nomeOuvidoHospedado.set('Carlos Silva');
    fixture.detectChanges();
    expect(store.buscaEntregadorRegistro()).toBe('Carlos Silva');
  });

  it('se o porteiro editou o que a IA escreveu, a IA não escreve de novo', () => {
    montar();
    itf.donoDaHospedagem.set('delivery');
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

  describe('IA preenche unidade, plataforma e selo', () => {
    const unid = (id: number) => ({ id_apartamento: id, rotulo: `Apto ${id}` });

    /** Formulário montado com a ligação do Delivery e 4 unidades. */
    function montarLigado() {
      montar();
      store.unidadesRegistro.set([1, 2, 3, 4].map((id) => ({ id, bloco: 'A', apto: String(100 + id) })));
      itf.donoDaHospedagem.set('delivery');
      itf.chamadaHospedada.set({ id: 9, portao: 'p' });
      fixture.detectChanges(); // o efeito de reinício roda antes de o porteiro mexer
    }

    it('selo: "IA ouvindo", "IA indisponível" e nada com encerrada/null', async () => {
      montar();
      itf.donoDaHospedagem.set('delivery');
      itf.chamadaHospedada.set({ id: 9, portao: 'p' });
      await assentar();
      expect(el.querySelector('[data-teste="escuta"]')).toBeNull();
      itf.escutaHospedada.set('ouvindo');
      await assentar();
      expect(el.querySelector('[data-teste="escuta"]')?.textContent?.trim()).toBe('IA ouvindo');
      itf.escutaHospedada.set('indisponivel');
      await assentar();
      expect(el.querySelector('[data-teste="escuta"]')?.textContent?.trim()).toBe('IA indisponível');
      itf.escutaHospedada.set('encerrada');
      await assentar();
      expect(el.querySelector('[data-teste="escuta"]')).toBeNull();
    });

    it('unidade: preenche quando vazia; não toca na que o porteiro escolheu', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(1);
    });

    it('unidade escolhida pelo porteiro nunca é trocada', async () => {
      montarLigado();
      fixture.componentInstance.escolherUnidade(1);
      await assentar();
      itf.sugestaoHospedada.set({ unidade: unid(2) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(1);
    });

    it('unidade: a IA troca a própria; depois que o porteiro mexe, não troca mais', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      itf.sugestaoHospedada.set({ unidade: unid(2) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(2);
      fixture.componentInstance.escolherUnidade(3);
      itf.sugestaoHospedada.set({ unidade: unid(4) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(3);
    });

    it('plataforma: "ifood" marca o chip iFood; "Mercado Livre" sem acento/caixa também', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ empresa: 'iFood' });
      await assentar();
      expect(store.registro.plataforma).toBe('iFood');
      expect(component_ehOutra()).toBe(false);
      itf.sugestaoHospedada.set({ empresa: 'MERCADO livre' });
      await assentar();
      expect(store.registro.plataforma).toBe('Mercado Livre');
    });

    it('plataforma: empresa fora dos botões vira "Outra" com o texto', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ empresa: 'Lalamove' });
      await assentar();
      expect(store.registro.plataforma).toBe('Lalamove');
      expect(component_ehOutra()).toBe(true);
      itf.sugestaoHospedada.set({ empresa: 'Rappi' });
      await assentar();
      expect(store.registro.plataforma).toBe('Rappi');
      expect(component_ehOutra()).toBe(false);
    });

    it('plataforma escolhida pelo porteiro nunca é trocada', async () => {
      montarLigado();
      fixture.componentInstance.escolherPlataforma('Shopee');
      itf.sugestaoHospedada.set({ empresa: 'iFood' });
      await assentar();
      expect(store.registro.plataforma).toBe('Shopee');
    });

    it('porteiro digitou na Outra: a IA não troca; nem se o texto ficou igual ao da IA', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ empresa: 'Lalamove' });
      await assentar();
      fixture.componentInstance.digitarOutra('Lalamove');
      itf.sugestaoHospedada.set({ empresa: 'Rappi' });
      await assentar();
      expect(store.registro.plataforma).toBe('Lalamove');
    });

    it('porteiro tocou "Outra": a IA não tira dela', async () => {
      montarLigado();
      fixture.componentInstance.escolherOutra();
      itf.sugestaoHospedada.set({ empresa: 'iFood' });
      await assentar();
      expect(store.registro.plataforma).toBe('');
      expect(fixture.componentInstance.ehOutra()).toBe(true);
    });

    it('"Trocar" a unidade (null): nova sugestão não escolhe de novo', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      fixture.componentInstance.escolherUnidade(null);
      store.buscaUnidade.set('10');
      itf.sugestaoHospedada.set({ unidade: unid(2) });
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
      expect(store.buscaUnidade()).toBe('10');
    });

    it('o porteiro limpa com "Trocar", a chamada termina e chega sugestão tardia: a unidade segue vazia', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(1);
      fixture.componentInstance.escolherUnidade(null);
      await assentar();
      itf.chamadaHospedada.set(null);
      await assentar();
      itf.sugestaoHospedada.set({ unidade: unid(2) });
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
    });

    it('porteiro escolheu a mesma unidade que a IA: a IA não troca mais', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      fixture.componentInstance.escolherUnidade(1);
      itf.sugestaoHospedada.set({ unidade: unid(2) });
      await assentar();
      expect(store.registro.id_apartamento).toBe(1);
    });

    it('com texto na busca de unidade a IA não escolhe', async () => {
      montarLigado();
      fixture.componentInstance.digitarUnidade('10');
      itf.sugestaoHospedada.set({ unidade: unid(1) });
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
    });

    it('registrando (foto automática) a IA não muda a unidade nem a plataforma', async () => {
      montarLigado();
      fixture.componentInstance.preparandoRegistro.set(true);
      itf.sugestaoHospedada.set({ unidade: unid(1), empresa: 'iFood' });
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
      expect(store.registro.plataforma).toBe('');
    });

    it('unidade fora da lista do condomínio é ignorada', async () => {
      montarLigado();
      itf.sugestaoHospedada.set({ unidade: unid(99) });
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
    });

    it('ligação de outro dono (liberar): nada é preenchido', async () => {
      montarLigado();
      itf.donoDaHospedagem.set('liberar');
      itf.sugestaoHospedada.set({ unidade: unid(1), empresa: 'iFood' });
      itf.nomeOuvidoHospedado.set('Carlos');
      await assentar();
      expect(store.registro.id_apartamento).toBeNull();
      expect(store.registro.plataforma).toBe('');
      expect(store.buscaEntregadorRegistro()).toBe('');
    });

    async function assentar() {
      fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();
      fixture.detectChanges();
      await Promise.resolve();
      fixture.detectChanges();
    }

    function component_ehOutra(): boolean {
      return fixture.componentInstance.ehOutra();
    }
  });
});
