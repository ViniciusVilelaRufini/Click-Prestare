import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { OcorrenciasApi, type Categoria } from '../../ocorrencias/ocorrencias.service';
import { ToastService } from '../../shared/toast.service';
import { Aviso, AvisosMonitoramentoService } from './avisos.service';
import { VigiaService } from './vigia.service';

/** Os que aparecem por cima da tela; o resto entra na contagem. */
const VISIVEIS = 3;

/** Avisos do Monitoramento por cima de qualquer tela do console, até alguém dizer o que fez. */
@Component({
  selector: 'app-avisos-monitoramento',
  standalone: true,
  imports: [DatePipe],
  host: { class: 'contents' },
  template: `
    @if (svc.abertos().length) {
      <div
        class="fixed top-[calc(64px+var(--tela-faixa,0px)+var(--avisos-interfone,0px))] min-[900px]:top-[calc(12px+var(--tela-faixa,0px)+var(--avisos-interfone,0px))] z-[170] w-[min(380px,calc(100%-24px))] max-h-[calc(100dvh-88px-var(--avisos-interfone,0px))] overflow-y-auto space-y-3"
        data-teste="pilha"
        style="right: calc(12px + var(--chamada-coluna, 0px) + var(--ajuda-coluna, 0px))"
        role="region"
        aria-label="Avisos do Monitoramento"
        aria-live="assertive"
      >
        @for (a of svc.abertos().slice(0, visiveis); track a.id) {
          <article class="ps-panel shadow-lg" data-teste="aviso">
            <div class="flex gap-3 p-4">
              @if (a.foto) {
                <a [href]="a.foto" target="_blank" rel="noopener" class="shrink-0" [attr.aria-label]="'Abrir a foto: ' + a.texto">
                  <img [src]="a.foto" alt="" class="w-24 h-[72px] object-cover bg-black" />
                </a>
              }
              <div class="min-w-0">
                <p class="text-sm font-semibold flex items-start gap-2"><span class="ps-dot ps-dot-warn ps-dot-pulse shrink-0 mt-1.5"></span><span data-teste="aviso-texto">{{ a.texto }}</span></p>
                <p class="ps-cap mt-1">{{ a.criado_em | date: 'HH:mm' : '-0300' }} · {{ a.camera_nome }}</p>
              </div>
            </div>
            @if (registrando() === a.id) {
              <div class="px-4 pb-4 space-y-3">
                <div class="ps-field">
                  <select #cat aria-label="Categoria da ocorrência" data-teste="categoria" (change)="categoria.set(+cat.value)">
                    <option value="0">Escolha a categoria</option>
                    @for (c of categorias(); track c.id) {
                      <option [value]="c.id">{{ c.nome }}</option>
                    }
                  </select>
                </div>
                <div class="ps-field">
                  <input #desc aria-label="Descrição da ocorrência" maxlength="500" [value]="a.texto + ' (' + a.camera_nome + ')'" />
                </div>
                <div class="flex gap-2">
                  <button type="button" class="ps-btn ps-btn-sm" data-teste="confirmar-ocorrencia" [disabled]="!categoria() || ocupado()" (click)="registrar(a, desc.value)">Registrar</button>
                  <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="registrando.set(null)">Voltar</button>
                </div>
              </div>
            } @else {
              <div class="flex gap-2 px-4 pb-4 flex-wrap">
                <button type="button" class="ps-btn ps-btn-sm" data-teste="tudo-certo" [disabled]="ocupado()" (click)="tudoCerto(a)">Está tudo certo</button>
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="registrar" [disabled]="ocupado()" (click)="abrirRegistro(a)">Registrar ocorrência</button>
              </div>
            }
          </article>
        }
        @if (svc.abertos().length > visiveis) {
          <p class="ps-panel px-4 py-3 text-sm" data-teste="mais-avisos">Mais {{ svc.abertos().length - visiveis }} na fila. Resolva estes para ver os próximos.</p>
        }
      </div>
    }
  `,
})
export class AvisosMonitoramentoComponent implements OnDestroy {
  protected readonly svc = inject(AvisosMonitoramentoService);
  private readonly vigia = inject(VigiaService);
  private readonly auth = inject(AuthService);
  private readonly ocorrencias = inject(OcorrenciasApi);
  private readonly toast = inject(ToastService);

  protected readonly visiveis = VISIVEIS;
  protected readonly registrando = signal<number | null>(null);
  protected readonly categorias = signal<Categoria[]>([]);
  protected readonly categoria = signal(0);
  protected readonly ocupado = signal(false);
  private condominio: number | null = null;

  constructor() {
    // Troca de condomínio recomeça do zero.
    effect(() => {
      const id = this.auth.porteiroInfo()?.id_condominio ?? null;
      untracked(() => {
        if (id === this.condominio) return;
        this.condominio = id;
        this.vigia.parar();
        this.svc.iniciar();
        if (id) this.vigia.iniciar();
      });
    });
  }

  ngOnDestroy(): void {
    this.vigia.parar();
    this.svc.parar();
  }

  protected tudoCerto(a: Aviso): Promise<void> {
    return this.resolver(a, { acao: 'ok' });
  }

  protected async abrirRegistro(a: Aviso): Promise<void> {
    this.categoria.set(0);
    this.registrando.set(a.id);
    if (this.categorias().length) return;
    const lista = await firstValueFrom(this.ocorrencias.categorias()).catch(() => null);
    if (lista) this.categorias.set(lista);
    else this.toast.show('Não consegui carregar as categorias. Tente de novo.', 'error');
  }

  protected registrar(a: Aviso, descricao: string): Promise<void> {
    return this.resolver(a, { acao: 'ocorrencia', tipo: this.categoria(), descricao });
  }

  private async resolver(a: Aviso, corpo: Parameters<AvisosMonitoramentoService['resolver']>[1]): Promise<void> {
    this.ocupado.set(true);
    try {
      await this.svc.resolver(a.id, corpo);
      if (corpo.acao === 'ocorrencia') this.toast.show('Ocorrência registrada.');
      if (this.registrando() === a.id) this.registrando.set(null);
    } catch (e) {
      const m = (e as HttpErrorResponse)?.error?.message;
      this.toast.show(typeof m === 'string' ? m : 'Não consegui salvar. Confira a internet e tente de novo.', 'error', 5000);
    } finally {
      this.ocupado.set(false);
    }
  }
}
