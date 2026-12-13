// Nome que a IA anotou e que provavelmente foi mal ouvido (análise de 10/12: 40 chamadas reais).
// O meio-duplex e o áudio de 8 kHz cortam o começo do nome de quem responde logo depois da pergunta
// ("nícius", "inícius", "nisio" por Vinícius; "Mica" por Érica; "ela"/"lela" por Vilela), e a
// confirmação falada não pega ("certo" para "Vinícius de Lézbo Fini"). Esta função só aponta as
// palavras fora do dicionário IBGE+TSE (dados/nomes-brasil.json); quem decide é o agente: pedir
// para soletrar a palavra, uma vez. Nome raro de verdade (Rufini, Oluwaseun) também sai marcado —
// soletrar é o certo para gravar a grafia — e nunca é recusado.
// Pedido do dono (10/12): sobrenomes estrangeiros (árabes, italianos, americanos). Os canônicos do
// repertório (dados/sobrenomes-estrangeiros.json) contam como conhecidos ("Haddad" bem escrito passa
// calado), e o sobrenome ouvido à brasileira ("Hadade", "Bianqui", "Esmite") ganha a grafia provável
// pela chave de pronúncia da API (gerado/pronuncia-estrangeira.js, a mesma regra da busca tolerante):
// a IA confirma soletrando a grafia em vez de pedir soletração aberta.
import { createRequire } from 'node:module';
import { sobrenomesEstrangeiros, sugerirGrafia } from './gerado/pronuncia-estrangeira.js';

const dicionario = createRequire(import.meta.url)('./dados/nomes-brasil.json');

function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

const PRENOMES = new Set(dicionario.prenomes.map(simples).filter(Boolean));
const SOBRENOMES = new Set([...dicionario.sobrenomes, ...sobrenomesEstrangeiros()].map(simples).filter(Boolean));

/**
 * A palavra (uma só) está no dicionário IBGE+TSE ou no repertório de sobrenomes estrangeiros? Usada
 * pela soletração (soletracao.js) para não trocar um nome conhecido por uma letra mal ouvida.
 */
export function nomeConhecido(palavra) {
  const p = simples(palavra).replace(/ /g, '');
  return !!p && (PRENOMES.has(p) || SOBRENOMES.has(p));
}

/** Partículas e agnomes: nunca contam como palavra suspeita. */
const NEUTRAS = new Set(
  'de da do das dos e d del della dello degli di du dal van von der den ten ter le la los las y al el bin ibn ben abi abu abou mac mc junior jr filho neto sobrinho segundo terceiro'.split(' '),
);

/** Palavras que não são nome e aparecem quando o começo da fala some ("isso, vilela"). */
const NAO_NOME = new Set(
  'isso ela ele eu meu minha nome sim nao aqui e ai ta tá ok certo pois bom boa oi ola alo'.split(' ').map(simples),
);

/** Tamanho mínimo da palavra para procurar de qual nome ela pode ser o fim ("nicius" ⊂ "vinicius"). */
const SUFIXO_MIN = 3;
/** Quantas letras, no máximo, o corte comeu (uma ou duas sílabas). */
const CORTE_MAX = 4;

function fimDeNome(palavra, conjunto) {
  if (palavra.length < SUFIXO_MIN) return null;
  for (const nome of conjunto) {
    const falta = nome.length - palavra.length;
    if (falta >= 1 && falta <= CORTE_MAX && nome.endsWith(palavra)) return nome;
  }
  return null;
}

/**
 * Palavras suspeitas do nome anotado: [{ palavra, posicao, motivo }], na ordem do nome.
 * - `nao_nome`: palavra comum que não é nome ("isso", "ela");
 * - `cortada`: fora do dicionário e igual ao fim de um nome conhecido ("nicius" → vinicius);
 * - `desconhecida`: fora do dicionário (nome raro ou mal ouvido);
 * - `estrangeira`: sobrenome fora do dicionário que a chave de pronúncia liga a UM sobrenome
 *   estrangeiro do repertório ("hadade" → Haddad); vem com `sugestao` = { canonica, origem };
 * - `curta`: uma letra só (inicial ou sílaba solta).
 * O primeiro nome é conferido contra os prenomes; os demais, contra prenomes e sobrenomes (nome do
 * meio pode ser prenome: "Maria Eduarda"). Vazio → [].
 */
export function palavrasSuspeitas(nome) {
  // Cada palavra lembra o trecho do nome como a IA escreveu (`original`): hífen, apóstrofo e
  // parênteses viram palavras a mais no `simples` ("D'Ávila" → d + avila), e a orientação precisa
  // citar o trecho certo (revisão 10/12).
  const palavras = [];
  for (const trecho of String(nome ?? '').trim().split(/\s+/).filter(Boolean)) {
    for (const palavra of simples(trecho).split(' ').filter(Boolean)) palavras.push({ palavra, original: trecho });
  }
  const out = [];
  palavras.forEach(({ palavra, original }, posicao) => {
    if (NEUTRAS.has(palavra) && posicao > 0) return;
    if (palavra.length === 1) {
      out.push({ palavra, posicao, original, motivo: 'curta' });
      return;
    }
    if (NAO_NOME.has(palavra)) {
      out.push({ palavra, posicao, original, motivo: 'nao_nome' });
      return;
    }
    const conhecido = posicao === 0 ? PRENOMES.has(palavra) : PRENOMES.has(palavra) || SOBRENOMES.has(palavra);
    if (conhecido) return;
    const de = fimDeNome(palavra, posicao === 0 ? PRENOMES : SOBRENOMES) ?? (posicao === 0 ? null : fimDeNome(palavra, PRENOMES));
    if (de) {
      out.push({ palavra, posicao, original, motivo: 'cortada' });
      return;
    }
    // Só sobrenome: o repertório é de sobrenomes, e o primeiro nome mal ouvido é corte (pedir de novo).
    const sugestao = posicao > 0 ? sugerirGrafia(palavra) : null;
    out.push(sugestao ? { palavra, posicao, original, motivo: 'estrangeira', sugestao } : { palavra, posicao, original, motivo: 'desconhecida' });
  });
  return out;
}

/** Motivos que indicam começo perdido (o meio-duplex/áudio cortou): pedir de novo, não soletrar. */
const DE_CORTE = new Set(['cortada', 'nao_nome', 'curta']);

/**
 * Pedir o nome completo de novo começando por "meu nome é" (a expressão na frente cai na janela de
 * corte no lugar do nome). Também a orientação do modo 'primeiro' (N1, 12/12): primeiro nome fora do
 * dicionário quase sempre é o começo perdido (chamada 220: "isso, vilela ruffini" virou "Vilela
 * Ruffini"); soletrar a palavra que sobrou não traria o primeiro nome de volta.
 */
export const ORIENTACAO_REPETIR_NOME =
  'O começo do nome pode ter sido cortado. Peça, numa pergunta só: "Para o cadastro, pode repetir o seu nome completo começando com meu nome é?". Use o nome que vier, confirme numa pergunta só e chame a mesma ferramenta de novo. Não diga a palavra que tinha entendido e não sugira nomes.';

/**
 * Texto da orientação à IA (sem sugerir grafia: quem sabe é a pessoa; e sem dizer à pessoa a palavra
 * que entendeu). Começo cortado → repetir o nome completo começando por "meu nome é" (a expressão na
 * frente cai na janela de corte no lugar do nome; no soletrar a 1ª letra também se perderia).
 * Palavra só fora do dicionário (nome raro) → soletrar só ela. Integração dos desencontros (12/12, nome#6): a
 * soletração pedida logo depois da fala da IA perde a 1ª letra no meio-duplex ("Ilela"); a palavra dita antes
 * absorve o corte e as letras chegam inteiras.
 */
export function orientacaoSoletrar(nome, suspeitas) {
  if (suspeitas.some((s) => DE_CORTE.has(s.motivo))) return ORIENTACAO_REPETIR_NOME;
  const trecho = (s) => (s.original ?? s.palavra).replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  const lista = (ps) => (ps.length === 1 ? ps[0] : `${ps.slice(0, -1).join(', ')} e ${ps[ps.length - 1]}`);
  const estrangeiras = dedup(suspeitas.filter((s) => s.motivo === 'estrangeira' && s.sugestao), (s) => s.sugestao.canonica);
  const abertas = [...new Set(suspeitas.filter((s) => !(s.motivo === 'estrangeira' && s.sugestao)).map(trecho))].map((p) => `"${p}"`);
  const soletrar = abertas.length
    ? `peça para a pessoa dizer e depois soletrar ${abertas.length === 1 ? `a palavra ${abertas[0]} do nome` : `as palavras ${abertas.join(' e ')} do nome, uma de cada vez`}, letra por letra`
    : '';
  if (!estrangeiras.length) {
    return `Para o cadastro sair certo, ${soletrar}. Use a grafia soletrada e chame a mesma ferramenta de novo, sem confirmar outra vez. Se ela disser que está certo como você entendeu, use assim. Não sugira nomes.`;
  }
  // Pedido do dono (10/12): o sobrenome é do PRÓPRIO visitante (não vaza nada de morador); confirmar a
  // grafia provável soletrando é uma pergunta de sim/não, mais curta que a soletração aberta.
  const grafias = estrangeiras.map((s) => grafiaPropria(s.sugestao.canonica));
  const soletradas = grafias.map(letrasSoletradas);
  const pergunta =
    grafias.length === 1
      ? `"O seu sobrenome se escreve ${soletradas[0]}?"`
      : `"Os seus sobrenomes se escrevem ${lista(soletradas)}?"`;
  const ouvidas = lista(estrangeiras.map((s) => `"${trecho(s)}"`));
  return [
    grafias.length === 1
      ? `O sobrenome ${ouvidas} parece estrangeiro; a grafia provável é ${grafias[0]}.`
      : `Os sobrenomes ${ouvidas} parecem estrangeiros; as grafias prováveis são ${lista(grafias)}.`,
    `Confirme com a pessoa soletrando, numa pergunta só: ${pergunta}`,
    `Se ela confirmar, escreva ${lista(grafias)} no nome e chame a mesma ferramenta de novo, sem confirmar outra vez.`,
    `Se ela disser que não, peça para soletrar e use a grafia soletrada.`,
    soletrar ? `Na mesma pergunta, ${soletrar}.` : '',
    'Não sugira outros nomes.',
  ]
    .filter(Boolean)
    .join(' ');
}

function dedup(itens, chave) {
  const vistos = new Set();
  return itens.filter((x) => !vistos.has(chave(x)) && vistos.add(chave(x)));
}

/** "haddad" → "Haddad"; "mcdonald" → "Mcdonald" (a pessoa confirma ou corrige a grafia soletrando). */
function grafiaPropria(canonica) {
  return canonica.charAt(0).toUpperCase() + canonica.slice(1);
}

/** "haddad" → "H, A, D, D, A, D" (letra por letra, como a IA deve falar). */
export function letrasSoletradas(palavra) {
  return [...String(palavra).toUpperCase()].join(', ');
}
