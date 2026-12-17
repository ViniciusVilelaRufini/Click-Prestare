import { Logger } from '@nestjs/common';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { InterfoneEscutaService } from './interfone-escuta.service';

/**
 * Bateria da escuta do porteiro (revisão 17/12, "bastantes testes para ficar redondo no dia a dia"). Cada cenário
 * é uma conversa na chamada do facial: as falas do visitante (e a do porteiro que vaza no microfone), cada uma no
 * seu instante (s), mandadas como o serviço de voz manda — a cada fala final, a janela das últimas 3, uma por
 * linha. No fim, o nome e o CPF que o console mostraria (a última sugestão de cada) ou null.
 *
 * Operações de rede por fala: `perdida` (o POST dessa fala não chega; a janela seguinte a traz), `repetida` (o
 * mesmo POST chega duas vezes) e `atrasada` (o POST chega depois do da fala seguinte).
 *
 * Os CPFs são de teste, gerados com o dígito verificador certo (nenhum é de pessoa real).
 */

type Op = 'perdida' | 'repetida' | 'atrasada';
type Fala = [t: number, texto: string, op?: Op];
interface Cenario {
  nome: string;
  falas: Fala[];
  esperado: { nome: string | null; cpf: string | null };
  /**
   * Revisão final 17/12: a SEQUÊNCIA de nomes sugeridos ao porteiro, na ordem. Sem ela, espera-se só o nome final
   * (ou nenhum): nada de sugestão intermediária errada que depois é trocada.
   */
  nomes?: string[];
  /** A sequência de CPFs sugeridos; sem ela, só o final (ou nenhum). */
  cpfs?: string[];
}

// CPFs de teste (dígitos verificadores calculados).
const CPF = {
  A: '11144477735',
  B: '52998224725',
  C: '12345678909',
  D: '98765432100',
  E: '30606803025',
  F: '60421388048',
  G: '40281656010',
  H: '71038524644',
  I: '24801356915',
  J: '93516047216',
  K: '05630281496',
  L: '20090160339',
  M: '86041329886',
  N: '37162590470',
  O: '69030751274',
  P: '14520963842',
};

const EXTENSO = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
/** Dígitos por extenso, um a um ("5 2 9" → "cinco dois nove"); com `meia`, o 6 é dito "meia". */
const dig = (s: string, meia = false) =>
  s
    .split('')
    .map((c) => (meia && c === '6' ? 'meia' : EXTENSO[Number(c)]))
    .join(' ');
const nada = { nome: null, cpf: null };
const so = (nome: string | null, cpf: string | null = null) => ({ nome, cpf });

const CENARIOS: Record<string, Cenario[]> = {
  'nome com gatilho': [
    { nome: '"meu nome é Maria de Fátima"', falas: [[0, 'meu nome é Maria de Fátima']], esperado: so('Maria de Fátima') },
    { nome: '"me chamo João Pedro dos Santos"', falas: [[0, 'me chamo João Pedro dos Santos']], esperado: so('João Pedro dos Santos') },
    { nome: '"sou a Ana Clara"', falas: [[0, 'sou a Ana Clara']], esperado: so('Ana Clara') },
    { nome: '"meu nome é José da Silva Filho"', falas: [[0, 'meu nome é José da Silva Filho']], esperado: so('José da Silva Filho') },
    { nome: '"o nome é Luiz Henrique"', falas: [[0, 'o nome é Luiz Henrique']], esperado: so('Luiz Henrique') },
    { nome: '"meu nome é Vinícius Vilela Rufini"', falas: [[0, 'Meu nome é Vinícius Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini') },
    { nome: '"me chamo Thaís" (uma palavra, com gatilho)', falas: [[0, 'me chamo Thaís']], esperado: so('Thaís') },
    { nome: '"aqui é a Conceição"', falas: [[0, 'aqui é a Conceição']], esperado: so('Conceição') },
    { nome: '"é o Vinícius" no começo da fala', falas: [[0, 'É o Vinícius']], esperado: so('Vinícius') },
    { nome: '"pode me chamar de Thaís"', falas: [[0, 'pode me chamar de Thaís']], esperado: so('Thaís') },
    { nome: '"pode chamar de Luiz Henrique"', falas: [[0, 'pode chamar de Luiz Henrique']], esperado: so('Luiz Henrique') },
    { nome: '"sou o Carlos Eduardo"', falas: [[0, 'sou o Carlos Eduardo']], esperado: so('Carlos Eduardo') },
    { nome: 'nome no meio da frase, antes de "vim visitar"', falas: [[0, 'bom dia, meu nome é Fernanda Souza, vim visitar o Marcos']], esperado: so('Fernanda Souza') },
    { nome: '"me chamo Rafael e vim entregar"', falas: [[0, 'oi, me chamo Rafael e vim entregar']], esperado: so('Rafael') },
    { nome: '"é a Maria de Fátima"', falas: [[0, 'é a Maria de Fátima']], esperado: so('Maria de Fátima') },
    { nome: '"aqui é o Pedro"', falas: [[0, 'aqui é o Pedro']], esperado: so('Pedro') },
    { nome: 'nome longo cortado em 4 palavras', falas: [[0, 'meu nome é Ana Maria da Silva Souza']], esperado: so('Ana Maria da Silva') },
    { nome: '"sou o João, do 106"', falas: [[0, 'sou o João, do 106']], esperado: so('João') },
    { nome: '"meu nome é Conceição Aparecida"', falas: [[0, 'meu nome é Conceição Aparecida']], esperado: so('Conceição Aparecida') },
    { nome: 'saudação antes, gatilho na fala seguinte', falas: [[0, 'boa tarde'], [2, 'meu nome é Thaís Souza']], esperado: so('Thaís Souza') },
  ],
  'nome sem gatilho (2 a 4 palavras)': [
    { nome: '"Maria de Fátima"', falas: [[0, 'Maria de Fátima']], esperado: so('Maria de Fátima') },
    { nome: '"João Pedro dos Santos"', falas: [[0, 'João Pedro dos Santos']], esperado: so('João Pedro dos Santos') },
    { nome: '"Ana Clara"', falas: [[0, 'Ana Clara.']], esperado: so('Ana Clara') },
    { nome: '"José da Silva Filho"', falas: [[0, 'José da Silva Filho']], esperado: so('José da Silva Filho') },
    { nome: '"Luiz Henrique"', falas: [[0, 'Luiz Henrique']], esperado: so('Luiz Henrique') },
    { nome: '"Vinícius Vilela Rufini"', falas: [[0, 'Vinícius Vilela Rufini']], esperado: so('Vinícius Vilela Rufini') },
    { nome: '"bom dia" e depois "Thaís Souza"', falas: [[0, 'bom dia'], [2, 'Thaís Souza']], esperado: so('Thaís Souza') },
    { nome: '"Thaís" sozinha não vira nome', falas: [[0, 'Thaís']], esperado: nada },
    { nome: '"Conceição" sozinha não vira nome', falas: [[0, 'Conceição']], esperado: nada },
    { nome: 'com nome já dado, outro nome solto não troca', falas: [[0, 'Ana Clara'], [3, 'Marcos Souza']], esperado: so('Ana Clara') },
  ],
  sobrenome: [
    { nome: '"meu nome é Vinícius" + "Rufini"', falas: [[0, 'meu nome é Vinícius'], [3, 'Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'sobrenome em 2 falas: "Vilela", "Rufini"', falas: [[0, 'meu nome é Vinícius'], [3, 'Vilela'], [6, 'Rufini']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela', 'Vinícius Vilela Rufini'] },
    { nome: 'sobrenome de 2 palavras numa fala', falas: [[0, 'me chamo Vinícius'], [4, 'Vilela Rufini']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: 'sobrenome fora da janela de 30 s não entra', falas: [[0, 'meu nome é Vinícius'], [35, 'Rufini']], esperado: so('Vinícius') },
    { nome: 'sobrenome no limite (29 s) entra', falas: [[0, 'meu nome é Vinícius'], [29, 'Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'porteiro pergunta "qual é o sobrenome" no meio', falas: [[0, 'meu nome é Vinícius'], [2, 'qual é o sobrenome'], [5, 'Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'sobrenome que repete o nome ("Vinícius Rufini")', falas: [[0, 'meu nome é Vinícius'], [4, 'Vinícius Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'repetição do nome fora da janela não entra', falas: [[0, 'meu nome é Vinícius'], [40, 'Vinícius Rufini']], esperado: so('Vinícius') },
    { nome: '"dos Santos" depois de "me chamo João"', falas: [[0, 'me chamo João'], [3, 'dos Santos']], esperado: so('João dos Santos'), nomes: ['João', 'João dos Santos'] },
    { nome: '"meu nome é Thaís" + "Souza"', falas: [[0, 'meu nome é Thaís'], [2, 'Souza']], esperado: so('Thaís Souza'), nomes: ['Thaís', 'Thaís Souza'] },
    { nome: 'nome composto aos poucos: Luiz, Henrique, Souza', falas: [[0, 'meu nome é Luiz'], [2, 'Henrique'], [4, 'Souza']], esperado: so('Luiz Henrique Souza'), nomes: ['Luiz', 'Luiz Henrique', 'Luiz Henrique Souza'] },
    { nome: 'nome de 2 palavras completado pela repetição', falas: [[0, 'meu nome é João Pedro'], [5, 'João Pedro dos Santos']], esperado: so('João Pedro dos Santos'), nomes: ['João Pedro', 'João Pedro dos Santos'] },
    { nome: 'repetição com 4 palavras novas não entra', falas: [[0, 'meu nome é Ana'], [3, 'Ana Maria Souza Lima Costa']], esperado: so('Ana') },
    { nome: '2º sobrenome depois de 30 s do 1º não entra', falas: [[0, 'meu nome é Vinícius'], [3, 'Vilela'], [40, 'Rufini']], esperado: so('Vinícius Vilela'), nomes: ['Vinícius', 'Vinícius Vilela'] },
    { nome: 'o nome dito de novo não muda nada', falas: [[0, 'meu nome é Vinícius'], [2, 'Vinícius']], esperado: so('Vinícius') },
    { nome: 'nome de 3 palavras fecha: o nome do morador depois não entra', falas: [[0, 'meu nome é Vinícius'], [2, 'Vilela Rufini'], [4, 'Maria']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: 'sobrenome depois de "Maria de Fátima" sem gatilho (nome de 3 palavras aceita)', falas: [[0, 'Maria de Fátima'], [3, 'Souza']], esperado: so('Maria de Fátima Souza'), nomes: ['Maria de Fátima', 'Maria de Fátima Souza'] },
  ],
  'revisão final 17/12': [
    { nome: 'I-1 "Quem é?" + "Igor Ferreira"', falas: [[0, 'Quem é?'], [2, 'Igor Ferreira']], esperado: so('Igor Ferreira') },
    { nome: 'I-1 "Quem é?" + "É o Igor"', falas: [[0, 'Quem é?'], [2, 'É o Igor']], esperado: so('Igor') },
    { nome: 'I-1 "Com quem eu falo?" + "Ana Souza"', falas: [[0, 'Com quem eu falo?'], [2, 'Ana Souza']], esperado: so('Ana Souza') },
    { nome: 'I-1 "Qual o nome do morador?" + "Marcos Souza" não vira nome', falas: [[0, 'Qual o nome do morador?'], [2, 'Marcos Souza']], esperado: nada },
    { nome: 'I-1 "Vai falar com quem?" + "Marcos Souza" não vira nome', falas: [[0, 'Vai falar com quem?'], [2, 'Marcos Souza']], esperado: nada },
    { nome: 'I-2 "Ótimo", "Joia", "Legal" depois de "meu nome é Ana"', falas: [[0, 'meu nome é Ana'], [2, 'Ótimo'], [3, 'Joia'], [4, 'Legal']], esperado: so('Ana') },
    { nome: 'I-2 "Sedex", "Keeta", "Shein", "Pizza" depois de "meu nome é Ana"', falas: [[0, 'meu nome é Ana'], [2, 'Sedex'], [3, 'Keeta'], [4, 'Shein'], [5, 'Pizza']], esperado: so('Ana') },
    { nome: 'I-2 "Ana." + "Sedex." não vira nome', falas: [[0, 'Ana.'], [2, 'Sedex.']], esperado: nada },
    { nome: 'm-1 "meu nome é Antônio" + "Neto"', falas: [[0, 'meu nome é Antônio'], [2, 'Neto']], esperado: so('Antônio Neto'), nomes: ['Antônio', 'Antônio Neto'] },
    { nome: 'm-1 "Camila." + "Dias."', falas: [[0, 'Camila.'], [2, 'Dias.']], esperado: so('Camila Dias') },
    { nome: 'm-5 "meu CPF é" sozinho recomeça a contagem', falas: [[0, 'dois dois'], [2, 'meu CPF é'], [4, dig('529982')], [6, dig('24725')]], esperado: so(null, CPF.B) },
    { nome: 'm-6 "É o entregador, o nome é Carlos"', falas: [[0, 'É o entregador, o nome é Carlos']], esperado: so('Carlos') },
  ],
  'bancada de voz 17/12': [
    { nome: '"Lucas Schmidt" + "Três Oito Cinco" (dígitos não viram sobrenome)', falas: [[0, 'Lucas Schmidt.'], [3, 'Três Oito Cinco.']], esperado: so('Lucas Schmidt') },
    {
      nome: '"Lucas Schmidt" + CPF por extenso em 4 falas',
      falas: [[0, 'Lucas Schmidt.'], [3, 'Três Oito Cinco.'], [5, 'Um Dois Três.'], [7, 'Quatro Cinco Seis.'], [9, 'Um Seis.']],
      esperado: so('Lucas Schmidt', '38512345616'),
    },
    { nome: '"Márcio Rinaldi" + "Noventa"', falas: [[0, 'Márcio Rinaldi.'], [3, 'Noventa.']], esperado: so('Márcio Rinaldi') },
    {
      nome: '"Márcio Rinaldi" + CPF com vírgulas entre os dígitos',
      falas: [[0, 'Márcio Rinaldi.'], [3, 'Noventa.'], [5, 'Três, oito, cinco.'], [7, 'Um, dois, três.'], [9, 'Quatro, um, oito.']],
      esperado: so('Márcio Rinaldi', '90385123418'),
    },
    { nome: '"Meu nome é José Carlos." + "Dos Santos."', falas: [[0, 'Meu nome é José Carlos.'], [3, 'Dos Santos.']], esperado: so('José Carlos dos Santos'), nomes: ['José Carlos', 'José Carlos dos Santos'] },
    { nome: '"José Carlos" + "dos Santos" + "Souza": até 3 palavras de nome, fecha', falas: [[0, 'Meu nome é José Carlos.'], [3, 'Dos Santos.'], [5, 'Souza']], esperado: so('José Carlos dos Santos'), nomes: ['José Carlos', 'José Carlos dos Santos'] },
    { nome: 'nome de 2 palavras + sobrenome de 1 palavra', falas: [[0, 'meu nome é Ana Clara'], [3, 'Souza']], esperado: so('Ana Clara Souza'), nomes: ['Ana Clara', 'Ana Clara Souza'] },
    { nome: 'nome de 2 palavras + outro nome de 2 palavras não entra', falas: [[0, 'meu nome é Ana Clara'], [3, 'Marcos Souza']], esperado: so('Ana Clara') },
    { nome: '"Camila." → "Zanetti." (prenome pendente + sobrenome)', falas: [[0, 'Camila.'], [3, 'Zanetti.']], esperado: so('Camila Zanetti') },
    { nome: '"Aline." → "Pereira." (sobrenome comum que também é prenome)', falas: [[0, 'Aline.'], [3, 'Pereira.']], esperado: so('Aline Pereira') },
    { nome: '"Marcos" → "Vinícius" (dois prenomes) não vira nome', falas: [[0, 'Marcos'], [2, 'Vinícius']], esperado: nada },
    { nome: '"Marcos" → "é entrega" não vira nome', falas: [[0, 'Marcos'], [2, 'é entrega']], esperado: nada },
    { nome: '"Marcos" → sobrenome depois de 30 s não vira nome', falas: [[0, 'Marcos'], [35, 'Zanetti']], esperado: nada },
    { nome: '"pra quem?" → "Marcos" → "Zanetti" não vira nome', falas: [[0, 'pra quem?'], [2, 'Marcos'], [4, 'Zanetti']], esperado: nada },
    { nome: '"Aline" → "dos Santos" e CPF', falas: [[0, 'Aline'], [2, 'dos Santos'], [5, `cpf ${dig(CPF.B)}`]], esperado: so('Aline dos Santos', CPF.B) },
    { nome: '"Meu nome é Mariana." + "Mayana Hoffmann." (prenome mal ouvido na repetição)', falas: [[0, 'Meu nome é Mariana.'], [3, 'Mayana Hoffmann.']], esperado: so('Mariana Hoffmann'), nomes: ['Mariana', 'Mariana Hoffmann'] },
    { nome: '"Thaís" + "Taís Mendes"', falas: [[0, 'meu nome é Thaís'], [3, 'Taís Mendes']], esperado: so('Thaís Mendes'), nomes: ['Thaís', 'Thaís Mendes'] },
    { nome: '"Gabriela" + "Gabi Souza" (mesmo começo)', falas: [[0, 'meu nome é Gabriela'], [3, 'Gabi Souza']], esperado: so('Gabriela Souza'), nomes: ['Gabriela', 'Gabriela Souza'] },
    { nome: '"Mariana Souza" + "Mayana Hoffmann" substitui', falas: [[0, 'meu nome é Mariana Souza'], [3, 'Mayana Hoffmann']], esperado: so('Mariana Hoffmann'), nomes: ['Mariana Souza', 'Mariana Hoffmann'] },
    { nome: '"Rodrigo." + "Rodrigo Fontana."', falas: [[0, 'Rodrigo.'], [3, 'Rodrigo Fontana.']], esperado: so('Rodrigo Fontana') },
    { nome: '"Mariana" + "Mayana Hoffmann" depois de 30 s não entra', falas: [[0, 'Meu nome é Mariana.'], [40, 'Mayana Hoffmann.']], esperado: so('Mariana') },
    { nome: '"Ana Clara" + "Marcos Vinícius" (prenomes diferentes) não entra', falas: [[0, 'meu nome é Ana Clara'], [3, 'Marcos Vinícius']], esperado: so('Ana Clara') },
    { nome: '"É o Igor."', falas: [[0, 'É o Igor.']], esperado: so('Igor') },
    { nome: '"É a Thaís."', falas: [[0, 'É a Thaís.']], esperado: so('Thaís') },
    { nome: '"é o apartamento 106", "é a entrega", "é o Fulano" não são nome', falas: [[0, 'é o apartamento 106'], [2, 'é a entrega'], [4, 'é o Fulano']], esperado: nada },
  ],
  'correção do nome': [
    { nome: '"não, meu nome é Vinícius Rufini"', falas: [[0, 'meu nome é Vinícius'], [3, 'não, meu nome é Vinícius Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: '"não, meu nome é Márcio"', falas: [[0, 'meu nome é Marcos'], [3, 'não, meu nome é Márcio']], esperado: so('Márcio'), nomes: ['Marcos', 'Márcio'] },
    { nome: 'nome solto corrigido por gatilho', falas: [[0, 'Ana Souza'], [3, 'não, me chamo Ana Paula Souza']], esperado: so('Ana Paula Souza'), nomes: ['Ana Souza', 'Ana Paula Souza'] },
    { nome: '"desculpa, o nome é João Souza"', falas: [[0, 'meu nome é João Silva'], [4, 'desculpa, o nome é João Souza']], esperado: so('João Souza'), nomes: ['João Silva', 'João Souza'] },
    { nome: 'correção depois do sobrenome', falas: [[0, 'meu nome é Vinícius'], [2, 'Rufini'], [5, 'não, meu nome é Pedro Lima']], esperado: so('Pedro Lima'), nomes: ['Vinícius', 'Vinícius Rufini', 'Pedro Lima'] },
    { nome: 'correção bem depois (fora da janela) também vale', falas: [[0, 'meu nome é Vinícius'], [60, 'não, meu nome é Vinícius Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
  ],
  'ruído que nunca vira nome': [
    { nome: 'saudações', falas: [[0, 'bom dia'], [2, 'boa tarde'], [4, 'oi'], [6, 'olá'], [8, 'tudo bem?']], esperado: nada },
    { nome: '"é entrega"', falas: [[0, 'é entrega']], esperado: nada },
    { nome: '"ifood pro 106"', falas: [[0, 'ifood pro 106']], esperado: nada },
    { nome: '"vim visitar o Marcos" (o morador não é o visitante)', falas: [[0, 'vim visitar o Marcos']], esperado: nada },
    { nome: '"vim visitar o Marcos Souza"', falas: [[0, 'vim visitar o Marcos Souza']], esperado: nada },
    { nome: '"pode abrir", "obrigado", "tá bom"', falas: [[0, 'pode abrir'], [2, 'obrigado'], [4, 'tá bom']], esperado: nada },
    { nome: '"sim", "não"', falas: [[0, 'sim'], [2, 'não']], esperado: nada },
    { nome: 'unidade: "bloco A", "apartamento 106", "seis"', falas: [[0, 'bloco A'], [2, 'apartamento 106'], [4, 'seis']], esperado: nada },
    { nome: 'eco do porteiro: "liberado", "anotado", "perfeito"', falas: [[0, 'liberado'], [2, 'anotado'], [4, 'perfeito']], esperado: nada },
    { nome: 'eco do porteiro: "qual é o sobrenome", "qual seu CPF"', falas: [[0, 'qual é o sobrenome'], [2, 'qual seu CPF']], esperado: nada },
    { nome: '"pra quem?" → "Marcos"', falas: [[0, 'pra quem?'], [2, 'Marcos']], esperado: nada },
    { nome: '"pra quem?" → "É o Marcos"', falas: [[0, 'pra quem?'], [2, 'É o Marcos']], esperado: nada },
    { nome: '"pra quem?" → "Marcos Souza"', falas: [[0, 'pra quem?'], [2, 'Marcos Souza']], esperado: nada },
    { nome: '"Jesus amado", "Glória a Deus", "Santos Dumont"', falas: [[0, 'Jesus amado'], [2, 'Glória a Deus'], [4, 'Santos Dumont']], esperado: nada },
    { nome: '"é o 106"', falas: [[0, 'é o 106']], esperado: nada },
    { nome: '"boa noite, é o entregador do iFood"', falas: [[0, 'boa noite, é o entregador do iFood']], esperado: nada },
    { nome: '"é o primo do Marcos"', falas: [[0, 'é o primo do Marcos']], esperado: nada },
    { nome: '"Bro Felipe" (transcrição ruim)', falas: [[0, 'Bro Felipe']], esperado: nada },
    { nome: 'marcas: "Shopee", "Correios", "Mercado Livre"', falas: [[0, 'Shopee'], [2, 'Correios'], [4, 'Mercado Livre']], esperado: nada },
    { nome: '"uber 99"', falas: [[0, 'uber 99']], esperado: nada },
    { nome: '"Maria Santíssima"', falas: [[0, 'Maria Santíssima']], esperado: nada },
    { nome: '"é o pessoal da obra"', falas: [[0, 'é o pessoal da obra']], esperado: nada },
  ],
  'sobrenome dito em frase (teste do dono 17/12)': [
    { nome: '"Meu sobrenome é Vilela Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'Meu sobrenome é Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: '"O meu sobrenome é Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'O meu sobrenome é Rufini.']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: '"Sobrenome é Vilela Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'Sobrenome é Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: '"O sobrenome é Vilela Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'O sobrenome é Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: '"É Vilela Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'É Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: '"É Rufini."', falas: [[0, 'Meu nome é Vinícius.'], [3, 'É Rufini.']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: '"Meu nome completo é Vinícius Vilela Rufini." sozinho', falas: [[0, 'Meu nome completo é Vinícius Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini') },
    { nome: 'nome e depois "Meu nome completo é..."', falas: [[0, 'Meu nome é Vinícius.'], [4, 'Meu nome completo é Vinícius Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: 'sobrenome repetido na mesma fala ("Vilela Rufini, Vilela Rufini.")', falas: [[0, 'Meu nome é Vinícius.'], [3, 'Vilela Rufini, Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius', 'Vinícius Vilela Rufini'] },
    { nome: 'prenome solto + "Meu sobrenome é..."', falas: [[0, 'Vinícius.'], [3, 'Meu sobrenome é Vilela Rufini.']], esperado: so('Vinícius Vilela Rufini') },
    { nome: '"meu sobrenome é" vale até 2 min (45 s)', falas: [[0, 'meu nome é Vinícius'], [45, 'meu sobrenome é Rufini']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: '"meu sobrenome é" depois de 2 min não entra', falas: [[0, 'meu nome é Vinícius'], [130, 'meu sobrenome é Rufini']], esperado: so('Vinícius') },
    { nome: 'sobrenome dito de novo não duplica ("Vinícius Vilela" + "Vilela Rufini")', falas: [[0, 'meu nome é Vinícius Vilela'], [3, 'meu sobrenome é Vilela Rufini']], esperado: so('Vinícius Vilela Rufini'), nomes: ['Vinícius Vilela', 'Vinícius Vilela Rufini'] },
    { nome: 'nome de 2 palavras + "meu sobrenome é Souza"', falas: [[0, 'meu nome é Ana Clara'], [3, 'meu sobrenome é Souza']], esperado: so('Ana Clara Souza'), nomes: ['Ana Clara', 'Ana Clara Souza'] },
    { nome: 'eco do porteiro: "qual é o seu sobrenome?"', falas: [[0, 'meu nome é Vinícius'], [2, 'qual é o seu sobrenome?']], esperado: so('Vinícius') },
    { nome: 'eco do porteiro: "o sobrenome é com dois L?"', falas: [[0, 'meu nome é Vinícius'], [2, 'o sobrenome é com dois L?']], esperado: so('Vinícius') },
    { nome: 'eco do porteiro: "e o sobrenome dele"', falas: [[0, 'meu nome é Vinícius'], [2, 'e o sobrenome dele']], esperado: so('Vinícius') },
    { nome: '"meu sobrenome é Rufini" sem nome nenhum', falas: [[0, 'meu sobrenome é Rufini']], esperado: nada },
  ],
  'ruído que nunca vira sobrenome': [
    { nome: '"pra quem?" → "Marcos" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'pra quem?'], [4, 'Marcos']], esperado: so('Vinícius') },
    { nome: '"liberado", "anotado", "perfeito" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'liberado'], [3, 'anotado'], [4, 'perfeito']], esperado: so('Vinícius') },
    { nome: '"seis" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'seis']], esperado: so('Vinícius') },
    { nome: '"bloco A" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'bloco A']], esperado: so('Vinícius') },
    { nome: '"ifood" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'ifood']], esperado: so('Vinícius') },
    { nome: '"obrigado", "tá bom" depois do nome', falas: [[0, 'meu nome é Vinícius'], [2, 'obrigado'], [3, 'tá bom']], esperado: so('Vinícius') },
    { nome: '"show de bola", "beleza", "valeu" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'show de bola'], [3, 'beleza'], [4, 'valeu']], esperado: so('Ana') },
    { nome: '"Mercado Livre" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'Mercado Livre']], esperado: so('Ana') },
    { nome: '"momentinho", "aguarde" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'momentinho'], [3, 'aguarde']], esperado: so('Ana') },
    { nome: '"prazer", "rapaz" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'prazer'], [3, 'rapaz']], esperado: so('Ana') },
    { nome: '"sim", "não" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'sim'], [3, 'não']], esperado: so('Ana') },
    { nome: '"certinho", "confere", "positivo" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'certinho'], [3, 'confere'], [4, 'positivo']], esperado: so('Ana') },
    { nome: '"cento e seis" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'cento e seis']], esperado: so('Ana') },
    { nome: '"nome completo?" depois do nome', falas: [[0, 'meu nome é Ana'], [2, 'nome completo?']], esperado: so('Ana') },
  ],
  CPF: [
    { nome: 'dígito a dígito em 1 fala', falas: [[0, `meu cpf é ${dig(CPF.B)}`]], esperado: so(null, CPF.B) },
    { nome: 'dígito a dígito em 2 falas', falas: [[0, dig('529982')], [3, dig('24725')]], esperado: so(null, CPF.B) },
    { nome: 'dígito a dígito em 3 falas', falas: [[0, dig('123')], [2, dig('456')], [4, dig('78909')]], esperado: so(null, CPF.C) },
    { nome: 'dígito a dígito em 4 falas', falas: [[0, dig('987')], [2, dig('654')], [4, dig('321')], [6, dig('00')]], esperado: so(null, CPF.D) },
    {
      nome: 'grupos por extenso numa fala',
      falas: [[0, 'cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete, trinta e cinco']],
      esperado: so(null, CPF.A),
    },
    {
      nome: 'grupos por extenso em 3 falas',
      falas: [[0, 'cento e onze, quatrocentos e quarenta e quatro'], [3, 'setecentos e setenta e sete'], [5, 'trinta e cinco']],
      esperado: so(null, CPF.A),
    },
    { nome: 'grupos com zero na frente em 2 falas', falas: [[0, 'trezentos e seis, zero sessenta e oito'], [3, 'zero trinta, vinte e cinco']], esperado: so(null, CPF.E) },
    { nome: 'grupos: "duzentos e quarenta e oito, zero treze, quinhentos e sessenta e nove, quinze"', falas: [[0, 'duzentos e quarenta e oito, zero treze, quinhentos e sessenta e nove, quinze']], esperado: so(null, CPF.I) },
    { nome: 'pontuação falada ("ponto", "traço")', falas: [[0, `${dig('529')} ponto ${dig('982')} ponto ${dig('247')} traço ${dig('25')}`]], esperado: so(null, CPF.B) },
    { nome: 'pontuação falada ("hífen")', falas: [[0, `${dig('123')} ponto ${dig('456')} ponto ${dig('789')} hífen ${dig('09')}`]], esperado: so(null, CPF.C) },
    { nome: 'algarismos com pontuação', falas: [[0, 'meu CPF é 529.982.247-25']], esperado: so(null, CPF.B) },
    { nome: 'algarismos em 2 falas', falas: [[0, '402 816'], [2, '560 10']], esperado: so(null, CPF.G) },
    { nome: 'algarismos pontuados em 2 falas', falas: [[0, 'meu cpf é 710.385'], [3, '246-44']], esperado: so(null, CPF.H) },
    { nome: 'dígitos soltos em algarismos', falas: [[0, '6 9 0 3 0 7 5 1 2 7 4']], esperado: so(null, CPF.O) },
    { nome: '"meia" = 6', falas: [[0, dig(CPF.M, true)]], esperado: so(null, CPF.M) },
    { nome: '"meia" = 6 em 2 falas', falas: [[0, dig('935160', true)], [2, dig('47216', true)]], esperado: so(null, CPF.J) },
    { nome: '"zero" no começo', falas: [[0, `meu cpf é ${dig(CPF.K, true)}`]], esperado: so(null, CPF.K) },
    { nome: '"zero" e "meia" em 2 falas', falas: [[0, dig('200901')], [2, dig('60339', true)]], esperado: so(null, CPF.L) },
    { nome: 'em 4 falas curtas com "meia"', falas: [[0, dig('37')], [2, dig('162', true)], [4, dig('590')], [6, dig('470')]], esperado: so(null, CPF.N) },
    { nome: 'CPF inválido numa fala (dígito verificador recusa)', falas: [[0, dig('52998224726')]], esperado: nada },
    {
      nome: 'CPF inválido em 3 falas',
      falas: [[0, 'cento e onze, quatrocentos e quarenta e quatro'], [2, 'setecentos e setenta e sete'], [4, 'trinta e seis']],
      esperado: nada,
    },
    {
      nome: 'inválido e depois ditado de novo certo',
      falas: [[0, dig('52998224726')], [4, 'não, é ' + dig('52998224725')]],
      esperado: so(null, CPF.B),
    },
    {
      nome: '"é o 106" antes do CPF em 3 falas',
      falas: [[0, 'é o 106'], [2, 'cento e onze, quatrocentos e quarenta e quatro'], [4, 'setecentos e setenta e sete'], [6, 'trinta e cinco']],
      esperado: so(null, CPF.A),
    },
    { nome: '"apartamento 106" e depois o CPF em 2 falas', falas: [[0, 'apartamento 106'], [2, `meu cpf é ${dig('529982')}`], [4, dig('24725')]], esperado: so(null, CPF.B) },
    { nome: 'mais de 45 s entre as partes não junta', falas: [[0, dig('529982')], [50, dig('24725')]], esperado: nada },
    { nome: 'mais de 45 s e depois ditado inteiro', falas: [[0, dig('529982')], [50, dig('24725')], [55, 'meu cpf é 529 982 247 25']], esperado: so(null, CPF.B) },
    { nome: '"cpf" dito de novo recomeça a conta', falas: [[0, 'dois dois'], [2, `meu cpf é ${dig('604213')}`], [4, dig('88048')]], esperado: so(null, CPF.F) },
    { nome: 'telefone e unidade não somam', falas: [[0, 'apartamento 106'], [2, 'meu telefone é 17 99660 8148']], esperado: nada },
    { nome: 'eco "anotado" no meio do CPF', falas: [[0, dig('529982')], [2, 'anotado'], [4, dig('24725')]], esperado: so(null, CPF.B) },
    { nome: '"pode abrir" depois do CPF', falas: [[0, `meu cpf é ${dig(CPF.B)}`], [3, 'pode abrir']], esperado: so(null, CPF.B) },
    { nome: 'o mesmo CPF dito duas vezes', falas: [[0, `meu cpf é ${dig(CPF.B)}`], [4, 'é 529.982.247-25']], esperado: so(null, CPF.B) },
  ],
  'CPF em partes com conversa no meio (teste do dono 17/12)': [
    { nome: 'metade, frase sem nada a ver, resto 20 s depois', falas: [[0, 'Meu CPF é 529.982.'], [8, 'Hoje está calor, né?'], [20, '247-25.']], esperado: so(null, CPF.B) },
    { nome: '"O resto do meu CPF é..." não recomeça', falas: [[0, 'Meu CPF é 529.982.'], [5, 'Hoje está calor, né?'], [10, 'O resto do meu CPF é 247-25.']], esperado: so(null, CPF.B) },
    { nome: '"O final do CPF é..." não recomeça', falas: [[0, 'Meu CPF é 529.982.'], [5, 'Hoje está calor, né?'], [10, 'O final do CPF é 24725.']], esperado: so(null, CPF.B) },
    { nome: '"E o restante é..."', falas: [[0, 'Meu CPF é 529.982.'], [5, 'Hoje está calor, né?'], [10, 'E o restante é 247-25.']], esperado: so(null, CPF.B) },
    { nome: '"Completando, ..."', falas: [[0, 'Meu CPF é 529.982.'], [5, 'Hoje está calor, né?'], [10, 'Completando, 247-25.']], esperado: so(null, CPF.B) },
    { nome: '"Os últimos são..."', falas: [[0, 'Meu CPF é 529 982'], [5, 'Espera aí.'], [10, 'Os últimos são 247 25.']], esperado: so(null, CPF.B) },
    { nome: '"cento e seis" solto no meio não estraga', falas: [[0, 'Meu CPF é 529.982.'], [5, 'cento e seis'], [10, '247-25.']], esperado: so(null, CPF.B) },
    { nome: 'por extenso com frase no meio', falas: [[0, `meu cpf é ${dig('529982')}`], [6, 'tô vindo do trabalho'], [14, dig('24725')]], esperado: so(null, CPF.B) },
    { nome: 'metade e o resto 50 s depois não junta', falas: [[0, 'Meu CPF é 529.982.'], [25, 'Hoje está calor, né?'], [50, '247-25.']], esperado: nada },
    { nome: '"meu CPF é" com dígitos novos ainda recomeça', falas: [[0, dig('604')], [3, 'meu cpf é 529.982'], [6, '247-25']], esperado: so(null, CPF.B) },
  ],
  'rede: reenvio, POST perdido e fora de ordem': [
    { nome: 'reenvio duplicado da 1ª parte do CPF', falas: [[0, dig('529982'), 'repetida'], [3, dig('24725')]], esperado: so(null, CPF.B) },
    {
      nome: 'reenvio duplicado de cada parte do CPF',
      falas: [[0, 'cento e onze, quatrocentos e quarenta e quatro', 'repetida'], [2, 'setecentos e setenta e sete', 'repetida'], [4, 'trinta e cinco', 'repetida']],
      esperado: so(null, CPF.A),
    },
    {
      nome: 'falas fora de ordem (a 3ª parte chega antes da 2ª)',
      falas: [[0, 'bom dia'], [2, 'cento e onze, quatrocentos e quarenta e quatro'], [4, 'setecentos e setenta e sete', 'atrasada'], [6, 'trinta e cinco']],
      esperado: so(null, CPF.A),
    },
    { nome: 'POST perdido no meio do CPF', falas: [[0, dig('123')], [2, dig('456'), 'perdida'], [4, dig('78909')]], esperado: so(null, CPF.C) },
    { nome: 'sobrenome fora de ordem', falas: [[0, 'meu nome é Vinícius'], [2, 'Rufini', 'atrasada'], [4, 'bom dia']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'sobrenome reenviado', falas: [[0, 'meu nome é Vinícius'], [2, 'Rufini', 'repetida']], esperado: so('Vinícius Rufini'), nomes: ['Vinícius', 'Vinícius Rufini'] },
    { nome: 'POST do nome perdido', falas: [[0, 'bom dia'], [2, 'meu nome é Thaís Souza', 'perdida'], [4, 'pode abrir']], esperado: so('Thaís Souza') },
    {
      nome: 'primeiros POSTs perdidos: o primeiro trecho traz tudo',
      falas: [[0, 'meu nome é Vinícius', 'perdida'], [2, 'Rufini', 'perdida'], [4, `meu cpf é ${dig(CPF.B)}`]],
      esperado: so('Vinícius Rufini', CPF.B),
    },
    {
      nome: 'reenvio de tudo duas vezes, nome e CPF',
      falas: [[0, 'meu nome é Ana Clara', 'repetida'], [2, dig('145209'), 'repetida'], [4, dig('63842', true), 'repetida']],
      esperado: so('Ana Clara', CPF.P),
    },
    {
      nome: 'dois POSTs perdidos seguidos no meio do CPF em 4 falas',
      falas: [[0, dig('987')], [2, dig('654'), 'perdida'], [4, dig('321'), 'perdida'], [6, dig('00')]],
      esperado: so(null, CPF.D),
    },
  ],
  'conversas do dia a dia': [
    {
      nome: 'entrega: boa noite, iFood pro 106, nome e sobrenome',
      falas: [[0, 'boa noite'], [2, 'é entrega do iFood'], [4, 'pro 106'], [6, 'meu nome é Carlos'], [8, 'Souza']],
      esperado: so('Carlos Souza'),
      nomes: ['Carlos', 'Carlos Souza'],
    },
    {
      nome: 'prestador: profissão, nome e CPF ditado',
      falas: [[0, 'sou o eletricista'], [3, 'meu nome é Roberto Lima'], [6, `cpf ${dig(CPF.C)}`]],
      esperado: so('Roberto Lima', CPF.C),
    },
    {
      nome: 'visita: morador, nome, sobrenome, pergunta do CPF e CPF',
      falas: [[0, 'oi, vim visitar a Ana do 32'], [3, 'meu nome é Juliana'], [5, 'Mendes'], [7, 'qual seu CPF'], [10, dig(CPF.N, true)]],
      esperado: so('Juliana Mendes', CPF.N),
      nomes: ['Juliana', 'Juliana Mendes'],
    },
    {
      nome: 'visita com "pra quem?" no meio',
      falas: [[0, 'boa tarde'], [2, 'meu nome é Thaís'], [4, 'pra quem?'], [6, 'Marcos'], [8, 'do 106']],
      esperado: so('Thaís'),
    },
    {
      nome: 'nome sem gatilho e CPF em grupos',
      falas: [[0, 'Maria de Fátima'], [3, 'meu cpf é cento e onze, quatrocentos e quarenta e quatro'], [5, 'setecentos e setenta e sete, trinta e cinco']],
      esperado: so('Maria de Fátima', CPF.A),
    },
    {
      nome: 'porteiro confirma tudo em eco',
      falas: [[0, 'meu nome é Vinícius'], [2, 'Vinícius'], [3, 'Rufini'], [5, 'perfeito'], [7, `cpf ${dig(CPF.B)}`], [9, 'anotado'], [11, 'liberado']],
      esperado: so('Vinícius Rufini', CPF.B),
      nomes: ['Vinícius', 'Vinícius Rufini'],
    },
    {
      nome: 'entregador com nome composto sem gatilho e CPF por algarismos',
      falas: [[0, 'Mercado Livre'], [2, 'João Pedro dos Santos'], [4, '248.013.569-15'], [6, 'obrigado']],
      esperado: so('João Pedro dos Santos', CPF.I),
    },
    {
      nome: 'diarista: correção do nome e CPF em 2 falas com "meia"',
      falas: [[0, 'sou a diarista'], [2, 'meu nome é Conceição'], [4, 'não, meu nome é Conceição Aparecida'], [6, dig('860413', true)], [8, dig('29886', true)]],
      esperado: so('Conceição Aparecida', CPF.M),
      nomes: ['Conceição', 'Conceição Aparecida'],
    },
    {
      nome: 'visita com saudações, "tudo bem" e o nome dito duas vezes',
      falas: [[0, 'oi'], [1, 'tudo bem?'], [3, 'é o Luiz Henrique'], [6, 'Luiz Henrique'], [8, 'pode abrir']],
      esperado: so('Luiz Henrique'),
    },
    {
      nome: 'nome com sufixo e CPF ditado com "ponto" em 2 falas',
      falas: [[0, 'meu nome é José da Silva Filho'], [3, `${dig('306')} ponto ${dig('068')}`], [5, `ponto ${dig('030')} traço ${dig('25')}`]],
      esperado: so('José da Silva Filho', CPF.E),
    },
  ],
};

/** Monta as entregas (POSTs) como o serviço de voz manda: janela das últimas 3 falas, com as operações de rede. */
function entregas(falas: Fala[]): { t: number; janela: string }[] {
  const posts: { t: number; janela: string; op?: Op }[] = falas.map(([t, , op], i) => ({
    t,
    op,
    janela: falas
      .slice(Math.max(0, i - 2), i + 1)
      .map((f) => f[1])
      .join('\n'),
  }));
  const saida: { t: number; janela: string }[] = [];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    if (p.op === 'perdida') continue;
    if (p.op === 'atrasada' && i + 1 < posts.length) {
      const seguinte = posts[i + 1];
      saida.push({ t: seguinte.t, janela: seguinte.janela }, { t: seguinte.t, janela: p.janela });
      i++;
      continue;
    }
    saida.push({ t: p.t, janela: p.janela });
    if (p.op === 'repetida') saida.push({ t: p.t, janela: p.janela });
  }
  return saida;
}

async function rodar(c: Cenario): Promise<{ nome: string | null; cpf: string | null; nomes: string[]; cpfs: string[] }> {
  const chamada = {
    id: 9,
    id_condominio: 1,
    tipo: 'facial_portaria',
    estado: 'atendida',
    atendida_por_tipo: 'portaria',
    atendida_por_id: 3,
    condominio: { central_contratada: 1, ia_portao_ativa: 1 },
  };
  const nucleo = { carregar: jest.fn(async () => chamada), estadoComp: new EstadoCompartilhado(null) };
  const rt = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
  const s = new InterfoneEscutaService(nucleo as any, rt as any);
  let agora = 0;
  s.agora = () => agora;
  await s.inicio(9);
  for (const e of entregas(c.falas)) {
    agora = 50_000_000 + e.t * 1_000;
    await s.trecho(9, e.janela);
  }
  const r = { nome: null as string | null, cpf: null as string | null, nomes: [] as string[], cpfs: [] as string[] };
  for (const [, evento, dados] of rt.emitirPorteiro.mock.calls) {
    if (evento !== 'interfone:sugestao') continue;
    if (dados.nome) {
      r.nome = dados.nome;
      r.nomes.push(dados.nome);
    }
    if (dados.cpf) {
      r.cpf = dados.cpf;
      r.cpfs.push(dados.cpf);
    }
  }
  return r;
}

/** O esperado completo de um cenário: o final e as sequências (as dadas ou só o final). */
function esperadoCompleto(c: Cenario) {
  return {
    ...c.esperado,
    nomes: c.nomes ?? (c.esperado.nome ? [c.esperado.nome] : []),
    cpfs: c.cpfs ?? (c.esperado.cpf ? [c.esperado.cpf] : []),
  };
}

const resultados: { grupo: string; nome: string; certo: boolean; obtido?: string }[] = [];
let espias: jest.SpyInstance[] = [];
beforeAll(() => {
  process.env['IA_PORTAO_CONDOMINIOS'] = '1';
  espias = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined));
});
afterAll(() => {
  for (const e of espias) e.mockRestore();
  const certos = resultados.filter((r) => r.certo).length;
  const errados = resultados.filter((r) => !r.certo).map((r) => `  - ${r.grupo}: ${r.nome} (obtido ${r.obtido})`);
  // Taxa de acerto da bateria (os cenários também aparecem um a um no relatório do jest).
  process.stdout.write(`\nBateria da escuta do porteiro: ${certos}/${resultados.length} cenários certos.\n${errados.join('\n')}${errados.length ? '\n' : ''}`);
});

describe('bateria da escuta do porteiro (17/12)', () => {
  it(`tem pelo menos 100 cenários`, () => {
    expect(Object.values(CENARIOS).flat().length).toBeGreaterThanOrEqual(100);
  });

  for (const [grupo, cenarios] of Object.entries(CENARIOS)) {
    describe(grupo, () => {
      for (const c of cenarios) {
        const fim = `nome=${c.esperado.nome ?? '∅'} cpf=${c.esperado.cpf ? 'ok' : '∅'}`;
        it(`${c.nome} → ${fim}`, async () => {
          const obtido = await rodar(c);
          const esperado = esperadoCompleto(c);
          const certo = JSON.stringify(obtido) === JSON.stringify(esperado);
          resultados.push({ grupo, nome: c.nome, certo, obtido: `nomes=${JSON.stringify(obtido.nomes)} cpfs=${obtido.cpfs.length}` });
          expect(obtido).toEqual(esperado);
        });
      }
    });
  }
});
