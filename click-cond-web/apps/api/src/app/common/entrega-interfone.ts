/**
 * Entrega liberada numa chamada do interfone: a lista ÚNICA de empresas de entrega e a regra que separa
 * comida (tela Delivery) de pacote (Encomendas). Decisão do dono (01/12): "a área de delivery seja apenas
 * para apps de comida; a área de encomendas fica com esses aplicativos de entrega, como Mercado Livre,
 * Amazon e Correios". Empresa desconhecida (ou não dita) → Encomendas. Funções puras, sem Nest/Prisma.
 */

export type CategoriaEntrega = 'comida' | 'pacote';

/** Por onde a entrega foi liberada (texto da linha do tempo e quem "pede" ao morador). */
export type CanalEntregaInterfone = 'portaria_virtual' | 'central' | 'chamada_morador' | 'chamada_portaria';

/**
 * Entrega liberada numa chamada do interfone (portaria virtual, central, morador na chamada ou porteiro
 * no cadastro rápido), já com o portão aberto.
 */
export interface EntregaDoInterfone {
  /** Interfone_Chamadas.id: a mesma chamada nunca vira dois registros. */
  idChamada: number;
  idCondominio: number;
  idApartamento: number;
  /** Aplicativo/empresa dita (iFood...); sem ela, a citada no nome do entregador ou no motivo. */
  empresa: string | null;
  nomeEntregador: string | null;
  canal: CanalEntregaInterfone;
  liberadoPor: { tipo: 'morador'; idUser: number; nome: string } | { tipo: 'portaria'; nome: string };
  /** O que o entregador disse que veio fazer ("deixar um lanche"); ajuda a reconhecer comida sem app. */
  motivo?: string | null;
  /**
   * Instrução de quem liberou para ESTA entrega ('portaria': "Deixe na portaria" na resposta do
   * morador ao pedido). null = nenhuma: vale a do aviso do morador, se houver, senão o padrão.
   */
  instrucao?: 'portaria' | null;
  /** Escolha do porteiro no cadastro da chamada: vale sobre `categoriaDaEntrega`. Ausente = automático. */
  destino?: 'delivery' | 'encomenda';
}

/** Sem acento, minúsculo, só letras/algarismos separados por um espaço. */
export function textoComparavel(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Empresas de entrega (casadas no texto comparável) → como mostrar e a categoria. A mais específica
 * antes ("ze delivery" antes de qualquer "delivery"). Usada pela escuta (entregaNaFala), pelo Delivery
 * e pelas Encomendas.
 */
export const EMPRESAS_ENTREGA: ReadonlyArray<{ re: RegExp; nome: string; categoria: CategoriaEntrega }> = [
  // Comida e bebida pronta.
  { re: /\bze delivery\b/, nome: 'Zé Delivery', categoria: 'comida' },
  { re: /\bdelivery much\b/, nome: 'Delivery Much', categoria: 'comida' },
  { re: /\bjames delivery\b/, nome: 'James Delivery', categoria: 'comida' },
  { re: /\b(?:ifood|i food)\b/, nome: 'iFood', categoria: 'comida' },
  { re: /\brapp?i\b/, nome: 'Rappi', categoria: 'comida' },
  { re: /\buber ?eats\b/, nome: 'Uber Eats', categoria: 'comida' },
  { re: /\b99 ?food\b/, nome: '99Food', categoria: 'comida' },
  // Serviços de PACOTE das mesmas marcas: antes do "Uber"/"99" sozinhos.
  { re: /\buber ?flash\b/, nome: 'Uber Flash', categoria: 'pacote' },
  { re: /\buber ?envios?\b/, nome: 'Uber Envios', categoria: 'pacote' },
  { re: /\b99 ?(?:entregas?|envios?)\b/, nome: '99 Entrega', categoria: 'pacote' },
  // Dono 01/12: "Uber" e "99" sozinhos contam como comida (Delivery).
  { re: /\buber\b/, nome: 'Uber', categoria: 'comida' },
  // "99" só como nome do app: o campo inteiro ("99", "noventa e nove") ou com contexto de app
  // ("entregador do 99", "app 99", "99 app"). Número solto (apto 99, R$ 99, telefone) não casa.
  {
    re: /^(?:99|noventa e nove)$|\b(?:app|aplicativo|motorista|entregador|entregadora|motoboy)(?: d[oa]| pel[oa])? (?:99|noventa e nove)\b|\b99 (?:app|aplicativo)\b/,
    nome: '99',
    categoria: 'comida',
  },
  { re: /\bkeeta\b/, nome: 'Keeta', categoria: 'comida' },
  { re: /\baiq ?fome\b/, nome: 'Aiqfome', categoria: 'comida' },
  { re: /\banota ?ai\b/, nome: 'Anota Aí', categoria: 'comida' },
  // Pacotes (lojas e transportadoras).
  { re: /\bmercado ?livre\b/, nome: 'Mercado Livre', categoria: 'pacote' },
  { re: /\bshop?pee?\b/, nome: 'Shopee', categoria: 'pacote' },
  { re: /\bamazon\b/, nome: 'Amazon', categoria: 'pacote' },
  { re: /\b(?:correios?|sedex)\b/, nome: 'Correios', categoria: 'pacote' },
  { re: /\bloggi\b/, nome: 'Loggi', categoria: 'pacote' },
  { re: /\bali ?express\b/, nome: 'AliExpress', categoria: 'pacote' },
  { re: /\bshein\b/, nome: 'Shein', categoria: 'pacote' },
  { re: /\b(?:magalu|magazine luiza)\b/, nome: 'Magalu', categoria: 'pacote' },
  { re: /\bamericanas\b/, nome: 'Americanas', categoria: 'pacote' },
  { re: /\bjadlog\b/, nome: 'Jadlog', categoria: 'pacote' },
  { re: /\btotal express\b/, nome: 'Total Express', categoria: 'pacote' },
];

/**
 * Comida sem aplicativo dito ("vim deixar um lanche", "pizza do apto 106"). Desencontros 12/12: "delivery"
 * entra aqui — antes caía em comida por acidente, trocado por "Zé Delivery" na fala do entregador.
 */
export const PALAVRAS_COMIDA =
  /\b(?:deliver(?:y|i|e)|lanches?|pizzas?|comidas?|refeic(?:ao|oes)|marmitas?|marmitex|hamburguer(?:es)?|burgers?|acai|sushi|restaurantes?|lanchonetes?|pizzarias?|hamburguerias?|sorveterias?|pasteis|pastel|esfihas?|esfirras?|sorvetes?|bebidas?|cervejas?)\b/;

/** A empresa de entrega conhecida citada no texto ("João iFood" → iFood); null sem nenhuma. */
export function empresaDeEntregaNoTexto(texto: unknown): string | null {
  const t = textoComparavel(texto);
  if (!t) return null;
  for (const e of EMPRESAS_ENTREGA) if (e.re.test(t)) return e.nome;
  return null;
}

/** A categoria de uma empresa conhecida (pelo nome ou por como foi escrita); null se não é conhecida. */
export function categoriaDaEmpresa(texto: unknown): CategoriaEntrega | null {
  const t = textoComparavel(texto);
  if (!t) return null;
  for (const e of EMPRESAS_ENTREGA) if (e.re.test(t)) return e.categoria;
  return null;
}

/**
 * Comida (tela Delivery) ou pacote (Encomendas). A empresa conhecida manda (a dita, senão a citada no
 * nome do entregador, senão no motivo); sem empresa conhecida, palavras de comida no que foi dito
 * ("lanche", "pizza", "restaurante") fazem comida; o resto — empresa desconhecida ou não dita — é pacote.
 */
export function categoriaDaEntrega(d: { empresa?: string | null; nomeEntregador?: string | null; motivo?: string | null }): CategoriaEntrega {
  for (const t of [d.empresa, d.nomeEntregador, d.motivo]) {
    const c = categoriaDaEmpresa(t);
    if (c) return c;
  }
  const falado = [d.empresa, d.nomeEntregador, d.motivo].map(textoComparavel).join(' ');
  return PALAVRAS_COMIDA.test(falado) ? 'comida' : 'pacote';
}

/**
 * A resposta do morador pede para deixar na portaria? ("Deixe na portaria", "pode deixar na portaria").
 * Negação ("não deixe na portaria") não conta.
 */
export function pedeDeixarNaPortaria(texto: unknown): boolean {
  const t = textoComparavel(texto);
  if (!t || /\bnao\b/.test(t)) return false;
  return /\b(?:deixa|deixe|deixar|deixem|entrega|entregue|entregar)\b.*\bportaria\b/.test(t);
}
