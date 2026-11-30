import { cpfValido } from '../common/documento.util';
import { DIGITO_FALADO } from './documento-falado';
import { nomeProprio } from './nome-falado';
import { textoSimples } from './unidade-falada';

/** Sugestões tiradas da fala do visitante (a portaria confirma; nada é gravado sozinho). */
export interface SugestoesFala {
  nome?: string;
  /** Só os 11 dígitos. */
  cpf?: string;
}

/** Palavras entre os números que não são o documento (nem quebram a sequência). */
const SEPARADORES_CPF = new Set(['ponto', 'traco', 'hifen', 'barra']);

/**
 * CPF dito: percorre os tokens (algarismos, grupos de algarismos, dígitos por extenso), junta as
 * sequências contínuas (pontuação não quebra; palavra que não é dígito quebra) e devolve a primeira
 * janela de 11 dígitos consecutivos com dígito verificador válido.
 */
export function cpfNaFala(texto: string): string | null {
  const tokens = textoSimples(texto).split(' ').filter(Boolean);
  const sequencias: string[] = [];
  let atual = '';
  const fechar = () => {
    if (atual) sequencias.push(atual);
    atual = '';
  };
  for (const t of tokens) {
    if (/^\d+$/.test(t)) atual += t;
    else if (DIGITO_FALADO[t] !== undefined) atual += DIGITO_FALADO[t];
    else if (!SEPARADORES_CPF.has(t)) fechar();
  }
  fechar();
  // Primeiro as sequências de exatamente 11 dígitos; só sem nenhuma, a janela deslizante (DDI, CPF
  // repetido), e só em sequências de até 22 dígitos: número longo não é CPF.
  for (const seq of sequencias) {
    if (seq.length === 11 && cpfValido(seq)) return seq;
  }
  for (const seq of sequencias) {
    if (seq.length <= 11 || seq.length > 22) continue;
    for (let i = 0; i + 11 <= seq.length; i++) {
      const janela = seq.slice(i, i + 11);
      if (cpfValido(janela)) return janela;
    }
  }
  return null;
}

const GATILHOS_NOME = [
  /\bmeu nome (?:e|é)\s+/iu,
  /\bme chamo\s+/iu,
  /\bsou (?:o|a)\s+/iu,
  /\baqui (?:e|é) (?:o|a)\s+/iu,
  /\bsou\s+/iu,
];
const PARADA_NOME = new Set(
  'e vim vou to tô estou quero preciso pra para do apartamento apto bloco meu minha cpf rg'.split(' '),
);
const NAO_NOME = new Set(
  ('entregador entregadora prestador prestadora visita visitante eu morador moradora amigo amiga parente ' +
    'tecnico tecnica motoboy ifood uber correio correios um uma o a da de do das dos vizinho vizinha ' +
    'funcionario funcionaria filho filha irmao irma novo nova').split(' '),
);
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Nome dito depois de um gatilho ("meu nome é", "me chamo", "sou o/a"...), em nome próprio; senão null. */
export function nomeNaFala(texto: string): string | null {
  const t = String(texto ?? '');
  for (const gatilho of GATILHOS_NOME) {
    const m = gatilho.exec(t);
    if (!m) continue;
    const palavras: string[] = [];
    for (const bruta of t.slice(m.index + m[0].length).split(/\s+/)) {
      if (!bruta) continue;
      const letras = /^\p{L}+/u.exec(bruta)?.[0] ?? '';
      const pontuado = letras.length !== bruta.length;
      const baixa = letras.toLocaleLowerCase('pt-BR');
      if (!letras || PARADA_NOME.has(baixa) || PARADA_NOME.has(semAcento(baixa))) break;
      palavras.push(letras);
      if (pontuado || palavras.length >= 4) break;
    }
    if (!palavras.length) continue;
    if (NAO_NOME.has(semAcento(palavras[0].toLocaleLowerCase('pt-BR')))) return null;
    return nomeProprio(palavras.join(' '));
  }
  return null;
}

export function sugestoesDaFala(texto: unknown): SugestoesFala {
  if (typeof texto !== 'string' || !texto.trim()) return {};
  const r: SugestoesFala = {};
  const nome = nomeNaFala(texto);
  if (nome) r.nome = nome;
  const cpf = cpfNaFala(texto);
  if (cpf) r.cpf = cpf;
  return r;
}
