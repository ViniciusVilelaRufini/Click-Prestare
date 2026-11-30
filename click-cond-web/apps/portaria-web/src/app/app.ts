import { Component, inject } from '@angular/core';
import { PwaInstalacaoService } from './core/pwa-instalacao.service';
import { RouterModule } from '@angular/router';
import { ConfirmHostComponent } from './shared/confirm-host.component';
import { ToastHostComponent } from './shared/toast-host.component';
import { NetworkBannerComponent } from './shared/network-banner.component';
import { AvisosConsoleComponent } from './shared/avisos-console.component';

@Component({
  imports: [RouterModule, ConfirmHostComponent, ToastHostComponent, NetworkBannerComponent, AvisosConsoleComponent],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected title = 'portaria-web';
  /** Começa a escutar `beforeinstallprompt` desde a abertura (o navegador dispara uma vez só). */
  readonly pwa = inject(PwaInstalacaoService);
}

