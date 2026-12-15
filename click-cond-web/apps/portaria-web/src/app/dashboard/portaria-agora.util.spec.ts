import type { Pessoa } from '../visitantes/visitantes.service';
import { duracaoCurta, filtrarNaPortaria, linhasNaPortaria, pessoaParaFicha } from './portaria-agora.util';

const AGORA = Date.parse('2026-12-01T18:00:00.000Z'); // 15:00 em Brasília
const h = (horas: number) => new Date(AGORA + horas * 3_600_000).toISOString();

const pessoa = (id: number, extra: Partial<Pessoa> = {}): Pessoa =>
  ({
    id, nome: `Pessoa ${id}`, noLocal: true, is_prestador: 0, foto_pessoa: null, doc_identificacao: null,
    id_apartamento: 10 + id, apartamentoAtual: `Apto ${100 + id}`, apartamentosVisitados: [],
    data_entrada: h(-1), data_saida: null, data_hora_inicio: h(-2), data_hora_termino: h(2),
    ...extra,
  }) as unknown as Pessoa;

describe('portaria-agora.util', () => {
  it('duracaoCurta', () => {
    expect(duracaoCurta(0)).toBe('agora');
    expect(duracaoCurta(59_000)).toBe('agora');
    expect(duracaoCurta(25 * 60_000)).toBe('25 min');
    expect(duracaoCurta(80 * 60_000)).toBe('1 h 20 min');
    expect(duracaoCurta(3 * 3_600_000)).toBe('3 h');
    expect(duracaoCurta(26 * 3_600_000)).toBe('1 d 2 h');
  });

  describe('linhasNaPortaria', () => {
    it('só quem está dentro, com tipo, unidade de destino, tempo dentro e validade', () => {
      const [l, ...resto] = linhasNaPortaria(
        [
          pessoa(1, {
            apartamentosVisitados: [
              { id: 77, label: 'Bloco B · Apto 202', noLocal: true } as any,
              { id: 11, label: 'Apto 101', noLocal: false } as any,
            ],
          }),
          pessoa(2, { noLocal: false }),
        ],
        AGORA,
      );
      expect(resto).toHaveLength(0);
      expect(l).toEqual(expect.objectContaining({ tipo: 'visitante', unidade: 'Bloco B · Apto 202', idApartamento: 77, atrasado: false }));
      expect(l.dentroMs).toBe(3_600_000);
      expect(l.validadeAte).toBe(h(2));
    });

    it('atrasado: passou do horário liberado; os atrasados vêm primeiro, o mais atrasado no topo', () => {
      const linhas = linhasNaPortaria(
        [
          pessoa(1, { data_hora_termino: h(1) }),
          pessoa(2, { data_hora_termino: h(-0.5) }),
          pessoa(3, { data_hora_termino: h(-2), is_prestador: 1 }),
          pessoa(4, { data_hora_termino: null }),
        ],
        AGORA,
      );
      expect(linhas.map((l) => l.pessoa.id)).toEqual([3, 2, 1, 4]);
      expect(linhas[0]).toEqual(expect.objectContaining({ atrasado: true, atrasoMs: 2 * 3_600_000, tipo: 'prestador' }));
      expect(linhas[1].atrasado).toBe(true);
      expect(linhas[3].atrasado).toBe(false); // sem horário não atrasa
    });

    it('sem unidade marcada como "no local", usa a unidade atual da pessoa', () => {
      const [l] = linhasNaPortaria([pessoa(5)], AGORA);
      expect(l.unidade).toBe('Apto 105');
      expect(l.idApartamento).toBe(15);
    });
  });

  it('filtrarNaPortaria: busca (nome, documento, unidade), tipo, unidade e só atrasados', () => {
    const linhas = linhasNaPortaria(
      [
        pessoa(1, { nome: 'José Antônio', doc_identificacao: '123.456' }),
        pessoa(2, { nome: 'Maria', is_prestador: 1, data_hora_termino: h(-1) }),
        pessoa(3, { nome: 'Carla', apartamentoAtual: 'Apto 909', id_apartamento: 99 }),
      ],
      AGORA,
    );
    const base = { busca: '', tipo: 'todos' as const, unidade: '', soAtrasados: false };
    expect(filtrarNaPortaria(linhas, { ...base, busca: 'jose' }).map((l) => l.pessoa.id)).toEqual([1]);
    expect(filtrarNaPortaria(linhas, { ...base, busca: '123' }).map((l) => l.pessoa.id)).toEqual([1]);
    expect(filtrarNaPortaria(linhas, { ...base, tipo: 'prestador' }).map((l) => l.pessoa.id)).toEqual([2]);
    expect(filtrarNaPortaria(linhas, { ...base, unidade: 'Apto 909' }).map((l) => l.pessoa.id)).toEqual([3]);
    expect(filtrarNaPortaria(linhas, { ...base, soAtrasados: true }).map((l) => l.pessoa.id)).toEqual([2]);
  });

  it('pessoaParaFicha abre a mesma ficha de Visitante/Prestador, com a visita', () => {
    const [l] = linhasNaPortaria([pessoa(7, { foto_pessoa: 'https://s3/p.jpg', doc_identificacao: '999', is_prestador: 1 })], AGORA);
    const f = pessoaParaFicha(l);
    expect(f.tipo).toBe('Prestador');
    expect(f.direcao).toBe('entrada');
    expect(f.detalhes).toEqual(expect.objectContaining({
      id: 7, idVisita: 7, nome: 'Pessoa 7', documento: '999', blocoApto: 'Apto 107', tipoPessoa: 'prestador',
      dataEntrada: h(-1), status: 'No local', fotoPessoa: 'https://s3/p.jpg',
    }));
  });
  describe('modo "Dar baixa" (15/12)', () => {
    it('ordem "recentes": atrasados primeiro (o mais atrasado no topo), depois quem entrou por último', () => {
      const linhas = linhasNaPortaria(
        [
          pessoa(1, { data_entrada: h(-3) }),
          pessoa(2, { data_entrada: h(-0.25) }),
          pessoa(3, { data_entrada: h(-5), data_hora_termino: h(-1) }),
          pessoa(4, { data_entrada: h(-1) }),
          pessoa(5, { data_entrada: h(-6), data_hora_termino: h(-3) }),
        ],
        AGORA,
        'recentes',
      );
      expect(linhas.map((l) => l.pessoa.id)).toEqual([5, 3, 2, 4, 1]);
    });

    it('sem a ordem, segue a do painel (quem está há mais tempo primeiro)', () => {
      const linhas = linhasNaPortaria([pessoa(1, { data_entrada: h(-3) }), pessoa(2, { data_entrada: h(-0.25) })], AGORA);
      expect(linhas.map((l) => l.pessoa.id)).toEqual([1, 2]);
    });

    it('busca: quem o servidor achou pelo documento (CPF mascarado na lista) também entra', () => {
      const linhas = linhasNaPortaria(
        [pessoa(1, { nome: 'Bia', doc_identificacao: '***.***.*88-52' }), pessoa(2, { nome: 'Zé', doc_identificacao: '***.***.*11-22' })],
        AGORA,
      );
      const base = { busca: '453', tipo: 'todos' as const, unidade: '', soAtrasados: false };
      expect(filtrarNaPortaria(linhas, base)).toEqual([]);
      expect(filtrarNaPortaria(linhas, { ...base, idsDoServidor: new Set([1]) }).map((l) => l.pessoa.nome)).toEqual(['Bia']);
      // Os outros filtros continuam valendo para quem veio do servidor.
      expect(filtrarNaPortaria(linhas, { ...base, idsDoServidor: new Set([1]), tipo: 'prestador' })).toEqual([]);
    });
  });
});
