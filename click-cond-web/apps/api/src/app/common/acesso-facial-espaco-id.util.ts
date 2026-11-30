import { origemDoAcesso } from './origem-acesso.util';

/**
 * De quem é um evento de visitante/prestador em `Acessos_Facial` (caminho migrado, Pessoas/Visitas).
 *
 * `id_pessoa` tem dois espaços, conforme quem grava (FacialService.handleWebhook e as aberturas
 * internas), e o schema não diz qual é:
 *  - id da VISITA: a passagem no facial/leitor (`entrada`/`saida`) e as duas negações gravadas
 *    depois da baixa na visita (marcas abaixo);
 *  - id da PESSOA: todo o resto — aberturas (`acionado_auto`/`falha_acionamento`: interfone,
 *    ponte do leitor), anti-passback e as negações antes de achar a visita.
 *
 * Os dois autoincrement crescem em paralelo, então o mesmo número pode ser a Pessoa A e a Visita
 * de B. Filtrar por um id solto mistura pessoas (varredura 30/11, Task 20): o evento só é da
 * Pessoa quando o id bate NO ESPAÇO em que aquele evento foi gravado. Sem migração de dados: o que
 * já está gravado segue este mesmo padrão.
 */

/** Marca da negação na entrada quando a liberação foi revogada/consumida (grava o id da Visita). */
export const MARCA_NEGADO_LIBERACAO_REVOGADA = 'Bloqueado por liberação revogada/concorrência';
/** Marca da negação na saída sem entrada ativa (grava o id da Visita). */
export const MARCA_NEGADO_SAIDA_DUPLICADA = 'Bloqueado por saída duplicada/concorrência';

const EVENTOS_DA_PASSAGEM = ['entrada', 'saida'];

/** O `id_pessoa` deste evento é o id da Visita (e não o da Pessoa)? */
export function idDoEventoEhDaVisita(evento: string, nomePessoa: string | null | undefined): boolean {
  if (EVENTOS_DA_PASSAGEM.includes(evento)) return true;
  if (evento !== 'negado') return false;
  const nome = nomePessoa ?? '';
  return nome.includes(MARCA_NEGADO_LIBERACAO_REVOGADA) || nome.includes(MARCA_NEGADO_SAIDA_DUPLICADA);
}

/** O mesmo critério de `idDoEventoEhDaVisita`, como `where` do Prisma. */
const WHERE_ID_DA_VISITA = {
  OR: [
    { evento: { in: EVENTOS_DA_PASSAGEM } },
    { evento: 'negado', nome_pessoa: { contains: MARCA_NEGADO_LIBERACAO_REVOGADA } },
    { evento: 'negado', nome_pessoa: { contains: MARCA_NEGADO_SAIDA_DUPLICADA } },
  ],
};

/**
 * `where` (a juntar com condomínio e tipo) dos eventos de uma Pessoa: o id da Pessoa nos eventos
 * que gravam a Pessoa, ou um id das Visitas DELA nos eventos que gravam a Visita.
 */
export function whereEventosDaPessoa(idPessoa: number, idsVisitas: number[]) {
  const ramos: any[] = [{ id_pessoa: idPessoa, NOT: WHERE_ID_DA_VISITA }];
  if (idsVisitas.length > 0) ramos.push({ AND: [{ id_pessoa: { in: idsVisitas } }, WHERE_ID_DA_VISITA] });
  return { OR: ramos };
}

const ROSTO_DA_PESSOA = /^pessoa_(\d+)$/;

/** A Pessoa do rosto `pessoa_<id>` gravado no `face_id` (null se o rosto não tiver esse formato). */
function pessoaDoRosto(faceId: string | null | undefined): number | null {
  const m = ROSTO_DA_PESSOA.exec((faceId ?? '').trim());
  return m ? Number(m[1]) : null;
}

/**
 * O evento é desta Pessoa? Mesmo critério do `where` (rede de segurança na leitura) e mais um: o
 * rosto `pessoa_<id>` gravado no `face_id` é de uma Pessoa só — se for de outra, o evento não é
 * desta, qualquer que seja o número em `id_pessoa`.
 */
export function eventoEhDaPessoa(
  a: { id_pessoa: number | null; evento: string; nome_pessoa?: string | null; face_id?: string | null },
  idPessoa: number,
  idsVisitas: ReadonlySet<number>,
): boolean {
  if (a.id_pessoa == null) return false;
  const rosto = pessoaDoRosto(a.face_id);
  if (rosto !== null && rosto !== idPessoa) return false;
  return idDoEventoEhDaVisita(a.evento, a.nome_pessoa)
    ? idsVisitas.has(a.id_pessoa)
    : a.id_pessoa === idPessoa;
}

/**
 * `outro` é da mesma pessoa que `ref`, sabendo só o número de `ref` (sem a Pessoa resolvida)? Só
 * quando os dois gravam o id no mesmo espaço e os rostos `pessoa_<id>`, se houver, não divergem.
 * Quem chama já casou `id_pessoa` dos dois.
 */
export function mesmoDonoDoEvento(
  ref: { evento: string; nome_pessoa?: string | null; face_id?: string | null },
  outro: { evento: string; nome_pessoa?: string | null; face_id?: string | null },
): boolean {
  if (idDoEventoEhDaVisita(ref.evento, ref.nome_pessoa) !== idDoEventoEhDaVisita(outro.evento, outro.nome_pessoa)) {
    return false;
  }
  const r1 = pessoaDoRosto(ref.face_id);
  const r2 = pessoaDoRosto(outro.face_id);
  return r1 === null || r2 === null || r1 === r2;
}

/** Abertura do portão pelo interfone (pedido, porteiro ou morador na chamada, ou direta). */
export function ehAberturaPeloInterfone(faceId: string | null | undefined): boolean {
  const tipo = origemDoAcesso(faceId)?.tipo;
  return tipo === 'pedido_interfone' || tipo === 'portaria_interfone' || tipo === 'morador_interfone' || tipo === 'interfone';
}
