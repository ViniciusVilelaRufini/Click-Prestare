import { agnomeDoNome, distancia, nomesBatem, palavrasDoNome, palavrasSemAgnome, primeirosNomesBatem, segundoNomeContradiz } from './nome-falado';
import { casarNomeFalado } from './nome-tolerante';

/**
 * Grafia do cadastro pelo documento (pedido do dono, 10/12): a IA anota o nome como ouviu ("Paula
 * Guinardelli", "Vinícius Vilela Rufino"), mas quem já visitou e deu o CPF tem o nome certo gravado na
 * Pessoa. Quando o documento dito acha UMA Pessoa do condomínio e o nome ouvido é o dela (nomesBatem,
 * sobrenome raro perto com o mesmo primeiro nome, ou a tolerante de vínculo), o pedido MOSTRA a grafia do
 * cadastro — a que o morador já conhece.
 *
 * Revisão 10/12 (fraude/família): só corrige a grafia do que foi dito — nunca mostra um primeiro nome que
 * ninguém disse. "Pedro Vilela Rufini" ou só "Vilela Rufini" com o CPF do irmão Vinícius ficam como foram
 * ouvidos (o morador veria "Vinícius" e autorizaria o irmão, até um bloqueado). Primeiro nome cortado é
 * resolvido na conversa (conferência do nome), não aqui. O pedido guarda o nome ouvido à parte
 * (nome_ouvido): bloqueio, vínculo e rosto conferem o ouvido. Pessoa bloqueada fica de fora; mais de uma
 * Pessoa com o documento, nenhuma ou nome que não bate → null.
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
  regra: 'nome' | 'cpf-sobrenome-proximo' | `tolerante:${string}`;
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

/**
 * O cadastro tem todas as palavras ditas depois do primeiro nome (o primeiro cada régua já conferiu)?
 * Bancada 10/12 noite (chamada 221): ouvido "Vinícius Vilela Ruffini", cadastro "Vinícius Vilela" — o
 * nomesBatem aceita o nome contido (certo para o vínculo), mas o card sairia com MENOS do que foi dito.
 * Cada palavra dita precisa de uma do cadastro igual ou perto (mesma inicial, até um terço das letras):
 * grafia ("Rufino" × "Rufini", "Guinardelli" × "Ghirardelli") e nome do meio a mais no cadastro passam.
 */
function cadastroCobreODito(dito: string, cadastro: string): boolean {
  const y = palavrasDoNome(cadastro).slice(1);
  return palavrasDoNome(dito)
    .slice(1)
    .every((p) =>
      y.some((q) => {
        if (p === q) return true;
        const teto = Math.max(1, Math.floor(Math.max(p.length, q.length) / 3));
        return p[0] === q[0] && Math.min(p.length, q.length) >= 4 && distancia(p, q, teto) <= teto;
      }),
    );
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
  if (!cadastroCobreODito(dito, cadastro)) return null;
  if (nomesBatem(dito, cadastro)) return { nome: cadastro, idPessoa: p.id, regra: 'nome' };
  if (opcoes.cpfValido && sobrenomeProximo(dito, cadastro)) return { nome: cadastro, idPessoa: p.id, regra: 'cpf-sobrenome-proximo' };
  const tolerante = casarNomeFalado(dito, cadastro, 'vinculo');
  if (tolerante) return { nome: cadastro, idPessoa: p.id, regra: `tolerante:${tolerante.regras.join('+')}` };
  return null;
}
