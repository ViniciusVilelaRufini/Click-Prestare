import { Logger } from '@nestjs/common';
import { LADO_MAX_RECORTE, RostoParaRecorte, caixaDeFracao, caixaDoRecorte, fatorClarear } from '../interfone/foto-rosto';

/**
 * Limites de foto dos terminais faciais Intelbras/Dahua: acima disso o
 * AccessFace.cgi responde "Bad Request" e o rosto nunca é cadastrado.
 * Margem de ~5 KB abaixo dos 100 KB do fabricante.
 */
export const LIMITE_FOTO_TERMINAL = { largura: 600, altura: 1200, bytes: 95 * 1024 };

const logger = new Logger('FotoTerminal');

type Sharp = typeof import('sharp');
let sharpCarregado: Sharp | null | undefined;

async function carregarSharp(): Promise<Sharp | null> {
  if (sharpCarregado !== undefined) return sharpCarregado;
  try {
    const mod: any = await import('sharp');
    sharpCarregado = (mod.default ?? mod) as Sharp;
  } catch (err) {
    // Sem a lib (pacote de deploy desatualizado): segue com a foto original,
    // que é exatamente o comportamento anterior — não piora nada.
    logger.warn(`sharp indisponível; fotos vão sem redimensionar: ${(err as Error)?.message ?? err}`);
    sharpCarregado = null;
  }
  return sharpCarregado;
}

/** Qualidades JPEG tentadas, em ordem, até a foto caber em LIMITE_FOTO_TERMINAL.bytes. */
const QUALIDADES_JPEG = [85, 75, 65, 55, 45, 35];

/**
 * Cópia recortada no rosto (Entrega A, 17/12): até 600 × 800 (o lado maior do recorte do
 * interfone), dentro do LIMITE_FOTO_TERMINAL.
 */
export const LIMITE_RECORTE_TERMINAL = { largura: 600, altura: LADO_MAX_RECORTE };
/** Recorte que cobre ao menos esta fração da largura e da altura é pulado (foto já recortada, ex.: do interfone). */
export const RECORTE_PULA_SE_COBRE = 0.9;
/**
 * Piso do recorte, em pixels da imagem endireitada: região menor que isto (rosto pequeno numa foto pequena)
 * ampliada daria uma foto borrada no terminal; o `extract` é pulado e a foto segue inteira (clareada, se for o caso).
 */
export const RECORTE_MIN_PX = { largura: 240, altura: 300 };

/** Caixa utilizável: quatro números finitos, dentro de [0, 1], com largura e altura > 0. */
function rostoValido(r: RostoParaRecorte | null | undefined): r is RostoParaRecorte {
  if (!r) return false;
  const dentro = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  return dentro(r.esq) && dentro(r.topo) && dentro(r.larg) && dentro(r.alt) && r.larg > 0 && r.alt > 0;
}

/** JPEG na maior qualidade da lista que cabe no limite de bytes (ou a menor, se nenhuma couber). */
async function jpegNoLimite(img: import('sharp').Sharp, original: Buffer): Promise<Buffer> {
  let saida: Buffer = original;
  for (const quality of QUALIDADES_JPEG) {
    saida = await img.clone().jpeg({ quality, mozjpeg: true }).toBuffer();
    if (saida.length <= LIMITE_FOTO_TERMINAL.bytes) break;
  }
  return saida;
}

/**
 * Deixa a foto (base64, sem prefixo data:) dentro do que o terminal aceita:
 * JPEG, até 600x1200 mantendo a proporção, e abaixo do limite de bytes.
 * Foto que já cabe volta intacta; conteúdo que não é imagem volta como veio.
 *
 * Com `rosto` (caixa do cache `fotos_avaliacao`, frações da imagem endireitada pelo EXIF), a cópia
 * sai recortada no rosto (`caixaDoRecorte`, até 600 × 800) e, se escura, clareada de leve
 * (`fatorClarear`). Recorte que cobre ≥ 90 % da largura e da altura (foto já recortada) ou menor que
 * RECORTE_MIN_PX é pulado.
 * Qualquer erro, ou caixa inválida, cai no caminho sem rosto. Nunca lança.
 */
export async function normalizarFotoParaTerminal(base64: string, rosto?: RostoParaRecorte | null): Promise<string> {
  const sharp = await carregarSharp();
  if (!sharp || !base64) return base64;

  const original = Buffer.from(base64, 'base64');
  let meta;
  try {
    meta = await sharp(original).metadata();
  } catch {
    return base64;
  }

  if (rostoValido(rosto)) {
    try {
      const giraLados = (meta.orientation ?? 1) >= 5;
      const largura = (giraLados ? meta.height : meta.width) ?? 0;
      const altura = (giraLados ? meta.width : meta.height) ?? 0;
      if (largura > 0 && altura > 0) {
        const regiao = caixaDoRecorte(caixaDeFracao(rosto, largura, altura), largura, altura);
        const cobreQuaseTudo =
          regiao.width >= RECORTE_PULA_SE_COBRE * largura && regiao.height >= RECORTE_PULA_SE_COBRE * altura;
        const pequenoDemais = regiao.width < RECORTE_MIN_PX.largura || regiao.height < RECORTE_MIN_PX.altura;
        const pula = cobreQuaseTudo || pequenoDemais;
        const fator = fatorClarear(rosto.brilho);
        if (!pula || fator !== 1) {
          let img = sharp(original).rotate();
          if (!pula) img = img.extract(regiao);
          if (fator > 1) img = img.modulate({ brightness: fator });
          img = img.resize({
            width: LIMITE_RECORTE_TERMINAL.largura,
            height: LIMITE_RECORTE_TERMINAL.altura,
            fit: 'inside',
            withoutEnlargement: true,
          });
          return (await jpegNoLimite(img, original)).toString('base64');
        }
      }
    } catch (err) {
      logger.warn(`Falha ao recortar a foto para o terminal; segue sem recorte: ${(err as Error)?.message ?? err}`);
    }
  }

  const cabe =
    meta.format === 'jpeg' &&
    (meta.width ?? 0) <= LIMITE_FOTO_TERMINAL.largura &&
    (meta.height ?? 0) <= LIMITE_FOTO_TERMINAL.altura &&
    original.length <= LIMITE_FOTO_TERMINAL.bytes;
  if (cabe) return base64;

  try {
    const redimensionada = sharp(original)
      .rotate() // respeita a orientação EXIF da câmera do celular
      .resize({
        width: LIMITE_FOTO_TERMINAL.largura,
        height: LIMITE_FOTO_TERMINAL.altura,
        fit: 'inside',
        withoutEnlargement: true,
      });
    return (await jpegNoLimite(redimensionada, original)).toString('base64');
  } catch (err) {
    logger.warn(`Falha ao redimensionar foto para o terminal: ${(err as Error)?.message ?? err}`);
    return base64;
  }
}
