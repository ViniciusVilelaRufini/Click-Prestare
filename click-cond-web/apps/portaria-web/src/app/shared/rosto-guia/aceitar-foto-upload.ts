import { confirmarUsoDaFoto } from './confirmar-foto';
import { dicaDaImagem } from './detector-rosto';
import { DicaRosto } from './dica-rosto';

/**
 * Upload de foto de rosto: analisa no navegador e, se a foto não for boa,
 * pergunta se é para usar mesmo assim. Detector indisponível → aceita direto.
 */
export async function aceitarFotoDeUpload(
  dataUrl: string,
  analisar: (d: string) => Promise<DicaRosto | null> = dicaDaImagem,
  confirmar?: (t: string) => boolean,
): Promise<boolean> {
  return confirmarUsoDaFoto(await analisar(dataUrl), confirmar);
}
