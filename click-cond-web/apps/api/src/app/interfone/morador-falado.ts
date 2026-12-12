import { chaveDoNome, grafiaDeFala, nomesBatem, palavrasDoNome, semTratamento } from './nome-falado';
import { casarNomeFalado, rotuloDaRegra } from './nome-tolerante';
import { textoSimples } from './unidade-falada';

/**
 * identificar_unidade pelo nome do morador (bancada 29/11: "a maioria das entregas só tem o nome dos
 * moradores"). Função pura: quem chama lista os moradores do condomínio que o facial atende.
 */

/**
 * O rótulo que a IA recebe quando a unidade foi achada pelo nome: não revela a unidade (a chamada
 * guarda a real, como no caminho pela unidade).
 */
export const ROTULO_PELO_NOME = 'a unidade do morador informado';
/** Pelo nome, nenhuma ou mais de uma unidade: a mesma resposta nos dois casos (não confirma nem nega). */
export const ORIENTACAO_PEDIR_UNIDADE = 'Peça o bloco e o número do apartamento para avisar o morador.';
/**
 * Bancada 01/12: o entregador só sabe o nome do morador, não o bloco e o apartamento. Enquanto ainda
 * resta consulta pelo nome na chamada, o primeiro passo é o nome completo; só na última (ou sem
 * consulta restante) vem ORIENTACAO_PEDIR_UNIDADE. Igual para "ninguém" e "vários" (R-enum).
 */
// Desencontros 12/12: o serviço de voz corta a orientação em 120 caracteres e esta (129) chegava "do apa".
export const ORIENTACAO_PEDIR_NOME_COMPLETO =
  'Peça o nome completo do morador (nome e sobrenome) e procure de novo; se não achar, peça o bloco e o apartamento.';
/**
 * R-enum (auditoria 30/11): a fala da IA depois de procurar pelo nome do morador é a MESMA quando o
 * nome acha uma unidade, nenhuma ou várias — só depois ela segue ou pede o bloco e o apartamento.
 * Quem testa nomes não ouve, na primeira resposta, se a pessoa mora ali.
 */
export const FALA_PELO_NOME = 'Vou tentar avisar o morador; se não conseguir, peço o bloco e o apartamento.';
/**
 * R-enum: tetos das consultas pelo nome do morador — `chamada`: consultas na chamada; `facial` e
 * `condominio`: numa janela de 1 hora, NOMES DIFERENTES não achados (12/12: o desenho da varredura; a
 * chamada legítima que acha não gasta), em estado compartilhado entre as réplicas. Passou do teto: a
 * resposta neutra, sem ler os moradores, e o registro no console ao síndico.
 *
 * 12/12 (regressão do sintético): chamada 2 → 4 — "vinícius" (ambíguo), o lixo do ASR e o nome certo
 * são três consultas da mesma pessoa.
 */
export const LIMITES_NOME_MORADOR = Object.freeze({ chamada: 4, facial: 8, condominio: 30 });
/** Bancada 01/12: nas primeiras consultas pelo nome sem achar, a IA pede o nome completo; depois, o bloco e o apartamento. */
export const CONSULTAS_COM_PEDIDO_DE_NOME = 2;

/** Um morador vinculado a uma unidade (a mesma pessoa aparece uma vez por unidade e por nome). */
export interface MoradorDaUnidade {
  /** Quem é (Users.id): a mesma pessoa com dois nomes ou duas unidades conta uma vez. */
  idPessoa: number;
  nome: string;
  idApartamento: number;
}

/**
 * `tolerante` (só quando achou pela busca tolerante, análise de 10/12): a regra usada, para o log e a
 * auditoria — nunca vai para a IA (a fala e o rótulo são os mesmos dos dois caminhos, R-enum).
 */
export type ResultadoMoradorFalado = { tipo: 'unica'; idApartamento: number; tolerante?: string } | { tipo: 'nao' };

export interface OpcoesMoradorFalado {
  /**
   * Análise de 10/12 (o começo do nome some no meio-duplex: "nícius vilela", "vinícius lela", "érica"
   * × "Erika"): quando a regra estrita não acha NINGUÉM no condomínio, tenta a busca tolerante
   * (nome-tolerante.ts, uso 'morador'). Estrita com mais de um → `nao`, sem afrouxar.
   */
  tolerante?: boolean;
}

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** O primeiro nome, só sem acento e em minúsculas: sem fonética (revisão M2: Bruno ≠ Bruna, Thiago ≠ Tiago). */
function primeiroNome(nome: string): string {
  return textoSimples(nome).split(' ').find((p) => p && !PARTICULAS.has(p) && !/\d/.test(p)) ?? '';
}

/** Sobrenome dito só como inicial ("L.", "V") conta como ausente (bancada 01/12: o nome foi mal ouvido). */
function semInicial(dito: string): string {
  const partes = dito.trim().split(/\s+/);
  return partes.filter((p, i) => i === 0 || p.replace(/[^\p{L}\p{N}]/gu, '').length > 1).join(' ');
}

/**
 * Segundo nome de prenome composto comum ("Maria Eduarda", "João Pedro", "Ana Clara"): com só duas palavras e a
 * segunda daqui, o sobrenome ainda não veio (verificação nome#8). O dicionário IBGE/TSE não separa (eduarda é
 * prenome e sobrenome), por isso a lista curta.
 */
const SEGUNDO_PRENOME = new Set([
  'eduarda', 'eduardo', 'clara', 'luiza', 'luisa', 'julia', 'vitoria', 'cecilia', 'henrique', 'gabriela', 'gabriel', 'carolina',
  'beatriz', 'helena', 'paula', 'paulo', 'augusto', 'antonio', 'jose', 'maria', 'aparecida', 'cristina', 'luiz', 'luis', 'carlos',
  'ana', 'joao', 'pedro', 'fernanda', 'fernando', 'rafael', 'miguel', 'felipe', 'vitor', 'victor', 'alice', 'sofia', 'laura',
  'isabel', 'isabela', 'heloisa', 'valentina', 'manuela', 'lucia', 'guilherme', 'gustavo', 'arthur', 'artur', 'otavio', 'vinicius',
].map(grafiaDeFala));

/**
 * Desencontros 12/12 (prompt-x-codigo#11): o nome do morador já veio completo — o primeiro nome e pelo menos
 * um sobrenome, sem o tratamento e sem sobrenome só de inicial? Aí pedir "o nome completo" de novo é pedir o
 * que a pessoa acabou de dizer. Duas palavras com a segunda de prenome composto ("Maria Eduarda") ainda não
 * têm o sobrenome. Depende só do que foi dito (não revela nada do cadastro).
 */
export function nomeDoMoradorCompleto(dito: string): boolean {
  const palavras = palavrasDoNome(semInicial(semTratamento(String(dito ?? ''))));
  if (palavras.length === 2 && SEGUNDO_PRENOME.has(palavras[1])) return false;
  return palavras.length >= 2;
}

/**
 * A unidade do morador dito, entre TODOS os moradores do condomínio (homônimos e "nome único" contam
 * no condomínio inteiro, revisão M2). O primeiro nome tem de ser igual (sem fonética); com sobrenome,
 * o resto segue a tolerância do nome falado (`nomesBatem`). Só o primeiro nome: vale apenas quando
 * uma única pessoa do condomínio tem esse primeiro nome. A unidade achada tem de estar entre as
 * `unidadesAtendidas` (as que o facial chama), quando dadas. Mais de uma unidade possível, ninguém,
 * fora do facial ou nome vazio → `nao` (o mesmo em todos os casos: quem chama não confirma nem nega
 * quem mora onde).
 *
 * `opcoes.tolerante` (análise de 10/12): com nome e sobrenome e NINGUÉM batendo na regra estrita, a
 * busca tolerante (acharPelaTolerancia) — a mesma resposta, sem consulta a mais.
 */
export function acharUnidadeDoMorador(
  dito: string,
  moradores: readonly MoradorDaUnidade[],
  unidadesAtendidas?: ReadonlySet<number>,
  opcoes: OpcoesMoradorFalado = {},
): ResultadoMoradorFalado {
  // Desencontros 12/12: "Dona Maria Aparecida" procurava um morador chamado "Dona".
  dito = semInicial(semTratamento(String(dito ?? '')));
  const chave = chaveDoNome(dito);
  const primeiro = primeiroNome(dito);
  if (!chave || !primeiro) return { tipo: 'nao' };
  const completo = chave.includes(' ');
  const batem = moradores.filter((m) => primeiroNome(m.nome) === primeiro && (!completo || nomesBatem(dito, m.nome)));
  if (!batem.length && completo && opcoes.tolerante) return acharPelaTolerancia(dito, moradores, unidadesAtendidas);
  if (!completo && new Set(batem.map((m) => m.idPessoa)).size !== 1) return { tipo: 'nao' };
  const unidades = new Set(batem.map((m) => m.idApartamento));
  if (unidades.size !== 1) return { tipo: 'nao' };
  const idApartamento = [...unidades][0];
  if (unidadesAtendidas && !unidadesAtendidas.has(idApartamento)) return { tipo: 'nao' };
  return { tipo: 'unica', idApartamento };
}

/**
 * Análise de 10/12: a busca tolerante do nome do morador (nome-tolerante.ts, uso 'morador': homófonos,
 * início ou sobrenome cortado com a trava do dicionário, um afrouxamento por vez, sem l↔r). Só roda
 * quando a estrita não achou ninguém. O casamento tem de dar UMA pessoa e UMA unidade no condomínio
 * inteiro (o N1 conta nos dois sentidos: "inícius vilela ruffini" também casa com um "Vinícius Vilela"
 * de outra unidade, e aí é `nao`), e a unidade tem de estar entre as atendidas pelo facial.
 */
function acharPelaTolerancia(
  dito: string,
  moradores: readonly MoradorDaUnidade[],
  unidadesAtendidas?: ReadonlySet<number>,
): ResultadoMoradorFalado {
  const casados = moradores.map((m) => ({ m, c: casarNomeFalado(dito, m.nome, 'morador') })).filter((h) => !!h.c);
  const pessoas = new Set(casados.map((h) => h.m.idPessoa));
  const unidades = new Set(casados.map((h) => h.m.idApartamento));
  if (pessoas.size !== 1 || unidades.size !== 1) return { tipo: 'nao' };
  const idApartamento = [...unidades][0];
  if (unidadesAtendidas && !unidadesAtendidas.has(idApartamento)) return { tipo: 'nao' };
  return { tipo: 'unica', idApartamento, tolerante: rotuloDaRegra(casados[0].c?.regras ?? []) };
}
