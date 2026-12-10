import { textoSimples } from '../interfone/unidade-falada';
import { casarNomeFalado, rotuloDaRegra } from '../interfone/nome-tolerante';

/** Candidatas conferidas por unidade (Pessoas sem documento com visita nela: lista pequena). */
const CANDIDATAS_MAX = 200;

/** Nome para comparar: sem acento, minúsculo, pontuação e espaços extras como um espaço só. */
export function nomeComparavel(nome: string | null | undefined): string {
  return textoSimples(String(nome ?? ''));
}

/**
 * Uma Pessoa achada (`pessoa`) ou mais de uma candidata (`varias`, ids em ordem): aí não se escolhe.
 * `vinculo` só quando veio da busca tolerante ('nome_tolerante:<regra>' — nas `varias`, as regras
 * de todas — para o log e a auditoria, sem o nome): o nome NÃO é igual, só parecido.
 */
export type HomonimaNaUnidade = { pessoa: any; vinculo?: string } | { varias: number[]; vinculo?: string } | null;

export interface OpcoesHomonima {
  /**
   * 'exata' (padrão): o nome normalizado igual — o nome DIGITADO (cadastro na chamada, app, console) é
   * deliberado. 'fala' (só o caminho da IA, análise de 10/12): sem nenhuma igual, a busca tolerante do
   * nome falado (nome-tolerante.ts, uso 'vinculo': homófono, início ou sobrenome cortado com 4+ letras,
   * posição a posição, um sobrenome a mais só no fim e que não seja prenome; sem l/r nem primeiro nome
   * ilegível). A Pessoa bloqueada nunca é candidata aqui, e quem chama não dá foto nem rosto à achada
   * só pela tolerância (revisão de 10/12).
   */
  tolerancia?: 'exata' | 'fala';
}

/**
 * Produção 02/12 (Erika Vilela, pessoas 2000022 e 2000032): o cadastro sem documento criava uma
 * Pessoa nova a cada visita — a identidade só é achada pelo documento (ou face_id), e a Pessoa sem
 * documento não tem por onde ser achada. Antes de criar outra: a Pessoa SEM documento do mesmo
 * condomínio, com visita (qualquer, de qualquer estado) NESTA unidade e o mesmo nome normalizado.
 * Exatamente uma → é ela; mais de uma → `varias` (o chamador cria como antes e registra o aviso);
 * nenhuma → null. A Pessoa com documento nunca é achada só pelo nome. `tolerancia: 'fala'` (só a
 * portaria virtual): sem nenhuma igual, a busca tolerante entre as MESMAS candidatas (sem consulta a mais).
 */
export async function pessoaHomonimaNaUnidade(
  prisma: any,
  idCondominio: number,
  idApartamento: number,
  nome: string | null | undefined,
  opcoes: OpcoesHomonima = {},
): Promise<HomonimaNaUnidade> {
  const chave = nomeComparavel(nome);
  if (!chave || !idApartamento) return null;
  const candidatas: any[] = await prisma.pessoas.findMany({
    where: {
      id_condominio: Number(idCondominio),
      OR: [{ doc_identificacao: null }, { doc_identificacao: '' }],
      visitas: { some: { id_apartamento: Number(idApartamento) } },
    },
    orderBy: { id: 'asc' },
    take: CANDIDATAS_MAX,
  });
  const iguais = (candidatas ?? []).filter((p) => nomeComparavel(p?.nome) === chave);
  if (iguais.length === 1) return { pessoa: iguais[0] };
  if (iguais.length > 1) return { varias: iguais.map((p) => Number(p.id)) };
  if (opcoes.tolerancia !== 'fala') return null;
  // Análise de 10/12 ("Érica Vilela" × Pessoa "Erika Vilela", "Nícius Vilela" × "Vinícius Vilela"):
  // a Pessoa nova a cada visita voltava pelo nome mal ouvido. Mais de uma casando → `varias`, sem fundir.
  // Revisão de 10/12: a Pessoa BLOQUEADA nunca é candidata da tolerante — o bloqueio (recusar, estrito)
  // cuida dela; ligar a visita a ela pelo nome parecido passaria sem recusa nem alerta ao síndico.
  const casadas = (candidatas ?? [])
    .filter((p) => Number(p?.bloqueado ?? 0) !== 1)
    .map((p) => ({ p, c: casarNomeFalado(String(nome ?? ''), String(p?.nome ?? ''), 'vinculo') }))
    .filter((h) => !!h.c);
  if (casadas.length === 1) return { pessoa: casadas[0].p, vinculo: `nome_tolerante:${rotuloDaRegra(casadas[0].c?.regras ?? [])}` };
  if (casadas.length > 1) {
    const regras = [...new Set(casadas.map((h) => rotuloDaRegra(h.c?.regras ?? [])))].join(',');
    return { varias: casadas.map((h) => Number(h.p.id)), vinculo: `nome_tolerante:${regras}` };
  }
  return null;
}
