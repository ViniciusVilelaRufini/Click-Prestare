export interface NumerosTurno {
  visitantesDentro: number;
  prestadoresDentro: number;
  semSaida: number;
  esperados: number;
  encomendas: number;
  encomendasParadas: number;
  ocorrencias: number;
  ocorrenciasVencidas: number;
  aparelhos: number;
  aparelhosFora: number;
}

const qtd = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "1 aguardando, 1 há mais de 3 dias" lia como duas: a parte diz que é das mesmas. */
function parte(n: number, total: number, como: string): string {
  if (!n) return '';
  if (n < total) return `, sendo ${n} delas ${como}`;
  return total === 1 ? ` ${como}` : `, todas ${como}`;
}

/** Resumo por regra fixa. É o texto que vale quando a IA falha ou erra um número. */
export function textoDoTurno(n: NumerosTurno, nomesFora: string[] = []): string {
  const frases: string[] = [];
  const dentro = [
    n.visitantesDentro ? qtd(n.visitantesDentro, 'visitante', 'visitantes') : '',
    n.prestadoresDentro ? qtd(n.prestadoresDentro, 'prestador', 'prestadores') : '',
  ].filter(Boolean);
  frases.push(dentro.length ? `Dentro do condomínio: ${dentro.join(' e ')}.` : 'Nenhum visitante ou prestador dentro.');
  if (n.semSaida) frases.push(`Dessas pessoas, ${n.semSaida} com a autorização terminada e sem saída registrada.`);
  if (n.esperados) frases.push(`${qtd(n.esperados, 'pessoa esperada', 'pessoas esperadas')} nas próximas 12 horas.`);
  frases.push(
    n.encomendas
      ? `${qtd(n.encomendas, 'encomenda aguardando', 'encomendas aguardando')} retirada${parte(n.encomendasParadas, n.encomendas, 'há mais de 3 dias')}.`
      : 'Nenhuma encomenda aguardando.',
  );
  frases.push(
    n.ocorrencias
      ? `${qtd(n.ocorrencias, 'ocorrência aberta', 'ocorrências abertas')}${parte(n.ocorrenciasVencidas, n.ocorrencias, 'com prazo vencido')}.`
      : 'Nenhuma ocorrência aberta.',
  );
  if (n.aparelhosFora) {
    frases.push(`${qtd(n.aparelhosFora, 'aparelho', 'aparelhos')} fora do ar${nomesFora.length ? `: ${nomesFora.join(', ')}` : ''}.`);
  } else if (n.aparelhos) frases.push('Todos os aparelhos no ar.');
  return frases.join(' ');
}

export const INSTRUCAO_TURNO =
  'Você escreve a passagem de turno da portaria de um condomínio brasileiro. Reescreva os fatos em até 4 frases curtas e simples, ' +
  'começando pelo que precisa de atenção. Use só os fatos recebidos, com os números em algarismos e exatamente iguais. ' +
  'Não some, não conclua, não dê ordens e não invente nada. Responda só com o texto, sem título, lista ou markdown.';

/** Número por extenso escaparia da conferência dos algarismos ("um/uma" é artigo e passa). */
const POR_EXTENSO =
  /(?<!\p{L})(dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|d[úu]zias?|dezenas?|centenas?|cem)(?!\p{L})/iu;

/** "1 encomenda e outra…": conta a mesma coisa duas vezes sem errar nenhum algarismo. */
const SOMA_ESCONDIDA = /(?<!\p{L})(outr[ao]s?|tamb[ée]m|al[ée]m|adiciona(l|is))(?!\p{L})/iu;

/** O número colado no assunto tem de ser um dos números daquele assunto. */
const ASSUNTOS: { re: RegExp; campos: (keyof NumerosTurno)[] }[] = [
  { re: /(\d+)\s+visitantes?/gi, campos: ['visitantesDentro'] },
  { re: /(\d+)\s+prestador(?:es)?/gi, campos: ['prestadoresDentro'] },
  { re: /(\d+)\s+encomendas?/gi, campos: ['encomendas', 'encomendasParadas'] },
  { re: /(\d+)\s+ocorr[êe]ncias?/gi, campos: ['ocorrencias', 'ocorrenciasVencidas'] },
  { re: /(\d+)\s+aparelhos?/gi, campos: ['aparelhosFora'] },
  { re: /(\d+)\s+pessoas?/gi, campos: ['semSaida', 'esperados'] },
];

/** Texto da IA aceito, ou null (vale o da regra fixa). */
export function textoDaIaConferido(resposta: string | null | undefined, fatos: string, n: NumerosTurno): string | null {
  const texto = String(resposta ?? '').replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim();
  if (texto.length < 20 || texto.length > 700 || POR_EXTENSO.test(texto) || SOMA_ESCONDIDA.test(texto)) return null;
  const numeros = (s: string) => s.match(/\d+/g) ?? [];
  const permitidos = new Set(numeros(fatos));
  if (numeros(texto).some((x) => !permitidos.has(x))) return null;
  for (const { re, campos } of ASSUNTOS) {
    for (const m of texto.matchAll(re)) if (!campos.some((c) => n[c] === Number(m[1]))) return null;
  }
  return texto;
}
