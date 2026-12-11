import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../prisma/generated';
import { assertTerminoNoTeto } from '../common/visita-passagem.util';

/**
 * Prazo da vaga cedida a visitante — o MESMO no console (vagas.service) e no app (mobile-auth
 * liberarVaga). Segurança 11/12 (E1): o app aceitava sem fim, no passado ou invertido, e a vaga ficava
 * eterna. Fim obrigatório, no futuro, depois do início e no teto de 365 dias (E2). String inválida
 * vira "agora" no parse e cai no "no futuro".
 */
export function assertPrazoVagaVisitante(inicio: Date | null, fim: Date | null, agora = Date.now()): void {
  if (!fim) throw new BadRequestException('Informe até quando a vaga do visitante vale.');
  if (fim.getTime() <= agora) throw new BadRequestException('O prazo da vaga precisa ser no futuro.');
  if (inicio && inicio.getTime() >= fim.getTime()) {
    throw new BadRequestException('O fim da vaga precisa ser depois do início.');
  }
  assertTerminoNoTeto(fim, agora);
}

/**
 * Vaga cedida a visitante tem prazo (`fim`). Passado o fim, ela deixa de
 * valer — não ocupa vaga do apartamento nem dá usos ilimitados ao visitante
 * no aparelho — mesmo sem ninguém ter revogado: a linha segue `ativo = 1` até
 * o porteiro ou o morador revogar. Não há job que encerre a vaga; a vigência
 * é decidida na leitura, por este filtro (somado a `ativo: 1`).
 */
export function whereVagaVigente(agora: Date = new Date()): Prisma.VagasWhereInput {
  return { OR: [{ tipo_ocupacao: { not: 'visitante' } }, { fim: null }, { fim: { gt: agora } }] };
}

/** A mesma regra de `whereVagaVigente`, para uma vaga já lida. */
export function vagaVencida(
  v: { tipo_ocupacao?: string | null; fim?: Date | string | null },
  agora: Date = new Date(),
): boolean {
  return v.tipo_ocupacao === 'visitante' && v.fim != null && new Date(v.fim).getTime() <= agora.getTime();
}

/**
 * Outra vaga ainda vigente do MESMO visitante (mesma visita ou mesmo registro
 * legado) além de `vaga`. Ao revogar uma vaga — vencida, por exemplo — a
 * visita só perde liberado/PIN se não houver outra: uma vaga nova cedida ao
 * mesmo visitante reaproveita a visita ainda não usada. `null` = vaga sem
 * visitante vinculado.
 */
export function whereOutraVagaVigenteDoVisitante(
  vaga: { id: number; id_visita?: number | null; id_visitante?: number | null },
  agora: Date = new Date(),
): Prisma.VagasWhereInput | null {
  const dono = vaga.id_visita
    ? { id_visita: vaga.id_visita }
    : vaga.id_visitante
      ? { id_visitante: vaga.id_visitante }
      : null;
  if (!dono) return null;
  return { ...dono, id: { not: vaga.id }, ativo: 1, ...whereVagaVigente(agora) };
}
