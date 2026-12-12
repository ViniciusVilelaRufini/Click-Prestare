import {
  chaveDoNome,
  nomeParecidoComBloqueado,
  nomeProprio,
  nomesBatem,
  nomesBatemComDocumento,
  primeirosNomesBatem,
  primeirosNomesBatemComDocumento,
  semTratamento,
  sobrenomesBatem,
} from './nome-falado';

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

  it('N7 (10/12): o bloqueio ganha a chave de variante (jh→j, h mudo, k→c, w→u) — só amplia', () => {
    for (const [dito, bloqueado] of [
      ['Jhonatan Silva', 'Jonathan Silva'],
      ['Jonathan Silva', 'Jhonatan Silva'],
      ['Uelinton Souza', 'Wellington Souza'],
      ['Elen Martins', 'Hellen Martins'],
      ['Kaique Ferreira', 'Caique Ferreira'],
      ['Ana Karolina Costa', 'Ana Carolina Costa'],
    ]) {
      expect({ dito, bloqueado, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, bloqueado, r: true });
    }
    // Gente diferente continua não batendo.
    for (const [dito, bloqueado] of [
      ['José Ferreira', 'José Pereira'],
      ['Daniela Santos', 'Daniel Santos'],
      ['Paula Lima', 'Paulo Lima'],
      ['Helena Souza', 'Elena Costa'],
    ]) {
      expect({ dito, bloqueado, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, bloqueado, r: false });
    }
  });

  it('N7: nunca estreita — todo par que já era parecido continua parecido', () => {
    const pares = [
      ['Carlos Souza', 'Carlos Eduardo Souza'],
      ['Karlos Eduardo', 'Carlos Eduardo Souza'],
      ['Vinicius Rufini', 'Vinicius Vilela Ruffini'],
      ['Helena Mattos', 'Hellena Matos'],
      ['Wagner Lima', 'Vagner Lima'],
      ['erica vilela', 'Erika Vilela'],
      ['Thiago Souza', 'Tiago Souza'],
    ];
    for (const [dito, bloqueado] of pares) expect({ dito, r: nomeParecidoComBloqueado(dito, bloqueado) }).toEqual({ dito, r: true });
  });

  it('N7: com o documento batendo, a grafia variante é a mesma pessoa; o nomesBatem puro não muda', () => {
    expect(nomesBatem('Kaique Ferreira', 'Caique Ferreira')).toBe(false);
    expect(nomesBatemComDocumento('Kaique Ferreira', 'Caique Ferreira')).toBe(true);
    expect(nomesBatemComDocumento('Jhonatan Silva', 'Jonathan Silva')).toBe(true);
    expect(nomesBatemComDocumento('Uelinton Souza', 'Wellington Souza')).toBe(true);
    expect(nomesBatemComDocumento('José Ferreira', 'José Pereira')).toBe(false);
    // O agnome estrito continua valendo.
    expect(nomesBatemComDocumento('Kaique Ferreira Júnior', 'Caique Ferreira', { agnome: 'estrito' })).toBe(false);
    expect(primeirosNomesBatem('Kaique', 'Caique')).toBe(false);
    expect(primeirosNomesBatemComDocumento('Kaique Lima', 'Caique Ferreira')).toBe(true);
    expect(primeirosNomesBatemComDocumento('Hellen', 'Elen')).toBe(true);
    expect(primeirosNomesBatemComDocumento('Paula', 'Paulo')).toBe(false);
  });

  it('análise de 10/12: o bloqueio NÃO usa a busca tolerante (o começo cortado não barra)', () => {
    expect(nomeParecidoComBloqueado('nícius vilela', 'Vinícius Vilela')).toBe(false);
    expect(nomeParecidoComBloqueado('vinícius lela', 'Vinícius Vilela')).toBe(false);
    // O que já barrava continua barrando (k→c no primeiro nome).
    expect(nomeParecidoComBloqueado('erica vilela', 'Erika Vilela')).toBe(true);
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

/**
 * N4 (análise de 10/12, com o ajuste do verificador): família no mesmo condomínio. O 2º nome que
 * contradiz (fonética larga só para achar a contradição) e os agnomes presentes e diferentes separam
 * pessoas; grafia variante e sílaba perdida no 2º nome continuam batendo.
 */
describe('N4: família no mesmo condomínio (2º nome e agnome)', () => {
  const IRMAOS: [string, string][] = [
    ['Ana Paula Souza', 'Ana Beatriz Souza'],
    ['João Pedro Alves', 'João Paulo Alves'],
    ['Maria Aparecida Santos', 'Maria José Santos'],
    ['Carlos Silva Junior', 'Carlos Souza Junior'],
    ['Maria A. Silva', 'Maria Beatriz Silva'],
    ['Carlos Pereira Filho', 'Carlos Pereira Neto'],
    ['Pedro Henrique Lima', 'Pedro Lucas Lima'],
    ['Ana Clara Rocha', 'Ana Luiza Rocha'],
    ['Maria Eduarda Costa', 'Maria Fernanda Costa'],
    ['Ana Luiza Souza', 'Ana Luana Souza'],
    ['Ana Clara Souza', 'Ana Clarice Souza'],
  ];
  const MESMA: [string, string][] = [
    ['João Silva Jr', 'João Silva Júnior'],
    ['Maria Silva', 'Maria Aparecida Silva'],
    ['Joana Santos Silva', 'Joana Silva Santos'],
    ['Maria A. Silva', 'Maria Aparecida Silva'],
    ['Ana Neto', 'Ana Maria Neto'],
    // As 13 grafias variantes e o erro de reconhecimento no 2º nome (o ajuste do verificador).
    ['João Vitor Silva', 'João Victor Silva'],
    ['Ana Luísa Souza', 'Ana Luiza Souza'],
    ['Pedro Luis Souza', 'Pedro Luiz Souza'],
    ['Maria Eloísa Santos', 'Maria Heloísa Santos'],
    ['Ana Cátia Lima', 'Ana Kátia Lima'],
    ['Ana Carolina Reis', 'Ana Karolina Reis'],
    ['Pedro Enrique Silva', 'Pedro Henrique Silva'],
    ['Lucas Caique Souza', 'Lucas Kaique Souza'],
    ['João Uelinton Silva', 'João Wellington Silva'],
    ['Ana Elen Costa', 'Ana Hellen Costa'],
    ['Vinicius Gomez Vieira', 'Vinicius Gomes Vieira'],
    ['Ana Sousa Lima', 'Ana Souza Lima'],
    ['Maria Parecida Santos', 'Maria Aparecida Santos'],
    ['Pedro Jonatan Lima', 'Pedro Jhonatan Lima'],
    ['Ana Taís Souza', 'Ana Thaís Souza'],
    ['Maria Iasmin Rocha', 'Maria Yasmin Rocha'],
    ['Vinicius Vilela Rufini', 'Vinicius Vilela Ruffini'],
  ];

  it.each(IRMAOS)('pessoas diferentes não batem (nem no bloqueio): %s × %s', (a, b) => {
    expect(nomesBatem(a, b)).toBe(false);
    expect(nomesBatem(b, a)).toBe(false);
    expect(nomeParecidoComBloqueado(a, b)).toBe(false);
  });

  it.each(MESMA)('mesma pessoa continua batendo: %s × %s', (a, b) => {
    expect(nomesBatem(a, b)).toBe(true);
    expect(nomesBatem(b, a)).toBe(true);
    expect(nomesBatem(a, b, { agnome: 'estrito' })).toBe(true);
  });

  it('agnome de um lado só: tolerante por padrão e no bloqueio; separa só na variante estrita', () => {
    for (const [a, b] of [
      ['José Carlos Pereira', 'José Carlos Pereira Júnior'],
      ['João Pedro dos Santos', 'João Pedro dos Santos Neto'],
      ['Raoni Metuktire', 'Raoni Metuktire Junior'],
    ]) {
      expect([a, b, nomesBatem(a, b)]).toEqual([a, b, true]);
      expect([a, b, nomeParecidoComBloqueado(a, b)]).toEqual([a, b, true]);
      expect([a, b, nomesBatem(a, b, { agnome: 'estrito' })]).toEqual([a, b, false]);
      expect([a, b, nomesBatem(b, a, { agnome: 'estrito' })]).toEqual([a, b, false]);
    }
    // "II"/"III" lidos antes da grafia de fala (que juntaria "ii" em "i").
    expect(nomesBatem('Pedro Alves Lima II', 'Pedro Alves Lima III')).toBe(false);
    expect(nomesBatem('Pedro Alves Lima II', 'Pedro Alves Lima II')).toBe(true);
  });

  it('chaveDoNome ignora o agnome (3+ palavras); "Ana Neto" fica com o Neto (sobrenome)', () => {
    expect(chaveDoNome('José Carlos Pereira Júnior')).toBe('jose pereira');
    expect(chaveDoNome('João Silva Jr')).toBe('joao silva');
    expect(chaveDoNome('Ana Neto')).toBe('ana neto');
  });
});

/**
 * Desencontros 12/12 (caçador nome#2, #3 e prompt-x-codigo#14): o tratamento ("Dona", "Seu", "Sr.", "Dr.") e a
 * apresentação ("meu nome é", "aqui é o", "sou o") passavam para a API: o bloqueio não pegava "Seu João
 * Batista Lima", o convite não achava "Dona Maria…" e o pedido saía "Meu Nome É Vinicius Vilela".
 */
describe('semTratamento', () => {
  it('tira a apresentação e o tratamento do começo', () => {
    for (const [dito, fica] of [
      ['Dona Maria Aparecida dos Santos', 'Maria Aparecida dos Santos'],
      ['Sra. Fernanda Cristina Lima', 'Fernanda Cristina Lima'],
      ['Seu Antônio Carlos', 'Antônio Carlos'],
      ['Senhora Fernanda Lima', 'Fernanda Lima'],
      ['Doutor Ricardo Moreira', 'Ricardo Moreira'],
      ['Dra. Ana Paula Ferreira', 'Ana Paula Ferreira'],
      ['Dr Paulo Mendes', 'Paulo Mendes'],
      ['Professor Paulo Souza', 'Paulo Souza'],
      ['Pastor Marcos Silva', 'Marcos Silva'],
      ['Aqui é o Seu João Batista Lima', 'João Batista Lima'],
      ['meu nome é Vinicius Vilela', 'Vinicius Vilela'],
      ['Meu nome é Ana Paula Rocha', 'Ana Paula Rocha'],
      ['nome é Vinícius Vilela', 'Vinícius Vilela'],
      ['é Vinícius Vilela', 'Vinícius Vilela'],
      ['Me chamo Carlos Souza', 'Carlos Souza'],
      ['Sou o Carlos Souza', 'Carlos Souza'],
      ['Eu sou a Maria Souza', 'Maria Souza'],
      ['É o Seu Antônio', 'Antônio'],
      ['pra Dona Maria', 'Maria'],
      ['Dona Ivone', 'Ivone'],
      ['D. Maria Aparecida dos Santos', 'Maria Aparecida dos Santos'],
      ['Seo Antônio Pereira', 'Antônio Pereira'],
    ] as const) {
      expect({ dito, fica: semTratamento(dito) }).toEqual({ dito, fica });
    }
  });

  it('nome comum fica como veio; só o tratamento (sem nome depois) também fica', () => {
    for (const nome of [
      'Maria Aparecida', 'Senna Souza', 'Donato Lima', 'Seurat Dias', 'Ed Mota', 'Dona', 'Ester Sousa', 'Sousa Lima', 'Aquino Reis',
      // Verificação nome#2 e #3: prenomes e sobrenomes que começam como um tratamento ficam intactos.
      'Senhorinha Alves', 'Sergio Dona', 'Doralice Lima', 'Drauzio Varella', 'Ana Dona Silva', 'E. Silva', 'Eurico Lima', 'Ésio Lima',
      'Donizete Ramos', 'Dorival Souza', 'Odete Lima', 'Seu', 'Sra', 'Pastora', 'D Ávila',
    ]) {
      expect(semTratamento(nome)).toBe(nome);
    }
  });

  it('o bloqueio pega o nome dito com o tratamento', () => {
    expect(nomeParecidoComBloqueado(semTratamento('Seu João Batista Lima'), 'João Batista Lima')).toBe(true);
  });
});
