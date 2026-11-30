import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

const MARCA = 'Prestare';
/** Título de quando a rota não declara um (e o do index.html antes de navegar). */
const TITULO_PADRAO = 'Console da portaria | Prestare Gestão';

/**
 * `document.title` por rota: "Visitantes · Prestare". A aba do navegador deixa de dizer sempre o mesmo texto,
 * o que ajuda o porteiro com várias abas e o histórico de navegação. Rotas que já trazem a marca no próprio
 * título (a Central: "Prestare Central") ficam como estão.
 */
@Injectable({ providedIn: 'root' })
export class TituloPaginaStrategy extends TitleStrategy {
  private readonly title = inject(Title);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const titulo = this.buildTitle(snapshot);
    if (!titulo) {
      this.title.setTitle(TITULO_PADRAO);
      return;
    }
    this.title.setTitle(titulo.startsWith(MARCA) ? titulo : `${titulo} · ${MARCA}`);
  }
}
