import { marcaMoradorInterfone, marcaPedidoInterfone, marcaPortariaInterfone, origemDoAcesso } from '../common/origem-acesso.util';
import { autorizadoPorDoPedido, reconhecimentoDoEvento, statusDoEvento } from './evento-facial.util';

/**
 * Bancada 29/11 (chamada 43): o portão aberto pela autorização do morador aparecia no console como
 * ENTRADA com status "ACESSO NEGADO", subtítulo "Reconhecido pelo terminal facial" e "Liberado
 * por: facial principal".
 */
describe('origemDoAcesso', () => {
  it('reconhece as aberturas sem reconhecimento pelo face_id', () => {
    expect(marcaPedidoInterfone(5)).toBe('interfone:pedido:5');
    expect(origemDoAcesso('interfone:pedido:5')).toEqual({ tipo: 'pedido_interfone', idPedido: 5 });
    expect(origemDoAcesso('interfone:pedido:x')).toEqual({ tipo: 'interfone' });
    expect(origemDoAcesso('interfone')).toEqual({ tipo: 'interfone' });
    expect(origemDoAcesso('credencial_qr')).toEqual({ tipo: 'credencial' });
    expect(origemDoAcesso('cred:12')).toEqual({ tipo: 'credencial' });
    expect(origemDoAcesso('delivery_portao')).toEqual({ tipo: 'delivery' });
    expect(origemDoAcesso('delivery:33')).toEqual({ tipo: 'delivery' });
    expect(origemDoAcesso('F123')).toBeNull();
    expect(origemDoAcesso('')).toBeNull();
    expect(origemDoAcesso(null)).toBeNull();
  });
});

describe('statusDoEvento', () => {
  it('acionado_auto não é "Acesso negado"', () => {
    expect(statusDoEvento('acionado_auto', 'terminal facial', null)).toBe('Portão aberto');
    expect(statusDoEvento('acionado_auto', 'terminal facial', { tipo: 'pedido_interfone', idPedido: 5 })).toBe('Entrada liberada');
    expect(statusDoEvento('acionado_manual', 'botoeira', null)).toBe('Acionado manualmente');
  });

  it('entrada/saída como antes; negado e falha_acionamento → Acesso negado', () => {
    expect(statusDoEvento('entrada', 'terminal facial', null)).toBe('Entrada via terminal facial');
    expect(statusDoEvento('saida', 'catraca', null)).toBe('Saída via catraca');
    expect(statusDoEvento('negado', 'terminal facial', null)).toBe('Acesso negado');
    expect(statusDoEvento('falha_acionamento', 'terminal facial', null)).toBe('Acesso negado');
  });

  it('revisão I1: falha ao acionar uma abertura interna → "Falha ao abrir o portão"', () => {
    expect(statusDoEvento('falha_acionamento', 'terminal facial', { tipo: 'pedido_interfone', idPedido: 5 })).toBe('Falha ao abrir o portão');
    expect(statusDoEvento('falha_acionamento', 'terminal facial', { tipo: 'interfone' })).toBe('Falha ao abrir o portão');
    expect(statusDoEvento('falha_acionamento', 'botoeira', { tipo: 'delivery' })).toBe('Falha ao abrir o portão');
  });

  it('revisão M4: entrega pelo pedido → "Entrega liberada"', () => {
    expect(statusDoEvento('acionado_auto', 'terminal facial', { tipo: 'pedido_interfone', idPedido: 5 }, 'entregador')).toBe('Entrega liberada');
    expect(statusDoEvento('acionado_auto', 'terminal facial', { tipo: 'pedido_interfone', idPedido: 5 }, 'visitante')).toBe('Entrada liberada');
  });
});

describe('reconhecimentoDoEvento', () => {
  it('abertura pelo pedido: portaria virtual (ou central) com o morador autorizando', () => {
    const o = { tipo: 'pedido_interfone' as const, idPedido: 5 };
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, { origem: 'ia' })).toBe('Liberado pela portaria virtual · o morador autorizou');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, { origem: 'central' })).toBe('Liberado pela central · o morador autorizou');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, null)).toBe('Liberado pela portaria virtual · o morador autorizou');
  });

  it('revisão I1: falha (ou negado) com origem de abertura nunca diz que o morador autorizou', () => {
    const o = { tipo: 'pedido_interfone' as const, idPedido: 5 };
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', o, { origem: 'ia' })).toBe('Falha ao abrir pela portaria virtual');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', o, { origem: 'central' })).toBe('Falha ao abrir pela central');
    expect(reconhecimentoDoEvento('negado', 'facial', o, null)).toBe('Falha ao abrir pela portaria virtual');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', { tipo: 'interfone' }, null)).toBe('Falha ao abrir pelo interfone');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', { tipo: 'credencial' }, null)).toBe('QR Code / PIN · falha ao abrir');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', { tipo: 'delivery' }, null)).toBe('Passe de entrega · falha ao abrir');
  });

  it('interfone sem pedido, QR/PIN e passe de entrega', () => {
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', { tipo: 'interfone' }, null)).toBe('Aberto pelo interfone');
    expect(reconhecimentoDoEvento('acionado_auto', 'botoeira', { tipo: 'credencial' }, null)).toBe('QR Code / PIN');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', { tipo: 'delivery' }, null)).toBe('Passe de entrega');
  });

  it('sem origem: "Reconhecido" só quando o facial reconheceu (entrada/saída/negado)', () => {
    expect(reconhecimentoDoEvento('entrada', 'facial', null, null)).toBe('Reconhecido pelo terminal facial');
    expect(reconhecimentoDoEvento('negado', 'facial', null, null)).toBe('Reconhecido pelo terminal facial');
    expect(reconhecimentoDoEvento('entrada', 'tag_reader', null, null)).toBe('Lido pelo leitor de tag RFID');
    expect(reconhecimentoDoEvento('acionado_manual', 'facial', null, null)).toBe('Acionado manualmente pelo terminal facial');
    expect(reconhecimentoDoEvento('acionado_auto', 'botoeira', null, null)).toBe('Registrado pela botoeira');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', null, null)).toBe('Registrado pelo terminal facial');
  });
});

describe('autorizadoPorDoPedido', () => {
  it('o morador que autorizou, pela portaria virtual ou pela central', () => {
    expect(autorizadoPorDoPedido({ respondido_por_nome: 'Vinicius Família', origem: 'ia' })).toBe('Vinicius Família (morador) pela portaria virtual');
    expect(autorizadoPorDoPedido({ respondido_por_nome: ' Ana ', origem: 'central' })).toBe('Ana (morador) pela central');
    expect(autorizadoPorDoPedido({ respondido_por_nome: null, origem: 'ia' })).toBe('Morador pela portaria virtual');
  });
});

/**
 * Bancada 30/11 (chamada 64): o porteiro cadastrou e abriu pelo interfone; o evento saía como
 * "Vinicius (liberado por João) — portão aberto pelo interfone", status "Portão aberto" e "Liberado
 * por: facial principal", sem a entrada do visitante.
 */
describe('abertura pelo cadastro do porteiro (interfone:portaria:<idChamada>)', () => {
  const o = { tipo: 'portaria_interfone' as const, idChamada: 64 };

  it('origemDoAcesso reconhece a marca; marca malformada cai no interfone', () => {
    expect(marcaPortariaInterfone(64)).toBe('interfone:portaria:64');
    expect(origemDoAcesso('interfone:portaria:64')).toEqual(o);
    expect(origemDoAcesso('interfone:portaria:x')).toEqual({ tipo: 'interfone' });
    expect(origemDoAcesso('interfone:portaria:0')).toEqual({ tipo: 'interfone' });
  });

  it('status: "Entrada liberada" (entrega: "Entrega liberada"); falha: "Falha ao abrir o portão"', () => {
    expect(statusDoEvento('acionado_auto', 'terminal facial', o, 'visitante')).toBe('Entrada liberada');
    expect(statusDoEvento('acionado_auto', 'terminal facial', o, 'entregador')).toBe('Entrega liberada');
    expect(statusDoEvento('falha_acionamento', 'terminal facial', o, 'visitante')).toBe('Falha ao abrir o portão');
  });

  it('subtítulo: "Liberado pela portaria — <porteiro>"; sem o nome, só a portaria; falha nunca diz liberado', () => {
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, null, 'João Junior')).toBe('Liberado pela portaria — João Junior');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, null)).toBe('Liberado pela portaria');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', o, null, 'João Junior')).toBe('Falha ao abrir pela portaria');
  });
});

/** 30/11: o morador que atendeu no app cadastrou o visitante ouvido pela IA e abriu. */
describe('abertura pelo cadastro do morador no app (interfone:morador:<idChamada>)', () => {
  const o = { tipo: 'morador_interfone' as const, idChamada: 70 };

  it('origemDoAcesso reconhece a marca; marca malformada cai no interfone', () => {
    expect(marcaMoradorInterfone(70)).toBe('interfone:morador:70');
    expect(origemDoAcesso('interfone:morador:70')).toEqual(o);
    expect(origemDoAcesso('interfone:morador:x')).toEqual({ tipo: 'interfone' });
  });

  it('status "Entrada liberada"; falha "Falha ao abrir o portão"', () => {
    expect(statusDoEvento('acionado_auto', 'terminal facial', o, 'visitante')).toBe('Entrada liberada');
    expect(statusDoEvento('falha_acionamento', 'terminal facial', o, 'visitante')).toBe('Falha ao abrir o portão');
  });

  it('subtítulo: "Liberado pelo morador <nome>"; sem nome, só o morador; falha nunca diz liberado', () => {
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, null, 'Joaquim Pereira')).toBe('Liberado pelo morador Joaquim Pereira');
    expect(reconhecimentoDoEvento('acionado_auto', 'facial', o, null)).toBe('Liberado pelo morador');
    expect(reconhecimentoDoEvento('falha_acionamento', 'facial', o, null, 'Joaquim')).toBe('Falha ao abrir pelo morador');
  });
});
