import { chaveDoNome, nomesBatem, primeirosNomesBatem } from './nome-falado';

/**
 * Nome dito à portaria virtual × nome do cadastro. A IA transcreve o que ouviu ("ruffini" com dois
 * f, "pereyra" com y): a grafia não pode separar a mesma pessoa, mas o primeiro nome continua exato.
 */
describe('nome falado', () => {
  it('chaveDoNome: sem acento, sem partículas, primeiro e último nome, grafia de fala normalizada', () => {
    expect(chaveDoNome('Carlos Eduardo de Souza')).toBe('carlos souza');
    expect(chaveDoNome('vinícius vilela ruffini')).toBe('vinicius rufini');
    expect(chaveDoNome('Joao Pereyra')).toBe('joao pereira');
    expect(chaveDoNome('Wellington Phillips')).toBe('velington filips');
    expect(chaveDoNome('Anna')).toBe('ana');
    expect(chaveDoNome('  ')).toBe('');
    expect(chaveDoNome('de da 123')).toBe('');
  });

  it('nomesBatem: grafia de fala e uma letra trocada no sobrenome longo', () => {
    expect(nomesBatem('vinícius vilela ruffini', 'Vinicius Vilela Rufini')).toBe(true);
    expect(nomesBatem('João Pereira', 'Joao Pereyra')).toBe(true);
    expect(nomesBatem('Carlos Souza', 'Carlos Eduardo de Souza')).toBe(true);
    expect(nomesBatem('CARLOS DE SOUZA', 'cárlos eduardo souza')).toBe(true);
    // Uma letra a mais/menos/trocada num sobrenome de 5+ letras.
    expect(nomesBatem('Vinicius Rufino', 'Vinicius Rufini')).toBe(true);
    expect(nomesBatem('Paulo Oliveira', 'Paulo Olivera')).toBe(true);
  });

  it('nomesBatem: primeiro nome diferente, sobrenome curto ou distante, vazio → false', () => {
    expect(nomesBatem('Carlos Souza', 'Karlos Souza')).toBe(false);
    expect(nomesBatem('Ana Lima', 'Ana Lina')).toBe(false);
    expect(nomesBatem('Maria Silva', 'Mario Silva')).toBe(false);
    expect(nomesBatem('Vinicius Rufini', 'Vinicius Rocha')).toBe(false);
    expect(nomesBatem('Paulo Oliveira', 'Paulo Oliveiro Santos')).toBe(false);
    expect(nomesBatem('Carlos', 'Carlos Eduardo Souza')).toBe(false);
    expect(nomesBatem('', '')).toBe(false);
    expect(nomesBatem('  ', 'Carlos')).toBe(false);
    expect(nomesBatem('Carlos', 'Carlos')).toBe(true);
  });

  it('I2: uma letra no sobrenome só com 6+ letras nos dois e a mesma primeira letra', () => {
    expect(nomesBatem('Ana Ferreira', 'Ana Pereira')).toBe(false);
    expect(nomesBatem('Ana Souza', 'Ana Sousa')).toBe(false);
    expect(nomesBatem('Ana Santos', 'Ana Santo')).toBe(false);
    expect(nomesBatem('Ana Moura', 'Ana Mourão')).toBe(false);
    expect(nomesBatem('Ana Rufini', 'Ana Ruffini')).toBe(true);
    expect(nomesBatem('Ana Rufino', 'Ana Rufini')).toBe(true);
  });

  it('primeirosNomesBatem: só o primeiro nome (grafia normalizada); vazio nunca bate', () => {
    expect(primeirosNomesBatem('vinícius vilela ruffini', 'Vinicius Rocha')).toBe(true);
    expect(primeirosNomesBatem('Anna', 'Ana Paula')).toBe(true);
    expect(primeirosNomesBatem('Carlos', 'Karlos')).toBe(false);
    expect(primeirosNomesBatem('', '')).toBe(false);
    expect(primeirosNomesBatem('de', 'de')).toBe(false);
  });
});
