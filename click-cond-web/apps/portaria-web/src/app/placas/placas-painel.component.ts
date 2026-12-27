import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { rotuloUnidade } from '../shared/bloco-label.util';
import { RealtimeService } from '../shared/realtime.service';
import { Pessoa, VisitantesService } from '../visitantes/visitantes.service';
import { ConsultaPlaca, LeituraPlaca, PlacasService, QuemDaPlaca } from './placas.service';

const MAX_LINHAS = 6;

/**
 * Carros que a câmera de placa (LPR) leu: placa, cor, tipo e de quem é. Só informa, nunca abre o portão.
 * Some quando o condomínio não tem câmera de placa nem leitura recente.
 */
@Component({
  selector: 'app-placas-painel',
  standalone: true,
  imports: [DatePipe, FormsModule],
  template: `
@if (visivel()) {
  <div class="ps-panel" data-teste="placas-painel">
    <div class="ps-panel-head"><h2 class="ps-h2">Carros no portão</h2></div>
    <div class="p-4 flex flex-col gap-3">
      <form class="flex gap-2" (ngSubmit)="consultar()">
        <label class="ps-field flex-1 min-w-0"><input class="uppercase" name="placa" maxlength="8" autocomplete="off" placeholder="Consultar placa"
               aria-label="Consultar placa" [ngModel]="digitada()" (ngModelChange)="digitada.set($event)" /></label>
        <button type="submit" class="ps-btn" [disabled]="ocupado() || digitada().trim().length < 7">Consultar</button>
      </form>
      @if (consulta(); as c) {
        <p class="text-sm" role="status" data-teste="placa-consulta">
          <b>{{ c.placa }}</b>: {{ descrever(c) }}.
          {{ c.ultima_em ? 'Última passagem em ' + (c.ultima_em | date: 'dd/MM HH:mm') + '.' : 'Nenhuma passagem nos últimos 90 dias.' }}
        </p>
      }
      @if (erro()) { <p class="text-sm text-[var(--signal-danger)]" role="alert">{{ erro() }}</p> }

      @for (l of leituras(); track l.id) {
        <div class="flex flex-col gap-1 border-t border-[var(--line-100)] pt-3" [attr.data-placa]="l.placa">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <b class="tabular-nums tracking-wide">{{ l.placa }}</b>
            <span class="ps-cap">{{ l.ultima_em | date: 'HH:mm' }} · {{ l.camera }}</span>
          </div>
          <span class="ps-tag self-start"><span class="ps-dot" [class.ps-dot-ok]="l.situacao !== 'desconhecido'" [class.ps-dot-warn]="l.situacao === 'desconhecido'"></span>{{ descrever(l) }}</span>
          @if (carro(l)) { <span class="ps-cap">{{ carro(l) }}</span> }
          @if (l.parecida) { <span class="ps-cap">A câmera leu {{ l.placa_lida }}. Confira a placa no carro.</span> }
          @if (l.cor_diverge) { <span class="ps-cap text-[var(--signal-danger)]">Cor diferente do cadastro ({{ l.cor_cadastrada }}). Confira o carro.</span> }
          @if (l.situacao === 'desconhecido') {
            @if (ligando() === l.id) {
              <label class="ps-field"><input name="busca" autocomplete="off" placeholder="Nome do visitante" aria-label="Buscar visitante para esta placa"
                     [ngModel]="termo()" (ngModelChange)="buscar($event)" [ngModelOptions]="{ standalone: true }" /></label>
              @for (p of achados(); track p.id_pessoa) {
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm !justify-start" [disabled]="ocupado()" (click)="ligar(l.placa, p)">{{ p.nome }}</button>
              } @empty {
                @if (buscou()) { <span class="ps-cap">Ninguém com esse nome. Cadastre o visitante primeiro.</span> }
              }
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm self-start" (click)="fechar()">Cancelar</button>
            } @else {
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm self-start" (click)="abrir(l.id)">Vincular a visitante</button>
            }
          } @else if (l.situacao === 'conhecido') {
            <button type="button" class="ps-btn ps-btn-sec ps-btn-sm self-start" [disabled]="ocupado()" (click)="desligar(l.placa)">Desvincular placa</button>
          }
        </div>
      } @empty {
        <p class="ps-cap">Nenhum carro lido nas últimas 12 horas.</p>
      }
    </div>
  </div>
}
  `,
})
export class PlacasPainelComponent implements OnInit, OnDestroy {
  private readonly placas = inject(PlacasService);
  private readonly visitantes = inject(VisitantesService);
  private readonly realtime = inject(RealtimeService);

  readonly visivel = signal(false);
  readonly leituras = signal<LeituraPlaca[]>([]);
  readonly digitada = signal('');
  readonly consulta = signal<ConsultaPlaca | null>(null);
  readonly erro = signal('');
  readonly ocupado = signal(false);
  readonly ligando = signal<number | null>(null);
  readonly termo = signal('');
  readonly achados = signal<Pessoa[]>([]);
  readonly buscou = signal(false);

  private parar?: () => void;
  private espera?: ReturnType<typeof setTimeout>;
  private pedido = 0;

  ngOnInit(): void {
    this.parar = this.realtime.on('placa:lida', (l: unknown) => this.chegou(l as LeituraPlaca));
    void this.carregar();
  }

  ngOnDestroy(): void {
    this.parar?.();
    clearTimeout(this.espera);
  }

  async carregar(): Promise<void> {
    try {
      const r = await firstValueFrom(this.placas.recentes());
      // O que chegou ao vivo durante a carga não pode sumir.
      const vindos = new Set(r.leituras.map((l) => l.id));
      const juntas = [...this.leituras().filter((l) => !vindos.has(l.id)), ...r.leituras];
      this.leituras.set(juntas.sort((a, b) => b.id - a.id).slice(0, MAX_LINHAS));
      this.visivel.set(r.tem_camera || juntas.length > 0);
    } catch {
      // Sem leitura agora: fica o que já estava na tela.
    }
  }

  private chegou(l: LeituraPlaca): void {
    if (!l?.id || !l.placa) return;
    this.leituras.update((atual) => [l, ...atual.filter((x) => x.id !== l.id)].slice(0, MAX_LINHAS));
    this.visivel.set(true);
  }

  descrever(q: QuemDaPlaca): string {
    const unidade = q.apto ? rotuloUnidade(q.bloco, q.apto) : '';
    const quem = [q.nome, unidade].filter(Boolean).join(', ');
    const rotulo = { morador: 'Morador', visitante: 'Visitante com vaga liberada', conhecido: 'Visitante já conhecido', desconhecido: 'Desconhecido' }[q.situacao];
    return quem ? `${rotulo}: ${quem}` : rotulo;
  }

  carro(l: LeituraPlaca): string {
    return [l.tipo, l.marca, l.cor].filter(Boolean).join(' · ');
  }

  async consultar(): Promise<void> {
    await this.executar(async () => {
      this.consulta.set(null);
      this.consulta.set(await firstValueFrom(this.placas.consultar(this.digitada().trim())));
    }, 'Não deu para consultar a placa.');
  }

  abrir(id: number): void {
    this.fechar();
    this.ligando.set(id);
  }

  fechar(): void {
    clearTimeout(this.espera);
    this.pedido++;
    this.ligando.set(null);
    this.termo.set('');
    this.achados.set([]);
    this.buscou.set(false);
  }

  buscar(termo: string): void {
    this.termo.set(termo);
    clearTimeout(this.espera);
    const pedido = ++this.pedido;
    this.buscou.set(false);
    if (termo.trim().length < 3) {
      this.achados.set([]);
      return;
    }
    this.espera = setTimeout(async () => {
      try {
        const r = await firstValueFrom(this.visitantes.listarPessoas(termo.trim()));
        if (pedido !== this.pedido) return;
        this.achados.set(r.filter((p) => p.id_pessoa).slice(0, 5));
        this.buscou.set(true);
      } catch {
        if (pedido === this.pedido) this.erro.set('Não deu para buscar o visitante.');
      }
    }, 300);
  }

  async ligar(placa: string, p: Pessoa): Promise<void> {
    await this.executar(async () => {
      this.aplicar(placa, await firstValueFrom(this.placas.ligar(placa, p.id_pessoa as number)));
      this.fechar();
    }, 'Não deu para vincular a placa.');
  }

  async desligar(placa: string): Promise<void> {
    await this.executar(async () => {
      await firstValueFrom(this.placas.desligar(placa));
      await this.carregar();
    }, 'Não deu para desvincular a placa.');
  }

  private aplicar(placa: string, q: QuemDaPlaca): void {
    this.leituras.update((ls) => ls.map((l) => (l.placa === placa ? { ...l, ...q } : l)));
  }

  private async executar(acao: () => Promise<void>, falha: string): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.erro.set('');
    try {
      await acao();
    } catch (e: any) {
      const m = e?.error?.message;
      this.erro.set(typeof m === 'string' && e?.status < 500 ? m : falha);
    } finally {
      this.ocupado.set(false);
    }
  }
}
