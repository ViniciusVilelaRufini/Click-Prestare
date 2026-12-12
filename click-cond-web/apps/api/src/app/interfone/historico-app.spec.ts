import { enriquecerChamada, nomesParaApp, type ChamadaHistorico, type PedidoHistorico } from './historico-app';

const T0 = new Date(Date.UTC(2026, 10, 30, 15, 0, 0));
const seg = (s: number) => new Date(T0.getTime() + s * 1000);

function chamada(c: Partial<ChamadaHistorico> = {}): ChamadaHistorico {
  return { id: 1, tipo: 'facial_unidade', estado: 'encerrada', resultado: 'nao_atendida', created_at: T0, ...c };
}
function pedido(p: Partial<PedidoHistorico> = {}): PedidoHistorico {
  return {
    id: 5,
    id_chamada: 1,
    nome_falado: 'joão da silva',
    motivo: 'Visita',
    tipo: 'visita',
    empresa: null,
    estado: 'pendente',
    respondido_por_id: null,
    respondido_por_nome: null,
    id_visita: null,
    ...p,
  };
}

describe('enriquecerChamada (histórico do app)', () => {
  it('facial tocou na unidade e ninguém atendeu: "Não atendida", alerta, selo de não atendida', () => {
    const e = enriquecerChamada(chamada(), 7);
    expect(e).toMatchObject({ titulo: 'Portão', origem: 'facial', estado_rotulo: 'Não atendida', estado_tom: 'alerta', nao_atendida: true });
    expect(e.porta_aberta_em).toBeNull();
    expect(e.duracao_s).toBeNull();
  });

  it('o próprio morador atendeu e abriu: "Você abriu", duração atendida→fim e porta_aberta_em ISO', () => {
    const e = enriquecerChamada(
      chamada({ resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 7, atendida_em: seg(5), encerrada_em: seg(65), porta_aberta_em: seg(30) }),
      7,
    );
    expect(e).toMatchObject({ estado_rotulo: 'Você abriu', estado_tom: 'ok', nao_atendida: false, duracao_s: 60, porta_aberta_em: seg(30).toISOString() });
  });

  it('outro morador da unidade abriu: primeiro nome dele', () => {
    const e = enriquecerChamada(
      chamada({ resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 8, atendida_por_nome: 'Bruno Morador', porta_aberta_em: seg(30), porta_aberta_por_nome: 'Bruno Morador' }),
      7,
    );
    expect(e.estado_rotulo).toBe('Bruno abriu');
  });

  it('portaria atendeu / abriu', () => {
    expect(enriquecerChamada(chamada({ resultado: 'atendida_portaria', atendida_por_tipo: 'portaria' }), 7)).toMatchObject({ estado_rotulo: 'Portaria atendeu', estado_tom: 'ok', nao_atendida: false });
    expect(enriquecerChamada(chamada({ resultado: 'atendida_portaria', atendida_por_tipo: 'portaria', porta_aberta_em: seg(9) }), 7).estado_rotulo).toBe('Portaria abriu');
  });

  it('portaria virtual com pedido autorizado por mim: título com o nome próprio do pedido, motivo, "Você autorizou"', () => {
    const e = enriquecerChamada(
      chamada({ tipo: 'facial_portaria', resultado: 'atendida_ia', ia_iniciada_em: T0, ia_chamando_em: T0, porta_aberta_em: seg(40) }),
      7,
      { pedido: pedido({ estado: 'autorizado', respondido_por_id: 7, respondido_por_nome: 'Ana' }) },
    );
    expect(e).toMatchObject({ titulo: 'João da Silva', origem: 'portaria_virtual', estado_rotulo: 'Você autorizou', estado_tom: 'ok', motivo: 'Visita', pode_cadastrar: true, id_visita: null });
  });

  it('pedido com visita cadastrada: id_visita, nome do cadastro no título e sem "Cadastrar"', () => {
    const e = enriquecerChamada(chamada({ tipo: 'facial_portaria', ia_iniciada_em: T0, porta_aberta_em: seg(40) }), 7, {
      pedido: pedido({ estado: 'autorizado', respondido_por_id: 8, respondido_por_nome: 'Bruno Morador', id_visita: 77 }),
      visita: { id: 77, nome: 'João Pedro da Silva' },
    });
    expect(e).toMatchObject({ titulo: 'João Pedro da Silva', id_visita: 77, pode_cadastrar: false, estado_rotulo: 'Bruno autorizou' });
  });

  it('pedido negado por mim: "Você recusou"', () => {
    const e = enriquecerChamada(chamada({ tipo: 'facial_portaria', ia_iniciada_em: T0, resultado: 'atendida_ia' }), 7, {
      pedido: pedido({ estado: 'negado', respondido_por_id: 7 }),
    });
    expect(e).toMatchObject({ estado_rotulo: 'Você recusou', estado_tom: 'neutro', nao_atendida: false });
  });

  it('autorizado com o convidado já dentro pelo convite: "A IA abriu com seu convite"', () => {
    const e = enriquecerChamada(chamada({ tipo: 'facial_portaria', ia_iniciada_em: T0 }), 7, {
      pedido: pedido({ estado: 'autorizado', respondido_por_id: 7, id_visita: 3 }),
      visita: { id: 3, nome: 'Maria', entrou_pelo_convite: true },
    });
    expect(e.estado_rotulo).toBe('A IA abriu com seu convite');
  });

  it('entrega (pedido de entrega ou abertura de entregador): origem entrega, empresa, título "Entrega" sem nome, nunca cadastra', () => {
    const e = enriquecerChamada(chamada({ tipo: 'facial_portaria', ia_iniciada_em: T0, foto: 'x.jpg' }), 7, {
      pedido: pedido({ tipo: 'entrega', nome_falado: '', empresa: 'iFood', motivo: null }),
    });
    expect(e).toMatchObject({ origem: 'entrega', titulo: 'Entrega', empresa: 'iFood', pode_cadastrar: false });
    const porAcesso = enriquecerChamada(chamada({ porta_aberta_em: seg(3), atendida_por_tipo: 'morador', atendida_por_id: 7 }), 7, {
      acessos: [{ tipo_pessoa: 'entregador', id_visita: null }],
    });
    expect(porAcesso.origem).toBe('entrega');
  });

  it('a IA conversou sem chamar o morador e nada aconteceu: não é "não atendida" da unidade', () => {
    const e = enriquecerChamada(chamada({ tipo: 'facial_portaria', ia_iniciada_em: T0, resultado: 'atendida_ia' }), 7);
    expect(e).toMatchObject({ nao_atendida: false, estado_tom: 'neutro' });
  });

  it('recusada por mim, cancelada, falha e em andamento', () => {
    expect(enriquecerChamada(chamada({ resultado: 'recusada', recusas: '[7,8]' }), 7).estado_rotulo).toBe('Você recusou');
    expect(enriquecerChamada(chamada({ resultado: 'cancelada' }), 7)).toMatchObject({ estado_rotulo: 'Desligou antes de atender', nao_atendida: false });
    expect(enriquecerChamada(chamada({ resultado: 'falha' }), 7)).toMatchObject({ estado_rotulo: 'Falhou', estado_tom: 'alerta', nao_atendida: false });
    expect(enriquecerChamada(chamada({ estado: 'chamando', resultado: null }), 7)).toMatchObject({ estado_rotulo: 'Em andamento', nao_atendida: false });
  });

  it('morador ligou para a portaria: voce_portaria, "Portaria atendeu" / "Falhou: portaria offline"', () => {
    expect(enriquecerChamada(chamada({ tipo: 'unidade_portaria', resultado: 'atendida_portaria' }), 7)).toMatchObject({ titulo: 'Portaria', origem: 'voce_portaria', estado_rotulo: 'Portaria atendeu', nao_atendida: false, motivo: null });
    expect(enriquecerChamada(chamada({ tipo: 'unidade_portaria', resultado: 'falha' }), 7).estado_rotulo).toBe('Falhou: portaria offline');
    expect(enriquecerChamada(chamada({ tipo: 'unidade_portaria', resultado: 'nao_atendida' }), 7).nao_atendida).toBe(false);
  });

  it('portaria ligou para a unidade: origem portaria; ninguém atendeu conta como não atendida', () => {
    expect(enriquecerChamada(chamada({ tipo: 'portaria_unidade' }), 7)).toMatchObject({ titulo: 'Portaria', origem: 'portaria', nao_atendida: true });
    expect(enriquecerChamada(chamada({ tipo: 'portaria_unidade', resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 7 }), 7).estado_rotulo).toBe('Você atendeu');
  });

  it('morador ligou para o portão (unidade_facial): voce_portao, "Portão (você ligou)", abriu/viu', () => {
    expect(enriquecerChamada(chamada({ tipo: 'unidade_facial', resultado: 'atendida_morador', atendida_em: seg(2), encerrada_em: seg(20) }), 7)).toMatchObject({
      titulo: 'Portão (você ligou)',
      origem: 'voce_portao',
      estado_rotulo: 'Você viu o portão',
      nao_atendida: false,
      duracao_s: 18,
      pode_cadastrar: false,
    });
    expect(enriquecerChamada(chamada({ tipo: 'unidade_facial', resultado: 'atendida_morador', porta_aberta_em: seg(9) }), 7).estado_rotulo).toBe('Você abriu');
    expect(enriquecerChamada(chamada({ tipo: 'unidade_facial', resultado: 'nao_atendida' }), 7)).toMatchObject({ estado_rotulo: 'Não atendida', nao_atendida: false });
  });

  it('pode_cadastrar com só a foto do facial; sem nome nem foto, não', () => {
    expect(enriquecerChamada(chamada({ foto: 'f.jpg', resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 7 }), 7).pode_cadastrar).toBe(true);
    expect(enriquecerChamada(chamada(), 7).pode_cadastrar).toBe(false);
  });
});

/**
 * Auditoria 12/12 (C15, LGPD Art. 6º, III): o app do morador nunca recebe o nome completo de porteiro,
 * operador da central ou responsável de plantão — só o primeiro nome. O próprio morador e a portaria
 * virtual (rótulo) ficam inteiros.
 */
describe('nomesParaApp (quem atendeu / quem abriu no app)', () => {
  it('operador da central: só o primeiro nome em quem atendeu e em quem abriu', () => {
    const c = chamada({ atendida_por_tipo: 'central', atendida_por_id: 3, atendida_por_nome: 'Roberto Operador Silva', porta_aberta_por_nome: 'Roberto Operador Silva' });
    expect(nomesParaApp(c, 7)).toEqual({ atendida_por_nome: 'Roberto', porta_aberta_por_nome: 'Roberto' });
  });

  it('porteiro: só o primeiro nome', () => {
    const c = chamada({ atendida_por_tipo: 'portaria', atendida_por_id: 4, atendida_por_nome: '  Paulo  Porteiro Souza ', porta_aberta_por_nome: 'Paulo Porteiro Souza' });
    expect(nomesParaApp(c, 7)).toEqual({ atendida_por_nome: 'Paulo', porta_aberta_por_nome: 'Paulo' });
  });

  it('responsável de plantão (atende como morador, mas não é quem pergunta): só o primeiro nome', () => {
    const c = chamada({ atendida_por_tipo: 'morador', atendida_por_id: 55, atendida_por_nome: 'Sérgio Síndico Lima', porta_aberta_por_nome: 'Sérgio Síndico Lima' });
    expect(nomesParaApp(c, 7)).toEqual({ atendida_por_nome: 'Sérgio', porta_aberta_por_nome: 'Sérgio' });
  });

  it('o próprio morador: inteiro (atendeu e abriu, ou autorizou o pedido que abriu)', () => {
    const c = chamada({ atendida_por_tipo: 'morador', atendida_por_id: 7, atendida_por_nome: 'Ana Morador', porta_aberta_por_nome: 'Ana Morador' });
    expect(nomesParaApp(c, 7)).toEqual({ atendida_por_nome: 'Ana Morador', porta_aberta_por_nome: 'Ana Morador' });
    const ia = chamada({ atendida_por_tipo: 'ia', atendida_por_nome: 'Portaria virtual', porta_aberta_por_nome: 'Ana Morador' });
    const p = pedido({ estado: 'autorizado', respondido_por_id: 7, respondido_por_nome: 'Ana Morador' });
    expect(nomesParaApp(ia, 7, p)).toEqual({ atendida_por_nome: 'Portaria virtual', porta_aberta_por_nome: 'Ana Morador' });
  });

  it('portaria virtual fica com o rótulo inteiro; outro morador que autorizou, só o primeiro nome', () => {
    const ia = chamada({ atendida_por_tipo: 'ia', atendida_por_nome: 'Portaria virtual', porta_aberta_por_nome: 'Bruno Morador Costa' });
    const p = pedido({ estado: 'autorizado', respondido_por_id: 8, respondido_por_nome: 'Bruno Morador Costa' });
    expect(nomesParaApp(ia, 7, p)).toEqual({ atendida_por_nome: 'Portaria virtual', porta_aberta_por_nome: 'Bruno' });
  });

  it('sem nomes: null', () => {
    expect(nomesParaApp(chamada(), 7)).toEqual({ atendida_por_nome: null, porta_aberta_por_nome: null });
  });
});
