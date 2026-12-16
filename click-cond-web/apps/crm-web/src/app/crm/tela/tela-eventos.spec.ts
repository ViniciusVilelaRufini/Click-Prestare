import { MontadorSnapshot, lerEventos, lerSnapshot } from './tela-eventos';

const ev = (type: number, timestamp: number, data: object = {}) => ({ type, timestamp, data });

describe('lerEventos', () => {
  it('aceita array de eventos, string JSON e itens em string', () => {
    expect(lerEventos([ev(3, 10)])).toEqual([ev(3, 10)]);
    expect(lerEventos(JSON.stringify([ev(3, 10), ev(3, 11)]))).toEqual([ev(3, 10), ev(3, 11)]);
    expect(lerEventos([JSON.stringify(ev(3, 12))])).toEqual([ev(3, 12)]);
  });

  it('descarta o que não é evento do rrweb e JSON quebrado', () => {
    expect(lerEventos('{quebrado')).toEqual([]);
    expect(lerEventos([null, 1, 'x', { type: 'a', timestamp: 1 }, { type: 3 }, ev(3, 5)])).toEqual([ev(3, 5)]);
    expect(lerEventos(undefined)).toEqual([]);
  });
});

describe('lerSnapshot', () => {
  it('lista com o FullSnapshot (tipo 2) vale; sem ele, null', () => {
    const texto = JSON.stringify([ev(4, 1, { width: 800, height: 600 }), ev(2, 2)]);
    expect(lerSnapshot(texto)?.map((e) => e.type)).toEqual([4, 2]);
    expect(lerSnapshot(JSON.stringify(ev(2, 2)))?.map((e) => e.type)).toEqual([2]);
    expect(lerSnapshot(JSON.stringify([ev(4, 1)]))).toBeNull();
    expect(lerSnapshot('nada')).toBeNull();
  });
});

describe('MontadorSnapshot', () => {
  it('junta as partes na ordem e devolve o texto quando chega a última', () => {
    const m = new MontadorSnapshot();
    expect(m.receber({ parte: 1, total: 3, dados: 'B' })).toBeNull();
    expect(m.receber({ parte: 0, total: 3, dados: 'A' })).toBeNull();
    expect(m.receber({ parte: 2, total: 3, dados: 'C' })).toBe('ABC');
    // Depois de completo, um snapshot novo começa do zero.
    expect(m.receber({ parte: 0, total: 1, dados: 'X' })).toBe('X');
  });

  it('total diferente no meio descarta o snapshot incompleto', () => {
    const m = new MontadorSnapshot();
    m.receber({ parte: 0, total: 3, dados: 'A' });
    expect(m.receber({ parte: 0, total: 2, dados: 'N' })).toBeNull();
    expect(m.receber({ parte: 1, total: 2, dados: 'O' })).toBe('NO');
  });

  it('parte 0 repetida recomeça (o console mandou outro snapshot)', () => {
    const m = new MontadorSnapshot();
    m.receber({ parte: 0, total: 2, dados: 'velho' });
    m.receber({ parte: 0, total: 2, dados: 'A' });
    expect(m.receber({ parte: 1, total: 2, dados: 'B' })).toBe('AB');
  });

  it('pedaço inválido é ignorado e em andamento reflete o estado', () => {
    const m = new MontadorSnapshot();
    expect(m.receber({ parte: 5, total: 2, dados: 'x' })).toBeNull();
    expect(m.receber({ parte: 0, total: 2, dados: 3 as any })).toBeNull();
    expect(m.emAndamento).toBe(false);
    m.receber({ parte: 0, total: 2, dados: 'A' });
    expect(m.emAndamento).toBe(true);
  });
});
