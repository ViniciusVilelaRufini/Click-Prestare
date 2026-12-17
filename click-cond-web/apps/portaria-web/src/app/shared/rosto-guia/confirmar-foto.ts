import { DicaRosto, TEXTO_CONFIRMAR_FOTO } from './dica-rosto';

/**
 * Foto boa (ou sem detector: dica null) segue direto. Foto não-boa pergunta
 * se é para usar mesmo assim — o botão nunca fica desabilitado pela dica.
 */
export function confirmarUsoDaFoto(
  dica: DicaRosto | null,
  confirmar: (t: string) => boolean = (t) => window.confirm(t),
): boolean {
  if (dica === null || dica === 'boa') return true;
  return confirmar(TEXTO_CONFIRMAR_FOTO);
}
