import { VisitanteTimelineEntry } from './visitantes.service';
import {
  eventosDaUnidade,
  eventosDoTipo,
  formatarDuracao,
  parearPermanencias,
  resumoMetodo,
  tituloFoco,
  categoriaDoMetodo,
} from './detalhe-visitante.util';

let seq = 0;
function ev(
  evento: VisitanteTimelineEntry['evento'],
  hhmm: string,
  extra: Partial<VisitanteTimelineEntry> = {},
): VisitanteTimelineEntry {
  return {
    evento,
    timestamp: `2026-12-10T${hhmm}:00.000Z`,
    metodo: 'facial',
    metodoLabel: 'Facial',
    idVisitanteRegistro: ++seq,
    ...extra,
  };
}

describe('detalhe-visitante.util', () => {
  describe('eventosDoTipo', () => {
    it('devolve só o tipo pedido, mais recente primeiro', () => {
      const t = [ev('entrada', '10:00'), ev('saida', '11:00'), ev('entrada', '12:00'), ev('negado', '09:00')];
      const r = eventosDoTipo(t, 'entrada');
      expect(r.map((e) => e.timestamp)).toEqual([
        '2026-12-10T12:00:00.000Z',
        '2026-12-10T10:00:00.000Z',
      ]);
      expect(eventosDoTipo(t, 'negado')).toHaveLength(1);
    });
  });

  describe('eventosDaUnidade', () => {
    it('ignora eventos de outro apartamento ou sem apartamento', () => {
      const t = [
        ev('entrada', '10:00', { idApartamento: 106 }),
        ev('entrada', '11:00', { idApartamento: 107 }),
        ev('entrada', '12:00'),
        ev('saida', '13:00', { idApartamento: 106 }),
      ];
      const r = eventosDaUnidade(t, 106);
      expect(r.map((e) => e.evento)).toEqual(['saida', 'entrada']);
    });
  });

  describe('parearPermanencias', () => {
    it('pareia entrada/saída e deixa a última aberta, mais recente primeiro', () => {
      const r = parearPermanencias([ev('entrada', '10:00'), ev('saida', '11:30'), ev('entrada', '12:00')]);
      expect(r).toHaveLength(2);
      expect(r[0].entrada.timestamp).toContain('12:00');
      expect(r[0].saida).toBeNull();
      expect(r[0].duracaoMs).toBeNull();
      expect(r[1].duracaoMs).toBe(90 * 60_000);
    });

    it('duas entradas seguidas: a primeira fica sem saída', () => {
      const r = parearPermanencias([ev('entrada', '10:00'), ev('entrada', '11:00'), ev('saida', '12:00')]);
      expect(r).toHaveLength(2);
      expect(r[1].entrada.timestamp).toContain('10:00');
      expect(r[1].saida).toBeNull();
      expect(r[0].duracaoMs).toBe(60 * 60_000);
    });

    it('ignora saída sem entrada antes e eventos negados', () => {
      const r = parearPermanencias([ev('saida', '09:00'), ev('negado', '09:30'), ev('entrada', '10:00')]);
      expect(r).toHaveLength(1);
      expect(r[0].saida).toBeNull();
    });

    it('ordena por timestamp mesmo com entrada fora de ordem', () => {
      const r = parearPermanencias([ev('saida', '11:00'), ev('entrada', '10:00')]);
      expect(r[0].duracaoMs).toBe(60 * 60_000);
    });
  });

  describe('resumoMetodo', () => {
    it('separa por método e ignora negado', () => {
      const t = [
        ev('entrada', '10:00', { metodo: 'facial' }),
        ev('saida', '11:00', { metodo: 'pin' }),
        ev('negado', '12:00', { metodo: 'pin' }),
        ev('entrada', '13:00', { metodo: 'pin' }),
      ];
      const r = resumoMetodo(t);
      expect(r.facial).toHaveLength(1);
      expect(r.pin).toHaveLength(2);
      expect(r.interfone).toHaveLength(0);
    });

    // 14/12: "0 facial · 2 PIN" com 4 entradas — as do interfone não entravam em nenhum método.
    it('portaria virtual, porteiro e morador pelo interfone viram "interfone"; QR/PIN do convite é PIN', () => {
      const t = [
        ev('entrada', '08:00', { metodo: 'portaria_virtual' }),
        ev('entrada', '09:00', { metodo: 'portaria_interfone' }),
        ev('entrada', '10:00', { metodo: 'morador_interfone' }),
        ev('entrada', '11:00', { metodo: 'credencial' }),
        ev('saida', '12:00', { metodo: 'pin' }),
        ev('entrada', '13:00', { metodo: 'facial' }),
        ev('negado', '14:00', { metodo: 'portaria_virtual' }),
      ];
      const r = resumoMetodo(t);
      expect(r.interfone.map((e) => e.metodo)).toEqual(['morador_interfone', 'portaria_interfone', 'portaria_virtual']);
      expect(r.pin).toHaveLength(2);
      expect(r.facial).toHaveLength(1);
    });

    it('categoriaDoMetodo: passe de entrega e desconhecido ficam fora', () => {
      expect(categoriaDoMetodo('delivery')).toBeNull();
      expect(categoriaDoMetodo(undefined)).toBeNull();
      expect(categoriaDoMetodo('portaria_virtual')).toBe('interfone');
    });
  });

  describe('tituloFoco', () => {
    it('devolve o título de cada foco', () => {
      expect(tituloFoco({ tipo: 'entradas' })).toBe('Entradas');
      expect(tituloFoco({ tipo: 'saidas' })).toBe('Saídas');
      expect(tituloFoco({ tipo: 'recusas' })).toBe('Recusas');
      expect(tituloFoco({ tipo: 'permanencia' })).toBe('Permanência');
      expect(tituloFoco({ tipo: 'metodo' })).toBe('Método de acesso');
      expect(tituloFoco({ tipo: 'apartamento', idApartamento: 1 })).toBe('Apartamento visitado');
      expect(tituloFoco({ tipo: 'unidade' })).toBe('Unidade de destino');
      expect(tituloFoco({ tipo: 'autorizacao' })).toBe('Autorizado por');
      expect(tituloFoco({ tipo: 'janela' })).toBe('Janela de acesso');
    });
  });

  describe('formatarDuracao', () => {
    it('formata minutos, horas e nulo', () => {
      expect(formatarDuracao(null)).toBe('—');
      expect(formatarDuracao(45 * 60_000)).toBe('45 min');
      expect(formatarDuracao(90 * 60_000)).toBe('1 h 30 min');
      expect(formatarDuracao(120 * 60_000)).toBe('2 h');
    });
  });
});
