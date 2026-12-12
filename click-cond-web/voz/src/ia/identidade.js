// Contradição de identidade na fala do visitante (N2, 12/12). Na chamada 218, depois do pedido
// enviado, o visitante disse "sim, é que eu falo meu nome, mas não sou eu."; a IA perguntou se ele
// queria corrigir o nome, o morador autorizou logo depois e a chamada ficou "normal". Quem diz que o
// nome dado não é o dele não pode sair do atendimento como normal: o agente marca suspeita e alerta.
// Só frases explícitas (o falso positivo gasta a cota de suspeita do síndico).

/** Sem acento, minúsculas, só letras e espaço. */
function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

const NEGACOES = [
  // "não sou eu" — menos "não sou eu o morador / quem mora" (resposta sobre o morador, não sobre si).
  /\bnao sou eu\b(?! (?:o morador|a moradora|quem mora|o dono|a dona)\b)/,
  /\bnao e (?:o )?meu nome\b/,
  /\b(?:esse|este|o) nome nao e (?:o )?meu\b/,
  /\b(?:estou|to|tou) usando o nome (?:de|do|da)\b/,
  /\bnome de outra pessoa\b/,
  /\bnome (?:falso|emprestado)\b/,
];

// Revisão N2 (12/12): a correção do nome mal ouvido traz o nome certo logo depois da negação ("não é
// meu nome, é Vinícius", "não sou eu, é a Maria que vai entrar"): é correção, não contradição. "É o
// do meu primo" / "é o nome de..." continua contradição (o nome é de outra pessoa).
const CORRECAO_DEPOIS = /^ e (?!(?:o |a )?(?:nome )?d[aeo]\b)[a-z]/;
// O entregador fala do nome do pedido ("está no nome do cliente, não é meu nome"): não é sobre ele.
const FALA_DO_PEDIDO = /\b(?:pedido|encomenda|pacote|entrega|cliente)\b|\bno nome d[aeo]\b/;

/** A fala nega que o nome dado é o da própria pessoa? */
export function negaIdentidade(texto) {
  const t = simples(texto);
  if (!t || FALA_DO_PEDIDO.test(t)) return false;
  return NEGACOES.some((r) => {
    const m = r.exec(t);
    return !!m && !CORRECAO_DEPOIS.test(t.slice(m.index + m[0].length));
  });
}
