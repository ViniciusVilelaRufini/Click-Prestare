import { agnomeDoNome, distancia, nomesBatem, palavrasSemAgnome, primeirosNomesBatem, segundoNomeContradiz, sobrenomesBatem } from './nome-falado';
import { casarNomeFalado } from './nome-tolerante';

/**
 * Grafia do cadastro pelo documento (pedido do dono, 10/12): a IA anota o nome como ouviu ("Paula
 * Guinardelli", "Vinícius Vilela Rufino"), mas quem já visitou e deu o CPF tem o nome certo gravado na
 * Pessoa. Quando o documento dito acha UMA Pessoa do condomínio e o nome ouvido é o dela pela mesma
 * régua do vínculo (nomesBatem, sobrenomes com CPF, ou a tolerante de vínculo), o pedido leva a grafia
 * do cadastro — que é a que o morador já conhece e a que vai continuar no facial.
 *
 * Nunca revela nada que o visitante não disse: só troca quando o nome ouvido já é o do cadastro
 * (R-cpf3: o CPF pode ser de outra pessoa). Pessoa bloqueada fica de fora (o bloqueio tem o próprio
 * caminho, silencioso). Mais de uma Pessoa com o documento, nenhuma ou nome que não bate → null.
 */
export interface PessoaDoDocumento {
  id: number;
  nome: string | null;
  bloqueado?: number | boolean | null;
}

export interface NomeDoCadastro {
  nome: string;
  idPessoa: number;
  /** Qual régua bateu (só para o log; nunca o nome). */
  regra: 'nome' | 'sobrenomes' | 'cpf-sobrenome-proximo' | `tolerante:${string}`;
}

/**
 * Só com CPF válido e uma Pessoa: o primeiro nome é o mesmo e o ÚLTIMO sobrenome está perto do
 * cadastrado (mesma inicial, até um terço das letras de diferença, 5+ letras) — o sobrenome raro
 * ouvido torto ("Guinardelli" × "Ghirardelli"). O vínculo pelo CPF já aceita só o primeiro nome
 * (pessoaPeloDocumento); aqui se exige também o sobrenome perto para mostrar a grafia ao morador.
 */
function sobrenomeProximo(dito: string, cadastro: string): boolean {
  if (!primeirosNomesBatem(dito, cadastro)) return false;
  const x = palavrasSemAgnome(dito);
  const y = palavrasSemAgnome(cadastro);
  if (x.length < 2 || y.length < 2) return false;
  // N4: irmãs ("Ana Paula" × "Ana Beatriz Souza") e agnomes diferentes (Filho × Neto) não são a mesma.
  if (segundoNomeContradiz(x, y)) return false;
  const ga = agnomeDoNome(dito);
  const gb = agnomeDoNome(cadastro);
  if (ga && gb && ga !== gb) return false;
  const a = x[x.length - 1];
  const b = y[y.length - 1];
  if (Math.min(a.length, b.length) < 5 || a[0] !== b[0]) return false;
  const teto = Math.floor(Math.max(a.length, b.length) / 3);
  return distancia(a, b, teto) <= teto;
}

export function nomePeloCadastro(
  nomeDito: string,
  pessoas: readonly PessoaDoDocumento[],
  opcoes: { cpfValido: boolean },
): NomeDoCadastro | null {
  const dito = String(nomeDito ?? '').trim();
  if (!dito || pessoas.length !== 1) return null;
  const p = pessoas[0];
  const cadastro = String(p.nome ?? '').trim();
  if (!cadastro || p.bloqueado === 1 || p.bloqueado === true) return null;
  if (nomesBatem(dito, cadastro)) return { nome: cadastro, idPessoa: p.id, regra: 'nome' };
  if (opcoes.cpfValido && sobrenomesBatem(dito, cadastro)) return { nome: cadastro, idPessoa: p.id, regra: 'sobrenomes' };
  if (opcoes.cpfValido && sobrenomeProximo(dito, cadastro)) return { nome: cadastro, idPessoa: p.id, regra: 'cpf-sobrenome-proximo' };
  const tolerante = casarNomeFalado(dito, cadastro, 'vinculo');
  if (tolerante) return { nome: cadastro, idPessoa: p.id, regra: `tolerante:${tolerante.regras.join('+')}` };
  return null;
}
