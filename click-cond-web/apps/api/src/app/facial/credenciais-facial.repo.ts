/**
 * Acesso a `Facial_Credenciais`: cada usuário de credencial (ID no aparelho = PIN da visita) que a
 * nuvem gravou, tentou gravar ou recusou por conflito num terminal facial.
 *
 * - 'gravada'  : o aparelho aceitou o usuário com esse ID (é nosso);
 * - 'erro'     : a gravação falhou depois de o ID passar pela checagem de conflito — pode ter chegado
 *                ao aparelho (prazo estourado), então conta como nosso para a REMOÇÃO;
 * - 'conflito' : o ID já existe no aparelho e não é nosso (`ids_alheios`): nunca gravado, nunca removido;
 * - 'removida' : saiu do aparelho.
 *
 * O PIN nunca vai para log: só `id_no_aparelho` aqui, nada é registrado por este repositório.
 */
export type StatusCredencialFacial = 'gravada' | 'removida' | 'conflito' | 'erro';

/** O que pode estar no aparelho como nosso (e precisa sair quando a visita deixa de valer). */
const STATUS_NO_APARELHO: StatusCredencialFacial[] = ['gravada', 'erro'];

export interface CredencialAtiva {
  idDevice: number;
  idNoAparelho: string;
  idVisita: number;
  status: StatusCredencialFacial;
}

export class CredenciaisFacialRepo {
  constructor(private readonly prisma: any) {}

  /**
   * Grava o estado da credencial (pessoa, visita, terminal, ID). Atualiza a linha viva (não removida)
   * do mesmo par em vez de empilhar uma por sync.
   */
  async registrar(d: {
    idCondominio: number;
    idDevice: number;
    idPessoa: number;
    idVisita: number;
    idNoAparelho: string;
    status: StatusCredencialFacial;
    erro?: string | null;
  }): Promise<void> {
    const erro = d.erro ? String(d.erro).slice(0, 255) : null;
    const viva = await this.prisma.facial_Credenciais.findFirst({
      where: {
        id_device: d.idDevice,
        id_no_aparelho: d.idNoAparelho,
        id_pessoa: d.idPessoa,
        id_visita: d.idVisita,
        status: { not: 'removida' },
      },
      orderBy: { id: 'desc' },
      select: { id: true, status: true },
    });
    if (viva) {
      await this.prisma.facial_Credenciais.update({
        where: { id: viva.id },
        data: { status: d.status, erro, ...(d.status === 'removida' ? { removido_em: new Date() } : {}) },
      });
      return;
    }
    await this.prisma.facial_Credenciais.create({
      data: {
        id_condominio: d.idCondominio,
        id_device: d.idDevice,
        id_pessoa: d.idPessoa,
        id_visita: d.idVisita,
        id_no_aparelho: d.idNoAparelho,
        status: d.status,
        erro,
        ...(d.status === 'removida' ? { removido_em: new Date() } : {}),
      },
    });
  }

  /** Credenciais da pessoa que podem estar no aparelho ('gravada' ou 'erro'), em todos os terminais. */
  async ativasDaPessoa(idPessoa: number): Promise<CredencialAtiva[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_pessoa: idPessoa, status: { in: STATUS_NO_APARELHO } },
      select: { id_device: true, id_no_aparelho: true, id_visita: true, status: true },
      orderBy: { id: 'asc' },
    });
    const vistos = new Set<string>();
    const out: CredencialAtiva[] = [];
    for (const l of linhas ?? []) {
      const chave = `${l.id_device}|${l.id_no_aparelho}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      out.push({
        idDevice: Number(l.id_device),
        idNoAparelho: String(l.id_no_aparelho),
        idVisita: Number(l.id_visita),
        status: l.status,
      });
    }
    return out;
  }

  /** Pessoas com alguma credencial que pode estar no aparelho (varreduras de remoção em lote). */
  async pessoasComCredencial(idCondominio?: number, deviceIds?: number[]): Promise<number[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: {
        ...(idCondominio ? { id_condominio: idCondominio } : {}),
        status: { in: STATUS_NO_APARELHO },
        ...(deviceIds?.length ? { id_device: { in: deviceIds } } : {}),
      },
      select: { id_pessoa: true },
    });
    return [...new Set((linhas ?? []).map((l) => Number(l.id_pessoa)))];
  }

  /** IDs que podem estar num terminal (limpeza do terminal inteiro). */
  async idsNoDevice(idDevice: number): Promise<string[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: idDevice, status: { in: STATUS_NO_APARELHO } },
      select: { id_no_aparelho: true },
    });
    return [...new Set((linhas ?? []).map((l) => String(l.id_no_aparelho)))];
  }

  /**
   * Estado de cada ID que já registramos neste aparelho — a varredura de fantasmas decide por ele:
   * nosso e ativo ('gravada'/'erro') fica, nosso e removido sai, conflito/ausente é alheio. Havendo
   * linha ativa para o ID, ela vale (o mesmo PIN pode ter linhas de visitas diferentes).
   */
  async estadoPorIdNoDevice(
    idDevice: number,
  ): Promise<Map<string, { status: StatusCredencialFacial; idPessoa: number; idVisita: number }>> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: idDevice },
      select: { id: true, id_no_aparelho: true, status: true, id_pessoa: true, id_visita: true },
      orderBy: { id: 'asc' },
    });
    const m = new Map<string, { status: StatusCredencialFacial; idPessoa: number; idVisita: number }>();
    for (const l of linhas ?? []) {
      const chave = String(l.id_no_aparelho);
      const atual = m.get(chave);
      if (atual && STATUS_NO_APARELHO.includes(atual.status) && !STATUS_NO_APARELHO.includes(l.status)) continue;
      m.set(chave, { status: l.status, idPessoa: Number(l.id_pessoa), idVisita: Number(l.id_visita) });
    }
    return m;
  }

  /** O ID saiu do aparelho: toda linha nossa ('gravada'/'erro') desse par vira 'removida'. */
  async marcarRemovida(idDevice: number, idNoAparelho: string): Promise<void> {
    await this.prisma.facial_Credenciais.updateMany({
      where: { id_device: idDevice, id_no_aparelho: idNoAparelho, status: { in: STATUS_NO_APARELHO } },
      data: { status: 'removida', removido_em: new Date() },
    });
  }

  /** O terminal foi limpo inteiro (saiu de operação): tudo o que era nosso nele saiu. */
  async marcarTodasRemovidasDoDevice(idDevice: number): Promise<void> {
    await this.prisma.facial_Credenciais.updateMany({
      where: { id_device: idDevice, status: { in: STATUS_NO_APARELHO } },
      data: { status: 'removida', removido_em: new Date() },
    });
  }

  /**
   * De quem é o ID no aparelho (evento de senha/cartão, inclusive em replay depois do PIN zerado).
   *
   * - Ao vivo (`quando` ausente): a linha mais recente, inclusive removida.
   * - Replay do backlog (`quando` = hora do evento): a linha que valia naquela hora — criada até ela e
   *   não removida antes dela; entre várias, a mais recente. O mesmo PIN pode ter sido reaproveitado
   *   por outra visita depois: a mais recente roubaria o evento antigo (e a baixa, a saída e o PIN
   *   zerado cairiam na visita errada). Nenhuma linha cobre a hora (relógio do aparelho fora, intervalo
   *   entre a remoção de uma e a criação da outra): a mais recente criada ATÉ a hora do evento. Nenhuma
   *   criada até lá, ou hora inválida: null — não é nosso (falha fechado), nunca a mais nova de todas.
   *
   * 'conflito' nunca resolve — o ID é de outra pessoa, cadastrada à mão no aparelho — e, sendo a linha
   * escolhida, também esconde as mais antigas: desde o conflito o usuário com esse ID no aparelho é o
   * alheio, e atribuir o evento dele à visita antiga de mesmo PIN seria errado (falha fechado).
   */
  async resolver(
    idDevice: number,
    idNoAparelho: string,
    quando?: Date,
  ): Promise<{ idPessoa: number; idVisita: number } | null> {
    const select = { id_pessoa: true, id_visita: true, status: true };
    const base = { id_device: idDevice, id_no_aparelho: idNoAparelho };
    let l: any = null;
    if (quando === undefined) {
      l = await this.prisma.facial_Credenciais.findFirst({ where: base, orderBy: { id: 'desc' }, select });
    } else {
      if (!(quando instanceof Date) || Number.isNaN(quando.getTime())) return null;
      l = await this.prisma.facial_Credenciais.findFirst({
        where: { ...base, criado_em: { lte: quando }, OR: [{ removido_em: null }, { removido_em: { gte: quando } }] },
        orderBy: { id: 'desc' },
        select,
      });
      if (!l) {
        l = await this.prisma.facial_Credenciais.findFirst({
          where: { ...base, criado_em: { lte: quando } },
          orderBy: { criado_em: 'desc' },
          select,
        });
      }
    }
    if (!l || l.status === 'conflito') return null;
    return { idPessoa: Number(l.id_pessoa), idVisita: Number(l.id_visita) };
  }
}

/** `Facial_Devices.ids_alheios`: JSON com IDs numéricos do aparelho que não são nossos. Malformado = []. */
export function idsAlheiosDoDevice(device: { ids_alheios?: string | null }): Set<string> {
  const raw = device?.ids_alheios;
  if (!raw) return new Set();
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return new Set();
    return new Set(v.filter((x) => typeof x === 'string' || typeof x === 'number').map((x) => String(x).trim()));
  } catch {
    return new Set();
  }
}

/**
 * Pessoas das visitas com usuário de PIN/QR que pode estar no aparelho — para a marca 'pending' (N1)
 * gravada junto com a revogação alcançar quem só tem a credencial (face_id nulo). Falha na leitura =
 * nenhuma: a revogação não pode cair por isso (o sync em segundo plano segue removendo).
 */
export async function pessoasDasVisitasComCredencial(prisma: any, idsVisita: number[]): Promise<number[]> {
  if (!idsVisita.length) return [];
  try {
    const visitas: any[] = await prisma.visitas.findMany({
      where: { id: { in: idsVisita } },
      select: { id_pessoa: true },
    });
    const idsPessoa = [...new Set((visitas ?? []).map((v) => Number(v.id_pessoa)).filter((x) => x > 0))];
    if (!idsPessoa.length) return [];
    const linhas: any[] = await prisma.facial_Credenciais.findMany({
      where: { id_pessoa: { in: idsPessoa }, status: { in: STATUS_NO_APARELHO } },
      select: { id_pessoa: true },
    });
    return [...new Set((linhas ?? []).map((l) => Number(l.id_pessoa)))];
  } catch {
    return [];
  }
}

/** Filtro da marca 'pending' (N1): rosto no aparelho ou usuário de PIN/QR. */
export function comRostoOuCredencial(comCredencial: number[]): Record<string, unknown> {
  return comCredencial.length
    ? { OR: [{ face_id: { not: null } }, { id: { in: comCredencial } }] }
    : { face_id: { not: null } };
}
