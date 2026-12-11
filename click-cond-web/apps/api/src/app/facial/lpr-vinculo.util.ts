/**
 * Decisão do dono 3 (LPR, prof-2 P3): a placa continua credencial, mas só abre para
 * veículo ATIVO de morador com vínculo ATUAL com a unidade (o veículo não tem unidade
 * própria: vale a do morador dono). Antes bastava `veiculos.ativo = 1` — morador que
 * saiu da unidade, ou com o vínculo vencido, seguia abrindo o portão pela placa.
 */
import { hojeBrasilia } from '../common/hora-brasilia.util';

type PrismaVinculos = {
  apartamentos_Users?: { findMany: (a: any) => Promise<Array<{ vencimento: Date | null }>> };
};

export interface MoradorDaPlaca {
  id: number;
  id_user?: number | null;
  id_condominio?: number | null;
  apartamento?: string | null;
}

/** "YYYY-MM-DD" de uma coluna DATE (o Prisma devolve meia-noite UTC). */
function diaDaColuna(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

/** Vínculo vale hoje: sem vencimento, ou vencendo hoje ou depois (dia de Brasília). */
export function vinculoVigente(v: { vencimento: Date | null }, quando: Date = new Date()): boolean {
  if (!v.vencimento) return true;
  return diaDaColuna(v.vencimento) >= diaDaColuna(hojeBrasilia(quando));
}

export async function moradorComVinculoAtual(
  prisma: PrismaVinculos,
  morador: MoradorDaPlaca,
  idCondominio: number,
  quando: Date = new Date(),
): Promise<boolean> {
  if (morador.id_condominio != null && morador.id_condominio !== idCondominio) return false;
  const temUnidadeNaFicha = !!String(morador.apartamento ?? '').trim();
  if (!morador.id_user || typeof prisma.apartamentos_Users?.findMany !== 'function') return temUnidadeNaFicha;
  const vinculos = await prisma.apartamentos_Users.findMany({
    where: { id_user: morador.id_user, apartamento: { id_condominio: idCondominio } },
    select: { vencimento: true },
  });
  // Conta sem vínculo nenhum neste condomínio: vale a unidade da ficha (cadastro antigo,
  // mesmo critério conservador de morador-sem-unidade.util). Com vínculos, um tem de valer hoje.
  if (vinculos.length === 0) return temUnidadeNaFicha;
  return vinculos.some((v) => vinculoVigente(v, quando));
}

/** Texto do "placa parecida" (decisão 3 b): o que a câmera leu, a placa cadastrada e de quem. */
export function motivoPlacaParecida(lida: string, cadastrada: string, nome: string): string {
  return `Placa parecida: a câmera leu "${lida}", parecida com ${cadastrada} (${nome}) — não abriu; confira`;
}
