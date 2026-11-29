// Consentimento do rosto e maioridade conferidos na FALA do visitante (leva 2, D; auditoria C1).
// O modelo escolhe consentimento_rosto/maior_idade pelo que ELE ouviu ("pode sem foto", "tá",
// "uhum" viravam true): biometria é dado sensível (LGPD art. 11), então o agente confere a
// transcrição antes de mandar o pedido. Só mantém verdadeiro com um sim claro e nenhuma negação
// na resposta do visitante à pergunta; na dúvida, falso. A fala que justificou o sim é a prova
// (vai para o log, mascarada).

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
/** A pergunta do rosto (a fala da IA): "autoriza/posso/pode … rosto/reconhecimento facial". */
const PERGUNTA_ROSTO = /\b(autoriza|posso|pode)\b.*\b(rosto|reconhecimento facial)\b|\b(rosto|reconhecimento facial)\b.*\b(autoriza|posso|pode)\b/;
const PERGUNTA_IDADE = /\b(18|dezoito) anos\b|\bmaior de idade\b/;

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

/** Maioridade dita: número ≥ 18 ou "de maior" sem negação; número < 18 ou "menor" → falso. */
function respostaMaior(texto) {
  const t = simples(texto);
  if (!t || NEGACAO.test(t) || /\bmenor\b/.test(t)) return false;
  const idade = idadeDita(t);
  if (idade != null) return idade >= 18;
  return SIM.test(t) || /\bde maior\b|\bmaior de idade\b/.test(t);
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
