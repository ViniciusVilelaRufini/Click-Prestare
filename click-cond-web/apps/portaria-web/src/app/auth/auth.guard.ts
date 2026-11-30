import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { ehPorteiro, ROTAS_SO_SINDICO } from './papel';
import { ToastService } from '../shared/toast.service';

export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  if (!auth.isLoggedIn()) {
    inject(Router).navigate(['/login']);
    return false;
  }

  if (ehPorteiro(auth.porteiroInfo())) {
    const path = route.routeConfig?.path || '';
    const url = (state.url || '').toLowerCase();
    const ehRotaRestrita = ROTAS_SO_SINDICO.includes(path) || ROTAS_SO_SINDICO.some((r) => url.includes(`/${r}`));

    if (ehRotaRestrita) {
      // Sem aviso, o clique/URL parecia não fazer nada e a pessoa ficava sem saber por que caiu no Dashboard.
      inject(ToastService).warning('Seu perfil não tem acesso a esta tela.');
      inject(Router).navigate(['/dashboard']);
      return false;
    }
  }

  return true;
};