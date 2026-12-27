import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { DashboardPageComponent } from './dashboard-page.component';

describe('Dashboard — cadastro de visitante novo no painel Liberar', () => {
  // Fix wave C4: relógio de verdade de volta mesmo quando um teste com fake timers falha no meio.
  afterEach(() => jest.useRealTimers());

  const nova = (over: any = {}) => {
    const tela = Object.create(DashboardPageComponent.prototype) as any;
    const service = {
      create: jest.fn(() => of({ id: 1 })),
      listarPessoas: jest.fn(() => of([])),
    };
    Object.assign(tela, {
      abaLiberar: signal('cadastrado'),
      novoNome: signal('Lucas Vilela'),
      novoDoc: signal(''),
      novoPrestador: signal(false),
      novoFoto: signal<string | null>(null),
      novoConsentimento: signal(false),
      novoConsentimentoTocado: signal(false),
      novoIdApto: signal<number | null>(10),
      novoInicio: signal('2026-12-11T10:00'),
      novoTermino: signal('2026-12-11T14:00'),
      salvandoNovo: signal(false),
      cameraNovoAberta: signal(false),
      showLiberarModal: signal(true),
      buscaPessoa: signal(''),
      pessoaSelecionada: signal(null),
      idApartamentoSelecionado: signal(null),
      aptoAmbiguo: signal(false),
      liberarInicio: signal(''),
      liberarTermino: signal(''),
      erroLiberar: signal<string | null>(null),
      sucessoLiberar: signal<string | null>(null),
      visitaCriadaParaRetry: null,
      duplicadoIgnoradoNovo: null,
      visitantesService: service,
      confirm: { ask: jest.fn(() => Promise.resolve(true)) },
      toast: { warning: jest.fn() },
      network: { getFriendlyErrorMessage: (_e: any, p: string) => p },
      relogio: { agora: () => new Date('2026-12-11T13:00:00Z') },
      load: jest.fn(),
      fecharModalLiberar: jest.fn(),
      apartamentos: signal([{ id: 10, bloco: 'A', apto: '106', fracao: null, id_condominio: 1 }]),
      faciaisLigar: signal([]),
      carregandoFaciais: signal(false),
      erroFaciais: signal<string | null>(null),
      interfone: {
        ativo: signal(true),
        emChamada: signal(null),
        discando: signal(false),
        atendendo: signal<number | null>(null),
        ligarFacialComCadastro: jest.fn(() => Promise.resolve()),
        chamadaNoPainelLiberar: signal(false),
        cadastro: signal<any>(null),
        estado: signal<string | null>(null),
        inicioConversa: signal<number | null>(null),
        devolverAoPainelGlobal: jest.fn(),
        espelharVideo: jest.fn(),
        chamadaHospedada: signal<any>(null),
        cadastroHospedado: signal<any>(null),
      },
      sessaoLiberar: 0,
      pedidoFaciais: 0,
      facialEmLigacao: signal(''),
      fecharLigacaoTimer: null,
      agora: signal(new Date()),
      cadastroLigacao: () => undefined,
      interfoneApi: {
        faciaisParaLigar: jest.fn(() => of([
          { id: 13, nome: 'Garagem', registrado: false },
          { id: 12, nome: 'Facial principal', registrado: true },
        ])),
      },
      ...over,
    });
    return { tela, service };
  };

  it('irParaNovo pré-preenche nome ou documento a partir da busca (formulário vazio, como a gaveta abre)', () => {
    const a = nova({ novoNome: signal('') });
    a.tela.buscaPessoa.set('Lucas Vil');
    a.tela.irParaNovo();
    expect(a.tela.abaLiberar()).toBe('novo');
    expect(a.tela.novoNome()).toBe('Lucas Vil');
    expect(a.tela.novoDoc()).toBe('');
    expect(a.tela.novoInicio()).not.toBe('');
    expect(a.tela.novoTermino()).not.toBe('');

    const b = nova({ novoNome: signal('') });
    b.tela.buscaPessoa.set('123.456.789-09');
    b.tela.irParaNovo();
    expect(b.tela.novoDoc()).toBe('123.456.789-09');
    expect(b.tela.novoNome()).toBe('');
    b.tela.irParaCadastrado();
    expect(b.tela.abaLiberar()).toBe('cadastrado');
  });

  it('irParaNovo com a aba já ativa não apaga o formulário', () => {
    const a = nova();
    a.tela.irParaNovo();
    a.tela.novoNome.set('Maria Souza');
    a.tela.irParaNovo();
    expect(a.tela.novoNome()).toBe('Maria Souza');
  });

  it('sem nome: erro e sem create', async () => {
    const { tela, service } = nova();
    tela.novoNome.set('  ');
    await tela.cadastrarNovo('liberar');
    expect(tela.erroLiberar()).toBe('Informe o nome completo.');
    expect(service.create).not.toHaveBeenCalled();
  });

  it('sem apto, documento inválido e janela invertida', async () => {
    const { tela, service } = nova();
    tela.novoIdApto.set(null);
    await tela.cadastrarNovo('liberar');
    expect(tela.erroLiberar()).toBe('Selecione o apartamento de destino.');
    tela.novoIdApto.set(10);
    tela.novoDoc.set('111.111.111-11');
    await tela.cadastrarNovo('liberar');
    expect(tela.erroLiberar()).toMatch(/CPF/i);
    tela.novoDoc.set('');
    tela.novoTermino.set('2026-12-11T09:00');
    await tela.cadastrarNovo('liberar');
    expect(tela.erroLiberar()).toBe('"Liberado até" precisa ser depois de "Liberado a partir de".');
    expect(service.create).not.toHaveBeenCalled();
  });

  it('liberar: cria visitante e mostra sucesso', async () => {
    jest.useFakeTimers();
    const { tela, service } = nova();
    await tela.cadastrarNovo('liberar');
    expect(service.create).toHaveBeenCalledTimes(1);
    const dto = (service.create.mock.calls[0] as any[])[0];
    expect(dto.is_visitante).toBe(1);
    expect(dto.is_prestador).toBe(0);
    expect(dto.pedir_autorizacao).toBeUndefined();
    expect(dto.id_apartamento).toBe(10);
    expect(tela.sucessoLiberar()).toContain('cadastrado e liberado');
    expect(tela.load).toHaveBeenCalledWith(true);
    expect(tela.salvandoNovo()).toBe(false);
    jest.advanceTimersByTime(2000);
    expect(tela.fecharModalLiberar).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('pedir: manda pedir_autorizacao e não pergunta prazo', async () => {
    jest.useFakeTimers();
    const { tela, service } = nova();
    tela.novoTermino.set('');
    await tela.cadastrarNovo('pedir');
    expect((service.create.mock.calls[0] as any[])[0].pedir_autorizacao).toBe(true);
    expect(tela.confirm.ask).not.toHaveBeenCalled();
    expect(tela.sucessoLiberar()).toContain('Pedido de autorização enviado');
    jest.useRealTimers();
  });

  it('prestador', async () => {
    jest.useFakeTimers();
    const { tela, service } = nova();
    tela.novoPrestador.set(true);
    await tela.cadastrarNovo('liberar');
    const dto = (service.create.mock.calls[0] as any[])[0];
    expect(dto.is_prestador).toBe(1);
    expect(dto.is_visitante).toBe(0);
    jest.useRealTimers();
  });

  it('consentimento só vai quando há foto e a caixa foi tocada', async () => {
    jest.useFakeTimers();
    const a = nova();
    a.tela.novoFoto.set('data:img');
    await a.tela.cadastrarNovo('liberar');
    expect('consentimento_biometria' in (a.service.create.mock.calls[0] as any[])[0]).toBe(false);

    const b = nova();
    b.tela.novoFoto.set('data:img');
    b.tela.novoConsentimentoTocado.set(true);
    b.tela.novoConsentimento.set(true);
    await b.tela.cadastrarNovo('liberar');
    expect((b.service.create.mock.calls[0] as any[])[0].consentimento_biometria).toBe(true);
    jest.useRealTimers();
  });

  it('duplicado: usar o existente não cria', async () => {
    const pessoa = { id: 5, id_pessoa: 50, nome: 'Lucas Vilela', id_apartamento: 10 };
    const { tela, service } = nova();
    service.listarPessoas.mockReturnValue(of([pessoa]) as any);
    await tela.cadastrarNovo('liberar');
    expect(tela.confirm.ask).toHaveBeenCalledTimes(1);
    expect(service.create).not.toHaveBeenCalled();
    expect(tela.abaLiberar()).toBe('cadastrado');
    expect(tela.pessoaSelecionada()).toBe(pessoa);
    expect(tela.idApartamentoSelecionado()).toBe(10);
    expect(tela.liberarTermino()).toBe('2026-12-11T14:00');
  });

  it('Fix wave C3: usar o existente com a pessoa de várias unidades: vale o apartamento do formulário, sem "escolha a unidade"', async () => {
    const pessoa = { id: 5, id_pessoa: 50, nome: 'Lucas Vilela', id_apartamento: 11, apartamentosVisitados: [{ id: 12 }] };
    const { tela, service } = nova();
    service.listarPessoas.mockReturnValue(of([pessoa]) as any);
    await tela.cadastrarNovo('liberar');
    expect(tela.idApartamentoSelecionado()).toBe(10);
    expect(tela.aptoAmbiguo()).toBe(false);
  });

  it('duplicado: "não, é outra pessoa" cria', async () => {
    jest.useFakeTimers();
    const { tela, service } = nova();
    service.listarPessoas.mockReturnValue(of([{ id: 5, nome: 'lucas vilela' }]) as any);
    tela.confirm.ask.mockResolvedValue(false);
    await tela.cadastrarNovo('liberar');
    expect(service.create).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('sem término e confirmação negada: não cria', async () => {
    const { tela, service } = nova();
    tela.novoTermino.set('');
    tela.confirm.ask.mockResolvedValue(false);
    await tela.cadastrarNovo('liberar');
    expect(tela.confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Acesso sem prazo' }));
    expect(service.create).not.toHaveBeenCalled();
    expect(tela.salvandoNovo()).toBe(false);
  });

  it('duplo clique: salvando bloqueia a segunda chamada', async () => {
    const { tela, service } = nova();
    tela.salvandoNovo.set(true);
    await tela.cadastrarNovo('liberar');
    expect(service.create).not.toHaveBeenCalled();
  });

  it('reaproveitado e aviso_bloqueio geram toast', async () => {
    jest.useFakeTimers();
    const { tela, service } = nova();
    service.create.mockReturnValue(of({ id: 1, reaproveitado: true, aviso_bloqueio: 'Bloqueado X' }) as any);
    await tela.cadastrarNovo('liberar');
    expect(tela.toast.warning).toHaveBeenCalledWith('Bloqueado X');
    expect(tela.toast.warning).toHaveBeenCalledWith(expect.stringContaining('religado com a nova janela'));
    jest.useRealTimers();
  });

  it('erro da API vai para erroLiberar e destrava', async () => {
    const { tela, service } = nova();
    service.create.mockReturnValue(throwError(() => new Error('x')) as any);
    await tela.cadastrarNovo('liberar');
    expect(tela.erroLiberar()).toBe('Falha ao cadastrar o visitante');
    expect(tela.salvandoNovo()).toBe(false);
  });

  it('foto: captura grava e fecha a câmera', () => {
    const { tela } = nova();
    tela.cameraNovoAberta.set(true);
    tela.aoCapturarFotoNovo('data:x');
    expect(tela.novoFoto()).toBe('data:x');
    expect(tela.cameraNovoAberta()).toBe(false);
  });

  it('gaveta fechada durante a pergunta: não cria', async () => {
    const { tela, service } = nova();
    let resolver!: (v: boolean) => void;
    tela.novoTermino.set('');
    tela.confirm.ask.mockReturnValue(new Promise<boolean>((r) => (resolver = r)));
    const p = tela.cadastrarNovo('liberar');
    await Promise.resolve();
    await Promise.resolve();
    tela.showLiberarModal.set(false);
    resolver(true);
    await p;
    expect(service.create).not.toHaveBeenCalled();
  });

  it('sucesso, reabrir a gaveta: o fechamento automático não atinge a nova sessão', async () => {
    jest.useFakeTimers();
    const { tela } = nova({ apartamentos: signal([{ id: 1 }]) });
    // fecharModalLiberar/abrirModalLiberar reais, com o resto isolado
    tela.fecharModalLiberar = DashboardPageComponent.prototype.fecharModalLiberar.bind(tela);
    Object.assign(tela, {
      showLiberarModal: signal(true),
      pessoasEncontradas: signal([]),
      liberarInicioPadrao: signal(''),
      localDateTime: () => '2026-12-11T10:00',
    });
    await tela.cadastrarNovo('liberar');
    DashboardPageComponent.prototype.abrirModalLiberar.call(tela);
    expect(tela.showLiberarModal()).toBe(true);
    jest.advanceTimersByTime(2500);
    expect(tela.showLiberarModal()).toBe(true);
    jest.useRealTimers();
  });

  describe('"Ligar para o facial" na aba Novo (adendo 11/12)', () => {
    const PRINCIPAL = { id: 12, nome: 'Facial principal', registrado: true };

    it('abrir a aba Novo carrega os faciais (só com o interfone ativo)', () => {
      const { tela } = nova();
      expect(tela.interfoneApi.faciaisParaLigar).not.toHaveBeenCalled();
      tela.irParaNovo();
      expect(tela.interfoneApi.faciaisParaLigar).toHaveBeenCalledTimes(1);
      expect(tela.faciaisLigar()).toEqual([{ id: 13, nome: 'Garagem', registrado: false }, PRINCIPAL]);
      expect(tela.carregandoFaciais()).toBe(false);

      const desligado = nova();
      desligado.tela.interfone.ativo.set(false);
      desligado.tela.irParaNovo();
      expect(desligado.tela.interfoneApi.faciaisParaLigar).not.toHaveBeenCalled();
      expect(desligado.tela.faciaisLigar()).toEqual([]);
    });

    it('erro ao carregar: mensagem e "Tentar de novo" recarrega; 403/404 = interfone desligado, sem mensagem', () => {
      const { tela } = nova();
      tela.interfoneApi.faciaisParaLigar.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
      tela.irParaNovo();
      expect(tela.erroFaciais()).toBe('Não foi possível carregar os faciais.');
      expect(tela.faciaisLigar()).toEqual([]);
      tela.carregarFaciaisLigar();
      expect(tela.erroFaciais()).toBeNull();
      expect(tela.faciaisLigar()).toHaveLength(2);

      const fora = nova();
      fora.tela.interfoneApi.faciaisParaLigar.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })));
      fora.tela.irParaNovo();
      expect(fora.tela.erroFaciais()).toBeNull();
      expect(fora.tela.faciaisLigar()).toEqual([]);
    });

    it('Ligar: monta o pré-cadastro com o que foi digitado e liga pelo store; Task 7b: a gaveta fica aberta e o formulário dela continua', () => {
      const { tela } = nova();
      tela.novoNome.set('  Lucas Vilela ');
      tela.novoDoc.set('529.982.247-25');
      tela.novoPrestador.set(true);
      tela.novoIdApto.set(10);
      tela.ligarFacialDoPainel(PRINCIPAL);
      expect(tela.interfone.ligarFacialComCadastro).toHaveBeenCalledWith(12, 'Facial principal', {
        nome: 'Lucas Vilela', cpf: '52998224725', id_apartamento: 10, tipo: 'servico', rotulo_apartamento: 'Bloco A · Apto 106',
      });
      expect(tela.fecharModalLiberar).not.toHaveBeenCalled();
      expect(tela.facialEmLigacao()).toBe('Facial principal');
      expect(tela.novoNome()).toBe('  Lucas Vilela ');
    });

    it('Ligar com documento que não é CPF (RG) e sem apartamento: cpf e unidade vazios, tipo visita', () => {
      const { tela } = nova();
      tela.novoNome.set('');
      tela.novoDoc.set('12.345.678-9');
      tela.novoIdApto.set(null);
      tela.ligarFacialDoPainel(PRINCIPAL);
      expect(tela.interfone.ligarFacialComCadastro).toHaveBeenCalledWith(12, 'Facial principal', {
        nome: '', cpf: null, id_apartamento: null, tipo: 'visita', rotulo_apartamento: null,
      });
    });

    it('facial desconectado não liga e a gaveta fica', () => {
      const { tela } = nova();
      tela.ligarFacialDoPainel({ id: 13, nome: 'Garagem', registrado: false });
      expect(tela.interfone.ligarFacialComCadastro).not.toHaveBeenCalled();
      expect(tela.fecharModalLiberar).not.toHaveBeenCalled();
    });

    it.each([
      ['em chamada', (t: any) => t.interfone.emChamada.set({ id: 1 })],
      ['discando', (t: any) => t.interfone.discando.set(true)],
      ['atendendo', (t: any) => t.interfone.atendendo.set(5)],
    ])('interfone ocupado (%s): não liga', (_nome, ocupar) => {
      const { tela } = nova();
      ocupar(tela);
      expect(tela.interfoneOcupado()).toBe(true);
      tela.ligarFacialDoPainel(PRINCIPAL);
      expect(tela.interfone.ligarFacialComCadastro).not.toHaveBeenCalled();
      expect(tela.fecharModalLiberar).not.toHaveBeenCalled();
    });
  });

  describe('Task 7b: modo ligação dentro do painel Liberar', () => {
    /** Tela com o fecharModalLiberar de verdade (o resto isolado). */
    const comFecharReal = (over: any = {}) => {
      const r = nova(over);
      r.tela.fecharModalLiberar = DashboardPageComponent.prototype.fecharModalLiberar.bind(r.tela);
      Object.assign(r.tela, { pessoasEncontradas: signal([]) });
      return r;
    };

    it('modoLigacao: só com a gaveta aberta e a ligação hospedada', () => {
      const { tela } = nova();
      expect(tela.modoLigacao()).toBe(false);
      tela.interfone.chamadaNoPainelLiberar.set(true);
      expect(tela.modoLigacao()).toBe(true);
      tela.showLiberarModal.set(false);
      expect(tela.modoLigacao()).toBe(false);
    });

    it('estado da ligação no cabeçalho: ligando, chamando, em conversa com o tempo, encerrada', () => {
      const agora = jest.spyOn(Date, 'now').mockReturnValue(1_000_065_000);
      try {
        const { tela } = nova();
        tela.interfone.chamadaNoPainelLiberar.set(true);
        tela.interfone.discando.set(true);
        expect(tela.estadoLigacao()).toBe('Ligando…');
        tela.interfone.discando.set(false);
        tela.interfone.chamadaHospedada.set({ id: 82, tipo: 'portaria_facial' });
        tela.interfone.estado.set('conectando');
        expect(tela.estadoLigacao()).toBe('Chamando o facial…');
        tela.interfone.estado.set('em_chamada');
        tela.interfone.inicioConversa.set(1_000_000_000);
        expect(tela.estadoLigacao()).toBe('Em conversa · 1:05');
        tela.interfone.chamadaHospedada.set(null);
        // Fix wave A1: cadastro de outra chamada não é "a ligação" do painel.
        tela.interfone.cadastro.set({ chamada: { id: 41 }, concluido: false });
        expect(tela.estadoLigacao()).toBe('');
        tela.interfone.cadastroHospedado.set({ chamada: { id: 82 }, concluido: false });
        expect(tela.estadoLigacao()).toBe('Ligação encerrada');
      } finally {
        agora.mockRestore();
      }
    });

    it('fechar a gaveta (X, scrim, Cancelar) com a ligação dentro: devolve ao painel global com o rascunho, sem encerrar', () => {
      const RASCUNHO = { nome: 'Érica', cpf: null, id_apartamento: 10, tipo: 'visita' };
      const { tela } = comFecharReal({ cadastroLigacao: () => ({ rascunho: () => RASCUNHO }) });
      tela.interfone.chamadaNoPainelLiberar.set(true);
      tela.interfone.encerrar = jest.fn();
      tela.fecharModalLiberar();
      expect(tela.interfone.devolverAoPainelGlobal).toHaveBeenCalledWith(RASCUNHO);
      expect(tela.interfone.encerrar).not.toHaveBeenCalled();
      expect(tela.showLiberarModal()).toBe(false);
    });

    it('fechar a gaveta sem ligação dentro não devolve nada', () => {
      const { tela } = comFecharReal();
      tela.fecharModalLiberar();
      expect(tela.interfone.devolverAoPainelGlobal).not.toHaveBeenCalled();
    });

    it('Esc com a ligação dentro: devolve (nunca encerra)', () => {
      const { tela } = comFecharReal({
        eventoSelecionado: signal(null), movimentoAberto: signal(false), portariaAberta: signal(false),
        dispositivosAberto: signal(false), turnoAberto: signal(false), eventosMaximizados: signal(false), showValidationModal: signal(false),
        showBaixaModal: signal(false),
      });
      tela.interfone.chamadaNoPainelLiberar.set(true);
      tela.onEscapePressed(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(tela.interfone.devolverAoPainelGlobal).toHaveBeenCalledWith(null);
      expect(tela.showLiberarModal()).toBe(false);
    });

    it('cadastro concluído na ligação: a gaveta fecha sozinha 2 s depois', () => {
      jest.useFakeTimers();
      const { tela } = comFecharReal();
      tela.interfone.chamadaNoPainelLiberar.set(true);
      tela.interfone.cadastroHospedado.set({ chamada: { id: 82 }, concluido: false });
      tela.verificarCadastroConcluidoNaLigacao();
      jest.advanceTimersByTime(3000);
      expect(tela.showLiberarModal()).toBe(true);
      // Concluído de OUTRA chamada (painel global) não fecha a gaveta.
      tela.interfone.cadastro.set({ chamada: { id: 41 }, concluido: true });
      tela.verificarCadastroConcluidoNaLigacao();
      jest.advanceTimersByTime(3000);
      expect(tela.showLiberarModal()).toBe(true);
      tela.interfone.cadastroHospedado.set({ chamada: { id: 82 }, concluido: true });
      tela.verificarCadastroConcluidoNaLigacao();
      tela.verificarCadastroConcluidoNaLigacao(); // repetido não agenda outro
      jest.advanceTimersByTime(1900);
      expect(tela.showLiberarModal()).toBe(true);
      jest.advanceTimersByTime(200);
      expect(tela.showLiberarModal()).toBe(false);
      expect(tela.interfone.devolverAoPainelGlobal).toHaveBeenCalledTimes(1);
    });

    it('Fix wave A2: "Fechar" no resultado antes dos 2 s (a gaveta saiu do modo ligação): fecha mesmo assim e zera o Novo', () => {
      jest.useFakeTimers();
      const { tela } = comFecharReal();
      tela.abaLiberar.set('novo');
      tela.novoNome.set('Érica Lima');
      tela.interfone.chamadaNoPainelLiberar.set(true);
      tela.interfone.cadastroHospedado.set({ chamada: { id: 82 }, concluido: true });
      tela.verificarCadastroConcluidoNaLigacao();
      // O porteiro clicou "Fechar" no resultado: o cadastro fecha e a marca sai (a gaveta volta ao formulário).
      tela.interfone.cadastroHospedado.set(null);
      tela.interfone.chamadaNoPainelLiberar.set(false);
      expect(tela.modoLigacao()).toBe(false);
      jest.advanceTimersByTime(2100);
      expect(tela.showLiberarModal()).toBe(false);
      expect(tela.novoNome()).toBe('');
      expect(tela.abaLiberar()).toBe('cadastrado');
    });

    it('sair do dashboard com a ligação dentro: devolve e solta o vídeo espelhado', () => {
      const { tela } = nova();
      tela.interfone.chamadaNoPainelLiberar.set(true);
      tela.ngOnDestroy();
      expect(tela.interfone.devolverAoPainelGlobal).toHaveBeenCalled();
      expect(tela.interfone.espelharVideo).toHaveBeenCalledWith(null);
    });
  });

  describe('Fix wave B2: trocar de aba não apaga o Novo', () => {
    it('Novo → Já cadastrado → Novo: o que foi digitado fica; a janela só é preenchida na primeira vez', () => {
      const { tela } = nova({ localDateTime: (h: number) => (h ? 'fim' : 'inicio') });
      tela.novoNome.set('');
      tela.novoInicio.set('');
      tela.novoTermino.set('');
      tela.buscaPessoa.set('Maria');
      tela.irParaNovo();
      expect(tela.novoNome()).toBe('Maria');
      expect(tela.novoInicio()).toBe('inicio');
      tela.novoNome.set('Maria Souza');
      tela.novoDoc.set('529.982.247-25');
      tela.novoTermino.set(''); // o porteiro apagou de propósito (sem prazo)
      tela.irParaCadastrado();
      tela.buscaPessoa.set('Outra');
      tela.irParaNovo();
      expect(tela.novoNome()).toBe('Maria Souza');
      expect(tela.novoDoc()).toBe('529.982.247-25');
      expect(tela.novoTermino()).toBe('');
    });

    it('nome e documento vazios: a busca pré-preenche de novo', () => {
      const { tela } = nova({ localDateTime: () => 'x' });
      tela.novoNome.set('');
      tela.irParaNovo();
      tela.irParaCadastrado();
      tela.buscaPessoa.set('123.456.789-09');
      tela.irParaNovo();
      expect(tela.novoDoc()).toBe('123.456.789-09');
    });

    it('troca de aba com o salvamento no ar não destrava o salvar', () => {
      const { tela } = nova({ localDateTime: () => 'x' });
      tela.irParaNovo();
      tela.salvandoNovo.set(true);
      tela.irParaCadastrado();
      tela.irParaNovo();
      expect(tela.salvandoNovo()).toBe(true);
    });
  });

  describe('Fix wave C1: resposta atrasada de outra sessão da gaveta', () => {
    const comSessoes = (over: any = {}) => {
      const r = nova({ localDateTime: () => '2026-12-11T10:00', liberarInicioPadrao: signal(''), pessoasEncontradas: signal([]), ...over });
      r.tela.fecharModalLiberar = DashboardPageComponent.prototype.fecharModalLiberar.bind(r.tela);
      return r;
    };

    it('cadastrar novo: fechou e reabriu com o create no ar — a resposta não mostra sucesso nem fecha a nova sessão', async () => {
      jest.useFakeTimers();
      const resposta = new Subject<any>();
      const { tela, service } = comSessoes();
      service.create.mockReturnValue(resposta as any);
      await tela.cadastrarNovo('liberar');
      tela.fecharModalLiberar();
      DashboardPageComponent.prototype.abrirModalLiberar.call(tela);
      resposta.next({ id: 1 });
      expect(tela.sucessoLiberar()).toBeNull();
      jest.advanceTimersByTime(2500);
      expect(tela.showLiberarModal()).toBe(true);
    });

    it('cadastrar novo: erro atrasado de outra sessão não aparece', async () => {
      const resposta = new Subject<any>();
      const { tela, service } = comSessoes();
      service.create.mockReturnValue(resposta as any);
      await tela.cadastrarNovo('liberar');
      tela.fecharModalLiberar();
      DashboardPageComponent.prototype.abrirModalLiberar.call(tela);
      resposta.error(new Error('x'));
      expect(tela.erroLiberar()).toBeNull();
    });

    it('liberar já cadastrado: resposta atrasada de outra sessão não fecha a nova', () => {
      jest.useFakeTimers();
      const liberar = new Subject<any>();
      const { tela } = comSessoes({ liberandoVisitante: signal(false) });
      tela.visitantesService.novaVisitaPessoa = jest.fn(() => of({ id: 7 }));
      tela.visitantesService.liberar = jest.fn(() => liberar);
      tela.pessoaSelecionada.set({ id: 5, id_pessoa: 50, nome: 'Ana' });
      tela.idApartamentoSelecionado.set(10);
      tela.confirmarLiberacao();
      tela.fecharModalLiberar();
      DashboardPageComponent.prototype.abrirModalLiberar.call(tela);
      liberar.next({});
      expect(tela.sucessoLiberar()).toBeNull();
      jest.advanceTimersByTime(2500);
      expect(tela.showLiberarModal()).toBe(true);
    });
  });

  describe('Fix wave C5: lista de faciais', () => {
    it('carregando enquanto espera; resposta mais velha não passa por cima da mais nova', () => {
      const primeira = new Subject<any>();
      const segunda = new Subject<any>();
      const { tela } = nova();
      tela.interfoneApi.faciaisParaLigar.mockReturnValueOnce(primeira).mockReturnValueOnce(segunda);
      tela.carregarFaciaisLigar();
      expect(tela.carregandoFaciais()).toBe(true);
      tela.carregarFaciaisLigar();
      segunda.next([{ id: 12, nome: 'Novo', registrado: true }]);
      expect(tela.carregandoFaciais()).toBe(false);
      primeira.next([{ id: 1, nome: 'Velho', registrado: false }]);
      expect(tela.faciaisLigar()).toEqual([{ id: 12, nome: 'Novo', registrado: true }]);
      expect(tela.carregandoFaciais()).toBe(false);
      primeira.error(new HttpErrorResponse({ status: 500 }));
      expect(tela.erroFaciais()).toBeNull();
    });
  });
});

