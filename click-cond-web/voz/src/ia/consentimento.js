// Consentimento do rosto e maioridade conferidos na FALA do visitante (leva 2, D; auditoria C1).
// O modelo escolhe consentimento_rosto/maior_idade pelo que ELE ouviu ("pode sem foto", "tá",
// "uhum" viravam true): biometria é dado sensível (LGPD art. 11), então o agente confere a
// transcrição antes de mandar o pedido. Só mantém verdadeiro com um sim claro e nenhuma negação
// na resposta do visitante à pergunta; na dúvida, falso. A fala que justificou o sim é a prova
// (vai para o log, mascarada).

/**
 * C06 (12/12): versão do texto das perguntas do rosto e da idade (PERGUNTA_ROSTO e PERGUNTA_IDADE em
 * prompt.js) — vai na prova e é gravada como a versão da declaração, no lugar da versão da política
 * do app. Mudou o texto? Suba esta versão (o teste fixa o hash das perguntas e avisa).
 */
export const VERSAO_PERGUNTAS_CONSENTIMENTO = 'voz-2026-12-12b';

/** Sem acento, minúsculas, só letras, números e espaço. */
function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Como simples, mas a pontuação vira o token "," (desencontros 12/12): é ela que separa "Não, sou
 * menor" de "não sou menor" e a correção da idade ("dezessete, não, vinte e sete") do "17, não 18".
 */
function pontuada(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.,;:!?…]+/g, ' , ')
    .replace(/[^a-z0-9,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const semVirgula = (p) => p.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();

const SIM = /\b(sim|pode|autorizo|claro|uhum|aham|ahan|unhum)\b/;
// "sem" conta como negação ("pode sem foto", "prefiro sem"). Integração (12/12): o "num" coloquial ("Num
// pode.") e o "esquece" ("Pode esquecer.") também — viravam o sim do "pode".
const NEGACAO = /\b(nao|nem|nunca|jamais|negativo|sem|deixa|num|esquece|esquecer|esqueca)\b/;
/**
 * Desencontros (12/12): o sim claro do pt-BR sem a palavra "sim" — as formas que a idade já aceitava
 * ("com certeza", "lógico", "positivo"), "beleza", "aceito" e as grafias do uhum no reconhecimento
 * ("ahã" chega "aha", "hum hum", "mhm"). Gíria solta ("suave", "tranquilo", "tudo bem") continua
 * dúvida: a IA pergunta de novo.
 */
const SIM_EXTRA = /\b(aceito|concordo|logico|obvio|positivo|perfeitamente|autorizado|permito|beleza|aha|mhm)\b|\bcom certeza\b/;
// Revisão (12/12): "hum hum" só é o uhum como a fala inteira ("Hum… hum, sei lá" é dúvida).
const SO_HUM_HUM = /^(?:hum ?){2,}$/;
// Revisão (12/12): dúvida não é sim nem recusa — a IA pergunta de novo. Integração (12/12): a mesma dúvida
// da idade ("acho que sim" é ambígua em avaliarIdade) vale para o rosto — "Acho que sim.", "Pode ser que
// sim.", "Eu acho.", "Sei não." — e "Pode deixar." (deixar de tirar? deixa comigo?) não é o sim.
const DUVIDA = /\b(?:sei la|nao sei|sei nao|talvez|acho que|eu acho|pode ser que|pode deixar)\b/;
const DUVIDA_G = new RegExp(DUVIDA.source, 'g');
/**
 * Concordância idiomática (desencontros 12/12): "sem problema", "não tem problema", "não me importo",
 * "sem dúvida", "por que não?" tinham o "sem"/"não" da NEGACAO e viravam NÃO definitivo — a IA dizia
 * "Tudo bem, sem o reconhecimento facial" a quem concordou. Vira "sim" antes de procurar a negação; o
 * ramo do "não" continua olhando a fala como veio ("sem foto, sem problema" segue recusa).
 * Revisão (12/12): roda sobre a fala pontuada e, nas formas que terminam em "não", ele fecha a frase —
 * sem a pontuação, "Por quê? Não autorizo." e "Porque não quero" viravam o "por que não" do sim e iam
 * como prova do consentimento.
 */
const CONCORDANCIA = /\b(?:sem problemas?(?: nenhum| algum)?|nao tem problemas?(?: nenhum| algum)?(?: nao(?= ,|$))?|nenhum problema|problema nenhum|nao vejo problemas?|nao ha problemas?|nao me importo|sem duvidas?(?: nenhuma| alguma)?)\b|\b(?:tem problema (?:nenhum|nao)|como nao)(?= ,|$)/g;
/**
 * Integração (12/12): "por que não" só é o sim com a interrogação ("Por que não?", "Por que não, né?") —
 * "Porque não." e "Porque não" são a recusa seca ("porque não [quero]"), e o reconhecimento não separa
 * "porque" de "por que". Sem o "?" (ou na grafia "porque"), fica dúvida: a IA pergunta de novo.
 */
const POR_QUE_NAO_PERGUNTA = /\bpor que nao\s*\?/g;
const interrogativa = (texto) => /\?\s*$/.test(String(texto ?? ''));
const semAcento = (texto) => String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** A concordância lida na fala pontuada; devolve o texto sem pontuação (como simples). */
const concordancia = (texto) => {
  let p = pontuada(semAcento(texto).replace(POR_QUE_NAO_PERGUNTA, ' sim , ')).replace(CONCORDANCIA, ' sim ');
  if (interrogativa(texto)) p = p.replace(/\bpor que nao(?= ,|$)/g, ' sim ');
  return semVirgula(p);
};
/** A fala sem pontuação com o "porque não" que não é o sim ("Porque não.") virado dúvida (rostoNaFala). */
const porQueNaoDuvida = (texto) => semVirgula(pontuada(semAcento(texto).replace(POR_QUE_NAO_PERGUNTA, ' , ')).replace(
  interrogativa(texto) ? /\bporque nao(?= ,|$)/g : /\bpor ?que nao(?= ,|$)/g, ' talvez '));

/**
 * Pergunta de volta e pedido de repetição (desencontros 12/12): "Pode repetir?" tinha o "pode" do sim e
 * ia como prova do consentimento; "Não entendi" tinha o "não" e virava recusa sem nova chance. Nunca são
 * sim nem não: a IA repete (ou explica) e vale a resposta seguinte. Os trechos saem da fala antes de
 * procurar o sim e o não ("Pode repetir? Ah, sim, pode." continua sim).
 */
const FRASES_DE_VOLTA = new RegExp(`\\b(?:${[
  'nao (?:entendi|ouvi|escutei|compreendi|peguei)(?: direito| bem| nada)?',
  'nao sei (?:o que|pra que|para que)(?: e isso| serve| e)?',
  'pode(?:ria)? (?:me |nos )?(?:repetir|falar|dizer|explicar|perguntar)(?: de novo| novamente| outra vez| mais alto| mais devagar| melhor| a pergunta)?',
  'pode o que',
  'como assim', 'como e que e', 'o que (?:e isso|significa|foi|voce disse|disse)', 'o que', 'que foi',
  '(?:fala|diz|fale|diga) (?:de novo|novamente|outra vez)', 'de novo', 'outra vez', 'repete', 'repita',
  '(?:pra|para) que (?:serve|e isso)', '(?:pra|para) que', 'por que',
].join('|')})\\b`, 'g');
/** Palavra solta que, sozinha (com vocativo), é pergunta de volta: "Oi?", "Hã?", "Como?", "Quantos?". */
const PALAVRAS_DE_VOLTA = new Set('oi ha han ahn hein hem como que quantos desculpa desculpe perdao e'.split(' '));
// Revisão (12/12): estas só são pergunta de volta com "?" — "É." e "É, moça." são a confirmação.
const SO_COM_INTERROGACAO = new Set('e que como oi ha'.split(' '));
const VOCATIVOS = new Set('moca moco senhor senhora dona seu amigo amiga ne ai ah eh o a hum hmm'.split(' '));
const NAO_ENTENDI = /\bnao (?:entendi|ouvi|escutei|compreendi|peguei)\b/;

const semFrasesDeVolta = (t) => t.replace(FRASES_DE_VOLTA, ' ').replace(/\s+/g, ' ').trim();

/**
 * A fala é só pergunta de volta ou pedido de repetição ("Pode repetir?", "O quê?", "Não entendi",
 * "Sim?")? Fala com resposta junto ("Tenho, por quê?", "Pode, o que precisar") não é.
 */
export function perguntaDeVolta(texto) {
  const cru = String(texto ?? '').trim();
  const s = simples(cru);
  if (!s) return false;
  const palavras = (x) => semFrasesDeVolta(x).split(' ').filter((p) => p && !VOCATIVOS.has(p));
  // "Sim?" sozinho é o "o quê?" de quem não ouviu, nunca o sim (o "Pode?" com entonação fica sim).
  const interrogacao = /\?\s*$/.test(cru);
  if (interrogacao && palavras(s).join(' ') === 'sim') return true;
  const deVolta = (p) => PALAVRAS_DE_VOLTA.has(p) && (interrogacao || !SO_COM_INTERROGACAO.has(p));
  const t = concordancia(cru);
  const resto = palavras(t);
  const tinha = semFrasesDeVolta(t) !== t || resto.some(deVolta);
  return tinha && resto.every(deVolta);
}

/**
 * A pergunta do rosto (a fala da IA) pela frase do prompt (PERGUNTA_ROSTO em prompt.js: "Você
 * autoriza cadastrar o seu rosto no reconhecimento facial…"): "autoriza" + rosto/reconhecimento
 * facial. Revisão final I3: "pode/posso + rosto" não basta — a orientação da foto ("pode aproximar
 * o rosto da câmera?") não é a pergunta, e o "tá" dito a ela não pode rebaixar o sim já dado.
 */
const PERGUNTA_ROSTO = /\bautoriza\b.*\b(rosto|reconhecimento facial)\b/;
/** A pergunta da idade pela frase do prompt (PERGUNTA_IDADE: "Você tem 18 anos ou mais?"). */
// Revisão N3 (12/12): "A senhora tem mais de 18 anos?" também é a pergunta (sem contar, a foto seguia
// sem conferência nenhuma). Desencontros (12/12): "Você tem mais de 18?", "dezoito ou mais?" e "Você é
// maior?" também (quem já tinha dito "tenho trinta" ouvia a pergunta de novo), e a repetição da idade
// cortada ("Pode repetir a sua idade começando com eu tenho?", agente.js).
const PERGUNTA_IDADE = /\btem (mais de )?(18|dezoito) anos\b|\btem mais de (18|dezoito)\b|\b(18|dezoito)( anos)? ou mais\b|\b(e|voce e|ja e|senhora e|senhor e) maior( de (idade|18|dezoito))?$|\bqual (e )?a sua idade\b|\bquantos anos (voce|o senhor|a senhora) tem\b|\brepetir a sua idade\b/;
/**
 * Depois de uma pergunta de volta, a fala da IA que ainda é sobre a pergunta (explicação ou a mesma
 * pergunta com outras palavras: "É para entrar pelo reconhecimento facial. Você autoriza?") não fecha a
 * resposta; a que muda de assunto fecha. A frase do prompt não é exigida aqui: sem a pergunta de volta
 * antes, "…reconhecimento facial, se o morador autoriza…" não é a pergunta.
 */
const SOBRE_ROSTO = /\b(rosto|reconhecimento|facial|biometria|autoriza|permite|aceita|concorda)\b/;
const SOBRE_IDADE = /\b(anos|idade|maior|dezoito|18)\b/;
const OUTRO_ASSUNTO = /\bsem o reconhecimento facial\b|\b(motivo|documento|cpf|rg|nome|unidade|bloco|apartamento|empresa)\b/;

/** Sim claro: uma palavra de sim e nenhuma negação na mesma fala (sem a pergunta de volta). */
export function respostaSim(texto) {
  const s = simples(texto);
  if (!s || perguntaDeVolta(texto) || NAO_ENTENDI.test(s) || DUVIDA.test(s)) return false;
  const t = semFrasesDeVolta(concordancia(texto));
  return !!t && (SIM.test(t) || SIM_EXTRA.test(t) || SO_HUM_HUM.test(t)) && !NEGACAO.test(t);
}

const UNIDADES = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 };
const DEZ_A_DEZENOVE = { dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19 };
const DEZENAS = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };

/** Abaixo disto a idade dita é tratada como corte do reconhecimento ("[vinte e] dois anos"). */
export const IDADE_MINIMA_PLAUSIVEL = 12;
const IDADE_MAXIMA_PLAUSIVEL = 120;

// Desencontros (12/12): "vou fazer 18", "quase 18", "faço 18 mês que vem" é quem ainda tem 17 — era lido
// como 18 e a foto do adolescente saía. Vale para o número logo depois do verbo/"quase" ou antes de "mês
// que vem"; "acabei de fazer 18" e "faço 18 hoje" já são 18.
const A_FAZER_ANTES = new Set(['quase', 'faco', 'fazendo', 'fazer', 'completo', 'completar', 'completando']);
// Integração (12/12): "vou pra 18", "indo pra 18", "vou ter 18" antes; "daqui a pouco", "em março", "esse
// ano", "só em janeiro" depois — eram lidos como 18. "Fiz 18 em março" (passado) já é 18.
const A_FAZER_ANTES_2 = /\b(?:(?:vou|indo|vai) (?:pra|para)|vou ter|vai ter)$/;
const MESES = 'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
const A_FAZER_DEPOIS = new RegExp(`^(?:anos )?(?:(?:n[oa] )?(?:mes|semana|ano) que vem|amanha|(?:so |somente |apenas )?(?:daqui|em (?:${MESES})|n[oa] (?:${MESES}|fim do ano|final do ano)|esse ano|este ano|no fim do ano|no final do ano|ano que vem|mes que vem))\\b`);
const JA_FEZ = /\b(?:acab(?:ei|ou)|fiz|fez|completei|completou)\b/;
const CORRECAO = new Set(['digo', 'alias', 'errei', 'perdao', 'desculpa', 'desculpe']);

/**
 * As idades ditas numa fala pontuada, em ordem: { idade, ini, fim, aFazer } (ini/fim: índices dos
 * tokens). "um"/"uma" só contam antes de "ano(s)" (sim-nao 12/12: "Um, tenho" é o uhum do ASR, e "um
 * minuto" não é idade); ano de nascimento ("nasci em 98", "sou de 85") não é idade.
 */
function idadesDitas(p) {
  const tk = p.split(' ');
  const out = [];
  const aFazer = (ini, fim) => {
    const antes = tk.slice(Math.max(0, ini - 2), ini).filter((w) => w !== ',');
    const depois = tk.slice(fim + 1, fim + 5).filter((w) => w !== ',').join(' ');
    if (/^hoje\b/.test(depois) || JA_FEZ.test(tk.slice(Math.max(0, ini - 4), ini).join(' '))) return false;
    return antes.some((w) => A_FAZER_ANTES.has(w)) || A_FAZER_ANTES_2.test(antes.join(' ')) || A_FAZER_DEPOIS.test(depois);
  };
  for (let i = 0; i < tk.length; i += 1) {
    const w = tk[i];
    let idade = null;
    let fim = i;
    if (/^\d{1,3}$/.test(w)) idade = Number(w);
    else if (DEZ_A_DEZENOVE[w] != null) idade = DEZ_A_DEZENOVE[w];
    else if (DEZENAS[w] != null) {
      const u = tk[i + 1] === 'e' ? UNIDADES[tk[i + 2]] : undefined;
      idade = DEZENAS[w] + (u ?? 0);
      if (u != null) fim = i + 2;
    } else if (UNIDADES[w] != null && (!['um', 'uma'].includes(w) || /^anos?$/.test(tk[i + 1] ?? ''))) idade = UNIDADES[w];
    if (idade == null) continue;
    const ano = /\b(nasci em|nasci no ano de|sou de|ano de)$/.test(tk.slice(Math.max(0, i - 4), i).filter((x) => x !== ',').join(' '));
    if (!ano && idade <= IDADE_MAXIMA_PLAUSIVEL) out.push({ idade, ini: i, fim, aFazer: aFazer(i, fim) });
    i = fim;
  }
  return out;
}

/**
 * A idade que vale numa fala: a primeira — ou a última, quando a pessoa se corrige ("dezessete, não,
 * vinte e sete"; "trinta... não, trinta e um"). Número abaixo de 12 só vale sem outro plausível ("dois
 * minutos, tenho trinta"). null sem número.
 */
function idadeDaFala(texto) {
  const p = pontuada(texto);
  const todas = idadesDitas(p);
  if (!todas.length) return null;
  const plausiveis = todas.filter((x) => x.idade >= IDADE_MINIMA_PLAUSIVEL);
  const lista = plausiveis.length ? plausiveis : todas;
  const [primeira, ultima] = [lista[0], lista[lista.length - 1]];
  if (primeira === ultima) return primeira;
  return corrigiu(p.split(' ').slice(primeira.fim + 1, ultima.ini)) ? ultima : primeira;
}

/**
 * Integração (12/12): a idade escolhida (a primeira, sem correção) tem outra idade plausível menor de 18
 * na mesma fala ("meu pai tem 45, eu tenho 16"; "tenho 40, vim com meu filho de 15")? Então não se sabe
 * de quem é cada uma, e a maioridade não sai da primeira.
 */
function idadesDoutroLado(p, escolhida) {
  const plausiveis = idadesDitas(p).filter((x) => x.idade >= IDADE_MINIMA_PLAUSIVEL);
  if (plausiveis[0]?.ini !== escolhida.ini) return false; // a correção ("dezessete, não, vinte e sete") decide
  return plausiveis.some((x) => x !== plausiveis[0] && x.idade - (x.aFazer ? 1 : 0) < 18);
}

// Revisão (12/12): entre o marcador da correção e a idade nova só cabe "eu tenho", "sou", "na verdade"
// ou um vocativo; e ninguém de terceira pessoa no meio — "Tenho 17. Não, quem vai entrar é meu pai, ele
// tem 45" e "Dezessete. Não, mas minha mãe tem quarenta" davam maior com a idade de outra pessoa.
const ENTRE_CORRECAO_E_IDADE = new Set('tenho eu sou e na verdade moca moco senhor senhora meu mano cara'.split(' '));
const TERCEIRA_PESSOA = new Set('ele ela eles elas pai mae irmao irma filho filha'.split(' '));

/** Os tokens entre duas idades são a correção da primeira ("dezessete, não, vinte e sete")? */
function corrigiu(meio) {
  let fim = -1;
  meio.forEach((w, k) => {
    if (CORRECAO.has(w) || (w === 'nao' && meio[k + 1] === ',')) fim = k + 1;
    if (['quer dizer', 'ou melhor', 'na verdade'].includes(`${w} ${meio[k + 1]}`)) fim = k + 2;
  });
  if (fim < 0 || meio.some((w) => TERCEIRA_PESSOA.has(w))) return false;
  const depois = meio.slice(fim).filter((w) => w !== ',');
  return depois.length <= 2 && depois.every((w) => ENTRE_CORRECAO_E_IDADE.has(w));
}

/** A idade dita (algarismos ou por extenso: "dezessete", "vinte e cinco"); null sem número. */
export function idadeDita(texto) {
  return idadeDaFala(texto)?.idade ?? null;
}

/** A idade em anos pelo que a pessoa disse ("quase 40" → 39); null sem número. */
function idadeEmAnos(texto) {
  const d = idadeDaFala(texto);
  return d == null ? null : d.idade - (d.aFazer ? 1 : 0);
}

/** "Sou maior de idade", "de menor": a resposta sem número que diz a maioridade com todas as letras. */
const IDADE_EXPLICITA = /\b(?:maior|menor) de idade\b|\bde (?:maior|menor)\b|\bsou (?:maior|menor)\b/;

/**
 * Palavras de uma resposta de maioridade sem número (N3, 12/12): o sim, o verbo da pergunta e o que
 * costuma vir junto ("tenho sim", "sou maior de idade", "já tenho", "com certeza").
 */
const PALAVRAS_DA_IDADE = new Set(
  'sim pode claro uhum aham ahan aha unhum tenho sou maior de idade mais anos ja com certeza isso eu e o a ok certo exato correto afirmativo'.split(' '),
);
/**
 * Revisão N3 (12/12): "Sim, senhora.", "Tenho sim, moça.", "Claro que sim.", "Tá, tenho." ficavam
 * ambíguas e o adulto que consentiu saía sem o facial. Vocativo e enchimento não mudam a resposta (mas
 * sozinhos não são sim: "Tá." continua ambígua); "lógico", "óbvio", "positivo" são o sim.
 * Desencontros (12/12): também o "ah/hum/um" do começo, o regionalismo, o carinho ("minha filha") e a
 * reclamação de quem já respondeu ("já falei que tenho", "tenho sim, obrigado"). "Faz tempo." e "Tudo
 * bem." sozinhos continuam ambíguas (falta o sim ou o verbo).
 */
const ENCHIMENTO_DA_IDADE = new Set(
  ('senhor senhora moca moco mo que ne ta to tou opa uai beleza pois tirar foto pra ah ahn eh hum hmm um '
    + 'olha entao ue po viu cara mano parceiro brother rapaz querida querido minha meu filha filho dona seu '
    + 'falei disse obrigado obrigada favor por porque bom tudo bem muito faz tempo suave tranquilo amigo amiga '
    + 'gracas deus oxe oxente bah tche so').split(' '),
);
const SIM_DA_IDADE = /\b(logico|obvio|positivo|perfeitamente|exato|correto|afirmativo|aha)\b/;
for (const p of ['logico', 'obvio', 'positivo', 'perfeitamente']) PALAVRAS_DA_IDADE.add(p);

/**
 * Desencontros (12/12): expressões com "sem"/"nem"/"não" que não negam a idade. "Sem dúvida", "como
 * não", "não sou menor, não" (a negação dupla) e "não sou mais criança" são o sim; "nem me fala", "nem
 * parece", "sem problema", "deixa eu ver" não dizem nada — viravam 'menor' e o adulto perdia o facial.
 */
const IDADE_SIM_IDIOMA = /\b(?:sem duvidas?(?: nenhuma| alguma)?|como nao|nao sou (?:de )?(?:menor|crianca)(?: de idade)? ,? ?nao|nao sou mais (?:crianca|de menor))\b/g;
const IDADE_NEUTRA = /\b(?:nem me fala|nem fala|nem pergunta|nem parece|sem problemas?(?: nenhum)?|nao tem problemas?(?: nenhum)?|nao me importo|nao se preocupe|deixa eu (?:ver|pensar)|deixa ver)\b/g;
// "Não sou menor" sem a negação dupla: sem pontuação, "não, sou menor" é igual. Com outro sim na fala
// ("claro, não sou menor") é o sim; sozinho, a IA pergunta a idade (o número decide).
const NAO_SOU_MENOR = /\bnao sou (?:de )?(?:menor|crianca)(?: de idade)?\b/;
const NAO_SOU_MENOR_G = new RegExp(NAO_SOU_MENOR.source, 'g');
const OUTRO_SIM_DA_IDADE = /\b(sim|claro|tenho|logico|obvio|positivo|certeza|uhum|aham|maior)\b/;
// "Não tenho 18", "ainda não fiz 18": o 18 dito é o que falta.
const NAO_TEM = /\bnao tenho\b|\btenho nao\b|\bainda nao\b|\bnem tenho\b|\bnao sou maior\b|\bnao fiz\b|\bnao cheguei\b/;
/**
 * Integração (12/12): a negação DEPOIS do número, comum no pt-BR — "Dezoito não, moça.", "Não, 18 não.",
 * "Tenho 18 não.", "Tenho dezoito anos não.", "Mais de 18 não." — nega a idade dita (o número vencia a
 * negação e o rosto do adolescente ia ao facial). Só o "não" que fecha a frase (pausa ou fim): "tenho 40,
 * não tenho problema" é outra coisa. A correção para outra idade ("18 não, 28") já escolheu a última.
 */
function negadaDepois(p, d) {
  const tk = p.split(' ');
  let k = d.fim + 1;
  while (tk[k] === ',' || tk[k] === 'anos' || tk[k] === 'ainda') k += 1;
  return tk[k] === 'nao' && (k + 1 >= tk.length || tk[k + 1] === ',');
}

/**
 * Resposta à pergunta da idade: 'maior', 'menor' ou 'ambigua'. Número dito ≥ 18 → 'maior' (vence a
 * negação idiomática: "tenho 40, nem parece"); abaixo → 'menor'. Sem número, negação ou "menor" →
 * 'menor', e só é 'maior' quando todas as palavras são de sim ou da idade, com um sim ou o verbo da
 * pergunta ("Tenho." / "Sou maior." são o sim natural em pt-BR, I3). N3 (12/12, chamada 136): "tenho
 * six seven" passava pelo "tenho"; palavra estranha, pergunta de volta ou dúvida ("acho que sim")
 * deixam a resposta ambígua.
 * Revisão 12/12: `exigeNumero` (a pergunta aberta, "Qual a sua idade?") — sem número nem "maior/menor de
 * idade" a resposta é ambígua: o "Eu tenho." com o número cortado não é o sim da pergunta de sim ou não.
 * Integração (12/12): duas idades sem correção, uma de cada lado do 18 ("meu pai tem 45, eu tenho 16"),
 * não escolhem a primeira: a primeira menor decide 'menor'; senão fica ambígua (a IA pergunta).
 */
export function avaliarIdade(texto, { exigeNumero = false } = {}) {
  if (perguntaDeVolta(texto)) return 'ambigua';
  let p = semFrasesDeVolta(pontuada(texto)).replace(IDADE_SIM_IDIOMA, ' sim ').replace(IDADE_NEUTRA, ' ');
  if (NAO_SOU_MENOR.test(p)) {
    const outro = semVirgula(p.replace(NAO_SOU_MENOR_G, ' '));
    p = p.replace(NAO_SOU_MENOR_G, OUTRO_SIM_DA_IDADE.test(outro) ? ' sim ' : ' duvida ');
  }
  const t = semVirgula(p);
  if (!t) return 'ambigua';
  if (exigeNumero && !idadesDitas(p).length && !IDADE_EXPLICITA.test(t)) return 'ambigua';
  const d = idadeDaFala(p);
  // 12/12 (dono): "tenho 22 anos" já é maior. Mas o ASR corta o começo ("vinte e dois anos" vira "dois
  // anos", chamada 204) e o 2 virava menor: idade abaixo de 12 é corte, não criança no interfone —
  // a IA pergunta de novo.
  if (d != null) {
    if (d.idade < IDADE_MINIMA_PLAUSIVEL) return 'ambigua';
    if (/\bmenos de\b/.test(t)) return d.idade <= 18 ? 'menor' : 'ambigua';
    if (d.idade === 18 && NAO_TEM.test(t)) return 'menor';
    if (negadaDepois(p, d)) return d.idade <= 18 ? 'menor' : 'ambigua';
    const anos = d.idade - (d.aFazer ? 1 : 0);
    if (anos >= 18 && idadesDoutroLado(p, d)) return 'ambigua';
    return anos >= 18 ? 'maior' : 'menor';
  }
  if (NEGACAO.test(t) || /\bmenor\b/.test(t)) return 'menor';
  // Desencontros (12/12): "Menos." é a resposta de quem não tem 18 ("18 anos ou mais?").
  if (/^(?:eu )?(?:tenho )?menos$/.test(t.split(' ').filter((w) => !ENCHIMENTO_DA_IDADE.has(w)).join(' '))) return 'menor';
  if (!t.split(' ').every((w) => PALAVRAS_DA_IDADE.has(w) || ENCHIMENTO_DA_IDADE.has(w))) return 'ambigua';
  // Revisão do resgate da cauda (12/12): "Mais." / "Ou mais." sozinhos são exatamente o eco do fim da pergunta
  // ("...18 anos ou mais?") voltando pelo microfone do facial — ambígua, a IA pergunta de novo. Com outra
  // palavra ("Bem mais", "Tenho mais", "Muito mais, moça") segue o sim natural.
  if (/^(?:(?:ou )?mais ?)+$/.test(t.trim())) return 'ambigua';
  // "Maior." e "Mais." (desencontros 12/12) são a resposta natural a "18 anos ou mais?".
  return SIM.test(t) || SIM_DA_IDADE.test(t) || /\b(tenho|sou|maior|mais)\b/.test(t) || /\bcom certeza\b/.test(t) ? 'maior' : 'ambigua';
}

/**
 * A resposta do visitante à ÚLTIMA pergunta que casa com `pergunta`: as falas do visitante depois
 * dela até a próxima fala da IA (um pedaço sem "?" da mesma pergunta, antes da resposta, não
 * fecha; avisos [sistema] não contam). Sem a pergunta ou sem resposta: null.
 * Desencontros (12/12): a pergunta de volta ("O quê?", "Pode repetir?") não é a resposta — a fala da IA
 * que repete ou explica (`sobre`) não fecha, e vale a resposta seguinte. Revisão (12/12): a pergunta
 * irmã (`irma`: a da idade para o rosto e vice-versa) fecha mesmo falando do mesmo assunto — "Para o
 * reconhecimento facial, você tem 18 anos ou mais?" → "Sim" virava o sim ao rosto.
 */
function respostaA(transcricao, pergunta, sobre, irma) {
  let i = -1;
  for (let k = transcricao.length - 1; k >= 0; k -= 1) {
    const f = transcricao[k];
    if (f?.papel === 'ia' && pergunta.test(simples(f.texto))) { i = k; break; }
  }
  if (i < 0) return null;
  let falas = [];
  let deVolta = false;
  for (let k = i + 1; k < transcricao.length; k += 1) {
    const f = transcricao[k];
    if (f?.papel === 'ia') {
      const texto = String(f.texto ?? '');
      if ((falas.length && falas.every(perguntaDeVolta)) || (deVolta && !falas.length)) {
        const s = simples(texto);
        if (sobre.test(s) && !OUTRO_ASSUNTO.test(s) && !irma.test(s)) { falas = []; deVolta = true; continue; }
        break;
      }
      // Pedaço da mesma pergunta ("Responda sim ou não.") continua; outra pergunta (com "?") ou
      // qualquer fala da IA depois da resposta fecha.
      if (falas.length || texto.includes('?')) break;
      continue;
    }
    if (f?.papel === 'visitante' && String(f.texto ?? '').trim()) falas.push(String(f.texto).trim());
  }
  const respostas = falas.filter((f) => !perguntaDeVolta(f));
  return (respostas.length ? respostas : falas).join(' ') || null;
}

/**
 * Quantas vezes a IA fez a pergunta. A repetição pedida pelo visitante ("Como?" → a mesma pergunta) não
 * conta (desencontros 12/12): ela gastava a única nova pergunta do agente. Integração (12/12): a repetição
 * sem nenhuma fala do visitante desde a anterior (a do silêncio, agente.js) também não conta — ela gastava a
 * chance da resposta ambígua, e a dúvida seguinte já tirava o rosto.
 */
function contarPerguntas(lista, pergunta) {
  let n = 0;
  let antes = false;
  let ultima = null;
  for (const f of lista) {
    if (f?.papel === 'visitante' && String(f.texto ?? '').trim()) ultima = f.texto;
    else if (f?.papel === 'ia' && pergunta.test(simples(f.texto))) {
      if (!(antes && (ultima == null || perguntaDeVolta(ultima)))) n += 1;
      antes = true;
      ultima = null;
    }
  }
  return n;
}

const alternativas = (o) => Object.keys(o).join('|');
const NUMERO_FALADO = `(?:\\d{1,3}|(?:${alternativas(DEZENAS)})(?: e (?:${alternativas(UNIDADES)}))?|${alternativas(DEZ_A_DEZENOVE)}|${alternativas(UNIDADES)})`;
/**
 * A fala do sim ao rosto fala da idade de quem responde: "tenho/fiz/tô com N", "sou (de) maior/menor".
 * Número solto não é idade ("Pode, é pro apartamento 12", "Sim, bloco 2") e o "menor" de outra pessoa
 * também não ("o meu filho é menor"): sem isso, a IA pergunta a idade. Revisão (12/12): só a primeira
 * pessoa, com "anos" ou a pausa depois do número — "minha mãe tem 40 anos", "conheço ele há 20 anos",
 * "vim com 20 caixas" e "tenho 20 caixas" levavam a foto sem a pergunta e a idade de outra coisa à prova.
 */
const IDADE_NO_ROSTO = new RegExp(`\\b(?:tenho|fiz|faco|completei|to com|tou com|estou com)(?: quase)? ${NUMERO_FALADO}(?= anos\\b| ,|$| ainda\\b| sim\\b)|\\bsou (?:de )?(?:maior|menor)\\b`);
// Outra pessoa (ou outro tempo) antes da idade: "ele tem 40 e eu tenho 16" fica para a pergunta.
const OUTRA_PESSOA_ANTES = /\b(?:ha|faz|tem|ele|ela|meu|minha)\b/;

/**
 * A idade dita junto do sim ao rosto ("Pode, tenho 35 anos", "Sim, sou maior de idade"): desencontros
 * 12/12 — a IA perguntava "Você tem 18 anos ou mais?" a quem já tinha dito. Só a fala que fala da idade
 * de quem responde (IDADE_NO_ROSTO); "Pode." sozinho não é idade.
 */
function idadeNoSimDoRosto(lista) {
  const fala = respostaA(lista, PERGUNTA_ROSTO, SOBRE_ROSTO, PERGUNTA_IDADE);
  if (fala == null) return null;
  const p = pontuada(fala);
  const m = IDADE_NO_ROSTO.exec(p);
  return m && !OUTRA_PESSOA_ANTES.test(p.slice(0, m.index)) ? fala : null;
}

/**
 * A resposta da idade: a da pergunta da idade ou, sem ela, a idade dita no sim ao rosto. Revisão
 * (12/12): a pergunta feita e ainda sem resposta não cai na fala do rosto.
 */
function respostaDaIdade(lista) {
  if (lista.some((f) => f?.papel === 'ia' && PERGUNTA_IDADE.test(simples(f.texto)))) return respostaA(lista, PERGUNTA_IDADE, SOBRE_IDADE, PERGUNTA_ROSTO);
  return idadeNoSimDoRosto(lista);
}

/**
 * Revisão 12/12: a muleta "Qual a sua idade? Pode responder começando com eu tenho." é pergunta aberta — o
 * "Eu tenho." (com o número cortado pelo meio-duplex, ou ainda por vir) não é o sim da pergunta de sim ou
 * não e passava como maior. Depois de uma pergunta aberta, só o número ou o "maior de idade" respondem.
 */
// Integração (12/12): a repetição da idade cortada ("Pode repetir a sua idade começando com eu tenho?") também.
const PERGUNTA_ABERTA = /\bqual (e )?a sua idade\b|\bquantos anos\b|\brepetir a sua idade\b/;
function avaliarRespostaDaIdade(lista, resposta) {
  if (resposta == null) return 'ambigua';
  let aberta = false;
  for (let k = lista.length - 1; k >= 0; k -= 1) {
    const t = lista[k]?.papel === 'ia' ? simples(lista[k].texto) : '';
    if (PERGUNTA_IDADE.test(t)) { aberta = PERGUNTA_ABERTA.test(t); break; }
  }
  return avaliarIdade(resposta, { exigeNumero: aberta });
}

/**
 * A pergunta da idade na conversa (N3, 12/12): quantas vezes a IA perguntou, a resposta à última vez
 * e a avaliação dela (sem resposta: 'ambigua'). O agente confere antes da foto. `corte: true` quando a
 * resposta ficou ambígua por um número abaixo de 12 ("dois anos" era "vinte e dois", desencontros 12/12).
 */
export function idadeNaFala(transcricao) {
  const lista = Array.isArray(transcricao) ? transcricao : [];
  const perguntas = contarPerguntas(lista, PERGUNTA_IDADE);
  const resposta = respostaDaIdade(lista);
  const avaliacao = avaliarRespostaDaIdade(lista, resposta);
  const corte = avaliacao === 'ambigua' && resposta != null && (idadeDita(resposta) ?? IDADE_MINIMA_PLAUSIVEL) < IDADE_MINIMA_PLAUSIVEL;
  // Ciclos 14/12 (item 12): a mesma idade abaixo do corte dita de novo depois do pedido "começando com eu tenho"
  // não é corte do reconhecimento, é criança de verdade — menor, sem a 3ª pergunta.
  if (corte && repetiuIdadeDeCrianca(lista, resposta)) return { perguntas, resposta, avaliacao: 'menor' };
  return { perguntas, resposta, avaliacao, ...(corte ? { corte } : {}) };
}

// Ciclos 14/12 (item 12): a 2ª resposta precisa ter "tenho" ou "ano(s)" — um "dois" solto continua sendo corte.
const IDADE_AFIRMADA = /\b(tenho|anos?)\b/;
function repetiuIdadeDeCrianca(lista, resposta) {
  const respostas = []; // as falas do visitante depois de cada pergunta da idade
  for (const f of lista) {
    if (f?.papel === 'ia' && PERGUNTA_IDADE.test(simples(f.texto))) respostas.push([]);
    else if (f?.papel === 'visitante' && respostas.length) respostas[respostas.length - 1].push(String(f.texto ?? ''));
  }
  if (respostas.length < 2) return false;
  const [anterior, ultima] = [respostas[respostas.length - 2].join(' '), respostas[respostas.length - 1].join(' ')];
  const idade = idadeDita(resposta);
  return idade != null && idadeDita(anterior) === idade && IDADE_AFIRMADA.test(simples(ultima));
}

/**
 * A pergunta do rosto na conversa (revisão N3, 12/12): quantas vezes a IA perguntou, a resposta à
 * última vez e a avaliação: 'sim' (sim claro, sem negação), 'nao' (negação sem sim) ou 'ambigua'
 * (sem pergunta, sem resposta, dúvida, pergunta de volta, ou sim com negação, como "pode sem foto"). O
 * agente confere antes da foto: sem um sim claro, a biometria não é capturada.
 */
export function rostoNaFala(transcricao) {
  const lista = Array.isArray(transcricao) ? transcricao : [];
  const perguntas = contarPerguntas(lista, PERGUNTA_ROSTO);
  const resposta = perguntas ? respostaA(lista, PERGUNTA_ROSTO, SOBRE_ROSTO, PERGUNTA_IDADE) : null;
  let avaliacao = 'ambigua';
  if (resposta != null && respostaSim(resposta)) avaliacao = 'sim';
  else if (resposta != null) {
    // A negação olha a fala como veio (sem a concordância): "com certeza não" e "sem foto, sem
    // problema" continuam não; o pedido de repetição sai antes ("Não entendi" não é recusa).
    // Revisão (12/12): "Não sei" é dúvida (a IA pergunta de novo), não recusa.
    const r = semFrasesDeVolta(porQueNaoDuvida(resposta)).replace(DUVIDA_G, ' ');
    if (NEGACAO.test(r) && !SIM.test(r)) avaliacao = 'nao';
  }
  return { perguntas, resposta, avaliacao };
}

/**
 * As respostas do visitante às perguntas do rosto e da idade, só o texto (sem avaliar). 12/12 (revisão
 * da integração): o agente monta a prova do consentimento com isto sobre a transcrição JÁ mascarada
 * (mascararTranscricao, a mesma regra da transcrição guardada); a decisão segue na bruta.
 */
export function respostasDoConsentimento(transcricao) {
  const lista = Array.isArray(transcricao) ? transcricao : [];
  return { rosto: respostaA(lista, PERGUNTA_ROSTO, SOBRE_ROSTO, PERGUNTA_IDADE), idade: respostaDaIdade(lista) };
}

/**
 * Confere o que o modelo mandou em `avisar_morador` contra a transcrição. Só rebaixa (true → false),
 * nunca promove. `prova`: a fala que manteve cada verdadeiro (null quando não manteve).
 */
export function conferirConsentimento(transcricao, args) {
  const lista = Array.isArray(transcricao) ? transcricao : [];
  const falaRosto = args?.consentimento_rosto === true ? respostaA(lista, PERGUNTA_ROSTO, SOBRE_ROSTO, PERGUNTA_IDADE) : null;
  const rosto = falaRosto != null && respostaSim(falaRosto);
  const falaIdade = rosto && args?.maior_idade === true ? respostaDaIdade(lista) : null;
  const maior = avaliarRespostaDaIdade(lista, falaIdade) === 'maior';
  const anos = maior ? idadeEmAnos(falaIdade) : null;
  return {
    consentimento_rosto: rosto,
    maior_idade: maior,
    // 12/12 (dono): a idade dita fica anotada na prova ("tenho 22" → 22), além da fala.
    prova: { rosto: rosto ? falaRosto : null, idade: maior ? falaIdade : null, ...(anos != null && anos >= 18 ? { idade_anos: anos } : {}) },
  };
}
