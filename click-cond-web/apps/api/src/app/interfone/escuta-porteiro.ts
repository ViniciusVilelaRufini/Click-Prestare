import { createHash } from 'crypto';
import { cpfValido } from '../common/documento.util';
import { empresaDeEntregaNoTexto, PALAVRAS_COMIDA, textoComparavel } from '../common/entrega-interfone';
import { PRENOMES } from './dados/nomes-brasil.dados';
import { cpfNaFala, nomeNaFala, palavraForaDoNome, sequenciasNumericas } from './fala-escutada';
import { nomeProprio } from './nome-falado';
import { textoSimples, trocarNumerosPorExtenso } from './unidade-falada';

/**
 * Escuta da IA na chamada do facial atendida pelo porteiro (17/12). O serviço de voz manda as últimas falas do
 * visitante, uma por linha; aqui entra só a fala NOVA (a última linha), com o que a chamada já ouviu:
 * - nome: com gatilho ("meu nome é...") sempre vale; sem gatilho, uma fala curta só de nome próprio vale
 *   quando a chamada ainda não tem nome; logo depois de um nome de uma palavra, a fala curta seguinte de
 *   nome próprio é o sobrenome;
 * - CPF: os dígitos ditos em falas seguidas (algarismos, dígitos ou grupos por extenso) somam até 11; com o
 *   dígito verificador certo, viram a sugestão.
 *
 * O estado guarda o CPF e dígitos dele: vive no EstadoCompartilhado só enquanto a escuta dura e nunca vai a log.
 */
export interface EstadoEscutaPorteiro {
  /** Nome completo já sugerido ao porteiro. */
  nome: string | null;
  /** Quando o nome mudou por último (ms). */
  nome_em: number;
  /** O nome ainda aceita sobrenome dito numa fala solta (uma palavra, ou acabou de ganhar sobrenome). */
  sobrenome_aberto: boolean;
  /** CPF (11 dígitos) já sugerido. */
  cpf: string | null;
  /** Dígitos do CPF ditos até aqui, um bloco por fala (menos de 11 no total). */
  digitos: string[];
  /** Quando chegou a última fala com dígitos (ms). */
  digitos_em: number;
  /**
   * Revisão 17/12: a fala anterior perguntou "pra quem?" (o porteiro, que vaza no microfone do facial); a
   * resposta é o morador visitado, não o nome do visitante.
   */
  responde_quem?: boolean;
  /**
   * Bancada 17/12: prenome dito sozinho ("Camila."), sem gatilho e sem nome na chamada. Não é emitido; vira
   * nome só se a fala seguinte, em até 30 s, for o sobrenome ("Zanetti.").
   */
  pendente?: string | null;
  /** Quando o prenome pendente foi ouvido (ms). */
  pendente_em?: number;
}

/** O sobrenome dito numa fala solta só entra até isto depois do nome. */
export const SOBRENOME_JANELA_MS = 30_000;
/**
 * Dígitos do CPF só se juntam com a fala anterior até isto depois dela. Teste do dono 17/12: metade do CPF, uma
 * frase sem nada a ver e o resto levaram 15 s (era 15 s).
 */
export const CPF_JANELA_MS = 45_000;
/** Dígitos guardados no máximo entre as falas (um "106" solto no meio não derruba a metade já dita). */
const CPF_GUARDA_MAX = 16;
/** Teto de palavras: nome sem gatilho (de 2 a 4), sobrenome solto e nome depois de juntar o sobrenome. */
const NOME_SOLTO_MIN = 2;
const NOME_SOLTO_MAX = 4;
/** Revisão 17/12: a fala que repete o nome acrescenta no máximo isto de palavras. */
const REPETICAO_NOVAS_MAX = 3;
const SOBRENOME_MAX = 3;
const NOME_TOTAL_MAX = 6;
/** Bancada 17/12: o nome com o sobrenome solto fica com no máximo isto de palavras (partículas contam). */
const NOME_COM_SOBRENOME_MAX = 5;
/**
 * O nome DITO (gatilho ou fala solta) com até isto de palavras (partículas contam) aceita sobrenome solto
 * (bancada 17/12: "Meu nome é José Carlos." + "Dos Santos."). O nome que já ganhou sobrenome solto fecha com
 * NOME_FECHA_COM: "Vinícius" + "Vilela" + "Rufini" para aí.
 */
const NOME_DITO_ABRE_ATE = 3;
/** Com isto de palavras (fora as partículas), o nome que ganhou sobrenome solto deixa de aceitar outro. */
const NOME_FECHA_COM = 3;

export function escutaPorteiroVazia(): EstadoEscutaPorteiro {
  return { nome: null, nome_em: 0, sobrenome_aberto: false, cpf: null, digitos: [], digitos_em: 0 };
}

/** Partículas no meio do nome ("Maria da Silva"); nunca no fim, e no começo só do sobrenome ("dos Santos"). */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos']);

/**
 * Palavras de conversa na portaria que não são nome (minúsculas, sem acento), além das de palavraForaDoNome
 * (papel, profissão, artigo, verbos de chegada, unidade, documento).
 */
const CONVERSA = new Set(
  (
    'sim nao oi ola alo ok okay beleza blz bom boa dia tarde tardes noite noites tudo bem obrigado obrigada ' +
    'brigado brigada valeu vlw isso esse essa este esta isto aquilo aqui ali la ai ta to tou entao pode posso abrir ' +
    'abre abriu aberto porta portao entrar entra entro sair chegou cheguei espera espere perai momento minuto ' +
    'minutinho segundo calma certo certa claro exato ne hein uhum aham hum hmm ham humm ahn eh opa eita nossa ' +
    'senhor senhora moco moca dona seu sua qual quais quem que como onde quando porque favor fala falar falei nome ' +
    'sobrenome documento numero apartamento ap andar casa unidade torre entrega entregar entregas encomenda pedido ' +
    'pacote caixa delivery rappi loggi mercado livre shopee amazon sindico sindica veio venho queria tenho trouxe ' +
    'sou foi era tem ter deixar deixa buscar busca levar leva ver visitar ligar liga chama chamar atende atender ' +
    'alguem ninguem nada coisa voce voces ele ela eles elas nos teu tua dele dela agora ja hoje amanha ontem depois ' +
    'antes mais menos muito pouco so tambem mesmo tchau fui desculpa desculpe perdao licenca com sem por pro na no ' +
    'nas em ao aos bro mano cara velho parceiro chefe patrao tio tia pra ' +
    // Revisão 17/12: confirmações e falas do porteiro que vazam no microfone do facial.
    'perfeito liberado liberei liberando anotado anotei certinho correto confere exatamente show bola pronto ' +
    'positivo tranquilo aguarde momentinho confirmando prazer rapaz brigadao entendi combinado completo ' +
    'otimo joia legal top fechou fechado maravilha ciente obrigadao pera bacana excelente verdade ' +
    // ... e marcas e empresas de entrega.
    'ifood magalu natura correios'
  ).split(' '),
);

/**
 * Revisão 17/12: prenomes do IBGE que, na 1ª palavra de uma fala sem gatilho, quase sempre são outra coisa
 * ("Jesus amado", "Glória a Deus", "Santos Dumont", "Luz do dia").
 */
const NAO_COMECA_NOME = new Set('jesus gloria serio santos sol luz paz esperanca angel deus'.split(' '));
const FRASES_FORA_DO_NOME = ['maria santissima'];
/**
 * Bancada 17/12: sobrenomes muito comuns que também estão em PRENOMES (o IBGE tem "Pereira" e "Silva" como
 * prenome). Os dois conjuntos do dicionário se cruzam demais ("vinicius" e "marcos" estão nos dois), então o
 * sobrenome depois de um prenome pendente vale quando a 1ª palavra NÃO é prenome ou está nesta lista.
 */
const SOBRENOMES_COMUNS = new Set(
  (
    'silva santos oliveira souza sousa rodrigues ferreira alves pereira lima gomes costa ribeiro martins carvalho ' +
    'almeida lopes soares fernandes vieira barbosa rocha dias nascimento andrade moreira nunes marques machado ' +
    'mendes freitas cardoso ramos goncalves santana teixeira araujo pinto campos correia moura cavalcante monteiro ' +
    'batista castro borges melo reis azevedo nogueira cunha miranda duarte farias barros medeiros xavier ' +
    'vasconcelos siqueira guimaraes coelho pires fonseca brito prado matos rezende queiroz magalhaes sampaio ' +
    'peixoto bezerra leite tavares assis'
  ).split(' '),
);

/**
 * No fim do nome: "José da Silva Filho", "Antônio Neto". Revisão final 17/12 (m-1): vale depois de 1 palavra de
 * nome, e sozinho na fala do sobrenome ("meu nome é Antônio" + "Neto").
 */
const SUFIXOS_DO_NOME = new Set('filho filha neto neta junior sobrinho segundo'.split(' '));

const LETRAS_DO_NOME = /^\p{L}+(?:['’-]\p{L}+)*$/u;
const PONTUACAO_NAS_PONTAS = /^[.,;:!?…"“”'()]+|[.,;:!?…"“”'()]+$/gu;
const baixaSemAcento = (p: string) => p.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Palavras de uma fala que é só nome próprio (1 a `max`, letras, sem palavra de conversa, partícula só no
 * meio — ou no começo, com `particulaNoComeco`); senão null.
 */
function palavrasSoDeNome(fala: string, max: number, particulaNoComeco = false): string[] | null {
  const palavras = String(fala ?? '')
    .split(/\s+/)
    .map((p) => p.replace(PONTUACAO_NAS_PONTAS, ''))
    .filter(Boolean);
  if (!palavras.length || palavras.length > max) return null;
  // Revisão final 17/12 (I-2): empresa de entrega ("Sedex", "Keeta", "Shein") ou comida ("Pizza") não é nome.
  if (empresaDeEntregaNoTexto(fala) || PALAVRAS_COMIDA.test(textoComparavel(fala))) return null;
  // m-1: o sufixo sozinho é a fala do sobrenome ("Neto").
  if (particulaNoComeco && palavras.length === 1 && SUFIXOS_DO_NOME.has(baixaSemAcento(palavras[0]))) return palavras;
  let deNome = 0;
  for (const [i, p] of palavras.entries()) {
    if (!LETRAS_DO_NOME.test(p)) return null;
    const b = baixaSemAcento(p);
    if (PARTICULAS.has(b)) {
      if (i === palavras.length - 1 || (i === 0 && !particulaNoComeco)) return null;
      continue;
    }
    if (i > 0 && i === palavras.length - 1 && SUFIXOS_DO_NOME.has(b) && deNome >= 1) continue;
    if (b.length < 2 || palavraForaDoNome(b) || CONVERSA.has(b)) return null;
    // Revisão 17/12: "seis", "meia", "dez" são número por extenso, nunca nome.
    if (trocarNumerosPorExtenso(p) !== textoSimples(p)) return null;
    deNome++;
  }
  return deNome ? palavras : null;
}

/** Palavras do nome que contam (sem acento, sem partículas). */
const chaves = (nome: string) => textoSimples(nome).split(' ').filter((p) => p && !PARTICULAS.has(p));

/**
 * Fala solta que é um nome (sem gatilho): 2 a 4 palavras de nome próprio e a primeira um prenome conhecido
 * (IBGE), fora de NAO_COMECA_NOME, para que "Bro Felipe" ou "Pode abrir" não virem nome. Revisão 17/12: uma
 * palavra só nunca vira nome ("pra quem?" → "Marcos" é o morador). Em nome próprio; senão null.
 */
export function nomeSemGatilho(fala: string): string | null {
  const palavras = palavrasSoDeNome(fala, NOME_SOLTO_MAX);
  if (!palavras || palavras.length < NOME_SOLTO_MIN) return null;
  const primeira = textoSimples(palavras[0]);
  if (!PRENOMES.has(primeira) || NAO_COMECA_NOME.has(primeira)) return null;
  const simples = textoSimples(palavras.join(' '));
  if (FRASES_FORA_DO_NOME.some((f) => simples.startsWith(f))) return null;
  return nomeProprio(palavras.join(' '));
}

/**
 * O nome com o sobrenome dito na fala solta: "Rufini" ou "Vilela Rufini" se juntam a "Vinícius" (com `aberto`);
 * a fala que repete o nome e acrescenta até 3 palavras ("Vinícius Rufini") o completa (com `naJanela`, os ~30 s
 * do sobrenome). Fala que repete palavra do nome sem acrescentar no fim, que não é nome ou longa demais: null.
 */
function comSobrenome(nome: string, fala: string, aberto: boolean, naJanela: boolean): string | null {
  if (!naJanela) return null;
  const palavras = palavrasSoDeNome(fala, NOME_TOTAL_MAX, true);
  if (!palavras) return null;
  const atual = chaves(nome);
  const ditas = chaves(palavras.join(' '));
  const repete = atual.every((p, i) => ditas[i] === p);
  if (repete) {
    const novas = ditas.length - atual.length;
    return novas > 0 && novas <= REPETICAO_NOVAS_MAX && !PARTICULAS.has(baixaSemAcento(palavras[0])) ? nomeProprio(palavras.join(' ')) : null;
  }
  if (!aberto || palavras.length > SOBRENOME_MAX || ditas.some((p) => atual.includes(p))) return null;
  // Bancada 17/12: nome de 2+ palavras só ganha UM sobrenome ("Souza", "dos Santos"), nunca outro nome inteiro
  // ("Ana Clara" + "Marcos Souza").
  if (atual.length >= 2 && ditas.length !== 1) return null;
  const junto = `${nome} ${palavras.join(' ')}`;
  return junto.split(' ').length <= NOME_COM_SOBRENOME_MAX ? nomeProprio(junto) : null;
}

/** Distância de edição (Levenshtein) entre duas palavras curtas. */
function distancia(a: string, b: string): number {
  let antes = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const linha = [i];
    for (let j = 1; j <= b.length; j++) {
      linha[j] = Math.min(antes[j] + 1, linha[j - 1] + 1, antes[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    antes = linha;
  }
  return antes[b.length];
}

/** Prenome parecido (sem acento): distância de edição até 2 ou o mesmo começo de 3 letras. */
const prenomeParecido = (a: string, b: string) => distancia(a, b) <= 2 || (a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3));

/**
 * Bancada 17/12: a fala de 2 a 4 palavras que repete o nome com o prenome mal ouvido ("Mariana" + "Mayana
 * Hoffmann") substitui o nome: o prenome já ouvido mais o resto da fala nova ("Mariana Hoffmann"). Prenome
 * idêntico fica para a repetição exata. Senão null.
 */
function repeticaoComPrenomeParecido(nome: string, fala: string): string | null {
  const palavras = palavrasSoDeNome(fala, NOME_SOLTO_MAX);
  if (!palavras || palavras.length < NOME_SOLTO_MIN) return null;
  const primeiroDoNome = nome.split(' ')[0];
  const ouvido = textoSimples(primeiroDoNome);
  const dito = textoSimples(palavras[0]);
  if (!ouvido || dito === ouvido || !prenomeParecido(ouvido, dito)) return null;
  return nomeProprio(`${primeiroDoNome} ${palavras.slice(1).join(' ')}`);
}

/** Prenome solto de 1 palavra (vai a pendente), em nome próprio; senão null. */
function prenomeSolto(fala: string): string | null {
  const palavras = palavrasSoDeNome(fala, 1);
  if (!palavras) return null;
  const p = textoSimples(palavras[0]);
  return PRENOMES.has(p) && !NAO_COMECA_NOME.has(p) ? nomeProprio(palavras[0]) : null;
}

/**
 * O prenome pendente com o sobrenome da fala seguinte (1 a 3 palavras de nome, partícula no começo vale), quando
 * a 1ª palavra (fora a partícula) não é prenome ou é sobrenome muito comum: "Camila" + "Zanetti", "Aline" +
 * "Pereira"; "Marcos" + "Vinícius" não. Senão null.
 */
function pendenteComSobrenome(prenome: string, fala: string): string | null {
  const palavras = palavrasSoDeNome(fala, SOBRENOME_MAX, true);
  if (!palavras) return null;
  const primeira = chaves(palavras.join(' '))[0];
  if (!primeira || primeira === chaves(prenome)[0]) return null;
  if (PRENOMES.has(primeira) && !SOBRENOMES_COMUNS.has(primeira)) return null;
  return nomeProprio(`${prenome} ${palavras.join(' ')}`);
}

/** O nome dito (gatilho ou fala solta) aceita sobrenome solto quando tem até 3 palavras ("Maria de Fátima"). */
const ditoAceitaSobrenome = (nome: string) =>
  nome.split(' ').length <= NOME_DITO_ABRE_ATE;
/** O nome que ganhou sobrenome solto aceita outro só enquanto tem menos de 3 palavras de nome. */
const anexadoAceitaSobrenome = (nome: string) =>
  chaves(nome).length < NOME_FECHA_COM && nome.split(' ').length < NOME_COM_SOBRENOME_MAX;

/** A pergunta do porteiro pelo morador visitado ("pra quem?", "quem você vai visitar?"). */
const PERGUNTA_QUEM =
  /(?:^| )(?:(?:pra|para) quem|falar com quem|casa de quem|visitar quem|moradora?|apartamento de|nome do morador)(?: |$)/;
/** Gatilho que vale mesmo logo depois de "pra quem?". */
const GATILHO_FORTE = /(?:^| )(?:meu nome e|me chamo|o nome e)(?: |$)/;

/** Palavras que dizem que o número da fala não é CPF. */
const NAO_E_CPF = new Set(
  'apartamento apto ap bloco bl casa unidade torre andar sala lote quadra telefone celular whatsapp zap fone contato placa pedido'.split(' '),
);
/** Palavras que podem acompanhar os dígitos do CPF numa fala ("meu cpf é...", "...ponto...", "isso"). */
const JUNTO_DO_CPF = new Set(
  (
    'meu minha o a e eh numero numeros do da de documento ponto traco hifen barra virgula ta ok isso entao depois ' +
    'mais final digito digitos sao comeca termina com ai hum ahn tipo continuando continua resto agora falta faltou ' +
    'ultimo ultimos primeiro primeiros sim certo ' +
    // Teste do dono 17/12: "e o restante é...", "completando...", "os últimos são...".
    'os as restante completando complementando terminando segunda parte outra metade faltam finalzinho so pronto ' +
    'olha anota anotando la vai seria que'
  ).split(' '),
);
/** A fala continua o CPF já começado ("o resto do meu CPF é..."): o "cpf" dela não recomeça a conta. */
const CONTINUA_O_CPF =
  /(?:^| )(?:resto|restante|final|finalzinho|ultimos?|completando|complementando|continuando|continua|terminando|segunda parte|outra parte|outra metade|faltou|falta|faltam)(?: |$)/;

/**
 * Dígitos de CPF numa fala só de números ("cento e onze, quatrocentos...", "um um um quatro", "529 982"), com
 * `recomeca` quando a fala diz "cpf" (só conta o que vem depois). Fala de unidade/telefone, com outras palavras
 * ou com mais de um número separado: null.
 */
function digitosDeCpf(fala: string): { digitos: string; recomeca: boolean } | null {
  let tokens = textoSimples(fala).split(' ').filter(Boolean);
  if (tokens.some((t) => NAO_E_CPF.has(t))) return null;
  const cpf = tokens.lastIndexOf('cpf');
  const recomeca = cpf >= 0 && !CONTINUA_O_CPF.test(tokens.join(' '));
  tokens = trocarNumerosPorExtenso(cpf >= 0 ? tokens.slice(cpf + 1).join(' ') : fala).split(' ').filter(Boolean);
  if (tokens.some((t) => !/^\d+$/.test(t) && !JUNTO_DO_CPF.has(t))) return null;
  const seqs = sequenciasNumericas(tokens.join(' '));
  return seqs.length === 1 ? { digitos: seqs[0], recomeca } : null;
}

/**
 * Blocos em ordem que terminam no último (o que acabou de ser dito) e somam 11 dígitos com o dígito verificador
 * certo; prefere os blocos mais recentes. Teste do dono 17/12: "529 982" + "cento e seis" + "247 25" → os blocos
 * 1 e 3. Senão null.
 */
function cpfNosBlocos(blocos: readonly string[]): string | null {
  const n = blocos.length;
  const ultimo = n - 1;
  let melhor: { cpf: string; chave: number } | null = null;
  for (let mascara = 0; mascara < 1 << ultimo; mascara++) {
    const escolhidos = blocos.filter((_, i) => i === ultimo || (mascara >> i) & 1);
    const junto = escolhidos.join('');
    if (junto.length !== 11 || !cpfValido(junto)) continue;
    // Mais recentes primeiro: a máscara com os bits mais altos vence.
    if (!melhor || mascara > melhor.chave) melhor = { cpf: junto, chave: mascara };
  }
  return melhor?.cpf ?? null;
}

/**
 * Junta os dígitos novos (um bloco) aos da chamada. Procura um CPF com o dígito certo entre os blocos guardados que
 * termine no bloco novo (um "106" dito no meio fica de fora); achou, vira o CPF e o acumulado zera. Senão guarda
 * até 16 dígitos, saindo os blocos mais antigos; 11 errados numa fala só somem.
 */
function somarDigitos(e: EstadoEscutaPorteiro, novos: { digitos: string; recomeca: boolean }, agora: number): string | null {
  const blocos = novos.recomeca || agora - e.digitos_em > CPF_JANELA_MS ? [] : [...e.digitos];
  blocos.push(novos.digitos);
  const total = () => blocos.reduce((n, b) => n + b.length, 0);
  e.digitos_em = agora;
  const cpf = cpfNosBlocos(blocos.slice(-8));
  if (cpf) {
    e.digitos = [];
    return cpf;
  }
  if (novos.digitos.length >= 11) blocos.pop();
  while (total() > CPF_GUARDA_MAX) blocos.shift();
  e.digitos = blocos;
  return null;
}

/** Teste do dono 17/12: o sobrenome dito com gatilho ("meu sobrenome é...") entra até isto depois do nome. */
export const SOBRENOME_GATILHO_JANELA_MS = 120_000;
/**
 * "Meu sobrenome é", "o meu sobrenome é", "o sobrenome é", "sobrenome é" no começo da fala. A pergunta do porteiro
 * que vaza no microfone ("qual é o seu sobrenome?", "e o sobrenome dele") não casa.
 */
const GATILHO_SOBRENOME = /^(?:o\s+)?(?:meu\s+)?sobrenome\s+(?:é|e|eh)\s+/iu;
/** Palavra que, logo depois do gatilho, diz que não vem sobrenome ("o sobrenome é com dois L"). */
const NAO_COMECA_SOBRENOME = new Set('com sem igual tipo assim que qual esse este isso aquele mesmo outro'.split(' '));

/** A fala até a primeira vírgula ou ponto (sem a pontuação), ou null se não houver corte no meio. */
function primeiraParte(fala: string): string | null {
  const i = fala.search(/[,;.!?]/);
  const parte = i > 0 ? fala.slice(0, i).trim() : '';
  return parte && parte !== fala.trim() ? parte : null;
}

/** Sobrenome dito com gatilho ("Meu sobrenome é Vilela Rufini."): as palavras de nome logo depois; senão null. */
function sobrenomeComGatilho(fala: string): string | null {
  const m = GATILHO_SOBRENOME.exec(fala.trim());
  if (!m || /\?\s*$/.test(fala)) return null;
  const resto = fala.trim().slice(m[0].length);
  const parte = primeiraParte(resto) ?? resto;
  const palavras = palavrasSoDeNome(parte, SOBRENOME_MAX + 1, true);
  if (!palavras || NAO_COMECA_SOBRENOME.has(baixaSemAcento(palavras[0]))) return null;
  return palavras.join(' ');
}

/**
 * O nome com o sobrenome dito com gatilho. O sobrenome que repete o fim do nome não duplica ("Vinícius Vilela" +
 * "Vilela Rufini" → "Vinícius Vilela Rufini"); o que começa pelo prenome é o nome inteiro. Longo demais: null.
 */
function nomeComSobrenomeDito(nome: string, sobrenome: string): string | null {
  const novas = chaves(sobrenome);
  if (!novas.length) return null;
  if (novas[0] === chaves(nome)[0]) return nomeProprio(sobrenome);
  const fica = nome.split(' ');
  while (fica.length > 1) {
    const ultima = baixaSemAcento(fica[fica.length - 1]);
    if (!novas.includes(textoSimples(ultima)) && !PARTICULAS.has(ultima)) break;
    fica.pop();
  }
  const junto = `${fica.join(' ')} ${sobrenome}`;
  return junto.split(' ').length <= NOME_TOTAL_MAX ? nomeProprio(junto) : null;
}

/**
 * Teste do dono 17/12: a resposta a "qual o sobrenome?" vem com "É" na frente ("É Vilela Rufini.") ou repetida
 * ("Vilela Rufini, Vilela Rufini."). Formas da fala para tentar como sobrenome solto, a original primeiro.
 */
function formasDaFala(fala: string): string[] {
  const semE = fala.replace(/^\s*(?:é|eh)[\s,]+/iu, '');
  const formas = [fala, semE, primeiraParte(semE) ?? ''];
  return [...new Set(formas.map((f) => f.trim()).filter(Boolean))];
}

/**
 * Ouve uma fala nova do visitante. Devolve o estado novo da chamada e, só quando mudaram, o nome completo e o CPF
 * para sugerir ao porteiro.
 */
export function ouvirFala(anterior: EstadoEscutaPorteiro, fala: string, agora: number): { estado: EstadoEscutaPorteiro; nome?: string; cpf?: string } {
  const e: EstadoEscutaPorteiro = { ...anterior };
  const r: { estado: EstadoEscutaPorteiro; nome?: string; cpf?: string } = { estado: e };
  const texto = String(fala ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) return r;

  const trocarNome = (nome: string, aberto: boolean) => {
    if (nome !== e.nome) r.nome = nome;
    e.nome = nome;
    e.nome_em = agora;
    e.sobrenome_aberto = aberto;
  };
  // Revisão 17/12: depois de "pra quem?", só o gatilho forte ("meu nome é", "me chamo") vale.
  const respondeQuem = !!e.responde_quem;
  e.responde_quem = PERGUNTA_QUEM.test(textoSimples(texto));
  const comGatilho = respondeQuem && !GATILHO_FORTE.test(textoSimples(texto)) ? null : nomeNaFala(texto);
  // O prenome pendente vale só para a fala seguinte, em até 30 s.
  const pendente = e.pendente && agora - (e.pendente_em ?? 0) <= SOBRENOME_JANELA_MS ? e.pendente : null;
  e.pendente = null;
  e.pendente_em = 0;
  const sobrenomeDito = comGatilho ? null : sobrenomeComGatilho(texto);
  if (comGatilho) trocarNome(comGatilho, ditoAceitaSobrenome(comGatilho));
  else if (sobrenomeDito) {
    // Teste do dono 17/12: "Meu sobrenome é Vilela Rufini" completa o nome (até 2 min) ou o prenome pendente.
    const base = e.nome && agora - e.nome_em <= SOBRENOME_GATILHO_JANELA_MS ? e.nome : pendente;
    const completo = base ? nomeComSobrenomeDito(base, sobrenomeDito) : null;
    if (completo) trocarNome(completo, anexadoAceitaSobrenome(completo));
  } else if (respondeQuem) {
    // a resposta é o morador visitado
  } else if (!e.nome) {
    const completo = pendente ? formasDaFala(texto).map((f) => pendenteComSobrenome(pendente, f)).find(Boolean) ?? null : null;
    const solto = completo ? null : nomeSemGatilho(texto);
    if (completo) trocarNome(completo, anexadoAceitaSobrenome(completo));
    else if (solto) trocarNome(solto, ditoAceitaSobrenome(solto));
    else {
      const prenome = prenomeSolto(texto);
      if (prenome) {
        e.pendente = prenome;
        e.pendente_em = agora;
      }
    }
  } else {
    const naJanela = agora - e.nome_em <= SOBRENOME_JANELA_MS;
    const aberto = e.sobrenome_aberto && naJanela;
    const nome = e.nome;
    let completo: string | null = null;
    for (const forma of formasDaFala(texto)) {
      completo = (naJanela ? repeticaoComPrenomeParecido(nome, forma) : null) ?? comSobrenome(nome, forma, aberto, naJanela);
      if (completo) break;
    }
    if (completo) trocarNome(completo, anexadoAceitaSobrenome(completo));
  }

  let cpf = cpfNaFala(texto);
  if (cpf) e.digitos = [];
  else {
    const novos = digitosDeCpf(texto);
    if (novos) cpf = somarDigitos(e, novos, agora);
    else if (/(?:^| )cpf(?: |$)/.test(textoSimples(texto)) && !CONTINUA_O_CPF.test(textoSimples(texto))) {
      // Revisão final 17/12 (m-5): "meu CPF é" sozinho recomeça a contagem dos dígitos ("o resto do CPF" não).
      e.digitos = [];
      e.digitos_em = agora;
    }
  }
  if (cpf && cpf !== e.cpf) {
    e.cpf = cpf;
    r.cpf = cpf;
  }
  return r;
}

/**
 * Revisão 17/12: marca curta de uma fala (sha256, 16 hex) para reconhecer a janela já ouvida sem guardar o
 * texto. Fica só no estado da chamada; nunca vai a log.
 */
export function marcaDaFala(fala: string): string {
  return createHash('sha256').update(String(fala ?? '').replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);
}

/**
 * Revisão 17/12: de qual linha em diante a janela `nova` (marcas das falas, em ordem) traz falas que a chamada
 * ainda não ouviu, comparando com a última janela processada (`guardada`):
 * - sem guardada (primeiro trecho): todas (0);
 * - o fim da guardada é o começo da nova (janela deslizante, inclusive com POSTs perdidos no meio): o que
 *   vem depois da sobreposição; reenvio idêntico: nada;
 * - a nova termina dentro da guardada (trecho atrasado ou fora de ordem): nada;
 * - nenhuma sobreposição (perdeu mais que a janela): todas.
 * Devolve o índice da primeira fala nova (`nova.length` = nada novo).
 */
export function inicioDasFalasNovas(guardada: readonly string[] | null, nova: readonly string[]): number {
  if (!guardada) return 0;
  for (let k = Math.min(guardada.length, nova.length); k > 0; k--) {
    let igual = true;
    for (let i = 0; i < k && igual; i++) igual = guardada[guardada.length - k + i] === nova[i];
    if (igual) return k;
  }
  for (let p = guardada.length - 1; p >= 0; p--) {
    const m = Math.min(nova.length, p + 1);
    let igual = true;
    for (let i = 0; i < m && igual; i++) igual = nova[nova.length - 1 - i] === guardada[p - i];
    if (igual) return nova.length;
  }
  return 0;
}
