import { MAX_TOKENS_NOMES, tokensDeNomes } from './nomes-conhecidos';

/**
 * Tokens de nome do condomínio para o detector de língua do serviço de voz (rota interna ia/nomes):
 * só palavras soltas, minúsculas e sem acento, ordenadas e sem repetição — nada que ligue um nome a
 * uma pessoa ou unidade.
 */
describe('tokensDeNomes', () => {
  it('quebra em palavras, tira acento e caixa, ordena e tira repetidas', () => {
    expect(tokensDeNomes(['Pedro Dias', 'Rafael Del Nero', 'Hiro YAMAMOTO', 'Ana Schmidt', 'pedro  dias', 'João D’Ávila'])).toEqual([
      'ana', 'avila', 'del', 'dias', 'hiro', 'joao', 'nero', 'pedro', 'rafael', 'schmidt', 'yamamoto',
    ]);
  });

  it('ignora o que não é texto, letras soltas, números e palavras longas demais', () => {
    expect(tokensDeNomes([null, undefined, 3, { nome: 'x' }, '', 'J. R. Souza 2º', 'a'.repeat(31) + ' Lima'])).toEqual(['lima', 'souza']);
  });

  it('respeita o teto de tokens', () => {
    const nomes = Array.from({ length: 50 }, (_, i) => `Nome${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    expect(tokensDeNomes(nomes, 10)).toHaveLength(10);
    expect(MAX_TOKENS_NOMES).toBeGreaterThanOrEqual(1000);
  });
});
