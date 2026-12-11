import { nomePeloCadastro } from './nome-pelo-cadastro';

const CPF = { cpfValido: true };
const um = (nome: string, extra: Record<string, unknown> = {}) => [{ id: 7, nome, ...extra }];

describe('nomePeloCadastro (grafia do cadastro pelo documento, 10/12)', () => {
  it('nome ouvido que é o do cadastro leva a grafia do cadastro', () => {
    expect(nomePeloCadastro('Vinícius Vilela Rufino', um('Vinícius Vilela Rufini'), CPF)).toMatchObject({ nome: 'Vinícius Vilela Rufini', idPessoa: 7 });
    expect(nomePeloCadastro('Paula Guinardelli', um('Paula Ghirardelli'), CPF)?.nome).toBe('Paula Ghirardelli');
    expect(nomePeloCadastro('Érica Vilela', um('Erika Vilela'), CPF)?.nome).toBe('Erika Vilela');
  });

  it('primeiro nome mal ouvido com o CPF e os sobrenomes certos (bancada 29/11, "nisio")', () => {
    expect(nomePeloCadastro('Nisio Villela Ruffini', um('Vinícius Vilela Rufini'), CPF)).toMatchObject({ nome: 'Vinícius Vilela Rufini', regra: 'sobrenomes' });
    expect(nomePeloCadastro('Nisio Villela Ruffini', um('Vinícius Vilela Rufini'), { cpfValido: false })?.regra).not.toBe('sobrenomes');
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

describe('nomePeloCadastro: família continua separada (N4)', () => {
  it('irmãs e agnomes diferentes nunca levam a grafia da outra', () => {
    expect(nomePeloCadastro('Ana Beatriz Souza', um('Ana Paula Souza'), CPF)).toBeNull();
    expect(nomePeloCadastro('José Carlos Pereira Filho', um('José Carlos Pereira Neto'), CPF)).toBeNull();
  });
});
