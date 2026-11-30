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

export function visitanteDesistiu(transcricao = []) {
  return transcricao.some((f) => f?.papel === 'visitante' && DESISTENCIA.test(String(f.texto ?? '')));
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
