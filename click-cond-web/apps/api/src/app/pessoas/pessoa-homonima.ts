import { textoSimples } from '../interfone/unidade-falada';

/** Candidatas conferidas por unidade (Pessoas sem documento com visita nela: lista pequena). */
const CANDIDATAS_MAX = 200;

/** Nome para comparar: sem acento, minúsculo, pontuação e espaços extras como um espaço só. */
export function nomeComparavel(nome: string | null | undefined): string {
  return textoSimples(String(nome ?? ''));
}

/** Uma Pessoa achada (`pessoa`) ou mais de uma candidata (`varias`, ids em ordem): aí não se escolhe. */
export type HomonimaNaUnidade = { pessoa: any } | { varias: number[] } | null;

/**
 * Produção 02/12 (Erika Vilela, pessoas 2000022 e 2000032): o cadastro sem documento criava uma
 * Pessoa nova a cada visita — a identidade só é achada pelo documento (ou face_id), e a Pessoa sem
 * documento não tem por onde ser achada. Antes de criar outra: a Pessoa SEM documento do mesmo
 * condomínio, com visita (qualquer, de qualquer estado) NESTA unidade e o mesmo nome normalizado.
 * Exatamente uma → é ela; mais de uma → `varias` (o chamador cria como antes e registra o aviso);
 * nenhuma → null. A Pessoa com documento nunca é achada só pelo nome.
 */
export async function pessoaHomonimaNaUnidade(
  prisma: any,
  idCondominio: number,
  idApartamento: number,
  nome: string | null | undefined,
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
  return null;
}
