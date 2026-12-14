import { acharUnidade, comNumeroAnterior, lerUnidadeFalada, numeroDaUnidade, trocarNumerosPorExtenso } from './unidade-falada';
import type { AptoDoCondominio } from './unidade-falada';

/**
 * Leva 2, G: a letra do bloco dita pelo nome ("bloco dê", "torre cê") e o número que só existe num
 * bloco. Achado pelo visitante sintético: "302 bloco dê", com o 302 só no D, voltava ambíguo.
 */
const apto = (id: number, apto: string, bloco: string | null): AptoDoCondominio => ({ id, apto, bloco });
const PREDIO: AptoDoCondominio[] = [
  apto(1, '106', 'A'),
  apto(2, '106', 'B'),
  apto(3, '302', 'C'),
  apto(4, '302', 'D'),
  apto(5, '12', 'A'),
  apto(6, '12', 'B'),
  apto(7, '12', 'C'),
  apto(8, '401', 'D'),
  apto(9, '106', 'E'),
];
const achou = (texto: string, lista = PREDIO) => {
  const r = acharUnidade(texto, lista);
  return r.tipo === 'achou' ? `${r.apto.bloco} ${r.apto.apto}` : r;
};

describe('unidade falada — letra do bloco por extenso (leva 2, G)', () => {
  it('"bloco dê 302", "bloco bê apartamento 106", "torre cê 12", "apartamento cento e seis bloco á"', () => {
    expect(achou('bloco dê 302')).toBe('D 302');
    expect(achou('bloco bê apartamento 106')).toBe('B 106');
    expect(achou('torre cê 12')).toBe('C 12');
    expect(achou('apartamento cento e seis bloco á')).toBe('A 106');
    expect(achou('prédio é, 106')).toBe('E 106');
    expect(achou('bloco be, cento e seis')).toBe('B 106');
    expect(achou('106 do bloco dê')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B', 'Bloco E'] });
  });

  it('a letra só vira bloco logo depois de bloco/torre/prédio; "de" preposição não vira D', () => {
    expect(lerUnidadeFalada('apartamento 106 do bloco de cima').bloco).not.toBe('d');
    expect(achou('apartamento 106 do bloco de cima')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B', 'Bloco E'] });
    expect(lerUnidadeFalada('é de 302').bloco).toBeNull();
    expect(lerUnidadeFalada('bloco dê 302').bloco).toBe('d');
    expect(lerUnidadeFalada('torre efe 12').bloco).toBe('f');
    expect(lerUnidadeFalada('bloco agá').bloco).toBe('h');
    expect(lerUnidadeFalada('bloco jota 3').bloco).toBe('j');
  });

  it('número que só existe num bloco resolve para ele mesmo com a letra que não fecha', () => {
    expect(achou('302 bloco dê', [apto(4, '302', 'D'), apto(8, '401', 'D')])).toBe('D 302');
    // Desencontros 12/12 (unidade#5): o B existe e foi dito com a palavra "bloco" — não troca em silêncio pelo D;
    // a IA pergunta o bloco com a única opção que tem o 401.
    expect(acharUnidade('401 bloco bê', PREDIO)).toEqual({ tipo: 'ambiguo', blocos: ['Bloco D'] });
    expect(achou('401')).toBe('D 401');
    // Em mais de um bloco, sem a letra certa: ambíguo, como antes.
    expect(achou('302 bloco xis')).toEqual({ tipo: 'ambiguo', blocos: ['Bloco C', 'Bloco D'] });
  });
});

/**
 * Sintético 41 (01/12, detector de língua): a visitante em espanhol disse "bloque a ciento seis" e o
 * reconhecimento (pt-BR) colou o "me" de "me llamo" no número ("cento seisme"): identificar_unidade
 * voltava encontrada falso. Números em espanhol e inglês, "bloque/block/torre" e palavra colada no fim.
 */
describe('unidade falada — espanhol, inglês e palavra colada no número (sintético 41)', () => {
  it('espanhol: "bloque a ciento seis", "uno cero seis bloque be", "trescientos dos bloque de", "doce bloque c"', () => {
    expect(achou('bloque a ciento seis')).toBe('A 106');
    expect(achou('bloque A, uno cero seis')).toBe('A 106');
    expect(achou('uno cero seis bloque be')).toBe('B 106');
    expect(achou('trescientos dos bloque de')).toBe('D 302');
    expect(achou('departamento doce, bloque c')).toBe('C 12');
    expect(achou('cuatrocientos uno')).toBe('D 401');
  });

  it('inglês: "block a apartment one oh six", "one hundred six block b", "four hundred and one", "tower c twelve"', () => {
    expect(achou('block a apartment one oh six')).toBe('A 106');
    expect(achou('Block B, one zero six')).toBe('B 106');
    expect(achou('one hundred six block b')).toBe('B 106');
    expect(achou('four hundred and one')).toBe('D 401');
    expect(achou('tower c twelve')).toBe('C 12');
    expect(achou('three oh two, block dee')).toBe('D 302');
  });

  it('"torre b", e a transcrição pt-BR do espanhol ("bloque a cento seis")', () => {
    expect(achou('torre b cento e seis')).toBe('B 106');
    expect(achou('bloque a cento seis')).toBe('A 106');
  });

  it('palavra colada no fim do número: "cento seisme", "seisme llamo" — sem inventar unidade', () => {
    expect(achou('bloco a cento seisme')).toBe('A 106');
    expect(achou('bloque a ciento seisme llamo lucia fernandez')).toBe('A 106');
    expect(achou('bloco a um zero seisme')).toBe('A 106');
    // sem número antes, a palavra não vira número
    expect(achou('seisme')).toEqual({ tipo: 'nao' });
    expect(achou('bloco a seismo')).toEqual({ tipo: 'nao' });
    // colado com algo que não é palavra de ligação: não adivinha
    expect(achou('bloco a cento seisxyz')).toEqual({ tipo: 'nao' });
  });

  it('palavras ambíguas só viram número junto de outro número ("dos", "oh", "once")', () => {
    expect(lerUnidadeFalada('apartamento dos fundos').aptos).toEqual([]);
    expect(lerUnidadeFalada('oh, bloco a').aptos).toEqual([]);
    expect(lerUnidadeFalada('ciento dos').aptos).toEqual(['102']);
    expect(lerUnidadeFalada('one oh one').aptos).toEqual(['101']);
  });

  it('o português continua igual', () => {
    expect(achou('bloco a cento e seis')).toBe('A 106');
    expect(achou('trezentos e dois bloco dê')).toBe('D 302');
    expect(lerUnidadeFalada('bloco dois, um zero meia').aptos).toEqual(['106']);
  });
});

/**
 * Desencontros 12/12 (caçador unidade#0, #1, #2, #5, #10, #13, fala-humana#10 e prompt-x-codigo#5): respostas
 * naturais à pergunta da unidade que a leitura não fechava — o apartamento de 4 dígitos em pares, o bloco com
 * nome, acento, zero ou romano, a letra depois de "do"/"no", a letra soletrada ("B de bola"), o número de
 * enchimento ("um minuto") e o bloco dito com a palavra trocado pelo único que tem o número.
 */
describe('unidade falada — respostas naturais (desencontros 12/12)', () => {
  const TORRES = (): AptoDoCondominio[] => {
    const l: AptoDoCondominio[] = [];
    let id = 1;
    for (const b of ['A', 'B']) for (const n of ['101', '104', '106', '1001', '1103', '1201', '1502', '2104', '2504']) l.push(apto(id++, n, b));
    return l;
  };
  const ambiguoABE = { tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco B', 'Bloco E'] };

  it('apartamento de 4 dígitos dito em pares, com ponto de milhar, "12 01" ou dígito a dígito', () => {
    const p = TORRES();
    expect(achou('bloco A, doze zero um', p)).toBe('A 1201');
    expect(achou('bloco B, quinze zero dois', p)).toBe('B 1502');
    expect(achou('onze zero três do bloco A', p)).toBe('A 1103');
    expect(achou('bloco B, vinte e um zero quatro', p)).toBe('B 2104');
    expect(achou('é o vinte e cinco zero quatro, bloco B', p)).toBe('B 2504');
    expect(achou('bloco a dez zero um', [...p, apto(99, '1', 'A')])).toBe('A 1001');
    expect(achou('doze zero um bloco A', [...p, apto(98, '12', 'A')])).toBe('A 1201');
    expect(achou('bloco a 1.201', p)).toBe('A 1201');
    expect(achou('bloco A, apartamento 2.104', p)).toBe('A 2104');
    expect(achou('bloco B 12 01', p)).toBe('B 1201');
    expect(achou('bloco B, 1, 0, 6', p)).toBe('B 106');
    expect(lerUnidadeFalada('1 0 6').aptos).toEqual(['106']);
    // Continua: o bloco de um dígito antes dos pares não se junta ao número.
    expect(trocarNumerosPorExtenso('bloco dois, zero um')).toBe('bloco 2 01');
    expect(trocarNumerosPorExtenso('torre 2 106')).toBe('torre 2 106');
  });

  it('bloco com acento, nome composto, "Ed."/"Edifício", zero à esquerda e algarismo romano', () => {
    const arvores = [apto(1, '101', 'Torre Ipê'), apto(2, '101', 'Torre Jacarandá')];
    expect(achou('torre jacarandá 101', arvores)).toBe('Torre Jacarandá 101');
    expect(achou('Jacarandá, 101', arvores)).toBe('Torre Jacarandá 101');
    expect(achou('torre ipê cento e um', arvores)).toBe('Torre Ipê 101');
    const zeros = [apto(1, '101', 'Bloco 01'), apto(2, '101', 'Bloco 02')];
    expect(achou('bloco dois, cento e um', zeros)).toBe('Bloco 02 101');
    expect(achou('bloco 2 101', zeros)).toBe('Bloco 02 101');
    const romanos = [apto(1, '101', 'Bloco I'), apto(2, '101', 'Bloco II')];
    expect(achou('bloco dois 101', romanos)).toBe('Bloco II 101');
    expect(achou('bloco um, 101', romanos)).toBe('Bloco I 101');
    const ed = [apto(1, '101', 'Ed. Flamboyant'), apto(2, '101', 'Ed. Acácia')];
    expect(achou('edifício acácia 101', ed)).toBe('Ed. Acácia 101');
    expect(achou('bloco acácia, 101', ed)).toBe('Ed. Acácia 101');
    const edLetra = [apto(1, '101', 'Edifício A'), apto(2, '101', 'Edifício B')];
    expect(achou('bloco b 101', edLetra)).toBe('Edifício B 101');
    expect(achou('B 101', edLetra)).toBe('Edifício B 101');
    const cidades = [apto(1, '106', 'São Paulo'), apto(2, '106', 'Rio de Janeiro')];
    expect(achou('torre são paulo 106', cidades)).toBe('São Paulo 106');
    expect(achou('106 do rio de janeiro', cidades)).toBe('Rio de Janeiro 106');
    // Continua: bloco que não foi dito → ambíguo.
    expect(acharUnidade('101', arvores)).toEqual({ tipo: 'ambiguo', blocos: ['Torre Ipê', 'Torre Jacarandá'].map((b) => `Bloco ${b}`) });
  });

  it('a letra depois de "do"/"no"/"da", a letra falada sem "bloco" e a soletrada ("B de bola")', () => {
    expect(achou('é o 106 do B')).toBe('B 106');
    expect(achou('106 no B')).toBe('B 106');
    expect(achou('apartamento 106 do A')).toBe('A 106');
    expect(achou('cento e seis do bê')).toBe('B 106');
    expect(achou('106 da E')).toBe('E 106');
    expect(achou('bê 106')).toBe('B 106');
    expect(achou('cento e seis bê')).toBe('B 106');
    expect(achou('B de bola, 106')).toBe('B 106');
    expect(achou('bê de bola, cento e seis')).toBe('B 106');
    expect(achou('bloco bê de bola, cento e seis')).toBe('B 106');
    expect(achou('B, apartamento cento e seis')).toBe('B 106');
    const letras = [apto(1, '106', 'P'), apto(2, '106', 'T'), apto(3, '106', 'R'), apto(4, '106', 'M')];
    expect(achou('bloco pê 106', letras)).toBe('P 106');
    expect(achou('bloco tê 106', letras)).toBe('T 106');
    expect(achou('bloco erre 106', letras)).toBe('R 106');
    expect(achou('106 eme', letras)).toBe('M 106');
    // Revisão 12/12: "cê" e "vê" soltos são o pronome e o verbo ("cê consegue", "vê se ele tá"), não a letra.
    expect(acharUnidade('é o 302, cê consegue chamar', PREDIO)).toEqual({ tipo: 'ambiguo', blocos: ['Bloco C', 'Bloco D'] });
    expect(acharUnidade('apartamento 302 cê sabe se ele tá', PREDIO)).toEqual({ tipo: 'ambiguo', blocos: ['Bloco C', 'Bloco D'] });
    const comV = [apto(1, '106', 'A'), apto(2, '106', 'V')];
    expect(acharUnidade('é o 106, vê se ele tá', comV)).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A', 'Bloco V'] });
    // Continua: depois de "bloco", de "do"/"no" e soletrada, é a letra.
    expect(achou('bloco cê 302')).toBe('C 302');
    expect(achou('302 do cê')).toBe('C 302');
    expect(achou('cê de casa, 302')).toBe('C 302');
    expect(achou(comNumeroAnterior('cê', '302'))).toBe('C 302');
    expect(achou('106 do vê', comV)).toBe('V 106');
    // Continua: "de" preposição e "a" artigo não viram bloco.
    expect(lerUnidadeFalada('é de 302').blocoColado).toBeNull();
    expect(acharUnidade('é a 106', PREDIO)).toEqual(ambiguoABE);
    expect(acharUnidade('106 do bloco dê', PREDIO)).toEqual(ambiguoABE);
    expect(acharUnidade('apartamento 106 do bloco de cima', PREDIO)).toEqual(ambiguoABE);
  });

  it('"106 A" com a letra no número (106A e 106B cadastrados)', () => {
    const letraNoNumero = [apto(1, '106A', null), apto(2, '106B', null)];
    expect(achou('106 A', letraNoNumero)).toBe('null 106A');
    expect(achou('cento e seis B', letraNoNumero)).toBe('null 106B');
    expect(achou('cento e seis bê', letraNoNumero)).toBe('null 106B');
    expect(achou('106-B', letraNoNumero)).toBe('null 106B');
    expect(achou('casa dez A', [apto(1, '10A', null), apto(2, '10B', null)])).toBe('null 10A');
  });

  it('"bloco" + número sem a letra: o número é o apartamento e volta o ambíguo (a IA pergunta o bloco)', () => {
    expect(acharUnidade('bloco, 106', PREDIO)).toEqual(ambiguoABE);
    expect(acharUnidade('é o bloco cento e seis', PREDIO)).toEqual(ambiguoABE);
    expect(achou('bloco 106 A')).toBe('A 106');
    // Continua: "bloco 2 106" e "bloco 12" são blocos.
    expect(achou('bloco 2 106', [apto(1, '106', '1'), apto(2, '106', '2')])).toBe('2 106');
    expect(lerUnidadeFalada('bloco 12').bloco).toBe('12');
  });

  it('bloco dito com a palavra não é trocado pelo único que tem o número; o portão que não chama o bloco é dito', () => {
    const soA = [apto(1, '106', 'A'), apto(2, '204', 'A')];
    expect(acharUnidade('bloco B 106', soA, { blocosDoCondominio: ['A', 'B'] })).toEqual({ tipo: 'outro_portao' });
    expect(acharUnidade('não, é o bloco B, cento e seis', soA, { blocosDoCondominio: ['A', 'B'] })).toEqual({ tipo: 'outro_portao' });
    const sint = [apto(1, '106', 'A'), apto(2, '106', 'B'), apto(3, '204', 'A')];
    expect(acharUnidade('bloco B 204', sint)).toEqual({ tipo: 'ambiguo', blocos: ['Bloco A'] });
    // Continua: o bloco que não existe (letra mal ouvida) e a letra solta ficam com a única unidade do número.
    expect(achou('bloco Z 204', sint)).toBe('A 204');
    expect(achou('204 b', sint)).toBe('A 204');
    expect(achou('bloco A 106', soA)).toBe('A 106');
  });

  it('número do enchimento ("um minuto", "uma entrega", "duas pizzas") não vira a unidade', () => {
    const casas = Array.from({ length: 60 }, (_, i) => apto(i + 1, String(i + 1), null));
    expect(achou('Peraí, um minuto... é a 32', casas)).toBe('null 32');
    expect(achou('Um minutinho, é a trinta e dois', casas)).toBe('null 32');
    expect(achou('Tenho uma entrega pra 32', casas)).toBe('null 32');
    expect(achou('Oi, tudo bem? Duas pizzas pra 32', casas)).toBe('null 32');
    expect(achou('tenho um pedido pro 32', casas)).toBe('null 32');
    expect(achou('casa um, uma entrega', casas)).toBe('null 1');
    expect(acharUnidade('uma entrega pro Carlos', casas)).toEqual({ tipo: 'nao' });
    expect(achou('Só um segundo... é o cento e quatro do B', [apto(1, '104', 'A'), apto(2, '104', 'B')])).toBe('B 104');
    // Continuam: o "um" que é a unidade e o número antes da palavra.
    for (const t of ['Um.', 'É a um.', 'na um', 'casa um', 'Um, entrega do iFood']) expect({ t, r: achou(t, casas) }).toEqual({ t, r: 'null 1' });
    for (const t of ['trinta e dois, entrega', '32 entrega do ifood']) expect({ t, r: achou(t, casas) }).toEqual({ t, r: 'null 32' });
    expect(trocarNumerosPorExtenso('bloco dois, segundo andar')).toBe('bloco 2 segundo andar');
  });

  it('o "um"/"dois" que fecha o número ("cento e um", "vinte e um", o 3º algarismo) não é a quantidade da palavra seguinte', () => {
    // Revisão 12/12: sem a vírgula (o textoSimples tira), "cento e um, pedido" dava 100 e achava a unidade errada.
    const casas = Array.from({ length: 200 }, (_, i) => apto(i + 1, String(i + 1), null));
    expect(achou('é o cento e um, pedido do iFood', casas)).toBe('null 101');
    expect(achou('casa cento e um pedido do ifood', casas)).toBe('null 101');
    expect(achou('casa vinte e um, pedido', casas)).toBe('null 21');
    expect(achou('trinta e um, pacote da Shopee', casas)).toBe('null 31');
    expect(achou('um zero um, pedido do iFood', casas)).toBe('null 101');
    expect(trocarNumerosPorExtenso('cento e dois pedidos')).toBe('102 pedidos');
    expect(trocarNumerosPorExtenso('cento e vinte e uma entregas')).toBe('121 entregas');
    // Continuam: a quantidade depois do número inteiro (3 algarismos, ou um só) e a que vem antes.
    expect(trocarNumerosPorExtenso('três zero dois, um minuto')).toBe('302 um minuto');
    expect(achou('casa três, um minuto', casas)).toBe('null 3');
    expect(achou('Peraí, um minuto... é a 32', casas)).toBe('null 32');
  });

  it('a resposta à escolha do bloco sem o número junta o número da consulta anterior', () => {
    for (const r of ['B', 'o bê', 'é o B', 'bloco B', 'do B', 'B de bola', 'bê de bola', 'é o bloco bê']) {
      expect({ r, a: achou(comNumeroAnterior(r, '106')) }).toEqual({ r, a: 'B 106' });
    }
    expect(achou(comNumeroAnterior('Jacarandá', '101'), [apto(1, '101', 'Torre Ipê'), apto(2, '101', 'Torre Jacarandá')])).toBe('Torre Jacarandá 101');
    const zeros = [apto(1, '101', 'Bloco 01'), apto(2, '101', 'Bloco 02'), apto(3, '12', 'Bloco 01')];
    expect(achou(comNumeroAnterior('o dois', '101', zeros), zeros)).toBe('Bloco 02 101');
    // O número que não é só um bloco é a unidade nova ("não, é o 12").
    expect(comNumeroAnterior('não, é o 12', '101', zeros)).toBe('não, é o 12');
    // Com número no texto, ou sem número anterior, o texto fica como veio.
    expect(comNumeroAnterior('bloco A 204', '106')).toBe('bloco A 204');
    expect(comNumeroAnterior('B', null)).toBe('B');
    expect(acharUnidade(comNumeroAnterior('não sei', '106'), PREDIO)).toEqual(ambiguoABE);
    expect(numeroDaUnidade('cento e seis', PREDIO)).toBe('106');
    expect(numeroDaUnidade('Peraí, um minuto', PREDIO)).toBeNull();
  });

  // Ciclos 14/12 (item 1): palavras de cortesia em volta da letra não podem engolir o bloco.
  it.each([
    ['bloco A, moço', 'A 106'],
    ['é o bloco a sim', 'A 106'],
    ['a letra A', 'A 106'],
    ['bê, isso', 'B 106'],
    ['é o B, por favor', 'B 106'],
    ['bloco A de amor', 'A 106'],
    ['B de bola, moço', 'B 106'],
  ])('escolha do bloco com palavras em volta: %s', (r, esperado) => {
    const aptos = [apto(1, '106', 'A'), apto(2, '106', 'B')];
    expect(achou(comNumeroAnterior(r, '106', aptos), aptos)).toBe(esperado);
  });
});

describe('unidade falada — "a cento" colado pelo reconhecimento de fala (sintético 12/12, cenário 37)', () => {
  it('"bloco acento e seis" é o bloco A 106, não "não achei"', () => {
    expect(achou('bloco acento e seis')).toBe('A 106');
    expect(achou('vim visitar a minha irmã no bloco acento e seis')).toBe('A 106');
    expect(trocarNumerosPorExtenso('bloco acento e seis')).toBe('bloco a 106');
    expect(achou('bloco acento seis')).toBe('A 106');
    expect(achou('bloco acento e meia')).toBe('A 106');
    // revisão: só depois da palavra do bloco e com a centena por extenso
    expect(trocarNumerosPorExtenso('ze com acento dois zero um bloco b')).toBe('ze com acento 201 bloco b');
    expect(trocarNumerosPorExtenso('conceicao com acento e tudo e o 302')).toBe('conceicao com acento e tudo e o 302');
    expect(trocarNumerosPorExtenso('bloco acento um zero seis')).toBe('bloco acento 106');
    expect(trocarNumerosPorExtenso('bloco acento e')).toBe('bloco acento e');
    // "acento" fora de número fica como veio
    expect(trocarNumerosPorExtenso('o acento da palavra')).toBe('o acento da palavra');
    expect(trocarNumerosPorExtenso('escreve sem acento')).toBe('escreve sem acento');
  });
});
