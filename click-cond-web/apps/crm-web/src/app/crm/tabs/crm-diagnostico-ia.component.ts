import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { CrmStore } from '../crm.store';
import { DiagnosticoCrmApi } from '../diagnostico.service';
import type { ParadaVarredura, PlacarDiagnostico } from '../crm.models';
import { brl, usd } from './crm-qualidade-ia.component';

/** Nome das fichas na tela (ids de diagnostico.tipos.ts da API). */
export const ROTULO_FICHA: Record<string, string> = {
  pessoa: 'Pessoa (cadastro e acesso)',
  aparelhos: 'Aparelhos',
  convite: 'Convite',
  entrega: 'Entrega',
  login: 'Login do porteiro',
  app: 'App do morador',
  interfone: 'Interfone',
};

/** Origem das imagens enviadas ao reconhecimento (OrigemAvaliacao da API). */
export const ROTULO_ORIGEM_IMAGEM: Record<string, string> = {
  ficha: 'Diagnóstico (chat)',
  na_hora: 'Foto na hora',
  varredura: 'Varredura noturna',
  salvar: 'Foto salva',
  indexar: 'Coleção: guardar rosto',
  buscar: 'Coleção: procurar duplicado',
  comparar: 'Foto trocada (comparação)',
};

export const ROTULO_PARADA: Record<ParadaVarredura, string> = {
  fim: 'terminou',
  teto: 'teto da passada',
  tempo: 'tempo esgotado',
  teto_dia: 'teto do dia',
  desligada: 'desligada pelo síndico',
  erro: 'erro',
};

const PARADAS: ParadaVarredura[] = ['fim', 'teto', 'tempo', 'teto_dia', 'desligada', 'erro'];
const ORIGENS_IMAGEM = ['ficha', 'na_hora', 'varredura', 'salvar', 'indexar', 'buscar', 'comparar'];

export function taxaPct(t: number | null | undefined): string {
  return t == null ? '—' : `${Math.round(t * 100)}%`;
}

export function pctDecimal(v: number): string {
  return `${v.toFixed(1).replace('.', ',')}%`;
}

export const FRASE_SO_NUMEROS = 'Só números. Mudar roteiro, prompt ou regra é decisão da Prestare.';

/**
 * Aba "Diagnóstico da IA" (Entrega 5, R11): placar das fichas e correções da IA de diagnóstico. Só leitura e só
 * agregados (sem nome de pessoa). Nada aqui muda o comportamento da IA.
 */
@Component({
  selector: 'crm-diagnostico-ia',
  standalone: true,
  template: `
    <div class="animate-fade-in space-y-5">
      <div>
        <h2 class="section-title text-xl">Diagnóstico da IA</h2>
        <p class="mt-0.5 text-sm text-ink-muted">Como as fichas de diagnóstico e as correções da IA se saíram no período.</p>
        <p class="mt-1 text-xs font-semibold text-ink-soft" data-so-numeros>{{ fraseSoNumeros }}</p>
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <div class="flex gap-1" role="group" aria-label="Período">
          @for (d of periodos; track d) {
            <button
              type="button"
              class="btn-sm press"
              [class.btn-primary]="dias() === d"
              [class.btn-secondary]="dias() !== d"
              [attr.data-periodo]="d"
              (click)="mudarPeriodo(d)"
            >
              {{ d }} dias
            </button>
          }
        </div>
        <select
          class="input w-auto"
          aria-label="Condomínio"
          data-condominio
          [value]="idCondominio() ?? ''"
          (change)="mudarCondominio($any($event.target).value)"
        >
          <option value="">Todos os condomínios</option>
          @for (c of store.clientes(); track c.id) {
            <option [value]="c.id">{{ c.nome }}</option>
          }
        </select>
      </div>

      @if (erro()) {
        <div class="card p-5" role="alert" data-erro>
          <p class="text-sm text-ink-muted">{{ erro() }}</p>
          <button type="button" class="btn-secondary btn-sm press mt-3" (click)="carregar()">Tentar de novo</button>
        </div>
      } @else if (carregando()) {
        <div class="card p-6 text-sm text-ink-soft" data-carregando>Carregando…</div>
      } @else if (dados(); as p) {
        @if (p.periodo.cortado) {
          <p class="rounded-lg bg-warning-soft p-3 text-sm text-warning" role="status" data-cortado>
            Período grande: o placar leu só as primeiras 50.000 execuções. Escolha um período menor ou um condomínio para ver tudo.
          </p>
        }

        <div class="card p-4" data-origens>
          <p class="eyebrow mb-2">De onde vieram os diagnósticos</p>
          <div class="flex flex-wrap gap-4 text-sm text-ink">
            <span>Chat: <strong>{{ p.origens.chat }}</strong></span>
            <span>Painel Saúde: <strong>{{ p.origens.painel }}</strong></span>
            <span>Chamado automático: <strong>{{ p.origens.chamado }}</strong></span>
            <span>Outra: <strong>{{ p.origens.outra }}</strong></span>
          </div>
        </div>

        @if (p.fichas.length === 0) {
          <div class="card p-6 text-sm text-ink-soft" data-vazio>Nenhum diagnóstico no período.</div>
        } @else {
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            @for (f of p.fichas; track f.ficha) {
              <div class="card space-y-1 p-4" [attr.data-ficha]="f.ficha">
                <p class="text-xs text-ink-muted">{{ rotuloFicha(f.ficha) }}</p>
                <p class="text-2xl font-semibold text-ink">{{ f.execucoes }} <span class="text-xs font-normal text-ink-soft">execuções</span></p>
                <p class="text-sm text-ink">Taxa de resolução: <strong>{{ taxaPct(f.taxa) }}</strong></p>
                <p class="text-xs text-ink-soft">
                  {{ f.comProblema }} com problema · {{ f.sucesso }} sucesso · {{ f.falha }} falha · {{ f.semRetorno }} sem retorno · {{ f.voltaram }} voltaram
                </p>
                <p class="text-xs text-ink-soft">
                  Achado mais comum:
                  @if (f.achadoMaisComum; as a) {
                    {{ a.titulo }} ({{ a.vezes }}×)
                  } @else {
                    —
                  }
                </p>
              </div>
            }
          </div>
        }

        <div class="card overflow-x-auto" data-correcoes>
          <p class="eyebrow p-3 pb-0">Correções</p>
          @if (p.correcoes.length === 0) {
            <p class="p-3 text-sm text-ink-soft">Nenhuma correção oferecida no período.</p>
          } @else {
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-ink-muted">
                <tr>
                  <th class="p-3">Correção</th>
                  <th class="p-3">Ficha</th>
                  <th class="p-3">Oferecida</th>
                  <th class="p-3">Aplicada</th>
                  <th class="p-3">Falhou</th>
                  <th class="p-3">Sucesso / falha</th>
                  <th class="p-3">Voltou</th>
                  <th class="p-3">Taxa</th>
                </tr>
              </thead>
              <tbody>
                @for (c of p.correcoes; track c.ficha + '|' + c.codigo) {
                  <tr class="border-t border-line" [attr.data-correcao]="c.ficha + '|' + c.codigo">
                    <td class="p-3 font-medium text-ink">{{ c.titulo }}</td>
                    <td class="p-3">{{ rotuloFicha(c.ficha) }}</td>
                    <td class="p-3">{{ c.oferecida }}</td>
                    <td class="p-3">{{ c.aplicada }}</td>
                    <td class="p-3">{{ c.falhou }}</td>
                    <td class="p-3">{{ c.sucesso }} / {{ c.falha }}</td>
                    <td class="p-3">{{ c.voltou }}</td>
                    <td class="p-3">{{ taxaPct(c.taxa) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </div>

        <div class="grid gap-3 lg:grid-cols-2">
          <div class="card p-4" data-nunca-encontra>
            <p class="eyebrow mb-2">Verificações que nunca encontram nada</p>
            @for (f of p.fichas; track f.ficha) {
              @for (v of f.nuncaEncontra; track v.codigo) {
                <p class="text-sm text-ink">{{ rotuloFicha(f.ficha) }}: {{ v.titulo }} <span class="text-xs text-ink-soft">(rodou {{ v.rodou }}×)</span></p>
              }
            }
            @if (!temNuncaEncontra(p)) {
              <p class="text-sm text-ink-soft">Nenhuma.</p>
            }
          </div>
          <div class="card p-4" data-falha-ao-rodar>
            <p class="eyebrow mb-2">Verificações que mais falham ao rodar</p>
            @for (f of p.fichas; track f.ficha) {
              @for (v of f.maisFalhaAoRodar; track v.codigo) {
                <p class="text-sm text-ink">{{ rotuloFicha(f.ficha) }}: {{ v.titulo }} <span class="text-xs text-ink-soft">({{ pctDecimal(v.naoVerificadoPct) }} sem conseguir verificar)</span></p>
              }
            }
            @if (!temFalhaAoRodar(p)) {
              <p class="text-sm text-ink-soft">Nenhuma.</p>
            }
          </div>
        </div>

        <div class="card overflow-x-auto" data-condominios>
          <p class="eyebrow p-3 pb-0">Condomínios</p>
          <table class="w-full text-left text-sm">
            <thead class="text-xs text-ink-muted">
              <tr>
                <th class="p-3">Condomínio</th>
                <th class="p-3">Execuções</th>
                <th class="p-3">Com problema</th>
                <th class="p-3">Chamados automáticos</th>
                <th class="p-3">Achado mais comum</th>
              </tr>
            </thead>
            <tbody>
              @for (c of p.condominios; track c.id) {
                <tr class="border-t border-line" [attr.data-cond]="c.id">
                  <td class="p-3 font-medium text-ink">{{ c.nome }}</td>
                  <td class="p-3">{{ c.execucoes }}</td>
                  <td class="p-3">{{ c.comProblema }}</td>
                  <td class="p-3">{{ c.chamadosAutomaticos }}</td>
                  <td class="p-3">{{ c.achadoMaisComum || '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <div class="card overflow-x-auto" data-aparelhos>
          <p class="eyebrow p-3 pb-0">Aparelhos</p>
          @if (p.aparelhos.length === 0) {
            <p class="p-3 text-sm text-ink-soft">Nenhum aparelho offline nem chamado automático no período.</p>
          } @else {
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-ink-muted">
                <tr>
                  <th class="p-3">Aparelho</th>
                  <th class="p-3">Condomínio</th>
                  <th class="p-3">Vezes offline</th>
                  <th class="p-3">Chamados automáticos</th>
                </tr>
              </thead>
              <tbody>
                @for (a of p.aparelhos; track a.id) {
                  <tr class="border-t border-line" [attr.data-aparelho]="a.id">
                    <td class="p-3 font-medium text-ink">{{ a.nome }}</td>
                    <td class="p-3">{{ a.condominio }}</td>
                    <td class="p-3">{{ a.offline }}</td>
                    <td class="p-3">{{ a.chamadosAutomaticos }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </div>

        <div class="card space-y-2 p-4" data-custo>
          <p class="eyebrow">Custo</p>
          @if (p.custo.escopo === 'condominio') {
            <p class="text-sm text-ink">Varreduras deste condomínio no período: <strong>{{ p.custo.varreduras }}</strong></p>
            <p class="text-xs text-ink-soft">{{ textoParadas(p) }}</p>
            <p class="text-xs text-ink-soft" data-custo-global>
              O custo do reconhecimento das fotos é global (não é separado por condomínio). Veja em "Todos os condomínios".
            </p>
          } @else {
            <p class="text-sm text-ink">Varreduras no período: <strong>{{ p.custo.varreduras }}</strong></p>
            <p class="text-xs text-ink-soft">{{ textoParadas(p) }}</p>
            <div data-custo-rekognition>
              <p class="text-sm text-ink">
                Reconhecimento das fotos: <strong>{{ usd(p.custo.estimativaUsd ?? 0) }}</strong>
                <span class="text-xs text-ink-soft">({{ brl(p.custo.estimativaUsd ?? 0) }}, estimativa com câmbio fixo de R$ 5,50)</span>
              </p>
              @if ((p.custo.rekognition ?? []).length === 0) {
                <p class="text-xs text-ink-soft">Nenhuma imagem enviada nos últimos dias.</p>
              } @else {
                <table class="mt-2 w-full text-left text-sm">
                  <thead class="text-xs text-ink-muted">
                    <tr>
                      <th class="p-2">Dia</th>
                      @for (o of origensImagem; track o) {
                        <th class="p-2">{{ rotuloOrigemImagem(o) }}</th>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    @for (l of imagensPorDia(p); track l.dia) {
                      <tr class="border-t border-line" [attr.data-dia]="l.dia">
                        <td class="p-2">{{ diaCurto(l.dia) }}</td>
                        @for (o of origensImagem; track o) {
                          <td class="p-2">{{ l.porOrigem[o] ?? 0 }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              }
            </div>
          }
        </div>

        <div class="card p-4" data-definicoes>
          <p class="eyebrow mb-2">Como ler estes números</p>
          <ul class="list-disc space-y-1 pl-5 text-xs text-ink-soft">
            @for (d of p.definicoes; track $index) {
              <li>{{ d }}</li>
            }
          </ul>
        </div>
      }
    </div>
  `,
})
export class CrmDiagnosticoIaComponent implements OnInit {
  private readonly api = inject(DiagnosticoCrmApi);
  readonly store = inject(CrmStore);
  /** Consulta em andamento: a nova cancela a anterior (resposta antiga não fica por cima). */
  private consulta?: Subscription;

  readonly periodos = [7, 30, 90];
  readonly origensImagem = ORIGENS_IMAGEM;
  readonly fraseSoNumeros = FRASE_SO_NUMEROS;
  readonly taxaPct = taxaPct;
  readonly pctDecimal = pctDecimal;
  readonly usd = usd;
  readonly brl = brl;

  readonly dias = signal(30);
  readonly idCondominio = signal<number | null>(null);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  readonly dados = signal<PlacarDiagnostico | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  ngOnInit(): void {
    this.carregar();
  }

  mudarPeriodo(d: number): void {
    this.dias.set(d);
    this.carregar();
  }

  mudarCondominio(valor: string): void {
    this.idCondominio.set(valor ? Number(valor) : null);
    this.carregar();
  }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    this.consulta?.unsubscribe();
    this.consulta = this.api.placar(this.dias(), this.idCondominio()).subscribe({
      next: (r) => {
        this.dados.set(r);
        this.carregando.set(false);
      },
      error: () => {
        this.erro.set('Não foi possível carregar o placar do diagnóstico.');
        this.carregando.set(false);
      },
    });
  }

  rotuloFicha(id: string): string {
    return ROTULO_FICHA[id] ?? id;
  }

  rotuloOrigemImagem(o: string): string {
    return ROTULO_ORIGEM_IMAGEM[o] ?? o;
  }

  temNuncaEncontra(p: PlacarDiagnostico): boolean {
    return p.fichas.some((f) => f.nuncaEncontra.length > 0);
  }

  temFalhaAoRodar(p: PlacarDiagnostico): boolean {
    return p.fichas.some((f) => f.maisFalhaAoRodar.length > 0);
  }

  textoParadas(p: PlacarDiagnostico): string {
    const por = p.custo.varredurasPorParada ?? {};
    const partes = PARADAS.filter((k) => (por[k] ?? 0) > 0).map((k) => `${por[k]} ${ROTULO_PARADA[k]}`);
    return partes.length ? `Como pararam: ${partes.join(', ')}.` : 'Nenhuma passada no período.';
  }

  /** Imagens por dia (mais recente primeiro), uma coluna por origem. */
  imagensPorDia(p: PlacarDiagnostico): Array<{ dia: string; porOrigem: Partial<Record<string, number>> }> {
    const mapa = new Map<string, Partial<Record<string, number>>>();
    for (const r of p.custo.rekognition ?? []) {
      const linha = mapa.get(r.dia) ?? {};
      linha[r.origem] = (linha[r.origem] ?? 0) + (Number(r.imagens) || 0);
      mapa.set(r.dia, linha);
    }
    return [...mapa.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([dia, porOrigem]) => ({ dia, porOrigem }));
  }

  diaCurto(dia: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
    return m ? `${m[3]}/${m[2]}` : dia;
  }
}
