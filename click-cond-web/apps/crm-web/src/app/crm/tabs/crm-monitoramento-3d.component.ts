import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ToastService } from '../../shared/toast.service';
import { Cliente3d, Monitoramento3dCrmApi, montarMolde } from '../monitoramento-3d.service';

/** Aba Monitoramento 3D: liga o módulo por condomínio e guarda o molde de cada um. Desligar esconde, não apaga. */
@Component({
  selector: 'crm-monitoramento-3d',
  standalone: true,
  imports: [EmptyStateComponent],
  template: `
    <div class="animate-fade-in space-y-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 class="section-title text-xl">Monitoramento 3D</h2>
          <p class="mt-0.5 text-sm text-ink-muted">Módulo opcional. Cada condomínio tem o próprio 3D, visto só pela portaria e pelo síndico dele.</p>
        </div>
        <span class="badge badge-success">{{ total() }} contratado(s)</span>
      </div>
      @if (erro()) {
        <div class="card p-6" role="alert">
          <p class="text-sm text-ink-muted">{{ erro() }}</p>
          <button type="button" class="btn-secondary btn-sm press mt-3" (click)="carregar()">Tentar de novo</button>
        </div>
      } @else if (carregando()) {
        <div class="card p-6 text-sm text-ink-soft">Carregando…</div>
      } @else {
        <div class="card overflow-hidden">
          @if (!clientes().length) {
            <app-empty-state icone="pessoas" titulo="Nenhum condomínio cadastrado" descricao="Cadastre um condomínio para liberar o 3D." />
          }
          <ul class="space-y-1 p-3">
            @for (c of clientes(); track c.id) {
              <li class="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 hover:bg-surface-sunken" [attr.data-cliente]="c.id">
                <span class="min-w-0">
                  <span class="block truncate text-sm font-medium text-ink">{{ c.nome }}</span>
                  <span class="block text-xs text-ink-muted" data-molde>{{ ocupado() === c.id ? 'Aguarde…' : c.molde ? 'Molde: ' + c.molde : 'Sem molde' }}</span>
                </span>
                <span class="flex flex-wrap items-center gap-3">
                  <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
                    <input #caixa type="checkbox" data-contratado [checked]="c.contratado" [disabled]="ocupado() !== null" (change)="alternar(c, caixa)" />
                    Contratado
                  </label>
                  <input #arquivos type="file" class="hidden" multiple accept=".json,image/jpeg" [attr.aria-label]="'Arquivos do molde de ' + c.nome" (change)="enviar(c, arquivos)" />
                  <button type="button" class="btn-secondary btn-sm press" [disabled]="ocupado() !== null" (click)="arquivos.click()">{{ c.molde ? 'Trocar molde' : 'Enviar molde' }}</button>
                  @if (c.molde) {
                    <button type="button" class="btn-ghost btn-sm press" data-remover [disabled]="ocupado() !== null" (click)="remover(c)">Remover</button>
                  }
                </span>
              </li>
            }
          </ul>
        </div>
      }
    </div>
  `,
})
export class CrmMonitoramento3dComponent implements OnInit {
  private readonly api = inject(Monitoramento3dCrmApi);
  private readonly toast = inject(ToastService);

  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  readonly clientes = signal<Cliente3d[]>([]);
  readonly ocupado = signal<number | null>(null);
  readonly total = computed(() => this.clientes().filter((c) => c.contratado).length);

  ngOnInit(): void {
    this.carregar();
  }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    this.api.clientes().subscribe({
      next: (l) => {
        this.clientes.set(l);
        this.carregando.set(false);
      },
      error: (e) => {
        this.erro.set(e?.error?.message ?? 'Não foi possível carregar os condomínios.');
        this.carregando.set(false);
      },
    });
  }

  async alternar(c: Cliente3d, caixa: HTMLInputElement): Promise<void> {
    const ligado = caixa.checked;
    const r = await this.fazer(c, () => Promise.resolve(this.api.contratar(c.id, ligado)), ligado ? `3D de "${c.nome}" contratado.` : `3D de "${c.nome}" desligado. O molde continua guardado.`);
    if (!r) caixa.checked = c.contratado;
  }

  async enviar(c: Cliente3d, campo: HTMLInputElement): Promise<void> {
    const arquivos = Array.from(campo.files ?? []);
    campo.value = ''; // o mesmo arquivo pode ser escolhido de novo
    if (arquivos.length) await this.fazer(c, async () => this.api.enviar(c.id, await montarMolde(arquivos)), `Molde de "${c.nome}" guardado.`);
  }

  async remover(c: Cliente3d): Promise<void> {
    if (!confirm(`Remover o molde "${c.molde}" de "${c.nome}"? Para voltar, será preciso enviar os arquivos de novo.`)) return;
    await this.fazer(c, () => Promise.resolve(this.api.remover(c.id)), `Molde de "${c.nome}" removido.`);
  }

  private async fazer(c: Cliente3d, acao: () => Promise<Observable<Partial<Cliente3d>>>, aviso: string): Promise<boolean> {
    this.ocupado.set(c.id);
    try {
      const { contratado, molde } = await firstValueFrom(await acao());
      this.clientes.update((l) => l.map((x) => (x.id === c.id ? { ...x, contratado: contratado ?? x.contratado, molde: molde === undefined ? x.molde : molde } : x)));
      this.toast.trigger(aviso, 'success');
      return true;
    } catch (e: any) {
      this.toast.trigger(e?.error?.message ?? (e instanceof Error ? e.message : 'Não foi possível concluir.'), 'error');
      return false;
    } finally {
      this.ocupado.set(null);
    }
  }
}
