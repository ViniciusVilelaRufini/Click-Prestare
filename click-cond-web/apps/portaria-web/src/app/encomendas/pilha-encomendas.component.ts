import { chaveBloco } from '../shared/bloco-label.util';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { Apartamento } from '../apartamentos/apartamentos.service';
import { ServerClockService } from '../core/server-clock.service';
import { ConfirmService } from '../shared/confirm.service';
import { fecharComEsc } from '../shared/fechar-com-esc';
import { SeletorApartamentoComponent } from '../shared/seletor-apartamento.component';
import { Encomenda, EncomendasApi } from './encomendas.service';
import { LeituraEtiqueta, reduzirImagem } from './foto-encomenda';

/** Pacote na conferência. `incerto`: o envio falhou sem resposta, então pode ter sido gravado. */
export interface PacotePilha {
  chave: number;
  /** O que a etiqueta dizia, para o porteiro comparar com o volume. */
  etiqueta: string | null;
  idApartamento: number;
  descricao: string;
  recebido_de: string;
  codigo_rastreio: string;
  erro: string | null;
  incerto: boolean;
}

export interface ResultadoPilha {
  registradas: number;
  /** Registradas cuja unidade não tem ninguém com aviso ligado. */
  semAviso: number;
}

const ERRO_FOTO = 'Não foi possível abrir a foto.';
const NADA_LIDO = 'Não consegui ler nenhuma etiqueta. Tente mais de perto, com as etiquetas viradas para a câmera, ou adicione os pacotes à mão.';
/** Janela em que uma encomenda igual, que não estava na lista, é a do envio que ficou sem resposta. */
const JANELA_REENVIO_MS = 15 * 60_000;

const texto = (v: string | null | undefined) => (v ?? '').trim();
const rastreio = (v: string | null | undefined) => texto(v).replace(/\W/g, '').toUpperCase();
const unidade = (apto: string | null | undefined, bloco: string | null | undefined) => `${chaveBloco(bloco)}|${texto(apto)}`;

/**
 * Gaveta "Várias de uma vez": uma foto da pilha vira uma lista. O porteiro confere, corrige e só então
 * registra; cada pacote registrado sai da lista e o que falhou fica para tentar de novo.
 * A foto da pilha não vai para as encomendas: mostraria a etiqueta de um morador para os outros.
 */
@Component({
  selector: 'app-pilha-encomendas',
  standalone: true,
  imports: [FormsModule, SeletorApartamentoComponent],
  template: `
    <div class="ps-scrim on" (click)="fechar()"></div>
    <div class="ps-drawer on" data-testid="pilha-encomendas">
      <div class="ps-drawer-head gap-3">
        <h2 class="ps-h2 truncate">Várias encomendas de uma vez</h2>
        <button type="button" (click)="fechar()" [disabled]="salvando()" class="ps-ibtn" aria-label="Fechar">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>

      <div class="ps-drawer-body">
        <div class="space-y-2">
          <p class="text-xs text-[var(--ink-muted)]">Tire uma foto com as etiquetas viradas para a câmera (até 12 pacotes). A foto não é guardada.</p>
          <input #foto type="file" accept="image/*" capture="environment" class="hidden" aria-label="Foto da pilha" (change)="onFoto($event)" />
          <div class="flex gap-2 flex-wrap">
            <button type="button" class="ps-btn ps-btn-sec" [disabled]="lendo() || salvando()" (click)="foto.click()">
              {{ lendo() ? 'Lendo etiquetas…' : pacotes().length ? 'Ler outra foto' : 'Tirar foto da pilha' }}
            </button>
            <button type="button" class="ps-btn ps-btn-sec" [disabled]="salvando()" (click)="adicionar()">Adicionar pacote</button>
          </div>
        </div>

        @if (aviso()) {
          <p class="text-xs text-[var(--ink-muted)]" role="status" data-testid="pilha-aviso">{{ aviso() }}</p>
        }
        @if (registradas()) {
          <p class="text-xs text-[var(--ink)] font-medium" role="status" data-testid="pilha-registradas">{{ registradas() === 1 ? '1 encomenda registrada' : registradas() + ' encomendas registradas' }}.</p>
        }

        @for (p of pacotes(); track p.chave; let i = $index) {
          <div class="p-3 border space-y-2.5" [style.border-color]="p.erro ? 'var(--signal-danger)' : 'var(--line-100)'" data-testid="pilha-item">
            <div class="flex items-start justify-between gap-2">
              <p class="text-xs text-[var(--ink-muted)] min-w-0">
                <span class="font-semibold text-[var(--ink)]">Pacote {{ i + 1 }}</span>
                @if (p.etiqueta) { · etiqueta: {{ p.etiqueta }} }
              </p>
              <button type="button" class="text-[11px] text-[var(--signal-danger)] hover:underline shrink-0" [disabled]="salvando()" [attr.aria-label]="'Remover pacote ' + (i + 1)" (click)="remover(p.chave)">Remover</button>
            </div>
            <div>
              <span class="ps-label mb-1.5 block">Unidade *</span>
              <app-seletor-apartamento [apartamentos]="apartamentos()" [valor]="p.idApartamento" [invalido]="!p.idApartamento" (valorChange)="mudar(p.chave, { idApartamento: $event })" />
            </div>
            <label class="block">
              <span class="ps-label mb-1.5 block">Descrição *</span>
              <span class="ps-field"><input [ngModel]="p.descricao" (ngModelChange)="mudar(p.chave, { descricao: $event })" [disabled]="salvando() || p.incerto" maxlength="200" /></span>
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="block">
                <span class="ps-label mb-1.5 block">Transportadora</span>
                <span class="ps-field"><input [ngModel]="p.recebido_de" (ngModelChange)="mudar(p.chave, { recebido_de: $event })" [disabled]="salvando() || p.incerto" /></span>
              </label>
              <label class="block">
                <span class="ps-label mb-1.5 block">Rastreio</span>
                <span class="ps-field"><input [ngModel]="p.codigo_rastreio" (ngModelChange)="mudar(p.chave, { codigo_rastreio: $event })" [disabled]="salvando() || p.incerto" /></span>
              </label>
            </div>
            @if (p.erro) {
              <p class="text-xs text-[var(--signal-danger)]" role="alert" data-testid="pilha-erro">{{ p.erro }}</p>
            }
          </div>
        }
      </div>

      <div class="ps-drawer-foot">
        <button type="button" (click)="fechar()" [disabled]="salvando()" class="ps-btn ps-btn-sec disabled:opacity-50">{{ registradas() && !pacotes().length ? 'Fechar' : 'Cancelar' }}</button>
        <button type="button" (click)="registrar()" [disabled]="salvando() || lendo() || !pacotes().length" class="ps-btn disabled:opacity-50" data-testid="pilha-registrar">
          {{ salvando() ? 'Registrando…' : pacotes().length > 1 ? 'Registrar ' + pacotes().length + ' encomendas' : 'Registrar encomenda' }}
        </button>
      </div>
    </div>
  `,
})
export class PilhaEncomendasComponent {
  private readonly api = inject(EncomendasApi);
  private readonly confirm = inject(ConfirmService);
  private readonly relogio = inject(ServerClockService);

  readonly apartamentos = input<Apartamento[]>([]);
  /** Encomendas que a tela já tem (para não registrar de novo o mesmo rastreio). */
  readonly existentes = input<Encomenda[]>([]);
  readonly fechada = output<ResultadoPilha>();

  readonly pacotes = signal<PacotePilha[]>([]);
  readonly lendo = signal(false);
  readonly salvando = signal(false);
  readonly aviso = signal<string | null>(null);
  readonly registradas = signal(0);
  private semAviso = 0;
  private chave = 0;
  private leitura = 0;
  private perguntando = false;
  /** Ids que esta gaveta já registrou: nunca servem de prova para outro pacote. */
  private readonly meusIds = new Set<number>();
  /** Aguardando que já existiam antes do 1º envio de cada pacote incerto. */
  private readonly idsAntes = new Map<number, Set<number>>();

  private readonly aguardando = computed(() => this.existentes().filter((e) => e.status === 'Aguardando'));

  constructor() {
    fecharComEsc(() => true, () => void this.fechar(), 1);
  }

  async onFoto(ev: Event): Promise<void> {
    const campo = ev.target as HTMLInputElement;
    const arquivo = campo.files?.[0];
    campo.value = '';
    if (!arquivo || this.lendo()) return;
    const vez = ++this.leitura;
    this.aviso.set(null);
    this.lendo.set(true);
    let imagem: string;
    try {
      // Maior que a foto de um volume só: cada etiqueta ocupa um pedaço da imagem.
      imagem = await reduzirImagem(arquivo, 2000, 0.85);
    } catch {
      this.lendo.set(false);
      this.aviso.set(ERRO_FOTO);
      return;
    }
    this.api.lerPilha(imagem).subscribe({
      next: ({ pacotes }) => {
        if (vez !== this.leitura) return;
        this.lendo.set(false);
        const novos = (pacotes ?? []).map((p) => this.daEtiqueta(p));
        // Outra foto da mesma pilha: o rastreio que já está na lista não entra duas vezes.
        const naLista = new Set(this.pacotes().map((p) => rastreio(p.codigo_rastreio)).filter(Boolean));
        const entram = novos.filter((p) => !naLista.has(rastreio(p.codigo_rastreio)));
        this.pacotes.update((l) => [...l, ...entram]);
        const repetidos = novos.length - entram.length;
        this.aviso.set(
          !novos.length
            ? NADA_LIDO
            : `${novos.length === 1 ? '1 pacote lido' : `${novos.length} pacotes lidos`}. Confira cada um antes de registrar.` +
                (repetidos ? ` ${repetidos === 1 ? '1 já estava' : `${repetidos} já estavam`} na lista.` : ''),
        );
      },
      error: (e: unknown) => {
        if (vez !== this.leitura) return;
        this.lendo.set(false);
        this.aviso.set(
          e instanceof HttpErrorResponse && e.status === 429
            ? 'Limite diário de leituras atingido. Adicione os pacotes à mão.'
            : 'Não deu para ler a foto. Tente de novo ou adicione os pacotes à mão.',
        );
      },
    });
  }

  private daEtiqueta({ leitura: l, destinatario: d }: LeituraEtiqueta): PacotePilha {
    const apto = d ? this.apartamentos().find((a) => unidade(a.apto, a.bloco) === unidade(d.apto, d.bloco)) : undefined;
    const lida = [l.nome, l.apto && `apto ${l.apto}`, l.bloco && `bloco ${l.bloco}`].filter(Boolean).join(', ');
    return {
      ...this.vazio(),
      etiqueta: lida || null,
      idApartamento: apto?.id ?? 0,
      descricao: l.descricao ?? 'Pacote',
      recebido_de: l.transportadora ?? '',
      codigo_rastreio: l.codigo_rastreio ?? '',
    };
  }

  private vazio(): PacotePilha {
    return { chave: ++this.chave, etiqueta: null, idApartamento: 0, descricao: 'Pacote', recebido_de: '', codigo_rastreio: '', erro: null, incerto: false };
  }

  adicionar(): void {
    this.pacotes.update((l) => [...l, this.vazio()]);
  }

  remover(chave: number): void {
    if (this.salvando()) return;
    this.tirar(chave);
  }

  private tirar(chave: number): void {
    this.pacotes.update((l) => l.filter((p) => p.chave !== chave));
  }

  mudar(chave: number, campos: Partial<PacotePilha>): void {
    // O incerto é procurado na lista do servidor como foi enviado: mudar agora esconderia o que já gravou.
    if (this.salvando() || this.pacotes().find((p) => p.chave === chave)?.incerto) return;
    this.atualizar(chave, { ...campos, erro: null });
  }

  private atualizar(chave: number, campos: Partial<PacotePilha>): void {
    this.pacotes.update((l) => l.map((p) => (p.chave === chave ? { ...p, ...campos } : p)));
  }

  /** Erro que impede o envio; null = pode registrar. */
  private invalido(p: PacotePilha, rastreiosDoLote: Set<string>): string | null {
    if (!p.idApartamento) return 'Escolha a unidade.';
    if (!texto(p.descricao)) return 'Informe a descrição.';
    const r = rastreio(p.codigo_rastreio);
    if (!r) return null;
    if (rastreiosDoLote.has(r)) return 'Este rastreio está repetido na lista.';
    rastreiosDoLote.add(r);
    // O incerto pode ser justamente o que já está na lista: quem decide é a conferência do reenvio.
    if (!p.incerto && this.aguardando().some((e) => rastreio(e.codigo_rastreio) === r)) {
      return 'Este rastreio já está registrado, aguardando retirada. Se for o mesmo pacote, remova.';
    }
    return null;
  }

  async registrar(): Promise<void> {
    if (this.salvando() || this.lendo() || !this.pacotes().length) return;
    this.aviso.set(null);
    // Tudo conferido antes do primeiro envio: nada é registrado com a lista pela metade.
    const doLote = new Set<string>();
    this.pacotes.update((l) => l.map((p) => ({ ...p, erro: this.invalido(p, doLote) })));
    if (this.pacotes().some((p) => p.erro)) {
      this.aviso.set('Corrija os pacotes marcados para registrar.');
      return;
    }
    this.salvando.set(true);
    for (const p of this.pacotes()) await this.registrarUm(p);
    this.salvando.set(false);
    if (!this.pacotes().length) this.concluir();
    else this.aviso.set('Os pacotes que ficaram na lista não foram registrados. Tente de novo.');
  }

  private async registrarUm(p: PacotePilha): Promise<void> {
    const apto = this.apartamentos().find((a) => a.id === p.idApartamento);
    if (!apto) {
      this.atualizar(p.chave, { erro: 'Escolha a unidade.' });
      return;
    }
    if (p.incerto && (await this.resolverIncerto(p, apto)) !== 'nao-gravado') return;
    if (!this.idsAntes.has(p.chave)) this.idsAntes.set(p.chave, new Set(this.aguardando().map((e) => e.id)));
    try {
      const r = await firstValueFrom(
        this.api.create({
          descricao: texto(p.descricao),
          destinatario_apto: apto.apto,
          destinatario_bloco: apto.bloco || '',
          ...(texto(p.recebido_de) && { recebido_de: texto(p.recebido_de) }),
          ...(texto(p.codigo_rastreio) && { codigo_rastreio: texto(p.codigo_rastreio) }),
        }),
      );
      this.registrado(p.chave, r);
    } catch (e: any) {
      // 4xx: o servidor recusou, nada foi gravado. Sem resposta ou 5xx: pode ter gravado.
      if (e?.status >= 400 && e.status < 500) {
        const m = e?.error?.message;
        this.atualizar(p.chave, { erro: (Array.isArray(m) ? m.join(', ') : m) || 'Não foi possível registrar.' });
        return;
      }
      this.atualizar(p.chave, { incerto: true });
      await this.resolverIncerto(p, apto);
    }
  }

  /** Procura na lista do servidor a encomenda do envio que ficou sem resposta, para não registrar em dobro. */
  private async resolverIncerto(p: PacotePilha, apto: Apartamento): Promise<'gravado' | 'nao-gravado' | 'sem-resposta'> {
    const antes = this.idsAntes.get(p.chave) ?? new Set<number>();
    try {
      const lista = await firstValueFrom(this.api.list('Aguardando', { leve: true }));
      const desde = this.relogio.agora().getTime() - JANELA_REENVIO_MS;
      const minha = lista.find(
        (e) =>
          !antes.has(e.id) &&
          !this.meusIds.has(e.id) &&
          unidade(e.destinatario_apto, e.destinatario_bloco) === unidade(apto.apto, apto.bloco) &&
          texto(e.descricao) === texto(p.descricao) &&
          rastreio(e.codigo_rastreio) === rastreio(p.codigo_rastreio) &&
          new Date(e.recebido_em).getTime() >= desde,
      );
      if (minha) {
        this.registrado(p.chave, minha);
        return 'gravado';
      }
      this.atualizar(p.chave, { incerto: false, erro: 'Não foi registrada (falha no servidor). Tente de novo.' });
      return 'nao-gravado';
    } catch {
      this.atualizar(p.chave, { erro: 'Sem resposta do servidor. Ao tentar de novo, confiro antes se já foi registrada.' });
      return 'sem-resposta';
    }
  }

  private registrado(chave: number, e: Encomenda): void {
    this.meusIds.add(e.id);
    this.registradas.update((n) => n + 1);
    if (e.avisados === 0) this.semAviso++;
    this.tirar(chave);
  }

  async fechar(): Promise<void> {
    if (this.salvando() || this.perguntando) return;
    if (this.pacotes().length) {
      this.perguntando = true;
      const n = this.pacotes().length;
      const ok = await this.confirm.ask({
        title: 'Fechar sem registrar?',
        message: n === 1 ? '1 pacote da lista ainda não foi registrado.' : `${n} pacotes da lista ainda não foram registrados.`,
        confirmLabel: 'Fechar',
        cancelLabel: 'Continuar conferindo',
        variant: 'danger',
      });
      this.perguntando = false;
      if (!ok) return;
    }
    this.concluir();
  }

  private concluir(): void {
    this.leitura++;
    this.fechada.emit({ registradas: this.registradas(), semAviso: this.semAviso });
  }
}
