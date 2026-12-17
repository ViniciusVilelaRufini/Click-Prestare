import { CPF_JANELA_MS, escutaPorteiroVazia, inicioDasFalasNovas, marcaDaFala, nomeSemGatilho, ouvirFala, SOBRENOME_JANELA_MS, type EstadoEscutaPorteiro } from './escuta-porteiro';

/** Ouve as falas em sequência (uma por segundo, ou nos instantes dados) e devolve o estado e o que foi emitido. */
function ouvir(falas: (string | [string, number])[], estado: EstadoEscutaPorteiro = escutaPorteiroVazia()) {
  const emitidos: { nome?: string; cpf?: string }[] = [];
  let t = 1_000_000;
  for (const f of falas) {
    const [fala, em] = Array.isArray(f) ? f : [f, (t += 1_000)];
    t = em;
    const r = ouvirFala(estado, fala, t);
    estado = r.estado;
    const e: { nome?: string; cpf?: string } = {};
    if (r.nome) e.nome = r.nome;
    if (r.cpf) e.cpf = r.cpf;
    emitidos.push(e);
  }
  return { estado, emitidos };
}

describe('escuta do porteiro — nome sem gatilho (17/12)', () => {
  it('fala de 2 a 4 palavras só de nome próprio, começando por prenome, vira o nome quando a chamada ainda não tem nome', () => {
    expect(ouvir(['Vinícius Rufini']).emitidos).toEqual([{ nome: 'Vinícius Rufini' }]);
    expect(ouvir(['maria da silva.']).emitidos).toEqual([{ nome: 'Maria da Silva' }]);
    expect(ouvir(['José da Silva Filho']).emitidos).toEqual([{ nome: 'José da Silva Filho' }]);
  });

  it('revisão 17/12: uma palavra só, sem gatilho, nunca vira nome ("pra quem?" → "Marcos")', () => {
    expect(ouvir(['Ana']).emitidos).toEqual([{}]);
    expect(ouvir(['pra quem?', 'Marcos']).estado.nome).toBeNull();
    expect(nomeSemGatilho('Marcos')).toBeNull();
  });

  it('o que não é nome fica de fora', () => {
    for (const f of [
      'sim', 'não', 'oi', 'Bom dia', 'boa tarde', 'Obrigado.', 'tá bom', 'pode abrir', 'Qual é o sobrenome?', '106', 'entrega',
      'visita', 'é entrega', 'sou visita', 'iFood', 'Correios', 'um minuto', 'Bro Felipe', 'Dona', 'apartamento', 'tudo bem',
      'Vinícius e Maria', 'Ana Maria da Silva Souza', 'Vinícius 2', 'cento e seis', 'sou eu', 'aqui', 'é o pedreiro',
      // Revisão 17/12: exclusões da 1ª palavra, confirmações do porteiro, marcas de entrega e números por extenso.
      'Jesus Cristo', 'Glória a Deus', 'Glória Maria', 'Sério mesmo', 'Santos Dumont', 'Luz Divina', 'Esperança Viva', 'Angel Souza',
      'Maria Santíssima', 'Sol Nascente', 'Perfeito Marcos', 'Liberado Ana', 'Prazer Marcos', 'Beleza Marcos', 'Valeu Marcos',
      'Ana Seis', 'Marcos Meia', 'Ana iFood', 'Marcos Rappi', 'Pedro Uber', 'Carla Natura', 'Ana Magalu', 'Ana Shopee',
    ]) {
      expect({ f, nome: nomeSemGatilho(f) }).toEqual({ f, nome: null });
    }
  });

  it('com nome já sugerido, outra fala solta de nome não troca (só com gatilho)', () => {
    const { emitidos, estado } = ouvir(['meu nome é Vinícius Rufini', 'Maria Souza']);
    expect(emitidos).toEqual([{ nome: 'Vinícius Rufini' }, {}]);
    expect(estado.nome).toBe('Vinícius Rufini');
  });

  it('a fala do porteiro que vaza ("Qual é o sobrenome") não entra no nome', () => {
    const { emitidos, estado } = ouvir(['Meu nome é Vinícius', 'Qual é o sobrenome']);
    expect(emitidos).toEqual([{ nome: 'Vinícius' }, {}]);
    expect(estado.nome).toBe('Vinícius');
  });
});

describe('escuta do porteiro — prenome solto pendente (bancada 17/12)', () => {
  it('prenome de 1 palavra fica pendente sem emitir; o sobrenome na fala seguinte (até 30 s) completa', () => {
    expect(ouvir(['Camila.', 'Zanetti.']).emitidos).toEqual([{}, { nome: 'Camila Zanetti' }]);
    expect(ouvir(['Aline.', 'Pereira.']).emitidos).toEqual([{}, { nome: 'Aline Pereira' }]);
    expect(ouvir(['Aline', 'dos Santos']).estado.nome).toBe('Aline dos Santos');
    expect(ouvir(['Camila', 'Vilela Rufini']).estado.nome).toBe('Camila Vilela Rufini');
  });

  it('não vira nome: dois prenomes, fala que não é sobrenome, depois de 30 s, depois de "pra quem?"', () => {
    expect(ouvir(['Marcos', 'Vinícius']).estado.nome).toBeNull();
    expect(ouvir(['Marcos', 'é entrega']).estado.nome).toBeNull();
    expect(ouvir([['Marcos', 1_000_000], ['Zanetti', 1_000_000 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBeNull();
    expect(ouvir(['pra quem?', 'Marcos', 'Zanetti']).estado.nome).toBeNull();
    expect(ouvir(['Marcos', 'bom dia', 'Zanetti']).estado.nome).toBeNull();
    expect(ouvir(['Marcos', 'seis']).estado.nome).toBeNull();
  });

  it('o pendente não atrapalha: nome de 2 palavras ou gatilho na fala seguinte valem como antes', () => {
    expect(ouvir(['Marcos', 'Ana Souza']).estado.nome).toBe('Ana Souza');
    expect(ouvir(['Marcos', 'meu nome é Thaís']).estado.nome).toBe('Thaís');
  });
});

describe('escuta do porteiro — repetição com o prenome mal ouvido (bancada 17/12)', () => {
  it('"Mariana" + "Mayana Hoffmann" (prenome parecido, até 30 s) vira "Mariana Hoffmann"', () => {
    expect(ouvir(['Meu nome é Mariana.', 'Mayana Hoffmann.']).emitidos).toEqual([{ nome: 'Mariana' }, { nome: 'Mariana Hoffmann' }]);
    expect(ouvir(['meu nome é Thaís', 'Taís Mendes']).estado.nome).toBe('Thaís Mendes');
    expect(ouvir(['meu nome é Gabriela', 'Gabi Souza']).estado.nome).toBe('Gabriela Souza');
    expect(ouvir(['meu nome é Mariana Souza', 'Mayana Hoffmann']).estado.nome).toBe('Mariana Hoffmann');
  });

  it('prenome idêntico: a fala nova inteira; prenome diferente ou depois de 30 s: a regra não vale', () => {
    expect(ouvir(['Rodrigo.', 'Rodrigo Fontana.']).estado.nome).toBe('Rodrigo Fontana');
    expect(ouvir(['meu nome é Rodrigo', 'Rodrigo Fontana']).estado.nome).toBe('Rodrigo Fontana');
    expect(ouvir([['Meu nome é Mariana.', 1_000_000], ['Mayana Hoffmann.', 1_000_000 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBe('Mariana');
    expect(ouvir(['meu nome é Ana Clara', 'Marcos Vinícius']).estado.nome).toBe('Ana Clara');
    expect(ouvir(['meu nome é Mariana', 'Mayana Hoffmann Souza Lima Costa']).estado.nome).toBe('Mariana');
  });
});

describe('escuta do porteiro — sobrenome em outra fala (17/12)', () => {
  it('"meu nome é Vinícius" e depois "Rufini" dá "Vinícius Rufini"', () => {
    expect(ouvir(['meu nome é Vinícius', 'Rufini.']).emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'Vinícius Rufini' }]);
  });

  it('"Vinícius" e depois "Vilela Rufini" dá "Vinícius Vilela Rufini"; "dos Santos" também entra', () => {
    expect(ouvir(['me chamo Vinícius', 'Vilela Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    expect(ouvir(['me chamo joão', 'dos santos']).estado.nome).toBe('João dos Santos');
  });

  it('sobrenome em duas falas seguidas ("Vilela", "Rufini") enquanto o nome tem menos de 3 palavras', () => {
    expect(ouvir(['meu nome é Vinícius', 'Vilela', 'Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    // Com 3 palavras o nome fecha: o nome de quem ele visita não entra.
    expect(ouvir(['meu nome é Vinícius', 'Vilela Rufini', 'Maria']).estado.nome).toBe('Vinícius Vilela Rufini');
  });

  it('a fala que repete o nome e acrescenta o sobrenome ("Vinícius Rufini") completa o nome dentro de ~30 s', () => {
    expect(ouvir(['meu nome é Vinícius', 'Vinícius Rufini']).emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'Vinícius Rufini' }]);
    expect(ouvir(['meu nome é Vinícius Vilela', 'Vinícius Vilela Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    expect(ouvir(['meu nome é João Pedro', 'João Pedro dos Santos']).estado.nome).toBe('João Pedro dos Santos');
  });

  it('revisão 17/12: a repetição só vale na janela de ~30 s e com no máximo 3 palavras novas', () => {
    const t0 = 1_000_000;
    expect(ouvir([['meu nome é Vinícius', t0], ['Vinícius Rufini', t0 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBe('Vinícius');
    expect(ouvir([['meu nome é João Pedro', t0], ['João Pedro dos Santos', t0 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBe('João Pedro');
    expect(ouvir(['meu nome é Ana', 'Ana Maria Souza Lima Costa']).estado.nome).toBe('Ana');
  });

  it('com gatilho, a fala nova substitui o nome', () => {
    const { emitidos } = ouvir(['meu nome é Vinícius', 'meu nome é João Silva']);
    expect(emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'João Silva' }]);
  });

  it('não anexa: depois de ~30 s, fala que repete o nome, palavra que não é nome, sobrenome longo demais', () => {
    expect(ouvir(['meu nome é Vinícius', ['Rufini', 1_000_000 + 1_000 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBe('Vinícius');
    expect(ouvir(['meu nome é Vinícius', 'Vinícius']).emitidos).toEqual([{ nome: 'Vinícius' }, {}]);
    expect(ouvir(['meu nome é Vinícius', 'obrigado']).estado.nome).toBe('Vinícius');
    expect(ouvir(['meu nome é Vinícius', 'Rufini Vinícius']).estado.nome).toBe('Vinícius');
    expect(ouvir(['meu nome é Vinícius', 'Ana Maria Souza Lima']).estado.nome).toBe('Vinícius');
  });

  it('bancada 17/12: nome dito com 2 ou 3 palavras aceita UM sobrenome solto (partícula no começo vale), até 5 palavras', () => {
    expect(ouvir(['Meu nome é José Carlos.', 'Dos Santos.']).estado.nome).toBe('José Carlos dos Santos');
    expect(ouvir(['meu nome é Vinícius Vilela', 'Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    expect(ouvir(['Maria de Fátima', 'Souza']).estado.nome).toBe('Maria de Fátima Souza');
    // Outro nome inteiro não entra; o nome com sobrenome fecha; nunca mais de 5 palavras.
    expect(ouvir(['meu nome é Ana Clara', 'Marcos Souza']).estado.nome).toBe('Ana Clara');
    expect(ouvir(['Meu nome é José Carlos.', 'Dos Santos.', 'Souza']).estado.nome).toBe('José Carlos dos Santos');
    expect(ouvir(['meu nome é Maria de Fátima', 'dos Santos']).estado.nome).toBe('Maria de Fátima dos Santos');
    expect(ouvir(['meu nome é Maria de Fátima Souza', 'Lima']).estado.nome).toBe('Maria de Fátima Souza');
  });

  it('bancada 17/12: dígitos por extenso depois do nome nunca viram sobrenome e somam ao CPF', () => {
    expect(ouvir(['Lucas Schmidt.', 'Três Oito Cinco.']).estado).toMatchObject({ nome: 'Lucas Schmidt', digitos: ['385'] });
    expect(ouvir(['Márcio Rinaldi.', 'Noventa.']).estado).toMatchObject({ nome: 'Márcio Rinaldi', digitos: ['90'] });
    expect(ouvir(['meu nome é Lucas', 'três, oito, cinco']).estado).toMatchObject({ nome: 'Lucas', digitos: ['385'] });
    const { emitidos, estado } = ouvir(['Márcio Rinaldi.', 'Noventa.', 'Três, oito, cinco.', 'Um, dois, três.', 'Quatro, um, oito.']);
    expect(estado.nome).toBe('Márcio Rinaldi');
    expect(emitidos[4]).toEqual({ cpf: '90385123418' });
  });

  it('revisão 17/12: número por extenso, confirmação do porteiro e marca de entrega não viram sobrenome', () => {
    for (const f of [
      'seis', 'meia', 'cento e seis', 'perfeito', 'liberado', 'liberei', 'liberando', 'anotado', 'anotei', 'certinho', 'correto', 'confere',
      'exatamente', 'show', 'show de bola', 'pronto', 'positivo', 'tranquilo', 'aguarde', 'momentinho', 'confirmando', 'prazer', 'rapaz',
      'brigadão', 'beleza', 'valeu', 'ok', 'entendi', 'combinado', 'sobrenome', 'nome completo', 'iFood', 'Rappi', 'Magalu', 'Natura',
      'Mercado Livre', 'Shopee', 'Amazon', 'Correios', 'Loggi', 'Uber', '99',
    ]) {
      expect({ f, nome: ouvir(['meu nome é Vinícius', f]).estado.nome }).toEqual({ f, nome: 'Vinícius' });
    }
  });

  it('revisão 17/12: a resposta a "pra quem?" é o morador, não o sobrenome nem o nome', () => {
    expect(ouvir(['meu nome é Vinícius', 'pra quem?', 'Marcos']).estado.nome).toBe('Vinícius');
    expect(ouvir(['pra quem?', 'É o Marcos']).estado.nome).toBeNull();
    expect(ouvir(['pra quem?', 'Marcos Souza']).estado.nome).toBeNull();
    // A fala seguinte volta a valer.
    expect(ouvir(['pra quem?', 'Marcos', 'meu nome é Ana']).estado.nome).toBe('Ana');
  });
});

describe('escuta do porteiro — revisão final 17/12', () => {
  it('I-1: só a pergunta pelo destino ("pra quem", "nome do morador") marca a resposta como o morador', () => {
    expect(ouvir(['Quem é?', 'Igor Ferreira']).estado.nome).toBe('Igor Ferreira');
    expect(ouvir(['Quem é?', 'É o Igor']).estado.nome).toBe('Igor');
    expect(ouvir(['Com quem eu falo?', 'Ana Souza']).estado.nome).toBe('Ana Souza');
    expect(ouvir(['Quem fala?', 'Ana Souza']).estado.nome).toBe('Ana Souza');
    expect(ouvir(['Quem gostaria?', 'Ana Souza']).estado.nome).toBe('Ana Souza');
    expect(ouvir(['Qual o nome do morador?', 'Marcos Souza']).estado.nome).toBeNull();
    expect(ouvir(['Para quem?', 'Marcos Souza']).estado.nome).toBeNull();
    expect(ouvir(['Vai falar com quem?', 'Marcos Souza']).estado.nome).toBeNull();
    expect(ouvir(['Casa de quem?', 'Marcos Souza']).estado.nome).toBeNull();
    expect(ouvir(['Vai visitar quem?', 'Marcos Souza']).estado.nome).toBeNull();
    expect(ouvir(['Qual a moradora?', 'Ana Souza']).estado.nome).toBeNull();
    expect(ouvir(['Apartamento de quem?', 'Ana Souza']).estado.nome).toBeNull();
  });

  it('I-2: confirmações, empresas de entrega e comida não viram sobrenome nem nome', () => {
    for (const f of ['Ótimo', 'Joia', 'Legal', 'Top', 'Fechou', 'Fechado', 'Maravilha', 'Ciente', 'Obrigadão', 'Pera', 'Bacana', 'Excelente', 'Verdade', 'Sedex', 'Keeta', 'Shein', 'Pizza', 'Marmitex']) {
      expect({ f, nome: ouvir(['meu nome é Ana', f]).estado.nome }).toEqual({ f, nome: 'Ana' });
    }
    expect(ouvir(['Ana.', 'Sedex.']).estado.nome).toBeNull();
    expect(nomeSemGatilho('Ana Shein')).toBeNull();
    expect(nomeSemGatilho('Pedro Pizza')).toBeNull();
  });

  it('m-1: sufixo depois de 1 palavra de nome ("Antônio" + "Neto"); "Dias" é sobrenome', () => {
    expect(ouvir(['meu nome é Antônio', 'Neto']).estado.nome).toBe('Antônio Neto');
    expect(ouvir(['meu nome é Carlos', 'Júnior']).estado.nome).toBe('Carlos Júnior');
    expect(ouvir(['meu nome é Carlos', 'Junior']).estado.nome).toBe('Carlos Junior');
    expect(ouvir(['meu nome é Paulo', 'Filho']).estado.nome).toBe('Paulo Filho');
    expect(ouvir(['meu nome é Paulo', 'Sobrinho']).estado.nome).toBe('Paulo Sobrinho');
    expect(ouvir(['Camila.', 'Dias.']).estado.nome).toBe('Camila Dias');
    expect(nomeSemGatilho('Antônio Neto')).toBe('Antônio Neto');
    expect(ouvir(['bom dia']).estado.nome).toBeNull();
  });

  it('m-5: "meu CPF é" sozinho recomeça a contagem dos dígitos', () => {
    const { emitidos, estado } = ouvir(['dois dois', 'meu CPF é', 'cinco dois nove nove oito dois', 'dois quatro sete dois cinco']);
    expect(emitidos[3]).toEqual({ cpf: '52998224725' });
    expect(estado.digitos).toEqual([]);
    expect(ouvir(['dois dois', 'meu CPF é']).estado.digitos).toEqual([]);
  });
});

describe('escuta do porteiro — CPF ao longo de várias falas (17/12)', () => {
  it('grupos por extenso em três falas', () => {
    const { emitidos, estado } = ouvir(['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco']);
    expect(emitidos).toEqual([{}, {}, { cpf: '11144477735' }]);
    expect(estado.cpf).toBe('11144477735');
    expect(estado.digitos).toEqual([]);
  });

  it('dígito a dígito em três falas, com "meu cpf é" no começo', () => {
    const { emitidos } = ouvir(['meu cpf é um um um quatro', 'quatro quatro sete sete', 'sete três cinco']);
    expect(emitidos).toEqual([{}, {}, { cpf: '11144477735' }]);
    expect(ouvir(['5 2 9', '9 8 2.', '2 4 7, 2 5']).emitidos[2]).toEqual({ cpf: '52998224725' });
  });

  it('CPF inteiro numa fala sai na hora (como antes)', () => {
    expect(ouvir(['meu cpf é 529.982.247-25']).emitidos).toEqual([{ cpf: '52998224725' }]);
  });

  it('dígito verificador errado não emite; o CPF ditado de novo sai certo', () => {
    const errado = ouvir(['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e seis']);
    expect(errado.emitidos.every((e) => !e.cpf)).toBe(true);
    // Teste do dono 17/12: guarda até 16 dígitos (a metade dita antes de um número solto não se perde).
    expect(errado.estado.digitos.join('')).toBe('11144477736');
    const deNovo = ouvir(['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco'], errado.estado);
    expect(deNovo.emitidos[2]).toEqual({ cpf: '11144477735' });
    // Uma fala com 11 dígitos errados some inteira.
    expect(ouvir(['cinco dois nove nove oito dois dois quatro sete dois seis']).estado.digitos).toEqual([]);
  });

  it('passou de 16 dígitos guardados: saem as falas mais antigas (número solto antes do CPF não o estraga)', () => {
    const { emitidos, estado } = ouvir(['um dois três quatro', '529.982.247 25']);
    expect(emitidos[1]).toEqual({ cpf: '52998224725' });
    expect(estado.digitos).toEqual([]);
    expect(ouvir(['um dois três quatro cinco seis sete oito', 'um dois três quatro']).estado.digitos).toEqual(['12345678', '1234']);
    expect(ouvir(['um dois três quatro cinco seis sete oito', 'um dois três quatro', 'cinco seis sete oito nove']).estado.digitos).toEqual([
      '1234',
      '56789',
    ]);
    const comUnidade = ouvir(['é o 106', 'cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco']);
    expect(comUnidade.emitidos[3]).toEqual({ cpf: '11144477735' });
    // Fala com mais de 11 dígitos não entra (o que já estava guardado fica).
    expect(ouvir(['dois dois', '5299822472552998224725']).estado.digitos).toEqual(['22']);
  });

  it('pausa maior que a janela do CPF entre as falas recomeça o acumulado', () => {
    const t0 = 1_000_000;
    const { emitidos, estado } = ouvir([
      ['cento e onze, quatrocentos e quarenta e quatro', t0],
      ['setecentos e setenta e sete', t0 + 1_000],
      ['trinta e cinco', t0 + 1_000 + CPF_JANELA_MS + 1],
    ]);
    expect(emitidos.every((e) => !e.cpf)).toBe(true);
    expect(estado.digitos).toEqual(['35']);
  });

  it('"cpf" dito de novo recomeça o acumulado', () => {
    const { emitidos } = ouvir(['dois dois', 'meu cpf é cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete, trinta e cinco']);
    expect(emitidos[2]).toEqual({ cpf: '11144477735' });
  });

  it('número de unidade, telefone e frase com palavras não somam ao CPF', () => {
    const { estado } = ouvir(['apartamento 106', 'chego em 10 minutos', 'meu telefone é 17 99660', 'tenho 2 filhos e 3 netos']);
    expect(estado.digitos).toEqual([]);
  });

  it('o mesmo CPF ouvido de novo não é emitido de novo', () => {
    const { emitidos } = ouvir(['meu cpf é 529.982.247-25', 'é 529.982.247-25']);
    expect(emitidos).toEqual([{ cpf: '52998224725' }, {}]);
  });
});

describe('escuta do porteiro — falas novas da janela (revisão 17/12)', () => {
  it('marca curta (16 hex), igual para a mesma fala (espaços não contam)', () => {
    expect(marcaDaFala('meu nome é Ana')).toMatch(/^[0-9a-f]{16}$/);
    expect(marcaDaFala(' meu  nome é Ana ')).toBe(marcaDaFala('meu nome é Ana'));
    expect(marcaDaFala('meu nome é Ana')).not.toBe(marcaDaFala('meu nome é Ano'));
  });

  it('primeiro trecho, janela deslizante, reenvio, POST perdido, atrasado e fora de ordem', () => {
    expect(inicioDasFalasNovas(null, ['a', 'b'])).toBe(0);
    expect(inicioDasFalasNovas(['a'], ['a', 'b'])).toBe(1);
    expect(inicioDasFalasNovas(['a', 'b', 'c'], ['b', 'c', 'd'])).toBe(2);
    expect(inicioDasFalasNovas(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(3); // reenvio
    expect(inicioDasFalasNovas(['a', 'b', 'c'], ['c', 'd', 'e'])).toBe(1); // um POST perdido
    expect(inicioDasFalasNovas(['a', 'b', 'c'], ['d', 'e', 'f'])).toBe(0); // perdeu a janela inteira
    expect(inicioDasFalasNovas(['a', 'b', 'c'], ['a', 'b'])).toBe(2); // atrasado
    expect(inicioDasFalasNovas(['c', 'd', 'e'], ['b', 'c', 'd'])).toBe(3); // fora de ordem
    expect(inicioDasFalasNovas(['b', 'c'], ['a', 'b', 'c'])).toBe(3);
  });

  it('fala repetida ("sim", "sim") não confunde a sobreposição', () => {
    expect(inicioDasFalasNovas(['x', 'sim'], ['x', 'sim', 'sim'])).toBe(2);
    expect(inicioDasFalasNovas(['sim', 'x', 'sim'], ['x', 'sim', 'sim'])).toBe(2);
    expect(inicioDasFalasNovas(['a', 'sim', 'b'], ['x', 'y', 'sim'])).toBe(0);
  });
});
