import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ThemeService } from '../shared/theme.service';

/** Rota curinga: endereço que não existe. Em vez de tela em branco, diz o que houve e leva ao Dashboard. */
@Component({
  selector: 'app-nao-encontrado-page',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="fixed inset-0 overflow-y-auto app-bg font-sans flex items-center justify-center px-4 py-10">
      <section class="ps-panel w-full max-w-[420px] p-8 text-center space-y-4" aria-labelledby="titulo-404">
        <div class="ps-brand justify-center">
          <img [src]="tema.isLight() ? '/prestare-marca-preta.svg' : '/prestare-marca-branca.svg'" alt="Prestare" />
          <div class="ps-brand-wm">PRESTARE <span>GESTÃO</span></div>
        </div>
        <h1 id="titulo-404" class="ps-h1">Página não encontrada</h1>
        <p class="text-sm" style="color: var(--ink-muted)">
          O endereço que você abriu não existe ou foi trocado. Volte ao início para continuar.
        </p>
        <a routerLink="/dashboard" class="ps-btn ps-btn-lg w-full">Ir para o Dashboard</a>
      </section>
    </div>
  `,
})
export class NaoEncontradoPageComponent {
  readonly tema = inject(ThemeService);
}
