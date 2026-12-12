// N7 (10/12): leitura determinística da soletração do nome do visitante (src/ia/soletracao.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerSoletracao, formaDaJanela, trocarPelaSoletracao, chaveVariante, limiar } from '../src/ia/soletracao.js';

const palavra = (f) => lerSoletracao(f)?.palavra ?? null;

test('nomes das letras, maiúsculas ou minúsculas, com ou sem vírgula', () => {
  assert.equal(palavra('É, R, I, C, A.'), 'erica');
  assert.equal(palavra('é, erre, i, cê, a'), 'erica');
  assert.equal(palavra('cá, a, i, quê, u, é'), 'kaique');
  assert.equal(palavra('k a i q u e'), 'kaique');
  assert.equal(palavra('jota, agá, o, ene, a, tê, a, ene'), 'jhonatan');
  assert.equal(palavra('dáblio, é, ele, ele, i, ene, gê, tê, ó, ene'), 'wellington');
  assert.equal(palavra('Dáblio, E, S, L, E, ípsilon.'), 'wesley');
  assert.equal(palavra('t, a, i grego, s'), 'tays');
});

test('marcas: "dois F", "B de bola", acento, apóstrofo e hífen', () => {
  assert.equal(palavra('R, U, dois F, I, N, I'), 'ruffini');
  assert.equal(palavra('B de bola, R de rato, U, N, A'), 'bruna');
  assert.equal(palavra('D, apóstrofo, A com acento, V, I, L, A'), "d'ávila");
  assert.equal(palavra('a n a hífen p a u l a'), 'ana-paula');
  assert.equal(palavra('t, a, i com acento, s'), 'taís');
  assert.equal(palavra('c cedilha, a, i, o'), 'çaio');
});

test('pausas e turnos picados: "J... O... S... É." e a janela com várias falas', () => {
  assert.equal(palavra('J... O... S... É.'), 'jose');
  assert.equal(palavra(['J...', 'O...', 'S...', 'É.']), 'jose');
  // O "é" solto é o nome da letra E, não acento.
  assert.doesNotMatch(palavra('J... O... S... É.'), /é/);
});

test('formatos reais do Nova Sonic (sintético 10/12): palavra dita no meio separa as soletradas', () => {
  const r = lerSoletracao(['a b d a dois l', 'a sarkis s a r k i s']);
  assert.deepEqual(r.palavras.map((p) => p.palavra), ['abdalla', 'sarkis']);
  assert.deepEqual(lerSoletracao(['guimarães g h i r', 'juvan r d i dois l e']).palavras.map((p) => p.palavra), ['ghir', 'rdille']);
  assert.equal(palavra('v i r t u n'), 'virtun');
  assert.equal(palavra('k h u u r y'), 'khuury');
  assert.equal(palavra('l d tudo junto'), null, 'duas letras só');
  // "com dois F" é descrição; o "é" logo depois de uma palavra da mesma fala é o verbo.
  assert.equal(palavra('não é com dois f, é r u f f i n i'), 'ruffini');
  // ...menos quando a palavra de antes é a própria soletrada.
  assert.equal(palavra('erica, é, r, i, c, a'), 'erica');
});

test('negativos: unidade, número, sim/não e frase comum não são soletração', () => {
  for (const f of ['bloco a cento e seis', 'cinco três quatro', 'não, é érica', 'é para o bloco A', 'sim, pode', 'Isso mesmo.', '', 'Bloco A, cento e seis.', 'meu nome é Vinícius Vilela']) {
    assert.equal(lerSoletracao(f), null, f);
  }
});

test('formaDaJanela: mede o formato sem o nome (letra → x, nomes de letra → N, menos agá/cá/dáblio/ípsilon)', () => {
  const f = formaDaJanela(['guimarães g h i r', 'jota agá o ene dois l', 'B de bola, cinco']);
  assert.equal(f, '[palavra] x x x x | N aga x N dois x | x de [palavra] [palavra]');
  for (const nome of ['guimar', 'bola', 'jota', 'ene']) assert.doesNotMatch(f, new RegExp(nome));
});

test('troca: a palavra mais próxima vira a soletrada (grafia que soa igual)', () => {
  const t = (nome, fala, o) => trocarPelaSoletracao(nome, lerSoletracao(fala).palavras, o);
  assert.equal(t('Caique Ferreira', 'K, A, I, Q, U, E.').nome, 'Kaique Ferreira');
  assert.equal(t('Jonathan Silva', 'jota, agá, o, ene, a, tê, a, ene').nome, 'Jhonatan Silva');
  assert.equal(t('Vinícius Vilela Rufini', 'R, U, dois F, I, N, I').nome, 'Vinícius Vilela Ruffini');
  assert.equal(t('Ana Davila', 'D, apóstrofo, A com acento, V, I, L, A').nome, "Ana D'Ávila");
  assert.equal(t('Mica Vilela', 'é, erre, i, cê, a').nome, 'Erica Vilela');
  assert.equal(t('Jorge Abdala Sarquis', ['a b d a dois l', 'a sarkis s a r k i s']).nome, 'Jorge Abdalla Sarkis');
  // Mesmas letras: o acento do argumento fica ("J... O... S... É." com José).
  const jose = t('José Ferreira', 'J... O... S... É.');
  assert.equal(jose.nome, 'José Ferreira');
  assert.deepEqual(jose.trocas, []);
  assert.deepEqual(jose.soletradas, [0]);
  // O resultado registra só posição, distância e letras.
  assert.deepEqual(t('Caique Ferreira', 'k a i q u e').trocas, [{ posicao: 0, distancia: 1, letras: 6 }]);
});

test('troca: não mexe sem palavra próxima, com empate, só com vogal e/i o/u diferente, nem num nome conhecido', () => {
  const t = (nome, fala, o) => trocarPelaSoletracao(nome, lerSoletracao(fala).palavras, o);
  const longe = t('Paula Ghirjuvanrdille', ['guimarães g h i r', 'juvan r d i dois l e']);
  assert.equal(longe.nome, 'Paula Ghirjuvanrdille');
  assert.ok(longe.recusas.every((r) => r.motivo === 'longe'));
  // O reconhecimento ouve Ó como "u" e É como "i" nas letras soltas: a IA ouviu a palavra inteira.
  assert.equal(t('Mariana Khoury', 'k h u u r y').nome, 'Mariana Khoury');
  assert.equal(t('Verton Faria Lobato', 'v i r t u n').recusas[0].motivo, 'so_vogais');
  assert.equal(t('Éverton Faria Lobato', 'v i r t u n').nome, 'Éverton Faria Lobato');
  // Empate: duas palavras à mesma distância.
  const empate = t('Luana Luane', 'l u a n i');
  assert.equal(empate.nome, 'Luana Luane');
  assert.equal(empate.recusas[0].motivo, 'empate');
  // Nome conhecido não vira grafia desconhecida que soa diferente.
  const conhecido = trocarPelaSoletracao('Marcos Silva', [{ palavra: 'marcus' }], { conhecido: (p) => p.toLowerCase() === 'marcos' });
  assert.equal(conhecido.nome, 'Marcos Silva');
  // Partícula nunca é alvo.
  assert.equal(t('Ana de Souza', 'd, a, s').nome, 'Ana de Souza');
});

test('troca: com as posições da conferência do nome, só elas mudam', () => {
  const pal = lerSoletracao('M A R I A N E').palavras;
  // Sem alvo, a mais próxima (Mariane já é igual: nada muda).
  assert.equal(trocarPelaSoletracao('Mariana Mariane', pal).nome, 'Mariana Mariane');
  // Com o alvo na posição 0, só ela pode mudar.
  assert.equal(trocarPelaSoletracao('Mariana Mariane', pal, { indices: [0] }).nome, 'Mariane Mariane');
  // Alvo fora do nome: nada.
  assert.equal(trocarPelaSoletracao('Ana Lima', pal, { indices: [5] }).nome, 'Ana Lima');
});

test('chave de variante e limiar', () => {
  assert.equal(chaveVariante('Jhonatan'), chaveVariante('Jonathan'));
  assert.equal(chaveVariante('Kaique'), chaveVariante('Caique'));
  assert.equal(chaveVariante('Wellington'), chaveVariante('Uelinton'));
  assert.equal(chaveVariante('Hellen'), chaveVariante('Elen'));
  assert.notEqual(chaveVariante('Ferreira'), chaveVariante('Pereira'));
  assert.equal(limiar(3), 2);
  assert.equal(limiar(7), 3);
});

// Revisão cética N5+N7 (10/12)
test('revisão: o "e" depois de uma palavra pode ser a letra E — a grafia com ele fica de alternativa', () => {
  const r = lerSoletracao('sobrenome e s t e v e s');
  assert.equal(r.palavra, 'steves');
  assert.equal(trocarPelaSoletracao('Ana Estevens', r.palavras).nome, 'Ana Esteves');
  // O verbo continua: "não é com dois f, é r u f f i n i" → Ruffini.
  assert.equal(trocarPelaSoletracao('Vinícius Rufini', lerSoletracao('não é com dois f, é r u f f i n i').palavras).nome, 'Vinícius Ruffini');
});

test('revisão: "e o sobrenome…" no começo da fala seguinte não gruda na palavra soletrada antes', () => {
  const r = lerSoletracao(['m a r i a n a', 'e o sobrenome s o u s a']);
  assert.equal(trocarPelaSoletracao('Mariana Souza', r.palavras).nome, 'Mariana Sousa');
  assert.equal(trocarPelaSoletracao('Marianna Souza', r.palavras).nome, 'Mariana Sousa');
  // ...e a letra que de fato continua na fala seguinte ("a b d a dois l" + "a sarkis…") fica.
  assert.equal(trocarPelaSoletracao('Jorge Abdala Sarquis', lerSoletracao(['a b d a dois l', 'a sarkis s a r k i s']).palavras).nome, 'Jorge Abdalla Sarkis');
});

test('revisão: "com til no A" põe o til no A, não na última letra', () => {
  assert.equal(palavra('j o a o com til no a'), 'joão');
  assert.equal(palavra('s i m o e s, til no o'), 'simões');
  assert.equal(trocarPelaSoletracao('Joao Silva', lerSoletracao('j o a o com til no a').palavras).nome, 'João Silva');
});

// ------------------------------------------------------------------ desencontros (12/12)
// fala-humana#9 / nome#6: o "é" de enchimento no começo da fala, a pausa no meio ("peraí", "deixa eu
// ver") e o acento copiado pela posição estragavam o nome que o modelo já tinha certo.
const troca = (nome, fala) => trocarPelaSoletracao(nome, lerSoletracao(fala).palavras).nome;

test('desencontros: o "é" do começo da fala decide pelo dicionário (enchimento ou a letra E)', () => {
  assert.equal(troca('Mariana Khuury', 'é k h u u r y'), 'Mariana Khuury');
  assert.equal(troca('Ana Rufini', 'É, R, U, dois F, I, N, I.'), 'Ana Ruffini');
  assert.equal(troca('Ana Ruffini', 'É, R, U, dois F, I, N, I.'), 'Ana Ruffini');
  assert.equal(troca('Nícius Souza', ['é', 'v i n i c i u s']), 'Vinícius Souza');
  assert.equal(troca('Caique Ferreira', 'é... k a i q u e'), 'Kaique Ferreira');
  assert.equal(troca('Vinícius Lela', 'É V, I, L, E, L, A'), 'Vinícius Vilela');
  // o E de verdade continua: Érica, Éverton, Edson, Elisa, Eduardo, Elaine
  assert.equal(troca('Mica Vilela', 'é, erre, i, cê, a'), 'Erica Vilela');
  assert.equal(troca('Elton Faria', 'É, V, E, R, T, O, N'), 'Everton Faria');
  assert.equal(troca('Dson Lima', 'é, d, s, o, n'), 'Edson Lima');
  assert.equal(troca('Lisa Lima', 'É, L, I, S, A'), 'Elisa Lima');
  assert.equal(troca('Duardo Lima', 'e d u a r d o'), 'Eduardo Lima');
  assert.equal(troca('Laine Lima', 'e l a i n e'), 'Elaine Lima');
});

test('desencontros: pausa no meio ("peraí", "espera aí", "deixa eu ver") não parte a palavra', () => {
  for (const f of ['V, I, N... peraí... I, C, I, U, S.', 'v i n i... deixa eu ver... c i u s', 'V, I, N... espera aí, I, C, I, U, S.']) {
    const r = lerSoletracao(f);
    assert.equal(r.palavras.length, 1, f);
    assert.equal(r.palavra, 'vinicius', f);
    assert.equal(troca('Nícius Souza', f), 'Vinícius Souza', f);
  }
  // a palavra dita antes com "se escreve" no meio
  assert.equal(palavra('Souza, se escreve S, O, U, Z, A'), 'souza');
});

test('desencontros: o acento do argumento vai pelo alinhamento das letras, não pela posição', () => {
  assert.equal(troca('Nícius Souza', 'v i n i c i u s'), 'Vinícius Souza');
  assert.equal(troca('Taís Lima', 't h a i s'), 'Thaís Lima');
  assert.equal(troca('Raísa Lima', 'r a i s s a'), 'Raíssa Lima');
  // sem mudança onde a posição já batia
  assert.equal(troca('José Ferreira', 'J... O... S... É.'), 'José Ferreira');
});
