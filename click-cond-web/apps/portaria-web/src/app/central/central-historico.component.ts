import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CentralApi, ItemHistoricoCentral } from './central-api';
import { CentralTranscricaoComponent } from './central-transcricao.component';

/** Hoje em Brasília (AAAA-MM-DD). */
export function hojeBrasilia(agora = Date.now()): string {
  return new Date(agora - 3 * 3600_000).toISOString().slice(0, 10);
}

/** Resultado da chamada em texto curto. */
export function resultadoDoHistorico(i: Pick<ItemHistoricoCentral, 'resultado' | 'estado' | 'tipo'>): string {
  switch (i.resultado) {
    case 'atendida_central':
      return 'Atendida pela central';
    case 'atendida_ia':
      return 'Atendida pela portaria virtual';
    case 'atendida_morador':
      return 'Morador atendeu';
    case 'atendida_portaria':
      return 'Portaria atendeu';
    case 'nao_atendida':
      return 'Ninguém atendeu';
    case 'recusada':
      return 'Recusada';
    case 'cancelada':
      return 'Cancelada';
    case 'falha':
      return 'Falhou';
    default:
      return i.estado === 'encerrada' ? 'Encerrada' : 'Em andamento';
  }
}

/**
 * A chamada passou pela portaria virtual: vale o `passou_pela_ia` da API. Sem o campo (API antiga), deduz do
 * resultado e do relatório da IA.
 */
export function passouPelaIa(
  i: Pick<ItemHistoricoCentral, 'passou_pela_ia' | 'resultado' | 'ia_resumo' | 'ia_classificacao' | 'tem_transcricao'>,
): boolean {
  if (typeof i.passou_pela_ia === 'boolean') return i.passou_pela_ia;
  return i.resultado === 'atendida_ia' || !!i.ia_resumo || !!i.ia_classificacao || !!i.tem_transcricao;
}

/** Resultado na linha da tabela: na portaria virtual o selo já diz quem atendeu, então fica só "Atendida". */
export function resultadoNaLinha(i: Pick<ItemHistoricoCentral, 'resultado' | 'estado' | 'tipo'>): string {
  return i.resultado === 'atendida_ia' ? 'Atendida' : resultadoDoHistorico(i);
}

/** Classificação que merece destaque (a normal não aparece). */
export function destaqueDaIa(i: Pick<ItemHistoricoCentral, 'ia_classificacao'>): 'suspeita' | 'urgente' | null {
  return i.ia_classificacao === 'urgente' || i.ia_classificacao === 'suspeita' ? i.ia_classificacao : null;
}

/**
 * Chamadas da central num dia (até 30 dias atrás), de todos os condomínios. Só leitura. As que passaram pela
 * portaria virtual têm o selo, o resumo, a classificação (suspeita e urgente em destaque) e "Ver transcrição".
 */
@Component({
  selector: 'app-central-historico',
  standalone: true,
  imports: [DatePipe, CentralTranscricaoComponent],
  host: { class: 'block' },
  template: `
    <section class="ps-panel" aria-labelledby="titulo-historico-central">
      <div class="ps-panel-head">
        <h2 id="titulo-historico-central" class="ps-h2">Histórico</h2>
        <label class="ps-field h-[34px] w-[170px]">
          <input type="date" name="data-historico" aria-label="Dia do histórico" [max]="hoje" [value]="data()"
            (change)="trocarDia($any($event.target).value)" />
        </label>
      </div>
      @if (erro()) {
        <p role="alert" class="ps-cap px-4 py-4">{{ erro() }}</p>
      } @else if (carregando()) {
        <p class="ps-cap px-4 py-6">Carregando…</p>
      } @else if (!itens().length) {
        <p class="ps-cap px-4 py-6 text-center">Nenhuma chamada da central neste dia.</p>
      } @else {
        <div class="ps-tablewrap">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left">
                <th class="ps-label px-4 py-2 font-semibold">Hora</th>
                <th class="ps-label px-4 py-2 font-semibold">Condomínio</th>
                <th class="ps-label px-4 py-2 font-semibold">Unidade</th>
                <th class="ps-label px-4 py-2 font-semibold">Resultado</th>
                <th class="ps-label px-4 py-2 font-semibold">Atendeu</th>
                <th class="ps-label px-4 py-2 font-semibold">Portão</th>
              </tr>
            </thead>
            <tbody>
              @for (i of itens(); track i.id) {
                @let ia = passouPelaIa(i);
                @let destaque = destaqueDaIa(i);
                @let linhaIa = ia && !!(i.ia_resumo || destaque || i.tem_transcricao);
                <tr class="border-t border-[var(--line-100)]" [attr.data-chamada]="i.id" [class.central-ia-com-linha]="linhaIa"
                  [class.central-ia-suspeita]="destaque === 'suspeita'" [class.central-ia-urgente]="destaque === 'urgente'">
                  <td class="px-4 py-2 tabular-nums whitespace-nowrap">{{ i.inicio | date: 'HH:mm' }}</td>
                  <td class="px-4 py-2">{{ i.condominio }}{{ i.portao ? ' · ' + i.portao : '' }}</td>
                  <td class="px-4 py-2">{{ i.unidade || 'Portaria' }}</td>
                  <td class="px-4 py-2">
                    <span class="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span data-teste="resultado" [attr.title]="resultado(i)">{{ resultadoNaLinha(i) }}</span>
                      @if (ia) {
                        <span class="ps-tag" data-teste="selo-ia">Portaria virtual</span>
                      }
                    </span>
                  </td>
                  <td class="px-4 py-2" data-teste="atendeu">{{ i.resultado === 'atendida_ia' ? '—' : i.atendida_por_nome || '—' }}</td>
                  <td class="px-4 py-2">{{ i.porta_aberta ? 'Aberto' + (i.porta_aberta_por_nome ? ' por ' + i.porta_aberta_por_nome : '') : '—' }}</td>
                </tr>
                @if (linhaIa) {
                  <tr class="central-ia-linha" [attr.data-ia]="i.id" [class.central-ia-suspeita]="destaque === 'suspeita'"
                    [class.central-ia-urgente]="destaque === 'urgente'">
                    <td colspan="6">
                      <div class="flex flex-wrap items-start gap-x-3 gap-y-2">
                        @if (destaque) {
                          <span class="ps-tag shrink-0" [class.central-ia-tag-urgente]="destaque === 'urgente'"
                            [class.central-ia-tag-suspeita]="destaque === 'suspeita'" data-teste="classificacao"><span class="ps-dot"
                              [class.ps-dot-danger]="destaque === 'urgente'" [class.ps-dot-warn]="destaque === 'suspeita'"></span>{{ destaque === 'urgente' ? 'Urgente' : 'Suspeita' }}</span>
                        }
                        <p class="min-w-0 flex-1 basis-[16rem] text-sm text-[var(--ink-muted)]" data-teste="resumo-ia">
                          {{ i.ia_resumo || 'Sem resumo da conversa.' }}
                        </p>
                        @if (i.tem_transcricao) {
                          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm shrink-0" data-teste="ver-transcricao"
                            [attr.aria-label]="'Ver transcrição da chamada de ' + (i.inicio | date: 'HH:mm') + ' em ' + i.condominio"
                            (click)="transcricaoDe.set(i)">Ver transcrição</button>
                        }
                      </div>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    @if (transcricaoDe(); as t) {
      <app-central-transcricao [chamada]="t" (fechar)="transcricaoDe.set(null)" />
    }
  `,
  styles: [
    `
      /* A linha do resumo continua a da chamada: sem a borda entre as duas e com o texto quebrando (o
         .ps-tablewrap td é nowrap). */
      .central-ia-com-linha > td {
        border-bottom: 0;
      }
      .central-ia-linha > td {
        white-space: normal;
        padding-top: 0;
      }
      .central-ia-suspeita {
        background: color-mix(in srgb, var(--signal-warn) 10%, transparent);
      }
      .central-ia-urgente {
        background: color-mix(in srgb, var(--signal-danger) 12%, transparent);
      }
      .central-ia-tag-suspeita {
        color: var(--signal-warn);
        border-color: var(--signal-warn);
      }
      .central-ia-tag-urgente {
        color: var(--signal-danger);
        border-color: var(--signal-danger);
      }
    `,
  ],
})
export class CentralHistoricoComponent implements OnInit {
  private readonly api = inject(CentralApi);
  readonly hoje = hojeBrasilia();
  readonly data = signal(this.hoje);
  readonly itens = signal<ItemHistoricoCentral[]>([]);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  /** Chamada com a transcrição aberta (o diálogo carrega as falas; a API audita a leitura). */
  readonly transcricaoDe = signal<ItemHistoricoCentral | null>(null);

  readonly passouPelaIa = passouPelaIa;
  readonly resultadoNaLinha = resultadoNaLinha;
  readonly destaqueDaIa = destaqueDaIa;

  ngOnInit(): void {
    this.carregar();
  }

  trocarDia(valor: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return;
    this.transcricaoDe.set(null);
    this.data.set(valor);
    this.carregar();
  }

  resultado(i: ItemHistoricoCentral): string {
    return resultadoDoHistorico(i);
  }

  carregar(): void {
    const dia = this.data();
    this.carregando.set(true);
    this.erro.set(null);
    this.api.historico(dia).subscribe({
      next: (l) => {
        if (this.data() !== dia) return;
        this.itens.set(Array.isArray(l) ? l : []);
        this.carregando.set(false);
      },
      error: (e) => {
        if (this.data() !== dia) return;
        this.carregando.set(false);
        this.itens.set([]);
        this.erro.set(e?.status === 400 ? 'Escolha um dia dos últimos 30 dias.' : 'Não foi possível carregar o histórico.');
      },
    });
  }
}
