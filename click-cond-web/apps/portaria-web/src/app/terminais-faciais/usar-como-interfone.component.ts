import { Component, DestroyRef, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { EstadoInterfoneFacial, InterfoneApi, ResultadoConfigFacial } from '../interfone/interfone.api';
import { ConfirmService } from '../shared/confirm.service';
import { ToastService } from '../shared/toast.service';

export type EstadoPasso = 'pendente' | 'andando' | 'ok' | 'erro' | 'opcional';
export type IdPasso = 'conta' | 'aparelho' | 'central' | 'teste';

export interface PassoInterfone {
  id: IdPasso;
  titulo: string;
  estado: EstadoPasso;
  msg: string;
}

/** Quantas vezes o console repete sozinho um comando "parcial" (lista telefônica grande, Desfazer com muitos contatos). */
const MAX_REPETICOES = 12;
/** IP fixo da central (o facial que não aceita domínio no campo do servidor usa este). */
export const IP_CENTRAL = '54.21.36.213';

/** Checklist novo: só a conta começa andando; o teste é opcional. */
export function passosIniciais(): PassoInterfone[] {
  return [
    { id: 'conta', titulo: 'Conta criada', estado: 'andando', msg: 'Criando a conta do facial na central…' },
    { id: 'aparelho', titulo: 'Aparelho configurado', estado: 'pendente', msg: '' },
    { id: 'central', titulo: 'Conectado à central', estado: 'pendente', msg: '' },
    {
      id: 'teste',
      titulo: 'Ligação de teste (opcional)',
      estado: 'opcional',
      msg: 'Num console de porteiro: Interfone → Ligar para o facial. Ou, no facial, digite o ramal de um apartamento.',
    },
  ];
}

/** Texto do passo "Aparelho configurado" depois de aplicar (ressalvas = conflitos ou avisos do agente). */
export function textoAparelhoOk(r: ResultadoConfigFacial): string {
  const partes = ['Conta SIP, ajustes de rede e vídeo e lista telefônica gravados no aparelho.'];
  if (r.conflitos?.length) partes.push(`Ramais já cadastrados à mão no facial (não mexidos): ${r.conflitos.join(', ')}.`);
  if (r.avisos?.length) partes.push(`Ressalvas: ${r.avisos.join(' ')}`);
  return partes.join(' ');
}

function mensagemHttp(e: unknown, padrao: string): string {
  const m = (e as HttpErrorResponse | null)?.error?.message;
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m) && m.length) return m.join(' ');
  return padrao;
}

/**
 * "Usar como interfone" no cartão do facial (Configurações → Terminais, só síndico). Um clique: marca o facial e
 * cria a conta SIP; o Agente Local guarda a cópia de segurança do aparelho e só então aplica a configuração (com os
 * ajustes da bancada) e a lista telefônica; o cartão acompanha o registro na central. Cada passo mostra o estado;
 * se algum falha, aparece o passo a passo manual (a senha só vai para a área de transferência, nunca para a tela) e
 * o "Desfazer" (reaplica a cópia). "Remover do interfone" só desmarca. Zoneless: tudo em signal.
 */
@Component({
  selector: 'app-usar-como-interfone',
  standalone: true,
  host: { class: 'block' },
  template: `
    <div class="border-t border-[var(--line-100)] pt-3 space-y-3" [attr.data-usar-interfone]="e().id">
      <div class="flex flex-wrap items-center gap-2">
        @if (e().interfone) {
          <span class="ps-tag" data-chip-interfone><span class="ps-dot ps-dot-ok"></span>Interfone</span>
          <span class="ps-tag" data-chip-central>
            <span class="ps-dot" [class.ps-dot-ok]="e().conectado" [class.ps-dot-danger]="!e().conectado"></span>
            {{ e().conectado ? 'Conectado à central' : 'Desconectado da central' }}
          </span>
        }
        <span class="flex-1"></span>
        @if (e().config_automatica) {
          <button type="button" class="ps-btn ps-btn-sm disabled:opacity-40" data-botao-usar [disabled]="ocupado()" (click)="usar()">
            {{ rodando() ? 'Configurando…' : e().interfone ? 'Configurar de novo' : 'Usar como interfone' }}
          </button>
        }
        @if (e().copia_em && e().config_automatica) {
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm disabled:opacity-40" data-botao-desfazer [disabled]="ocupado()" (click)="desfazer()">
            {{ desfazendo() ? 'Desfazendo…' : 'Desfazer' }}
          </button>
        }
        @if (e().interfone) {
          <button type="button" class="ps-btn ps-btn-danger ps-btn-sm disabled:opacity-40" data-botao-remover [disabled]="ocupado()" (click)="remover()">
            Remover do interfone
          </button>
        }
      </div>

      @if (passos(); as lista) {
        <ol class="space-y-1.5" data-checklist aria-live="polite">
          @for (p of lista; track p.id) {
            <li class="flex items-start gap-2 text-sm" [attr.data-passo]="p.id" [attr.data-estado]="p.estado">
              <span class="ps-dot mt-1.5 shrink-0"
                [class.ps-dot-ok]="p.estado === 'ok'"
                [class.ps-dot-danger]="p.estado === 'erro'"
                [class.ps-dot-warn]="p.estado === 'andando'"></span>
              <span class="min-w-0">
                <span class="font-medium">{{ p.titulo }}</span>
                <span class="ps-cap"> · {{ rotulo(p.estado) }}</span>
                @if (p.msg) {
                  <span class="block ps-cap">{{ p.msg }}</span>
                }
              </span>
            </li>
          }
        </ol>
      }

      @if (erroDesfazer()) {
        <p role="alert" class="ps-cap flex items-start gap-2" data-erro-desfazer>
          <span class="ps-dot ps-dot-danger mt-1.5 shrink-0"></span>{{ erroDesfazer() }}
        </p>
      }

      @if (manual()) {
        <div class="border border-[var(--line-100)] bg-[var(--bg-100)] p-3 space-y-2" data-manual>
          <p class="ps-label">Configurar à mão (passo a passo)</p>
          <dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            <div class="flex items-center justify-between gap-2 min-w-0">
              <dt class="ps-cap shrink-0">Servidor</dt>
              <dd class="flex items-center gap-1 min-w-0"><span class="truncate font-mono text-xs">{{ e().servidor }}</span>
                <button type="button" class="ps-ibtn" aria-label="Copiar servidor" (click)="copiar(e().servidor)">⧉</button></dd>
            </div>
            <div class="flex items-center justify-between gap-2 min-w-0">
              <dt class="ps-cap shrink-0">Porta</dt>
              <dd class="flex items-center gap-1"><span class="font-mono text-xs">{{ e().porta }}</span>
                <button type="button" class="ps-ibtn" aria-label="Copiar porta" (click)="copiar(e().porta)">⧉</button></dd>
            </div>
            <div class="flex items-center justify-between gap-2 min-w-0">
              <dt class="ps-cap shrink-0">Usuário</dt>
              <dd class="flex items-center gap-1"><span class="font-mono text-xs">{{ e().conta }}</span>
                <button type="button" class="ps-ibtn" aria-label="Copiar usuário" (click)="copiar(e().conta)">⧉</button></dd>
            </div>
            <div class="flex items-center justify-between gap-2 min-w-0">
              <dt class="ps-cap shrink-0">Senha</dt>
              <dd class="flex items-center gap-1"><span class="font-mono text-xs" data-senha-mascarada>••••••••</span>
                <button type="button" class="ps-ibtn" aria-label="Copiar senha" data-copiar-senha (click)="copiarSenha()">⧉</button></dd>
            </div>
          </dl>
          <ol class="list-decimal pl-5 space-y-1 text-sm">
            <li>Abra a interface web do facial (botão "Acessar Web GUI" acima): Intercomunicação → Configurações SIP.</li>
            <li>Habilite a Conta SIP 1 e preencha servidor, porta {{ e().porta }}, usuário (e usuário de autenticação, se pedir) e a senha (botão de copiar). Transporte UDP. Aplique. Se o facial não aceitar o domínio, use o IP {{ ipCentral }}.</li>
            <li>Desligue "Direct Call" (o botão do facial abre o teclado e o visitante digita o ramal). Se o facial não registrar: porta SIP local 5070 e "Route" desligado.</li>
            <li>Vídeo principal: H.264 Baseline, 768 kbit/s, 15 fps, GOP 30.</li>
            <li>Lista telefônica: baixe abaixo e importe no facial (Lista telefônica → Importar).</li>
            <li>Em até 1 minuto este cartão mostra "Conectado à central".</li>
          </ol>
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-baixar-lista (click)="baixarLista()">Baixar lista telefônica</button>
        </div>
      }
    </div>
  `,
})
export class UsarComoInterfoneComponent {
  private readonly api = inject(InterfoneApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  /** Estado do facial (signal: a tela é zoneless e o componente troca o estado depois de cada passo). */
  readonly e = signal<EstadoInterfoneFacial>(null as unknown as EstadoInterfoneFacial);
  @Input({ required: true }) set estado(v: EstadoInterfoneFacial) {
    if (v) this.e.set(v);
  }
  /** Estado novo do facial (o cartão de Terminais troca o dele). */
  @Output() readonly mudou = new EventEmitter<EstadoInterfoneFacial>();

  readonly ipCentral = IP_CENTRAL;
  readonly passos = signal<PassoInterfone[] | null>(null);
  readonly rodando = signal(false);
  readonly desfazendo = signal(false);
  readonly manual = signal(false);
  readonly erroDesfazer = signal<string | null>(null);

  /** Espera pelo registro na central (o serviço de voz informa a cada 60 s). Ajustáveis no teste. */
  intervaloRegistroMs = 10_000;
  prazoRegistroMs = 180_000;
  private destruido = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destruido = true));
  }

  ocupado(): boolean {
    return this.rodando() || this.desfazendo();
  }

  rotulo(e: EstadoPasso): string {
    return { pendente: 'pendente', andando: 'em andamento', ok: 'ok', erro: 'erro', opcional: 'opcional' }[e];
  }

  private passo(id: IdPasso, estado: EstadoPasso, msg: string): void {
    this.passos.update((l) => (l ?? passosIniciais()).map((p) => (p.id === id ? { ...p, estado, msg } : p)));
  }

  private falhou(id: IdPasso, msg: string): void {
    this.passo(id, 'erro', msg);
    this.manual.set(true);
    this.rodando.set(false);
  }

  private trocar(novo: EstadoInterfoneFacial): void {
    this.e.set(novo);
    this.mudou.emit(novo);
  }

  async usar(): Promise<void> {
    if (this.ocupado()) return;
    this.rodando.set(true);
    this.manual.set(false);
    this.erroDesfazer.set(null);
    this.passos.set(passosIniciais());

    // 1. Conta na central.
    try {
      this.trocar(await firstValueFrom(this.api.usarFacial(this.e().id)));
    } catch (e) {
      this.falhou('conta', mensagemHttp(e, 'Não foi possível criar a conta do facial.'));
      return;
    }
    this.passo('conta', 'ok', `Conta ${this.e().conta} criada na central.`);

    // 2. Cópia de segurança e configuração do aparelho pelo Agente Local.
    this.passo('aparelho', 'andando', 'Guardando a cópia de segurança da configuração do facial…');
    try {
      const copia = await firstValueFrom(this.api.copiaFacial(this.e().id));
      if (!copia.ok) {
        this.falhou('aparelho', `${copia.erro} Configure à mão pelo passo a passo abaixo.`);
        return;
      }
      this.trocar({ ...this.e(), copia_em: copia.copia_em });
      if (!(await this.aplicar())) return;
    } catch (e) {
      this.falhou('aparelho', `${mensagemHttp(e, 'O agente não respondeu.')} Nada foi aplicado sem a cópia; configure à mão pelo passo a passo abaixo.`);
      return;
    }

    // 3. Registro na central.
    await this.esperarCentral();
  }

  /** Aplica (repetindo o "parcial"); pergunta antes de substituir a conta SIP de outra central. */
  private async aplicar(): Promise<boolean> {
    let forcar = false;
    for (let i = 0; i < MAX_REPETICOES; i++) {
      this.passo('aparelho', 'andando', i === 0 ? 'Cópia guardada. Aplicando a configuração no facial…' : 'Gravando a lista telefônica…');
      const r = await firstValueFrom(this.api.configurarFacial(this.e().id, forcar));
      if (r?.ok && r.parcial) continue;
      if (r?.ok) {
        this.passo('aparelho', 'ok', textoAparelhoOk(r));
        return true;
      }
      if (r?.erro === 'sip_de_outro_servidor' && !forcar) {
        const sim = await this.confirm.ask({
          title: 'Substituir a conta SIP do facial?',
          message: `"${this.e().nome}" usa a conta SIP de ${r.servidor_atual || 'outra central'}. A cópia de segurança guardou a configuração de agora: dá para desfazer.`,
          confirmLabel: 'Substituir',
          variant: 'danger',
        });
        if (!sim) {
          this.falhou('aparelho', `O facial continua na conta SIP de ${r.servidor_atual || 'outra central'}; nada foi alterado.`);
          return false;
        }
        forcar = true;
        i--;
        continue;
      }
      this.falhou('aparelho', `${r?.erro?.trim() || 'O agente não conseguiu configurar o facial.'} Use "Desfazer" ou o passo a passo abaixo.`);
      return false;
    }
    this.falhou('aparelho', 'A lista telefônica não terminou de gravar. Clique em "Configurar de novo" para continuar.');
    return false;
  }

  private async esperarCentral(): Promise<void> {
    this.passo('central', 'andando', 'Esperando o facial conectar à central (até 3 minutos)…');
    const fim = Date.now() + this.prazoRegistroMs;
    while (!this.destruido) {
      try {
        const r = await firstValueFrom(this.api.estadoFaciais());
        const meu = r?.faciais?.find((f) => f.id === this.e().id);
        if (meu) this.trocar(meu);
        if (meu?.conectado) {
          this.passo('central', 'ok', 'O facial está registrado na central.');
          this.rodando.set(false);
          return;
        }
      } catch {
        /* tenta de novo no próximo intervalo */
      }
      if (Date.now() + this.intervaloRegistroMs > fim) break;
      await new Promise((r) => setTimeout(r, this.intervaloRegistroMs));
    }
    if (this.destruido) return;
    this.falhou(
      'central',
      'O facial não conectou à central em 3 minutos. Confira a rede da portaria e os dados abaixo; se preferir, use "Desfazer".',
    );
  }

  async desfazer(): Promise<void> {
    if (this.ocupado()) return;
    const sim = await this.confirm.ask({
      title: 'Desfazer o interfone neste facial?',
      message: `"${this.e().nome}" volta à configuração guardada antes do Prestare (conta SIP e vídeo) e deixa de chamar pelo interfone.`,
      confirmLabel: 'Desfazer',
      variant: 'danger',
    });
    if (!sim) return;
    this.desfazendo.set(true);
    this.erroDesfazer.set(null);
    try {
      for (let i = 0; i < MAX_REPETICOES; i++) {
        const r = await firstValueFrom(this.api.desfazerFacial(this.e().id));
        if (!r.ok) {
          this.erroDesfazer.set(`Não deu para desfazer: ${r.erro}`);
          return;
        }
        if (r.parcial) continue;
        this.passos.set(null);
        this.manual.set(false);
        this.trocar({ ...this.e(), interfone: false, conectado: false });
        this.toast.success(
          r.avisos.length ? `Configuração de antes reaplicada, com ressalvas: ${r.avisos.join(' ')}` : 'Configuração de antes reaplicada no facial.',
        );
        return;
      }
      this.erroDesfazer.set('O Desfazer não terminou (muitos contatos). Clique de novo para continuar.');
    } catch (e) {
      this.erroDesfazer.set(mensagemHttp(e, 'Não foi possível desfazer agora.'));
    } finally {
      this.desfazendo.set(false);
    }
  }

  async remover(): Promise<void> {
    if (this.ocupado()) return;
    const sim = await this.confirm.ask({
      title: 'Remover do interfone?',
      message: `"${this.e().nome}" deixa de chamar as unidades. O aparelho não é mexido (a cópia de segurança fica guardada).`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!sim) return;
    try {
      this.trocar(await firstValueFrom(this.api.removerDoInterfone(this.e().id)));
      this.passos.set(null);
      this.manual.set(false);
      this.toast.success('Facial removido do interfone.');
    } catch (e) {
      this.toast.error(mensagemHttp(e, 'Não foi possível remover do interfone.'));
    }
  }

  /** A senha vai direto para a área de transferência: nunca aparece na tela. */
  copiarSenha(): void {
    this.api.senhaFacial(this.e().id).subscribe({
      next: (r) => this.copiar(r?.senha, 'Senha copiada.'),
      error: (e) => this.toast.error(mensagemHttp(e, 'Não foi possível copiar a senha.')),
    });
  }

  copiar(texto: string | number | null | undefined, ok = 'Copiado.'): void {
    const v = String(texto ?? '');
    if (!v) return;
    const clip = (globalThis.navigator as Navigator | undefined)?.clipboard;
    if (!clip?.writeText) {
      this.toast.error('O navegador não deixou copiar.');
      return;
    }
    clip.writeText(v).then(
      () => this.toast.success(ok),
      () => this.toast.error('O navegador não deixou copiar.'),
    );
  }

  baixarLista(): void {
    this.api.listaTelefonica(this.e().id).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lista-telefonica-${this.e().nome.replace(/[^\w-]+/g, '-').toLowerCase() || this.e().id}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: () => this.toast.error('Não foi possível baixar a lista telefônica.'),
    });
  }
}
