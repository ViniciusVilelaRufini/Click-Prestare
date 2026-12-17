import { somenteDigitos } from '../../common/documento.util';
import { PrismaService } from '../../prisma/prisma.service';
import { idExterno, TipoPessoaColecao } from './colecao-rekognition';

/**
 * Entrega C (17/12): quando dois cadastros com o mesmo rosto NÃO são "possível duplicado" (são a mesma pessoa com
 * um vínculo legítimo). O `doc` só serve para a comparação: nunca vai a texto, log ou resposta.
 */
export interface CadastroRosto {
  tipo: TipoPessoaColecao;
  id: number;
  nome: string;
  /** Só dígitos: Moradores.documento ou doc_identificacao; Prestadores_servico não tem (null). */
  doc: string | null;
  /** AAAA-MM-DD; só no morador. */
  nascimento: string | null;
  /** Users.id; só no morador. */
  idUser: number | null;
  /** Só no morador. */
  bloco: string | null;
  apartamento: string | null;
  /** 'morador' | 'visitante' | 'prestador' (pessoa pelo tipo_pessoa; visitante legado pelo is_prestador). */
  tipoTexto: string;
}

/** Documento com menos dígitos que isto não serve para dizer que é a mesma pessoa. */
const MIN_DIGITOS_DOC = 5;

/** Sem acento, minúsculas, espaços colapsados. */
export function nomeNormalizado(nome: string | null | undefined): string {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Bloco/apartamento normalizados (sem acento, minúsculas, sem espaços nas pontas). */
function unidade(c: CadastroRosto): string {
  return `${nomeNormalizado(c.bloco)}|${nomeNormalizado(c.apartamento)}`;
}

/**
 * Mesma pessoa (nada de aviso): mesmo cadastro; mesmo documento (só dígitos, ≥ 5); mesma conta em unidades
 * DIFERENTES (morador em duas unidades); ou mesmo nome normalizado, salvo quando os dois têm data de nascimento e
 * as datas diferem. Mesma conta na MESMA unidade não basta: o `Users` é reaproveitado por e-mail (um casal com o
 * mesmo e-mail), então ali quem decide é o documento e o nome.
 */
export function saoMesmaPessoa(a: CadastroRosto, b: CadastroRosto): boolean {
  if (a.tipo === b.tipo && a.id === b.id) return true;
  const docA = somenteDigitos(a.doc);
  const docB = somenteDigitos(b.doc);
  if (docA.length >= MIN_DIGITOS_DOC && docA === docB) return true;
  if (a.idUser != null && a.idUser > 0 && a.idUser === b.idUser && unidade(a) !== unidade(b)) return true;
  const nomeA = nomeNormalizado(a.nome);
  if (nomeA && nomeA === nomeNormalizado(b.nome)) {
    return !(a.nascimento && b.nascimento && a.nascimento !== b.nascimento);
  }
  return false;
}

/** `"<tipo>:<id>|<tipo>:<id>"` com as duas pontas em ordem lexicográfica: o mesmo par dá sempre a mesma chave. */
export function chavePar(a: { tipo: string; id: number }, b: { tipo: string; id: number }): string {
  const pontas = [`${a.tipo}:${a.id}`, `${b.tipo}:${b.id}`].sort();
  return `${pontas[0]}|${pontas[1]}`;
}

const docOuNulo = (v: unknown): string | null => somenteDigitos(v) || null;
const textoOuNulo = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v));

function dataIso(v: unknown): string | null {
  if (!(v instanceof Date) || Number.isNaN(v.getTime())) return null;
  return v.toISOString().slice(0, 10);
}

/**
 * Lê os cadastros das chaves, uma consulta por tabela, sempre filtrada pelo condomínio. Chave do mapa = idExterno;
 * o que não existe (ou é de outro condomínio) fica fora. Não lê foto. Erro do banco sobe para quem chama.
 */
export async function lerCadastros(
  prisma: PrismaService,
  idCondominio: number,
  chaves: Array<{ tipo: TipoPessoaColecao; id: number }>,
): Promise<Map<string, CadastroRosto>> {
  const ids: Record<TipoPessoaColecao, number[]> = { morador: [], pessoa: [], prestador: [], visitante: [] };
  for (const c of chaves ?? []) {
    const lista = ids[c?.tipo];
    if (lista && Number.isSafeInteger(c.id) && c.id > 0 && !lista.includes(c.id)) lista.push(c.id);
  }
  const mapa = new Map<string, CadastroRosto>();
  const por = (tipo: TipoPessoaColecao) => ({ id: { in: ids[tipo] }, id_condominio: idCondominio });
  const vazio = { nascimento: null, idUser: null, bloco: null, apartamento: null };
  const db = prisma as any;

  const [moradores, pessoas, prestadores, visitantes] = await Promise.all([
    ids.morador.length
      ? db.moradores.findMany({
          where: por('morador'),
          select: { id: true, nome: true, documento: true, data_nascimento: true, id_user: true, bloco: true, apartamento: true },
        })
      : [],
    ids.pessoa.length
      ? db.pessoas.findMany({ where: por('pessoa'), select: { id: true, nome: true, doc_identificacao: true, tipo_pessoa: true } })
      : [],
    ids.prestador.length ? db.prestadores_servico.findMany({ where: por('prestador'), select: { id: true, nome: true } }) : [],
    ids.visitante.length
      ? db.visitantes.findMany({ where: por('visitante'), select: { id: true, nome: true, doc_identificacao: true, is_prestador: true } })
      : [],
  ]);

  for (const m of moradores as any[]) {
    mapa.set(idExterno('morador', m.id), {
      tipo: 'morador',
      id: m.id,
      nome: String(m.nome ?? ''),
      doc: docOuNulo(m.documento),
      nascimento: dataIso(m.data_nascimento),
      idUser: Number.isSafeInteger(m.id_user) && m.id_user > 0 ? m.id_user : null,
      bloco: textoOuNulo(m.bloco),
      apartamento: textoOuNulo(m.apartamento),
      tipoTexto: 'morador',
    });
  }
  for (const p of pessoas as any[]) {
    mapa.set(idExterno('pessoa', p.id), {
      tipo: 'pessoa',
      id: p.id,
      nome: String(p.nome ?? ''),
      doc: docOuNulo(p.doc_identificacao),
      ...vazio,
      tipoTexto: p.tipo_pessoa === 'prestador' ? 'prestador' : 'visitante',
    });
  }
  for (const p of prestadores as any[]) {
    mapa.set(idExterno('prestador', p.id), {
      tipo: 'prestador',
      id: p.id,
      nome: String(p.nome ?? ''),
      doc: null,
      ...vazio,
      tipoTexto: 'prestador',
    });
  }
  for (const v of visitantes as any[]) {
    mapa.set(idExterno('visitante', v.id), {
      tipo: 'visitante',
      id: v.id,
      nome: String(v.nome ?? ''),
      doc: docOuNulo(v.doc_identificacao),
      ...vazio,
      tipoTexto: Number(v.is_prestador) === 1 ? 'prestador' : 'visitante',
    });
  }
  return mapa;
}
