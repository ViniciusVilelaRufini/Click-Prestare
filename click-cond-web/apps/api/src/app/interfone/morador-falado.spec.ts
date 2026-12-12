import { ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE, FALA_PELO_NOME, ROTULO_PELO_NOME, acharUnidadeDoMorador, nomeDoMoradorCompleto } from './morador-falado';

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

/**
 * Análise de 10/12: o começo do nome some no meio-duplex. Com `tolerante`, a busca tolerante só roda
 * quando a estrita não achou NINGUÉM, e precisa dar 1 pessoa e 1 unidade no condomínio inteiro.
 * "antes" é a chamada sem a opção (a regra de produção até aqui).
 */
describe('acharUnidadeDoMorador tolerante (análise de 10/12)', () => {
  const M = (idPessoa: number, nome: string, idApartamento: number) => ({ idPessoa, nome, idApartamento });
  // Condomínio sintético do desenho: a 106 tem Vinícius Vilela Rufini e Erika Vilela Rufini.
  const condo = [
    M(1, 'Vinícius Vilela Rufini', 106),
    M(2, 'Erika Vilela Rufini', 106),
    M(3, 'Bruno Souza', 201),
    M(4, 'Daniel Costa', 202),
    M(5, 'Paulo Ferreira', 203),
    M(6, 'Mário Santos', 204),
    M(7, 'Mariana Silva', 205),
    M(8, 'Tiago Oliveira', 206),
    M(9, 'Nelson Lima', 207),
    M(10, 'Helena Rocha', 208),
    M(11, 'Luana Pereira', 209),
    M(12, 'Caio Garcia', 210),
    M(13, 'Karina Alves', 211),
    M(14, 'Jhonatan Moura', 212),
    M(15, 'Dália Martins', 213),
    M(16, 'Gabriela Nunes', 214),
    M(17, 'Luiza Prado', 215),
  ];
  // Outra família com o mesmo prenome + sobrenome em outra unidade.
  const condo2 = [...condo, M(30, 'Vinícius Vilela', 301)];
  const antes = (dito: string, lista = condo) => {
    const r = acharUnidadeDoMorador(dito, lista);
    return r.tipo === 'unica' ? r.idApartamento : 'nao';
  };
  const depois = (dito: string, lista = condo, atendidas?: Set<number>) => {
    const r = acharUnidadeDoMorador(dito, lista, atendidas, { tolerante: true });
    return r.tipo === 'unica' ? r.idApartamento : 'nao';
  };

  it.each([
    // dito, antes, depois, depois com "Vinícius Vilela" também na 301
    ['vinícius lela', 'nao', 106, 'nao'], // chamada 153, sobrenome cortado
    ['érica vilela', 'nao', 106, 106], // homófono
    ['erika vilela', 106, 106, 106],
    ['nícius vilela', 'nao', 106, 'nao'], // início cortado
    ['inícius vilela ruffini', 'nao', 106, 'nao'], // N1 inverso com o da 301
    ['vinícius de lézbo fini', 'nao', 106, 106], // fini ⊂ rufini
    ['elika vilela', 'nao', 'nao', 'nao'], // chamada 46: l/r fora do morador
    ['mica vilela', 'nao', 'nao', 'nao'],
    ['vinícius ela', 'nao', 'nao', 'nao'],
    ['vinícius família', 'nao', 'nao', 'nao'],
    ['augusta vilela', 'nao', 'nao', 'nao'],
    ['carina alves', 'nao', 211, 211],
    ['jonatan moura', 'nao', 212, 212],
    ['luisa prado', 'nao', 215, 215],
  ])('%s: antes %s → depois %s (ambíguo: %s)', (dito, a, d, d2) => {
    expect(antes(dito)).toBe(a);
    expect(depois(dito)).toBe(d);
    expect(depois(dito, condo2)).toBe(d2);
  });

  it.each([
    'bruna souza',
    'daniela costa',
    'paula ferreira',
    'paulo pereira',
    'maria santos',
    'ariana silva',
    'iago oliveira',
    'elson lima',
    'lena rocha',
    'ana pereira',
    'daria martins',
    'gabriel nunes',
    'nicius lela', // dois afrouxamentos
  ])('falso positivo continua nao: %s', (dito) => {
    expect(antes(dito)).toBe('nao');
    expect(depois(dito)).toBe('nao');
    expect(depois(dito, condo2)).toBe('nao');
  });

  it('o resultado tolerante leva só a regra (para o log), nunca o nome', () => {
    expect(acharUnidadeDoMorador('nícius vilela', condo, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 106, tolerante: 'inicio-cortado' });
    expect(acharUnidadeDoMorador('érica vilela', condo, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 106, tolerante: 'homofono' });
    // Achado pela estrita: o resultado de sempre, sem a marca.
    expect(acharUnidadeDoMorador('erika vilela', condo, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 106 });
  });

  it('estrita com mais de um → nao, sem afrouxar', () => {
    // "Vinícius Vilela" bate na estrita com os dois (106 e 301): a tolerante não roda.
    expect(depois('Vinícius Vilela', condo2)).toBe('nao');
    // Estrita achou alguém (mesmo que fora do facial): não tenta a tolerante para achar outro.
    const lista = [M(1, 'Erika Vilela', 900), M(2, 'Érica Vilela Rufini', 106)];
    expect(depois('erika vilela', lista, new Set([106]))).toBe('nao');
  });

  it('único na tolerante mas com outra pessoa no N1 inverso → nao', () => {
    // "inícius vilela ruffini" casa com o Vinícius Vilela Rufini (106) e, pelo N1 ao contrário, com o
    // Vinícius Vilela (301): duas pessoas.
    expect(depois('inícius vilela ruffini', condo2)).toBe('nao');
    // A mesma pessoa em duas unidades também não serve.
    expect(depois('nícius vilela', [M(1, 'Vinícius Vilela', 106), M(1, 'Vinícius Vilela', 107)])).toBe('nao');
  });

  it('unidade fora das atendidas pelo facial → nao', () => {
    expect(depois('nícius vilela', condo, new Set([201, 202]))).toBe('nao');
    expect(depois('nícius vilela', condo, new Set([106]))).toBe(106);
  });

  it('sem a opção, nada muda (os outros chamadores e a regra estrita)', () => {
    expect(acharUnidadeDoMorador('nícius vilela', condo)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('érica vilela', condo)).toEqual({ tipo: 'nao' });
    // Só o primeiro nome nunca usa a tolerante.
    expect(acharUnidadeDoMorador('nícius', condo, undefined, { tolerante: true })).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('nícius V.', condo, undefined, { tolerante: true })).toEqual({ tipo: 'nao' });
  });

  it('Thiago × Tiago: homófono na tolerante (a estrita da revisão M2 continua exata)', () => {
    const lista = [M(1, 'Bruno Lima', 100), M(2, 'Thiago Mendes', 200)];
    expect(acharUnidadeDoMorador('Tiago Mendes', lista)).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Bruna Lima', lista, undefined, { tolerante: true })).toEqual({ tipo: 'nao' });
    expect(acharUnidadeDoMorador('Tiago Mendes', lista, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 200, tolerante: 'grafia' });
  });
});

/** N4 (análise de 10/12): família no mesmo condomínio — o morador errado não é avisado. */
describe('acharUnidadeDoMorador: família (N4)', () => {
  const M = (idPessoa: number, nome: string, idApartamento: number) => ({ idPessoa, nome, idApartamento });

  it('2º nome contraditório não acha a irmã, nem pela busca tolerante', () => {
    const lista = [M(1, 'Maria José Santos', 112), M(2, 'Ana Beatriz Souza', 113)];
    for (const tolerante of [false, true]) {
      expect(acharUnidadeDoMorador('Maria Aparecida Santos', lista, undefined, { tolerante })).toEqual({ tipo: 'nao' });
      expect(acharUnidadeDoMorador('Ana Paula Souza', lista, undefined, { tolerante })).toEqual({ tipo: 'nao' });
    }
    // A própria continua achada (e a grafia variante do 2º nome também).
    expect(acharUnidadeDoMorador('Maria José Santos', lista)).toEqual({ tipo: 'unica', idApartamento: 112 });
    expect(acharUnidadeDoMorador('Maria Jose Santos', lista)).toEqual({ tipo: 'unica', idApartamento: 112 });
  });

  it('pai no 137 e filho Júnior no 140: "Raoni Metuktire" continua nao (agnome de um lado só é tolerante aqui)', () => {
    const lista = [M(1, 'Raoni Metuktire', 137), M(2, 'Raoni Metuktire Junior', 140)];
    for (const tolerante of [false, true]) {
      expect(acharUnidadeDoMorador('Raoni Metuktire', lista, undefined, { tolerante })).toEqual({ tipo: 'nao' });
      expect(acharUnidadeDoMorador('Raoni Metuktire Junior', lista, undefined, { tolerante })).toEqual({ tipo: 'nao' });
    }
    // Agnomes presentes e diferentes: só o certo.
    const netos = [M(1, 'Carlos Pereira Filho', 150), M(2, 'Carlos Pereira Neto', 151)];
    expect(acharUnidadeDoMorador('Carlos Pereira Neto', netos, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 151 });
    expect(acharUnidadeDoMorador('Carlos Pereira Júnior', netos, undefined, { tolerante: true })).toEqual({ tipo: 'nao' });
  });
});

/**
 * Desencontros 12/12 (caçador nome#2): o entregador fala o morador com tratamento ("Dona Maria Aparecida",
 * "Seu Antônio") e a API procurava um morador chamado "Dona" — nunca achava e gastava consulta e teto.
 */
describe('acharUnidadeDoMorador — tratamento e nome completo (desencontros 12/12)', () => {
  const moradores = [
    { idPessoa: 1, nome: 'Maria Aparecida dos Santos', idApartamento: 301 },
    { idPessoa: 2, nome: 'Fernanda Cristina Lima', idApartamento: 302 },
    { idPessoa: 3, nome: 'Antônio Carlos Pereira', idApartamento: 303 },
  ];

  it('o tratamento é ignorado', () => {
    expect(acharUnidadeDoMorador('Dona Maria Aparecida dos Santos', moradores, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 301 });
    expect(acharUnidadeDoMorador('Sra. Fernanda Cristina Lima', moradores, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 302 });
    expect(acharUnidadeDoMorador('Seu Antônio Carlos', moradores, undefined, { tolerante: true })).toEqual({ tipo: 'unica', idApartamento: 303 });
    expect(acharUnidadeDoMorador('Dona Maria', moradores)).toEqual({ tipo: 'unica', idApartamento: 301 });
  });

  it('nome completo = primeiro nome e um sobrenome, sem o tratamento e sem inicial', () => {
    expect(nomeDoMoradorCompleto('Maria Aparecida Souza')).toBe(true);
    expect(nomeDoMoradorCompleto('Dona Cida Ramos')).toBe(true);
    expect(nomeDoMoradorCompleto('Dona Cida')).toBe(false);
    expect(nomeDoMoradorCompleto('Carla L.')).toBe(false);
    expect(nomeDoMoradorCompleto('Joaquim')).toBe(false);
    // Prenome composto sem sobrenome (verificação nome#8): ainda falta o sobrenome — pede o nome completo.
    for (const n of ['Maria Eduarda', 'João Pedro', 'Ana Clara', 'Carlos Eduardo', 'Maria Aparecida', 'Dona Ana Luiza']) expect({ n, c: nomeDoMoradorCompleto(n) }).toEqual({ n, c: false });
    for (const n of ['Joaquim Pereira', 'Bruna Lima', 'Maria Eduarda Costa', 'João Pedro Alves']) expect({ n, c: nomeDoMoradorCompleto(n) }).toEqual({ n, c: true });
  });

  it('nenhuma orientação ou fala passa do corte do serviço de voz (orientação 120, fala 160, rótulo 40)', () => {
    for (const o of [ORIENTACAO_PEDIR_NOME_COMPLETO, ORIENTACAO_PEDIR_UNIDADE]) expect(o.length).toBeLessThanOrEqual(120);
    expect(FALA_PELO_NOME.length).toBeLessThanOrEqual(160);
    expect(ROTULO_PELO_NOME.length).toBeLessThanOrEqual(40);
  });
});
