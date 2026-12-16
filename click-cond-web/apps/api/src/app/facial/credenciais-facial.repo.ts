/**
 * Acesso a `Facial_Credenciais`: cada usuário de credencial (ID no aparelho = PIN da visita) que a
 * nuvem gravou, tentou gravar ou recusou por conflito num terminal facial.
 *
 * - 'gravada'  : o aparelho aceitou o usuário com esse ID (é nosso); `gravada_em` marca a 1ª vez;
 * - 'erro'     : a gravação ainda não foi confirmada. Sem `gravada_em`, NÃO prova que o ID no aparelho é
 *                nosso (pode ser o usuário que o instalador cadastrou à mão): nunca é removido do aparelho
 *                por esta linha (ruling 7) — só encerrada no banco;
 * - 'conflito' : o ID já existe no aparelho e não é nosso (`ids_alheios`): nunca gravado, nunca removido;
 * - 'removida' : saiu do aparelho (ou, sem `gravada_em`, a tentativa foi encerrada sem nunca ter gravado).
 *
 * "Nosso" (pode ser removido do aparelho) = a linha passou por 'gravada' depois da última 'removida' —
 * cada linha nasce depois da remoção da anterior, então é `status === 'gravada' || gravada_em != null`
 * numa linha ainda não removida.
 *
 * O PIN nunca vai para log: só `id_no_aparelho` aqui, nada é registrado por este repositório.
 */
export type StatusCredencialFacial = 'gravada' | 'removida' | 'conflito' | 'erro';

/** Folga entre o relógio do banco (criado_em) e o da API (hora do enfileiramento). */
const FOLGA_RELOGIO_MS = 5_000;

/** O que pode estar no aparelho como nosso (e precisa sair quando a visita deixa de valer). */
const STATUS_NO_APARELHO: StatusCredencialFacial[] = ['gravada', 'erro'];

/** Marca em `erro` de uma linha 'gravada' cujo cartão (QR) não entrou no aparelho: retenta no próximo sync. */
export const MARCA_QR_NAO_GRAVADO = 'qr_nao_gravado';

/**
 * I1: marca em `erro` de uma linha cuja tentativa anterior o AGENTE executou com o ID confirmado livre
 * e perdeu no meio (ver `ehFalhaDoAgenteComIdLivre`), e cujo reenvio com nova=true deu "conflito" — o
 * usuário que está no aparelho é o NOSSO dessa tentativa. Não vira ID alheio: o próximo envio vai com
 * nova=false (substitui). Continua sem `gravada_em` (ruling 7: não é removido do aparelho por ela).
 */
export const MARCA_TALVEZ_NOSSO = 'talvez_nosso_resposta_perdida';

/**
 * Ruling 16: a falha veio do PRÓPRIO agente, numa tentativa em que ele confirmou o ID livre (leitura
 * sem o usuário / nova=true conferida) ou viu o insert aceito, e caiu no meio da gravação — só então
 * um "conflito" no reenvio pode ser o nosso usuário. Mensagens dos drivers depois do I1:
 *   Dahua      — "falha ao gravar o usuário: …" (insert sem resposta, ID lido livre) e
 *                "falha depois de gravar o usuário: …" (exceção depois do insert aceito);
 *   Hikvision  — "falha ao gravar o usuário: …" (Record sem resposta, nova=true conferida) e
 *                "cadastro interrompido: …" (exceção depois do Record aceito nesta chamada);
 *   Control iD — "Control iD: falha ao gravar o usuário: …" (create sem resposta, matrícula livre).
 * NÃO contam: o tempo esgotado da NUVEM ("Tempo esgotado: o agente local não respondeu.") e a marca
 * 'gravação não confirmada' — nenhum dos dois prova que o agente executou nem que o ID estava livre;
 * o conflito depois deles é tratado como ID alheio.
 */
export function ehFalhaDoAgenteComIdLivre(erro: string | null | undefined): boolean {
  const t = String(erro ?? '');
  if (!t) return false;
  if (t === MARCA_TALVEZ_NOSSO) return true;
  return /^(Control iD: )?falha ao gravar o usu[áa]rio:|^falha depois de gravar o usu[áa]rio:|^cadastro interrompido:/i.test(t);
}

/**
 * Falha transitória (transporte, ou o agente nem recebeu a ordem): o aparelho pode estar com o
 * usuário do PIN (ou ninguém sabe). Não transitória = o aparelho respondeu e recusou (o agente
 * desfaz o usuário recém-criado, Ruling 8). Usada só para NÃO gravar pessoa_N ao lado (C2).
 */
export function ehFalhaTransitoria(erro: string | null | undefined): boolean {
  const t = String(erro ?? '');
  if (!t) return false;
  if (t === 'gravação não confirmada' || ehFalhaDoAgenteComIdLivre(t)) return true;
  return /tempo esgotado|timeout|timed out|ETIMEDOUT|ECONNRESET|socket hang up|n[ãa]o respondeu|sem resposta|n[ãa]o est[áa] conectado|falha ao enfileirar|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/i.test(
    t,
  );
}

/** A linha prova que o ID no aparelho é nosso (houve 'gravada')? */
export function linhaNossa(l: { status?: string | null; gravada_em?: Date | string | null }): boolean {
  return l?.status === 'gravada' || l?.gravada_em != null;
}

export interface CredencialAtiva {
  idDevice: number;
  idNoAparelho: string;
  idVisita: number;
  status: StatusCredencialFacial;
  /** Houve 'gravada' (é nosso no aparelho): só então pode ser removido de lá. */
  nossa: boolean;
  /** `erro` da linha mais recente do par (I1: distinguir falha de transporte de recusa). */
  erro?: string | null;
}

export interface EstadoIdNoDevice {
  status: StatusCredencialFacial;
  idPessoa: number;
  idVisita: number;
  nossa: boolean;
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
      select: { id: true, status: true, gravada_em: true },
    });
    const gravadaEm = d.status === 'gravada' && !viva?.gravada_em ? { gravada_em: new Date() } : {};
    if (viva) {
      await this.prisma.facial_Credenciais.update({
        where: { id: viva.id },
        data: { status: d.status, erro, ...gravadaEm, ...(d.status === 'removida' ? { removido_em: new Date() } : {}) },
      });
      return;
    }
    await this.prisma.facial_Credenciais.create({
      data: {
        // M1: mesmo relógio (o da API) de removido_em/gravada_em e da hora do enfileiramento que o
        // `confirmarGravacaoAtrasada` e o `resolver` comparam — não o default do banco.
        criado_em: new Date(),
        id_condominio: d.idCondominio,
        id_device: d.idDevice,
        id_pessoa: d.idPessoa,
        id_visita: d.idVisita,
        id_no_aparelho: d.idNoAparelho,
        status: d.status,
        erro,
        ...gravadaEm,
        ...(d.status === 'removida' ? { removido_em: new Date() } : {}),
      },
    });
  }

  /**
   * Credenciais da pessoa que podem estar no aparelho ('gravada' ou 'erro'), em todos os terminais —
   * uma por (terminal, ID). `nossa`: alguma linha DESTA pessoa para o par passou por 'gravada' (só
   * então o ID sai do aparelho por ela; a de outra pessoa com o mesmo ID não autoriza).
   * `idCondominio`: só as linhas desse condomínio (leitura da ficha de diagnóstico).
   */
  async ativasDaPessoa(idPessoa: number, idCondominio?: number): Promise<CredencialAtiva[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_pessoa: idPessoa, status: { in: STATUS_NO_APARELHO }, ...(idCondominio ? { id_condominio: idCondominio } : {}) },
      select: { id_device: true, id_no_aparelho: true, id_visita: true, status: true, gravada_em: true, erro: true },
      orderBy: { id: 'asc' },
    });
    const porChave = new Map<string, CredencialAtiva>();
    for (const l of linhas ?? []) {
      const chave = `${l.id_device}|${l.id_no_aparelho}`;
      const atual = porChave.get(chave);
      if (atual) {
        if (linhaNossa(l)) atual.nossa = true;
        if (l.status === 'gravada') atual.status = 'gravada';
        atual.erro = l.erro ?? null;
        continue;
      }
      porChave.set(chave, {
        idDevice: Number(l.id_device),
        idNoAparelho: String(l.id_no_aparelho),
        idVisita: Number(l.id_visita),
        status: l.status,
        nossa: linhaNossa(l),
        erro: l.erro ?? null,
      });
    }
    return [...porChave.values()];
  }

  /** (terminal|ID) em que a pessoa teve o ID recusado por conflito: nada mais vai com esse ID para lá. */
  async conflitosDaPessoa(idPessoa: number, idCondominio?: number): Promise<Set<string>> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_pessoa: idPessoa, status: 'conflito', ...(idCondominio ? { id_condominio: idCondominio } : {}) },
      select: { id_device: true, id_no_aparelho: true },
    });
    return new Set((linhas ?? []).map((l) => `${l.id_device}|${l.id_no_aparelho}`));
  }

  /**
   * Visitas ANTERIORES que tiveram linha (qualquer status menos conflito) com este ID neste terminal —
   * os cartões (QR) delas podem ter ficado no aparelho (ruling 9). Fica de fora a visita que ainda tem
   * credencial 'gravada' com este ID aqui: o QR dela vale e não pode ser derrubado.
   */
  async visitasAnterioresDoIdNoDevice(idDevice: number, idNoAparelho: string, idVisitaAtual: number): Promise<number[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: idDevice, id_no_aparelho: idNoAparelho },
      select: { id_visita: true, status: true },
    });
    const ativas = new Set<number>();
    const anteriores = new Set<number>();
    for (const l of linhas ?? []) {
      const v = Number(l.id_visita);
      if (l.status === 'gravada') ativas.add(v);
      if (l.status !== 'conflito' && v !== Number(idVisitaAtual)) anteriores.add(v);
    }
    return [...anteriores].filter((v) => !ativas.has(v)).sort((a, b) => a - b);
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

  /** IDs NOSSOS que podem estar num terminal (limpeza do terminal inteiro). 'erro' nunca gravada fica de fora. */
  async idsNoDevice(idDevice: number): Promise<string[]> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: idDevice, status: { in: STATUS_NO_APARELHO } },
      select: { id_no_aparelho: true, status: true, gravada_em: true },
    });
    return [...new Set((linhas ?? []).filter(linhaNossa).map((l) => String(l.id_no_aparelho)))];
  }

  /**
   * Estado de cada ID que já registramos neste aparelho — a varredura de fantasmas decide por ele:
   * ativo ('gravada'/'erro') fica, removido e `nossa` sai, removido sem nunca ter gravado / conflito /
   * ausente é alheio. Havendo linha ativa para o ID, ela vale (o mesmo PIN pode ter linhas de visitas
   * diferentes); entre as ativas, a gravada (nossa) prevalece sobre a 'erro' nunca confirmada.
   */
  async estadoPorIdNoDevice(idDevice: number): Promise<Map<string, EstadoIdNoDevice>> {
    const linhas: any[] = await this.prisma.facial_Credenciais.findMany({
      where: { id_device: idDevice },
      select: { id: true, id_no_aparelho: true, status: true, id_pessoa: true, id_visita: true, gravada_em: true },
      orderBy: { id: 'asc' },
    });
    const m = new Map<string, EstadoIdNoDevice>();
    for (const l of linhas ?? []) {
      const chave = String(l.id_no_aparelho);
      const atual = m.get(chave);
      const ativaAtual = !!atual && STATUS_NO_APARELHO.includes(atual.status);
      if (ativaAtual && !STATUS_NO_APARELHO.includes(l.status)) continue;
      if (ativaAtual && atual!.nossa && !linhaNossa(l)) continue;
      m.set(chave, { status: l.status, idPessoa: Number(l.id_pessoa), idVisita: Number(l.id_visita), nossa: linhaNossa(l) });
    }
    return m;
  }

  /** Linhas ativas ('gravada'/'erro') do terminal — o A6 das marcas cuja listagem não traz os numéricos. */
  async ativasDoDevice(idDevice: number): Promise<{ id: string; idPessoa: number; idVisita: number; nossa: boolean }[]> {
    const m = await this.estadoPorIdNoDevice(idDevice);
    return [...m.entries()]
      .filter(([, e]) => STATUS_NO_APARELHO.includes(e.status))
      .map(([id, e]) => ({ id, idPessoa: e.idPessoa, idVisita: e.idVisita, nossa: e.nossa }));
  }

  /**
   * As linhas ativas DESTA pessoa para o par viram 'removida' (o ID saiu do aparelho, ou a tentativa
   * nunca gravada foi encerrada). A linha de outra pessoa que reusou o PIN não é tocada.
   */
  async marcarRemovida(idDevice: number, idNoAparelho: string, idPessoa: number): Promise<void> {
    await this.prisma.facial_Credenciais.updateMany({
      where: {
        id_device: idDevice,
        id_no_aparelho: idNoAparelho,
        id_pessoa: Number(idPessoa),
        status: { in: STATUS_NO_APARELHO },
      },
      data: { status: 'removida', removido_em: new Date() },
    });
  }

  /**
   * Ruling 13: o agente confirmou a gravação deste (aparelho, PIN) depois do prazo. A linha mais
   * recente do par vira nossa ('gravada' + `gravada_em`) — quer tenha ficado 'erro', tenha sido
   * encerrada no banco ('removida' sem nunca gravar) ou tenha virado um falso 'conflito' no reenvio.
   * Linha criada DEPOIS do comando (o PIN foi para outra visita) não é dele: nada muda (falha fechado).
   */
  async confirmarGravacaoAtrasada(
    idDevice: number,
    idNoAparelho: string,
    enfileiradoEm: Date,
    cartao?: 'gravado' | 'nao_gravado',
  ): Promise<{ idPessoa: number; idVisita: number; eraConflito: boolean } | null> {
    const l: any = await this.prisma.facial_Credenciais.findFirst({
      where: { id_device: idDevice, id_no_aparelho: idNoAparelho },
      orderBy: { id: 'desc' },
      select: { id: true, status: true, gravada_em: true, criado_em: true, id_pessoa: true, id_visita: true },
    });
    if (!l || linhaNossa(l)) return null;
    if (!['erro', 'removida', 'conflito'].includes(l.status)) return null;
    const criado = l.criado_em ? new Date(l.criado_em).getTime() : NaN;
    const comando = enfileiradoEm instanceof Date ? enfileiradoEm.getTime() : NaN;
    // Folga para o relógio do banco (a linha 'erro' é gravada logo antes de enfileirar).
    if (!Number.isFinite(criado) || !Number.isFinite(comando) || criado > comando + FOLGA_RELOGIO_MS) return null;
    const antes = { idPessoa: Number(l.id_pessoa), idVisita: Number(l.id_visita), eraConflito: l.status === 'conflito' };
    await this.prisma.facial_Credenciais.update({
      where: { id: l.id },
      data: {
        status: 'gravada',
        gravada_em: new Date(),
        removido_em: null,
        erro: cartao === 'nao_gravado' ? MARCA_QR_NAO_GRAVADO : null,
      },
    });
    return antes;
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
