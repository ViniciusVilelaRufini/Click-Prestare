import {
  chavePessoaDoEvento,
  COLUNA_DO_ESPACO,
  limparRefs,
  ORIGENS_EVENTO,
  origemDaLeitura,
  rotuloDaCredencialFacial,
  origemEfetiva,
  refsDaPessoa,
  refsDaVisita,
  refsDoMarcadorLegado,
  refsDoOperador,
  soOrigem,
  wherePessoaDoEvento,
} from './evento-acesso.util';

describe('evento-acesso.util (origem e pessoa tipadas em Acessos_Facial)', () => {
  it('ORIGENS_EVENTO tem os 13 valores do design + PIN/QR no facial e nenhum passa de 30 caracteres', () => {
    expect([...ORIGENS_EVENTO]).toEqual([
      'facial', 'qrcode', 'qrcode_dinamico', 'pin', 'tag', 'placa', 'guarita', 'manual',
      'portaria_virtual', 'portaria_interfone', 'morador_interfone', 'interfone_direto', 'delivery_portao',
      'pin_facial', 'qr_facial',
    ]);
    expect(ORIGENS_EVENTO.every((o) => o.length <= 30)).toBe(true);
  });

  it('refsDaPessoa põe o id na coluna do espaço e nada nas outras', () => {
    expect(refsDaPessoa('morador', 12)).toEqual({ id_morador: 12 });
    expect(refsDaPessoa('prestador', 3)).toEqual({ id_prestador: 3 });
    expect(refsDaPessoa('pessoa', 2000001)).toEqual({ id_pessoa_ref: 2000001 });
    expect(refsDaPessoa('visitante_legado', 5)).toEqual({ id_visitante: 5 });
    expect(COLUNA_DO_ESPACO).toEqual({
      morador: 'id_morador', prestador: 'id_prestador', pessoa: 'id_pessoa_ref', visitante_legado: 'id_visitante',
    });
    expect(refsDaPessoa('morador', null)).toEqual({});
    expect(refsDaPessoa('morador', 0)).toEqual({});
    expect(refsDaPessoa('morador', NaN)).toEqual({});
    expect(refsDaPessoa(null, 4)).toEqual({});
  });

  it('refsDaVisita migrado → id_visita e id_pessoa_ref; legado → id_visitante', () => {
    expect(refsDaVisita({ id: 1000007, id_pessoa: 2000003 }, true)).toEqual({ id_visita: 1000007, id_pessoa_ref: 2000003 });
    expect(refsDaVisita({ id: 1000007 }, true)).toEqual({ id_visita: 1000007 });
    expect(refsDaVisita({ id: 9 }, false)).toEqual({ id_visitante: 9 });
    expect(refsDaVisita(null, true)).toEqual({});
  });

  it('refsDoOperador: tipo_sub funcionario_portaria → id_operador_portaria; sem tipo_sub → id_operador_user; papel operador_central → {}', () => {
    expect(refsDoOperador({ sub: 4, tipo_sub: 'funcionario_portaria' })).toEqual({ id_operador_portaria: 4 });
    expect(refsDoOperador({ sub: 8 })).toEqual({ id_operador_user: 8 });
    expect(refsDoOperador({ sub: 8, papel: 'operador_central' })).toEqual({});
    expect(refsDoOperador({ sub: 8, tipo_sub: 'funcionario_portaria', papel: 'operador_central' })).toEqual({});
    expect(refsDoOperador(null)).toEqual({});
    expect(refsDoOperador({})).toEqual({});
  });

  it('refsDoMarcadorLegado traduz os marcadores de face_id', () => {
    expect(refsDoMarcadorLegado('interfone:pedido:7')).toEqual({ origem: 'portaria_virtual', id_pedido: 7 });
    expect(refsDoMarcadorLegado('interfone:portaria:9')).toEqual({ origem: 'portaria_interfone', id_chamada: 9 });
    expect(refsDoMarcadorLegado('interfone:morador:9')).toEqual({ origem: 'morador_interfone', id_chamada: 9 });
    expect(refsDoMarcadorLegado('interfone')).toEqual({ origem: 'interfone_direto' });
    expect(refsDoMarcadorLegado('cred:3')).toEqual({ origem: 'qrcode_dinamico' });
    expect(refsDoMarcadorLegado('credencial_qr')).toEqual({ origem: 'qrcode_dinamico' });
    expect(refsDoMarcadorLegado('delivery:4')).toEqual({ origem: 'delivery_portao' });
    expect(refsDoMarcadorLegado('delivery_portao')).toEqual({ origem: 'delivery_portao' });
    expect(refsDoMarcadorLegado('trigger_manual')).toEqual({ origem: 'manual' });
    expect(refsDoMarcadorLegado('morador_12')).toEqual({});
    expect(refsDoMarcadorLegado(null)).toEqual({});
  });

  it('origemDaLeitura: dinâmica > qr (viaPin → pin) > tag > placa > externalId(facial) > null', () => {
    expect(origemDaLeitura({ dinamica: true, qr: 'x', tag: 't' })).toBe('qrcode_dinamico');
    expect(origemDaLeitura({ qr: 'x', tag: 't' })).toBe('qrcode');
    expect(origemDaLeitura({ qr: '123456', viaPin: true })).toBe('pin');
    expect(origemDaLeitura({ tag: 't', placa: 'ABC1D23' })).toBe('tag');
    expect(origemDaLeitura({ placa: 'ABC1D23', externalId: 'morador_1' })).toBe('placa');
    expect(origemDaLeitura({ externalId: 'morador_1' })).toBe('facial');
    expect(origemDaLeitura({})).toBeNull();
  });

  it('PIN/QR no facial: origem da credencial do facial vale sobre o externalId; limparRefs mantém as novas', () => {
    expect(origemDaLeitura({ credencialFacial: 'pin_facial', externalId: '123456' })).toBe('pin_facial');
    expect(origemDaLeitura({ credencialFacial: 'qr_facial', externalId: '123456' })).toBe('qr_facial');
    expect(origemDaLeitura({ credencialFacial: null, externalId: '123456' })).toBe('facial');
    expect(limparRefs({ origem: 'pin_facial' })).toEqual({ origem: 'pin_facial' });
    expect(limparRefs({ origem: 'qr_facial' })).toEqual({ origem: 'qr_facial' });
    expect(rotuloDaCredencialFacial('pin_facial')).toBe('PIN no facial');
    expect(rotuloDaCredencialFacial('qr_facial')).toBe('QR no facial');
    expect(rotuloDaCredencialFacial('pin')).toBeNull();
    expect(origemEfetiva({ origem: 'pin_facial', face_id: 'pin_facial:v9' })).toBeNull();
  });

  it('limparRefs descarta origem fora da lista e id <= 0', () => {
    expect(limparRefs({ origem: 'qrcode', id_morador: 5, id_visita: 0, id_pedido: -1, id_chamada: 1.5, id_prestador: undefined })).toEqual({
      origem: 'qrcode', id_morador: 5,
    });
    expect(limparRefs({ origem: 'inventada' as any, id_morador: 5 })).toEqual({ id_morador: 5 });
    expect(limparRefs(null)).toEqual({});
    expect(limparRefs(undefined)).toEqual({});
  });

  it('soOrigem mantém só a origem (regravação após P2003)', () => {
    expect(soOrigem({ origem: 'qrcode', id_morador: 5, id_visita: 2 })).toEqual({ origem: 'qrcode' });
    expect(soOrigem({ id_morador: 5 })).toEqual({});
  });

  describe('origemEfetiva', () => {
    it('usa as colunas quando há origem', () => {
      expect(origemEfetiva({ origem: 'portaria_virtual', id_pedido: 7 })).toEqual({ tipo: 'pedido_interfone', idPedido: 7 });
      expect(origemEfetiva({ origem: 'portaria_interfone', id_chamada: 9 })).toEqual({ tipo: 'portaria_interfone', idChamada: 9 });
      expect(origemEfetiva({ origem: 'morador_interfone', id_chamada: 9 })).toEqual({ tipo: 'morador_interfone', idChamada: 9 });
      expect(origemEfetiva({ origem: 'interfone_direto', id_chamada: 11 })).toEqual({ tipo: 'interfone', idChamada: 11 });
      expect(origemEfetiva({ origem: 'interfone_direto' })).toEqual({ tipo: 'interfone' });
    });
    it('cai no face_id quando origem é null', () => {
      expect(origemEfetiva({ origem: null, face_id: 'interfone:pedido:9' })).toEqual({ tipo: 'pedido_interfone', idPedido: 9 });
      expect(origemEfetiva({ face_id: 'cred:3' })).toEqual({ tipo: 'credencial' });
      expect(origemEfetiva({ face_id: 'abc' })).toBeNull();
    });
    it('origem interfone sem o id da coluna usa o marcador do face_id; sem nada, interfone genérico', () => {
      expect(origemEfetiva({ origem: 'portaria_virtual', face_id: 'interfone:pedido:5' })).toEqual({ tipo: 'pedido_interfone', idPedido: 5 });
      expect(origemEfetiva({ origem: 'portaria_virtual', face_id: '' })).toEqual({ tipo: 'interfone' });
    });
    it('origem facial/tag/placa/pin/qrcode/manual/guarita → null; qrcode_dinamico → credencial; delivery_portao → delivery', () => {
      for (const o of ['facial', 'tag', 'placa', 'pin', 'qrcode', 'manual', 'guarita']) {
        expect(origemEfetiva({ origem: o, face_id: 'interfone:pedido:9' })).toBeNull();
      }
      expect(origemEfetiva({ origem: 'qrcode_dinamico' })).toEqual({ tipo: 'credencial' });
      expect(origemEfetiva({ origem: 'delivery_portao' })).toEqual({ tipo: 'delivery' });
    });
    it('origem desconhecida (valor novo ainda não conhecido) cai no face_id', () => {
      expect(origemEfetiva({ origem: 'algo_novo', face_id: 'interfone' })).toEqual({ tipo: 'interfone' });
    });
  });

  it('wherePessoaDoEvento monta o OR com fallback legado só para coluna null', () => {
    expect(wherePessoaDoEvento('morador', 12, ['morador', 'funcionario'])).toEqual({
      OR: [
        { id_morador: { in: [12] } },
        { id_morador: null, tipo_pessoa: { in: ['morador', 'funcionario'] }, id_pessoa: { in: [12] } },
      ],
    });
    expect(wherePessoaDoEvento('pessoa', [2000001, 2000002], ['visitante'])).toEqual({
      OR: [
        { id_pessoa_ref: { in: [2000001, 2000002] } },
        { id_pessoa_ref: null, tipo_pessoa: { in: ['visitante'] }, id_pessoa: { in: [2000001, 2000002] } },
      ],
    });
  });

  it('chavePessoaDoEvento prefere a coluna tipada e cai em leg:<tipo>:<id>', () => {
    expect(chavePessoaDoEvento({ id_morador: 12, tipo_pessoa: 'morador', id_pessoa: 99 })).toBe('mor:12');
    expect(chavePessoaDoEvento({ id_prestador: 3 })).toBe('pre:3');
    expect(chavePessoaDoEvento({ id_pessoa_ref: 2000001, id_visita: 1000004 })).toBe('pes:2000001');
    expect(chavePessoaDoEvento({ id_visitante: 5 })).toBe('vis:5');
    expect(chavePessoaDoEvento({ tipo_pessoa: 'visitante', id_pessoa: 7 })).toBe('leg:visitante:7');
    expect(chavePessoaDoEvento({ tipo_pessoa: 'visitante', id_pessoa: null })).toBeNull();
    expect(chavePessoaDoEvento({})).toBeNull();
  });
});
