import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letrasSoletradas, palavrasSuspeitas, orientacaoSoletrar } from '../src/ia/nome-suspeito.js';

const marcas = (nome) => palavrasSuspeitas(nome).map((s) => `${s.palavra}:${s.motivo}`);

test('nomes de produção com o começo cortado saem suspeitos (chamadas 41, 42, 45, 47, 55, 58, 78)', () => {
  assert.deepEqual(marcas('nícius vilela'), ['nicius:cortada']);
  assert.deepEqual(marcas('inícius vilela'), ['inicius:cortada']);
  assert.deepEqual(marcas('nisio villela'), ['nisio:cortada']);
  assert.deepEqual(marcas('isso, vilela'), ['isso:nao_nome']);
  assert.deepEqual(marcas('Vinícius Ela'), ['ela:nao_nome']);
  assert.deepEqual(marcas('Mica Vilela'), ['mica:desconhecida']);
  assert.deepEqual(marcas('Vinícius de Lézbo Fini'), ['lezbo:desconhecida', 'fini:cortada']);
  assert.deepEqual(marcas('Árcio Almeida Prado'), ['arcio:cortada']);
});

test('nomes comuns, compostos, com partícula e de imigração não saem suspeitos', () => {
  for (const nome of [
    'Vinícius Vilela', 'Érica Vilela', 'Erika Vilela', 'Caio Jorge Garcia', 'Jorge García', 'Alec Júnior',
    'Maria das Graças Silva', 'José Carlos da Silva Júnior', 'Ana Paula Ribeiro', 'Rafael Del Nero',
    'Hiro Yamamoto', 'Hans Schmidt', 'Thaís Souza', 'Kaique Oliveira', 'Jhonatan Santos', 'Uelinton Souza',
    'Pedro Dias', 'Lucía Fernández', 'Raoni Kayapó', 'Luiz Fernando Costa', 'Ana Clara D Ávila',
  ]) assert.deepEqual(marcas(nome), [], nome);
});

test('nome raro de verdade sai como desconhecido (soletrar uma vez; nunca recusar)', () => {
  assert.deepEqual(marcas('Vinícius Vilela Ruffini'), ['ruffini:desconhecida']);
  assert.deepEqual(marcas('Oluwaseun Adebayo'), ['oluwaseun:desconhecida', 'adebayo:desconhecida']);
});

test('letra solta é suspeita; vazio não tem suspeita', () => {
  assert.deepEqual(marcas('Carlos V'), ['v:curta']);
  assert.deepEqual(marcas(''), []);
  assert.deepEqual(marcas(null), []);
});

test('orientação: começo cortado pede de novo com "meu nome é"; nome raro pede soletrar a palavra', () => {
  const cortado = orientacaoSoletrar('Nícius Vilela', palavrasSuspeitas('Nícius Vilela'));
  assert.match(cortado, /meu nome é/);
  assert.doesNotMatch(cortado, /Nícius|Vinícius/, 'não repete a palavra errada nem sugere nomes');
  const raro = orientacaoSoletrar('Vinícius Vilela Ruffini', palavrasSuspeitas('Vinícius Vilela Ruffini'));
  assert.match(raro, /soletrar a palavra "Ruffini"/);
  // Integração (12/12, nome#6): a palavra dita antes das letras absorve o corte do meio-duplex.
  assert.match(raro, /dizer e depois soletrar a palavra "Ruffini"/);
});

test('orientação cita o trecho do nome como a IA escreveu, mesmo com hífen, apóstrofo e parênteses (revisão 10/12)', () => {
  const o1 = orientacaoSoletrar('Ana-Lúcia Kowalczyk Silva', palavrasSuspeitas('Ana-Lúcia Kowalczyk Silva'));
  assert.match(o1, /"Kowalczyk"/);
  assert.doesNotMatch(o1, /"Silva"/);
  const nome = "João D'Ávila Rufinni";
  assert.match(orientacaoSoletrar(nome, palavrasSuspeitas(nome)), /"Rufinni"/);
  const p = 'Carlos (Wojciechowski) Mendes';
  assert.match(orientacaoSoletrar(p, palavrasSuspeitas(p)), /"Wojciechowski"/);
});

// Pedido do dono (10/12): sobrenomes estrangeiros.
test('sobrenome estrangeiro bem escrito é conhecido (não pede soletrar)', () => {
  for (const nome of [
    'Rafael Haddad Nassif', 'Michel Temer', 'Simone Tebet', 'Tasso Jereissati', 'Mariana Khoury', 'Ana Abi Chedid',
    'Lucas Bianchi Giordano', 'Fernanda Esposito', 'Paulo Casagrande', 'Bruno Ricci Mancini',
    'Pedro Smith', 'Juliana Johnson Wright', 'Thiago Williams', 'Ana Mcdonald', 'Carla Mitchell',
  ]) assert.deepEqual(marcas(nome), [], nome);
});

test('sobrenome estrangeiro ouvido à brasileira vira "estrangeira" com a grafia provável', () => {
  const sug = (nome) => palavrasSuspeitas(nome).map((s) => `${s.palavra}:${s.motivo}${s.sugestao ? `>${s.sugestao.canonica}/${s.sugestao.origem}` : ''}`);
  assert.deepEqual(sug('Rafael Hadade'), ['hadade:estrangeira>haddad/arabe']);
  assert.deepEqual(sug('Rafael Radade Nacife'), ['radade:estrangeira>haddad/arabe', 'nacife:estrangeira>nassif/arabe']);
  assert.deepEqual(sug('Ana Bianqui'), ['bianqui:estrangeira>bianchi/italiano']);
  assert.deepEqual(sug('Pedro Esmite'), ['esmite:estrangeira>smith/anglo']);
  assert.deepEqual(sug('Juliana Djonson Raite'), ['djonson:estrangeira>johnson/anglo', 'raite:estrangeira>wright/anglo']);
  // Primeiro nome não procura sugestão (o repertório é de sobrenomes); sem família única, segue desconhecida.
  assert.deepEqual(sug('Esmite Souza'), ['esmite:desconhecida']);
  assert.deepEqual(sug('Carla Rosse'), ['rosse:desconhecida']);
  assert.deepEqual(sug('Vinícius Vilela Ruffini'), ['ruffini:desconhecida']);
});

test('orientação do estrangeiro: confirmar a grafia soletrando, sem soletração aberta', () => {
  const o = orientacaoSoletrar('Rafael Hadade', palavrasSuspeitas('Rafael Hadade'));
  assert.match(o, /"O seu sobrenome se escreve H, A, D, D, A, D\?"/);
  assert.match(o, /escreva Haddad no nome e chame a mesma ferramenta de novo/);
  assert.match(o, /Se ela disser que não, peça para soletrar/);
  assert.doesNotMatch(o, /começando com meu nome é/);
  const dois = orientacaoSoletrar('Juliana Djonson Raite', palavrasSuspeitas('Juliana Djonson Raite'));
  assert.match(dois, /"Os seus sobrenomes se escrevem J, O, H, N, S, O, N e W, R, I, G, H, T\?"/);
  // Estrangeira + rara: confirma uma e pede para soletrar a outra, na mesma pergunta.
  const misto = orientacaoSoletrar('Rafael Hadade Rufinni', palavrasSuspeitas('Rafael Hadade Rufinni'));
  assert.match(misto, /H, A, D, D, A, D/);
  assert.match(misto, /soletrar a palavra "Rufinni"/);
  // Começo cortado manda: repetir o nome, sem sugestão nenhuma.
  const cortado = orientacaoSoletrar('Nícius Hadade', palavrasSuspeitas('Nícius Hadade'));
  assert.match(cortado, /meu nome é/);
  assert.doesNotMatch(cortado, /Haddad|H, A, D/);
  assert.equal(letrasSoletradas('mcdonald'), 'M, C, D, O, N, A, L, D');
});

test('revisão N5 (10/12): duas palavras para soletrar — uma de cada vez, como o prompt (uma palavra por pedido)', () => {
  const nome = 'Ana Kowalczyk Wojciechowsky';
  const o = orientacaoSoletrar(nome, palavrasSuspeitas(nome));
  assert.match(o, /as palavras "Kowalczyk" e "Wojciechowsky" do nome, uma de cada vez, letra por letra/);
  assert.match(orientacaoSoletrar('Vinícius Vilela Rufinni', palavrasSuspeitas('Vinícius Vilela Rufinni')), /soletrar a palavra "Rufinni" do nome, letra por letra/);
});
