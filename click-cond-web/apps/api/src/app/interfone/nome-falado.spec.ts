import { chaveDoNome, nomeParecidoComBloqueado, nomeProprio, nomesBatem, primeirosNomesBatem, sobrenomesBatem } from './nome-falado';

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

  it('grafia de fala de sobrenome estrangeiro: sch→s, dt→t, th→t (sintético 04: "Schmidt" ouvido "Smith")', () => {
    expect(chaveDoNome('Hans Schmidt')).toBe('hans smit');
    expect(chaveDoNome('Hans Smith')).toBe('hans smit');
    expect(nomesBatem('Hans Smith', 'Hans Schmidt')).toBe(true);
    // sintético 27: "Schmidt" ouvido "Schmid" (d final soa t)
    expect(nomesBatem('Hans Schmid', 'Hans Schmidt')).toBe(true);
    expect(chaveDoNome('David Conrad')).toBe('davit conrat');
    expect(nomesBatem('Hans Smith', 'Klaus Schmidt')).toBe(false);
    expect(nomesBatem('Ana Santos', 'Ana Schmidt')).toBe(false);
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

  it('N1: o nome mais curto (2+ palavras) inteiro dentro do mais longo, com a tolerância do sobrenome', () => {
    expect(nomesBatem('Vinicius Vilela', 'Vinicius Vilela Rufini')).toBe(true);
    expect(nomesBatem('Vinicius Vilela Rufini', 'Vinicius Vilela')).toBe(true);
    expect(nomesBatem('Maria de Fátima', 'Maria de Fátima Souza')).toBe(true);
    expect(nomesBatem('João Silva', 'João Pedro Silva Santos')).toBe(true);
    // Sobrenome do meio tolerante como o último (6+ letras, mesma inicial).
    expect(nomesBatem('Paulo Oliveira', 'Paulo Oliveiro Santos')).toBe(true);
    expect(nomesBatem('Maria Souza', 'Mariana Souza')).toBe(false);
    expect(nomesBatem('Vinicius Rocha', 'Vinicius Vilela Rufini')).toBe(false);
    expect(nomesBatem('Maria de Fátima', 'Maria Aparecida Souza')).toBe(false);
    // Uma palavra só nunca bate com várias.
    expect(nomesBatem('Vinicius', 'Vinicius Vilela Rufini')).toBe(false);
    expect(nomesBatem('Vinicius Vilela Rufini', 'Vinicius')).toBe(false);
  });

  it('N1: primeiro nome com chave fonética leve (th→t, z final→s)', () => {
    expect(nomesBatem('Luiz Silva', 'Luís Silva')).toBe(true);
    expect(nomesBatem('Thiago Lima', 'Tiago Lima')).toBe(true);
    expect(nomesBatem('Thalles Lima', 'Tales Lima')).toBe(true);
    expect(primeirosNomesBatem('Luiz', 'Luis Carlos')).toBe(true);
    // k→c continua de fora na liberação.
    expect(nomesBatem('Carlos Souza', 'Karlos Souza')).toBe(false);
  });

  it('primeirosNomesBatem: só o primeiro nome (grafia normalizada); vazio nunca bate', () => {
    expect(primeirosNomesBatem('vinícius vilela ruffini', 'Vinicius Rocha')).toBe(true);
    expect(primeirosNomesBatem('Anna', 'Ana Paula')).toBe(true);
    expect(primeirosNomesBatem('Carlos', 'Karlos')).toBe(false);
    expect(primeirosNomesBatem('', '')).toBe(false);
    expect(primeirosNomesBatem('de', 'de')).toBe(false);
  });

  it('I7 (revisão final): bloqueio com a tolerância da liberação (nomesBatem) mais k/c no primeiro nome', () => {
    const bloqueado = 'Carlos Eduardo Souza';
    for (const dito of ['Carlos Souza', 'Karlos Eduardo Souza', 'Carlos Eduardo de Souza', 'Karlos Souza', 'Carlos Eduardo', 'Carlos Souzza', 'carlos eduardo', 'Karlos Eduardo']) {
      expect({ dito, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, r: true });
    }
    expect(nomeParecidoComBloqueado('Vinicius Rufini', 'Vinicius Vilela Ruffini')).toBe(true);
    expect(nomeParecidoComBloqueado('Vinicius Rofini', 'Vinicius Vilela Rufini')).toBe(true);
    // Souza×Sousa (5 letras) já não batia na liberação (revisão I2); no bloqueio também não.
    for (const dito of ['Carlos Silva', 'Maria Souza', 'Carlos', 'João Lima', '', 'Carloz Sousa', 'Carlas Souza']) {
      expect({ dito, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, r: false });
    }
    expect(nomeParecidoComBloqueado('Carlos', 'Carlos')).toBe(true);
    expect(nomeParecidoComBloqueado('Karlos', 'Carlos')).toBe(true);
  });

  it('I7: nomes vizinhos de gente diferente não bloqueiam', () => {
    for (const [dito, bloqueado] of [
      ['José Ferreira', 'José Pereira'],
      ['José Moreira', 'José Pereira'],
      ['Daniela', 'Daniel'],
      ['Daniela Santos', 'Daniel Santos'],
      ['Maria Souza', 'Mário Souza'],
      ['Paula Lima', 'Paulo Lima'],
    ]) {
      expect({ dito, bloqueado, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, bloqueado, r: false });
    }
  });
});

describe('nomeProprio (bancada 29/11 tarde: o pedido saía "nisio villela ruffini")', () => {
  it('title-case pt-BR, preservando acentos e colapsando espaços', () => {
    expect(nomeProprio('nisio villela ruffini')).toBe('Nisio Villela Ruffini');
    expect(nomeProprio('  JOÃO   PEREIRA  ')).toBe('João Pereira');
    expect(nomeProprio('ÉRICA ÁVILA ÚRSULA')).toBe('Érica Ávila Úrsula');
    expect(nomeProprio('vinícius')).toBe('Vinícius');
  });
  it('partículas de/da/do/das/dos/e minúsculas fora da 1ª palavra', () => {
    expect(nomeProprio('maria DE fátima DOS santos e silva')).toBe('Maria de Fátima dos Santos e Silva');
    expect(nomeProprio('da silva')).toBe('Da Silva');
    expect(nomeProprio('carlos DA costa das neves do prado')).toBe('Carlos da Costa das Neves do Prado');
  });
  it('hífen e apóstrofo: cada parte com maiúscula', () => {
    expect(nomeProprio("ana-paula d'ávila")).toBe("Ana-Paula D'Ávila");
  });
  it('vazio continua vazio', () => {
    expect(nomeProprio('   ')).toBe('');
  });
});

describe('sobrenomesBatem (bancada 29/11 tarde: o mesmo CPF com o primeiro nome mal ouvido)', () => {
  it('caso real: "nisio villela ruffini" × "Vinicius Vilela Rufini" (grafia de fala)', () => {
    expect(sobrenomesBatem('nisio villela ruffini', 'Vinicius Vilela Rufini')).toBe(true);
  });
  it('revisão I1: 2+ sobrenomes batendo e todos os do cadastro presentes no dito, ignorando partículas, com a tolerância de 1 letra (6+)', () => {
    expect(sobrenomesBatem('nisio vilela rufino', 'Vinicius Vilela Rufini')).toBe(true);
    expect(sobrenomesBatem('Marcos de Souza da Costa', 'Carlos de Souza Costa')).toBe(true);
  });
  it('revisão I1: 1 sobrenome só (mesmo batendo) ou faltando sobrenome do cadastro: não batem', () => {
    expect(sobrenomesBatem('nisio rufino', 'Vinicius Vilela Rufini')).toBe(false);
    expect(sobrenomesBatem('Pedro Silva', 'Maria Aparecida Silva')).toBe(false);
    expect(sobrenomesBatem('Marcos de Souza', 'Carlos Eduardo de Souza')).toBe(false);
    // Os 2 batem, mas o cadastro tem um terceiro que não foi dito.
    expect(sobrenomesBatem('nisio vilela rufini', 'Vinicius Vilela Rufini Prado')).toBe(false);
  });
  it('sobrenome diferente, nenhum sobrenome falado ou nenhum no cadastro: não batem', () => {
    expect(sobrenomesBatem('João Pereira Lima', 'Maria Aparecida Silva')).toBe(false);
    expect(sobrenomesBatem('nisio villela costa', 'Vinicius Vilela Rufini')).toBe(false);
    expect(sobrenomesBatem('nisio', 'Vinicius Vilela Rufini')).toBe(false);
    expect(sobrenomesBatem('nisio de', 'Vinicius Vilela Rufini')).toBe(false);
    expect(sobrenomesBatem('nisio rufini', 'Vinicius')).toBe(false);
    expect(sobrenomesBatem('José Ferreira', 'José Pereira')).toBe(false);
  });
});
