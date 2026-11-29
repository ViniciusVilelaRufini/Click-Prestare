import { chaveDoNome, nomesBatem, primeirosNomesBatem } from './nome-falado';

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

/** Um morador vinculado a uma unidade (a mesma pessoa aparece uma vez por unidade e por nome). */
export interface MoradorDaUnidade {
  /** Quem é (Users.id): a mesma pessoa com dois nomes ou duas unidades conta uma vez. */
  idPessoa: number;
  nome: string;
  idApartamento: number;
}

export type ResultadoMoradorFalado = { tipo: 'unica'; idApartamento: number } | { tipo: 'nao' };

/**
 * A unidade do morador dito. Nome e sobrenome: a tolerância do nome falado (`nomesBatem`). Só o
 * primeiro nome: vale apenas quando uma única pessoa do condomínio tem esse primeiro nome. Mais de
 * uma unidade possível, ninguém ou nome vazio → `nao` (o mesmo nos dois casos: quem chama não
 * confirma nem nega quem mora onde).
 */
export function acharUnidadeDoMorador(dito: string, moradores: readonly MoradorDaUnidade[]): ResultadoMoradorFalado {
  const chave = chaveDoNome(String(dito ?? ''));
  if (!chave) return { tipo: 'nao' };
  const completo = chave.includes(' ');
  const batem = moradores.filter((m) => (completo ? nomesBatem(dito, m.nome) : primeirosNomesBatem(dito, m.nome)));
  if (!completo && new Set(batem.map((m) => m.idPessoa)).size !== 1) return { tipo: 'nao' };
  const unidades = new Set(batem.map((m) => m.idApartamento));
  if (unidades.size !== 1) return { tipo: 'nao' };
  return { tipo: 'unica', idApartamento: [...unidades][0] };
}
