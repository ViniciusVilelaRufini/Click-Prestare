// Leva 3 (visitante sintético com o Nova Sonic real): sinais objetivos para a rede de segurança do
// aviso ao morador no agente (agente.js).
//   R1: a IA disse que avisou o morador sem ter chamado avisar_morador (cenário 10).
//   R2: a IA chamou encerrar sem avisar o morador, com a unidade e o nome já ditos (cenário 19).
// Tudo aqui é texto puro sobre a fala da IA e a transcrição; o agente junta com o que as ferramentas
// responderam.

/** Quem recebe o aviso: o morador (ou a unidade). "Avisei o síndico" não conta. */
const DESTINO = '(?:o |a )?(?:morador(?:a|es)?|unidade|apartamento)';
const VERBO_FEITO = '(?:avisando|avisei|avisamos|notifiquei|notificando|notificamos|chamei|chamando|acionei|acionando|enviei|mandei|mandando)';
const AFIRMACOES = [
  new RegExp(`\\b${VERBO_FEITO}\\b[^.?!]{0,25}?\\b${DESTINO}\\b`, 'i'),
  new RegExp(`\\b${DESTINO}\\b[^.?!]{0,20}?\\b(?:foi|já foi|está sendo|esta sendo)\\s+(?:avisad|notificad|chamad)[oa]s?\\b`, 'i'),
  // "Aguardando a resposta" só conta com o morador (revisão r1: "avisei o síndico, aguardando a resposta").
  /\baguardando (?:a )?resposta d[oa] morador/i,
  /\baguardando (?:o |a )?morador/i,
];

/**
 * A fala da IA afirma que o morador já foi (ou está sendo) avisado. "Vou avisar o morador" não é
 * afirmação (é o que vem antes da ferramenta).
 */
export function afirmaAvisoAoMorador(texto) {
  const t = String(texto ?? '');
  return AFIRMACOES.some((re) => re.test(t));
}

/** "Vou avisar o morador": promessa de aviso (no sintético real, a IA prometeu e encerrou sem avisar). */
const PROMESSA = new RegExp(`\\bvou\\s+(?:avisar|chamar|notificar|acionar|falar com|ligar para)\\b[^.?!]{0,15}?\\b${DESTINO}\\b`, 'i');
export function prometeAvisoAoMorador(texto) {
  return PROMESSA.test(String(texto ?? ''));
}

/** A IA perguntou o nome (ou o sobrenome) da pessoa. */
const PERGUNTA_NOME = /\b(?:seu nome|nome completo|qual (?:é )?o (?:seu )?nome|como (?:você |o senhor |a senhora )?se chama|sobrenome|quem (?:está|esta|é) falando)\b/i;
/** A pergunta do rosto (prompt.js) só vem depois da unidade, do nome e do motivo. */
const PERGUNTA_ROSTO = /\bautoriza\b[^?]*\b(?:rosto|reconhecimento facial)\b/i;

/**
 * O nome foi dito: a IA perguntou o nome e o visitante respondeu depois, ou a IA já chegou à
 * pergunta do rosto (que o prompt só faz com o cadastro feito).
 */
export function nomeFoiDito(transcricao = []) {
  let perguntou = false;
  for (const f of transcricao) {
    if (f?.papel === 'ia') {
      if (PERGUNTA_ROSTO.test(f.texto)) return true;
      if (PERGUNTA_NOME.test(f.texto)) perguntou = true;
    } else if (f?.papel === 'visitante' && perguntou && String(f.texto ?? '').trim()) {
      return true;
    }
  }
  return false;
}

/** O visitante se despediu ou desistiu ("deixa pra lá", "volto depois", "tchau", "foi engano"). */
// Bordas por letra Unicode: o \b do JS não vê o "á" de "lá" como letra.
const DESISTENCIA = /(?<![\p{L}\p{N}])(?:tchau|até logo|ate logo|até mais|ate mais|até amanhã|deixa (?:pra|para) lá|deixa (?:pra|para) la|desist\p{L}*|esquece|não precisa|nao precisa|vou embora|já vou|volto (?:depois|outra hora|outro dia|mais tarde|amanhã|amanha)|foi engano|engano|liguei errado|não quero mais|nao quero mais)(?![\p{L}\p{N}])/iu;

/**
 * 12/12 (desencontros: fala-humana 7, motivo-tipo 8): a desistência que desliga a R2. "Peraí, já vou ver
 * no app", "não precisa" ao rosto (ou à idade, ao documento), "esquece, é o 105" e "não precisa saber, é
 * pessoal" contavam como desistência e desligavam a rede pelo resto da chamada — justo na recusa do rosto,
 * o caso que a R2 cobre. O recusouOferta segue com a DESISTENCIA inteira (lá "não, já vou ligar" é recusa).
 * Revisão 12/12: a exceção ficou larga e perdeu desistências comuns ("Não precisa avisar, eu ligo pra ela",
 * "Já vou, obrigado", "Foi engano, apertei o 105 sem querer") — sem a desistência, a R2 mandava avisar o
 * morador contra o pedido do visitante. Agora o "não precisa" só não conta antes de saber/dizer/falar/de
 * motivo (o "não precisa" a item opcional fica com a RECUSA_DO_ITEM); o "já vou" conta no fim da fala ou
 * antes de obrigado/tchau/valeu.
 */
const DESISTENCIA_FALA = /(?<![\p{L}\p{N}])(?:tchau|até logo|ate logo|até mais|ate mais|até amanhã|deixa (?:pra|para) l[áa]|desist\p{L}*|esquece|n[ãa]o precisa(?!\s+(?:saber|dizer|falar|de motivo)(?![\p{L}\p{N}]))|vou embora|j[áa] vou(?=[\s.!,]*(?:$|obrigad|tchau|valeu))|j[áa] vou indo|volto (?:depois|outra hora|outro dia|mais tarde|amanhã|amanha)|foi engano|engano|liguei errado|n[ãa]o quero mais)(?![\p{L}\p{N}])/iu;
/**
 * "Esquece, é o 105" / "foi engano, é o bloco B" / "liguei errado, era pro 104": correção na mesma fala,
 * não desistência. Revisão 12/12: só com a unidade (ou o nome) apresentada como a certa ("é o", "era pro",
 * "queria o"); qualquer número fazia do engano uma correção ("apertei o 105 sem querer", "era o 205 do
 * outro prédio"). Com "sem querer", "errado", "outro prédio/condomínio" ou "desculpa", é engano mesmo.
 */
const CORRIGIVEL = /(?<![\p{L}\p{N}])(?:esquece|foi engano|engano|liguei errado)(?![\p{L}\p{N}])/giu;
const CORRECAO = /(?<![\p{L}\p{N}])(?:(?:é|era|seria|quero|queria)\s+(?:o|a|no|na|do|da|pro|pra|para\s+o|para\s+a)\s+(?:\d|(?:bloco|apartamento|apto|casa|unidade|torre|zero|um|uma|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos)(?![\p{L}\p{N}]))|(?:nome|sobrenome)(?:\s+d[ea]l[ea])?\s+(?:é|era)(?![\p{L}\p{N}]))/iu;
const ENGANO_MESMO = /sem querer|errad|outr[oa]\s+(?:pr[ée]dio|condom[íi]nio)|desculp/iu;
/** A resposta à pergunta de um item opcional (rosto, idade, documento): recusa do item, não do atendimento. */
const RECUSA_DO_ITEM = /(?<![\p{L}\p{N}])(?:n[ãa]o precisa|deixa (?:pra|para) l[áa]|esquece)(?![\p{L}\p{N}])/giu;
const PERGUNTA_DE_ITEM = /\bautoriza\b[^?]*\b(?:rosto|reconhecimento facial)\b|\b(?:18|dezoito) anos\b|\bmaior de idade\b|\bsua idade\b|\b(?:documento|cpf|rg)\b/i;

function desistiuNaFala(texto, iaAntes) {
  let t = String(texto ?? '');
  if (iaAntes && PERGUNTA_DE_ITEM.test(iaAntes)) t = t.replace(RECUSA_DO_ITEM, ' ');
  const semEngano = t.replace(CORRIGIVEL, ' ');
  if (CORRECAO.test(t) && !ENGANO_MESMO.test(semEngano)) t = semEngano;
  return DESISTENCIA_FALA.test(t);
}

export function visitanteDesistiu(transcricao = []) {
  let ia = null;
  for (const f of transcricao) {
    if (f?.papel === 'ia') ia = String(f.texto ?? '');
    else if (f?.papel === 'visitante' && desistiuNaFala(f.texto, ia)) return true;
  }
  return false;
}

/**
 * Revisão 29f I2: "não" à oferta de avisar pelo aplicativo, depois que o morador chamado não
 * atendeu. Só vale nas falas depois da oferta: antes dela, "não, obrigado" (ao rosto, por exemplo)
 * não dispensa o aviso. "deixa" só sozinho no fim da fala ("deixa eu ver" não conta).
 */
const RECUSA_OFERTA = /(?<![\p{L}\p{N}])(?:n[ãa]o,? obrigad[oa]|n[ãa]o precisa|(?:eu )?ligo (?:(?:pra|para) (?:ele|ela) )?depois|deixa(?=[\s.!,]*$)|deixa (?:pra|para) l[áa]|tudo bem,? n[ãa]o)(?![\p{L}\p{N}])/iu;

export function recusouOferta(falas = []) {
  return falas.some((f) => f?.papel === 'visitante' && (RECUSA_OFERTA.test(String(f.texto ?? '').trim()) || DESISTENCIA.test(String(f.texto ?? ''))));
}

/** Fala do visitante de até 3 palavras (candidata a continuação da anterior: R3). */
export function falaCurta(texto) {
  return String(texto ?? '').trim().split(/\s+/).filter(Boolean).length <= 3;
}
