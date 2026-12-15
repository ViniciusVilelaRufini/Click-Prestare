import {
  ApplicationConfig,
  ErrorHandler,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, TitleStrategy, withNavigationErrorHandler } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { appRoutes } from './app.routes';
import { authInterceptor } from './auth/auth.interceptor';
import { ColetorErrorHandler, coletorHttpInterceptor } from './ajuda/coletor-erros';
import { recarregarSeVersaoMudou } from './core/recarga-apos-publicacao';
import { TituloPaginaStrategy } from './core/titulo-pagina.strategy';
import { DATE_PIPE_DEFAULT_OPTIONS, registerLocaleData } from '@angular/common';
import localePt from '@angular/common/locales/pt';
import { LOCALE_ID } from '@angular/core';

registerLocaleData(localePt);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(appRoutes, withNavigationErrorHandler((e) => recarregarSeVersaoMudou(e))),
    { provide: TitleStrategy, useExisting: TituloPaginaStrategy },
    provideHttpClient(withFetch(), withInterceptors([authInterceptor, coletorHttpInterceptor])),
    { provide: ErrorHandler, useClass: ColetorErrorHandler },
    { provide: LOCALE_ID, useValue: 'pt-BR' },
    // Horarios do console sempre em Brasilia (como a API), nao no fuso do navegador.
    { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: '-0300' } },
  ],
};
