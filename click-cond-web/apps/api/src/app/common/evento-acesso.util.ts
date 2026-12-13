import { origemDoAcesso, type OrigemAcesso } from './origem-acesso.util';

/**
 * Origem e pessoa tipadas do evento de `Acessos_Facial` (design 30/11:
 * docs/superpowers/specs/2026-11-30-eventos-origem-pessoa-design.md). Funções puras: quem cria o evento
 * monta os `RefsEvento`; os leitores usam `origemEfetiva`, `wherePessoaDoEvento` e `chavePessoaDoEvento`
 * (coluna primeiro, legado quando a coluna é NULL).
 */

/** Valores fechados de `Acessos_Facial.origem` (VARCHAR(30), sem enum/CHECK: valor novo não exige ALTER). */
export const ORIGENS_EVENTO = [
  'facial', 'qrcode', 'qrcode_dinamico', 'pin', 'tag', 'placa', 'guarita', 'manual',
  'portaria_virtual', 'portaria_interfone', 'morador_interfone', 'interfone_direto', 'delivery_portao',
  // PIN/QR no terminal facial (spec 2026-12-13): senha digitada no facial / QR do passe lido pelo facial.
  'pin_facial', 'qr_facial',
] as const;
export type OrigemEvento = (typeof ORIGENS_EVENTO)[number];

/** Em que tabela a pessoa do evento mora (os ids de tabelas diferentes se misturavam em `id_pessoa`). */
export type EspacoPessoa = 'morador' | 'prestador' | 'pessoa' | 'visitante_legado';

export interface RefsEvento {
  origem?: OrigemEvento | null;
  id_chamada?: number | null;
  id_pedido?: number | null;
  id_morador?: number | null;
  id_pessoa_ref?: number | null;
  id_visita?: number | null;
  id_visitante?: number | null;
  id_prestador?: number | null;
  id_operador_user?: number | null;
  id_operador_portaria?: number | null;
}

export const COLUNA_DO_ESPACO: Record<EspacoPessoa, 'id_morador' | 'id_prestador' | 'id_pessoa_ref' | 'id_visitante'> = {
  morador: 'id_morador',
  prestador: 'id_prestador',
  pessoa: 'id_pessoa_ref',
  visitante_legado: 'id_visitante',
};

const ehId = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;
const ehOrigem = (o: unknown): o is OrigemEvento => typeof o === 'string' && (ORIGENS_EVENTO as readonly string[]).includes(o);

/** O id na coluna do espaço; id inválido ou espaço ausente → nada. */
export function refsDaPessoa(espaco: EspacoPessoa | null | undefined, id: number | null | undefined): RefsEvento {
  if (!espaco || !ehId(id)) return {};
  return { [COLUNA_DO_ESPACO[espaco]]: id };
}

/**
 * A visita julgada/aberta. Migrada (flag ligada): `id_visita` + a Pessoa (`id_pessoa_ref`);
 * legado: `Visitantes.id` em `id_visitante`.
 */
export function refsDaVisita(v: { id: number; id_pessoa?: number | null } | null | undefined, migrado: boolean): RefsEvento {
  if (!v || !ehId(v.id)) return {};
  if (!migrado) return { id_visitante: v.id };
  const r: RefsEvento = { id_visita: v.id };
  if (ehId(v.id_pessoa)) r.id_pessoa_ref = v.id_pessoa;
  return r;
}

/**
 * Quem acionou manualmente: porteiro do console (`tipo_sub=funcionario_portaria`) →
 * `id_operador_portaria`; síndico/admin → `id_operador_user`; operador da central (`papel`) → ninguém
 * (o `sub` dele não é Users.id nem Funcionarios_Portaria.id).
 */
export function refsDoOperador(op?: { sub?: number; tipo_sub?: string; papel?: string } | null): RefsEvento {
  if (!op || op.papel === 'operador_central' || !ehId(op.sub)) return {};
  return op.tipo_sub === 'funcionario_portaria' ? { id_operador_portaria: op.sub } : { id_operador_user: op.sub };
}

/** Origem (e id da chamada/pedido) deduzidos do marcador legado que ainda vai no `face_id`. */
export function refsDoMarcadorLegado(faceId: string | null | undefined): RefsEvento {
  const f = typeof faceId === 'string' ? faceId.trim() : '';
  if (!f) return {};
  const o = origemDoAcesso(f);
  if (o) {
    switch (o.tipo) {
      case 'pedido_interfone': return { origem: 'portaria_virtual', id_pedido: o.idPedido };
      case 'portaria_interfone': return { origem: 'portaria_interfone', id_chamada: o.idChamada };
      case 'morador_interfone': return { origem: 'morador_interfone', id_chamada: o.idChamada };
      case 'interfone': return { origem: 'interfone_direto' };
      case 'credencial': return { origem: 'qrcode_dinamico' };
      case 'delivery': return { origem: 'delivery_portao' };
    }
  }
  if (f === 'trigger_manual') return { origem: 'manual' };
  return {};
}

/**
 * Como a leitura chegou: credencial do facial (já decidida pelo `metodo` do evento) > dinâmica > qr (PIN
 * da visita → pin) > tag > placa > id do rosto (facial) > desconhecida.
 */
export function origemDaLeitura(l: {
  credencialFacial?: OrigemEvento | null;
  dinamica?: boolean; qr?: string | null; viaPin?: boolean; tag?: string | null; placa?: string | null; externalId?: string | null;
}): OrigemEvento | null {
  if (l.credencialFacial) return l.credencialFacial;
  if (l.dinamica) return 'qrcode_dinamico';
  if (l.qr) return l.viaPin ? 'pin' : 'qrcode';
  if (l.tag) return 'tag';
  if (l.placa) return 'placa';
  if (l.externalId) return 'facial';
  return null;
}

/** Rótulo do evento de PIN/QR no terminal facial (histórico e console); null para as demais origens. */
export function rotuloDaCredencialFacial(origem: string | null | undefined): 'PIN no facial' | 'QR no facial' | null {
  if (origem === 'pin_facial') return 'PIN no facial';
  if (origem === 'qr_facial') return 'QR no facial';
  return null;
}

/** Tira undefined/null, id que não é inteiro positivo e origem fora de `ORIGENS_EVENTO` (nunca derruba o INSERT). */
export function limparRefs(r?: RefsEvento | null): RefsEvento {
  const out: Record<string, unknown> = {};
  if (!r) return out as RefsEvento;
  for (const [k, v] of Object.entries(r)) {
    if (k === 'origem') {
      if (ehOrigem(v)) out[k] = v;
    } else if (ehId(v)) {
      out[k] = v;
    }
  }
  return out as RefsEvento;
}

/** Só a origem: a regravação depois de P2003 (cadastro apagado entre a resolução e a gravação). */
export function soOrigem(r: RefsEvento): RefsEvento {
  return ehOrigem(r?.origem) ? { origem: r.origem } : {};
}

/**
 * A origem do evento no formato de `origemDoAcesso`, das colunas; com `origem` NULL (ou valor ainda
 * desconhecido deste código) cai no parse do `face_id`.
 */
export function origemEfetiva(a: {
  origem?: string | null; face_id?: string | null; id_chamada?: number | null; id_pedido?: number | null;
}): OrigemAcesso | null {
  const o = a.origem;
  if (!ehOrigem(o)) return origemDoAcesso(a.face_id);
  switch (o) {
    case 'portaria_virtual':
      if (ehId(a.id_pedido)) return { tipo: 'pedido_interfone', idPedido: a.id_pedido };
      return pelaMarcaOuInterfone(a.face_id, 'pedido_interfone');
    case 'portaria_interfone':
      if (ehId(a.id_chamada)) return { tipo: 'portaria_interfone', idChamada: a.id_chamada };
      return pelaMarcaOuInterfone(a.face_id, 'portaria_interfone');
    case 'morador_interfone':
      if (ehId(a.id_chamada)) return { tipo: 'morador_interfone', idChamada: a.id_chamada };
      return pelaMarcaOuInterfone(a.face_id, 'morador_interfone');
    case 'interfone_direto':
      return ehId(a.id_chamada) ? { tipo: 'interfone', idChamada: a.id_chamada } : { tipo: 'interfone' };
    case 'qrcode_dinamico': return { tipo: 'credencial' };
    case 'delivery_portao': return { tipo: 'delivery' };
    default: return null; // facial/qrcode/pin/tag/placa/guarita/manual: leitura ou acionamento, não "aberto por"
  }
}

/** Origem do interfone sem o id da coluna: o marcador do `face_id` se for do mesmo tipo; senão interfone genérico. */
function pelaMarcaOuInterfone(faceId: string | null | undefined, tipo: OrigemAcesso['tipo']): OrigemAcesso {
  const m = origemDoAcesso(faceId);
  return m && m.tipo === tipo ? m : { tipo: 'interfone' };
}

/**
 * Filtro Prisma da pessoa do evento: a coluna tipada do espaço e, enquanto houver linha com a coluna NULL,
 * o legado (`tipo_pessoa` + `id_pessoa`) só para essas linhas.
 */
export function wherePessoaDoEvento(espaco: EspacoPessoa, ids: number | number[], tiposLegado: string[]): object {
  const lista = Array.isArray(ids) ? ids : [ids];
  const coluna = COLUNA_DO_ESPACO[espaco];
  return {
    OR: [
      { [coluna]: { in: lista } },
      { [coluna]: null, tipo_pessoa: { in: tiposLegado }, id_pessoa: { in: lista } },
    ],
  };
}

/** Chave para agrupar eventos por pessoa: `mor:12`, `pre:3`, `pes:2000001`, `vis:5`, `leg:<tipo>:<id>` ou null. */
export function chavePessoaDoEvento(
  a: RefsEvento & { tipo_pessoa?: string | null; id_pessoa?: number | null },
): string | null {
  if (ehId(a.id_morador)) return `mor:${a.id_morador}`;
  if (ehId(a.id_prestador)) return `pre:${a.id_prestador}`;
  if (ehId(a.id_pessoa_ref)) return `pes:${a.id_pessoa_ref}`;
  if (ehId(a.id_visitante)) return `vis:${a.id_visitante}`;
  if (a.tipo_pessoa && a.id_pessoa != null) return `leg:${a.tipo_pessoa}:${a.id_pessoa}`;
  return null;
}
