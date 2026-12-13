import {
  agregarMovimento,
  categoriaDoEvento,
  direcaoDoEvento,
  metodoDoEvento,
  passagensDoMovimento,
  topUnidades,
} from './movimento-hoje.util';

/** Painel expandido "Movimento de hoje" (01/12): agregados por hora, tipo e método, no calendário de Brasília. */
describe('movimento-hoje.util', () => {
  describe('categoriaDoEvento', () => {
    it('mapeia o tipo do evento para as quatro categorias do painel', () => {
      expect(categoriaDoEvento('visitante')).toBe('visitante');
      expect(categoriaDoEvento('prestador')).toBe('prestador');
      expect(categoriaDoEvento('funcionario')).toBe('prestador');
      expect(categoriaDoEvento('entregador')).toBe('entregador');
      expect(categoriaDoEvento('morador')).toBe('morador');
    });

    it('operador (acionamento do porteiro) e tipo desconhecido não são pessoa entrando', () => {
      expect(categoriaDoEvento('operador')).toBeNull();
      expect(categoriaDoEvento('')).toBeNull();
      expect(categoriaDoEvento(null)).toBeNull();
    });
  });

  describe('direcaoDoEvento', () => {
    it('abertura (auto/manual) conta como entrada; negado e falha ficam de fora', () => {
      expect(direcaoDoEvento('entrada')).toBe('entrada');
      expect(direcaoDoEvento('acionado_auto')).toBe('entrada');
      expect(direcaoDoEvento('acionado_manual')).toBe('entrada');
      expect(direcaoDoEvento('saida')).toBe('saida');
      expect(direcaoDoEvento('negado')).toBeNull();
      expect(direcaoDoEvento('falha_acionamento')).toBeNull();
    });
  });

  describe('metodoDoEvento', () => {
    const ev = (extra: Record<string, unknown>) => ({ evento: 'entrada', face_id: 'abc', tipo_dispositivo: 'facial', origem: null, ...extra });

    it('pela coluna origem', () => {
      expect(metodoDoEvento(ev({ origem: 'facial' })).metodo).toBe('facial');
      expect(metodoDoEvento(ev({ origem: 'pin' })).metodo).toBe('pin');
      expect(metodoDoEvento(ev({ origem: 'qrcode' })).metodo).toBe('qr');
      expect(metodoDoEvento(ev({ origem: 'qrcode_dinamico' })).metodo).toBe('qr');
      expect(metodoDoEvento(ev({ origem: 'pin_facial' }))).toEqual({ metodo: 'pin', label: 'PIN no facial' });
      expect(metodoDoEvento(ev({ origem: 'qr_facial' }))).toEqual({ metodo: 'qr', label: 'QR no facial' });
      expect(metodoDoEvento(ev({ origem: 'portaria_virtual' }))).toEqual({ metodo: 'interfone', label: 'Portaria virtual' });
      expect(metodoDoEvento(ev({ origem: 'portaria_interfone' })).metodo).toBe('interfone');
      expect(metodoDoEvento(ev({ origem: 'morador_interfone' })).metodo).toBe('interfone');
      expect(metodoDoEvento(ev({ origem: 'interfone_direto' })).metodo).toBe('interfone');
      expect(metodoDoEvento(ev({ origem: 'manual' })).metodo).toBe('manual');
      expect(metodoDoEvento(ev({ origem: 'tag' })).metodo).toBe('tag');
      expect(metodoDoEvento(ev({ origem: 'placa' })).metodo).toBe('placa');
      expect(metodoDoEvento(ev({ origem: 'delivery_portao' })).metodo).toBe('entrega');
    });

    it('evento antigo (origem NULL): o marcador do face_id, depois o tipo do dispositivo', () => {
      expect(metodoDoEvento(ev({ face_id: 'interfone:pedido:9' })).metodo).toBe('interfone');
      expect(metodoDoEvento(ev({ face_id: 'cred:4' })).metodo).toBe('qr');
      expect(metodoDoEvento(ev({ face_id: 'delivery:2' })).metodo).toBe('entrega');
      expect(metodoDoEvento(ev({ face_id: 'trigger_manual', evento: 'acionado_manual' })).metodo).toBe('manual');
      expect(metodoDoEvento(ev({ tipo_dispositivo: 'tag_reader' })).metodo).toBe('tag');
      expect(metodoDoEvento(ev({ tipo_dispositivo: 'qrcode_reader' })).metodo).toBe('qr');
      expect(metodoDoEvento(ev({ tipo_dispositivo: 'lpr' })).metodo).toBe('placa');
      expect(metodoDoEvento(ev({}))).toEqual({ metodo: 'facial', label: 'Reconhecimento facial' });
    });
  });

  describe('agregarMovimento', () => {
    // 01/12/2026 15:00 em Brasília (18:00 UTC).
    const agora = new Date('2026-12-01T18:00:00.000Z');
    const em = (iso: string) => new Date(iso);

    it('separa entradas e saídas de hoje por categoria e hora de Brasília', () => {
      const r = agregarMovimento(
        [
          { quando: em('2026-12-01T11:30:00Z'), direcao: 'entrada', categoria: 'visitante' }, // 08h
          { quando: em('2026-12-01T11:50:00Z'), direcao: 'entrada', categoria: 'entregador' }, // 08h
          { quando: em('2026-12-01T13:10:00Z'), direcao: 'saida', categoria: 'visitante' }, // 10h
          // 01:00 UTC do dia 1 ainda é 22h do dia 30 em Brasília: é ontem.
          { quando: em('2026-12-01T01:00:00Z'), direcao: 'entrada', categoria: 'visitante' },
        ],
        agora,
      );
      expect(r.dia).toBe('2026-12-01');
      expect(r.horaAtual).toBe(15);
      expect(r.entradas.visitante[8]).toBe(1);
      expect(r.entradas.entregador[8]).toBe(1);
      expect(r.saidas.visitante[10]).toBe(1);
      expect(r.entradas.visitante.reduce((s, v) => s + v, 0)).toBe(1);
      expect(r.ontem.visitante[22]).toBe(1);
    });

    it('média dos 7 dias anteriores (hoje fora), por hora', () => {
      const pontos = [];
      // Uma entrada às 09h em cada um dos 7 dias anteriores e mais 7 às 09h de anteontem.
      for (let k = 1; k <= 7; k++) {
        pontos.push({ quando: new Date(Date.parse('2026-12-01T12:05:00Z') - k * 86400_000), direcao: 'entrada' as const, categoria: 'prestador' as const });
      }
      for (let i = 0; i < 7; i++) {
        pontos.push({ quando: em('2026-11-29T12:20:00Z'), direcao: 'entrada' as const, categoria: 'prestador' as const });
      }
      // Hoje às 09h não entra na média.
      pontos.push({ quando: em('2026-12-01T12:10:00Z'), direcao: 'entrada' as const, categoria: 'prestador' as const });
      // 8 dias atrás também não.
      pontos.push({ quando: em('2026-11-23T12:10:00Z'), direcao: 'entrada' as const, categoria: 'prestador' as const });
      const r = agregarMovimento(pontos, agora);
      expect(r.media7d.prestador[9]).toBe(2); // (7 + 7) / 7
      expect(r.ontem.prestador[9]).toBe(1);
      expect(r.entradas.prestador[9]).toBe(1);
    });

    it('saídas não entram na comparação (ontem/média contam entradas)', () => {
      const r = agregarMovimento([{ quando: em('2026-11-30T12:00:00Z'), direcao: 'saida', categoria: 'visitante' }], agora);
      expect(r.ontem.visitante.reduce((s, v) => s + v, 0)).toBe(0);
    });
  });

  describe('topUnidades', () => {
    it('as 5 unidades que mais receberam gente hoje (só entradas, morador não conta)', () => {
      const e = (unidade: string, idApartamento?: number, extra: Record<string, unknown> = {}) =>
        ({ direcao: 'entrada', categoria: 'visitante', unidade, idApartamento, ...extra }) as any;
      const r = topUnidades([
        e('Apto 101', 1), e('Apto 101', 1), e('Apto 101', 1),
        e('Apto 102', 2), e('Apto 102', 2),
        e('Apto 103', 3), e('Apto 104', 4), e('Apto 105', 5), e('Apto 106', 6),
        e('Apto 102', 2, { direcao: 'saida' }),
        e('Apto 109', 9, { categoria: 'morador' }),
        e('', undefined),
      ]);
      expect(r).toHaveLength(5);
      expect(r[0]).toEqual({ idApartamento: 1, unidade: 'Apto 101', total: 3 });
      expect(r[1]).toEqual({ idApartamento: 2, unidade: 'Apto 102', total: 2 });
      expect(r.find((u) => u.unidade === 'Apto 109')).toBeUndefined();
    });
  });

  describe('passagensDoMovimento', () => {
    const t = (s: number) => new Date(Date.parse('2026-12-01T12:00:00Z') + s * 1000);
    const ev = (extra: Record<string, unknown>) => ({ evento: 'entrada', tipo_pessoa: 'visitante', id_pessoa: null, ...extra }) as any;
    const visita = { id: 501, id_pessoa: 800, data_entrada: t(0), data_saida: null, categoria: 'visitante' as const };

    it('a entrada da visita casada com o evento do facial da mesma pessoa (até 2 min) é uma passagem, a do dispositivo', () => {
      const r = passagensDoMovimento([ev({ id_visita: 501, id_pessoa_ref: 800, timestamp: t(40) })], [visita], true);
      expect(r).toHaveLength(1);
      expect(r[0].fonte).toBe('evento');
    });

    it('outra direção, outra pessoa ou longe no tempo: é outro acesso', () => {
      const r = passagensDoMovimento(
        [
          ev({ id_visita: 501, id_pessoa_ref: 800, evento: 'saida', timestamp: t(10) }),
          ev({ id_visita: 7, id_pessoa_ref: 9, timestamp: t(20) }),
          ev({ id_visita: 501, id_pessoa_ref: 800, timestamp: t(600) }),
        ],
        [visita],
        true,
      );
      expect(r).toHaveLength(4);
    });

    it('eco da ponte do leitor de saída: 1 saída, nenhuma entrada', () => {
      const r = passagensDoMovimento(
        [
          ev({ id_pessoa: 501, evento: 'saida', face_id: 'cred:1', timestamp: t(0) }),
          ev({ id_pessoa: 800, evento: 'acionado_auto', face_id: 'cred:1', timestamp: t(1) }),
        ],
        [{ ...visita, data_entrada: null }],
        true,
      );
      expect(r.map((p) => p.direcao)).toEqual(['saida']);
    });

    it('entregador sem pessoa (interfone, passe de entrega) conta; visitante sem pessoa, não', () => {
      const r = passagensDoMovimento(
        [
          ev({ tipo_pessoa: 'entregador', evento: 'acionado_auto', face_id: 'interfone', timestamp: t(0) }),
          ev({ evento: 'acionado_auto', face_id: 'interfone', timestamp: t(300) }),
        ],
        [],
        true,
      );
      expect(r.map((p) => p.categoria)).toEqual(['entregador']);
    });

    it('a categoria do evento de visita é a da Pessoa da visita (entregador)', () => {
      const r = passagensDoMovimento(
        [ev({ id_visita: 501, id_pessoa_ref: 800, timestamp: t(0) })],
        [{ ...visita, categoria: 'entregador' as const }],
        true,
      );
      expect(r.map((p) => p.categoria)).toEqual(['entregador']);
    });

    it('abertura do interfone com a pessoa + check-in da visita até 10 min depois é uma entrada; depois disso, duas', () => {
      const interfone = ev({ id_pessoa: 800, id_pessoa_ref: 800, evento: 'acionado_auto', face_id: 'interfone:portaria:9', timestamp: t(0) });
      expect(passagensDoMovimento([interfone], [{ ...visita, data_entrada: t(180) }], true)).toHaveLength(1);
      expect(passagensDoMovimento([interfone], [{ ...visita, data_entrada: t(900) }], true)).toHaveLength(2);
    });

    it('abertura do interfone marcada só na coluna origem não é eco da ponte', () => {
      const r = passagensDoMovimento(
        [
          ev({ id_visita: 501, id_pessoa_ref: 800, evento: 'saida', timestamp: t(0) }),
          ev({ id_pessoa_ref: 800, evento: 'acionado_auto', origem: 'morador_interfone', id_chamada: 64, face_id: null, timestamp: t(30) }),
        ],
        [{ ...visita, data_entrada: null }],
        true,
      );
      expect(r.map((p) => p.direcao)).toEqual(['saida', 'entrada']);
    });
  });
});
