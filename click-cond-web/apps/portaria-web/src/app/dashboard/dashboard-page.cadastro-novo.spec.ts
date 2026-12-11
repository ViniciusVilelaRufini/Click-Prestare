import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { DashboardPageComponent } from './dashboard-page.component';

describe('Dashboard — cadastro de visitante novo no painel Liberar', () => {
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
      ...over,
    });
    return { tela, service };
  };

  it('irParaNovo pré-preenche nome ou documento a partir da busca', () => {
    const a = nova();
    a.tela.buscaPessoa.set('Lucas Vil');
    a.tela.irParaNovo();
    expect(a.tela.abaLiberar()).toBe('novo');
    expect(a.tela.novoNome()).toBe('Lucas Vil');
    expect(a.tela.novoDoc()).toBe('');
    expect(a.tela.novoInicio()).not.toBe('');
    expect(a.tela.novoTermino()).not.toBe('');

    const b = nova();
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
});
