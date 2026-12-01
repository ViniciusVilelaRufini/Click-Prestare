import { acharUnidadeDoMorador } from './morador-falado';

/**
 * Bancada 29/11: "a maioria das entregas só tem o nome dos moradores". identificar_unidade aceita o
 * nome do morador quando a pessoa não sabe a unidade. Só uma unidade possível conta; o resto é
 * neutro (a IA pede bloco e apartamento, sem confirmar nem negar quem mora onde).
 */
describe('acharUnidadeDoMorador', () => {
  const moradores = [
    { idPessoa: 7, nome: 'Joaquim Pereira', idApartamento: 100 },
    { idPessoa: 8, nome: 'Bruno Lima', idApartamento: 100 },
    { idPessoa: 9, nome: 'Carla Souza Vieira', idApartamento: 200 },
    { idPessoa: 10, nome: 'Ana Paula Ribeiro', idApartamento: 300 },
    { idPessoa: 11, nome: 'Ana Costa', idApartamento: 400 },
    // A mesma pessoa em duas unidades.
    { idPessoa: 12, nome: 'Marcos Tavares', idApartamento: 500 },
    { idPessoa: 12, nome: 'Marcos Tavares', idApartamento: 600 },
  ];

  it('nome e sobrenome de um morador → a unidade dele (tolerância do nome falado)', () => {
    expect(acharUnidadeDoMorador('Joaquim Pereira', moradores)).toEqual({ tipo: 'unica', idApartamento: 100 });
    expect(acharUnidadeDoMorador('joaquim pereyra', moradores)).toEqual({ tipo: 'unica', idApartamento: 100 });
    expect(acharUnidadeDoMorador('Carla Vieira', moradores)).toEqual({ tipo: 'unica', idApartamento: 200 });
    expect(acharUnidadeDoMorador('Carla Souza', moradores)).toEqual({ tipo: 'unica', idApartamento: 200 });
  });

  it('sobrenome dito só como inicial ("L.", "V") conta como ausente: busca pelo primeiro nome', () => {
    expect(acharUnidadeDoMorador('Bruno L.', moradores)).toEqual({ tipo: 'unica', idApartamento: 100 });
    expect(acharUnidadeDoMorador('Bruno L', moradores)).toEqual({ tipo: 'unica', idApartamento: 100 });
    expect(acharUnidadeDoMorador('Ana V.', moradores)).toEqual({ tipo: 'nao' });
    // Inicial errada de um morador único não pode descartá-lo nem achar outro.
    expect(acharUnidadeDoMorador('Carla Z', moradores)).toEqual({ tipo: 'unica', idApartamento: 200 });
  });

  it('só o primeiro nome: vale se for único no condomínio', () => {
    expect(acharUnidadeDoMorador('Bruno', moradores)).toEqual({ tipo: 'unica', idApartamento: 100 });
    expect(acharUnidadeDoMorador('Ana', moradores)).toEqual({ tipo: 'nao' });
  });

  it('mais de uma unidade, ninguém, nome errado ou vazio → nao', () => {
    expect(acharUnidadeDoMorador('Marcos Tavares', moradores)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Fernanda Lopes', moradores)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Joaquim Ferreira', moradores)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('', moradores)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('  de  ', moradores)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Joaquim Pereira', [])).toEqual({ tipo: 'nao' });
  });

  it('dois moradores com o mesmo nome em unidades diferentes → nao', () => {
    const homonimos = [...moradores, { idPessoa: 13, nome: 'Bruno Lima', idApartamento: 700 }];
    expect(acharUnidadeDoMorador('Bruno Lima', homonimos)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Bruno', homonimos)).toEqual({ tipo: 'nao' });
  });

  it('revisão M2: primeiro nome sem fonética (Bruno ≠ Bruna, Thiago ≠ Tiago)', () => {
    const lista = [
      { idPessoa: 1, nome: 'Bruno Lima', idApartamento: 100 },
      { idPessoa: 2, nome: 'Thiago Mendes', idApartamento: 200 },
    ];
    expect(acharUnidadeDoMorador('Bruna', lista)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Bruna Lima', lista)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Tiago Mendes', lista)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Thiago Mendes', lista)).toEqual({ tipo: 'unica', idApartamento: 200 });
    expect(acharUnidadeDoMorador('Brúno', lista)).toEqual({ tipo: 'unica', idApartamento: 100 });
  });

  it('revisão M2: "nome único" e homônimos contam no condomínio todo, não só nas unidades do facial', () => {
    const condominio = [
      { idPessoa: 1, nome: 'Bruno Lima', idApartamento: 100 },
      // Bloco que o facial não atende.
      { idPessoa: 2, nome: 'Bruno Costa', idApartamento: 900 },
      { idPessoa: 3, nome: 'Paula Reis', idApartamento: 901 },
      { idPessoa: 4, nome: 'Carla Vieira', idApartamento: 200 },
    ];
    const atendidas = new Set([100, 200]);
    expect(acharUnidadeDoMorador('Bruno', condominio, atendidas)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Bruno Lima', condominio, atendidas)).toEqual({ tipo: 'unica', idApartamento: 100 });
    // Morador de unidade que o facial não chama: neutro.
    expect(acharUnidadeDoMorador('Paula Reis', condominio, atendidas)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Carla', condominio, atendidas)).toEqual({ tipo: 'unica', idApartamento: 200 });
  });

  it('dois moradores da mesma unidade batendo → a unidade', () => {
    const casal = [...moradores, { idPessoa: 14, nome: 'Bruno Lima Filho', idApartamento: 100 }];
    expect(acharUnidadeDoMorador('Bruno Lima', casal)).toEqual({ tipo: 'unica', idApartamento: 100 });
  });
});
