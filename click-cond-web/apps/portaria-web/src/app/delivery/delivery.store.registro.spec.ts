import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { DeliveryAlertasService } from './delivery-alertas.service';
import { DeliveryAtendimento } from './delivery.model';
import { DeliveryApi } from './delivery.service';
import { DeliveryStore } from './delivery.store';
import { ATENDIMENTOS, DeliveryApiStub, TOKEN_SINDICO } from './delivery.testing';

describe('DeliveryStore — registro com autorização', () => {
  let store: DeliveryStore;
  let api: DeliveryApiStub;
  const alertas = { marcarAcaoLocal: jest.fn(), pendentes: () => 0 };
  const criadoBase = { ...ATENDIMENTOS[0], id: 99, status: 'CHEGOU' as const, modo_entrega: 'UNIDADE' as const };

  beforeEach(() => {
    alertas.marcarAcaoLocal.mockClear();
    TestBed.configureTestingModule({
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token: TOKEN_SINDICO } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        { provide: DeliveryAlertasService, useValue: alertas },
      ],
    });
    store = TestBed.inject(DeliveryStore);
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.unidadesRegistro.set([{ id: 10, bloco: 'Bloco A', apto: '101' }]);
    store.abrirRegistro();
    store.registro.id_apartamento = 10;
    store.registro.id_entregador = 20;
    store.entregadores.set([{ ...ATENDIMENTOS[0].entregador!, status: 'ATIVO' }]);
  });

  function registrar(criado: Partial<DeliveryAtendimento> = {}) {
    const c = { ...criadoBase, ...criado } as DeliveryAtendimento;
    api.registrarNaPortaria.mockReturnValue(of(c));
    api.listAtivos.mockReturnValue(of([c]));
    store.registrarEntrega();
    return c;
  }

  it('padrão pede autorização e o botão diz isso', () => {
    expect(store.registro.autorizacao).toBe('PEDIR');
    expect(store.statusSeguinteDoRegistro()).toBe('AGUARDANDO_AUTORIZACAO');
    expect(store.textoBotaoRegistro()).toBe('Registrar e pedir autorização');
  });

  it('UNIDADE + PEDIR pede autorização ao morador depois do POST', () => {
    registrar();
    expect(api.atualizarStatus).toHaveBeenCalledWith(99, 'AGUARDANDO_AUTORIZACAO', expect.anything());
    expect(store.aviso()).toBe('Entrega registrada para Bloco A · Apto 101 e pedido enviado ao morador.');
    expect(store.salvandoRegistro()).toBe(false);
    expect(store.selecionado()?.id).toBe(99);
  });

  it('JA_AUTORIZOU libera a subida com o entregador do formulário', () => {
    store.registro.autorizacao = 'JA_AUTORIZOU';
    expect(store.textoBotaoRegistro()).toBe('Registrar e liberar subida');
    registrar();
    expect(api.atualizarStatus).toHaveBeenCalledWith(99, 'AUTORIZADA', expect.objectContaining({ id_entregador: 20 }));
    expect(store.aviso()).toMatch(/e subida liberada\.$/);
  });

  it('PORTARIA deixa na portaria', () => {
    store.registro.modo_entrega = 'PORTARIA';
    expect(store.textoBotaoRegistro()).toBe('Registrar e deixar na portaria');
    registrar({ modo_entrega: 'PORTARIA' });
    expect(api.atualizarStatus).toHaveBeenCalledWith(99, 'RETIRADA_NA_PORTARIA', expect.anything());
    expect(store.aviso()).toMatch(/e deixada na portaria\.$/);
  });

  it('falha no PATCH mantém o registro e orienta o porteiro', () => {
    api.atualizarStatus.mockReturnValue(throwError(() => ({ status: 409, error: { message: 'Já mudou' } })));
    registrar();
    expect(store.erro()).toContain('Entrega registrada para');
    expect(store.erro()).toContain('pedir a autorização: Já mudou');
    expect(store.erro()).toContain('Use os botões do atendimento');
    expect(store.registrando()).toBe(false);
    expect(api.registrarNaPortaria).toHaveBeenCalledTimes(1);
    expect(store.selecionado()?.id).toBe(99);
  });

  it('aviso do morador já aberto (juntado) ainda faz o PATCH', () => {
    registrar({ juntado_ao_aviso: true });
    expect(api.atualizarStatus).toHaveBeenCalledWith(99, 'AGUARDANDO_AUTORIZACAO', expect.anything());
  });

  it('avisa o serviço de alertas para não tocar o próprio som', () => {
    registrar();
    expect(alertas.marcarAcaoLocal).toHaveBeenCalled();
  });

  it('observacaoPortaria lê o texto do primeiro evento de chegada da portaria', () => {
    const base = ATENDIMENTOS[0];
    const com = {
      ...base,
      eventos: [{ id: 1, status_anterior: null, status_novo: 'CHEGOU', created_at: '', autor_nome: 'P', autor_papel: 'portaria', mensagem: 'Registrada na portaria (sem aviso do morador): Teste' }],
    } as unknown as DeliveryAtendimento;
    const sem = { ...com, eventos: [{ ...com.eventos[0], mensagem: 'Outra coisa' }] } as DeliveryAtendimento;
    expect(store.observacaoPortaria(com)).toBe('Teste');
    expect(store.observacaoPortaria(sem)).toBeNull();
  });

  it('separa fila ativa das encerradas', () => {
    const recusada = { ...ATENDIMENTOS[1], id: 5, status: 'RECUSADA' as const };
    store.ativos.set([ATENDIMENTOS[0], recusada]);
    expect(store.filaAtiva().map((a) => a.id)).toEqual([1]);
    expect(store.encerradasRecentes().map((a) => a.id)).toEqual([5]);
  });

  it('aba Hoje carrega os encerrados do dia', () => {
    const fechada = { ...ATENDIMENTOS[0], id: 8, status: 'CONCLUIDA' as const };
    api.listHoje.mockReturnValue(of([fechada]));
    store.trocarAba('hoje');
    expect(api.listHoje).toHaveBeenCalled();
    expect(store.hoje()).toEqual([fechada]);
  });

  it('busca de unidade sugere e escolherUnidade preenche o registro', () => {
    store.buscaUnidade.set('101');
    expect(store.sugestoesUnidade().map((u) => u.id)).toEqual([10]);
    store.escolherUnidade(10);
    expect(store.unidadeDoRegistro()?.id).toBe(10);
    store.escolherUnidade(null);
    expect(store.unidadeDoRegistro()).toBeNull();
  });

  it('abrirRegistroPorLink abre o painel', () => {
    store.registrando.set(false);
    store.abrirRegistroPorLink();
    expect(store.registrando()).toBe(true);
  });
});
