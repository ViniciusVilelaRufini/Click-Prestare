import type { EstadoCompartilhado } from '../common/estado-compartilhado';

/**
 * Travas e contadores do interfone que viviam em Map de cada réplica (frente INFRA, 30/11): com 2
 * instâncias atrás do ALB, o "atender" numa e o segundo toque na outra passavam os dois. Tudo aqui vai
 * pelo EstadoCompartilhado (tabela `estado_compartilhado`), com troca atômica (substituirSe).
 *
 * Os prazos lógicos usam o relógio de quem chama (`agora`, falso nos testes) e ficam no próprio valor;
 * o TTL da linha é só a faxina (prazo + folga). Banco fora do ar: a operação LANÇA — quem chama falha
 * fechado (nega o atender/abrir/ligar), nunca libera em dobro.
 */

const FOLGA_TTL_MS = 60_000;
const TENTATIVAS = 5;

/**
 * Trava com janela: pega se a chave não existe ou se a última pega foi há `janelaMs` ou mais.
 * Valor `{ em }`. true = pegou (só um de dois concorrentes).
 */
export async function adquirirJanela(estado: EstadoCompartilhado, chave: string, agora: number, janelaMs: number): Promise<boolean> {
  const novo = { em: agora };
  for (let i = 0; i < TENTATIVAS; i++) {
    if (await estado.criarSeAusente(chave, novo, janelaMs + FOLGA_TTL_MS)) return true;
    const e = await estado.obter<{ em: number }>(chave);
    if (!e) continue; // venceu entre as duas leituras
    if (agora - Number(e.valor?.em) < janelaMs) return false;
    if (await estado.substituirSe(chave, e.valor, novo, janelaMs + FOLGA_TTL_MS)) return true;
  }
  return false;
}

/** Renova a marca da janela (ex.: segura o "ligar" mais `janelaMs` depois da resposta). */
export function renovarJanela(estado: EstadoCompartilhado, chave: string, agora: number, janelaMs: number): Promise<void> {
  return estado.definir(chave, { em: agora }, janelaMs + FOLGA_TTL_MS);
}

/**
 * Contador por chave com teto e intervalo mínimo entre usos (aberturas do portão por chamada, toques
 * no "Tirar foto agora"). `aguarde` = antes do intervalo; `limite` = já usou `max`.
 */
export async function contarComIntervalo(
  estado: EstadoCompartilhado,
  chave: string,
  agora: number,
  { max, intervaloMs, ttlMs }: { max: number; intervaloMs: number; ttlMs: number },
): Promise<'ok' | 'aguarde' | 'limite'> {
  for (let i = 0; i < TENTATIVAS; i++) {
    const e = await estado.obter<{ n: number; ultima: number }>(chave);
    if (!e) {
      if (max < 1) return 'limite';
      if (await estado.criarSeAusente(chave, { n: 1, ultima: agora }, ttlMs)) return 'ok';
      continue;
    }
    const n = Number(e.valor?.n) || 0;
    if (agora - Number(e.valor?.ultima) < intervaloMs) return 'aguarde';
    if (n >= max) return 'limite';
    if (await estado.substituirSe(chave, e.valor, { n: n + 1, ultima: agora })) return 'ok';
  }
  return 'aguarde';
}

// ─────────────────────────────────────────── reserva do "atender"

interface Reserva {
  chave: string;
  ate: number;
}

const chaveReserva = (id: number, estadoChamada: string) => `interfone:reserva:${id}:${estadoChamada}`;
const prefixoReserva = (id: number) => `interfone:reserva:${id}:`;

/**
 * Reserva a chamada `id` para `quem` (ex.: `morador:7`) no estado atual por `duracaoMs`. false se outra
 * pessoa reservou neste mesmo estado e a reserva vale. A mesma pessoa renova.
 */
export async function reservarChamada(
  estado: EstadoCompartilhado,
  id: number,
  quem: string,
  estadoChamada: string,
  agora: number,
  duracaoMs: number,
): Promise<boolean> {
  const chave = chaveReserva(id, estadoChamada);
  const nova: Reserva = { chave: quem, ate: agora + duracaoMs };
  for (let i = 0; i < TENTATIVAS; i++) {
    if (await estado.criarSeAusente(chave, nova, duracaoMs + FOLGA_TTL_MS)) return true;
    const e = await estado.obter<Reserva>(chave);
    if (!e) continue;
    if (e.valor.ate > agora && e.valor.chave !== quem) return false;
    if (await estado.substituirSe(chave, e.valor, nova, duracaoMs + FOLGA_TTL_MS)) return true;
  }
  return false;
}

/** Quem segura a reserva valendo neste estado, ou null. */
export async function donoDaReserva(estado: EstadoCompartilhado, id: number, estadoChamada: string, agora: number): Promise<string | null> {
  const e = await estado.obter<Reserva>(chaveReserva(id, estadoChamada));
  return e && e.valor.ate > agora ? e.valor.chave : null;
}

/** Libera as reservas da chamada (todas, ou só as de `quem`). */
export async function liberarReservas(estado: EstadoCompartilhado, id: number, quem?: string): Promise<void> {
  const lista = await estado.listarPorPrefixo<Reserva>(prefixoReserva(id));
  for (const r of lista) if (!quem || r.valor.chave === quem) await estado.remover(r.chave);
}
