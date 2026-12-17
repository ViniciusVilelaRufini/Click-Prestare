import { cpfNaFala, entregaNaFala, juntarSugestao, limparMotivo, motivoNaFala, nomeNaFala, sugestoesDaFala } from './fala-escutada';

describe('fala-escutada', () => {
  it('CPF por extenso com dígito válido', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('CPF em algarismos com pontuação e em grupos', () => {
    expect(cpfNaFala('é 529.982.247-25')).toBe('52998224725');
    expect(cpfNaFala('529 982 247 25')).toBe('52998224725');
  });
  it('CPF ditado em dois trechos juntados pela janela do voz (pontuação entre eles não quebra a sequência)', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois. Dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('escuta 17/12: CPF ditado em grupos por extenso numa fala', () => {
    expect(cpfNaFala('meu cpf é cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete, trinta e cinco')).toBe('11144477735');
    expect(cpfNaFala('quinhentos e vinte e nove, novecentos e oitenta e dois, duzentos e quarenta e sete, vinte e cinco')).toBe('52998224725');
    // Grupos com dígito errado ou faltando: nada.
    expect(cpfNaFala('cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete, trinta e seis')).toBeNull();
    expect(cpfNaFala('cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete')).toBeNull();
    // Grupos em falas diferentes não se juntam aqui (a soma ao longo das falas é da escuta do porteiro).
    expect(cpfNaFala('cento e onze, quatrocentos e quarenta e quatro\nsetecentos e setenta e sete, trinta e cinco')).toBeNull();
  });
  it('dígito verificador errado, 10 dígitos, unidade e telefone: nada', () => {
    expect(cpfNaFala('cinco dois nove nove oito dois dois quatro sete dois seis')).toBeNull();
    expect(cpfNaFala('529 982 247 2')).toBeNull();
    expect(cpfNaFala('apartamento 106 bloco 2')).toBeNull();
    expect(cpfNaFala('meu telefone é 17 99660 8148')).toBeNull();
  });
  it('nome pelos gatilhos, em nome próprio', () => {
    expect(nomeNaFala('oi, meu nome é érica dos santos, vim ver a ana')).toBe('Érica dos Santos');
    expect(nomeNaFala('sou o carlos eduardo do 106')).toBe('Carlos Eduardo');
    expect(nomeNaFala('aqui é a maria')).toBe('Maria');
    expect(nomeNaFala('me chamo joão pedro e vim entregar')).toBe('João Pedro');
  });
  it('escuta 17/12: o nome nunca atravessa a quebra de linha (cada linha é uma fala)', () => {
    expect(nomeNaFala('Meu nome é Vinícius\nQual é o sobrenome')).toBe('Vinícius');
    expect(nomeNaFala('Meu nome é Vinícius\nBro Felipe')).toBe('Vinícius');
    expect(nomeNaFala('Meu nome é Vinícius\r\nRufini')).toBe('Vinícius');
    expect(nomeNaFala('bom dia\nme chamo ana paula')).toBe('Ana Paula');
    expect(sugestoesDaFala('Meu nome é Vinícius\nQual é o sobrenome')).toEqual({ nome: 'Vinícius' });
  });
  it('revisão final 17/12 (m-6): papel ou "é o" sem prenome não encerram a busca; o gatilho seguinte vale', () => {
    expect(nomeNaFala('É o entregador, o nome é Carlos')).toBe('Carlos');
    expect(nomeNaFala('sou o entregador, meu nome é Ana Souza')).toBe('Ana Souza');
    expect(nomeNaFala('é o Fulano, me chamo Pedro')).toBe('Pedro');
    expect(nomeNaFala('sou entregador do ifood')).toBeNull();
  });
  it('revisão 17/12: gatilhos "é o/a" (no começo da fala), "pode chamar de" e "o nome é"', () => {
    expect(nomeNaFala('É o Vinícius')).toBe('Vinícius');
    expect(nomeNaFala('É o Igor.')).toBe('Igor');
    expect(nomeNaFala('é a Thaís Souza')).toBe('Thaís Souza');
    expect(nomeNaFala('pode me chamar de Vini')).toBe('Vini');
    expect(nomeNaFala('pode chamar de Conceição')).toBe('Conceição');
    expect(nomeNaFala('o nome é Luiz Henrique')).toBe('Luiz Henrique');
    // "é o" no meio da fala, número, entrega ou parente não são nome.
    for (const f of ['o apartamento é o 106', 'É o 106', 'é a entrega do ifood', 'é o primo dele', 'é o pessoal da obra', 'é o seguinte', 'é o pai do Marcos', 'o nome dele é Marcos', 'é o apartamento 106', 'é o Fulano', 'é a Fulana de Tal']) {
      expect({ f, nome: nomeNaFala(f) }).toEqual({ f, nome: null });
    }
  });
  it('revisão 17/12 (morador): janela de várias linhas — o nome não atravessa a linha e o CPF ditado em grupos sai da fala dele', () => {
    expect(sugestoesDaFala('bom dia\nmeu nome é Ana Clara\nmeu cpf é cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete, trinta e cinco')).toMatchObject({
      nome: 'Ana Clara',
      cpf: '11144477735',
    });
    // O CPF dito em duas falas não se junta no caminho do morador (cada linha é uma fala).
    expect(sugestoesDaFala('meu cpf é cento e onze, quatrocentos e quarenta e quatro\nsetecentos e setenta e sete, trinta e cinco').cpf).toBeUndefined();
  });
  it('sem gatilho ou com papel no lugar do nome: nada', () => {
    expect(nomeNaFala('vim entregar um pacote')).toBeNull();
    expect(nomeNaFala('sou entregador do ifood')).toBeNull();
    expect(nomeNaFala('sou eu')).toBeNull();
  });
  it('sugestoesDaFala junta os dois e ignora entrada que não é texto', () => {
    expect(sugestoesDaFala('meu nome é érica, cpf 529.982.247-25')).toEqual({ nome: 'Érica', cpf: '52998224725' });
    expect(sugestoesDaFala(42)).toEqual({});
    expect(sugestoesDaFala('   ')).toEqual({});
  });
  it('"sou" seguido de artigo, preposição ou papel não é nome', () => {
    for (const f of ['sou um técnico', 'sou da empresa x', 'sou vizinho', 'sou funcionário', 'sou uma visita']) {
      expect(nomeNaFala(f)).toBeNull();
    }
    expect(nomeNaFala('sou o João Silva')).toBe('João Silva');
  });
  it('nome acentuado sem vírgula e nome com 5+ palavras cortado em 4', () => {
    expect(nomeNaFala('meu nome é érica dos santos')).toBe('Érica dos Santos');
    expect(nomeNaFala('meu nome é ana maria da silva souza lima')).toBe('Ana Maria da Silva');
  });
  it('auditoria 30/11: CPF só de uma sequência de exatamente 11 dígitos (sem janela deslizante em número longo)', () => {
    expect(cpfNaFala('52998224725 52998224725')).toBeNull();
    expect(cpfNaFala('5299822472552998224725')).toBeNull();
    expect(cpfNaFala('+55 17 99660 8148')).toBeNull();
    expect(cpfNaFala('1 ' + '52998224725'.repeat(3))).toBeNull();
    expect(cpfNaFala('meu cpf é 52998224725, e o telefone 17 99660 8148')).toBe('52998224725');
  });
  it('auditoria 30/11: CPF só de UMA fala — trechos separados por quebra de linha (falas do voz) nunca se juntam', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois\ndois quatro sete dois cinco')).toBeNull();
    expect(cpfNaFala('oi\nmeu cpf é 529.982.247-25\nobrigado')).toBe('52998224725');
    // Duas vozes: cada uma diz um pedaço; nada se forma.
    expect(cpfNaFala('529 982\n247 25')).toBeNull();
  });
  it('auditoria 30/11: "sou <profissão>" não vira nome', () => {
    for (const f of ['sou pedreiro', 'sou o eletricista do 106', 'sou a diarista', 'sou encanador', 'sou motorista de aplicativo', 'sou jardineiro', 'sou a cuidadora da dona ana', 'sou personal', 'sou corretor']) {
      expect({ f, nome: nomeNaFala(f) }).toEqual({ f, nome: null });
    }
    expect(nomeNaFala('sou o Pedro, eletricista')).toBe('Pedro');
  });
  it('auditoria 30/11: a primeira sugestão confirmada (ouvida em dois trechos) fica; antes disso, a nova troca', () => {
    let g = juntarSugestao({ valor: null, confirmada: false }, 'João Silva');
    expect(g).toEqual({ valor: 'João Silva', confirmada: false });
    g = juntarSugestao(g, 'Pedro Souza');
    expect(g).toEqual({ valor: 'Pedro Souza', confirmada: false });
    g = juntarSugestao(g, 'pedro souza');
    expect(g).toEqual({ valor: 'Pedro Souza', confirmada: true });
    g = juntarSugestao(g, 'Mário Lima');
    expect(g).toEqual({ valor: 'Pedro Souza', confirmada: true });
    expect(juntarSugestao(g, undefined)).toEqual(g);
    expect(juntarSugestao({ valor: '52998224725', confirmada: false }, '52998224725')).toEqual({ valor: '52998224725', confirmada: true });
  });

  describe('motivoNaFala (melhorias 30/11)', () => {
    it('depois de "vim", "vou", "é para", "estou aqui para" até o fim da frase', () => {
      expect(motivoNaFala('oi, meu nome é érica, vim entregar um documento')).toBe('entregar um documento');
      expect(motivoNaFala('vou buscar a maria. meu nome é ana')).toBe('buscar a maria');
      expect(motivoNaFala('é para consertar o chuveiro')).toBe('consertar o chuveiro');
      expect(motivoNaFala('estou aqui para a reunião do condomínio')).toBe('a reunião do condomínio');
      expect(motivoNaFala('tô aqui pra ver a ana')).toBe('ver a ana');
      expect(motivoNaFala('vim aqui pra visitar o joão')).toBe('visitar o joão');
    });
    it('"pra" solto só quando nenhum gatilho mais forte aparece', () => {
      expect(motivoNaFala('pra instalar a internet')).toBe('instalar a internet');
      expect(motivoNaFala('meu nome é ana e vim pra ver o joão')).toBe('ver o joão');
    });
    it('para antes do nome, do CPF e de dígitos (falados ou escritos)', () => {
      expect(motivoNaFala('vim entregar um documento meu nome é érica vilela')).toBe('entregar um documento');
      expect(motivoNaFala('vim ver a ana cpf 529.982.247-25')).toBe('ver a ana');
      expect(motivoNaFala('vim ver a ana cinco dois nove nove oito dois')).toBe('ver a ana');
      expect(motivoNaFala('vim ver a ana 52998224725')).toBe('ver a ana');
    });
    it('dígitos do CPF com pontuação nunca vazam (o "." entre dígitos não corta a frase antes)', () => {
      expect(motivoNaFala('vim visitar o 106 123.456.789-09')).toBe('visitar o 106');
      expect(motivoNaFala('vim ver a ana 123.456.789-09')).toBe('ver a ana');
      expect(motivoNaFala('vim ver a ana 123,456,789-09')).toBe('ver a ana');
      expect(motivoNaFala('vim ver a ana 529.982')).toBe('ver a ana');
      for (const f of ['vim visitar o 106 123.456.789-09', 'vim ver a ana 123.456.789-09', 'vim ver a ana 123,456,789-09']) {
        expect(motivoNaFala(f)).not.toMatch(/123|456|789|09/);
      }
    });
    it('nada claro: null', () => {
      for (const f of ['oi, meu nome é érica', 'vim', 'vim aqui', 'vou.', '', 'apartamento 106']) expect(motivoNaFala(f)).toBeNull();
      expect(motivoNaFala(42 as any)).toBeNull();
    });
    it('curto: no máximo 80 caracteres, cortado na palavra', () => {
      const m = motivoNaFala('vim ' + 'conversar sobre a reforma da cozinha e do banheiro do apartamento de cima que vazou ontem a noite inteira');
      expect(m!.length).toBeLessThanOrEqual(80);
      expect(m).toMatch(/^conversar sobre a reforma/);
      expect(m!.endsWith(' ')).toBe(false);
    });
  });

  describe('limparMotivo', () => {
    it('tira dígitos de documento, espaços sobrando e corta em 80', () => {
      expect(limparMotivo('  entregar   o documento 529.982.247-25 ')).toBe('entregar o documento');
      expect(limparMotivo('ver o 106')).toBe('ver o 106');
      expect(limparMotivo('x'.repeat(100))!.length).toBe(80);
      expect(limparMotivo('   ')).toBeNull();
      expect(limparMotivo(null)).toBeNull();
      expect(limparMotivo(5 as any)).toBeNull();
    });
  });

  describe('entregaNaFala (melhorias 30/11)', () => {
    it('R-entrega: empresa conhecida + palavra de entrega na MESMA fala, sem acento e sem caixa', () => {
      expect(entregaNaFala('sou entregador do IFOOD')).toEqual({ empresa: 'iFood' });
      expect(entregaNaFala('entrega do mercado livre')).toEqual({ empresa: 'Mercado Livre' });
      expect(entregaNaFala('é uma encomenda da shopee')).toEqual({ empresa: 'Shopee' });
      expect(entregaNaFala('pedido da Amazon')).toEqual({ empresa: 'Amazon' });
      expect(entregaNaFala('sou do iFood, tenho uma entrega')).toEqual({ empresa: 'iFood' });
    });
    it('R-entrega: palavra solta ou empresa solta não marca entrega', () => {
      for (const f of ['tenho uma entrega pro 106', 'encomenda para a ana', 'trouxe um pacote', 'delivery', 'sou o entregador', 'é o motoboy', 'rappi', 'sou do iFood', 'é da shopee', 'zé delivery']) {
        expect({ f, r: entregaNaFala(f) }).toEqual({ f, r: null });
      }
    });
    it('R-entrega: a empresa e a palavra em falas diferentes (quebra de linha) não marcam', () => {
      expect(entregaNaFala('sou do ifood\ntenho uma entrega')).toBeNull();
      expect(entregaNaFala('oi\nsou do ifood, tenho uma entrega')).toEqual({ empresa: 'iFood' });
    });
    it('"vim entregar um documento" é visita com motivo, não entrega; nada de entrega: null', () => {
      expect(entregaNaFala('vim entregar um documento')).toBeNull();
      expect(entregaNaFala('meu nome é érica')).toBeNull();
      expect(entregaNaFala(null as any)).toBeNull();
    });
  });

  it('sugestoesDaFala também traz motivo e entrega', () => {
    expect(sugestoesDaFala('meu nome é érica, vim entregar um documento')).toEqual({ nome: 'Érica', motivo: 'entregar um documento' });
    expect(sugestoesDaFala('sou entregador do ifood')).toEqual({ entrega: { empresa: 'iFood' } });
    expect(sugestoesDaFala('sou do ifood')).toEqual({});
  });
});
