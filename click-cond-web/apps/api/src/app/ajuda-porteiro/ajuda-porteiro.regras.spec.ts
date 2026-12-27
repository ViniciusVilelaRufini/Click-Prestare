import { avisoForaDoHabito, avisoNaoSaiu, avisoNegadas } from './avisos-regras';
import { resumirVisitante } from './resumo-visitante';
import { NumerosTurno, textoDaIaConferido, textoDoTurno } from './turno-regras';

const sp = (s: string) => new Date(`${s}-03:00`);
const c = (s: string, unidade: string | null = 'Apto 302') => ({ quando: sp(s), unidade });

describe('resumirVisitante', () => {
  it('conta dias, diz o dia e a hora de costume e quem autorizou', () => {
    const r = resumirVisitante(
      // Terças de dezembro; a segunda passagem do dia 22 não é outra visita. 22:30 de terça já é quarta em UTC.
      [c('2026-12-01T14:00:00'), c('2026-12-08T14:20:00'), c('2026-12-15T15:00:00'), c('2026-12-22T14:10:00'), c('2026-12-22T22:30:00')],
      { nome: 'Ana', em: sp('2026-12-22T14:05:00') },
    );
    expect(r.vezes).toBe(4);
    expect(r.texto).toBe(
      'Veio em 4 dias diferentes nos últimos 90, para Apto 302. Sempre às terças. Costuma chegar por volta das 14h. Última entrada em 22/12/2026 22:30. Última autorização: Ana, em 22/12/2026.',
    );
  });

  it('quase sempre a partir de 75%; com 2 dias não há costume', () => {
    const quase = resumirVisitante([c('2026-12-01T09:00:00'), c('2026-12-08T09:00:00'), c('2026-12-15T09:00:00'), c('2026-12-18T20:00:00')], null);
    expect(quase.texto).toContain('Quase sempre às terças');
    expect(quase.texto).not.toContain('Costuma chegar');
    expect(resumirVisitante([c('2026-12-01T09:00:00'), c('2026-12-08T09:00:00')], null).texto).not.toMatch(/sempre|Costuma/i);
  });

  it('várias unidades e nenhuma entrada', () => {
    const r = resumirVisitante([c('2026-12-01T09:00:00'), c('2026-12-02T09:00:00'), c('2026-12-03T09:00:00', 'Apto 10')], null);
    expect(r.texto).toContain('Veio em 3 dias diferentes nos últimos 90, a 2 unidades (mais: Apto 302, 2)');
    expect(resumirVisitante([], null)).toEqual({ vezes: 0, ultimaEm: null, texto: 'Nenhuma entrada registrada nos últimos 90 dias.' });
  });
});

describe('avisos', () => {
  const agora = sp('2026-12-27T18:00:00');
  const v = { id: 7, nome: 'Beto', unidade: 'Apto 302', prestador: false, entrada: sp('2026-12-27T10:00:00'), termino: sp('2026-12-27T17:00:00') };

  it('não saiu: só 30 min depois do fim; prestador também com 12 h dentro', () => {
    expect(avisoNaoSaiu(v, agora)?.texto).toContain('a autorização terminou em 27/12/2026 17:00');
    expect(avisoNaoSaiu({ ...v, termino: sp('2026-12-27T17:40:00') }, agora)).toBeNull();
    const p = { ...v, prestador: true, termino: sp('2027-12-01T00:00:00') };
    expect(avisoNaoSaiu(p, agora)).toBeNull();
    expect(avisoNaoSaiu({ ...p, entrada: sp('2026-12-27T05:00:00') }, agora)?.texto).toContain('mais de 12 horas');
  });

  const segundas = ['11-23', '11-30', '12-07', '12-14', '12-21'].map((d) => sp(`2026-${d}T09:00:00`));
  const p = (chegadas: Date[]) => ({ chave: 's1', nome: 'Carlos', idVisita: null, chegadas });

  it('fora do habitual: dia nunca visto ou 3 h fora da faixa, com 5 dias de histórico', () => {
    expect(avisoForaDoHabito(p([...segundas, sp('2026-12-27T09:00:00')]), agora)?.texto).toBe('Entrou às 09:00. Hoje é domingo e costuma vir às segundas.');
    const segunda = sp('2026-12-28T14:00:00');
    expect(avisoForaDoHabito(p([...segundas, segunda]), segunda)?.texto).toBe('Entrou às 14:00. Costuma chegar às 09:00.');
    const cedo = sp('2026-12-28T11:30:00');
    expect(avisoForaDoHabito(p([...segundas, cedo]), cedo)).toBeNull();
    expect(avisoForaDoHabito(p([...segundas.slice(1), sp('2026-12-27T09:00:00')]), agora)).toBeNull();
    expect(avisoForaDoHabito(p(segundas), agora)).toBeNull();
  });

  it('negadas: a partir de 5', () => {
    const t = [1, 2, 3, 4, 5].map((m) => new Date(agora.getTime() - m * 60_000));
    expect(avisoNegadas(3, 'Portão', t.slice(1))).toBeNull();
    expect(avisoNegadas(3, 'Portão', t)?.texto).toBe('5 acessos negados nos últimos 15 minutos. O último foi às 17:59.');
  });
});

describe('texto do turno', () => {
  const n: NumerosTurno = {
    visitantesDentro: 3, prestadoresDentro: 1, semSaida: 2, esperados: 0, encomendas: 5, encomendasParadas: 2,
    ocorrencias: 1, ocorrenciasVencidas: 0, aparelhos: 4, aparelhosFora: 1,
  };
  const fatos = textoDoTurno(n);

  it('regra fixa', () => {
    expect(textoDoTurno(n, ['Portão'])).toBe(
      'Dentro do condomínio: 3 visitantes e 1 prestador. Dessas pessoas, 2 com a autorização terminada e sem saída registrada. ' +
        '5 encomendas aguardando retirada, sendo 2 delas há mais de 3 dias. 1 ocorrência aberta. 1 aparelho fora do ar: Portão.',
    );
  });

  it('o que está parado é parte do total, nunca uma segunda contagem', () => {
    const t = textoDoTurno({ ...n, encomendas: 1, encomendasParadas: 1, ocorrencias: 4, ocorrenciasVencidas: 4 });
    expect(t).toContain('1 encomenda aguardando retirada há mais de 3 dias.');
    expect(t).toContain('4 ocorrências abertas, todas com prazo vencido.');
  });

  it('IA: texto que soma às escondidas é recusado (resposta real do modelo em 27/12)', () => {
    const m = { ...n, encomendas: 1, encomendasParadas: 1 };
    const f = textoDoTurno(m);
    expect(textoDaIaConferido('Há 1 encomenda aguardando retirada há mais de 3 dias, além de 1 outra encomenda.', f, m)).toBeNull();
    expect(textoDaIaConferido('1 encomenda aguarda retirada há mais de 3 dias e outra aguarda retirada.', f, m)).toBeNull();
  });

  it('IA: aceita só com os mesmos números, no assunto certo e em algarismos', () => {
    const ok = 'Atenção: 1 aparelho fora do ar. Há 3 visitantes dentro e 5 encomendas aguardando.';
    expect(textoDaIaConferido(ok, fatos, n)).toBe(ok);
    expect(textoDaIaConferido('Há 7 visitantes dentro do condomínio agora.', fatos, n)).toBeNull();
    expect(textoDaIaConferido('Há 5 visitantes dentro do condomínio agora.', fatos, n)).toBeNull();
    expect(textoDaIaConferido('Há três visitantes dentro do condomínio agora.', fatos, n)).toBeNull();
    expect(textoDaIaConferido('', fatos, n)).toBeNull();
  });
});
