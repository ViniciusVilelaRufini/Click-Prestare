import { Component, effect, inject, OnDestroy, signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { AbasConsoleService } from '../core/abas-console.service';
import { VersaoNovaService } from '../core/versao-nova.service';

/**
 * Faixas do console: "Nova versão disponível" e "O console está aberto em outra aba". Fica no App (fora do
 * shell) para valer também na Central e nas telas cheias.
 */
@Component({
  selector: 'app-avisos-console',
  standalone: true,
  template: `
    @if (versao.disponivel()) {
      <div class="fixed top-0 inset-x-0 z-[140] flex items-center justify-center gap-3 px-4 py-2 text-sm border-b"
           style="background: var(--bg-100); border-color: var(--line-200); color: var(--ink)" role="status">
        <span>Nova versão disponível</span>
        <span aria-hidden="true">&mdash;</span>
        <button type="button" class="ps-btn ps-btn-sm" (click)="versao.recarregar()">Recarregar</button>
      </div>
    }
    @if (abas.outraAba() && auth.isLoggedIn() && !abaDispensada()) {
      <div class="fixed bottom-3 left-1/2 -translate-x-1/2 z-[140] flex items-center gap-3 px-4 py-2 text-sm border"
           style="background: var(--bg-100); border-color: var(--line-200); color: var(--ink)" role="status">
        <span class="ps-dot ps-dot-warn"></span>
        <span>O console está aberto em outra aba</span>
        <button type="button" class="ps-ibtn" aria-label="Fechar aviso" (click)="abaDispensada.set(true)">&times;</button>
      </div>
    }
  `,
})
export class AvisosConsoleComponent implements OnDestroy {
  protected readonly auth = inject(AuthService);
  protected readonly abas = inject(AbasConsoleService);
  protected readonly versao = inject(VersaoNovaService);
  protected readonly abaDispensada = signal(false);

  // Abas e conferência de versão só com sessão aberta: login, convite, entrega e passe públicos ficam de fora
  // (a página pública do entregador/visitante não precisa de faixa nem de pedido a cada 5 min).
  constructor() {
    effect(() => {
      if (this.auth.isLoggedIn()) {
        this.abas.iniciar();
        this.versao.iniciar();
      } else {
        this.abas.parar();
        this.versao.parar();
        this.abaDispensada.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.versao.parar();
    this.abas.parar();
  }
}
