import { capacidadeCredencial } from './credencial-facial.util';

const TEXTO_LEITOR = 'Digite no leitor do portão.';
const TEXTO_QR = ' Ou mostre o QR do passe para a câmera do facial.';

export interface DeviceInstrucao {
  nome: string | null;
  tipo: string | null;
  fabricante: string | null;
  qr_no_facial?: string | null;
}

/**
 * Instrução ao visitante de como usar o PIN: uma frase por portão facial que
 * aceita senha; sem facial com senha (ou só leitor) volta ao texto de hoje.
 * `temPasse` acrescenta o QR do passe quando algum facial o lê. Não registrar o resultado em log (contém o PIN).
 */
export function instrucaoPin(devices: DeviceInstrucao[], pin: string, temPasse: boolean): string {
  const frases: string[] = [];
  const vistos = new Set<string>();
  let algumQr = false;
  for (const d of devices) {
    const cap = capacidadeCredencial(d);
    if (cap.qr) algumQr = true;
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

/** Terminais ativos do condomínio que importam para a instrução (facial e leitor de QR). */
export async function devicesParaInstrucao(
  prisma: { facial_Devices: { findMany: (args: any) => Promise<DeviceInstrucao[]> } },
  idCondominio: number,
): Promise<DeviceInstrucao[]> {
  try {
    return await prisma.facial_Devices.findMany({
      where: { id_condominio: Number(idCondominio), ativo: 1, tipo: { in: ['facial', 'qrcode_reader'] } },
      select: { nome: true, tipo: true, fabricante: true, qr_no_facial: true },
      orderBy: { id: 'asc' },
    });
  } catch {
    // A instrução é só ajuda: sem ela o app mantém o texto de hoje.
    return [];
  }
}

/** Instrução do PIN do condomínio, ou null quando não há PIN. */
export async function instrucaoPinDoCondominio(
  prisma: Parameters<typeof devicesParaInstrucao>[0],
  idCondominio: number | null | undefined,
  pin: string | null | undefined,
  temPasse: boolean,
): Promise<string | null> {
  if (!pin || !idCondominio) return null;
  return instrucaoPin(await devicesParaInstrucao(prisma, idCondominio), pin, temPasse);
}
