import { capacidadeCredencial } from './credencial-facial.util';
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
}

/**
 * Como está a credencial DA VISITA num portão (Facial_Credenciais): em conflito (o PIN não foi
 * gravado ali, ruling 4) ou com o QR não gravado (a senha vale, o QR não, ruling 5).
 */
export interface EstadoCredencialNoPortao {
  conflito?: boolean;
  qrNaoGravado?: boolean;
}

/**
 * Instrução ao visitante de como usar o PIN: uma frase por portão facial que
 * aceita senha; sem facial com senha (ou só leitor) volta ao texto de hoje.
 * `temPasse` acrescenta o QR do passe quando algum facial o lê. `estado` (por id do
 * terminal, da visita) tira a frase do portão em conflito e não conta o QR do portão
 * onde o cartão não foi gravado. Não registrar o resultado em log (contém o PIN).
 */
export function instrucaoPin(
  devices: DeviceInstrucao[],
  pin: string,
  temPasse: boolean,
  estado?: Map<number, EstadoCredencialNoPortao>,
): string {
  const frases: string[] = [];
  const vistos = new Set<string>();
  let algumQr = false;
  for (const d of devices) {
    const cap = capacidadeCredencial(d);
    const e = d.id != null ? estado?.get(d.id) : undefined;
    // PIN em conflito neste portão (ou ID alheio conhecido): o visitante não tem credencial aqui.
    if (cap.senha && (e?.conflito || idsAlheiosDoDevice(d).has(pin))) continue;
    if (cap.qr && !e?.qrNaoGravado) algumQr = true;
    if (!cap.senha) continue;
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
};

/** Terminais ativos do condomínio que importam para a instrução (facial e leitor de QR). */
export async function devicesParaInstrucao(prisma: PrismaInstrucao, idCondominio: number): Promise<DeviceInstrucao[]> {
  try {
    return await prisma.facial_Devices.findMany({
      where: { id_condominio: Number(idCondominio), ativo: 1, tipo: { in: ['facial', 'qrcode_reader'] } },
      select: { id: true, nome: true, tipo: true, fabricante: true, qr_no_facial: true, ids_alheios: true },
      orderBy: { id: 'asc' },
    });
  } catch {
    // A instrução é só ajuda: sem ela o app mantém o texto de hoje.
    return [];
  }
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
        ? { conflito: true }
        : l.status === 'gravada' && l.erro === MARCA_QR_NAO_GRAVADO
          ? { qrNaoGravado: true }
          : {},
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
  return instrucaoPin(await devicesParaInstrucao(prisma, idCondominio), pin, temPasse, estado);
}
