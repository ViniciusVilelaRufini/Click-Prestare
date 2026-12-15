export interface RoteiroSuporte {
  id: string;
  titulo: string;
  quandoUsar: string;
  /** Tela que o porteiro não vê no menu (só o síndico): a IA não oferece o passo a passo ao porteiro. */
  soSindico?: boolean;
}
