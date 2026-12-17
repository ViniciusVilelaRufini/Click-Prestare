import { CPF_JANELA_MS, escutaPorteiroVazia, nomeSemGatilho, ouvirFala, SOBRENOME_JANELA_MS, type EstadoEscutaPorteiro } from './escuta-porteiro';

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
  it('fala curta só de nome próprio vira o nome quando a chamada ainda não tem nome', () => {
    expect(ouvir(['Vinícius Rufini']).emitidos).toEqual([{ nome: 'Vinícius Rufini' }]);
    expect(ouvir(['maria da silva.']).emitidos).toEqual([{ nome: 'Maria da Silva' }]);
    expect(ouvir(['Ana']).emitidos).toEqual([{ nome: 'Ana' }]);
  });

  it('o que não é nome fica de fora', () => {
    for (const f of [
      'sim', 'não', 'oi', 'Bom dia', 'boa tarde', 'Obrigado.', 'tá bom', 'pode abrir', 'Qual é o sobrenome?', '106', 'entrega',
      'visita', 'é entrega', 'sou visita', 'iFood', 'Correios', 'um minuto', 'Bro Felipe', 'Dona', 'apartamento', 'tudo bem',
      'Vinícius e Maria', 'Ana Maria da Silva Souza', 'Vinícius 2', 'cento e seis', 'sou eu', 'aqui', 'é o pedreiro',
    ]) {
      expect({ f, nome: nomeSemGatilho(f) }).toEqual({ f, nome: null });
    }
  });

  it('com nome já sugerido, outra fala solta de nome não troca (só com gatilho)', () => {
    const { emitidos, estado } = ouvir(['meu nome é Vinícius Rufini', 'Maria']);
    expect(emitidos).toEqual([{ nome: 'Vinícius Rufini' }, {}]);
    expect(estado.nome).toBe('Vinícius Rufini');
  });

  it('a fala do porteiro que vaza ("Qual é o sobrenome") não entra no nome', () => {
    const { emitidos, estado } = ouvir(['Meu nome é Vinícius', 'Qual é o sobrenome']);
    expect(emitidos).toEqual([{ nome: 'Vinícius' }, {}]);
    expect(estado.nome).toBe('Vinícius');
  });
});

describe('escuta do porteiro — sobrenome em outra fala (17/12)', () => {
  it('"Vinícius" e depois "Rufini" dá "Vinícius Rufini"', () => {
    expect(ouvir(['Vinícius', 'Rufini']).emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'Vinícius Rufini' }]);
    expect(ouvir(['meu nome é Vinícius', 'Rufini.']).emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'Vinícius Rufini' }]);
  });

  it('"Vinícius" e depois "Vilela Rufini" dá "Vinícius Vilela Rufini"; "dos Santos" também entra', () => {
    expect(ouvir(['Vinícius', 'Vilela Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    expect(ouvir(['me chamo joão', 'dos santos']).estado.nome).toBe('João dos Santos');
  });

  it('sobrenome em duas falas seguidas ("Vilela", "Rufini") enquanto o nome tem menos de 3 palavras', () => {
    expect(ouvir(['Vinícius', 'Vilela', 'Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
    // Com 3 palavras o nome fecha: o nome de quem ele visita não entra.
    expect(ouvir(['Vinícius', 'Vilela Rufini', 'Maria']).estado.nome).toBe('Vinícius Vilela Rufini');
  });

  it('a fala que repete o nome e acrescenta o sobrenome ("Vinícius Rufini") completa o nome', () => {
    expect(ouvir(['Vinícius', 'Vinícius Rufini']).emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'Vinícius Rufini' }]);
    expect(ouvir(['meu nome é Vinícius Vilela', 'Vinícius Vilela Rufini']).estado.nome).toBe('Vinícius Vilela Rufini');
  });

  it('com gatilho, a fala nova substitui o nome', () => {
    const { emitidos } = ouvir(['Vinícius', 'meu nome é João Silva']);
    expect(emitidos).toEqual([{ nome: 'Vinícius' }, { nome: 'João Silva' }]);
  });

  it('não anexa: depois de ~30 s, fala que repete o nome, palavra que não é nome, nem a nome de 2 palavras dito com gatilho', () => {
    expect(ouvir(['Vinícius', ['Rufini', 1_000_000 + 1_000 + SOBRENOME_JANELA_MS + 1]]).estado.nome).toBe('Vinícius');
    expect(ouvir(['Vinícius', 'Vinícius']).emitidos).toEqual([{ nome: 'Vinícius' }, {}]);
    expect(ouvir(['Vinícius', 'obrigado']).estado.nome).toBe('Vinícius');
    expect(ouvir(['Vinícius', 'Rufini Vinícius']).estado.nome).toBe('Vinícius');
    expect(ouvir(['Vinícius', 'Ana Maria Souza Lima']).estado.nome).toBe('Vinícius');
    expect(ouvir(['meu nome é Vinícius Vilela', 'Rufini']).estado.nome).toBe('Vinícius Vilela');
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

  it('dígito verificador errado limpa o acumulado (sai a fala mais antiga); o CPF ditado de novo sai certo', () => {
    const errado = ouvir(['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e seis']);
    expect(errado.emitidos.every((e) => !e.cpf)).toBe(true);
    expect(errado.estado.digitos.join('')).toBe('77736');
    const deNovo = ouvir(['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco'], errado.estado);
    expect(deNovo.emitidos[2]).toEqual({ cpf: '11144477735' });
    // Uma fala com 11 dígitos errados some inteira.
    expect(ouvir(['cinco dois nove nove oito dois dois quatro sete dois seis']).estado.digitos).toEqual([]);
  });

  it('passou de 11 dígitos: saem as falas mais antigas até caber (número solto antes do CPF não o estraga)', () => {
    const { emitidos, estado } = ouvir(['um dois três quatro', '529.982.247 25']);
    expect(emitidos[1]).toEqual({ cpf: '52998224725' });
    expect(estado.digitos).toEqual([]);
    expect(ouvir(['um dois três quatro cinco seis sete oito', 'um dois três quatro']).estado.digitos).toEqual(['1234']);
    const comUnidade = ouvir(['é o 106', 'cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco']);
    expect(comUnidade.emitidos[3]).toEqual({ cpf: '11144477735' });
    // Fala com mais de 11 dígitos não entra.
    expect(ouvir(['dois dois', '5299822472552998224725']).estado.digitos).toEqual([]);
  });

  it('pausa maior que ~15 s entre as falas recomeça o acumulado', () => {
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
