import { origemDoAcesso, type OrigemAcesso } from './origem-acesso.util';
import { origemEfetiva } from './evento-acesso.util';
import { fotoDaChamada } from '../dashboard/evento-facial.util';

/**
 * Entradas que passaram pela portaria/interfone, para a ficha do visitante, os relatórios e o feed
 * do app (onda DADOS, item 5). Antes a abertura pelo interfone (`acionado_auto` com origem
 * `interfone:*`) saía como "Terminal Facial" e a entrada gravada na visita como "PIN / Manual".
 *
 * As categorias são as que o InterfoneCadastroService grava em `Visitas.categorias`
 * (CATEGORIA_PORTARIA_VIRTUAL / _PORTARIA_INTERFONE / _MORADOR_INTERFONE). Copiadas aqui como texto
 * para não puxar o serviço do interfone para dentro de common/ (o spec confere que são as mesmas).
 */
export const CATEGORIA_VISITA_PORTARIA_VIRTUAL = 'Portaria virtual';
export const CATEGORIA_VISITA_PORTARIA_INTERFONE = 'Portaria (interfone)';
export const CATEGORIA_VISITA_MORADOR_INTERFONE = 'Interfone (morador)';

/** Como a entrada foi liberada pela portaria/interfone (valor de `tipo_dispositivo` no feed do app). */
export type MetodoInterfone = 'portaria_virtual' | 'portaria_interfone' | 'morador_interfone';

const ROTULO: Record<MetodoInterfone, string> = {
  portaria_virtual: 'Portaria virtual',
  portaria_interfone: 'Portaria',
  morador_interfone: 'Morador',
};

/** "Portaria virtual" / "Portaria" / "Morador". */
export function rotuloMetodoInterfone(m: MetodoInterfone): string {
  return ROTULO[m];
}

/** O método pela categoria da visita (lista separada por vírgula ou ponto e vírgula); null fora do interfone. */
export function metodoDaCategoriaInterfone(categorias: unknown): MetodoInterfone | null {
  if (typeof categorias !== 'string') return null;
  const cs = categorias.split(/[,;]/).map((c) => c.trim());
  if (cs.includes(CATEGORIA_VISITA_PORTARIA_VIRTUAL)) return 'portaria_virtual';
  if (cs.includes(CATEGORIA_VISITA_PORTARIA_INTERFONE)) return 'portaria_interfone';
  if (cs.includes(CATEGORIA_VISITA_MORADOR_INTERFONE)) return 'morador_interfone';
  return null;
}

/** O método pela origem gravada no evento (`Acessos_Facial.face_id`); null fora do interfone. */
export function metodoDaOrigemInterfone(origem: OrigemAcesso | null): MetodoInterfone | null {
  switch (origem?.tipo) {
    case 'pedido_interfone': return 'portaria_virtual';
    case 'portaria_interfone':
    case 'interfone':
      return 'portaria_interfone';
    case 'morador_interfone': return 'morador_interfone';
    default: return null;
  }
}

/**
 * Evento de `Acessos_Facial` na linha do tempo de uma pessoa: entrada/saída/negado e o método.
 * - `acionado_auto` (abertura interna): entrada; com origem do interfone o método é a portaria
 *   virtual, a portaria ou o morador; QR/PIN e passe de entrega também têm rótulo próprio.
 * - `falha_acionamento`: o portão não abriu — negado (não é entrada).
 * - reconhecimento de verdade: o rótulo do dispositivo.
 */
export function eventoDaLinhaDoTempo(
  a: { evento?: string | null; face_id?: string | null; origem?: string | null; id_chamada?: number | null; id_pedido?: number | null },
  rotuloDispositivo: string,
): { evento: 'entrada' | 'saida' | 'negado'; metodo: string; metodoLabel: string; interfone: boolean } {
  const origem = origemEfetiva(a);
  const evento = a.evento === 'saida' ? 'saida' : a.evento === 'negado' || a.evento === 'falha_acionamento' ? 'negado' : 'entrada';
  const mi = metodoDaOrigemInterfone(origem);
  if (mi) return { evento, metodo: mi, metodoLabel: rotuloMetodoInterfone(mi), interfone: true };
  if (origem?.tipo === 'credencial') return { evento, metodo: 'credencial', metodoLabel: 'QR Code / PIN', interfone: false };
  if (origem?.tipo === 'delivery') return { evento, metodo: 'delivery', metodoLabel: 'Passe de entrega', interfone: false };
  return { evento, metodo: 'facial', metodoLabel: rotuloDispositivo, interfone: false };
}

/** Folga para casar a abertura do interfone com a `data_entrada` gravada na visita. */
export const FOLGA_ENTRADA_INTERFONE_MS = 2 * 60 * 1000;

type PrismaFotos = {
  interfone_Pedidos?: { findMany(a: unknown): Promise<any[]> };
  interfone_Chamadas?: { findMany(a: unknown): Promise<any[]> };
  acessos_Facial: { findMany(a: unknown): Promise<any[]> };
};

/**
 * A foto da entrada de cada visita liberada pelo interfone (30/11: "Rodrigo" no feed do app só com a
 * inicial — a Pessoa nova sem consentimento de rosto não tem foto): a foto da chamada (recorte
 * aprovado > snapshot), a mesma regra do card do dashboard (fotoDaChamada).
 *  - Portaria virtual: o pedido do interfone com `id_visita` = a visita.
 *  - Portaria/morador: a abertura `interfone:portaria|morador:<idChamada>` da Pessoa perto da
 *    entrada (FOLGA_ENTRADA_INTERFONE_MS), e a foto daquela chamada.
 * Só olha as visitas com categoria do interfone e entrada gravada. Nunca lança: sem foto, fica de fora.
 */
export async function fotosDaEntradaPeloInterfone(
  prisma: PrismaFotos,
  visitas: Array<{ id: number; id_pessoa?: number | null; id_condominio: number; data_entrada?: Date | null; categorias?: string | null }>,
): Promise<Map<number, string>> {
  const fotos = new Map<number, string>();
  const doInterfone = visitas.filter((v) => v.data_entrada && metodoDaCategoriaInterfone(v.categorias));
  if (!doInterfone.length) return fotos;
  try {
    const virtuais = doInterfone.filter((v) => metodoDaCategoriaInterfone(v.categorias) === 'portaria_virtual');
    if (virtuais.length && prisma.interfone_Pedidos) {
      const pedidos = await prisma.interfone_Pedidos.findMany({
        where: { id_visita: { in: virtuais.map((v) => v.id) } },
        select: { id_visita: true, foto: true, created_at: true, chamada: { select: { foto: true } } },
        orderBy: { created_at: 'desc' },
      });
      for (const p of pedidos) {
        const f = fotoDaChamada(p.chamada?.foto, p.foto);
        if (f && p.id_visita != null && !fotos.has(p.id_visita)) fotos.set(p.id_visita, f);
      }
    }
    // Coluna tipada primeiro: o evento da visita com id_chamada aponta a chamada direto (sem janela).
    const restantes = doInterfone.filter((v) => !fotos.has(v.id));
    if (restantes.length && prisma.interfone_Chamadas) {
      const porVisita = await prisma.acessos_Facial.findMany({
        where: { id_visita: { in: restantes.map((v) => v.id) }, id_chamada: { not: null } },
        select: { id_visita: true, id_chamada: true, timestamp: true },
        orderBy: { timestamp: 'desc' },
      });
      const chamadaPorVisita = new Map<number, number>();
      for (const e of porVisita) {
        if (e?.id_visita != null && e?.id_chamada != null && !chamadaPorVisita.has(e.id_visita)) {
          chamadaPorVisita.set(e.id_visita, e.id_chamada);
        }
      }
      if (chamadaPorVisita.size) {
        const chamadas = await prisma.interfone_Chamadas.findMany({
          where: { id: { in: [...new Set(chamadaPorVisita.values())] } },
          select: { id: true, foto: true },
        });
        const fotoPorChamada = new Map<number, string | null>(chamadas.map((c) => [c.id, fotoDaChamada(c.foto)]));
        for (const [idVisita, idChamada] of chamadaPorVisita) {
          const f = fotoPorChamada.get(idChamada);
          if (f) fotos.set(idVisita, f);
        }
      }
    }
    // Só as visitas que sobraram: casamento por Pessoa + janela (linha antiga, sem coluna).
    const pelaChamada = doInterfone.filter((v) => !fotos.has(v.id) && v.id_pessoa != null);
    if (pelaChamada.length && prisma.interfone_Chamadas) {
      const tempos = pelaChamada.map((v) => new Date(v.data_entrada as Date).getTime());
      const eventos = await prisma.acessos_Facial.findMany({
        where: {
          id_condominio: { in: [...new Set(pelaChamada.map((v) => v.id_condominio))] },
          id_pessoa: { in: [...new Set(pelaChamada.map((v) => Number(v.id_pessoa)))] },
          face_id: { startsWith: 'interfone:' },
          timestamp: {
            gte: new Date(Math.min(...tempos) - FOLGA_ENTRADA_INTERFONE_MS),
            lte: new Date(Math.max(...tempos) + FOLGA_ENTRADA_INTERFONE_MS),
          },
        },
        select: { id_pessoa: true, id_condominio: true, face_id: true, timestamp: true },
      });
      const chamadaDaVisita = new Map<number, number>();
      for (const v of pelaChamada) {
        const t = new Date(v.data_entrada as Date).getTime();
        let melhor: { id: number; d: number } | null = null;
        for (const e of eventos) {
          if (e.id_pessoa !== v.id_pessoa || e.id_condominio !== v.id_condominio) continue;
          const o = origemDoAcesso(e.face_id);
          if (o?.tipo !== 'portaria_interfone' && o?.tipo !== 'morador_interfone') continue;
          const d = Math.abs(new Date(e.timestamp).getTime() - t);
          if (d <= FOLGA_ENTRADA_INTERFONE_MS && (!melhor || d < melhor.d)) melhor = { id: o.idChamada, d };
        }
        if (melhor) chamadaDaVisita.set(v.id, melhor.id);
      }
      if (chamadaDaVisita.size) {
        const chamadas = await prisma.interfone_Chamadas.findMany({
          where: { id: { in: [...new Set(chamadaDaVisita.values())] } },
          select: { id: true, foto: true },
        });
        const fotoPorChamada = new Map<number, string | null>(chamadas.map((c) => [c.id, fotoDaChamada(c.foto)]));
        for (const [idVisita, idChamada] of chamadaDaVisita) {
          const f = fotoPorChamada.get(idChamada);
          if (f) fotos.set(idVisita, f);
        }
      }
    }
  } catch {
    // Foto é acessória: o feed/ficha sai sem ela.
  }
  return fotos;
}
