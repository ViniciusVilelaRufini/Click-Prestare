/**
 * Eventos do rrweb que chegam do console (`tela:eventos` e `tela:snapshot`). O CRM não confia no formato: o lote
 * pode vir array ou string JSON, cada item objeto ou string, e só passa o que tem `type` e `timestamp` numéricos.
 */
export interface EventoTela {
  type: number;
  timestamp: number;
  data?: any;
  [k: string]: unknown;
}

/** Tipos do rrweb usados aqui (EventType). */
export const TIPO_FULL_SNAPSHOT = 2;
export const TIPO_META = 4;

function paraEvento(x: unknown): EventoTela | null {
  if (typeof x === 'string') {
    try {
      x = JSON.parse(x);
    } catch {
      return null;
    }
  }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const e = x as EventoTela;
  return Number.isFinite(e.type) && Number.isFinite(e.timestamp) ? e : null;
}

/** Lote de `tela:eventos` → eventos válidos, na ordem recebida. */
export function lerEventos(lote: unknown): EventoTela[] {
  let lista: unknown = lote;
  if (typeof lista === 'string') {
    try {
      lista = JSON.parse(lista);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(lista)) {
    const um = paraEvento(lista);
    return um ? [um] : [];
  }
  return lista.map(paraEvento).filter((e): e is EventoTela => e !== null);
}

/** Texto completo do snapshot → eventos (Meta + FullSnapshot). Sem FullSnapshot não dá para montar a tela: null. */
export function lerSnapshot(texto: string): EventoTela[] | null {
  const eventos = lerEventos(texto);
  return eventos.some((e) => e.type === TIPO_FULL_SNAPSHOT) ? eventos : null;
}

/** Pedaço de `tela:snapshot`. */
export interface PedacoSnapshot {
  parte: number;
  total: number;
  dados: string;
}

/**
 * Junta os pedaços de um snapshot (até 256 KB cada). Parte repetida ou total diferente no meio começa um snapshot
 * novo (o console mandou outro) e descarta o incompleto. Devolve o texto inteiro quando a última parte chega.
 */
export class MontadorSnapshot {
  private total = 0;
  private partes = new Map<number, string>();
  /** Quando começou o snapshot em andamento (Date.now()). */
  desde = 0;

  get emAndamento(): boolean {
    return this.total > 0;
  }

  /** Joga fora o snapshot incompleto (pedaço perdido). */
  descartar(): void {
    this.total = 0;
    this.partes = new Map();
  }

  receber(p: PedacoSnapshot): string | null {
    const { parte, total, dados } = p ?? ({} as PedacoSnapshot);
    if (!Number.isInteger(total) || total < 1 || !Number.isInteger(parte) || parte < 0 || parte >= total) return null;
    if (typeof dados !== 'string') return null;
    if (total !== this.total || this.partes.has(parte)) {
      this.total = total;
      this.partes = new Map();
      this.desde = Date.now();
    }
    this.partes.set(parte, dados);
    if (this.partes.size < this.total) return null;
    const texto = Array.from({ length: this.total }, (_, i) => this.partes.get(i) ?? '').join('');
    this.total = 0;
    this.partes = new Map();
    return texto;
  }
}
