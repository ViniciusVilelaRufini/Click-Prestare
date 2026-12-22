// Agente da portaria virtual: um por chamada. Liga o canal do facial a um canal
// externalMedia (ulaw) e este ao motor de voz, com o prompt e as ferramentas
// da portaria, e cuida dos limites da conversa:
//   facial ──ponte── canal prestare-ia-* ──UDP── midia-externa ── motor (Nova Sonic)
//            └────── canal mudo prestare-ia-ralo-* (só para a ponte ser de mistura)
// Montagem e saída da ponte (ordem provada na bancada): ponte-ia.js.
// A IA nunca abre o portão (não há ferramenta para isso) e fala o aviso de
// gravação na primeira fala. O serviço (servico.js) dono da chamada recebe:
//   iniciar() → { ok, ponte }   ok false: toca o som de indisponível
//   aoTerminar({ motivo, resultado })   só depois de um iniciar com ok
//   aoChamarMorador(toqueS)             a IA chamou o morador (chamar_morador)
// Quando o agente termina sem morador, o facial já está fora da ponte (o som de
// indisponível toca nele direto); com o morador, fica na ponte com ele.
import { randomUUID } from 'node:crypto';
import { montarPrompt, abertura, montarPromptEmergencia, aberturaEmergencia, PERGUNTA_IDADE, PERGUNTA_ROSTO, FALA_SEM_ROSTO } from './prompt.js';
import { FERRAMENTAS, LIMITES_PADRAO, criarExecutor } from './ferramentas.js';
import { custoUsd, PRECOS_USD_POR_MILHAO } from './custo.js';
import { criarPonteIa, ESPERA_ACK_MS, PREFIXO_RALO } from './ponte-ia.js';
import { vigiarMidia } from './vigia-midia.js';
import { conferirConsentimento, idadeNaFala, perguntaDeVolta, respostasDoConsentimento, rostoNaFala, VERSAO_PERGUNTAS_CONSENTIMENTO } from './consentimento.js';
import { avaliarLingua, ehNomeDoVisitante, negouPortugues, nomeEstrangeiro } from './lingua-estrangeira.js';
import { mascararTranscricao } from './mascara.js';
import { palavrasSuspeitas, orientacaoSoletrar, ORIENTACAO_REPETIR_NOME } from './nome-suspeito.js';
import { negaIdentidade } from './identidade.js';
import { lerSoletracao, formaDaJanela, trocarPelaSoletracao } from './soletracao.js';
import { afirmaAvisoAoMorador, falaCurta, nomeFoiDito, prometeAvisoAoMorador, recusouOferta, visitanteDesistiu } from './cobranca-aviso.js';

// Corte duro, independente do motor. Revisão final I5: 300 s (era 180 s) — documento, consentimento,
// idade e até 3 fotos, com a espera pelo morador contada junto, não cabiam em 3 min.
const LIMITE_MS = 300_000;
const SILENCIO_MS = 15_000;
const SILENCIO_ESPERANDO_MS = 45_000; // esperando a resposta ou o atendimento do morador
// Auditoria 30/11: depois de a IA pedir para soletrar, a pessoa demora (letra por letra, idoso).
const SILENCIO_SOLETRANDO_MS = 30_000;
/**
 * 12/12 (desencontros, tempo-turnos 0/5, fala-humana 0): o silêncio mandava despedir aos 15 s quem tinha
 * dito "peraí, vou pegar o documento", quem não ouviu a pergunta do rosto e até quem esperava a resposta
 * do morador. Agora: pedido de tempo → a janela da espera do morador (45 s) e um aviso gentil antes da
 * despedida; pergunta de documento, rosto ou idade sem resposta → a IA pergunta de novo uma vez e, com o
 * cadastro feito e a pessoa ainda no portão (revisão 12/12), segue sem o dado; pedido pendente → não
 * despede, a IA diz que segue aguardando (o teto de 300 s continua valendo; o pedido feito depois do
 * "siga sem o dado", sem a pessoa falar mais nada, despede na 2ª janela). Simplificado: sem acento,
 * minúsculo, só letra e número.
 */
const PEDE_TEMPO = /\b(?:(?<!me )esper[ae](?: ai)?|pera(?:i)?|aguard[ae]|calma ai|segura ai|aguenta ai|(?:so )?um (?:minut|moment|instant|segund)\w*|so um pouc\w*|um pouquinho|deixa eu (?:ver|pegar|procurar|olhar|achar|lembrar|conferir|abrir)|vou (?:pegar|procurar|achar|olhar|conferir|abrir)|vou ver (?:aqui|ai|no|na|isso)|(?:to|estou) (?:vendo|procurando|pegando|olhando|abrindo|achando))\b/;
const simplesFala = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A fala da IA pede um dado opcional do cadastro: documento, rosto ou idade (null se não pede). */
function dadoPedido(t) {
  if (/\bautoriza\b[^?]*\b(?:rosto|reconhecimento facial)\b/i.test(t)) return 'rosto';
  if (/\b18 anos\b|\bsua idade\b|\bquantos anos\b/i.test(t) && t.includes('?')) return 'idade';
  if (/\b(?:cpf|rg|documento|identidade)\b/i.test(t) && /\?|\b(?:diga|informe|fale|qual)\b/i.test(t) && !/\bsem (?:o )?documento\b/i.test(t)) return 'documento';
  return null;
}
const SILENCIO_DESPEDIDA = 'A pessoa ficou em silêncio. Despeça-se e encerre.';
// 22/12 (laboratório h07, 59 e 63): o nome curto ("Edson.") some inteiro no corte do começo da fala e a IA
// se despedia de quem tinha acabado de responder. Qualquer pergunta sem resposta é repetida uma vez.
const SILENCIO_REPITA = 'A pessoa não respondeu ou eu não ouvi. Diga "Não consegui ouvir." e repita a última pergunta uma vez, numa frase curta; não se despeça.';
// 22/12 (laboratório h11): depois do "não" ao rosto a IA disse "tudo bem", não perguntou nem avisou o morador e
// ficou muda até a despedida. Quando é a IA que parou, ela continua sozinha, sem esperar a pessoa.
const IA_PAROU = 'Você parou e a pessoa está esperando. Continue agora, sem esperar ela falar: se ainda falta alguma pergunta do cadastro, faça a próxima; se não falta, chame avisar_morador com o que ela já disse e diga que está aguardando a resposta do morador.';
const IA_NAO_RESPONDEU = 'A pessoa falou e você não respondeu. Responda ao que ela disse por último e continue o atendimento; não se despeça.';
const IA_PAROU_MS = 7_000;
const SILENCIO_REPITA_EMERGENCIA = 'A pessoa não respondeu ou eu não ouvi. Diga: "Não consegui ouvir. É uma emergência?" e espere a resposta; não se despeça.';
// 22/12: a pessoa falou por cima da IA (o motor não ouviu): pergunta de novo em 5 s, não em 15.
const FALOU_POR_CIMA_MS = 5_000;
const FALA_PERDIDA_MINIMA_MS = 400;
// 22/12 (laboratório 47): a IA disse em voz alta "[sistema] O responsável atendeu." sem ninguém ter atendido.
const INVENTOU_SISTEMA = 'Você inventou uma mensagem da portaria: nada disso aconteceu e ninguém atendeu. Nunca diga "[sistema]" nem crie mensagens dela. Diga só "Um instante, por favor." e espere a mensagem de verdade.';
const MAX_IA_PAROU = 2; // por chamada
/** A fala da IA espera algo da pessoa: pergunta ou pedido ("diga", "repita", "soletre", "olhe para a câmera"). */
const PERGUNTA_A_PESSOA = /\?|\b(?:diga|fale|repita|soletre|informe|pode falar|pode dizer)\b/i;
const ESPERA_A_PESSOA = /\?|\b(?:diga|fale|repita|soletre|informe|pode falar|pode dizer|olhe|fique|chegue|aproxime|tente|toque|use|procure|ligue)\b/i;
const SILENCIO_PEDIU_TEMPO = 'A pessoa pediu um momento e ainda não voltou. Diga exatamente: "Estou aguardando, pode falar quando estiver pronto." e espere, sem se despedir.';
const SILENCIO_AGUARDANDO_PEDIDO = 'O morador ainda não respondeu e a pessoa segue aguardando. Diga numa frase curta que você continua aguardando a resposta do morador; não se despeça nem chame encerrar.';
/**
 * Integração dos desencontros (12/12): perto do corte, a API manda "não diga para esperar, a chamada está
 * acabando" (menos de 45 s de IA) e o silêncio mandava dizer "continuo aguardando". A fala nunca promete
 * esperar além do fim real da chamada; e, enquanto ela pode continuar, ninguém que aguarda é despedido.
 */
const SILENCIO_AGUARDANDO_FIM = 'O morador ainda não respondeu e a chamada está perto do fim. Diga numa frase curta que o morador ainda pode autorizar pelo aplicativo; não diga que vai continuar aguardando.';
const VOLTOU_A_FALAR = 'A pessoa voltou a falar: não se despeça nem chame encerrar; continue o atendimento.';
const silencioPerguntaDeNovo = (dado) => {
  const frase = { rosto: PERGUNTA_ROSTO, idade: PERGUNTA_IDADE }[dado];
  return `A pessoa não respondeu. Repita a pergunta uma vez${frase ? `, com esta frase: "${frase}"` : ', numa frase curta,'} e espere a resposta; não se despeça.`;
};
// Revisão 12/12: "chame avisar_morador com o que já tem" pulava o esperados_hoje (o convite) e a pergunta
// do rosto, que o prompt exige antes do aviso em visita ou serviço. Sem o documento, o cadastro segue.
// Ciclos 14/12 (revisão final, menor 2): o motivo agora vem antes do documento; citá-lo aqui fazia a IA perguntá-lo de novo.
const silencioSigaSemDado = (dado) => (dado === 'documento'
  ? 'A pessoa não respondeu. Siga sem o documento: continue o cadastro com o que ainda faltar (em visita ou serviço, esperados_hoje e a pergunta do rosto) e depois chame avisar_morador.'
  : 'A pessoa não respondeu. Siga sem o rosto: chame avisar_morador com consentimento_rosto falso e diga que está aguardando a resposta do morador.');
/**
 * Revisão 12/12: seguir sem o dado + "com o pedido pendente, nunca despede" transformavam o abandono em
 * pedido ao morador e em chamada aberta até o teto. Seguir sem o dado só com sinal de que a pessoa está lá
 * (fala transcrita depois da pergunta repetida, ou o pedido de tempo dito à pergunta); e o pedido feito assim, sem a
 * pessoa falar mais nada, despede depois de 2 janelas da espera do morador.
 */
const MAX_JANELAS_PEDIDO_CALADO = 2;
const SILENCIO_DESPEDIDA_AVISADO = 'A pessoa não fala desde o aviso. Diga numa frase que o morador já foi avisado, despeça-se e encerre.';
// N7 (10/12): o cenário 35 e a IA também pedem "letra por letra" / "letra a letra" sem a palavra soletrar.
const PEDE_SOLETRAR = /\bsoletr|\bletra (?:por|a) letra\b/i;
/** O pedido de soletrar é do nome do morador: a soletração nunca vai para o nome do visitante. */
const FALA_DO_MORADOR = /\bmorador(?:a|es)?\b/i;
/**
 * Revisão N7: soletrar outra coisa (empresa, placa, e-mail, rua) também não abre a janela, a não ser que
 * a mesma fala peça o nome da pessoa ("o seu nome", "sobrenome"): "C, L, A, R, O" da empresa virava
 * "Claro" no lugar de "Clara".
 */
const FALA_DE_OUTRA_COISA = /\b(?:empresa|loja|placa|e-?mail|rua|endere[cç]o|aplicativo|app)\b/i;
const FALA_DO_NOME_DO_VISITANTE = /\b(?:seu|teu) (?:primeiro )?nome\b|\bsobrenome\b/i;
const MAX_GRUPOS_SOLETRADOS = 4;
/** A resposta à confirmação depois da soletração nega ou corrige: a soletração lida é descartada. */
// Revisão N7: o "\b" depois de "é" não casa em JS ("é" não é \w): "Ah, não é isso" passava como "sim".
// "Isso, não é?" (pergunta de confirmação) não nega.
const NEGA_CONFIRMACAO = /^\W*(?:n[aã]o\b|errado|negativo|t[aá] errado|est[aá] errado)|^(?!\W*(?:isso|sim|certo|correto|exato)\b).*\bn[aã]o [eé](?![a-zà-ú])|\b(?:t[aá]|est[aá]) errad[oa]\b/i;
// Desencontros (12/12, sim-nao#13): o "não" de reforço seguido da confirmação ("Não, tá certo", "Não,
// é isso mesmo") e a tag "…, não é?" confirmam — a grafia soletrada certa era descartada.
// Revisão (12/12): só com a pausa (pontuação) logo depois do "não" — sem ela, "Não é isso", "Não tá
// certo" e "Não exatamente" são a negação; e "Não, isso tá errado" continua negação pelo resto da fala.
const NAO_QUE_CONFIRMA = /^\W*(?:n[aã]o\s*[,.!]\s*){1,2}(?:t[aá] cert|[eé] isso|isso|perfeito|exat|pode ser)/i;
const TAG_NAO_E = /,\s*n[aã]o [eé]\s*\?\s*$/i;
// A pergunta de confirmação da soletração (sem acento): "…, certo?", "…, é isso mesmo?", "Confere?".
const TAG_CONFIRMACAO = /\b(?:certo|correto|isso(?: mesmo)?|confere|confirma|ne|exato)(?:,? (?:senhor|senhora|moca|moco))?\s*\?\s*$/;
function negaConfirmacao(t) {
  const semTag = String(t).replace(TAG_NAO_E, '');
  const m = NAO_QUE_CONFIRMA.exec(semTag);
  if (m && !/errad|\bn[aã]o\b/i.test(semTag.slice(m[0].length))) return false;
  return NEGA_CONFIRMACAO.test(semTag);
}
const MAX_FALAS_SOLETRANDO = 8;
const CORTE_SILENCIO_MS = 8_000;
// Revisão 12/12: a voz do VAD sem nenhuma transcrição final conta como atividade só até aqui (passo()).
const VAD_SEM_FALA_MS = 30_000;
const ECO_MS = 300; // barge-in no começo da fala da IA é eco do próprio áudio no facial
const PASSO_MS = 250;
const SONDA_MS = 100;
const TETO_FILA_MS = 5_000;
const TETO_FALA_MS = 8_000;
const QUIETO_MS = 700; // fala acabou: fila vazia e nada tocando há 0,7 s
const QUIETO_DESPEDIDA_MS = 2_000; // a despedida pode vir depois do resultado do encerrar
const TETO_OPERACAO_MS = 3_000; // ARI, mídia ou motor que travarem não seguram o fim
// Sessão do motor que não abre (rota ou Bedrock sem resposta): falha limpa, com o som de indisponível,
// em vez de o visitante ficar em silêncio até o limite de 300 s ocupando uma vaga de VOZ_IA_MAX_SESSOES.
const TETO_ABERTURA_MS = 6_000;
const ESPERAS_FIM_MS = [1_000, 2_000]; // 2 novas tentativas do ia/fim
const SOM_ESPERA = 'sound:prestare/beep'; // enquanto a sessão abre
// C09 (12/12): o aviso de gravação como som fixo (o texto do AVISO_GRAVACAO, deploy/gerar-sons.sh), no
// lugar do beep, com VOZ_IA_AVISO_SOM. Uns 9 s de fala: o teto cobre o som inteiro com folga.
const SOM_AVISO_IA = 'sound:prestare/aviso-ia';
const TETO_AVISO_SOM_MS = 15_000;
const MAX_FALAS = 200;
const MAX_FALA = 500;
// Leva 3, R1: a IA disse que avisou o morador sem chamar avisar_morador. Espera um pouco (a ferramenta
// costuma vir logo depois da fala) e cobra no máximo 2 vezes por sessão.
const ESPERA_COBRANCA_AVISO_MS = 3_000;
// "Vou avisar o morador" e nada: no sintético real a IA prometeu e encerrou 16 s depois. A promessa
// ganha mais tempo (a ferramenta vem depois dela) antes da mesma cobrança.
const ESPERA_PROMESSA_AVISO_MS = 8_000;
const MAX_COBRANCAS_AVISO = 2;
/**
 * 12/12 (desencontros: nome 5, fala-humana 8, motivo-tipo 5): "Certo, vou avisar o morador. Qual o seu
 * nome?" (a abertura do facial_unidade, o caminho pelo nome do morador) armava a cobrança de 8 s, que
 * chegava no meio da coleta e mandava avisar "com os dados que já tem" (nome pela metade, sem rosto).
 * A promessa seguida de pedido de dado (na mesma fala ou depois) é a transição do cadastro: não cobra.
 * A promessa que para ("Aguarde, vou avisar o morador.") e a afirmação seguem.
 * Revisão 12/12: qualquer "?" contava como pedido de dado — "Vou avisar o morador, tudo bem?" e "Pode
 * aguardar um instante?" desarmavam a cobrança e a pessoa mandada esperar era despedida pelo silêncio sem
 * o morador saber. Pedido de dado é o verbo de pedir (qual, quem, diga, informe, preciso do) ou a pergunta
 * sobre um dado do cadastro; a pergunta de espera ou de concordância não é.
 */
const VERBO_PEDE_DADO = /\b(?:qual|quais|quem|me (?:diga|dizer|fala|falar|informe|informar|passa|passar)|diga|informe|preciso d[oa]s?)\b/i;
const DADO_DO_CADASTRO = /\b(?:nome|sobrenome|bloco|apartamento|apto|unidade|casa|cpf|rg|documento|motivo|empresa|rosto|idade|anos|visita|entrega|servi[cç]o)\b/i;
const SO_ESPERA_OU_CONCORDA = /\b(?:aguard\w*|instante|momento)\b|\b(?:tudo bem|ok|pode ser|combinado|beleza)\s*\?\s*$/i;
const pedeDado = (t) => (String(t).match(/[^.!?]+[.!?]*/g) ?? []).some((frase) => VERBO_PEDE_DADO.test(frase)
  || (frase.includes('?') && DADO_DO_CADASTRO.test(frase) && !SO_ESPERA_OU_CONCORDA.test(frase.trim())));
const FERRAMENTAS_DO_CADASTRO = new Set(['identificar_unidade', 'esperados_hoje', 'tirar_foto']);
/** 12/12 (tempo-turnos 6): o tirar_foto espera o pedido de olhar para a câmera tocar (motor: TETO_POR_FERRAMENTA_MS). */
export const ESPERA_FALA_ANTES_DA_FOTO_MS = 6_000;
const COBRANCA_AVISO = 'Você ainda não chamou avisar_morador. Chame agora com os dados que já tem.';
// Leva 3, R2: encerrar sem aviso com a unidade e o nome já ditos (uma cobrança por sessão).
// 12/12 (desencontros g, nome 9): a cobrança empurrava um nome inventado a quem não quis dizer o nome.
const COBRANCA_ENCERRAR = 'Antes de encerrar, avise o morador com avisar_morador (sem rosto se não houve consentimento). Se a pessoa não quis dizer o nome, avise com tipo outro e o nome "Visitante que não quis se identificar".';
// N2 (12/12): contradição de identidade (identidade.js). Sem o nome: o alerta e o resumo vão ao síndico.
const MOTIVO_IDENTIDADE = 'O visitante disse que o nome que deu não é o dele, com o pedido ao morador em andamento.';
const NOTA_IDENTIDADE = 'Visitante disse que o nome dado não é o dele.';
const MAX_RESUMO = 200; // o mesmo teto do resumo do encerrar (ferramentas.js)
// Ciclos 14/12 (sintético): o esperados_hoje de visita ou serviço espera a pergunta do documento (esperadosAntesDoDocumento).
const TIPOS_ESPERA_DOCUMENTO = new Set(['visita', 'servico']);
const PERGUNTA_DOCUMENTO_DITA = /\b(?:cpf|rg)\b|\bdocumento\b/i;
// 22/12 (laboratório g01): a pessoa disse quatro vezes "tenho um convite", o nome chegou errado ("José" por
// "Vinícius") e a IA nunca contou que não achou. Uma vez por chamada, ela conta e pede o nome de novo.
export const ORIENTACAO_CONVITE_NAO_ACHADO = 'A pessoa disse que tem convite, mas ele não foi achado com esse nome. Diga: "Não encontrei convite com esse nome. Pode repetir o seu nome completo, começando com meu nome é?" Com o nome repetido, chame esperados_hoje de novo com ele (e o documento, se já disse), sem perguntar mais nada antes. Se ainda não achar, diga que vai avisar o morador e siga o cadastro normal com o último nome, sem falar mais do convite.';
const DISSE_CONVITE = /\b(?:convite|convidad[oa]s?|agendad[oa])\b/i;
const NEGOU_CONVITE = /\b(?:não|nao|sem)\b[^.!?]{0,25}\b(?:convite|convidad[oa]|agendad[oa])\b/i;
// 22/12 (laboratório h03): "sou o Marcelo, vim visitar meu irmão no A 106" e a IA perguntava o motivo de novo,
// mesmo com a regra no prompt. O resultado da unidade leva o motivo já dito.
const MOTIVO_DITO = /\b(?:vim|viemos|vou|vamos|veio)\s+(?:aqui\s+)?(?:para\s+|pra\s+)?(?:visitar|ver|buscar|consertar|arrumar|instalar|montar|limpar|trabalhar|mostrar|fazer)\b/i;
const orientacaoMotivoDito = (fala) => `A pessoa já disse por que veio: "${fala}". Não pergunte o motivo: use esse. Depois de confirmar o nome e a unidade, vá direto para a pergunta seguinte do cadastro.`;
export const ORIENTACAO_AGUARDE_DOCUMENTO = 'Antes de consultar, pergunte o documento numa frase: "Se quiser, diga o número do seu CPF ou RG." Depois chame esperados_hoje de novo, com o documento se a pessoa disser (sem ele, se ela não quiser).';
// N3 (12/12): o rosto e a idade conferidos na fala antes da foto (conferirConsentimentoAntesDaFoto).
const ORIENTACAO_IDADE_DE_NOVO = `A resposta à idade não ficou clara. Pergunte de novo, uma vez, numa pergunta sozinha: "Desculpe, não entendi. Qual a sua idade?" Com a idade de 18 ou mais (ou um sim claro), chame tirar_foto de novo. Nunca peça sim ou não a quem disse a idade.`;
// Desencontros (12/12): a idade cortada ("dois anos" era "vinte e dois") volta com "eu tenho" na frente,
// que absorve o corte (como o "meu nome é"); cortada de novo, por sim ou não.
const ORIENTACAO_IDADE_CORTADA = `O começo da idade não chegou. Pergunte de novo, uma vez, numa pergunta sozinha: "Desculpe, não ouvi o começo. Pode repetir a sua idade começando com eu tenho?" Com a idade de 18 ou mais, chame tirar_foto de novo.`;
const ORIENTACAO_IDADE_SIM_NAO = `A idade chegou cortada de novo. Pergunte, numa pergunta sozinha: "${PERGUNTA_IDADE}" Com um sim claro, chame tirar_foto de novo.`;
// Revisão N3 (12/12): sem a pergunta na fala, a foto também espera (o rosto antes da idade).
const ORIENTACAO_IDADE_PERGUNTAR = `Antes da foto, pergunte a idade, numa pergunta sozinha, com esta frase: "${PERGUNTA_IDADE}" Com um sim claro ou a idade, chame tirar_foto de novo.`;
const ORIENTACAO_ROSTO_PERGUNTAR = `Antes da foto, a pessoa precisa autorizar o rosto. Pergunte, numa pergunta sozinha, com esta frase: "${PERGUNTA_ROSTO}" Com um sim claro, pergunte a idade e chame tirar_foto de novo.`;
const ORIENTACAO_ROSTO_DE_NOVO = `A resposta sobre o rosto não ficou clara. Pergunte de novo, uma vez, numa pergunta sozinha: "${PERGUNTA_ROSTO}" Com um sim claro, chame tirar_foto de novo.`;
const ORIENTACAO_SEM_CONSENTIMENTO = `Sem um sim claro ao rosto: não tire a foto. Siga sem o rosto: mande consentimento_rosto falso no avisar_morador e diga à pessoa: "${FALA_SEM_ROSTO}"`;
const ORIENTACAO_SEM_IDADE = `Sem resposta clara de 18 anos ou mais: não tire a foto. Siga sem o rosto: mande consentimento_rosto falso no avisar_morador e diga à pessoa: "${FALA_SEM_ROSTO}"`;
// Bancada 29/11 (noite 2): o morador chamado pela IA (chamar_morador) não atendeu ou recusou — o
// serviço (fim do toque) e a API (recusa) mandam o mesmo texto. Sem aviso feito ainda, a IA é
// orientada a oferecer o aviso pelo app e o cadastro normal (documento, rosto) volta a valer.
const AVISO_NAO_ATENDEU = 'O morador não atendeu.';
// O mesmo texto de AVISO_TOQUE_RESPONSAVEL_IA (chamada.js) e da API (recusa de todos os responsáveis).
const AVISO_RESPONSAVEL_NAO_ATENDEU = 'O responsável não atendeu.';
// F24 (11/12): o serviço manda o mesmo ia_morador_atendeu para os dois; o texto vem de quem foi chamado.
const ATENDEU_MORADOR = 'O morador atendeu. Apresente a pessoa numa frase e despeça-se.';
const ATENDEU_RESPONSAVEL = 'O responsável do condomínio atendeu. Apresente a pessoa numa frase e despeça-se.';
/**
 * Revisão final F22/F23 (11/12): dois ramos separados — o aviso pelo app leva ao cadastro; o
 * responsável é chamado sem cadastro. A oferta do responsável só existe quando o contexto da API diz
 * que o condomínio tem responsável opt-in para sem_resposta (senão a IA prometeria algo que sempre falha).
 */
// 12/12 (desencontros c, sim-nao 10 e prompt-x-codigo 13): uma oferta por vez (as duas numa pergunta de sim ou
// não, o "pode" não escolhia) e o nome no sem_resposta (sem ele o executor devolvia argumentos_invalidos).
const orientacaoNaoAtendeu = (comResponsavel) =>
  `Diga que não conseguiu falar com o morador agora e ofereça avisar pelo aplicativo${comResponsavel ? ' ("Quer que eu avise o morador pelo aplicativo?"); se ela não quiser, pergunte "Posso chamar o responsável do condomínio?"' : ''}. `
  // Ciclos 14/12 (sintético e01): a ordem do cadastro (documento antes do esperados_hoje) também aqui.
  + 'Se a pessoa aceitar o aviso, pergunte o motivo e faça o cadastro completo do aviso (em visita ou serviço: documento, esperados_hoje, rosto e idade) e depois chame avisar_morador. '
  + (comResponsavel ? 'Se ela aceitar o responsável, chame chamar_responsavel com motivo sem_resposta e o nome completo que ela já disse (pergunte, se ainda não disse), sem o resto do cadastro (sem esperados_hoje, documento, rosto nem avisar_morador antes). ' : '')
  + 'Se ela não quiser, despeça-se.';
// Visitante estrangeiro (inglês/espanhol): a regra do prompt é imposta no código (sintético 41/42).
const MOTIVO_ESTRANGEIRO = 'visitante estrangeiro';
// Sintético 18 (12/12, inglês): o "Chame avisar_morador AGORA" ia também sem unidade (o parêntese
// "identifique primeiro" perdia para o AGORA); o aviso voltava sem_unidade e a IA perguntava "Which block
// and apartment number?" de novo, em loop. Sem unidade, o AGORA é do identificar_unidade.
const DADOS_AVISO_ESTRANGEIRO = 'com tipo visita, motivo "visitante estrangeiro" e consentimento_rosto falso, com o nome se ele já disse';
const SEM_CADASTRO_ESTRANGEIRO = 'Sem pedir consentimento, rosto, maior idade nem documento, e sem esperados_hoje nem tirar_foto. Depois do aviso, diga ao visitante, no idioma dele, que o morador foi avisado e responde pelo aplicativo.';
const instrucaoAvisoEstrangeiro = (idioma, temUnidade) =>
  temUnidade
    ? `Visitante estrangeiro detectado (fala inglês ou espanhol). Chame avisar_morador AGORA ${DADOS_AVISO_ESTRANGEIRO} (a unidade já está identificada). ${SEM_CADASTRO_ESTRANGEIRO}`
    : `Visitante estrangeiro detectado (fala inglês ou espanhol). Falta a unidade: se ele já disse o bloco e o apartamento, chame identificar_unidade AGORA com o texto que ele disse; senão pergunte, em ${LINGUA[idioma] ?? 'na língua dele'}, ${PEDIR_UNIDADE[idioma] ?? '"Bloco e número do apartamento, número por número?"'} e chame identificar_unidade com a resposta. Só depois de identificar_unidade responder encontrada verdadeiro, chame avisar_morador ${DADOS_AVISO_ESTRANGEIRO}. ${SEM_CADASTRO_ESTRANGEIRO}`;
const ORIENTACAO_ESTRANGEIRO = 'Visitante estrangeiro: não faça cadastro, consentimento nem foto. Chame avisar_morador com motivo "visitante estrangeiro" e diga ao visitante, no idioma dele, que o morador foi avisado.';
const FERRAMENTAS_BLOQUEADAS_ESTRANGEIRO = new Set(['tirar_foto', 'esperados_hoje']);
// Sintético 41 (01/12): detectado o estrangeiro, a IA seguia perguntando em português ("Qual o nome
// completo do morador?") e mandou o nome da própria visitante como nome_morador. As perguntas que
// faltam saem na língua dela e a unidade é pedida número por número; sem unidade não há aviso possível
// (avisar_morador precisa dela e a IA não transfere para a portaria humana), então na 2ª falha a IA
// se despede na língua dela orientando falar com o morador direto e encerra.
const LINGUA = { en: 'inglês', es: 'espanhol' };
const PEDIR_UNIDADE = {
  es: '"¿Cuál es el bloque y el número del apartamento? Dígalo número por número, por favor."',
  en: '"Which block and apartment number? Please say it digit by digit."',
};
const SEM_UNIDADE = {
  es: '"No pude identificar el apartamento. Por favor, comuníquese directamente con la persona que visita. Gracias."',
  en: '"I could not identify the apartment. Please contact the person you are visiting directly. Thank you."',
};
const MAX_FALHAS_UNIDADE_ESTRANGEIRO = 2;
const instrucaoEstrangeiro = (idioma, temUnidade) =>
  `${instrucaoAvisoEstrangeiro(idioma, temUnidade)} Daqui em diante fale só em ${LINGUA[idioma] ?? 'na língua dele'}, com frases curtas; a unidade, dígito a dígito se preciso. O nome que a pessoa disse de si mesma ("me llamo", "my name is") é o nome DELA: use em avisar_morador e nunca como nome_morador em identificar_unidade.`;
/** Sintético 18 (12/12): com blocos possíveis, a escolha do bloco (a regra da pergunta de escolha), não bloco e número de novo. */
const ESCOLHA_BLOCO = {
  en: (opcoes) => `"Which block: ${opcoes.join(' or ')}?"`,
  es: (opcoes) => `"¿Qué bloque: ${opcoes.join(' o ')}?"`,
};
const opcoesDeBloco = (blocos) => blocos.map((b) => String(b).replace(/^bloco\s+/i, '').trim()).filter(Boolean);
const orientacaoUnidadeEstrangeiro = (idioma, falhas, blocos = null) => {
  if (falhas >= MAX_FALHAS_UNIDADE_ESTRANGEIRO) {
    return `Visitante estrangeiro e a unidade não foi achada: não dá para avisar o morador. Diga, em ${LINGUA[idioma] ?? 'na língua dele'}: ${SEM_UNIDADE[idioma] ?? '"Não consegui identificar o apartamento; fale com o morador diretamente."'} Depois chame encerrar.`;
  }
  const opcoes = Array.isArray(blocos) ? opcoesDeBloco(blocos) : [];
  if (opcoes.length > 1) {
    const pergunta = ESCOLHA_BLOCO[idioma]?.(opcoes) ?? `"Qual bloco: ${opcoes.join(' ou ')}?"`;
    return `O número existe em mais de um bloco. Não peça o número de novo nem o nome de morador. Pergunte em ${LINGUA[idioma] ?? 'na língua dele'} só qual bloco, com as opções: ${pergunta} Depois chame identificar_unidade com o bloco que ele disser e o número.`;
  }
  return `Unidade não achada. Não peça nome de morador. Pergunte em ${LINGUA[idioma] ?? 'na língua dele'} o bloco e o número do apartamento, número por número: ${PEDIR_UNIDADE[idioma] ?? '"Bloco e número do apartamento, número por número?"'} Depois chame identificar_unidade com o texto que ela disser.`;
};
/** Sintético 18 (12/12): o aviso do estrangeiro sem unidade volta com o caminho (sem perguntar de novo o que ele já disse). */
const orientacaoAvisoSemUnidade = (idioma) =>
  `A unidade ainda não foi identificada. Se ele já disse o bloco e o apartamento, chame identificar_unidade com o texto que ele disse e não pergunte de novo; senão pergunte em ${LINGUA[idioma] ?? 'na língua dele'}: ${PEDIR_UNIDADE[idioma] ?? '"Bloco e número do apartamento, número por número?"'} Com encontrada verdadeiro, chame avisar_morador de novo.`;
// 01/12 (dono): uma fala com cara de outra língua ainda não troca o atendimento (são precisas 2
// seguidas, lingua-estrangeira.js); na dúvida a IA pergunta, uma vez, se a pessoa fala português.
const PERGUNTA_PORTUGUES = { en: 'Do you speak Portuguese?', es: '¿Habla portugués?' };
// 12/12 (desencontros h): "e continue o atendimento normal" fazia a IA emendar ("Você fala português?
// Por favor, me informe o bloco") e a resposta ao "fala português?" se perdia na outra pergunta.
const instrucaoDuvidaLingua = (idioma) =>
  `Talvez o visitante não fale português, mas ainda não é certo (nome ou sobrenome estrangeiro e palavras soltas como ok, delivery ou please não contam). Pergunte de forma simples se ele fala português ("Você fala português?"${PERGUNTA_PORTUGUES[idioma] ? ` / "${PERGUNTA_PORTUGUES[idioma]}"` : ''}), numa pergunta sozinha, e espere a resposta antes de continuar; não trate como visitante estrangeiro só por isso.`;
// Nomes do condomínio para o detector (ia/nomes): só tokens, ficam no agente e nunca vão à IA.
const MAX_NOMES_CONHECIDOS = 50_000;
// Leva 3, R3: fala de até 3 palavras até 2,5 s depois da anterior do visitante é continuação dela.
const CONTINUACAO_MS = 2_500;
// Revisão r1: o encerrar só é barrado se o visitante falou nos últimos 10 s (senão ele já foi embora).
const VISITANTE_PRESENTE_MS = 10_000;

// R-emerg (30/11): a vaga reservada atende só emergência, com corte curto e duas ferramentas.
const LIMITE_EMERGENCIA_MS = 180_000; // 3 min: dá tempo de o responsável atender
// Revisão final F21 (11/12): com o morador ou o responsável tocando, o aviso de meio minuto e o corte
// esperam o [sistema] do toque (ou o fim da janela do toque) e, depois dele, a IA tem meio minuto para
// concluir. Nada passa do teto, abaixo do IA_FIM_S (305 s) da máquina, que conta desde a entrada em `ia`:
// a vaga de emergência só abre depois da volta do ia_lotada, por isso a margem maior.
const AVISO_TEMPO_MS = 30_000;
const AVISO_TEMPO = 'Falta meio minuto. Conclua e encerre.';
// Integração (12/12): com o pedido pendente, o fim não desmente o aviso — o morador ainda pode autorizar pelo app.
const AVISO_TEMPO_PEDIDO = 'Falta meio minuto. O morador ainda não respondeu: diga que ele ainda pode autorizar pelo aplicativo, despeça-se e encerre.';
export const TETO_CORTE_MS = LIMITE_MS; // modo normal: o corte já está no teto (não adia)
export const TETO_CORTE_EMERGENCIA_MS = 285_000;
// A máquina avisa 5 s depois do toque (FOLGA_TOQUE_MORADOR_IA_S); mais 10 s para o aviso chegar.
const FOLGA_JANELA_TOQUE_MS = 15_000;
const FERRAMENTAS_EMERGENCIA = new Set(['chamar_responsavel', 'alertar_sindico', 'encerrar']);

const MOTIVOS = new Set(['ia', 'tempo', 'silencio', 'origem', 'erro', 'morador', 'controle']);
const DRENAR = new Set(['ia', 'tempo', 'silencio']);
const ZERO_USO = () => ({ falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 });

const TEMPORIZADOR_REAL = {
  agendar: (fn, ms) => setTimeout(fn, ms),
  cancelar: (h) => clearTimeout(h),
};

function percentil(valores, p) {
  if (!valores.length) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const i = Math.min(ord.length - 1, Math.max(0, Math.ceil((p / 100) * ord.length) - 1));
  return Math.round(ord[i]);
}

const ferramentasDoMotor = (emergencia = false) =>
  FERRAMENTAS.filter((f) => !emergencia || FERRAMENTAS_EMERGENCIA.has(f.name))
    .map((f) => ({ nome: f.name, descricao: f.description, esquema: f.inputSchema }));

/** Valor com as chaves dos objetos em ordem (a mesma chamada com os argumentos noutra ordem). */
const ordenado = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenado(v[k])]))
  : v);
/** Chave de uma chamada de ferramenta (nome + argumentos); null se não der para comparar. */
function chaveDaFerramenta(nome, args) {
  try {
    return `${String(nome)}:${JSON.stringify(ordenado(args ?? {}))}`;
  } catch {
    return null;
  }
}

/** Aviso idêntico ao anterior dentro disto é ignorado (recusa + fim do toque). */
const AVISO_REPETIDO_MS = 20_000;
/** Aviso que é a resposta do pedido (aviso-ia.ts da API: autorizou, não autorizou, expirou) — dbg-ia D4. */
const RESPOSTA_DO_PEDIDO = /^O morador (?:não )?autorizou|^O pedido expirou/;
/** Ferramentas que, com ok, abrem uma rodada nova de resposta (dbg-ia D1). */
const RODADA_NOVA = new Set(['chamar_morador', 'chamar_responsavel', 'avisar_morador']);

export function criarAgente({
  ari,
  api,
  motorPara,
  abrirMidia,
  temporizador = TEMPORIZADOR_REAL,
  relogio = Date.now,
  log = console,
  config = {},
  registrarCanal = () => {}, // StasisEnd dos canais IA e de apoio (servico.registrarCanalIa)
  uuid = randomUUID,
}) {
  const modelo = config.modelo || 'amazon.nova-2-5-sonic';
  const voz = config.voz || 'carolina';
  const sensibilidade = config.sensibilidade || 'MEDIUM';
  const precos = config.precos ?? PRECOS_USD_POR_MILHAO;
  const limites = { ...LIMITES_PADRAO, ...(config.limites ?? {}) };
  const esperaAckMs = config.esperaAckMs ?? ESPERA_ACK_MS;
  const tetoAberturaMs = config.tetoAberturaMs ?? TETO_ABERTURA_MS;
  const vigia = config.vigia ?? 'encerrar'; // vigia de mídia: encerrar | log | desligado
  const conferirNome = config.conferirNome ?? 'desligado'; // conferência do nome: ligado | primeiro | log | desligado
  const soletracao = config.soletracao ?? 'desligado'; // leitura da soletração (N7): ligado | log | desligado
  const avisoSom = config.avisoSom === true; // C09: o aviso de gravação tocado como som antes da IA
  const emergencia = config.modo === 'emergencia'; // R-emerg: a vaga reservada
  const limiteMs = emergencia ? LIMITE_EMERGENCIA_MS : LIMITE_MS;
  const tetoCorteMs = emergencia ? TETO_CORTE_EMERGENCIA_MS : TETO_CORTE_MS;
  let sinalizarFim;
  const fimSinal = new Promise((r) => { sinalizarFim = r; }); // resolve no primeiro encerrar

  const aoTerminarFns = [];
  const aoChamarMoradorFns = [];

  const s = {
    iniciado: false,
    idChamada: null,
    canalOrigem: null,
    ponteIa: null, // montagem e saída da ponte (ponte-ia.js)
    canalIa: null,
    canalRalo: null,
    midia: null,
    motor: null,
    motorAberto: false,
    conversando: false, // iniciar devolveu ok
    liberado: { motor: false, midia: false },
    inicio: null,
    timers: new Set(),
    motivoFim: null,
    fim: null,
    envioFim: Promise.resolve(false),
    // conversa
    transcricao: [],
    uso: ZERO_USO(),
    latencias: [],
    turnos: 0,
    esperando: null, // { falaEm, finalEm }: turno do visitante esperando o 1º áudio da IA
    ferramentas: {},
    resumo: null,
    classificacao: null,
    urgente: false,
    blocosAudio: 0,
    audioAte: 0, // quando termina de tocar o que já está na fila
    falaInicio: null,
    ultimaAtividade: 0,
    surdoAte: 0, // relógio até quando o motor recebe silêncio (gravação tocando na ponte)
    avisouSilencio: false,
    conviteNaoAchado: false, // já contou que o convite não foi achado com o nome ouvido
    iaParou: 0, // quantas vezes a IA foi mandada continuar sozinha
    ferramentasEmCurso: 0,
    // 12/12: o que o silêncio faz antes de despedir (pedido de tempo, pergunta de dado sem resposta).
    // Revisão 12/12: reperguntouEm, falouNoDado (sinais de presença), semDadoEm e janelasCalado (o pedido
    // feito depois do "siga sem o dado" sem a pessoa falar mais nada).
    silencio: { pediuTempo: false, gentil: false, dado: null, reperguntou: false, avisouSemDado: false, reperguntouEm: null, falouNoDado: false, semDadoEm: null, janelasCalado: 0 },
    despedidaDoSilencio: false, // a despedida em curso veio da ordem do silêncio (desfeita se a pessoa voltar)
    despedida: 0, // geração da despedida em curso (a desfeita não encerra)
    pedidoAvisado: false, // avisar_morador já deu ok: tirar_foto não troca mais a foto (auditoria M2)
    fotoSegurada: { rosto: false, idade: false, idadeSimNao: false }, // revisão N3: a foto já voltou uma vez para a IA perguntar
    esperadosSegurado: false, // ciclos 14/12 (sintético): o esperados_hoje sem a pergunta do documento já voltou uma vez
    tipoPedido: null, // tipo do avisar_morador com ok (revisão N2: na entrega não há contradição de identidade)
    corteSilencio: null,
    aguardandoMorador: false,
    // F21: até quando o toque do chamar_morador/chamar_responsavel pode durar (o aviso dele zera).
    toqueAte: null,
    // F24 (11/12): quem a IA chamou por último ('morador' | 'responsavel'): o aviso de "atendeu" nomeia
    // quem de fato atendeu (o responsável nunca vira "o morador" na fala da IA).
    ultimoChamado: null,
    responsaveisIds: new Set(), // M2: uids tocados como responsável (a API devolve a rodada; nunca vai ao modelo)
    // F21: corte por tempo (instante absoluto), se o aviso de meio minuto já foi e se está adiado pelo toque.
    tempo: { corteEm: null, avisado: false, adiado: false, h: null },
    responsavelSemResposta: false, // o contexto diz que há responsável opt-in para sem_resposta (F23)
    despedindo: false,
    // Leva 3: rede de segurança do aviso ao morador (R1/R2) e fala picada (R3).
    aviso: {
      tentado: false, // avisar_morador foi chamado (com qualquer resposta) ou está em curso
      chamouMorador: false, // chamar_morador ok: o morador está sendo chamado
      // F25/F26: chamar_responsavel ok — segura a R1/R2 só enquanto toca (desliga no "não atendeu").
      chamouResponsavel: false,
      ofertaDesde: null, // revisão 29f I2: índice da transcrição em que o aviso foi oferecido (não atendeu)
      unidade: false, // a unidade é conhecida (contexto do facial ou identificar_unidade)
      nomeDito: false, // esperados_hoje ou tirar_foto já foram chamados (o cadastro andou)
      isento: false, // emergência, pergunta, bloqueio, fora_da_ia: encerra sem aviso (convite não: bancada 29/11)
      cobrancas: 0,
      cobrouEncerrar: false,
      checagem: null,
      porPromessa: false, // 12/12: a checagem em curso veio de uma promessa (o cadastro seguindo a cancela)
    },
    ultimaFalaVisitanteEm: null,
    estrangeiro: false, // a trava do visitante estrangeiro está ligada (uma vez por chamada)
    duvidaLingua: false, // a IA já foi mandada perguntar se o visitante fala português
    idiomaDuvida: null, // en | es: a língua que levantou a dúvida (vale se a pessoa disser que não fala)
    idioma: null, // en | es: a língua do visitante estrangeiro (para as orientações)
    falhasUnidade: 0, // identificar_unidade sem unidade depois da marca de estrangeiro
    nomesConhecidos: null, // tokens de nome do condomínio (ia/nomes); null até chegar ou sem a rota
    chamarFerramenta: null, // a função de ferramentas da sessão (para o aviso forçado)
    pediuSoletrar: false, // a última fala da IA pediu para soletrar (silêncio maior)
    nomeConferido: false, // o nome do visitante já passou pela conferência do dicionário (uma vez por chamada)
    // N7: soletração lida pelo agente. `soletrando`: a janela aberta pelo pedido da IA ({ falas });
    // `soletrado`: o que foi lido nas janelas ({ grupos: [palavras por janela], aguardandoResposta }); `alvoSoletrar`:
    // as posições do nome que a conferência mandou soletrar ({ indices }). Nada disso vai ao log.
    soletrando: null,
    soletrado: null,
    alvoSoletrar: null,
  };
  let tag = '[ia]';

  // ------------------------------------------------------------ utilidades

  function agendar(fn, ms) {
    const h = temporizador.agendar(() => {
      s.timers.delete(h);
      fn();
    }, ms);
    s.timers.add(h);
    return h;
  }
  function cancelar(h) {
    if (h == null) return;
    temporizador.cancelar(h);
    s.timers.delete(h);
  }
  function cancelarTodos() {
    for (const h of s.timers) temporizador.cancelar(h);
    s.timers.clear();
  }
  // Esperas internas (não são canceladas pelo fim: sempre resolvem).
  const esperar = (ms) => new Promise((r) => temporizador.agendar(r, ms));

  async function esperarAte(cond, tetoMs) {
    const t0 = relogio();
    for (;;) {
      if (cond()) return true;
      if (relogio() - t0 >= tetoMs) return false;
      await esperar(SONDA_MS);
    }
  }

  /** Roda `fn` com teto; nunca rejeita. */
  async function comTeto(fn, ms, rotulo) {
    let h;
    const teto = new Promise((r) => { h = temporizador.agendar(() => r('teto'), ms); });
    try {
      const r = await Promise.race([
        Promise.resolve().then(fn).then(() => 'ok', (e) => {
          log.warn(`${tag} ${rotulo} falhou: ${e.message}`);
          return 'erro';
        }),
        teto,
      ]);
      if (r === 'teto') log.warn(`${tag} ${rotulo}: sem resposta em ${ms} ms`);
      return r;
    } finally {
      temporizador.cancelar(h);
    }
  }

  function emitir(fns, valor, extra) {
    for (const fn of fns) {
      try {
        fn(valor, extra);
      } catch (e) {
        log.warn(`${tag} ouvinte falhou: ${e.message}`);
      }
    }
  }

  const filaMs = () => (s.midia && !s.liberado.midia ? Number(s.midia.filaMs?.()) || 0 : 0);
  const segundos = () => Math.round((relogio() - s.inicio) / 100) / 10;

  function registrarFala(papel, texto) {
    if (s.transcricao.length >= MAX_FALAS) return;
    s.transcricao.push({ papel, texto: String(texto).slice(0, MAX_FALA), t_s: segundos() });
  }

  /** Texto [sistema] ao motor (abertura, avisos); entra na transcrição como `sistema`. */
  function enviarSistema(texto) {
    if (!s.motorAberto || s.motivoFim) return;
    const t = texto.startsWith('[sistema]') ? texto : `[sistema] ${texto}`;
    s.motor.enviarTexto(t);
    registrarFala('sistema', t.replace(/^\[sistema\]\s*/, ''));
  }

  // ------------------------------------------------------------ conversa

  function aoAudio(pcm) {
    if (!s.midia || s.liberado.midia || !pcm?.length) return;
    const agora = relogio();
    if (filaMs() <= 0) s.falaInicio = agora; // começou uma fala nova da IA
    if (s.esperando) {
      s.latencias.push(Math.max(0, agora - (s.esperando.falaEm ?? s.esperando.finalEm)));
      s.turnos += 1;
      s.esperando = null;
    }
    s.blocosAudio += 1;
    s.midia.tocar(pcm);
    s.audioAte = agora + filaMs();
    s.ultimaAtividade = Math.max(s.ultimaAtividade, s.audioAte);
  }

  function aoTexto({ papel, texto, final }) {
    if (!final) return; // transcrição só com o texto FINAL
    const t = String(texto ?? '').trim();
    if (!t) return;
    if (papel === 'USER') {
      if (t.startsWith('[sistema]')) return; // eco do que nós mandamos
      const agora = relogio();
      const anterior = s.transcricao[s.transcricao.length - 1];
      // Leva 3, R3: o reconhecimento corta a fala ("bloco" + "a"): fala curta logo depois da anterior do
      // visitante, sem a IA no meio, continua a mesma fala na transcrição (o modelo ouve igual).
      if (anterior?.papel === 'visitante' && s.ultimaFalaVisitanteEm != null
        && agora - s.ultimaFalaVisitanteEm <= CONTINUACAO_MS && falaCurta(t)) {
        anterior.texto = `${anterior.texto} ${t}`.slice(0, MAX_FALA);
        log.info(`${tag} fala do visitante continua a fala anterior (${t.split(/\s+/).length} palavra(s))`);
      } else {
        registrarFala('visitante', t);
      }
      s.ultimaFalaVisitanteEm = agora;
      anotarFalaSoletracao(t);
      verificarEstrangeiro();
      // O bloco inteiro do visitante desde a última fala da IA ("mas não sou eu" pode chegar picado).
      verificarIdentidade();
      // A cobrança R1 suspensa pela conferência do nome volta a cada resposta do visitante (o prazo
      // recomeça enquanto ele repete ou soletra) até a IA chamar avisar_morador.
      if (s.aviso.rearmarAposNome) {
        if (!avisoFaltando()) {
          s.aviso.rearmarAposNome = false;
        } else {
          cancelar(s.aviso.checagem);
          s.aviso.checagem = null;
          agendarCobrancaAviso(ESPERA_PROMESSA_AVISO_MS);
        }
      }
      s.ultimaAtividade = Math.max(s.ultimaAtividade, agora);
      const ultima = s.transcricao[s.transcricao.length - 1];
      anotarFalaParaOSilencio(ultima?.papel === 'visitante' ? ultima.texto : t);
      // 12/12 (fala-humana 0): quem volta a falar depois da ordem de despedida é atendido — o modelo
      // ainda tinha "Despeça-se e encerre" como última ordem e encerrava; a despedida em curso é desfeita.
      const despedidaDesfeita = s.despedindo && s.despedidaDoSilencio && !s.entregandoAoMorador;
      if (s.avisouSilencio || despedidaDesfeita) {
        s.avisouSilencio = false;
        cancelar(s.corteSilencio);
        s.corteSilencio = null;
        if (despedidaDesfeita) {
          s.despedindo = false;
          s.despedidaDoSilencio = false;
          s.despedida += 1;
          s.resumo = null; // o resumo e a classificação são os da despedida que valer
          s.classificacao = null;
          log.info(`${tag} o visitante voltou a falar durante a despedida do silêncio: despedida desfeita`);
        }
        enviarSistema(VOLTOU_A_FALAR);
      }
      const vad = s.midia?.ultimaFalaEm?.();
      s.esperando = { falaEm: Number.isFinite(vad) && vad <= agora ? vad : null, finalEm: agora };
    } else if (papel === 'ASSISTANT') {
      if (/\[\s*sistema\s*\]/i.test(t)) {
        log.warn(`${tag} a IA inventou uma mensagem do sistema; áudio cortado e corrigida`);
        s.midia?.limpar?.();
        enviarSistema(INVENTOU_SISTEMA);
        return;
      }
      registrarFala('ia', t);
      // A pergunta de documento, rosto ou idade fica marcada até a resposta (o silêncio pergunta de novo);
      // outra pergunta da IA tira a marca.
      const dado = dadoPedido(t);
      if (dado !== s.silencio.dado && (dado || t.includes('?'))) {
        s.silencio.dado = dado;
        s.silencio.falouNoDado = false; // o pedido de tempo era a outra pergunta
      }
      s.pediuSoletrar = PEDE_SOLETRAR.test(t);
      anotarFalaIaSoletracao(t, s.pediuSoletrar);
      if (afirmaAvisoAoMorador(t)) {
        cancelarCobrancaDaPromessa(); // a afirmação cobra no prazo dela (3 s)
        agendarCobrancaAviso();
      } else if (prometeAvisoAoMorador(t) && !pedeDado(t) && s.aviso.ofertaDesde == null) {
        // Revisão 29f I2: depois da oferta do "não atendeu", a promessa abre o cadastro do aviso (motivo,
        // esperados_hoje, rosto...); a R2 no encerrar continua de guarda.
        const antes = s.aviso.checagem;
        agendarCobrancaAviso(ESPERA_PROMESSA_AVISO_MS);
        if (antes == null && s.aviso.checagem != null) s.aviso.porPromessa = true;
      } else if (pedeDado(t)) {
        cancelarCobrancaDaPromessa(); // 12/12: a IA seguiu perguntando — a promessa era a transição do cadastro
      }
    }
  }

  // ------------------------------------------------------------ soletração (N7)

  /**
   * Fala do visitante: dentro da janela (depois do pedido de soletrar), entra na soletração; senão, se
   * a soletração lida espera a resposta da confirmação, um "não"/correção a descarta.
   */
  function anotarFalaSoletracao(t) {
    if (soletracao === 'desligado') return;
    if (s.soletrando) {
      if (s.soletrando.falas.length < MAX_FALAS_SOLETRANDO) s.soletrando.falas.push(t);
      return;
    }
    if (s.soletrado?.aguardandoResposta) {
      // Desencontros (12/12): a pergunta de volta ("O quê?", "Não entendi") não é a resposta à
      // confirmação — consumia a espera (a correção seguinte era ignorada) e o "Não entendi" descartava
      // a soletração certa. Vale a fala depois da IA repetir.
      if (perguntaDeVolta(t)) return;
      s.soletrado.aguardandoResposta = false;
      if (negaConfirmacao(t)) {
        // Revisão N7: só a última soletração cai (a do sobrenome não leva junto a do primeiro nome); se
        // a própria correção vem soletrada ("não, m a t t o s"), ela entra no lugar.
        s.soletrado.grupos.pop();
        const r = lerSoletracao(t);
        if (r) {
          s.soletrado.grupos.push(r.palavras);
          s.soletrado.aguardandoResposta = true;
          log.info(`${tag} soletração corrigida na resposta: ${r.palavras.length} palavra(s), ${r.letras} letra(s)`);
        } else {
          log.info(`${tag} soletração descartada: o visitante negou ou corrigiu a confirmação`);
        }
        if (!s.soletrado.grupos.length) s.soletrado = null;
      }
    }
  }

  /**
   * Fala da IA: fecha a janela aberta (se o visitante já falou nela) e abre outra quando a fala pede
   * para soletrar o nome do visitante (nunca o do morador).
   */
  function anotarFalaIaSoletracao(t, pedeSoletrar) {
    if (soletracao === 'desligado' || s.estrangeiro || emergencia) return;
    // Revisão (12/12): a espera da resposta à confirmação não passa para outra pergunta da IA ("Você
    // tem convite?" → "Não." descartava a soletração certa); a confirmação repetida continua esperando.
    if (s.soletrado?.aguardandoResposta && t.includes('?') && !repeteConfirmacao(t)) s.soletrado.aguardandoResposta = false;
    if (s.soletrando?.falas.length) fecharJanelaSoletracao();
    const outraCoisa = FALA_DO_MORADOR.test(t) || (FALA_DE_OUTRA_COISA.test(t) && !FALA_DO_NOME_DO_VISITANTE.test(t));
    if (pedeSoletrar && !outraCoisa) s.soletrando = { falas: [] };
    else if (pedeSoletrar) s.soletrando = null;
  }

  /** A fala da IA repete a confirmação da soletração: "…, certo?"/"…, é isso?" ou a palavra soletrada. */
  function repeteConfirmacao(t) {
    const n = String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    if (TAG_CONFIRMACAO.test(n)) return true;
    const palavras = n.split(/[^a-z]+/);
    return (s.soletrado?.grupos.at(-1) ?? []).some(({ palavra }) => palavras.includes(palavra));
  }

  /**
   * `aguardando`: a janela fecha numa fala da IA (a confirmação vem nela). Fechada pela ferramenta (a
   * orientação da conferência manda chamar de novo sem confirmar), ninguém confirma: nada a negar.
   */
  function fecharJanelaSoletracao(aguardando = true) {
    const { falas } = s.soletrando;
    s.soletrando = null;
    const r = lerSoletracao(falas);
    // Modo log: a forma da janela (sem o nome) mede como o reconhecimento escreve agá, cá, "dois F".
    if (soletracao === 'log') log.info(`${tag} janela de soletração (${falas.length} fala(s)): ${formaDaJanela(falas)}`);
    if (!r) {
      log.info(`${tag} soletração não lida (${falas.length} fala(s))`);
      return;
    }
    log.info(`${tag} soletração lida: ${r.palavras.length} palavra(s), ${r.letras} letra(s)`);
    // Revisão N7: as soletrações se somam (o prompt pede uma palavra por pedido: o primeiro nome e depois
    // o sobrenome); na troca, a mais nova vem por último e vale sobre a mesma palavra.
    const grupos = [...(s.soletrado?.grupos ?? []), r.palavras].slice(-MAX_GRUPOS_SOLETRADOS);
    s.soletrado = { grupos, aguardandoResposta: aguardando };
  }

  /**
   * Antes da ferramenta que leva o nome do visitante: troca a palavra soletrada (trocarPelaSoletracao).
   * Só avisar_morador.nome, esperados_hoje.nome_visitante e o nome do chamar_morador/chamar_responsavel (C01); nunca nome_morador, entrega, "outro",
   * estrangeiro nem emergência. 'log' registra o que trocaria (posição, distância, letras — nunca o
   * nome) e devolve os argumentos como vieram; 'ligado' troca.
   */
  function aplicarSoletracao(ferramenta, args) {
    const campo = NOME_SOLETRADO[ferramenta];
    if (!campo || soletracao === 'desligado' || !s.soletrado || s.estrangeiro || emergencia) return { args, soletradas: [] };
    const a = args && typeof args === 'object' ? args : {};
    if (a.tipo === 'entrega' || a.tipo === 'outro' || typeof a[campo] !== 'string' || !a[campo].trim()) return { args, soletradas: [] };
    // Revisão N7: cada soletração, da mais antiga à mais nova, sobre o nome já trocado pela anterior.
    const r = { nome: a[campo], trocas: [], recusas: [], soletradas: [] };
    for (const palavras of s.soletrado.grupos) {
      const g = trocarPelaSoletracao(r.nome, palavras, { indices: s.alvoSoletrar?.indices });
      r.nome = g.nome;
      r.trocas.push(...g.trocas);
      r.recusas.push(...g.recusas);
      r.soletradas = [...new Set([...r.soletradas, ...g.soletradas])].sort((x, y) => x - y);
    }
    const detalhe = (x) => x.map((t) => `posição ${t.posicao}, distância ${t.distancia}, ${t.letras} letra(s)`).join('; ');
    const recusas = r.recusas.length ? `; não trocaria: ${r.recusas.map((x) => x.motivo).join(', ')}` : '';
    if (!r.trocas.length) {
      if (r.recusas.length) log.info(`${tag} soletração (${ferramenta}): nada a trocar${recusas}`);
      return { args, soletradas: soletracao === 'ligado' ? r.soletradas : [] };
    }
    if (soletracao === 'log') {
      log.info(`${tag} soletração trocaria (${ferramenta}): ${detalhe(r.trocas)}${recusas}`);
      return { args, soletradas: [] };
    }
    log.info(`${tag} soletração trocou (${ferramenta}): ${detalhe(r.trocas)}${recusas}`);
    return { args: { ...a, [campo]: r.nome }, soletradas: r.soletradas };
  }

  // ------------------------------------------------------------ contradição de identidade (N2, 12/12)

  /**
   * Chamada 218: "é que eu falo meu nome, mas não sou eu" depois do pedido enviado; o morador autorizou
   * sem saber e a chamada ficou "normal". A fala marca a chamada como suspeita (o encerrar da IA não
   * volta a normal) e, com o pedido pendente, alerta o síndico. Não existe aviso ao morador dentro do
   * pedido pendente: o alerta de suspeita é o caminho que há (pendência do dono). A fala não vai ao log.
   */
  function verificarIdentidade() {
    if (emergencia || s.motivoFim) return;
    // Desencontros (12/12): o reconhecimento pica a fala ("Não sou eu." + "É a minha mãe que vai
    // entrar…", longa demais para a junção R3) e a marca saía no primeiro pedaço. A conferência olha as
    // falas do visitante desde a última fala da IA, e a marca do mesmo bloco cai se o bloco inteiro não
    // nega mais — enquanto o alerta não saiu (depois do pedido o alerta é na hora, como na 218).
    const { texto, bloco } = blocoDoVisitante();
    if (s.identidadeNegada) {
      if (!s.alertouIdentidade && s.negouNoBloco === bloco && !negaIdentidade(texto)) {
        s.identidadeNegada = false;
        s.negouNoBloco = null;
        log.info(`${tag} o resto da fala desfez a contradição de identidade (era quem vai entrar ou a correção do nome)`);
      }
      return;
    }
    // Revisão N2 (12/12): o prompt manda repetir o nome para a pessoa confirmar ("…, certo?") e o
    // reconhecimento erra o nome com frequência; "não, Nisio não é o meu nome" ali é correção, não
    // contradição. Depois do pedido não há mais confirmação do nome (o caso da 218 é esse), e na entrega o
    // nome que não é do entregador é o do pedido (o nome dele nem é conferido).
    if (!s.pedidoAvisado && respondeConfirmacao()) return;
    if (s.tipoPedido === 'entrega') return;
    if (!negaIdentidade(texto)) return;
    s.identidadeNegada = true;
    s.negouNoBloco = bloco;
    log.warn(`${tag} o visitante disse que o nome dado não é o dele: chamada marcada como suspeita`);
    if (s.pedidoPendente) void alertarIdentidade();
  }

  /** As falas do visitante desde a última fala da IA, juntas, e o índice dessa fala (o bloco). */
  function blocoDoVisitante() {
    let k = s.transcricao.length - 1;
    while (k >= 0 && s.transcricao[k].papel !== 'ia') k -= 1;
    const texto = s.transcricao.slice(k + 1).filter((f) => f.papel === 'visitante').map((f) => f.texto).join(' ');
    return { texto, bloco: k };
  }

  /**
   * A última fala da IA antes da do visitante é uma pergunta de confirmação ("…, certo?")? Desencontros
   * (12/12): também "…, é isso mesmo?", "Confirma?", "…, né?" e "O seu nome é X?" — a correção do nome
   * dada a elas virava alerta ao síndico.
   */
  const CONFIRMACAO_DO_NOME = /\b(?:certo|correto|isso(?: mesmo)?|confere|confirma(?: o (?:seu )?nome)?|ta certo|esta certo|ne)(?:,? (?:senhor|senhora|moca|moco))?\s*\?\s*$|\bseu nome e\s[^?]*\?\s*$/;
  function respondeConfirmacao() {
    for (let k = s.transcricao.length - 1; k >= 0; k -= 1) {
      const f = s.transcricao[k];
      if (f.papel !== 'ia') continue;
      const texto = String(f.texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
      return CONFIRMACAO_DO_NOME.test(texto);
    }
    return false;
  }

  /** Uma vez por chamada, direto no executor (sem a marca de isento da R1/R2 do alertar_sindico da IA). */
  async function alertarIdentidade() {
    if (s.alertouIdentidade || !s.executar) return;
    s.alertouIdentidade = true;
    const r = await s.executar('alertar_sindico', { motivo: MOTIVO_IDENTIDADE, urgente: false });
    if (r?.ok !== true) log.warn(`${tag} alerta da contradição de identidade não chegou ao síndico`);
  }

  // ------------------------------------------------------------ visitante estrangeiro

  const falasDoVisitante = () => s.transcricao.filter((f) => f.papel === 'visitante').map((f) => f.texto);

  function verificarEstrangeiro() {
    if (s.estrangeiro || emergencia || s.motivoFim) return;
    const { decisao, idioma } = avaliarLingua(
      falasDoVisitante(),
      s.transcricao.filter((f) => f.papel === 'ia').map((f) => f.texto),
      { conhecidos: s.nomesConhecidos ?? [] },
    );
    if (decisao === 'duvida' && !s.duvidaLingua) {
      s.duvidaLingua = true;
      s.idiomaDuvida = idioma;
      log.info(`${tag} talvez o visitante não fale português (${idioma ?? '?'}): a IA pergunta`);
      enviarSistema(instrucaoDuvidaLingua(idioma));
    }
    // Desencontros (12/12): na dúvida, a resposta à pergunta da língua decide pelo sentido — "Não", "No",
    // "só um pouco" dizem que a pessoa não fala português (o "não" contava como voto de português).
    const negou = decisao !== 'estrangeiro' && s.duvidaLingua && negouPortugues(s.transcricao);
    if (decisao !== 'estrangeiro' && !negou) return;
    s.estrangeiro = true;
    log.warn(`${tag} visitante estrangeiro detectado pelas falas${negou ? ' (disse que não fala português)' : ''}; a IA é mandada avisar o morador sem consentimento nem cadastro`);
    s.idioma = idioma ?? s.idiomaDuvida;
    enviarSistema(instrucaoEstrangeiro(idioma, s.aviso.unidade === true));
  }

  /** Rede final: marca ligada, unidade conhecida e nenhum aviso feito → avisa o morador (sem rosto). */
  async function avisoEstrangeiroForcado() {
    const a = s.aviso;
    if (!s.estrangeiro || a.tentado || a.chamouMorador || a.chamouResponsavel || a.isento || !a.unidade || !s.chamarFerramenta) return;
    log.warn(`${tag} fim com visitante estrangeiro sem aviso: avisar_morador feito pelo agente`);
    await s.chamarFerramenta({
      nome: 'avisar_morador',
      args: { nome: nomeEstrangeiro(falasDoVisitante()) ?? 'Visitante estrangeiro', motivo: MOTIVO_ESTRANGEIRO, tipo: 'visita', consentimento_rosto: false },
    }, { interno: true });
  }

  // ------------------------------------------------------------ leva 3: rede de segurança do aviso

  /**
   * R1: a IA afirma ter avisado o morador; ninguém chamou avisar_morador nem o morador está sendo
   * chamado, e não é emergência, pergunta nem bloqueio (revisão r1; convite avisa: bancada 29/11).
   */
  const avisoFaltando = () => !s.aviso.tentado && !s.aviso.chamouMorador && !s.aviso.chamouResponsavel && !s.aviso.isento;

  function agendarCobrancaAviso(esperaMs = ESPERA_COBRANCA_AVISO_MS) {
    if (!avisoFaltando() || s.aviso.checagem != null || s.aviso.cobrancas >= MAX_COBRANCAS_AVISO) return;
    s.aviso.checagem = agendar(() => {
      s.aviso.checagem = null;
      s.aviso.porPromessa = false;
      if (s.motivoFim || !avisoFaltando() || s.aviso.cobrancas >= MAX_COBRANCAS_AVISO) return;
      s.aviso.cobrancas += 1;
      log.warn(`${tag} a IA disse que avisou o morador sem avisar_morador (cobrança ${s.aviso.cobrancas}/${MAX_COBRANCAS_AVISO})`);
      enviarSistema(COBRANCA_AVISO);
    }, esperaMs);
  }

  /** 12/12: a checagem armada por uma promessa cai quando o cadastro segue (pergunta, pedido de dado, ferramenta). */
  function cancelarCobrancaDaPromessa() {
    if (!s.aviso.porPromessa || s.aviso.checagem == null) return;
    cancelar(s.aviso.checagem);
    s.aviso.checagem = null;
    s.aviso.porPromessa = false;
    log.info(`${tag} cobrança da promessa do aviso cancelada: o cadastro segue`);
  }

  /**
   * R2: encerrar sem nenhum avisar_morador com a unidade conhecida e o nome dito, sem emergência,
   * pergunta ao condomínio, bloqueio, despedida do visitante ou silêncio. Sinais objetivos:
   * o que as ferramentas responderam e a transcrição.
   */
  function faltaAvisoAoEncerrar() {
    const a = s.aviso;
    if (a.cobrouEncerrar || a.tentado || a.chamouMorador || a.chamouResponsavel || a.isento || !a.unidade) return false;
    if (s.avisouSilencio || s.aguardandoMorador) return false;
    // Revisão r1: o visitante que foi embora calado não segura o encerrar (só barra com fala recente).
    if (s.ultimaFalaVisitanteEm == null || relogio() - s.ultimaFalaVisitanteEm > VISITANTE_PRESENTE_MS) return false;
    if (!a.nomeDito && !nomeFoiDito(s.transcricao)) return false;
    // Revisão 29f I2: o aviso depois do "não atendeu" é oferta; "não, obrigado" a ela encerra.
    if (a.ofertaDesde != null && recusouOferta(s.transcricao.slice(a.ofertaDesde))) return false;
    return !visitanteDesistiu(s.transcricao);
  }

  /** O que cada ferramenta diz sobre o aviso (R1/R2). */
  function anotarAviso(nome, r, args) {
    const a = s.aviso;
    if (FERRAMENTAS_DO_CADASTRO.has(nome)) cancelarCobrancaDaPromessa();
    if (r?.erro === 'fora_da_ia') a.isento = true;
    if (nome === 'identificar_unidade' && r?.encontrada === true) a.unidade = true;
    else if (nome === 'esperados_hoje' && !r?.erro) {
      // Bancada 29/11 (chamada 52): convite reconhecido não dispensa o aviso ao morador.
      a.nomeDito = true;
    } else if (nome === 'tirar_foto') a.nomeDito = true;
    // 12/12 (desencontros d, documento 0): o documento recusado não cria pedido — as redes do aviso (R1/R2)
    // continuam valendo, como antes do avisar_morador.
    // Revisão final 14/12 (minor 8): PIN do convite errado ou bloqueado também não cria pedido.
    else if (nome === 'avisar_morador' && r?.ok === false && ['documento_invalido', 'pin_incorreto', 'pin_bloqueado'].includes(r?.motivo)) a.tentado = false;
    else if (nome === 'chamar_morador') {
      if (r?.ok === true) {
        a.chamouMorador = true;
        // F26 resíduo (11/12): a rodada nova é do morador; a marca do responsável não segura mais a R1/R2.
        a.chamouResponsavel = false;
      }
      if (r?.motivo === 'nao_permitido') a.isento = true;
    } else if (nome === 'chamar_responsavel') {
      // F26: o responsável é o humano que decide enquanto toca; se não atender, a R1/R2 voltam a valer
      // (o visitante não sai sem aviso). Só a emergência dispensa o aviso de vez.
      if (r?.ok === true) {
        a.chamouResponsavel = true;
        // F26 inverso (11/12): a rodada nova é do responsável; um "morador não atendeu" velho não pode mais agir.
        a.chamouMorador = false;
        if (args?.motivo === 'emergencia') a.isento = true;
      }
    } else if (nome === 'alertar_sindico' || nome === 'perguntar_condominio') a.isento = true;
  }

  // ------------------------------------------------------------ tempo (F21)

  /** O toque do morador ou do responsável chamado pela IA ainda pode estar em curso. */
  const tocando = () => s.toqueAte != null && relogio() < s.toqueAte;

  /**
   * Aviso de meio minuto e corte por tempo. Com toque em curso, nenhum dos dois: volta a conferir no
   * fim da janela (ou no teto). Depois do toque, meio minuto para concluir, sem passar do teto.
   */
  function conferirTempo() {
    s.tempo.h = null;
    if (s.motivoFim) return;
    const agora = relogio();
    const teto = s.inicio + tetoCorteMs;
    if (tocando() && agora < teto) {
      if (!s.tempo.adiado) log.info(`${tag} tempo: toque em curso, aviso e corte adiados`);
      s.tempo.adiado = true;
      s.tempo.h = agendar(conferirTempo, Math.min(s.toqueAte, teto) - agora);
      return;
    }
    if (s.tempo.adiado) {
      s.tempo.adiado = false;
      s.tempo.corteEm = Math.max(s.tempo.corteEm, Math.min(agora + AVISO_TEMPO_MS, teto));
      s.tempo.avisado = false; // o aviso vai (de novo) depois do toque
    }
    if (agora >= s.tempo.corteEm) {
      encerrarInterno('tempo');
      return;
    }
    if (!s.tempo.avisado && agora >= s.tempo.corteEm - AVISO_TEMPO_MS) {
      s.tempo.avisado = true;
      enviarSistema(s.pedidoPendente ? AVISO_TEMPO_PEDIDO : AVISO_TEMPO);
    }
    const proximo = s.tempo.avisado ? s.tempo.corteEm : s.tempo.corteEm - AVISO_TEMPO_MS;
    s.tempo.h = agendar(conferirTempo, proximo - agora);
  }

  function aoInterrompido() {
    if (!s.midia || s.liberado.midia) return;
    if (s.falaInicio != null && relogio() - s.falaInicio < ECO_MS) return;
    s.midia.limpar();
    s.audioAte = relogio();
  }

  function aoUso(u) {
    for (const k of Object.keys(s.uso)) s.uso[k] += Number(u?.[k]) || 0;
  }

  function aoFimMotor({ motivo, erro } = {}) {
    if (s.motivoFim) return;
    log.warn(`${tag} motor terminou sozinho (${motivo}${erro ? `: ${erro.message}` : ''})`);
    encerrarInterno('erro');
  }

  /** Fala do visitante: pedido de tempo abre a janela maior; outra resposta fecha o episódio do silêncio. */
  function anotarFalaParaOSilencio(t) {
    const sil = s.silencio;
    sil.gentil = false;
    sil.reperguntou = false;
    sil.repetiu = false;
    sil.semDadoEm = null; // a pessoa falou: o pedido feito pelo silêncio volta à espera normal
    sil.janelasCalado = 0;
    if (PEDE_TEMPO.test(simplesFala(t))) {
      sil.pediuTempo = true; // a pergunta de dado continua sem resposta
      if (sil.dado) sil.falouNoDado = true;
    } else {
      sil.pediuTempo = false;
      sil.dado = null;
      sil.falouNoDado = false;
    }
  }

  /**
   * Revisão 12/12: sinal de que a pessoa ainda está no portão depois da pergunta de dado repetida — uma
   * fala transcrita dela: o pedido de tempo dito à pergunta, ou uma fala final depois de repetir. Integração
   * (12/12): a voz do VAD sozinha (RMS) não conta — moto, TV, chuva e vento passam do limiar, e o "siga sem
   * o dado" virava pedido ao morador (push e 2 janelas de 45 s) para quem já tinha ido embora.
   */
  function pessoaNoPortao() {
    const sil = s.silencio;
    if (sil.falouNoDado) return true; // "peraí, vou pegar o documento" dito à pergunta
    return sil.reperguntouEm != null && s.ultimaFalaVisitanteEm != null && s.ultimaFalaVisitanteEm > sil.reperguntouEm;
  }

  function despedirPeloSilencio(texto, segundosCalado) {
    s.avisouSilencio = true;
    log.info(`${tag} silêncio de ${segundosCalado} s`);
    enviarSistema(texto);
    s.corteSilencio = agendar(() => encerrarInterno('silencio'), CORTE_SILENCIO_MS);
  }

  /** A unidade e o nome já foram ditos e o morador ainda não foi avisado (o que o aviso precisa). */
  const cadastroFeito = () => s.aviso.unidade && (s.aviso.nomeDito || nomeFoiDito(s.transcricao)) && avisoFaltando() && !s.estrangeiro;

  /**
   * 22/12: a vez é da IA e ela parou — a pessoa já falou, as falas da IA depois disso não perguntam nem pedem
   * nada, nenhuma ferramenta está em curso e ninguém foi avisado.
   */
  function iaParou(espera = ESPERA_A_PESSOA) {
    if (emergencia || s.estrangeiro || s.pedidoPendente || s.aguardandoMorador || s.ferramentasEmCurso > 0) return false;
    if (s.iaParou >= MAX_IA_PAROU || s.silencio.dado || s.pediuSoletrar || s.silencio.pediuTempo) return false;
    if (!s.aviso.unidade || !avisoFaltando() || visitanteDesistiu(s.transcricao)) return false;
    const { bloco } = ultimoBlocoDaIa();
    return bloco.length > 0 && !espera.test(bloco);
  }

  /** As falas da IA depois da última fala do visitante, juntas (vazio se ele nunca falou ou falou por último). */
  function ultimoBlocoDaIa() {
    let k = s.transcricao.length - 1;
    const falas = [];
    while (k >= 0 && s.transcricao[k].papel !== 'visitante') {
      if (s.transcricao[k].papel === 'ia') falas.unshift(s.transcricao[k].texto);
      k -= 1;
    }
    return { bloco: k >= 0 ? falas.join(' ').trim() : '' };
  }

  /** A pergunta pode ser repetida agora (uma vez por resposta que faltou). */
  function podeRepetirPergunta() {
    const sil = s.silencio;
    if (sil.dado || sil.gentil || sil.repetiu || sil.pediuTempo || s.pedidoPendente || s.aguardandoMorador) return false;
    return (emergencia || avisoFaltando()) && !visitanteDesistiu(s.transcricao);
  }

  function limiteDoSilencio() {
    if (iaParou()) return IA_PAROU_MS;
    if (podeRepetirPergunta() && (s.midia?.falaPerdidaMs?.() ?? 0) >= FALA_PERDIDA_MINIMA_MS) return FALOU_POR_CIMA_MS;
    if (s.aguardandoMorador || s.silencio.pediuTempo) return SILENCIO_ESPERANDO_MS;
    return s.pediuSoletrar ? SILENCIO_SOLETRANDO_MS : SILENCIO_MS;
  }

  /**
   * O silêncio venceu: com o pedido pendente, só o lembrete de que segue aguardando; senão, em degraus
   * (aviso gentil, a pergunta de novo, seguir sem o dado) antes da despedida com o corte em +8 s.
   */
  function aoSilencio(agora) {
    const segundosCalado = Math.round((agora - s.ultimaAtividade) / 1000);
    const sil = s.silencio;
    const degrau = (texto, oQue) => {
      log.info(`${tag} silêncio de ${segundosCalado} s: ${oQue}`);
      s.ultimaAtividade = agora; // a próxima janela conta daqui (e da fala da IA)
      enviarSistema(texto);
    };
    if (s.pedidoPendente) {
      // Revisão 12/12: o pedido que saiu depois do "siga sem o dado", sem a pessoa falar mais nada.
      if (sil.semDadoEm != null && (sil.janelasCalado += 1) >= MAX_JANELAS_PEDIDO_CALADO) {
        return despedirPeloSilencio(SILENCIO_DESPEDIDA_AVISADO, segundosCalado);
      }
      if (s.tempo.corteEm != null && s.tempo.corteEm - agora < SILENCIO_ESPERANDO_MS) {
        return degrau(SILENCIO_AGUARDANDO_FIM, 'pedido pendente perto do fim, a IA não promete esperar');
      }
      return degrau(SILENCIO_AGUARDANDO_PEDIDO, 'pedido pendente, a IA diz que segue aguardando');
    }
    if (sil.pediuTempo && !sil.gentil) {
      sil.pediuTempo = false;
      sil.gentil = true;
      return degrau(SILENCIO_PEDIU_TEMPO, 'a pessoa pediu um momento, aviso gentil');
    }
    if (sil.dado && !sil.reperguntou) {
      sil.reperguntou = true;
      sil.reperguntouEm = agora;
      return degrau(silencioPerguntaDeNovo(sil.dado), `sem resposta (${sil.dado}), a IA pergunta de novo`);
    }
    if (sil.dado && !sil.avisouSemDado && cadastroFeito() && pessoaNoPortao()) {
      sil.avisouSemDado = true;
      sil.semDadoEm = agora;
      return degrau(silencioSigaSemDado(sil.dado), `sem resposta (${sil.dado}), a pessoa segue no portão: segue sem o dado`);
    }
    // Aqui já passou a janela toda: "olhe para a câmera" sem nada depois também é a IA parada.
    if (iaParou(PERGUNTA_A_PESSOA)) {
      s.iaParou += 1;
      return degrau(IA_PAROU, 'a IA parou sem perguntar nem avisar: continua sozinha');
    }
    if (emergencia && podeRepetirPergunta()) {
      sil.repetiu = true;
      return degrau(SILENCIO_REPITA_EMERGENCIA, 'emergência sem resposta, a IA pergunta de novo uma vez');
    }
    if (!emergencia && podeRepetirPergunta()) {
      const falas = s.transcricao.filter((f) => f.papel !== 'sistema');
      const ultima = falas.at(-1);
      if (ultima?.papel === 'visitante') {
        sil.repetiu = true;
        return degrau(IA_NAO_RESPONDEU, 'a pessoa falou por último e a IA não respondeu');
      }
      if (ultima && PERGUNTA_A_PESSOA.test(ultima.texto)) {
        sil.repetiu = true;
        return degrau(SILENCIO_REPITA, 'sem resposta, a IA repete a pergunta uma vez');
      }
    }
    despedirPeloSilencio(SILENCIO_DESPEDIDA, segundosCalado);
  }

  // Silêncio: 15 s sem fala do visitante nem áudio da IA → aviso; +8 s → corte (12/12: em degraus, aoSilencio).
  function passo() {
    if (s.motivoFim) return;
    const agora = relogio();
    const fila = filaMs();
    if (fila > 0) s.ultimaAtividade = Math.max(s.ultimaAtividade, agora + fila);
    // 12/12 (desencontros, tempo-turnos 8): o relógio só andava com a fala FINAL e quem falava direto por
    // mais de ~14 s recebia "ficou em silêncio" no meio da fala. A voz do VAD também é atividade — revisão
    // 12/12: só até 30 s depois da última fala final do visitante ou do fim do áudio da IA. Sem teto, moto,
    // chuva ou TV no portão (RMS acima do limiar) seguravam a chamada abandonada até os 300 s (era 25 s).
    const vad = s.midia?.ultimaFalaEm?.();
    const referencia = Math.max(s.ultimaFalaVisitanteEm ?? -Infinity, s.audioAte);
    if (Number.isFinite(vad) && vad <= agora && vad - referencia <= VAD_SEM_FALA_MS) s.ultimaAtividade = Math.max(s.ultimaAtividade, vad);
    // dbg-ia D6 (11/12): enquanto o toque do morador/responsável vale (até 60 s + folga, config do
    // condomínio), o silêncio não manda despedir: os 45 s da espera cortavam antes de ele poder atender.
    if (!s.avisouSilencio && !s.despedindo && !tocando()) {
      if (fila <= 0 && agora - s.ultimaAtividade >= limiteDoSilencio()) aoSilencio(agora);
    }
    agendar(passo, PASSO_MS);
  }

  function marcarAtividade() {
    s.ultimaAtividade = Math.max(s.ultimaAtividade, relogio());
  }

  // ferramenta encerrar: espera a despedida tocar (ela pode vir antes ou depois do resultado).
  function despedir({ resumo, classificacao }) {
    // Grava antes de qualquer retorno: com o morador atendendo, a apresentação já está
    // em curso (moradorAtendeu) e o relatório sai pelo encerrar('morador').
    if (s.resumo == null) s.resumo = resumo;
    if (s.classificacao == null) s.classificacao = classificacao;
    if (s.despedindo || s.motivoFim) return;
    s.despedindo = true;
    // 12/12: a despedida mandada pelo silêncio é desfeita se a pessoa voltar a falar (aoTexto).
    s.despedidaDoSilencio = s.avisouSilencio;
    s.despedida += 1;
    const geracao = s.despedida;
    const marco = relogio();
    (async () => {
      await esperarAte(
        () => s.motivoFim || s.entregandoAoMorador || s.despedida !== geracao || (filaMs() <= 0 && relogio() - Math.max(marco, s.audioAte) >= QUIETO_DESPEDIDA_MS),
        TETO_FALA_MS,
      );
      if (s.despedida !== geracao) return; // desfeita: a pessoa voltou a falar
      // dbg-ia D3 (11/12): o morador chamado atendeu no meio da despedida — o fim é do moradorAtendeu
      // (apresentação e motivo morador; com motivo ia o serviço não move a ponte nem começa a escuta).
      if (s.entregandoAoMorador) return;
      await encerrarInterno('ia');
    })();
  }

  /**
   * Leva 2, D (auditoria C1): consentimento_rosto e maior_idade verdadeiros só ficam com um sim claro
   * do visitante na transcrição (consentimento.js); senão viram falso. A fala que justificou o sim é
   * a prova e vai no log, mascarada (sem documento nem telefone).
   */
  function conferirFala(entrada) {
    if (!entrada || typeof entrada !== 'object') return entrada;
    // C06 (12/12): a prova vem só da conferência abaixo — a que o modelo mandar é descartada.
    const { prova_consentimento: _doModelo, ...args } = entrada;
    if (args.consentimento_rosto !== true && args.maior_idade !== true) return args;
    const c = conferirConsentimento(s.transcricao, args);
    const saida = { ...args };
    if (args.consentimento_rosto === true) saida.consentimento_rosto = c.consentimento_rosto;
    if (args.maior_idade === true) saida.maior_idade = c.maior_idade;
    const fala = (v) => (v == null ? '-' : `"${v.slice(0, 120)}"`);
    if (c.consentimento_rosto && c.maior_idade) {
      // 12/12 (revisão da integração): a prova sai da transcrição JÁ mascarada (mascararTranscricao, a
      // regra da transcrição guardada: janela do documento e soma entre falas). Com o mascararTexto (só
      // 9+ dígitos) o "sim, pode, o final do CPF é 488 52" saía mascarado na transcrição e cru na prova,
      // que fica enquanto a declaração existir. Mesmas falas (a máscara é fala a fala, mesmo índice);
      // a decisão acima segue na transcrição bruta.
      const mascaradas = respostasDoConsentimento(mascararTranscricao(s.transcricao));
      const rosto = mascaradas.rosto ?? '[removido]';
      const idade = mascaradas.idade ?? '[removido]';
      log.info(`${tag} consentimento_rosto mantido: rosto=${fala(rosto)} idade=${fala(idade)}`);
      // C06 (12/12): a prova ia só ao journald e à transcrição (30 dias); agora segue no pedido e fica
      // gravada com a declaração. Mascarada (sem documento nem telefone) e curta.
      saida.prova_consentimento = {
        versao: VERSAO_PERGUNTAS_CONSENTIMENTO,
        rosto: rosto.slice(0, 200),
        idade: idade.slice(0, 200),
        // 12/12 (dono): a idade dita anotada em anos ("tenho 22" → 22), quando a pessoa disse o número.
        ...(Number.isInteger(c.prova?.idade_anos) ? { idade_anos: c.prova.idade_anos } : {}),
      };
    } else {
      log.info(`${tag} consentimento_rosto rebaixado (rosto=${c.consentimento_rosto}, maior_idade=${c.maior_idade}; sem sim claro na fala do visitante)`);
    }
    return saida;
  }

  /**
   * N3 (12/12, chamada 136): à pergunta da idade o visitante disse "tenho six seven" e a IA seguiu para
   * a foto. Antes da foto o agente confere as respostas na fala (consentimento.js): primeiro o sim ao
   * rosto, depois a maioridade. Ambígua na 1ª vez → a IA pergunta de novo; ainda ambígua, não ou menor →
   * sem rosto, sem foto. Revisão N3 (12/12): sem a pergunta na fala (a IA pulou ou usou outra frase), a
   * foto ia à API (snapshot + DetectFaces) sem conferência nenhuma; agora conta como resposta ambígua.
   * Devolve a resposta da ferramenta (sem executar) ou null para seguir.
   */
  /**
   * Ciclos 14/12 (sintético, rodadas 1 e 2): mesmo com o prompt, o modelo chamava esperados_hoje logo depois do
   * motivo e só então perguntava o documento; sem o CPF, o cadastro de quem já veio não era achado. Uma vez por
   * chamada, o esperados_hoje de visita ou serviço sem documento e sem a pergunta do documento na fala da IA
   * volta para a IA perguntar (sem ir à API nem gastar o uso). Entrega e outro, com documento, ou com a pergunta
   * já feita (a pessoa não quis dizer): segue. Devolve a resposta da ferramenta (sem executar) ou null.
   */
  function esperadosAntesDoDocumento(args) {
    if (s.esperadosSegurado) return null;
    const a = args && typeof args === 'object' ? args : {};
    if (a.tipo != null && a.tipo !== '' && !TIPOS_ESPERA_DOCUMENTO.has(a.tipo)) return null;
    if (typeof a.documento === 'string' && a.documento.trim()) return null;
    if (s.transcricao.some((f) => f.papel === 'ia' && PERGUNTA_DOCUMENTO_DITA.test(f.texto))) return null;
    s.esperadosSegurado = true;
    log.info(`${tag} esperados_hoje segurado: a pergunta do documento ainda não foi feita (a IA pergunta)`);
    return { esperado: 'aguarde_documento', orientacao: ORIENTACAO_AGUARDE_DOCUMENTO };
  }

  function conferirConsentimentoAntesDaFoto() {
    const rosto = rostoNaFala(s.transcricao);
    if (rosto.avaliacao !== 'sim') {
      if (rosto.avaliacao === 'ambigua' && rosto.perguntas < 2 && !s.fotoSegurada.rosto) {
        s.fotoSegurada.rosto = true;
        log.info(`${tag} tirar_foto segurada: sem sim claro ao rosto na fala (${rosto.perguntas ? 'resposta não clara' : 'sem a pergunta'}; a IA pergunta)`);
        return { ok: false, motivo: 'consentimento_nao_claro', orientacao: rosto.perguntas ? ORIENTACAO_ROSTO_DE_NOVO : ORIENTACAO_ROSTO_PERGUNTAR };
      }
      log.info(`${tag} tirar_foto recusada: sem sim claro ao rosto na fala (${rosto.avaliacao}); segue sem rosto`);
      return { ok: false, motivo: 'sem_consentimento', orientacao: ORIENTACAO_SEM_CONSENTIMENTO };
    }
    const { perguntas, avaliacao, corte } = idadeNaFala(s.transcricao);
    if (avaliacao === 'maior') return null;
    if (avaliacao === 'ambigua' && perguntas < 2 && !s.fotoSegurada.idade) {
      s.fotoSegurada.idade = true;
      log.info(`${tag} tirar_foto segurada: a resposta da idade não ficou clara (${perguntas ? (corte ? 'idade cortada' : 'resposta não clara') : 'sem a pergunta'}; a IA pergunta)`);
      return { ok: false, motivo: 'idade_nao_clara', orientacao: perguntas ? (corte ? ORIENTACAO_IDADE_CORTADA : ORIENTACAO_IDADE_DE_NOVO) : ORIENTACAO_IDADE_PERGUNTAR };
    }
    // Desencontros (12/12): a idade cortada de novo ("dois" depois de "dois anos") é o meio-duplex, não
    // falta de resposta — uma última vez, por sim ou não (teto: 3 perguntas).
    if (avaliacao === 'ambigua' && corte && perguntas < 3 && !s.fotoSegurada.idadeSimNao) {
      s.fotoSegurada.idadeSimNao = true;
      log.info(`${tag} tirar_foto segurada: a idade chegou cortada de novo; a IA pergunta por sim ou não`);
      return { ok: false, motivo: 'idade_nao_clara', orientacao: ORIENTACAO_IDADE_SIM_NAO };
    }
    log.info(`${tag} tirar_foto recusada: sem maioridade clara na fala (${avaliacao}); segue sem rosto`);
    return { ok: false, motivo: 'sem_idade', orientacao: ORIENTACAO_SEM_IDADE };
  }

  /**
   * Sintético 12/12 (A/B dos nomes, cenário 57): "vim visitar o bloco A apartamento cento e seis" — a IA confirmou
   * a unidade em voz alta e chamou avisar_morador sem identificar_unidade; voltava só sem_unidade e ela
   * perguntava a unidade de novo (e dizia "Estou aguardando a resposta"). O sem_unidade dessas ferramentas
   * volta com a orientação de identificar a unidade JÁ DITA. Revisão: identificar sozinho, pela fala, fixava a
   * unidade errada (correção dita depois, duas unidades na mesma fala) e avisava o morador errado — quem escolhe
   * o trecho é o modelo, que sabe o que foi confirmado.
   */
  const PRECISAM_DA_UNIDADE = new Set(['esperados_hoje', 'avisar_morador', 'chamar_morador']);
  const ORIENTACAO_SEM_UNIDADE = 'A unidade ainda não foi identificada no sistema e nada foi enviado ao morador. Se a pessoa já disse a unidade (ou você já confirmou), chame identificar_unidade agora com só o bloco e o número que ela confirmou (ex.: "bloco A 106"), sem perguntar de novo, e depois chame esta ferramenta outra vez. Só pergunte a unidade se ela ainda não disse. Não diga que avisou ou que está aguardando.';
  const semUnidade = (nome, r) => PRECISAM_DA_UNIDADE.has(nome) && (r?.esperado === 'sem_unidade' || (r?.ok === false && r?.motivo === 'sem_unidade'));

  /** Ferramentas que levam o nome do visitante (o argumento de cada uma) e passam pela conferência do nome. */
  const NOME_DO_VISITANTE = { esperados_hoje: 'nome_visitante', avisar_morador: 'nome' };
  /**
   * C01 (revisão 12/12): chamar_morador e chamar_responsavel levam o nome confirmado (a API confere o bloqueio)
   * e recebem a soletração como o aviso; a conferência pelo dicionário fica só nas duas de cima (não atrasa a
   * ligação nem o plantão).
   */
  const NOME_SOLETRADO = { ...NOME_DO_VISITANTE, chamar_morador: 'nome', chamar_responsavel: 'nome' };
  /**
   * Fala da IA que já pediu o nome de novo (o teto do prompt: no máximo 2 pedidos). Precisa falar de
   * nome: "repita o CPF devagar" não conta (revisão 10/12).
   */
  // 12/12 (desencontros d, nome 0): "Qual o seu primeiro nome?", "E o seu sobrenome?" e "de novo" também
  // são novos pedidos do nome (o do morador não conta).
  const pediuNomeDeNovo = (t) => /\b(nome|sobrenome)\b/i.test(t) && !/\bmorador\b/i.test(t)
    && (/\bsoletr|\brepet|\bdevagar\b|\bde novo\b|\bnovamente\b|meu nome é/i.test(t) || /\b(?:primeiro nome|sobrenome)\b[^?]*\?/i.test(t));

  /**
   * Conferência do nome pelo dicionário (nome-suspeito.js), uma vez por chamada: devolve a resposta
   * da ferramenta (sem executar) quando o nome parece mal ouvido; null para seguir. Entrega e
   * "outro" ficam de fora (ninguém é cadastrado); estrangeiro e emergência também; e se a IA já
   * pediu o nome de novo 2 vezes. Modo 'log' só registra (implantação: medir antes de ligar).
   * O log não leva a palavra (resumirResultado não mascara nome).
   */
  function conferirNomeDito(ferramenta, args, soletradas = []) {
    const campo = NOME_DO_VISITANTE[ferramenta];
    if (!campo || conferirNome === 'desligado' || s.nomeConferido || s.estrangeiro || emergencia) return null;
    const a = args && typeof args === 'object' ? args : {};
    if (a.tipo === 'entrega' || a.tipo === 'outro' || typeof a[campo] !== 'string' || !a[campo].trim()) return null;
    const pedidos = s.transcricao.filter((f) => f.papel === 'ia' && pediuNomeDeNovo(f.texto)).length;
    if (pedidos >= 2) return null;
    // N7 ('ligado'): a palavra que o visitante já soletrou não volta para soletrar de novo.
    const trechos = a[campo].trim().split(/\s+/);
    const suspeitas = palavrasSuspeitas(a[campo]).filter((x) => !soletradas.includes(trechos.indexOf(x.original)));
    if (!suspeitas.length) return null;
    // Sobrenome estrangeiro com grafia provável: o log leva a origem (árabe/italiano/anglo), nunca a palavra.
    const motivos = suspeitas.map((x) => `${x.motivo}${x.sugestao ? `:${x.sugestao.origem}` : ''}/${x.posicao === 0 ? 'primeiro' : 'sobrenome'}`).join(', ');
    // N1 (12/12, 46 chamadas reais): o 'primeiro' só volta para a IA com a suspeita no primeiro nome
    // (o acerto real: o primeiro nome perdido); só sobrenome raro (Ruffini/Rufini, 4 falsos positivos)
    // fica no log, como no modo 'log'.
    const soPrimeiro = conferirNome === 'primeiro';
    const primeiroSuspeito = suspeitas.some((x) => x.posicao === 0);
    // Modo 'log': uma linha por chamada (a mesma regra do 'ligado', que só dispara uma vez), senão a
    // contagem de disparos sai inflada (revisão 10/12).
    if (conferirNome === 'log' || (soPrimeiro && !primeiroSuspeito)) {
      if (!s.nomeConferidoLog) log.info(`${tag} conferência do nome dispararia (${ferramenta}: ${motivos})`);
      s.nomeConferidoLog = true;
      return null;
    }
    log.info(`${tag} conferência do nome disparou (${ferramenta}: ${motivos})`);
    s.nomeConferido = true;
    // A R1 não cobra o aviso no meio do repetir/soletrar, mas volta depois da resposta do visitante
    // (revisão 10/12: cancelar de vez deixava "já avisei" sem aviso nenhum se a IA não chamasse de novo).
    if (s.aviso.checagem != null) {
      cancelar(s.aviso.checagem);
      s.aviso.checagem = null;
      s.aviso.rearmarAposNome = true;
    }
    const orientacao = soPrimeiro ? ORIENTACAO_REPETIR_NOME : orientacaoSoletrar(a[campo], suspeitas);
    // N7: a soletração que vier troca só as palavras que a conferência mandou soletrar.
    if (/soletr/i.test(orientacao)) {
      const indices = [...new Set(suspeitas.map((x) => trechos.indexOf(x.original)).filter((i) => i >= 0))];
      s.alvoSoletrar = indices.length ? { indices } : null;
    }
    return { ok: false, motivo: 'confirmar_nome', orientacao };
  }

  function criarFerramentas(idChamada) {
    const executar = criarExecutor({
      api,
      idChamada,
      limites,
      log,
      aoEncerrar: despedir,
      aoChamarMorador: (toqueS, quem, ids) => {
        s.aguardandoMorador = true;
        s.ultimoChamado = quem === 'responsavel' ? 'responsavel' : 'morador';
        // M2 (11/12): quem de fato atende é conferido pelo uid contra os responsáveis tocados.
        // A API devolve a lista acumulada (a que vale para ehResponsavelDaChamada): substitui. chamar_morador zera
        // o papel de responsável na API, então aqui também.
        if (quem === 'responsavel') { if (Array.isArray(ids)) s.responsaveisIds = new Set(ids); } else s.responsaveisIds = new Set();
        s.toqueAte = relogio() + toqueS * 1000 + FOLGA_JANELA_TOQUE_MS;
        marcarAtividade();
        emitir(aoChamarMoradorFns, toqueS, quem);
      },
    });
    s.executar = executar; // N2: o alerta da contradição de identidade vai direto ao executor
    // 12/12 (sintético, tempo-turnos 3): o modelo às vezes manda o mesmo toolUse duas vezes no turno; as
    // duas iam à API (o limite gasto em dobro, dois pedidos de nome do morador, o 2º aviso com
    // pedido_pendente). A cópia que chega com a primeira ainda em curso recebe a mesma resposta; depois
    // da resposta, a mesma chamada é outra rodada (o tirar_foto de novo depois do "de_lado").
    const emCurso = new Map();
    return ({ nome, args }, opcoes = {}) => {
      const chave = chaveDaFerramenta(nome, args);
      const igual = chave && emCurso.get(chave);
      if (igual) {
        log.info(`${tag} ${nome} repetida com os mesmos argumentos enquanto a primeira roda: uma ida só`);
        return igual;
      }
      const p = rodarFerramenta({ nome, args }, opcoes);
      s.ferramentasEmCurso += 1;
      const acabou = () => { s.ferramentasEmCurso -= 1; marcarAtividade(); }; // a vez da IA conta da resposta
      p.then(acabou, acabou);
      if (chave) {
        emCurso.set(chave, p);
        const soltar = () => { if (emCurso.get(chave) === p) emCurso.delete(chave); };
        p.then(soltar, soltar);
      }
      return p;
    };

    async function rodarFerramenta({ nome, args }, { interno = false } = {}) {
      s.ferramentas[nome] = (s.ferramentas[nome] ?? 0) + 1;
      // dbg-ia D2 (11/12): decidido o fim (tempo, silêncio, morador, erro), o motor ainda fica aberto
      // enquanto a despedida toca; ferramenta que o modelo chama nessa janela não vai à API (a chamada
      // ainda está em `ia` lá: tocaria o morador ou criaria pedido de quem já foi cortado). Só a rede do
      // estrangeiro (interno) passa; encerrar é inofensivo.
      if (s.motivoFim && !interno && nome !== 'encerrar') {
        log.info(`${tag} ${nome} depois do fim (${s.motivoFim}): não executada`);
        return { erro: 'fora_da_ia' };
      }
      marcarAtividade();
      // R-emerg: na vaga reservada só a emergência (alertar_sindico) e o encerrar rodam.
      if (emergencia && !FERRAMENTAS_EMERGENCIA.has(nome)) return { erro: 'ferramenta_desconhecida' };
      if (s.estrangeiro && FERRAMENTAS_BLOQUEADAS_ESTRANGEIRO.has(nome)) {
        log.info(`${tag} ${nome} bloqueada: visitante estrangeiro`);
        return { erro: 'visitante_estrangeiro', orientacao: ORIENTACAO_ESTRANGEIRO };
      }
      // Auditoria M2 (01/12): depois do aviso com ok, a foto do pedido é a que o morador recebeu —
      // nenhuma foto nova (a API também recusa; aqui nem chega a ela).
      if (nome === 'tirar_foto' && s.pedidoAvisado) {
        log.warn(`${tag} tirar_foto bloqueada: pedido ao morador já enviado (a foto do pedido fica)`);
        return { ok: false, motivo: 'pedido_em_andamento' };
      }
      if (nome === 'tirar_foto') {
        const foto = conferirConsentimentoAntesDaFoto();
        if (foto) return foto;
        // 12/12 (desencontros, tempo-turnos 6): o modelo manda o tirar_foto mais rápido que o tempo real, e o
        // snapshot saía com o "olhe para a câmera, sem boné nem óculos escuros" ainda na fila (5 s por tocar).
        // A foto espera o pedido tocar (até 6 s); o teto do motor para tirar_foto cobre a espera.
        marcarAtividade();
        await esperarAte(() => s.motivoFim || filaMs() <= 0, ESPERA_FALA_ANTES_DA_FOTO_MS);
        if (s.motivoFim) return { erro: 'indisponivel' };
      }
      // Análise 10/12 (40 chamadas reais): o começo do nome some ("nícius", "Mica", "isso, vilela") e a
      // confirmação falada não pega. Uma vez por chamada, um nome com palavra fora do dicionário IBGE+TSE
      // volta para a IA pedir de novo ("meu nome é…") e soletrar; na segunda vez segue como vier.
      // N7: a palavra que o visitante soletrou entra no lugar da que o modelo escreveu (modo 'ligado').
      // Revisão N7: a orientação da conferência manda chamar de novo "sem confirmar outra vez" — a IA
      // pode chamar sem falar depois das letras, e a janela tem de fechar aqui também.
      if (NOME_SOLETRADO[nome] && s.soletrando?.falas.length) fecharJanelaSoletracao(false);
      const soletrada = aplicarSoletracao(nome, args);
      args = soletrada.args;
      const conferida = conferirNomeDito(nome, args, soletrada.soletradas);
      if (conferida) return conferida;
      if (nome === 'esperados_hoje') {
        const espera = esperadosAntesDoDocumento(args);
        if (espera) return espera;
      }
      if (nome === 'encerrar' && s.estrangeiro) await avisoEstrangeiroForcado();
      if (nome === 'encerrar' && faltaAvisoAoEncerrar()) {
        // Leva 3, R2 (cenário 19): sem resposta ao consentimento a IA encerrava sem avisar o morador.
        s.aviso.cobrouEncerrar = true;
        log.warn(`${tag} encerrar sem avisar_morador com a unidade e o nome ditos: a IA é mandada avisar antes`);
        enviarSistema(COBRANCA_ENCERRAR);
        return { ok: false, motivo: 'avise_o_morador_antes' };
      }
      if (nome === 'avisar_morador' && s.estrangeiro) {
        // Depois da marca, QUALQUER aviso sai sem rosto e com o motivo fixo.
        const { maior_idade: _m, prova_consentimento: _p, ...resto } = args && typeof args === 'object' ? args : {};
        args = { ...resto, motivo: MOTIVO_ESTRANGEIRO, consentimento_rosto: false };
        s.aviso.tentado = true;
      } else if (nome === 'avisar_morador') {
        args = conferirFala(args);
        s.aviso.tentado = true;
      }
      const unidadeEstrangeiro = nome === 'identificar_unidade' && s.estrangeiro;
      if (unidadeEstrangeiro) {
        // Sintético 41: o nome que a visitante disse de si não é o do morador procurado.
        const a = args && typeof args === 'object' ? { ...args } : {};
        if (a.nome_morador && ehNomeDoVisitante(a.nome_morador, falasDoVisitante())) {
          log.info(`${tag} identificar_unidade: nome_morador é o nome do próprio visitante estrangeiro; ignorado`);
          delete a.nome_morador;
        }
        const temTexto = typeof a.texto === 'string' && a.texto.trim();
        if (!temTexto && !a.nome_morador) {
          s.falhasUnidade += 1;
          return { encontrada: false, orientacao: orientacaoUnidadeEstrangeiro(s.idioma, s.falhasUnidade) };
        }
        args = a;
      }
      let r = await executar(nome, args);
      if (nome === 'identificar_unidade' && r?.encontrada === true && !r.orientacao && !s.estrangeiro) {
        const fala = falasDoVisitante().find((f) => MOTIVO_DITO.test(f));
        if (fala) r = { ...r, orientacao: orientacaoMotivoDito(fala.replace(/["\d]/g, '').slice(0, 120)) };
      }
      if (nome === 'esperados_hoje' && r?.esperado === 'nao' && !s.conviteNaoAchado && !s.estrangeiro
        && falasDoVisitante().some((f) => DISSE_CONVITE.test(f) && !NEGOU_CONVITE.test(f))) {
        s.conviteNaoAchado = true;
        log.info(`${tag} esperados_hoje: a pessoa disse que tem convite e ele não foi achado (a IA conta e pede o nome de novo)`);
        r = { ...r, orientacao: ORIENTACAO_CONVITE_NAO_ACHADO };
      }
      if (unidadeEstrangeiro && r?.encontrada !== true) {
        // A orientação da API é para o português (nome completo do morador, "diga" pronto): troca.
        // Blocos possíveis (ambíguo) não contam como falha; erro da ferramenta (limite) encerra a busca.
        if (r?.erro) s.falhasUnidade = MAX_FALHAS_UNIDADE_ESTRANGEIRO;
        else if (!Array.isArray(r?.blocos)) s.falhasUnidade += 1;
        r = {
          encontrada: false,
          ...(Array.isArray(r?.blocos) ? { blocos: r.blocos } : {}),
          orientacao: orientacaoUnidadeEstrangeiro(s.idioma, s.falhasUnidade, r?.erro ? null : r?.blocos),
        };
      }
      // Sintético 18 (12/12): o aviso do estrangeiro sem unidade voltava só sem_unidade e a IA perguntava
      // a unidade de novo, sem ir ao identificar_unidade com o que ele já tinha dito.
      if (nome === 'avisar_morador' && s.estrangeiro && r?.ok === false && r?.motivo === 'sem_unidade') {
        r = { ...r, orientacao: orientacaoAvisoSemUnidade(s.idioma) };
      }
      else if (semUnidade(nome, r) && !s.estrangeiro && !r?.orientacao) r = { ...r, orientacao: ORIENTACAO_SEM_UNIDADE };
      anotarAviso(nome, r, args);
      // dbg-ia D1 (11/12): uma rodada nova (morador ou responsável chamado de novo, pedido novo) zera a
      // deduplicação por tempo — o "não atendeu" dela, mesmo em menos de 20 s do anterior, é notícia nova.
      // A cópia velha da mesma rodada continua barrada pelas marcas chamouMorador/chamouResponsavel.
      if (r?.ok === true && RODADA_NOVA.has(nome)) s.ultimoAviso = null;
      marcarAtividade();
      // Revisão final 14/12 (I5): o PIN certo do convite já é a resposta — nada a aguardar do morador.
      if (nome === 'avisar_morador' && r?.ok === true && r?.pelo_convite === true) {
        s.pedidoAvisado = true;
        s.aguardandoMorador = false;
        s.pedidoPendente = false;
      } else if (nome === 'avisar_morador' && r?.ok === true) {
        s.aguardandoMorador = true;
        s.pedidoAvisado = true;
        s.pedidoPendente = true; // D4: até a resposta do pedido (autorizou, não autorizou, expirou)
        s.tipoPedido = args?.tipo ?? null;
        // Revisão N2 (12/12): na entrega o "não é o meu nome" dito antes era o nome do pedido, não o dele.
        if (s.tipoPedido === 'entrega' && s.identidadeNegada) {
          s.identidadeNegada = false;
          log.info(`${tag} marca de contradição de identidade desfeita: o pedido é de entrega`);
        }
        // N2: o visitante já tinha dito que o nome não é o dele: o pedido que acabou de sair leva o alerta.
        if (s.identidadeNegada) void alertarIdentidade();
      }
      // Emergência relatada é urgente mesmo que o síndico não tenha sido avisado (ok false / API fora).
      if (nome === 'alertar_sindico' && args?.urgente === true && r?.erro !== 'argumentos_invalidos') s.urgente = true;
      return r;
    }
  }

  // ------------------------------------------------------------ fim

  // Libera o que existe; idempotente por recurso (roda de novo se a montagem criou mais depois).
  async function liberar() {
    if (s.motor && !s.liberado.motor) {
      s.liberado.motor = true;
      await comTeto(() => s.motor.encerrar(), TETO_OPERACAO_MS, 'encerrar o motor');
    }
    if (!s.ponteIa) return;
    s.liberado.midia = true;
    // Ordem segura (ponte-ia.js): sem morador, o facial sai da ponte antes de a IA e o canal mudo caírem.
    // A ponte só é desfeita aqui quando a conversa nunca começou (depois do ok ela é do serviço).
    await s.ponteIa.liberar({ destruirPonte: !s.conversando, facialCaiu: s.motivoFim === 'origem' });
    // Canal ainda nascendo segue registrado até a rodada que o derruba.
    if (s.ponteIa.resolvido('ia')) registrarCanal(s.canalIa, null);
    if (s.ponteIa.resolvido('ralo')) registrarCanal(s.canalRalo, null);
  }

  function montarRelatorio() {
    const custo = custoUsd(modelo, s.uso, precos);
    // O contrato do ia/fim leva número: sem preço o custo vai 0, mas não passa calado (conversa não é grátis).
    if (custo == null) log.warn(`${tag} modelo ${modelo} sem preço na tabela (VOZ_IA_PRECOS): custo_usd informado como 0`);
    const classificacao = s.classificacao ?? (s.urgente ? 'urgente' : null);
    // N2 (12/12): quem disse que o nome dado não é o dele nunca sai "normal"; a nota vai na frente do
    // resumo (é o motivo do alerta ia_suspeita do fim) e cabe no teto de 200 do resumo.
    const negou = s.identidadeNegada === true;
    return {
      resumo: negou ? `${NOTA_IDENTIDADE}${s.resumo ? ` ${s.resumo}` : ''}`.slice(0, MAX_RESUMO) : s.resumo,
      classificacao: negou && classificacao !== 'urgente' ? 'suspeita' : classificacao,
      // Sem CPF nem telefone ditos (leva 2, F2), nem o CPF ditado em pedaços depois da pergunta do
      // documento (revisão final M2); a API mascara de novo antes de gravar.
      transcricao: mascararTranscricao(s.transcricao),
      motivo_fim: s.motivoFim,
      metricas: {
        modelo,
        duracao_s: s.inicio == null ? 0 : Math.max(0, segundos()),
        turnos: s.turnos,
        latencia_ms: { p50: percentil(s.latencias, 50), p90: percentil(s.latencias, 90), max: percentil(s.latencias, 100) },
        uso: { ...s.uso },
        custo_usd: Number((custo ?? 0).toFixed(6)),
        ferramentas: { ...s.ferramentas },
        // Telemetria do meio-duplex (midia-externa.js): quanto da fala do visitante a cauda zerou.
        ...(typeof s.midia?.estatisticasEco === 'function' ? { eco: s.midia.estatisticasEco() } : {}),
      },
    };
  }

  async function enviarFim(relatorio) {
    if (s.idChamada == null) return false;
    for (let i = 0; ; i += 1) {
      try {
        await api.iaFim(s.idChamada, relatorio);
        return true;
      } catch (e) {
        const definitivo = e?.status >= 400 && e.status < 500; // 4xx: tentar de novo não muda
        if (definitivo || i >= ESPERAS_FIM_MS.length) {
          log.warn(`${tag} ia/fim não foi entregue: ${e.message}`);
          return false;
        }
        await esperar(ESPERAS_FIM_MS[i]);
      }
    }
  }

  function encerrarInterno(motivo) {
    if (s.fim) return s.fim;
    s.motivoFim = MOTIVOS.has(motivo) ? motivo : 'erro';
    sinalizarFim();
    const avisar = s.conversando;
    s.fim = (async () => {
      await null; // s.fim já existe antes de qualquer efeito (reentrância pelo aoFim do motor)
      if (DRENAR.has(s.motivoFim) && s.conversando) await avisoEstrangeiroForcado().catch(() => {});
      cancelarTodos();
      if (DRENAR.has(s.motivoFim) && s.conversando) await esperarAte(() => filaMs() <= 0, TETO_FILA_MS);
      await liberar();
      const relatorio = montarRelatorio();
      const m = relatorio.metricas;
      log.info(`${tag} fim: ${s.motivoFim}; ${m.duracao_s} s, ${m.turnos} turnos, US$ ${m.custo_usd}`);
      if (avisar) emitir(aoTerminarFns, { motivo: s.motivoFim, resultado: s.motivoFim === 'erro' ? 'nao_atendida' : 'atendida_ia' });
      s.envioFim = enviarFim(relatorio);
      return relatorio;
    })();
    return s.fim;
  }

  /** 'ok' quando a sessão abre; 'teto' ou 'fim' antes disso; rejeita se a abertura falhar. */
  async function corridaDaAbertura(sessao) {
    let h;
    const teto = new Promise((r) => { h = temporizador.agendar(() => r('teto'), tetoAberturaMs); });
    try {
      const r = await Promise.race([sessao.then(() => 'ok'), teto, fimSinal.then(() => 'fim')]);
      if (r !== 'ok') sessao.catch(() => {}); // a sessão pendente é cancelada pelo liberar
      return r;
    } finally {
      temporizador.cancelar(h);
    }
  }

  // ------------------------------------------------------------ interface

  /**
   * Abre a conversa. A ponte é sempre criada aqui (IA e canal mudo primeiro, o facial por último):
   * juntar a IA a uma ponte que já tivesse o facial passaria por uma ponte de 2 (ver ponte-ia.js).
   * `atendidoEm`: quando o serviço atendeu o facial (o facial só entra ESPERA_ACK_MS depois disso).
   */
  async function iniciar({ idChamada, canalOrigem, atendidoEm = null }) {
    if (s.iniciado) throw new Error('agente já iniciado');
    s.iniciado = true;
    s.idChamada = idChamada;
    s.canalOrigem = canalOrigem;
    s.inicio = relogio();
    tag = `[ia ${idChamada}]`;

    let ctx;
    try {
      ctx = await api.iaContexto(idChamada);
      if (!ctx || typeof ctx !== 'object') throw new Error('contexto vazio');
    } catch (e) {
      log.warn(`${tag} sem contexto da API: ${e.message}`);
      await encerrarInterno('erro');
      return { ok: false };
    }
    if (s.motivoFim) {
      await s.fim;
      return { ok: false };
    }
    // Nomes do condomínio para o detector de língua, em segundo plano (não atrasa a abertura; sem a
    // rota ou com erro, o detector usa só o dicionário). Ficam no agente: nunca vão ao prompt nem a log.
    if (!emergencia && typeof api.iaNomes === 'function') {
      Promise.resolve()
        .then(() => api.iaNomes(idChamada))
        .then((r) => {
          const nomes = Array.isArray(r?.nomes) ? r.nomes.filter((n) => typeof n === 'string').slice(0, MAX_NOMES_CONHECIDOS) : [];
          s.nomesConhecidos = new Set(nomes);
        })
        .catch((e) => log.warn(`${tag} sem os nomes do condomínio para o detector de língua: ${e.message}`));
    }
    // O facial chamou uma unidade: ela já é conhecida (R2).
    s.aviso.unidade = ctx.tipo === 'facial_unidade' && !!ctx.unidade;
    // R-emerg: a vaga reservada não avisa morador (as cobranças R1/R2 não valem).
    if (emergencia) s.aviso.isento = true;
    // F23: ausente ou qualquer outro valor = sem oferta do responsável no "não atendeu".
    s.responsavelSemResposta = ctx.responsavel_sem_resposta === true;

    s.canalIa = `prestare-ia-${uuid()}`;
    s.canalRalo = `${PREFIXO_RALO}${uuid()}`;
    s.ponteIa = criarPonteIa({
      ari,
      abrirMidia,
      canalOrigem,
      canalIa: s.canalIa,
      canalRalo: s.canalRalo,
      relogio,
      temporizador,
      // A espera do ACK acaba antes se a chamada encerrar.
      esperarAck: (ms) => esperarAte(() => s.motivoFim != null, ms),
      esperaAckMs,
      parar: () => s.motivoFim != null,
      log,
      tag,
    });
    const aoCair = (qual, nome) => () => {
      s.ponteIa.marcarCaiu(qual);
      if (!s.motivoFim) log.warn(`${tag} ${nome} caiu`);
      encerrarInterno('erro');
    };
    registrarCanal(s.canalIa, aoCair('ia', 'canal IA'));
    registrarCanal(s.canalRalo, aoCair('ralo', 'canal de apoio'));
    s.tempo.corteEm = s.inicio + limiteMs;
    s.tempo.h = agendar(conferirTempo, s.tempo.corteEm - AVISO_TEMPO_MS - relogio());

    // Som curto no facial enquanto a mídia, o externalMedia e o motor abrem. C09 (12/12): com o aviso em
    // som (VOZ_IA_AVISO_SOM), o aviso de gravação toca no lugar do beep, inteiro, antes de o facial entrar
    // na ponte e de qualquer áudio dele ir ao motor (Bedrock nos EUA). Se não tocar (arquivo ausente, ARI
    // fora, teto), a abertura manda a IA dizer o aviso, como sem o som.
    let avisoTocado = false;
    const espera = avisoSom
      ? comTeto(async () => {
        const estado = await ari.tocar(canalOrigem, SOM_AVISO_IA);
        avisoTocado = estado !== 'failed';
        if (!avisoTocado) log.warn(`${tag} aviso de gravação em som não tocou (${estado}): a IA diz o aviso`);
      }, TETO_AVISO_SOM_MS, 'aviso de gravação em som')
      : comTeto(() => ari.tocar(canalOrigem, SOM_ESPERA), TETO_OPERACAO_MS, 'som de espera');
    const cancelada = async () => {
      if (!s.motivoFim) return false;
      await s.fim;
      await liberar(); // o que foi criado depois do encerramento
      return true;
    };

    try {
      await s.ponteIa.abrirCanais();
      if (await cancelada()) return { ok: false };
      s.midia = s.ponteIa.midia;

      s.motor = motorPara(modelo);
      const sessao = Promise.resolve().then(() => s.motor.iniciar({
        sistema: emergencia ? montarPromptEmergencia(ctx, relogio(), { avisoSom }) : montarPrompt(ctx, relogio(), { conferirNome, avisoSom }),
        voz,
        ferramentas: ferramentasDoMotor(emergencia),
        sensibilidade,
        aoAudio,
        aoTexto,
        aoInterrompido,
        aoFerramenta: (s.chamarFerramenta = criarFerramentas(idChamada)),
        aoUso,
        aoFim: aoFimMotor,
      }));
      // A abertura tem teto e acaba na hora se a chamada encerrar (o liberar cancela a sessão pendente).
      const resultado = await corridaDaAbertura(sessao);
      if (resultado === 'teto') throw new Error(`a sessão do motor não abriu em ${tetoAberturaMs / 1000} s`);
      s.motorAberto = resultado === 'ok';
      if (await cancelada()) return { ok: false };

      // O som termina antes de o facial entrar na ponte. C09: o aviso que estourou o teto conta como não
      // tocado (a IA repete: melhor duas vezes do que nenhuma).
      if ((await espera) !== 'ok') avisoTocado = false;
      await s.ponteIa.juntar({ atendidoEm: atendidoEm ?? s.inicio });
      if (await cancelada()) return { ok: false };
    } catch (e) {
      if (!s.motivoFim) log.warn(`${tag} portaria virtual não abriu: ${e.message}`);
      await encerrarInterno('erro');
      await liberar();
      return { ok: false };
    }

    s.conversando = true;
    s.ultimaAtividade = relogio();
    s.midia.aoAudio((pcm) => s.motor.enviarAudio(relogio() < s.surdoAte ? Buffer.alloc(pcm.length) : pcm));
    enviarSistema(emergencia ? aberturaEmergencia(ctx, relogio(), { avisoTocado }) : abertura(ctx, relogio(), { avisoTocado }));
    agendar(passo, PASSO_MS);
    if (vigia !== 'desligado') {
      // Sem áudio saindo para o facial com a IA falando: erro em ~5 s, em vez de 3 min mudos.
      vigiarMidia({
        ari,
        canal: canalOrigem,
        midia: s.midia,
        agendar,
        ativo: () => !s.motivoFim,
        log,
        tag,
        aoFalhar: (motivo) => {
          if (vigia === 'log') {
            log.warn(`${tag} vigia de mídia: ${motivo} (só registro: VOZ_IA_VIGIA=log)`);
            return;
          }
          log.warn(`${tag} vigia de mídia: ${motivo}; encerrando`);
          encerrarInterno('erro');
        },
      });
    }
    log.info(`${tag} portaria virtual atendendo (${modelo}, voz ${voz})`);
    return { ok: true, ponte: s.ponteIa.ponte };
  }

  /** Aviso da portaria à IA (resposta do pedido, morador não atendeu...). */
  function aviso(texto) {
    const t = String(texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!t || !s.conversando || s.motivoFim) return;
    // Revisão 29f I1: "não atendeu" sem chamada ao morador em curso é cópia velha (a recusa da API
    // chega antes e o fim do toque do serviço, até ~30 s depois, repete): descartada sem efeito.
    if (t === AVISO_NAO_ATENDEU && !s.aviso.chamouMorador) {
      log.info(`${tag} "não atendeu" sem chamada ao morador em curso: descartado`);
      return;
    }
    // F25: o mesmo para o responsável (a recusa de todos no app chega antes; o fim do toque repete).
    if (t === AVISO_RESPONSAVEL_NAO_ATENDEU && !s.aviso.chamouResponsavel) {
      log.info(`${tag} "responsável não atendeu" sem chamada ao responsável em curso: descartado`);
      return;
    }
    // O mesmo aviso logo em seguida (a API avisa a recusa e o serviço, no fim do toque, o mesmo
    // "O morador não atendeu.") vai uma vez só: a IA não repete a notícia ao visitante.
    const agora = relogio();
    if (s.ultimoAviso && s.ultimoAviso.texto === t && agora - s.ultimoAviso.em < AVISO_REPETIDO_MS) return;
    s.ultimoAviso = { texto: t, em: agora };
    if (t === AVISO_NAO_ATENDEU || t === AVISO_RESPONSAVEL_NAO_ATENDEU) s.toqueAte = null; // F21: o toque acabou
    if (t === AVISO_RESPONSAVEL_NAO_ATENDEU) s.aviso.chamouResponsavel = false;
    if (RESPOSTA_DO_PEDIDO.test(t)) s.pedidoPendente = false;
    let paraIa = t;
    if (t === AVISO_NAO_ATENDEU && s.aviso.chamouMorador) {
      // O chamar já não segura a rede de segurança do aviso (R1/R2): a pessoa segue sem falar com ninguém.
      s.aviso.chamouMorador = false;
      if (!s.aviso.tentado) paraIa = `${t} ${orientacaoNaoAtendeu(s.responsavelSemResposta)}`;
    }
    // Chegou uma resposta: volta o silêncio normal, a não ser que outra espera siga aberta (dbg-ia D4: o
    // "não atendeu" da ligação não encerra a espera do pedido pelo app, nem o recado do morador sem decisão).
    s.aguardandoMorador = s.pedidoPendente || tocando();
    marcarAtividade();
    if (s.avisouSilencio) {
      s.avisouSilencio = false;
      cancelar(s.corteSilencio);
      s.corteSilencio = null;
    }
    enviarSistema(paraIa);
    if (paraIa !== t) s.aviso.ofertaDesde = s.transcricao.length;
    // F21: o corte adiado pelo toque volta a contar agora (meio minuto para concluir).
    if (s.tempo.adiado && s.toqueAte == null) {
      cancelar(s.tempo.h);
      conferirTempo();
    }
  }

  /**
   * Morador atendeu a chamada da IA (o serviço já o juntou à ponte): ela apresenta a pessoa, sai da
   * ponte com o canal mudo e encerra. Daqui em diante, aconteça o que acontecer, o facial fica na ponte
   * com o morador (ponte de 2, a do interfone normal).
   */
  async function moradorAtendeu(uid = null) {
    if (!s.conversando || s.motivoFim) return;
    s.ponteIa.moradorNaPonte(); // o serviço só chama isto depois do ponte_adicionar
    s.entregandoAoMorador = true; // D3: uma despedida em curso não encerra por cima
    s.aguardandoMorador = false;
    s.toqueAte = null;
    s.despedindo = true; // sem aviso de silêncio enquanto apresenta
    const antes = s.blocosAudio;
    // M2: com o uid de quem entrou e a lista de responsáveis tocados, vale quem atendeu de verdade (o morador
    // que ainda tocava pode atender depois de o responsável ser chamado); sem a lista, vale o último chamado.
    const responsavel = uid != null && s.responsaveisIds.size ? s.responsaveisIds.has(uid) : s.ultimoChamado === 'responsavel';
    enviarSistema(responsavel ? ATENDEU_RESPONSAVEL : ATENDEU_MORADOR);
    await esperarAte(
      () => s.motivoFim || (s.blocosAudio > antes && filaMs() <= 0 && relogio() - s.audioAte >= QUIETO_MS),
      TETO_FALA_MS,
    );
    if (s.motivoFim) {
      await s.fim;
      return;
    }
    await s.ponteIa.sairParaMorador();
    await encerrarInterno('morador');
  }

  /**
   * O serviço aceitou a entrada do morador (síncrono, no mesmo tique em que conferiu ativo()): a partir
   * daqui o facial fica na ponte com ele, mesmo que o agente termine antes do ponte_adicionar.
   */
  function moradorEntrando() {
    s.ponteIa?.moradorEntrou();
  }

  /**
   * 22/12 (chamadas 262, 263, 274 e 261): as gravações tocadas na ponte ("O morador está acompanhando pela
   * câmera", "Vou passar para o morador") entravam no ouvido da IA como fala do visitante, e ela respondia.
   * Enquanto a gravação toca, o motor recebe silêncio (o ritmo do áudio segue igual).
   */
  function naoOuvir(ms) {
    s.surdoAte = Math.max(s.surdoAte, relogio() + Math.max(0, Number(ms) || 0));
  }

  /** A gravação acabou: volta a ouvir depois de uma folga curta (o resto que ainda está no caminho). */
  function voltarAOuvir(folgaMs = 200) {
    s.surdoAte = Math.min(s.surdoAte, relogio() + folgaMs);
  }

  /**
   * 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): um morador passou a acompanhar pela câmera do app (o
   * visitante já ouviu o aviso gravado). Um [sistema] por conversa, para a IA não estranhar o som e saber
   * que ele pode assumir.
   */
  function observadorPresente() {
    if (s.avisouObservador) return;
    s.avisouObservador = true;
    enviarSistema('O morador está acompanhando pela câmera e pode assumir a conversa. A pessoa já foi avisada: não comente isso; continue de onde estava.');
  }

  /** O serviço juntou o morador à ponte: a IA e o canal mudo já podem sair sem deixar o facial numa ponte de 2. */
  function moradorNaPonte() {
    s.ponteIa?.moradorNaPonte();
  }

  return {
    iniciar,
    aviso,
    moradorEntrando,
    moradorNaPonte,
    observadorPresente,
    naoOuvir,
    voltarAOuvir,
    moradorAtendeu,
    /** Idempotente: a segunda chamada devolve o mesmo relatório (o primeiro motivo vale). */
    encerrar: (motivo) => encerrarInterno(motivo),
    aoTerminar(fn) { aoTerminarFns.push(fn); },
    aoChamarMorador(fn) { aoChamarMoradorFns.push(fn); },
    /** Resolve quando o fim (inclusive o envio do ia/fim) terminou. */
    ocioso: () => (s.fim ? s.fim.then(() => s.envioFim) : Promise.resolve()),
    get canalIa() { return s.canalIa; },
    get canalRalo() { return s.canalRalo; },
    get ponte() { return s.ponteIa?.ponte ?? null; },
    ativo: () => s.conversando && !s.motivoFim,
  };
}
