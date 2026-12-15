import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { DeliveryApi } from './delivery.service';
import { DeliveryEntregador } from './delivery.model';
import { DeliveryStore } from './delivery.store';
import { ATENDIMENTOS, DeliveryApiStub, TOKEN_SINDICO, INTERFONE_INATIVO } from './delivery.testing';
import { DeliveryEntregadoresComponent } from './entregadores/delivery-entregadores.component';
import { DeliveryFilaComponent } from './fila/delivery-fila.component';

/** Pedido do dono (11/12): o porteiro cadastra entregador e registra entrega que chegou sem aviso. */
describe('Delivery — portaria cadastra entregador e registra entrega', () => {
  const ATIVO = { id: 31, nome: 'Maria Moto', telefone: '11977776666', status: 'ATIVO' as const, veiculos: [{ id: 3, placa: 'XYZ9A87' }] };
  const BLOQUEADO = ATENDIMENTOS[0].entregador!;
  let api: DeliveryApiStub;
  let store: DeliveryStore;

  function configurar(papel: 'porteiro' | 'sindico') {
    TestBed.configureTestingModule({
      imports: [DeliveryFilaComponent, DeliveryEntregadoresComponent],
      providers: [
        DeliveryStore,
        {
          provide: AuthService,
          useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Noturno' }), token: papel === 'sindico' ? TOKEN_SINDICO : null },
        },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        ...INTERFONE_INATIVO,
      ],
    });
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store = TestBed.inject(DeliveryStore);
    store.entregadores.set([BLOQUEADO, ATIVO]);
  }

  const botaoCom = (el: HTMLElement, texto: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(texto)) as HTMLButtonElement | undefined;

  describe('aba Entregadores', () => {
    it('porteiro vê o formulário de novo entregador e não vê o aviso antigo', () => {
      configurar('porteiro');
      const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
      fixture.detectChanges();
      const texto = fixture.nativeElement.textContent;
      expect(texto).toContain('Novo entregador');
      expect(texto).not.toContain('feito pelo síndico');
      expect(store.podeCadastrarEntregadores()).toBe(true);
    });

    it('porteiro cadastra com veículo e plataforma', () => {
      configurar('porteiro');
      api.criarEntregador.mockReturnValue(of({ id: 50, nome: 'Novo', status: 'ATIVO', veiculos: [] }));
      store.novoEntregador = { nome: 'Novo', telefone: '11', plataforma: 'iFood', veiculo: { placa: 'abc1d23', tipo: 'Moto', modelo: '', cor: '' } };
      store.criarEntregador();
      expect(api.criarEntregador).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Novo', plataforma: 'iFood', veiculo: expect.objectContaining({ placa: 'abc1d23', tipo: 'Moto' }) }));
      expect(store.entregadores().some((e) => e.id === 50)).toBe(true);
    });

    it('porteiro edita entregador ativo, sem a situação; não edita o bloqueado', () => {
      configurar('porteiro');
      const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelectorAll('button')).toBeTruthy();
      expect(store.podeEditarEntregador(ATIVO)).toBe(true);
      expect(store.podeEditarEntregador(BLOQUEADO)).toBe(false);
      store.editarEntregador(ATIVO);
      fixture.detectChanges();
      expect(el.textContent).toContain('Editar entregador');
      expect(el.textContent).not.toContain('Situação');
      api.atualizarEntregador.mockReturnValue(of({ ...ATIVO, nome: 'Maria' }));
      store.entregadorEmEdicao()!.nome = 'Maria';
      store.salvarEntregador();
      const dto = api.atualizarEntregador.mock.calls[0][1];
      expect(dto).toMatchObject({ nome: 'Maria' });
      expect(dto).not.toHaveProperty('status');
      expect(dto).not.toHaveProperty('motivo_bloqueio');
    });

    it('síndico continua vendo a situação (bloqueio)', () => {
      configurar('sindico');
      const fixture = TestBed.createComponent(DeliveryEntregadoresComponent);
      store.editarEntregador(BLOQUEADO);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Situação');
    });
  });

  describe('registrar entrega sem aviso', () => {
    it('botão "+ Entregador chegou" na fila abre o painel com unidade e entregador', () => {
      configurar('porteiro');
      api.listUnidades.mockReturnValue(of([{ id: 11, bloco: 'B', apto: '202' }, { id: 10, bloco: 'A', apto: '101' }]));
      const fixture = TestBed.createComponent(DeliveryFilaComponent);
      fixture.detectChanges();
      botaoCom(fixture.nativeElement, '+ Entregador chegou')!.click();
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(store.registrando()).toBe(true);
      expect(el.textContent).toContain('Unidade');
      expect(el.textContent).toContain('Maria Moto');
      // Ordenadas por bloco/apto, como em Encomendas.
      expect(store.unidadesRegistro().map((u) => u.id)).toEqual([10, 11]);
    });

    it('busca o entregador por nome, placa ou telefone', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.buscaEntregadorRegistro.set('xyz-9a87');
      expect(store.entregadoresParaRegistro().map((e) => e.id)).toEqual([31]);
      store.buscaEntregadorRegistro.set('97777');
      expect(store.entregadoresParaRegistro().map((e) => e.id)).toEqual([31]);
      store.buscaEntregadorRegistro.set('joão');
      expect(store.entregadoresParaRegistro().map((e) => e.id)).toEqual([20]);
    });

    it('envia unidade, entregador, plataforma e observação; seleciona o atendimento criado', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.registro.id_apartamento = 10;
      store.registro.plataforma = 'Rappi';
      store.registro.observacao = 'Caixa grande';
      store.escolherEntregadorRegistro(31);
      const criado = { ...ATENDIMENTOS[0], id: 77, status: 'CHEGOU' as const };
      api.registrarNaPortaria.mockReturnValue(of(criado));
      api.listAtivos.mockReturnValue(of([criado, ...ATENDIMENTOS]));
      store.registrarEntrega();
      expect(api.registrarNaPortaria).toHaveBeenCalledWith({
        id_apartamento: 10, id_entregador: 31, plataforma: 'Rappi', observacao: 'Caixa grande', modo_entrega: 'UNIDADE',
      });
      expect(store.registrando()).toBe(false);
      expect(store.selecionado()?.id).toBe(77);
      expect(store.aviso()).toMatch(/e pedido enviado ao morador/);
    });

    it('quando a API junta com o aviso do morador, a mensagem diz isso', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.registro.id_apartamento = 10;
      store.escolherEntregadorRegistro(31);
      const juntado = { ...ATENDIMENTOS[0], id: 78, status: 'CHEGOU' as const, juntado_ao_aviso: true };
      api.registrarNaPortaria.mockReturnValue(of(juntado));
      api.listAtivos.mockReturnValue(of([juntado, ...ATENDIMENTOS]));
      store.registrarEntrega();
      expect(store.aviso()).toMatch(/^Chegada registrada.* no aviso do morador e pedido enviado ao morador\.$/);
      expect(store.selecionado()?.id).toBe(78);
    });

    it('não envia sem unidade ou sem entregador, nem com entregador bloqueado', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.registrarEntrega();
      expect(store.erroRegistro()).toMatch(/unidade/i);
      store.registro.id_apartamento = 10;
      store.registrarEntrega();
      expect(store.erroRegistro()).toMatch(/entregador/i);
      store.escolherEntregadorRegistro(20);
      store.registrarEntrega();
      expect(store.erroRegistro()).toMatch(/bloqueado/i);
      expect(api.registrarNaPortaria).not.toHaveBeenCalled();
    });

    it('cadastra o entregador na hora e já o escolhe', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.registro.plataforma = 'iFood';
      store.cadastroRapido = { nome: 'Pedro', telefone: '11955554444', placa: 'QWE1R23', documento: '' };
      api.criarEntregador.mockReturnValue(of({ id: 60, nome: 'Pedro', status: 'ATIVO', veiculos: [{ id: 9, placa: 'QWE1R23' }] }));
      store.cadastrarEntregadorNoRegistro();
      expect(api.criarEntregador).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Pedro', telefone: '11955554444', plataforma: 'iFood', veiculo: { placa: 'QWE1R23' } }));
      expect(store.registro.id_entregador).toBe(60);
      expect(store.entregadores().some((e) => e.id === 60)).toBe(true);
    });

    it('cadastro rápido manda o CPF ou RG sem espaços; vazio não vai', () => {
      configurar('porteiro');
      store.abrirRegistro();
      expect(store.cadastroRapido.documento).toBe('');
      store.cadastroRapido = { nome: 'Pedro', telefone: '', placa: '', documento: ' 529.982.247-25 ' };
      api.criarEntregador.mockReturnValue(of({ id: 61, nome: 'Pedro', status: 'ATIVO', veiculos: [] }));
      store.cadastrarEntregadorNoRegistro();
      expect(api.criarEntregador.mock.calls[0][0]).toMatchObject({ nome: 'Pedro', documento: '529.982.247-25' });
      expect(store.cadastroRapido.documento).toBe('');
      store.cadastroRapido = { nome: 'Ana', telefone: '', placa: '', documento: '  ' };
      store.cadastrarEntregadorNoRegistro();
      expect(api.criarEntregador.mock.calls[1][0].documento).toBeUndefined();
    });

    describe('busca por documento (a lista vem mascarada)', () => {
      const MASCARADO = { ...ATIVO, documento: '***.***.*47-25' };
      afterEach(() => jest.useRealTimers());

      it('com 3+ dígitos pergunta à API (com espera) e soma os achados ao filtro local', () => {
        jest.useFakeTimers();
        configurar('porteiro');
        store.entregadores.set([BLOQUEADO, MASCARADO]);
        store.abrirRegistro();
        api.listEntregadores.mockClear();
        api.listEntregadores.mockReturnValue(of([MASCARADO]));
        store.buscarEntregadorRegistro('529.982.247-25');
        expect(store.entregadoresParaRegistro()).toEqual([]);
        expect(api.listEntregadores).not.toHaveBeenCalled();
        jest.advanceTimersByTime(300);
        expect(api.listEntregadores).toHaveBeenCalledWith('529.982.247-25');
        expect(store.entregadoresParaRegistro().map((e) => e.id)).toEqual([31]);
      });

      it('resposta de um termo antigo não vale; menos de 3 dígitos fica só no filtro local', () => {
        jest.useFakeTimers();
        configurar('porteiro');
        store.entregadores.set([BLOQUEADO, MASCARADO]);
        store.abrirRegistro();
        const respostas: Subject<DeliveryEntregador[]>[] = [];
        api.listEntregadores.mockClear();
        api.listEntregadores.mockImplementation(() => {
          const r = new Subject<DeliveryEntregador[]>();
          respostas.push(r);
          return r;
        });
        store.buscarEntregadorRegistro('52998');
        jest.advanceTimersByTime(300);
        store.buscarEntregadorRegistro('11144');
        respostas[0].next([MASCARADO]);
        expect(store.entregadoresParaRegistro()).toEqual([]);
        store.buscarEntregadorRegistro('maria');
        jest.advanceTimersByTime(300);
        expect(api.listEntregadores).toHaveBeenCalledTimes(1);
        expect(store.entregadoresParaRegistro().map((e) => e.id)).toEqual([31]);
      });
    });

    it('erro da API (ex.: bloqueado) aparece no painel', () => {
      configurar('porteiro');
      store.abrirRegistro();
      store.registro.id_apartamento = 10;
      store.escolherEntregadorRegistro(31);
      api.registrarNaPortaria.mockReturnValue(throwError(() => ({ error: { message: 'Entregador bloqueado pelo síndico' } })));
      store.registrarEntrega();
      expect(store.registrando()).toBe(true);
      expect(store.erroRegistro()).toContain('bloqueado');
    });
  });
});
