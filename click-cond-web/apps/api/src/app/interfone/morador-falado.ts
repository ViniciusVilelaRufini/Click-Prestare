import { chaveDoNome, nomesBatem } from './nome-falado';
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
export const ORIENTACAO_PEDIR_NOME_COMPLETO =
  'Peça o nome completo do morador (nome e sobrenome) e procure de novo; se ainda não achar, peça o bloco e o número do apartamento.';
/**
 * R-enum (auditoria 30/11): a fala da IA depois de procurar pelo nome do morador é a MESMA quando o
 * nome acha uma unidade, nenhuma ou várias — só depois ela segue ou pede o bloco e o apartamento.
 * Quem testa nomes não ouve, na primeira resposta, se a pessoa mora ali.
 */
export const FALA_PELO_NOME = 'Vou tentar avisar o morador; se não conseguir, peço o bloco e o apartamento.';
/**
 * R-enum: tetos das consultas pelo nome do morador — por chamada e, numa janela de 1 hora, por facial
 * e por condomínio (estado compartilhado entre as réplicas). Passou do teto: a resposta neutra, sem
 * ler os moradores.
 */
export const LIMITES_NOME_MORADOR = Object.freeze({ chamada: 2, facial: 8, condominio: 30 });

/** Um morador vinculado a uma unidade (a mesma pessoa aparece uma vez por unidade e por nome). */
export interface MoradorDaUnidade {
  /** Quem é (Users.id): a mesma pessoa com dois nomes ou duas unidades conta uma vez. */
  idPessoa: number;
  nome: string;
  idApartamento: number;
}

export type ResultadoMoradorFalado = { tipo: 'unica'; idApartamento: number } | { tipo: 'nao' };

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
 * A unidade do morador dito, entre TODOS os moradores do condomínio (homônimos e "nome único" contam
 * no condomínio inteiro, revisão M2). O primeiro nome tem de ser igual (sem fonética); com sobrenome,
 * o resto segue a tolerância do nome falado (`nomesBatem`). Só o primeiro nome: vale apenas quando
 * uma única pessoa do condomínio tem esse primeiro nome. A unidade achada tem de estar entre as
 * `unidadesAtendidas` (as que o facial chama), quando dadas. Mais de uma unidade possível, ninguém,
 * fora do facial ou nome vazio → `nao` (o mesmo em todos os casos: quem chama não confirma nem nega
 * quem mora onde).
 */
export function acharUnidadeDoMorador(
  dito: string,
  moradores: readonly MoradorDaUnidade[],
  unidadesAtendidas?: ReadonlySet<number>,
): ResultadoMoradorFalado {
  dito = semInicial(String(dito ?? ''));
  const chave = chaveDoNome(dito);
  const primeiro = primeiroNome(dito);
  if (!chave || !primeiro) return { tipo: 'nao' };
  const completo = chave.includes(' ');
  const batem = moradores.filter((m) => primeiroNome(m.nome) === primeiro && (!completo || nomesBatem(dito, m.nome)));
  if (!completo && new Set(batem.map((m) => m.idPessoa)).size !== 1) return { tipo: 'nao' };
  const unidades = new Set(batem.map((m) => m.idApartamento));
  if (unidades.size !== 1) return { tipo: 'nao' };
  const idApartamento = [...unidades][0];
  if (unidadesAtendidas && !unidadesAtendidas.has(idApartamento)) return { tipo: 'nao' };
  return { tipo: 'unica', idApartamento };
}
