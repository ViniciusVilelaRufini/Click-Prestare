/**
 * Roteiros do tutorial em tempo real ("passo a passo") da Ajuda do console.
 *
 * Cada passo aponta para um elemento da tela por `data-guia="<ancora>"` e diz o que esperar do porteiro:
 * - `clique`: avança quando ele clica no elemento (ou em algo dentro dele);
 * - `rota`: avança quando ele chega na tela `rota` (pelo menu ou por outro caminho);
 * - `preencher`: avança quando ele digita/escolhe algo no campo (com uma pequena pausa);
 * - `nada`: passo final só informativo (o guia nunca clica nem salva por ele) — mostra "Concluir".
 *
 * `rota` em passos que não são `rota` serve para o "Não achei": leva o porteiro à tela certa.
 * O catálogo (id, título, quando usar) é espelhado na API em `apps/api/src/app/suporte-ia/roteiros.ts`;
 * um teste garante que os ids batem e que toda âncora existe em algum template.
 */
export type EsperaGuia = 'clique' | 'rota' | 'preencher' | 'nada';

export interface PassoGuia {
  ancora: string;
  rota?: string;
  texto: string;
  espera: EsperaGuia;
}

export interface RoteiroGuia {
  id: string;
  titulo: string;
  /** Nome da tela no menu, para o aviso "Abra a tela X pelo menu". */
  tela: string;
  passos: PassoGuia[];
}

/** Final dos passos que podem não existir (ex.: sem documento): o porteiro pode pular. */
export const PULAR = 'Se não tiver, clique em "Pular passo".';
