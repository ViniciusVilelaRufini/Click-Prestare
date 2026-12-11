import { nomePeloCadastro } from './nome-pelo-cadastro';

const CPF = { cpfValido: true };
const um = (nome: string, extra: Record<string, unknown> = {}) => [{ id: 7, nome, ...extra }];

describe('nomePeloCadastro (grafia do cadastro pelo documento, 10/12)', () => {
  it('nome ouvido que é o do cadastro leva a grafia do cadastro', () => {
    expect(nomePeloCadastro('Vinícius Vilela Rufino', um('Vinícius Vilela Rufini'), CPF)).toMatchObject({ nome: 'Vinícius Vilela Rufini', idPessoa: 7 });
    expect(nomePeloCadastro('Paula Guinardelli', um('Paula Ghirardelli'), CPF)?.nome).toBe('Paula Ghirardelli');
    expect(nomePeloCadastro('Érica Vilela', um('Erika Vilela'), CPF)?.nome).toBe('Erika Vilela');
  });

  it('primeiro nome diferente nunca vira o do cadastro, mesmo com os sobrenomes certos e o CPF (revisão 10/12)', () => {
    // "nisio" (bancada 29/11) é resolvido pela conferência do nome na conversa; aqui, o irmão com o CPF do
    // Vinícius veria o card dizer "Vinícius" — não troca.
    expect(nomePeloCadastro('Nisio Villela Ruffini', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
    expect(nomePeloCadastro('Pedro Vilela Rufini', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
    expect(nomePeloCadastro('Maria Vilela Rufini', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
  });

  it('nunca revela o nome de quem não foi dito: outra pessoa com o mesmo CPF (dito errado ou alheio) → null', () => {
    expect(nomePeloCadastro('Carlos Souza', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
    expect(nomePeloCadastro('Ana Beatriz Souza', um('Ana Paula Souza'), CPF)).toBeNull();
    expect(nomePeloCadastro('Bruna Costa', um('Bruno Costa'), CPF)).toBeNull();
  });

  it('bloqueada, nenhuma ou mais de uma Pessoa com o documento, nome vazio → null', () => {
    expect(nomePeloCadastro('Vinícius Vilela Rufino', um('Vinícius Vilela Rufini', { bloqueado: 1 }), CPF)).toBeNull();
    expect(nomePeloCadastro('Vinícius Vilela', [], CPF)).toBeNull();
    expect(nomePeloCadastro('Vinícius Vilela', [{ id: 1, nome: 'Vinícius Vilela' }, { id: 2, nome: 'Vinícius Vilela' }], CPF)).toBeNull();
    expect(nomePeloCadastro('', um('Vinícius Vilela'), CPF)).toBeNull();
    expect(nomePeloCadastro('Vinícius Vilela', um(''), CPF)).toBeNull();
  });
});

describe('nomePeloCadastro: sobrenome raro ouvido torto, só com CPF válido', () => {
  it('mesmo primeiro nome e último sobrenome perto → grafia do cadastro; sem CPF válido, não', () => {
    expect(nomePeloCadastro('Paula Guinardelli', um('Paula Ghirardelli'), CPF)?.regra).toBe('cpf-sobrenome-proximo');
    expect(nomePeloCadastro('Paula Guinardelli', um('Paula Ghirardelli'), { cpfValido: false })).toBeNull();
  });
  it('sobrenome longe, inicial diferente, curto ou outro primeiro nome → null', () => {
    expect(nomePeloCadastro('Paula Ferreira', um('Paula Pereira'), CPF)).toBeNull();
    expect(nomePeloCadastro('Paula Souza', um('Paula Ghirardelli'), CPF)).toBeNull();
    expect(nomePeloCadastro('Ana Lima', um('Ana Lins'), CPF)).toBeNull();
    expect(nomePeloCadastro('Carla Ghirardelli', um('Paula Ghirardelli'), CPF)).toBeNull();
  });
});

describe('nomePeloCadastro: primeiro nome cortado (bancada 10/12 noite, chamada 220) — não troca', () => {
  it('sem o primeiro nome, o card fica como foi ouvido (a conversa pergunta de novo)', () => {
    expect(nomePeloCadastro('Vilela Ruffini', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
    expect(nomePeloCadastro('Vilela Ruffini', um('Vinícius Vilela'), CPF)).toBeNull();
    expect(nomePeloCadastro('Rufini', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
  });
  it('nome composto: parente dizendo o PRÓPRIO nome não vira a dona do CPF', () => {
    expect(nomePeloCadastro('Maria Souza', um('Ana Maria Souza'), CPF)).toBeNull();
    expect(nomePeloCadastro('Carlos Pereira', um('José Carlos Pereira'), CPF)).toBeNull();
    expect(nomePeloCadastro('Dhiovana Vilela Rufini', um('Ana Dhiovana Vilela Rufini'), CPF)).toBeNull();
  });
});

describe('nomePeloCadastro: nunca mostra MENOS do que foi dito (bancada 10/12 noite, chamada 221)', () => {
  it('cadastro incompleto não apaga a palavra dita: "Vinícius Vilela Ruffini" × cadastro "Vinícius Vilela" → fica o ouvido', () => {
    expect(nomePeloCadastro('Vinícius Vilela Ruffini', um('Vinícius Vilela'), CPF)).toBeNull();
    expect(nomePeloCadastro('Vinícius Vilela Rufini Costa', um('Vinícius Vilela Rufini'), CPF)).toBeNull();
  });
  it('cadastro que tem todas as palavras ditas (grafia ou nome do meio a mais) continua trocando', () => {
    expect(nomePeloCadastro('Vinícius Rufini', um('Vinícius Vilela Rufini'), CPF)?.nome).toBe('Vinícius Vilela Rufini');
    expect(nomePeloCadastro('Vinícius Vilela Rufino', um('Vinícius Vilela Rufini'), CPF)?.nome).toBe('Vinícius Vilela Rufini');
    expect(nomePeloCadastro('Paula Guinardelli', um('Paula Ghirardelli'), CPF)?.nome).toBe('Paula Ghirardelli');
  });
});

describe('nomePeloCadastro: família continua separada (N4)', () => {
  it('irmãs e agnomes diferentes nunca levam a grafia da outra', () => {
    expect(nomePeloCadastro('Ana Beatriz Souza', um('Ana Paula Souza'), CPF)).toBeNull();
    expect(nomePeloCadastro('José Carlos Pereira Filho', um('José Carlos Pereira Neto'), CPF)).toBeNull();
  });
});
