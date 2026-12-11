/**
 * Decisão do dono 4 (prof-2 P5): o fallback "aciona tudo" do leitor (tag/QR/LPR) sem
 * caminho e sem regra só vale quando não há ambiguidade — exatamente UMA abertura ativa
 * no condomínio. Com mais de uma, falha FECHADO: não aciona nada, registra "leitor sem
 * configuração" e avisa console + plantão (no máximo 1 vez por hora por leitor).
 * Antes, uma placa lida na garagem abria também a porta de pedestres.
 */
export const JANELA_AVISO_LEITOR_SEM_CONFIGURACAO_MS = 60 * 60 * 1000;

export function aberturasDoFallback<T>(aberturasAtivas: T[]): { acionar: T[]; semConfiguracao: boolean } {
  if (aberturasAtivas.length <= 1) return { acionar: aberturasAtivas, semConfiguracao: false };
  return { acionar: [], semConfiguracao: true };
}

export function chaveAvisoLeitorSemConfiguracao(idLeitor: number): string {
  return `leitor-sem-configuracao:${idLeitor}`;
}
