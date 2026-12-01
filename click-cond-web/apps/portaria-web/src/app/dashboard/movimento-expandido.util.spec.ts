import type { EventoMovimento, MovimentoHoje, PorCategoria } from './dashboard.service';
import { comparacaoMovimento, eventoParaFicha, filtrarEventosMovimento, graficoMovimento, somarCategorias } from './movimento-expandido.util';

const zeros = () => new Array<number>(24).fill(0);
const porCat = (extra: Partial<PorCategoria> = {}): PorCategoria => ({
  visitante: zeros(), prestador: zeros(), entregador: zeros(), morador: zeros(), ...extra,
});
const comHora = (h: number, v: number) => { const a = zeros(); a[h] = v; return a; };

const evento = (extra: Partial<EventoMovimento>): EventoMovimento => ({
  chave: 'f:1', quando: '2026-12-01T13:00:00.000Z', direcao: 'entrada', categoria: 'visitante', metodo: 'facial',
  metodoLabel: 'Reconhecimento facial', nome: 'Fulano', ...extra,
});

describe('movimento-expandido.util', () => {
  it('somarCategorias soma só os tipos escolhidos, hora a hora', () => {
    const p = porCat({ visitante: comHora(9, 2), entregador: comHora(9, 1), morador: comHora(9, 50) });
    expect(somarCategorias(p, ['visitante', 'entregador'])[9]).toBe(3);
    expect(somarCategorias(p, [])[9]).toBe(0);
  });

  describe('comparacaoMovimento', () => {
    const dados = {
      horaAtual: 10,
      entradas: porCat({ visitante: comHora(9, 6) }),
      saidas: porCat({ visitante: comHora(10, 2) }),
      ontem: porCat({ visitante: [...comHora(9, 3).slice(0, 20), 9, 0, 0, 0] }),
      media7d: porCat({ visitante: comHora(8, 4) }),
    } as unknown as MovimentoHoje;

    it('compara hoje até a hora atual com ontem e a média no mesmo horário', () => {
      const c = comparacaoMovimento(dados, ['visitante']);
      expect(c.entradas).toBe(6);
      expect(c.saidas).toBe(2);
      expect(c.ontemAteAgora).toBe(3); // as 9 de ontem às 20h ficam fora
      expect(c.mediaAteAgora).toBe(4);
      expect(c.variacaoOntem).toBe(100);
      expect(c.variacaoMedia).toBe(50);
      expect(c.pico).toEqual({ hora: 9, total: 6 });
    });

    it('diz quais tipos a soma inclui (o cartão do dashboard conta só visitantes)', () => {
      expect(comparacaoMovimento(dados, ['visitante']).tipos).toBe('visitantes');
      expect(comparacaoMovimento(dados, ['visitante', 'prestador', 'entregador']).tipos).toBe(
        'visitantes, prestadores e entregadores',
      );
      expect(comparacaoMovimento(dados, ['prestador', 'morador']).tipos).toBe('prestadores e moradores');
    });

    it('sem base de comparação não inventa porcentagem; sem entradas, sem pico', () => {
      const c = comparacaoMovimento(dados, ['entregador']);
      expect(c.variacaoOntem).toBeNull();
      expect(c.variacaoMedia).toBeNull();
      expect(c.pico).toBeNull();
    });
  });

  it('graficoMovimento empilha os tipos (entrada e saída lado a lado) e traça ontem e média', () => {
    const dados = {
      horaAtual: 12,
      entradas: porCat({ visitante: comHora(9, 2), prestador: comHora(9, 2) }),
      saidas: porCat({ visitante: comHora(9, 1) }),
      ontem: porCat({ visitante: comHora(9, 8) }),
      media7d: porCat({ visitante: comHora(9, 1) }),
    } as unknown as MovimentoHoje;
    const g = graficoMovimento(dados, ['visitante', 'prestador']);
    expect(g.maximo).toBe(8);
    const h9 = g.horas[9];
    expect(h9.entradas.map((s) => s.categoria)).toEqual(['visitante', 'prestador']);
    expect(h9.entradas[0].altura).toBeCloseTo(h9.entradas[1].altura);
    // Empilhado: o segundo segmento fica acima do primeiro.
    expect(h9.entradas[1].y).toBeLessThan(h9.entradas[0].y);
    expect(h9.saidas).toHaveLength(1);
    expect(h9.totalEntradas).toBe(4);
    expect(g.linhaOntem.startsWith('M')).toBe(true);
    expect(g.linhaMedia.startsWith('M')).toBe(true);
    // Hora futura sem dado não ganha barra.
    expect(g.horas[20].entradas).toEqual([]);
  });

  describe('filtrarEventosMovimento', () => {
    const eventos = [
      evento({ chave: 'a', nome: 'Ana Souza', categoria: 'visitante', direcao: 'entrada', metodo: 'facial' }),
      evento({ chave: 'b', nome: 'João Entregas', categoria: 'entregador', direcao: 'entrada', metodo: 'interfone' }),
      evento({ chave: 'c', nome: 'Ana Souza', categoria: 'visitante', direcao: 'saida', metodo: 'manual' }),
      evento({ chave: 'd', nome: 'Síndico Morador', categoria: 'morador', direcao: 'entrada', metodo: 'facial', unidade: 'Bloco A · Apto 101' }),
    ];

    it('tipo, direção, método e busca por nome (sem acento, sem caixa) ou unidade', () => {
      const todos = { categorias: ['visitante', 'prestador', 'entregador', 'morador'] as const, direcao: 'todas' as const, metodo: 'todos' as const, busca: '' };
      expect(filtrarEventosMovimento(eventos, { ...todos, categorias: ['visitante'] }).map((e) => e.chave)).toEqual(['a', 'c']);
      expect(filtrarEventosMovimento(eventos, { ...todos, direcao: 'saida' }).map((e) => e.chave)).toEqual(['c']);
      expect(filtrarEventosMovimento(eventos, { ...todos, metodo: 'interfone' }).map((e) => e.chave)).toEqual(['b']);
      expect(filtrarEventosMovimento(eventos, { ...todos, busca: 'sindico' }).map((e) => e.chave)).toEqual(['d']);
      expect(filtrarEventosMovimento(eventos, { ...todos, busca: 'apto 101' }).map((e) => e.chave)).toEqual(['d']);
    });
  });

  describe('eventoParaFicha', () => {
    it('passagem do dispositivo abre a ficha "Acesso Facial" de sempre, com foto e unidade', () => {
      const f = eventoParaFicha(
        evento({ chave: 'f:9', nome: 'Ana', unidade: 'Apto 101', foto: 'f1', terminal: 'Portão', confianca: 0.9, status: 'Entrada via terminal facial', subtitulo: 'Reconhecido pelo terminal facial' }),
        { f1: 'https://s3/ana.jpg' },
      );
      expect(f.tipo).toBe('Acesso Facial');
      expect(f.direcao).toBe('entrada');
      expect(f.detalhes).toEqual(expect.objectContaining({
        id: 9, nome: 'Ana', blocoApto: 'Apto 101', fotoPessoa: 'https://s3/ana.jpg', terminalNome: 'Portão', confianca: 0.9,
        tipoPessoa: 'visitante', metodoLiberacao: 'facial', reconhecimentoLabel: 'Reconhecido pelo terminal facial',
        dataEntrada: '2026-12-01T13:00:00.000Z', autorizadoPor: 'Portão',
      }));
    });

    it('passagem registrada na portaria abre a ficha de Visitante/Prestador com a visita', () => {
      const f = eventoParaFicha(
        evento({ chave: 'vs:501', direcao: 'saida', categoria: 'prestador', metodo: 'manual', metodoLabel: 'Portaria (baixa)', idVisita: 501, autorizadoPor: 'João' }),
        {},
      );
      expect(f.tipo).toBe('Prestador');
      expect(f.detalhes).toEqual(expect.objectContaining({ id: 501, idVisita: 501, dataSaida: '2026-12-01T13:00:00.000Z', autorizadoPor: 'João', metodoLiberacao: 'manual' }));
    });
  });
});
