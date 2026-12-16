import { Injectable, computed, inject, signal } from '@angular/core';
import { tap } from 'rxjs';
import { TelaApi } from './tela-api.service';
import type { SessaoTela } from './tela.models';

/**
 * Visor da tela aberto no CRM (um por vez). Fica no shell (crm-page) para sobrepor tudo, inclusive o drawer do
 * condomínio, que tem transform e prenderia um `position: fixed` dentro dele.
 */
@Injectable({ providedIn: 'root' })
export class TelaVisorStore {
  private readonly api = inject(TelaApi);

  readonly aberta = signal<SessaoTela | null>(null);
  /** Lista de 0 ou 1 item: o shell usa `@for (track id)` para recriar o visor quando a sessão troca. */
  readonly abertas = computed(() => {
    const s = this.aberta();
    return s ? [s] : [];
  });
  /** Sobe quando o visor abre ou fecha: as listas de consoles recarregam. */
  readonly mudou = signal(0);

  abrir(s: SessaoTela): void {
    this.aberta.set(s);
    this.mudou.update((n) => n + 1);
  }

  fechar(): void {
    this.aberta.set(null);
    this.mudou.update((n) => n + 1);
  }

  /** Entrar direto (ou abrir o pedido daquele console) e abrir o visor. 403 = chave do síndico desligada. */
  iniciar(idCondominio: number, socketId: string, idConversa?: number) {
    return this.api.iniciar(idCondominio, socketId, idConversa).pipe(tap((s) => this.abrir(s)));
  }

  /** Tela inteira do PC (forma B) e abrir o visor. 403 = liberação do CRM ou chave do síndico. */
  iniciarPc(idCondominio: number, sessao: number, idSessaoPedida?: number | null, idConversa?: number | null) {
    return this.api.iniciarPc(idCondominio, sessao, idSessaoPedida, idConversa).pipe(tap((s) => this.abrir(s)));
  }

  /** Abrir o visor de uma sessão existente (pedido do porteiro ou a minha ativa, depois de fechar o visor ou F5). */
  abrirSessao(sid: number) {
    return this.api.visor(sid).pipe(tap((s) => this.abrir(s)));
  }
}
