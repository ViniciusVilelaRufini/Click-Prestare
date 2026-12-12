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
export const VERSAO_PERGUNTAS_CONSENTIMENTO = 'voz-2026-12-12';

/** Sem acento, minúsculas, só letras, números e espaço. */
function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SIM = /\b(sim|pode|autorizo|claro|uhum|aham|ahan|unhum)\b/;
// "sem" conta como negação ("pode sem foto", "prefiro sem"); "não tem problema" fica falso (na dúvida).
const NEGACAO = /\b(nao|nem|nunca|jamais|negativo|sem|deixa)\b/;
/**
 * A pergunta do rosto (a fala da IA) pela frase do prompt (PERGUNTA_ROSTO em prompt.js: "Você
 * autoriza cadastrar o seu rosto no reconhecimento facial…"): "autoriza" + rosto/reconhecimento
 * facial. Revisão final I3: "pode/posso + rosto" não basta — a orientação da foto ("pode aproximar
 * o rosto da câmera?") não é a pergunta, e o "tá" dito a ela não pode rebaixar o sim já dado.
 */
const PERGUNTA_ROSTO = /\bautoriza\b.*\b(rosto|reconhecimento facial)\b/;
/** A pergunta da idade pela frase do prompt (PERGUNTA_IDADE: "Você tem 18 anos ou mais?"). */
const PERGUNTA_IDADE = /\btem (18|dezoito) anos\b|\b(18|dezoito) anos ou mais\b|\b(e|voce e) maior de idade$/;

/** Sim claro: uma palavra de sim e nenhuma negação na mesma fala. */
export function respostaSim(texto) {
  const t = simples(texto);
  return !!t && SIM.test(t) && !NEGACAO.test(t);
}

const UNIDADES = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 };
const DEZ_A_DEZENOVE = { dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19 };
const DEZENAS = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };

/** A primeira idade dita (algarismos ou por extenso: "dezessete", "vinte e cinco"); null sem número. */
export function idadeDita(texto) {
  const t = simples(texto);
  const d = /\b(\d{1,3})\b/.exec(t);
  if (d) return Number(d[1]);
  const p = t.split(' ');
  for (let i = 0; i < p.length; i += 1) {
    if (DEZ_A_DEZENOVE[p[i]] != null) return DEZ_A_DEZENOVE[p[i]];
    if (DEZENAS[p[i]] != null) {
      const u = p[i + 1] === 'e' ? UNIDADES[p[i + 2]] : undefined;
      return DEZENAS[p[i]] + (u ?? 0);
    }
    if (UNIDADES[p[i]] != null) return UNIDADES[p[i]];
  }
  return null;
}

/**
 * Maioridade dita: número ≥ 18, "tenho"/"sou" ou "de maior" sem negação; número < 18 ou "menor" →
 * falso. "Tenho." / "Sou maior." repetem o verbo da pergunta: em pt-BR é o sim natural (I3).
 */
function respostaMaior(texto) {
  const t = simples(texto);
  if (!t || NEGACAO.test(t) || /\bmenor\b/.test(t)) return false;
  const idade = idadeDita(t);
  if (idade != null) return idade >= 18;
  return SIM.test(t) || /\b(tenho|sou)\b/.test(t) || /\bde maior\b|\bmaior de idade\b/.test(t);
}

/**
 * A resposta do visitante à ÚLTIMA pergunta que casa com `pergunta`: as falas do visitante depois
 * dela até a próxima fala da IA (um pedaço sem "?" da mesma pergunta, antes da resposta, não
 * fecha; avisos [sistema] não contam). Sem a pergunta ou sem resposta: null.
 */
function respostaA(transcricao, pergunta) {
  let i = -1;
  for (let k = transcricao.length - 1; k >= 0; k -= 1) {
    const f = transcricao[k];
    if (f?.papel === 'ia' && pergunta.test(simples(f.texto))) { i = k; break; }
  }
  if (i < 0) return null;
  const falas = [];
  for (let k = i + 1; k < transcricao.length; k += 1) {
    const f = transcricao[k];
    if (f?.papel === 'ia') {
      // Pedaço da mesma pergunta ("Responda sim ou não.") continua; outra pergunta (com "?") ou
      // qualquer fala da IA depois da resposta fecha.
      if (falas.length || String(f.texto ?? '').includes('?')) break;
      continue;
    }
    if (f?.papel === 'visitante' && String(f.texto ?? '').trim()) falas.push(String(f.texto).trim());
  }
  return falas.length ? falas.join(' ') : null;
}

/**
 * Confere o que o modelo mandou em `avisar_morador` contra a transcrição. Só rebaixa (true → false),
 * nunca promove. `prova`: a fala que manteve cada verdadeiro (null quando não manteve).
 */
export function conferirConsentimento(transcricao, args) {
  const lista = Array.isArray(transcricao) ? transcricao : [];
  const falaRosto = args?.consentimento_rosto === true ? respostaA(lista, PERGUNTA_ROSTO) : null;
  const rosto = falaRosto != null && respostaSim(falaRosto);
  const falaIdade = rosto && args?.maior_idade === true ? respostaA(lista, PERGUNTA_IDADE) : null;
  const maior = falaIdade != null && respostaMaior(falaIdade);
  return {
    consentimento_rosto: rosto,
    maior_idade: maior,
    prova: { rosto: rosto ? falaRosto : null, idade: maior ? falaIdade : null },
  };
}
