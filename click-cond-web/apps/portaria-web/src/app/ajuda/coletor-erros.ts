import { ErrorHandler, Injectable, inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { tap } from 'rxjs';

const MAX_ERROS = 20;
const MAX_CARACTERES = 300;
/** Corte antes do regex: texto enorme não pode travar a thread principal (o regex é quadrático). */
const MAX_ENTRADA = 2000;

/** Remove query string, hash e origem: sobra só `/caminho` (nada de token ou dado pessoal na URL). */
export function caminhoSemQuery(url: string): string {
  try {
    return new URL(url, 'http://local').pathname;
  } catch {
    return url.split('?')[0].split('#')[0];
  }
}

/** Tira `?query` e `#hash` de qualquer URL ou caminho dentro de um texto livre (mensagem de erro). */
export function semQueryNoTexto(texto: string): string {
  return texto.replace(/([^\s?#]*)[?#]\S+/g, '$1');
}

/**
 * Guarda os últimos erros do console para ir junto do pedido de ajuda. Só a mensagem e, para HTTP,
 * `METHOD caminho → status`: nunca corpo de requisição, cabeçalho, pilha ou query string.
 */
@Injectable({ providedIn: 'root' })
export class ColetorErros {
  private readonly lista: string[] = [];

  registrar(mensagem: string): void {
    const texto = semQueryNoTexto(String(mensagem ?? '').slice(0, MAX_ENTRADA)).trim().slice(0, MAX_CARACTERES);
    if (!texto) return;
    this.lista.push(texto);
    if (this.lista.length > MAX_ERROS) this.lista.splice(0, this.lista.length - MAX_ERROS);
  }

  registrarHttp(metodo: string, url: string, status: number): void {
    this.registrar(`${metodo.toUpperCase()} ${caminhoSemQuery(url)} → ${status}`);
  }

  ultimos(): string[] {
    return [...this.lista];
  }
}

/** Anota o erro e segue o tratamento padrão do Angular (console). */
@Injectable()
export class ColetorErrorHandler extends ErrorHandler {
  private readonly coletor = inject(ColetorErros);

  override handleError(erro: unknown): void {
    const msg = erro instanceof Error ? erro.message : typeof erro === 'string' ? erro : 'erro desconhecido';
    try {
      this.coletor.registrar(msg);
    } catch {
      /* o coletor nunca pode impedir o tratamento padrão */
    }
    super.handleError(erro);
  }
}

/** Anota `METHOD caminho → status` das chamadas HTTP que falham; o erro segue intacto para quem chamou. */
export const coletorHttpInterceptor: HttpInterceptorFn = (req, next) => {
  const coletor = inject(ColetorErros);
  return next(req).pipe(
    tap({
      error: (e) => {
        if (e instanceof HttpErrorResponse) coletor.registrarHttp(req.method, req.url, e.status);
      },
    }),
  );
};
