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

// "não sou eu" — menos "não sou eu o morador / que vou entrar / quem mora": desencontros (12/12), quem
// fala no interfone nem sempre é quem entra (pai buscando filho, motorista, quem traz um parente), e
// isso fala de quem entra, não do nome dado. Revisão (12/12): "o"/"a" soltos não entram ("Não sou eu o
// Carlos" é a contradição).
const NAO_SOU_EU = /\bnao sou eu\b(?! (?:que|quem|o morador|a moradora|o dono|a dona|o motorista)\b)/;
// Esse "não sou eu" só conta com o nome na mesma frase (218: "eu falo meu nome, mas não sou eu") ou
// sozinho ("Não sou eu.", "Mas não sou eu não, moça."): "Vim trazer minha mãe, ela que vai ficar, não
// sou eu" e "não sou eu não, eu sou só o motorista" falam de quem vai entrar.
const SO_A_NEGACAO = /^(?:(?:sim|nao|mas|e|que|olha|entao|moca|moco|na verdade|bom|ta|ah)\s+)*nao sou eu(?:\s+(?:nao|viu|ta|moca|moco|senhora|senhor|ja disse|ja falei))*$/;
const SINAL_DO_NOME = /\b(?:nome|falei|disse|dei|usei|rg|documento|cracha|cpf)\b/;
// "Não sou eu o Carlos": o nome próprio (a maiúscula do reconhecimento) logo depois.
const NAO_SOU_EU_FULANO = /[Nn][aã]o sou eu,?\s+(?:o|a)\s+\p{Lu}/u;

/**
 * Revisão (12/12): o agente manda o bloco inteiro do visitante desde a última fala da IA ("Tá bom,
 * obrigado. Não sou eu."), então a exigência do nome (ou da negação sozinha) vale para a frase do "não
 * sou eu", não para o bloco.
 */
function fraseDoNaoSouEu(texto) {
  return String(texto ?? '').split(/[.!?…]+/).some((f) => {
    const t = simples(f);
    return NAO_SOU_EU.test(t) && (SINAL_DO_NOME.test(t) || SO_A_NEGACAO.test(t) || NAO_SOU_EU_FULANO.test(f));
  });
}

const NEGACOES = [
  NAO_SOU_EU,
  /\bnao e (?:o )?meu nome\b/,
  /\b(?:esse|este|o) nome nao e (?:o )?meu\b/,
  /\b(?:estou|to|tou) usando o nome (?:de|do|da)\b/,
  /\bnome de outra pessoa\b/,
  /\bnome (?:falso|emprestado)\b/,
];
// Só as três primeiras aceitam a correção depois (as outras já dizem de quem é o nome).
const CORRIGIVEL = new Set([0, 1, 2]);

// Revisão N2 (12/12): a correção do nome mal ouvido traz o nome certo logo depois da negação ("não é
// meu nome, é Vinícius", "não sou eu, é a Maria que vai entrar"): é correção, não contradição. "É o
// do meu primo" / "é o nome de..." continua contradição (o nome é de outra pessoa). Desencontros
// (12/12): também depois do "não" de reforço e do vocativo ("não é meu nome não, é Vinícius") e com
// "meu nome é", "o certo é", "falei" ("Não, esse não é o meu nome. Meu nome é Vinícius.").
// Revisão (12/12): "sou", "falei" e "eu disse" não são correção quando dizem que o nome é de outra
// pessoa — "sou o primo dele", "eu sou só o motorista", "falei o dele" são confissão.
// Integração (12/12): vale também para o ramo do "é …" — "Não é meu nome não, é o dele." e "…, é o meu
// irmão Pedro" viravam correção (sem alerta, como na 218). O parentesco logo depois do nome ("é o Pedro, meu
// primo") também diz que o nome é de outra pessoa. "É a minha mãe que vai entrar" (o acompanhante) segue.
const PARENTE = '(?:primo|prima|irmao|irma|filho|filha|pai|mae|tio|tia|sobrinho|sobrinha|cunhado|cunhada|marido|esposa|namorado|namorada|avo|vo|enteado|enteada|genro|nora|sogro|sogra)';
const DE_OUTRA_PESSOA = '(?!(?:so )?(?:o |a |um |uma )?(?:primo|prima|irmao|irma|amigo|amiga|filho|filha|pai|mae|motorista|parente|patrao|patroa)\\b)(?!(?:[a-z]+ ){0,3}(?:dele|dela)\\b)';
const DE_OUTRA_PESSOA_E = `(?!(?:o |a )?(?:meu |minha )?${PARENTE}\\b(?! (?:[a-z]+ ){0,2}(?:que|quem) (?:vai|vem|vou|mora)\\b))`
  + `(?!(?:o |a )?(?!(?:meu|minha)\\b)[a-z]{2,}(?: [a-z]+)? (?:meu|minha) ${PARENTE}\\b)(?!(?:[a-z]+ ){0,3}(?:dele|dela)\\b)`;
const CORRECAO_DEPOIS = new RegExp('^(?: nao)?(?: (?:moca|moco|senhora|senhor|viu|ta|olha|ai|ah))*(?: (?:que|quem) (?:vou|vai|vamos|venho|vem|moro|mora)(?: (?:entrar|subir|visitar|ai|aqui))?(?: nao)?)?'
  + ` (?:(?:e|o meu e|meu nome e|o certo e|o nome e|me chamo|quem vai (?:entrar|subir) e) ${DE_OUTRA_PESSOA_E}|(?:falei|eu falei|eu disse|eu sou|sou) ${DE_OUTRA_PESSOA})`
  + '(?!(?:o |a )?(?:nome )?d[aeo]\\b)(?!(?:o )?meu nome\\b)[a-z]');
// O entregador fala do nome do pedido ("está no nome do cliente, não é meu nome"): não é sobre ele.
const FALA_DO_PEDIDO = /\b(?:pedido|encomenda|pacote|entrega|cliente|destinatario|remetente)\b|\bno nome d[aeo]\b/;

/** A fala nega que o nome dado é o da própria pessoa? */
export function negaIdentidade(texto) {
  const t = simples(texto);
  if (!t || FALA_DO_PEDIDO.test(t)) return false;
  return NEGACOES.some((r, i) => {
    const m = r.exec(t);
    if (!m) return false;
    if (r === NAO_SOU_EU && !fraseDoNaoSouEu(texto)) return false;
    return !(CORRIGIVEL.has(i) && CORRECAO_DEPOIS.test(t.slice(m.index + m[0].length)));
  });
}
