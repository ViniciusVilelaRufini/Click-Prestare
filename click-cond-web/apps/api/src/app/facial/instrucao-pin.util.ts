import { SEM_CREDENCIAL, agenteDeclaraCredencial, capacidadeCredencial } from './credencial-facial.util';
import { MARCA_QR_NAO_GRAVADO, idsAlheiosDoDevice } from './credenciais-facial.repo';

const TEXTO_LEITOR = 'Digite no leitor do portão.';
const TEXTO_QR = ' Ou mostre o QR do passe para a câmera do facial.';

export interface DeviceInstrucao {
  id?: number;
  nome: string | null;
  tipo: string | null;
  fabricante: string | null;
  qr_no_facial?: string | null;
  /** Inventário de IDs alheios do aparelho: PIN aqui não vai para aquele portão. */
  ids_alheios?: string | null;
  /** 'entrada' | 'saida' | 'auto' | null (null = auto). */
  sentido?: string | null;
  /**
   * C1: o Agente Local do condomínio declarou `credencial_facial`. Só `true` deixa o facial ser
   * citado (false = agente antigo; null/ausente = não se sabe).
   */
  agente_credencial?: boolean | null;
  /**
   * Categorias que as regras ativas do terminal permitem. `null`/ausente = sem regra ativa (terminal
   * liberado); `[]` = nenhuma (inclusive quando as regras não puderam ser lidas: falha fechado).
   */
  categorias?: string[] | null;
}

/**
 * Como está a credencial DA VISITA num portão (Facial_Credenciais): em conflito (o PIN não foi
 * gravado ali, ruling 4) ou com o QR não gravado (a senha vale, o QR não, ruling 5).
 */
export interface EstadoCredencialNoPortao {
  /** Status da linha mais recente do PIN atual da visita neste terminal. */
  status?: 'gravada' | 'erro' | 'conflito' | 'removida' | string;
  conflito?: boolean;
  qrNaoGravado?: boolean;
}

/** A linha diz que a credencial está (ou pode estar) no aparelho ou foi recusada por conflito. */
const VIVA = (e: EstadoCredencialNoPortao | undefined) => !!e && (e.conflito || (!!e.status && e.status !== 'removida'));

/**
 * Instrução ao visitante de como usar o PIN: uma frase por portão facial onde a credencial DAQUELA
 * visita vale; sem nenhum, volta ao texto de hoje. `temPasse` acrescenta o QR do passe quando algum
 * desses portões tem o QR gravado/a gravar.
 *
 * I3 — quais portões:
 * - a visita já tem linhas em Facial_Credenciais (`estado` com alguma linha viva): só os portões em
 *   que a credencial está 'gravada' (nunca o de linha 'erro' não confirmada, nem o de conflito, nem o
 *   que ainda não tem linha); o QR só onde ele também foi gravado;
 * - sem linhas ainda (recém-criada): os portões para onde ela SERÁ enviada — facial com senha, de
 *   entrada ou auto (o de saída não serve para entrar) e cuja regra ativa permite a `categoria`.
 * C1: em qualquer caso, só se o Agente Local declarou `credencial_facial` (`agente_credencial`).
 * Não registrar o resultado em log (contém o PIN).
 */
export function instrucaoPin(
  devices: DeviceInstrucao[],
  pin: string,
  temPasse: boolean,
  estado?: Map<number, EstadoCredencialNoPortao>,
  categoria: 'visitante' | 'prestador' = 'visitante',
): string {
  const frases: string[] = [];
  const vistos = new Set<string>();
  let algumQr = false;
  const comLinhas = !!estado && [...estado.values()].some(VIVA);
  for (const d of devices) {
    const cap = d.tipo === 'facial' && d.agente_credencial !== true ? SEM_CREDENCIAL : capacidadeCredencial(d);
    if (!cap.senha) continue;
    const e = d.id != null ? estado?.get(d.id) : undefined;
    // PIN em conflito neste portão (ou ID alheio conhecido): o visitante não tem credencial aqui.
    if (e?.conflito || e?.status === 'conflito' || idsAlheiosDoDevice(d).has(pin)) continue;
    if (comLinhas) {
      if (e?.status !== 'gravada') continue;
    } else {
      if (d.sentido === 'saida') continue;
      if (Array.isArray(d.categorias) && !d.categorias.includes(categoria)) continue;
    }
    if (cap.qr && !e?.qrNaoGravado) algumQr = true;
    const portao = (d.nome ?? '').trim() || 'portão';
    if (vistos.has(portao)) continue;
    vistos.add(portao);
    frases.push(
      cap.senha === 'id_e_senha'
        ? `No facial do ${portao}, toque em Senha, digite ${pin} no ID e de novo ${pin} na senha.`
        : `No facial do ${portao}, toque no teclado e digite ${pin}.`,
    );
  }
  if (!frases.length) return TEXTO_LEITOR;
  return frases.join(' ') + (temPasse && algumQr ? TEXTO_QR : '');
}

type PrismaInstrucao = {
  facial_Devices: { findMany: (args: any) => Promise<DeviceInstrucao[]> };
  facial_Credenciais?: { findMany: (args: any) => Promise<any[]> };
  regras_Acesso?: { findMany: (args: any) => Promise<any[]> };
  visitas?: { findUnique: (args: any) => Promise<any> };
  estado_Compartilhado?: any;
  isConnected?: boolean;
};

/**
 * Categorias permitidas por terminal pelas regras ativas do condomínio (mesma regra de
 * `FacialService.categoriasPermitidasNoDispositivo`): terminal sem regra ativa = liberado (null).
 * Falha na leitura = undefined para todos (não se sabe: falha fechado na instrução).
 */
async function categoriasPorTerminal(
  prisma: PrismaInstrucao,
  idCondominio: number,
): Promise<Map<number, Set<string>> | undefined> {
  if (!prisma.regras_Acesso) return new Map();
  try {
    const regras = await prisma.regras_Acesso.findMany({
      where: { id_condominio: Number(idCondominio), ativo: 1 },
      select: {
        permitir_morador: true,
        permitir_visitante: true,
        permitir_prestador: true,
        permitir_funcionario: true,
        dispositivos: { select: { id_dispositivo: true } },
      },
    });
    const m = new Map<number, Set<string>>();
    for (const r of regras ?? []) {
      for (const d of r.dispositivos ?? []) {
        const id = Number(d.id_dispositivo);
        let set = m.get(id);
        if (!set) m.set(id, (set = new Set()));
        if (r.permitir_morador === 1) set.add('morador');
        if (r.permitir_visitante === 1) set.add('visitante');
        if (r.permitir_prestador === 1) set.add('prestador');
        if (r.permitir_funcionario === 1) set.add('funcionario');
      }
    }
    return m;
  } catch {
    return undefined;
  }
}

/** Terminais ativos do condomínio que importam para a instrução (facial e leitor de QR). */
export async function devicesParaInstrucao(prisma: PrismaInstrucao, idCondominio: number): Promise<DeviceInstrucao[]> {
  let devices: DeviceInstrucao[];
  try {
    devices = await prisma.facial_Devices.findMany({
      where: { id_condominio: Number(idCondominio), ativo: 1, tipo: { in: ['facial', 'qrcode_reader'] } },
      select: { id: true, nome: true, tipo: true, fabricante: true, qr_no_facial: true, ids_alheios: true, sentido: true },
      orderBy: { id: 'asc' },
    });
  } catch {
    // A instrução é só ajuda: sem ela o app mantém o texto de hoje.
    return [];
  }
  if (!devices?.length) return [];
  // C1: o que o Agente Local do condomínio declarou (uma leitura) e as regras de categoria (I3).
  const agente = await agenteDeclaraCredencial(prisma as any, Number(idCondominio));
  const categorias = await categoriasPorTerminal(prisma, idCondominio);
  return devices.map((d) => ({
    ...d,
    agente_credencial: agente,
    categorias: categorias === undefined ? [] : d.id != null && categorias.has(Number(d.id)) ? [...categorias.get(Number(d.id))!] : null,
  }));
}

/**
 * Estado da credencial de cada visita por portão: a linha mais recente do PIN ATUAL da visita em
 * cada terminal. Falha na leitura = sem estado (cada portão com a frase padrão dele).
 */
export async function estadoCredencialDasVisitas(
  prisma: PrismaInstrucao,
  visitas: { id: number; pin: string }[],
): Promise<Map<number, Map<number, EstadoCredencialNoPortao>>> {
  const out = new Map<number, Map<number, EstadoCredencialNoPortao>>();
  const pinDa = new Map(visitas.map((v) => [Number(v.id), String(v.pin)]));
  if (!pinDa.size || !prisma.facial_Credenciais) return out;
  let linhas: any[];
  try {
    linhas = await prisma.facial_Credenciais.findMany({
      where: { id_visita: { in: [...pinDa.keys()] } },
      select: { id: true, id_visita: true, id_device: true, id_no_aparelho: true, status: true, erro: true },
      orderBy: { id: 'asc' },
    });
  } catch {
    return out;
  }
  for (const l of [...(linhas ?? [])].sort((a, b) => Number(a.id) - Number(b.id))) {
    const idVisita = Number(l.id_visita);
    if (pinDa.get(idVisita) !== String(l.id_no_aparelho)) continue;
    let porDevice = out.get(idVisita);
    if (!porDevice) out.set(idVisita, (porDevice = new Map()));
    porDevice.set(
      Number(l.id_device),
      l.status === 'conflito'
        ? { status: 'conflito', conflito: true }
        : l.status === 'gravada' && l.erro === MARCA_QR_NAO_GRAVADO
          ? { status: 'gravada', qrNaoGravado: true }
          : { status: String(l.status) },
    );
  }
  return out;
}

/** Instrução do PIN do condomínio, ou null quando não há PIN. Com `idVisita`, pelo estado da visita. */
export async function instrucaoPinDoCondominio(
  prisma: PrismaInstrucao,
  idCondominio: number | null | undefined,
  pin: string | null | undefined,
  temPasse: boolean,
  idVisita?: number | null,
): Promise<string | null> {
  if (!pin || !idCondominio) return null;
  const estado = idVisita
    ? (await estadoCredencialDasVisitas(prisma, [{ id: Number(idVisita), pin }])).get(Number(idVisita))
    : undefined;
  // I3: a categoria da visita decide os portões onde ela será enviada (prestador × visitante).
  let categoria: 'visitante' | 'prestador' = 'visitante';
  if (idVisita && prisma.visitas?.findUnique) {
    try {
      const v = await prisma.visitas.findUnique({ where: { id: Number(idVisita) }, select: { is_prestador: true } });
      if (v?.is_prestador === 1) categoria = 'prestador';
    } catch {
      // sem a categoria: a de visitante (a mais comum)
    }
  }
  return instrucaoPin(await devicesParaInstrucao(prisma, idCondominio), pin, temPasse, estado, categoria);
}
