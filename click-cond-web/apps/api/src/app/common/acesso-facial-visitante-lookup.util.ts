import { idDoEventoEhDaVisita } from './acesso-facial-espaco-id.util';

/**
 * Resolve nome/foto/documento/apartamento de visitantes/prestadores a
 * partir de `Acessos_Facial.id_pessoa`, usado para enriquecer listagens de
 * eventos (dashboard, relatórios).
 *
 * `Acessos_Facial.id_pessoa` NÃO tem um único espaço de id no caminho migrado: a passagem no
 * facial/leitor grava o id da `Visita`, as aberturas e as outras negações o da `Pessoa` (ver
 * acesso-facial-espaco-id.util). O espaço sai do próprio evento: os ids de Visita só vão a
 * `visitas`, os de Pessoa só a `pessoas`, e `infoDoEvento` lê o mapa certo. Um id que não bate no
 * seu espaço deixa o evento sem foto/documento — degradação aceitável para exibição, nunca os dados
 * de outra pessoa.
 *
 * As duas consultas filtram pelo condomínio dos eventos.
 *
 * Extraído de `RelatoriosService` (onde foi introduzido primeiro) pra ser
 * reaproveitado por qualquer leitura que precise da mesma resolução —
 * hoje `RelatoriosService.getEventos` e `DashboardService.summary`.
 */
export type InfoVisitanteDoEvento = {
  id: number;
  foto_pessoa: string | null;
  doc_identificacao: string | null;
  tipo_pessoa: string | null;
  apartamento: { bloco: string | null; apto: string | null } | null;
};

/** Evento de `Acessos_Facial` com o que basta para saber em que espaço ele gravou o id. */
export type EventoComIdPolimorfico = { id_pessoa: number | null; evento: string; nome_pessoa?: string | null };

/** Info por espaço: um mesmo número pode estar nos dois mapas, de pessoas diferentes. */
export type InfoVisitantesPorEspaco = {
  porPessoa: Map<number, InfoVisitanteDoEvento>;
  porVisita: Map<number, InfoVisitanteDoEvento>;
};

/**
 * Revisão da Task 20: o espaço de cada id vem do PRÓPRIO evento (`idDoEventoEhDaVisita`), não de
 * "quem achou a linha". Antes as duas tabelas eram consultadas com os mesmos ids e a Visita vencia:
 * a abertura do interfone (ou o negado por anti-passback) da Pessoa 64 recebia foto, documento e
 * apto da Visita 64 de OUTRA pessoa. Agora os ids da Visita só vão a `visitas` e os da Pessoa só a
 * `pessoas`, e `infoDoEvento` escolhe o mapa pelo mesmo critério.
 */
export async function resolverInfoVisitantesPorIdAcessoFacial(
  prisma: any,
  eventos: EventoComIdPolimorfico[],
  // Condomínio dos eventos: o id polimórfico só pode casar Pessoa/Visita DELE.
  idCondominio: number,
): Promise<InfoVisitantesPorEspaco> {
  const porPessoa = new Map<number, InfoVisitanteDoEvento>();
  const porVisita = new Map<number, InfoVisitanteDoEvento>();
  const idsPessoa = new Set<number>();
  const idsVisita = new Set<number>();
  for (const e of eventos) {
    if (e.id_pessoa == null) continue;
    (idDoEventoEhDaVisita(e.evento, e.nome_pessoa) ? idsVisita : idsPessoa).add(e.id_pessoa);
  }

  const [pessoasFound, visitasFound] = await Promise.all([
    idsPessoa.size > 0
      ? prisma.pessoas.findMany({
          where: { id: { in: [...idsPessoa] }, id_condominio: Number(idCondominio) },
          select: { id: true, foto_pessoa: true, doc_identificacao: true, tipo_pessoa: true },
        })
      : Promise.resolve([]),
    idsVisita.size > 0
      ? prisma.visitas.findMany({
          where: { id: { in: [...idsVisita] }, id_condominio: Number(idCondominio) },
          select: {
            id: true,
            apartamento: { select: { bloco: true, apto: true } },
            pessoa: { select: { foto_pessoa: true, doc_identificacao: true, tipo_pessoa: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  for (const p of pessoasFound) {
    porPessoa.set(p.id, {
      id: p.id,
      foto_pessoa: p.foto_pessoa,
      doc_identificacao: p.doc_identificacao,
      tipo_pessoa: p.tipo_pessoa,
      apartamento: null,
    });
  }
  for (const v of visitasFound) {
    porVisita.set(v.id, {
      id: v.id,
      foto_pessoa: v.pessoa?.foto_pessoa ?? null,
      doc_identificacao: v.pessoa?.doc_identificacao ?? null,
      tipo_pessoa: v.pessoa?.tipo_pessoa ?? null,
      apartamento: v.apartamento,
    });
  }
  return { porPessoa, porVisita };
}

/** A info do visitante deste evento, no mapa do espaço em que ele gravou o id. */
export function infoDoEvento(
  resolvido: InfoVisitantesPorEspaco,
  e: EventoComIdPolimorfico,
): InfoVisitanteDoEvento | undefined {
  if (e.id_pessoa == null) return undefined;
  return idDoEventoEhDaVisita(e.evento, e.nome_pessoa)
    ? resolvido.porVisita.get(e.id_pessoa)
    : resolvido.porPessoa.get(e.id_pessoa);
}
