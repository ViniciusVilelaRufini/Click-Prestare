import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ConfirmService } from '../../shared/confirm.service';
import { fecharComEsc } from '../../shared/fechar-com-esc';
import { ToastService } from '../../shared/toast.service';
import { LIVEVIEW_LOCAL } from '../fonte-facial';
import { Aviso, AvisosMonitoramentoService, CameraCadastrada } from './avisos.service';
import { VigiaService, temRegra } from './vigia.service';

type Tipo = CameraCadastrada['tipo'];
interface Linha {
  tipo: Tipo;
  nome: string;
  camera: CameraCadastrada | null;
}
interface Formulario {
  id: number | null;
  tipo: Tipo;
  nome: string;
  fabricante: string;
  ip: string;
  porta: string;
  canal: string;
  api_user: string;
  api_password: string;
  temSenha: boolean;
  area: string;
  parado: boolean;
  paradoSeg: string;
  paradoDe: string;
  paradoAte: string;
  semImagem: boolean;
  carona: boolean;
  passagem: string;
}

/** Sem notícia da câmera IP por este tempo, o agente não está lendo. */
const NOTICIA_VELHA_MS = 3 * 60_000;
/** Com a tela aberta, o estado das câmeras se renova neste ritmo. */
const RENOVAR_MS = 30_000;
const NO_HISTORICO = 20;
const SITUACAO: Record<Aviso['situacao'], string> = {
  aberto: 'Aberto',
  ok: 'Tudo certo',
  ocorrencia: 'Virou ocorrência',
  voltou: 'A imagem voltou',
  sem_resposta: 'Sem resposta',
};

/** O que a câmera avisa, em uma linha. */
export function resumoDasRegras(c: CameraCadastrada | null): string {
  if (!c) return 'Sem avisos configurados';
  const r: string[] = [];
  if (c.area_nome) r.push(`pessoa em ${c.area_nome} fora do horário`);
  if (c.avisar_parado) {
    const tempo = c.parado_seg % 60 ? `${c.parado_seg} s` : `${c.parado_seg / 60} min`;
    r.push(`alguém parado por ${tempo}${c.parado_de === c.parado_ate ? '' : `, das ${c.parado_de} às ${c.parado_ate}`}`);
  }
  if (c.avisar_carona && c.id_device_passagem) r.push('carona');
  if (c.avisar_sem_imagem) r.push('câmera sem imagem');
  return r.length ? `Avisa: ${r.join('; ')}` : 'Sem avisos configurados';
}

/** Câmeras do Monitoramento, o que cada uma avisa e os últimos avisos. Só o síndico configura. */
@Component({
  selector: 'app-cameras-avisos',
  standalone: true,
  host: { class: 'block' },
  imports: [DatePipe],
  template: `
    @if (svc.cadastro(); as cad) {
      <div class="grid grid-cols-1 min-[1100px]:grid-cols-2 gap-5 items-start">
        <section class="ps-panel" aria-label="Câmeras e avisos">
          <div class="ps-panel-head">
            <h2 class="ps-h2">Câmeras e avisos</h2>
            @if (cad.pode_editar) {
              <button type="button" class="ps-btn ps-btn-sm" data-teste="nova-camera" (click)="abrir({ tipo: 'ip', nome: '', camera: null })">Adicionar câmera IP</button>
            }
          </div>
          <ul data-teste="cameras">
            @for (l of linhas(); track l.camera?.id ?? l.tipo) {
              <li class="flex items-center gap-3 px-5 py-3 border-b border-[var(--line-100)] last:border-b-0 flex-wrap">
                <span class="min-w-0 flex-1 basis-[220px]">
                  <span class="block text-sm">{{ l.nome }}</span>
                  <span class="ps-cap block">{{ resumo(l.camera) }}</span>
                  <span class="ps-cap flex items-center gap-2 mt-1">
                    <span class="ps-dot shrink-0" [class.ps-dot-ok]="estado(l).cor === 'ok'" [class.ps-dot-danger]="estado(l).cor === 'erro'"></span>{{ estado(l).texto }}
                  </span>
                </span>
                @if (l.tipo === 'ip' && l.camera) {
                  <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="verImagem(l.camera)">{{ vendo() === l.camera.id ? 'Fechar imagem' : 'Ver imagem' }}</button>
                }
                @if (cad.pode_editar) {
                  <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" [attr.aria-label]="'Configurar ' + l.nome" (click)="abrir(l)">Configurar</button>
                }
                @if (l.camera && vendo() === l.camera.id) {
                  <div class="basis-full aspect-video bg-black flex items-center justify-center">
                    @if (semVideo()) {
                      <p class="px-6 text-sm text-white text-center" role="status">A imagem ao vivo aparece no computador onde o agente da Prestare está instalado.</p>
                    } @else {
                      <img [src]="video(l.camera.id)" [alt]="'Imagem ao vivo: ' + l.nome" class="w-full h-full object-contain" (error)="semVideo.set(true)" />
                    }
                  </div>
                }
              </li>
            }
          </ul>
        </section>

        <section class="ps-panel" aria-label="Últimos avisos">
          <div class="ps-panel-head"><h2 class="ps-h2">Últimos avisos</h2></div>
          <ul class="max-h-[50vh] overflow-y-auto" data-teste="historico">
            @for (a of historico(); track a.id) {
              <li class="flex gap-3 px-5 py-3 border-b border-[var(--line-100)] last:border-b-0">
                @if (a.foto) {
                  <a [href]="a.foto" target="_blank" rel="noopener" class="shrink-0" [attr.aria-label]="'Abrir a foto: ' + a.texto"><img [src]="a.foto" alt="" loading="lazy" class="w-16 h-12 object-cover bg-black" /></a>
                }
                <span class="min-w-0">
                  <span class="block text-sm">{{ a.texto }}</span>
                  <span class="ps-cap">{{ a.criado_em | date: 'dd/MM HH:mm' : '-0300' }} · {{ a.camera_nome }} · {{ situacao[a.situacao] }}{{ a.resolvido_por ? ' (' + a.resolvido_por + ')' : '' }}</span>
                </span>
              </li>
            } @empty {
              <li class="px-5 py-4 text-sm text-[var(--ink-muted)]">Nenhum aviso nos últimos 30 dias.</li>
            }
          </ul>
        </section>
      </div>
    }

    @if (form(); as f) {
      <div class="ps-scrim on" (click)="fechar()"></div>
      <form class="ps-modal on !w-[min(560px,calc(100%-32px))]" role="dialog" aria-modal="true" aria-label="Configurar câmera" (submit)="$event.preventDefault(); salvar()">
        <h2 class="ps-h2">{{ f.id === null && f.tipo === 'ip' ? 'Adicionar câmera IP' : 'Configurar câmera' }}</h2>

        <label class="block space-y-1"><span class="ps-label">Nome</span><span class="ps-field"><input data-teste="nome" maxlength="100" [value]="f.nome" (input)="mudar('nome', $event)" placeholder="Ex.: Piscina" /></span></label>

        @if (f.tipo === 'ip') {
          <div class="grid grid-cols-2 gap-3">
            <label class="block space-y-1"><span class="ps-label">Marca</span><span class="ps-field">
              <select data-teste="marca" (change)="mudar('fabricante', $event)">
                <option value="dahua" [selected]="f.fabricante === 'dahua'">Intelbras / Dahua</option>
                <option value="hikvision" [selected]="f.fabricante === 'hikvision'">Hikvision</option>
              </select></span></label>
            <label class="block space-y-1"><span class="ps-label">IP da câmera</span><span class="ps-field"><input data-teste="ip" autocomplete="off" [value]="f.ip" (input)="mudar('ip', $event)" placeholder="192.168.0.50" /></span></label>
            <label class="block space-y-1"><span class="ps-label">Porta</span><span class="ps-field"><input inputmode="numeric" [value]="f.porta" (input)="mudar('porta', $event)" /></span></label>
            <label class="block space-y-1"><span class="ps-label">Canal</span><span class="ps-field"><input inputmode="numeric" [value]="f.canal" (input)="mudar('canal', $event)" /></span></label>
            <label class="block space-y-1"><span class="ps-label">Usuário</span><span class="ps-field"><input autocomplete="off" [value]="f.api_user" (input)="mudar('api_user', $event)" /></span></label>
            <label class="block space-y-1"><span class="ps-label">Senha</span><span class="ps-field"><input type="password" autocomplete="new-password" data-teste="senha" [value]="f.api_password" (input)="mudar('api_password', $event)" [placeholder]="f.temSenha ? 'Deixe vazio para manter' : ''" /></span></label>
          </div>
          <p class="ps-cap">Na tela da própria câmera, ligue a detecção de pessoas. É ela que diz ao Monitoramento que há alguém.</p>
        }

        <label class="block space-y-1"><span class="ps-label">Avisar se houver pessoa fora do horário em</span><span class="ps-field">
          <select data-teste="area" (change)="mudar('area', $event)">
            <option value="">Nenhuma área</option>
            @for (a of svc.cadastro()?.areas ?? []; track a.id) { <option [value]="a.id" [selected]="f.area === '' + a.id">{{ a.nome }}</option> }
          </select></span>
          <span class="ps-cap block">Vale o horário da área em Áreas Sociais, com 15 minutos de folga para quem está saindo.</span></label>

        <div class="space-y-3">
          <label class="flex items-center gap-3 text-sm"><input type="checkbox" class="w-4 h-4" data-teste="parado" [checked]="f.parado" (change)="marcar('parado', $event)" /> Avisar se alguém ficar parado</label>
          @if (f.parado) {
            <div class="grid grid-cols-3 gap-3">
              <label class="block space-y-1"><span class="ps-label">Por</span><span class="ps-field">
                <select (change)="mudar('paradoSeg', $event)">
                  @for (t of tempos(); track t) { <option [value]="t" [selected]="f.paradoSeg === '' + t">{{ t % 60 ? t + ' segundos' : t / 60 + ' min' }}</option> }
                </select></span></label>
              <label class="block space-y-1"><span class="ps-label">Das</span><span class="ps-field"><input type="time" required [value]="f.paradoDe" (input)="mudar('paradoDe', $event)" /></span></label>
              <label class="block space-y-1"><span class="ps-label">Às</span><span class="ps-field"><input type="time" required [value]="f.paradoAte" (input)="mudar('paradoAte', $event)" /></span></label>
            </div>
          }
          <label class="flex items-center gap-3 text-sm"><input type="checkbox" class="w-4 h-4" [checked]="f.semImagem" (change)="marcar('semImagem', $event)" /> Avisar se a câmera ficar sem imagem</label>
          @if (f.tipo === 'ip') {
            <label class="flex items-center gap-3 text-sm"><input type="checkbox" class="w-4 h-4" data-teste="carona" [checked]="f.carona" (change)="marcar('carona', $event)" /> Avisar carona (em teste)</label>
            @if (f.carona) {
              <label class="block space-y-1"><span class="ps-label">Facial que libera esta passagem</span><span class="ps-field">
                <select (change)="mudar('passagem', $event)">
                  <option value="">Escolha</option>
                  @for (d of svc.cadastro()?.faciais ?? []; track d.id) { <option [value]="d.id" [selected]="f.passagem === '' + d.id">{{ d.nome }}</option> }
                </select></span>
                <span class="ps-cap block">Precisa de uma linha de contagem de pessoas ligada na câmera, em cima da passagem.</span></label>
            }
          }
        </div>

        @if (erro()) { <p class="text-sm text-[var(--signal-danger)]" role="alert" data-teste="erro">{{ erro() }}</p> }
        <div class="flex gap-3 flex-wrap">
          <button type="submit" class="ps-btn" data-teste="salvar" [disabled]="salvando()">{{ salvando() ? 'Salvando…' : 'Salvar' }}</button>
          <button type="button" class="ps-btn ps-btn-sec" (click)="fechar()">Cancelar</button>
          @if (f.id !== null) { <button type="button" class="ps-btn ps-btn-sec ml-auto" data-teste="remover" [disabled]="salvando()" (click)="remover(f)">{{ f.tipo === 'ip' ? 'Remover câmera' : 'Tirar os avisos' }}</button> }
        </div>
      </form>
    }
  `,
})
export class CamerasAvisosComponent {
  protected readonly svc = inject(AvisosMonitoramentoService);
  private readonly vigia = inject(VigiaService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly situacao = SITUACAO;
  protected readonly resumo = resumoDasRegras;
  protected readonly historico = signal<Aviso[]>([]);
  protected readonly form = signal<Formulario | null>(null);
  protected readonly erro = signal('');
  protected readonly salvando = signal(false);
  protected readonly vendo = signal<number | null>(null);
  protected readonly semVideo = signal(false);

  /** O terminal facial e a webcam sempre aparecem; as câmeras IP, depois de cadastradas. */
  protected readonly linhas = computed<Linha[]>(() => {
    const cameras = this.svc.cadastro()?.cameras ?? [];
    const fixa = (tipo: 'facial' | 'webcam', nome: string): Linha => {
      const camera = cameras.find((c) => c.tipo === tipo) ?? null;
      return { tipo, nome: camera?.nome ?? nome, camera };
    };
    return [...cameras.filter((c) => c.tipo === 'ip').map((camera): Linha => ({ tipo: 'ip', nome: camera.nome, camera })), fixa('facial', 'Terminal facial'), fixa('webcam', 'Webcam')];
  });

  /** Tempo gravado por fora da lista continua aparecendo. */
  protected readonly tempos = computed(() => [...new Set([30, 60, 120, 180, 300, 600, Number(this.form()?.paradoSeg) || 120])].sort((a, b) => a - b));

  constructor() {
    fecharComEsc(() => !!this.form(), () => this.fechar());
    const timer = setInterval(() => this.svc.cadastro() && void this.svc.carregarCadastro(), RENOVAR_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      this.svc.versao();
      if (this.svc.cadastro()) untracked(() => void this.lerHistorico());
    });
  }

  protected estado(l: Linha): { texto: string; cor: '' | 'ok' | 'erro' } {
    const c = l.camera;
    if (l.tipo !== 'ip') {
      if (!c || !temRegra(c)) return { texto: 'Vigia desligada', cor: '' };
      return this.vigia.ligadas().includes(l.tipo) ? { texto: 'Vigia ligada enquanto este console estiver aberto', cor: 'ok' } : { texto: 'Vigia parada: a câmera não está ligada neste computador', cor: 'erro' };
    }
    if (!c?.visto_em) return { texto: 'Esperando o agente do condomínio', cor: '' };
    if (Date.now() - Date.parse(c.visto_em) > NOTICIA_VELHA_MS) return { texto: 'Sem notícia do agente do condomínio', cor: 'erro' };
    return c.sem_imagem_desde ? { texto: 'Sem imagem', cor: 'erro' } : { texto: 'Vigia ligada, 24 horas', cor: 'ok' };
  }

  protected video(id: number): string {
    return `${LIVEVIEW_LOCAL}?camera=${id}`;
  }

  protected verImagem(c: CameraCadastrada): void {
    this.semVideo.set(false);
    this.vendo.update((v) => (v === c.id ? null : c.id));
  }

  protected abrir(l: Linha): void {
    const c = l.camera;
    this.erro.set('');
    this.form.set({
      id: c?.id ?? null, tipo: l.tipo, nome: l.nome, fabricante: c?.fabricante ?? 'dahua', ip: c?.ip ?? '', porta: String(c?.porta ?? 80),
      canal: String(c?.canal ?? 1), api_user: c?.api_user ?? (c ? '' : 'admin'), api_password: '', temSenha: !!c?.tem_senha, area: String(c?.id_area_social ?? ''),
      parado: !!c?.avisar_parado, paradoSeg: String(c?.parado_seg ?? 120), paradoDe: c?.parado_de ?? '22:00', paradoAte: c?.parado_ate ?? '06:00',
      semImagem: c ? !!c.avisar_sem_imagem : l.tipo === 'ip', carona: !!c?.avisar_carona, passagem: String(c?.id_device_passagem ?? ''),
    });
  }

  protected fechar(): void {
    this.form.set(null);
  }

  protected mudar(campo: keyof Formulario, e: Event): void {
    const valor = (e.target as HTMLInputElement | HTMLSelectElement).value;
    this.form.update((f) => f && { ...f, [campo]: valor });
  }

  protected marcar(campo: 'parado' | 'semImagem' | 'carona', e: Event): void {
    const valor = (e.target as HTMLInputElement).checked;
    this.form.update((f) => f && { ...f, [campo]: valor });
  }

  protected async salvar(): Promise<void> {
    const f = this.form();
    if (!f || this.salvando()) return;
    if (f.carona && !f.passagem) return this.erro.set('Escolha o facial que libera a passagem.');
    const dados: Record<string, unknown> = {
      nome: f.nome, id_area_social: f.area ? Number(f.area) : null, avisar_parado: f.parado, parado_seg: Number(f.paradoSeg),
      parado_de: f.paradoDe, parado_ate: f.paradoAte, avisar_sem_imagem: f.semImagem,
    };
    if (f.id === null) dados['tipo'] = f.tipo;
    if (f.tipo === 'ip') {
      Object.assign(dados, {
        fabricante: f.fabricante, ip: f.ip.trim(), porta: Number(f.porta), canal: Number(f.canal), api_user: f.api_user.trim(),
        avisar_carona: f.carona, id_device_passagem: f.passagem ? Number(f.passagem) : null,
      });
      if (f.api_password) dados['api_password'] = f.api_password;
    }
    await this.tentar(() => this.svc.salvarCamera(f.id, dados), 'Câmera salva.');
  }

  protected async remover(f: Formulario): Promise<void> {
    const id = f.id;
    if (id === null) return;
    const ok = await this.confirm.ask({ title: f.tipo === 'ip' ? 'Remover câmera' : 'Tirar os avisos', message: `${f.nome} deixa de avisar a portaria. Os avisos já feitos continuam no histórico.`, confirmLabel: f.tipo === 'ip' ? 'Remover' : 'Tirar' });
    if (ok) await this.tentar(() => this.svc.removerCamera(id), f.tipo === 'ip' ? 'Câmera removida.' : 'Avisos desligados.');
  }

  private async tentar(acao: () => Promise<void>, feito: string): Promise<void> {
    this.salvando.set(true);
    this.erro.set('');
    try {
      await acao();
      this.fechar();
      this.toast.show(feito);
    } catch (e) {
      const m = (e as HttpErrorResponse)?.error?.message;
      this.erro.set(typeof m === 'string' ? m : 'Não consegui salvar. Confira a internet e tente de novo.');
    } finally {
      this.salvando.set(false);
    }
  }

  private async lerHistorico(): Promise<void> {
    const lista = await this.svc.historico().catch(() => null);
    if (Array.isArray(lista)) this.historico.set(lista.slice(0, NO_HISTORICO));
  }
}
