import { TestBed } from '@angular/core/testing';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { DeliveryApi } from './delivery.service';
import { DeliveryStore } from './delivery.store';
import { ATENDIMENTOS, DeliveryApiStub, TOKEN_SINDICO } from './delivery.testing';

describe('DeliveryStore', () => {
  let store: DeliveryStore;
  let api: DeliveryApiStub;
  let authInfo: any;

  beforeEach(() => {
    authInfo = { id_condominio: 1, nome: 'Síndico', turno: 'Síndico' };
    TestBed.configureTestingModule({
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => authInfo, get token() { return authInfo.turno === 'Síndico' ? TOKEN_SINDICO : null; } } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    store = TestBed.inject(DeliveryStore);
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.carregarFila();
  });

  it('carrega só os ativos e conta por status', () => {
    expect(api.listAtivos).toHaveBeenCalled();
    expect(store.contador('CHEGOU')).toBe(1);
    expect(store.contador('AUTORIZADA')).toBe(0);
  });

  it('filtra por unidade, placa, nome e telefone avulsos', () => {
    store.busca.set('Bloco A 101');
    expect(store.fila()).toEqual([ATENDIMENTOS[0]]);
    store.busca.set('abc-1d23');
    expect(store.fila()).toEqual([ATENDIMENTOS[0]]);
    store.busca.set('Maria Avulsa');
    expect(store.fila()).toEqual([ATENDIMENTOS[1]]);
    store.busca.set('11 88888-7777');
    expect(store.fila()).toEqual([ATENDIMENTOS[1]]);
  });

  it('alterna filtro de status pelo card', () => {
    store.alternarFiltro('CHEGOU');
    expect(store.fila()).toEqual([ATENDIMENTOS[0]]);
    store.alternarFiltro('CHEGOU');
    expect(store.filtroStatus()).toBe('');
  });

  it('não autoriza com entregador bloqueado ou ausente', () => {
    store.selecionar(ATENDIMENTOS[0]);
    expect(store.podeAutorizar(ATENDIMENTOS[0])).toBe(false);
    const semEntregador = { ...ATENDIMENTOS[1], status: 'CHEGOU' as const };
    store.selecionar(semEntregador);
    expect(store.podeAutorizar(semEntregador)).toBe(false);
    store.atualizarStatus('AUTORIZADA');
    expect(api.atualizarStatus).not.toHaveBeenCalled();
    expect(store.erro()).toBe('Identifique o entregador antes de liberar a subida.');
  });

  describe('autoatendimento no portão', () => {
    const PEDIDO = { nome: 'Carlos Portão', plataforma: 'iFood', foto: 'https://s3/assinada.jpg', status: 'pendente', portao: 'Portão social', aberto_em: null, saida_aberta_em: null };
    const auto = {
      ...ATENDIMENTOS[1], id: 7, status: 'AGUARDANDO_AUTORIZACAO' as const, origem: 'autoatendimento' as const,
      nome_entregador: null, entregador: null, pedido_portao: PEDIDO,
    };

    it('podeAutorizar: autoatendimento sem entregador selecionado pode; com entregador bloqueado não; origem portaria sem entregador não', () => {
      store.selecionar(auto);
      expect(store.podeAutorizar(auto)).toBe(true);

      store.entregadores.set([{ id: 20, nome: 'João Motoboy', status: 'BLOQUEADO', veiculos: [] }]);
      store.entregadorSelecionadoId.set(20);
      expect(store.podeAutorizar(auto)).toBe(false);

      const portaria = { ...auto, id: 8, origem: 'portaria' as const };
      store.selecionar(portaria);
      expect(store.podeAutorizar(portaria)).toBe(false);
    });

    it('autoriza o atendimento de autoatendimento sem entregador cadastrado', () => {
      store.selecionar(auto);
      store.atualizarStatus('AUTORIZADA');
      expect(api.atualizarStatus).toHaveBeenCalledWith(7, 'AUTORIZADA', expect.objectContaining({ id_entregador: undefined }));
    });

    it('nomeEntregador usa o nome do pedido do portão quando não há entregador cadastrado', () => {
      expect(store.nomeEntregador(auto)).toBe('Carlos Portão');
      expect(store.nomeEntregador({ ...auto, pedido_portao: null })).toBe('Entregador ainda não identificado');
      expect(store.nomeEntregador({ ...auto, entregador: { id: 9, nome: 'Cadastrado', status: 'ATIVO', veiculos: [] } })).toBe('Cadastrado');
    });

    it('bancada 01/12: veioDoInterfone e fotoEntregador (selfie do portão, senão a foto da chamada)', () => {
      const doInterfone = { ...ATENDIMENTOS[0], origem: 'interfone' as const, entrada_interfone: { foto: 'f.jpg', portao: 'Portão social' } };
      expect(store.veioDoInterfone(doInterfone)).toBe(true);
      expect(store.veioDoInterfone({ ...ATENDIMENTOS[0], entrada_interfone: { foto: null, portao: null } })).toBe(true);
      expect(store.veioDoInterfone(ATENDIMENTOS[0])).toBe(false);
      expect(store.veioDoPortao(doInterfone)).toBe(false);
      expect(store.fotoEntregador(doInterfone)).toBe('f.jpg');
      expect(store.fotoEntregador(auto)).toBe(auto.pedido_portao!.foto);
      expect(store.fotoEntregador(ATENDIMENTOS[0])).toBeNull();
    });

    it('veioDoPortao: origem autoatendimento ou pedido do portão', () => {
      expect(store.veioDoPortao(auto)).toBe(true);
      expect(store.veioDoPortao({ ...auto, origem: 'portaria' })).toBe(true);
      expect(store.veioDoPortao(ATENDIMENTOS[0])).toBe(false);
    });
  });

  it('limpa erro antigo ao iniciar uma nova ação de status', () => {
    store.selecionar(ATENDIMENTOS[0]);
    store.erro.set('erro antigo');
    store.motivo.set('Pedido errado');
    api.atualizarStatus.mockReturnValueOnce(NEVER); // requisição ainda em andamento
    store.atualizarStatus('RECUSADA');
    expect(api.atualizarStatus).toHaveBeenCalled();
    expect(store.erro()).toBeNull();
  });

  it('exige motivo para recusar', () => {
    store.selecionar(ATENDIMENTOS[0]);
    store.atualizarStatus('RECUSADA');
    expect(api.atualizarStatus).not.toHaveBeenCalled();
    store.motivo.set('Pedido errado');
    store.atualizarStatus('RECUSADA');
    expect(api.atualizarStatus).toHaveBeenCalledWith(1, 'RECUSADA', { id_entregador: 20, motivo: 'Pedido errado' });
  });

  it('recarga silenciosa mantém o painel e o motivo digitado; erro não apaga a lista', () => {
    store.selecionar(ATENDIMENTOS[0]);
    store.motivo.set('rascunho');
    api.listAtivos.mockReturnValueOnce(throwError(() => ({ error: { message: 'offline' } })));
    store.carregarFila({ silencioso: true });
    expect(store.ativos()).toEqual(ATENDIMENTOS);
    expect(store.erro()).toBe('offline');
    store.carregarFila({ silencioso: true });
    expect(store.selecionado()?.id).toBe(1);
    expect(store.motivo()).toBe('rascunho');
  });

  it('recarga silenciosa bem-sucedida limpa o aviso de erro; carga normal mantém o comportamento', () => {
    // O aviso de erro posto pela própria carga (a ação não: delivery.ciclos.spec).
    api.listAtivos.mockReturnValueOnce(throwError(() => ({ message: 'offline' })));
    store.carregarFila({ silencioso: true });
    expect(store.erro()).toBe('offline');
    store.carregarFila({ silencioso: true });
    expect(store.erro()).toBeNull();
    store.erro.set('outro erro');
    store.carregarFila();
    expect(store.erro()).toBe('outro erro');
  });

  it('recarga silenciosa não liga carregando; se cancela uma carga normal, quem terminar desliga', () => {
    const normal = new Subject<typeof ATENDIMENTOS>();
    api.listAtivos.mockReturnValueOnce(normal as any);
    store.carregarFila(); // carga normal pendente
    expect(store.carregando()).toBe(true);
    const silenciosa = new Subject<typeof ATENDIMENTOS>();
    api.listAtivos.mockReturnValueOnce(silenciosa as any);
    store.carregarFila({ silencioso: true });
    expect(store.carregando()).toBe(true); // ainda esperando a resposta
    silenciosa.next([ATENDIMENTOS[1]]);
    expect(store.ativos()).toEqual([ATENDIMENTOS[1]]);
    expect(store.carregando()).toBe(false); // não fica girando para sempre
    normal.next(ATENDIMENTOS); // resposta atrasada da carga cancelada é ignorada
    expect(store.ativos()).toEqual([ATENDIMENTOS[1]]);
  });

  it('resposta atrasada de uma carga antiga não sobrescreve a mais nova', () => {
    const antiga = new Subject<typeof ATENDIMENTOS>();
    const nova = new Subject<typeof ATENDIMENTOS>();
    api.listAtivos.mockReturnValueOnce(antiga as any).mockReturnValueOnce(nova as any);
    store.carregarFila({ silencioso: true });
    store.carregarFila({ silencioso: true });
    nova.next([ATENDIMENTOS[1]]);
    antiga.next(ATENDIMENTOS);
    expect(store.ativos()).toEqual([ATENDIMENTOS[1]]);
  });

  it('erro de recarga silenciosa não apaga a lista nem liga carregando', () => {
    api.listAtivos.mockReturnValueOnce(throwError(() => ({ error: { message: 'offline' } })));
    store.carregarFila({ silencioso: true });
    expect(store.carregando()).toBe(false);
    expect(store.erro()).toBe('offline');
    expect(store.ativos()).toEqual(ATENDIMENTOS);
  });

  it('recarga silenciosa não liga carregando quando ocioso', () => {
    expect(store.carregando()).toBe(false);
    store.carregarFila({ silencioso: true });
    expect(store.carregando()).toBe(false);
    api.listAtivos.mockReturnValueOnce(throwError(() => ({ error: { message: 'offline' } })));
    store.carregarFila({ silencioso: true });
    expect(store.carregando()).toBe(false);
  });

  describe('ciclos do porteiro', () => {
    it('A1: cancelar aviso agendado exige motivo', () => {
      store.selecionar(ATENDIMENTOS[1]);
      store.atualizarStatus('CANCELADA');
      expect(api.atualizarStatus).not.toHaveBeenCalled();
      expect(store.erro()).toBe('Informe o motivo do cancelamento.');
      store.motivo.set('Entregador não apareceu');
      store.atualizarStatus('CANCELADA');
      expect(api.atualizarStatus).toHaveBeenCalledWith(2, 'CANCELADA', { id_entregador: undefined, motivo: 'Entregador não apareceu' });
    });

    it('A2: atendimento aberto que vira recusado continua no painel com o desfecho e sem ações', () => {
      store.selecionar(ATENDIMENTOS[0]);
      const recusado = { ...ATENDIMENTOS[0], status: 'RECUSADA' as const, motivo: 'Não pedi nada' };
      api.listAtivos.mockReturnValueOnce(of([recusado, ATENDIMENTOS[1]]));
      store.carregarFila({ silencioso: true });
      expect(store.selecionado()).toMatchObject({ id: 1, status: 'RECUSADA', motivo: 'Não pedi nada' });
      expect(store.proximosStatus(store.selecionado()!)).toEqual([]);
    });

    it('A2: atendimento aberto que sai da fila não some do painel: fica marcado como fora da fila', () => {
      store.selecionar(ATENDIMENTOS[0]);
      api.listAtivos.mockReturnValueOnce(of([ATENDIMENTOS[1]]));
      store.carregarFila({ silencioso: true });
      expect(store.selecionado()?.id).toBe(1);
      expect(store.selecionadoSaiu()).toBe(true);
      expect(store.proximosStatus(store.selecionado()!)).toEqual([]);
      store.selecionar(ATENDIMENTOS[1]);
      expect(store.selecionadoSaiu()).toBe(false);
    });

    it('A2: a ação do porteiro grava o desfecho no painel antes de recarregar', () => {
      store.selecionar(ATENDIMENTOS[0]);
      store.motivo.set('Pedido errado');
      api.atualizarStatus.mockReturnValueOnce(of({ ...ATENDIMENTOS[0], status: 'RECUSADA', motivo: 'Pedido errado' }));
      api.listAtivos.mockReturnValueOnce(of([ATENDIMENTOS[1]]));
      store.atualizarStatus('RECUSADA');
      expect(store.selecionado()).toMatchObject({ id: 1, status: 'RECUSADA', motivo: 'Pedido errado' });
    });

    it('A2: recusados e cancelados vão para o fim da fila', () => {
      const cancelado = { ...ATENDIMENTOS[1], id: 3, status: 'CANCELADA' as const };
      api.listAtivos.mockReturnValueOnce(of([cancelado, ...ATENDIMENTOS]));
      store.carregarFila();
      expect(store.fila().map((a) => a.id)).toEqual([1, 2, 3]);
    });

    it('M10: 409 ao mudar o status recarrega a fila', () => {
      store.selecionar(ATENDIMENTOS[0]);
      store.motivo.set('x');
      api.listAtivos.mockClear();
      api.atualizarStatus.mockReturnValueOnce(throwError(() => ({ status: 409, error: { message: 'O atendimento foi alterado por outra operação.' } })));
      store.atualizarStatus('RECUSADA');
      expect(store.erro()).toBe('O atendimento foi alterado por outra operação.');
      expect(api.listAtivos).toHaveBeenCalledTimes(1);
      expect(store.carregando()).toBe(false);
    });
  });

  it('mostra o veículo devolvido no cadastro e volta para a fila', () => {
    api.criarEntregador.mockReturnValue(of({ id: 31, nome: 'Maria Moto', status: 'ATIVO', veiculos: [{ id: 81, placa: 'XYZ9A87' }] }));
    store.iniciarCadastroNoAtendimento();
    store.novoEntregador.nome = 'Maria Moto';
    store.criarEntregador();
    expect(store.entregadores().find((e) => e.id === 31)?.veiculos).toEqual([expect.objectContaining({ placa: 'XYZ9A87' })]);
    expect(store.entregadorSelecionadoId()).toBe(31);
    expect(store.aba()).toBe('fila');
  });

  it('cadastro feito so na aba Entregadores nao seleciona o novo no atendimento aberto', () => {
    api.criarEntregador.mockReturnValue(of({ id: 32, nome: 'Outro', status: 'ATIVO', veiculos: [] }));
    store.entregadorSelecionadoId.set(20);
    store.aba.set('entregadores');
    store.novoEntregador.nome = 'Outro';
    store.criarEntregador();
    expect(store.entregadorSelecionadoId()).toBe(20);
    expect(store.aba()).toBe('entregadores');
  });

  it('preserva veículos quando o PATCH não os devolve', () => {
    const entregador = ATENDIMENTOS[0].entregador!;
    store.entregadores.set([entregador]);
    store.editarEntregador(entregador);
    store.motivoBloqueio = 'Documento inválido';
    api.atualizarEntregador.mockReturnValue(of({ id: 20, nome: entregador.nome, status: 'BLOQUEADO' }));
    store.salvarEntregador();
    expect(store.entregadores()[0].veiculos).toEqual([{ id: 1, placa: 'ABC1D23' }]);
    expect(store.entregadorEmEdicao()).toBeNull();
  });

  it('envia correções do veículo ao salvar', () => {
    const entregador = ATENDIMENTOS[0].entregador!;
    store.entregadores.set([entregador]);
    store.editarEntregador(entregador);
    store.motivoBloqueio = 'Ocorrência confirmada';
    store.entregadorEmEdicao()!.veiculos[0] = { ...store.entregadorEmEdicao()!.veiculos[0], placa: 'XYZ9A87', tipo: 'Moto', modelo: 'CG', cor: 'Preta' };
    api.atualizarEntregador.mockReturnValue(of({ ...entregador, veiculos: [{ id: 1, placa: 'XYZ9A87', tipo: 'Moto', modelo: 'CG', cor: 'Preta' }] }));
    store.salvarEntregador();
    expect(api.atualizarEntregador).toHaveBeenCalledWith(20, expect.objectContaining({ veiculo: { placa: 'XYZ9A87', tipo: 'Moto', modelo: 'CG', cor: 'Preta' } }));
  });

  // varredura 30/11: o turno é texto livre; um porteiro com turno "Síndico"/"Admin" e token sem typeAccess não gerencia.
  it('porteiro com turno "Admin" (sem typeAccess no token) não gerencia entregadores', () => {
    authInfo = { id_condominio: 1, nome: 'Porteiro', turno: 'Admin' };
    expect(store.podeGerenciarEntregadores()).toBe(false);
  });

  it('porteiro não gerencia entregadores', () => {
    authInfo = { id_condominio: 1, nome: 'Porteiro', turno: 'Noturno' };
    expect(store.podeGerenciarEntregadores()).toBe(false);
    store.editarEntregador(ATENDIMENTOS[0].entregador!);
    expect(store.entregadorEmEdicao()).toBeNull();
  });

  it('trocar de aba limpa o erro', () => {
    store.erro.set('falhou');
    store.trocarAba('entregadores');
    expect(store.erro()).toBeNull();
  });

  it('voltar para a aba Fila recarrega a lista em silêncio', () => {
    store.trocarAba('entregadores');
    api.listAtivos.mockClear();
    store.trocarAba('fila');
    expect(api.listAtivos).toHaveBeenCalledTimes(1);
    expect(store.carregando()).toBe(false);
    store.trocarAba('historico');
    expect(api.listAtivos).toHaveBeenCalledTimes(1);
  });

  describe('busca de entregadores', () => {
    const maria = { id: 31, nome: 'Maria Moto', status: 'ATIVO' as const, veiculos: [] };

    beforeEach(() => {
      store.entregadores.set([ATENDIMENTOS[0].entregador!, maria]);
    });

    it('a pesquisa não altera a lista completa', () => {
      api.listEntregadores.mockReturnValueOnce(of([maria]));
      store.buscarEntregadores('mar');
      expect(api.listEntregadores).toHaveBeenCalledWith('mar');
      expect(store.entregadoresBusca()).toEqual([maria]);
      expect(store.entregadores().length).toBe(2);
      expect(store.entregadoresVisiveis()).toEqual([maria]);
    });

    it('texto vazio volta à lista completa sem chamar a API', () => {
      api.listEntregadores.mockReturnValueOnce(of([maria]));
      store.buscarEntregadores('mar');
      api.listEntregadores.mockClear();
      store.buscarEntregadores('   ');
      expect(api.listEntregadores).not.toHaveBeenCalled();
      expect(store.entregadoresBusca()).toBeNull();
      expect(store.entregadoresVisiveis().length).toBe(2);
    });

    it('trocar de aba descarta o filtro; resposta atrasada de busca antiga é ignorada', () => {
      const antiga = new Subject<any[]>();
      api.listEntregadores.mockReturnValueOnce(antiga as any);
      store.buscarEntregadores('ma');
      api.listEntregadores.mockReturnValueOnce(of([maria]));
      store.buscarEntregadores('mar');
      antiga.next([]);
      expect(store.entregadoresBusca()).toEqual([maria]);
      store.trocarAba('fila');
      expect(store.entregadoresBusca()).toBeNull();
    });

    it('editar durante a busca atualiza a lista filtrada também', () => {
      api.listEntregadores.mockReturnValueOnce(of([maria]));
      store.buscarEntregadores('mar');
      api.atualizarEntregador.mockReturnValue(of({ ...maria, nome: 'Maria Silva' }));
      store.editarEntregador(maria);
      store.salvarEntregador();
      expect(store.entregadoresBusca()![0].nome).toBe('Maria Silva');
      expect(store.entregadores().find((e) => e.id === 31)!.nome).toBe('Maria Silva');
    });
  });
});
