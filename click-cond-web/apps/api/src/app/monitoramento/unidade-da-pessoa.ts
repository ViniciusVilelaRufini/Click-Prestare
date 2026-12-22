import type { PrismaService } from '../prisma/prisma.service';
import type { TipoPessoaColecao } from '../diagnostico/rostos/colecao-rekognition';

export interface Unidade {
  bloco: string | null;
  apto: string | null;
}

const texto = (v: unknown): string | null => String(v ?? '').trim() || null;

/** Unidade do morador, ou a que o visitante/prestador foi visitar. null = sem unidade ou não deu para ler. Nunca lança. */
export async function unidadeDaPessoa(prisma: PrismaService, idCondominio: number, tipo: TipoPessoaColecao, id: number): Promise<Unidade | null> {
  const db = prisma as any;
  const onde = { id, id_condominio: idCondominio };
  const apartamento = { select: { bloco: true, apto: true } };
  try {
    let u: { bloco?: unknown; apto?: unknown } | null | undefined;
    if (tipo === 'morador') {
      const m = await db.moradores.findFirst({ where: onde, select: { bloco: true, apartamento: true } });
      u = m && { bloco: m.bloco, apto: m.apartamento };
    } else if (tipo === 'pessoa') {
      const v = await db.visitas.findFirst({
        where: { id_pessoa: id, id_condominio: idCondominio, bloqueado: 0, data_saida: null },
        orderBy: { id: 'desc' },
        select: { apartamento },
      });
      u = v?.apartamento;
    } else {
      const v = await db[tipo === 'prestador' ? 'prestadores_servico' : 'visitantes'].findFirst({ where: onde, select: { apartamento } });
      u = v?.apartamento;
    }
    const r = { bloco: texto(u?.bloco), apto: texto(u?.apto) };
    return r.bloco || r.apto ? r : null;
  } catch {
    return null;
  }
}
