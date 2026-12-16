import { Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CrmApi } from '../../crm.service';
import { ToastService } from '../../../shared/toast.service';
import { ModalShellComponent } from '../../../shared/ui/modal-shell.component';
import type {
  AcaoCatalogoSuporte, AparelhoSuporte, DisponibilidadeAcaoSuporte, EstadoSuporte, PedidoSuporte,
} from '../../crm.models';
import { acompanharPedido, pedidoFinalizado } from './suporte-acompanhar';
import { SuporteRegistrosComponent } from './suporte-registros.component';
import { TelaConsolesComponent } from '../../tela/tela-consoles.component';

const ROTULOS: Record<string, string> = {
  'agente.registros': 'Ver registros',
  'agente.reiniciar': 'Reiniciar agente',
  'agente.atualizar': 'Atualizar',
  'agente.fila_ver': 'Ver fila',
  'rede.procurar': 'Procurar aparelhos na rede',
  'aparelho.ping': 'Ping',
  'aparelho.foto': 'Foto',
  'aparelho.abrir_porta_teste': 'Abrir porta',
  'aparelho.info': 'Informações',
  'aparelho.relogio_acertar': 'Acertar relógio',
  'aparelho.reiniciar': 'Reiniciar',
  'aparelho.diagnostico_listagem': 'Diagnóstico de listagem',
  'conferencia.ver': 'Conferir cadastros',
  'conferencia.corrigir': 'Corrigir',
};

interface Confirmacao {
  acao: string;
  titulo: string;
  tipo: 'simples' | 'digitar_nome';
  aparelho: AparelhoSuporte | null;
}

/** Aba Suporte do drawer do condomínio: estado do agente e dos aparelhos, ações remotas e histórico. */
@Component({
  selector: 'crm-suporte-aba',
  standalone: true,
  imports: [DatePipe, NgTemplateOutlet, FormsModule, ModalShellComponent, SuporteRegistrosComponent, TelaConsolesComponent],
  templateUrl: './suporte-aba.component.html',
})
export class SuporteAbaComponent implements OnInit, OnDestroy {
  private api = inject(CrmApi);
  private toast = inject(ToastService);

  @Input({ required: true }) idCondominio!: number;
  @Input() nomeCondominio = '';

  readonly estado = signal<EstadoSuporte | null>(null);
  readonly carregando = signal(true);
  readonly erroEstado = signal('');
  readonly catalogo = signal<AcaoCatalogoSuporte[]>([]);
  readonly historico = signal<PedidoSuporte[]>([]);
  /** Pedidos em curso por chave `acao|device`. */
  readonly emCurso = signal<Record<string, boolean>>({});
  /** Último resultado por chave `acao|device`. */
  readonly resultados = signal<Record<string, PedidoSuporte>>({});
  readonly confirmando = signal<Confirmacao | null>(null);
  readonly registrosAberto = signal(false);
  textoConfirmacao = '';

  readonly acoesAgente = computed(() =>
    (this.estado()?.acoesAgente ?? []).filter((a) => a.id !== 'agente.estado'),
  );
  readonly resultadosLista = computed(() => Object.entries(this.resultados()).map(([chave, pedido]) => ({ chave, pedido })));

  private paradores = new Set<() => void>();
  private destruido = false;

  ngOnInit(): void {
    this.api.suporteCatalogo().subscribe({ next: (c) => this.catalogo.set(c), error: () => undefined });
    this.carregarEstado();
    this.carregarHistorico();
  }

  carregarEstado(): void {
    this.api.suporteEstado(this.idCondominio).subscribe({
      next: (e) => {
        this.estado.set(e);
        this.erroEstado.set('');
        this.carregando.set(false);
      },
      error: (e) => {
        this.erroEstado.set(e?.error?.message || 'Não foi possível carregar o estado do suporte.');
        this.carregando.set(false);
      },
    });
  }

  carregarHistorico(): void {
    this.api.suporteHistorico(this.idCondominio, 50).subscribe({
      next: (h) => this.historico.set(h),
      error: () => undefined,
    });
  }

  rotulo(id: string): string {
    return ROTULOS[id] ?? this.itemCatalogo(id)?.titulo ?? id;
  }

  itemCatalogo(id: string): AcaoCatalogoSuporte | undefined {
    return this.catalogo().find((a) => a.id === id);
  }

  chave(acao: string, device?: number | null): string {
    return `${acao}|${device ?? ''}`;
  }

  ocupado(acao: string, device?: number | null): boolean {
    return !!this.emCurso()[this.chave(acao, device)];
  }

  /** Clique num botão de ação: confirma antes quando o catálogo pede. */
  pedir(a: DisponibilidadeAcaoSuporte, aparelho: AparelhoSuporte | null = null): void {
    if (!a.disponivel || this.ocupado(a.id, aparelho?.id)) return;
    if (a.id === 'agente.registros') {
      this.registrosAberto.set(true);
      return;
    }
    const conf = this.itemCatalogo(a.id)?.confirmacao ?? 'nenhuma';
    if (conf === 'nenhuma') {
      this.executar(a.id, aparelho, false);
      return;
    }
    this.textoConfirmacao = '';
    this.confirmando.set({ acao: a.id, titulo: this.itemCatalogo(a.id)?.titulo ?? this.rotulo(a.id), tipo: conf, aparelho });
  }

  podeConfirmar(): boolean {
    const c = this.confirmando();
    if (!c) return false;
    if (c.tipo === 'simples') return true;
    return !!c.aparelho && this.textoConfirmacao.trim() === c.aparelho.nome;
  }

  confirmar(): void {
    const c = this.confirmando();
    if (!c || !this.podeConfirmar()) return;
    this.confirmando.set(null);
    this.executar(c.acao, c.aparelho, true);
  }

  cancelar(): void {
    this.confirmando.set(null);
  }

  private executar(acao: string, aparelho: AparelhoSuporte | null, confirmado: boolean): void {
    const chave = this.chave(acao, aparelho?.id);
    this.emCurso.update((m) => ({ ...m, [chave]: true }));
    const corpo: { acao: string; id_device?: number; confirmado?: boolean } = { acao };
    if (aparelho) corpo.id_device = aparelho.id;
    if (confirmado) corpo.confirmado = true;
    this.api.suportePedir(this.idCondominio, corpo).subscribe({
      next: (p) => this.acompanhar(chave, p),
      error: (e) => {
        this.liberar(chave);
        this.toast.trigger(e?.error?.message || 'Não foi possível enviar o pedido.', 'error');
      },
    });
  }

  private acompanhar(chave: string, p: PedidoSuporte): void {
    if (this.destruido) return;
    if (pedidoFinalizado(p)) {
      this.finalizar(chave, p);
      return;
    }
    const parar = acompanharPedido(
      () => this.api.suportePedido(this.idCondominio, p.id),
      (n) => {
        if (pedidoFinalizado(n)) {
          this.paradores.delete(parar);
          this.finalizar(chave, n);
        }
      },
      () => {
        this.paradores.delete(parar);
        this.liberar(chave);
        this.toast.trigger('Não foi possível acompanhar o pedido', 'error');
      },
    );
    this.paradores.add(parar);
  }

  private finalizar(chave: string, p: PedidoSuporte): void {
    this.liberar(chave);
    this.resultados.update((m) => ({ ...m, [chave]: p }));
    this.carregarHistorico();
    if (p.status === 'concluido') this.carregarEstado();
  }

  private liberar(chave: string): void {
    this.emCurso.update((m) => {
      const { [chave]: _, ...resto } = m;
      return resto;
    });
  }

  fecharResultado(chave: string): void {
    this.resultados.update((m) => {
      const { [chave]: _, ...resto } = m;
      return resto;
    });
  }

  fotoSrc(p: PedidoSuporte): string | null {
    const b64 = p.resultado?.imagemBase64;
    return typeof b64 === 'string' && b64 ? `data:image/jpeg;base64,${b64}` : null;
  }

  /** Aparelho de um pedido (para o título do resultado e do histórico). */
  nomeAparelho(idDevice: number | null): string {
    if (idDevice == null) return '';
    return this.estado()?.aparelhos.find((a) => a.id === idDevice)?.nome ?? `aparelho ${idDevice}`;
  }

  statusTexto(p: PedidoSuporte): string {
    switch (p.status) {
      case 'concluido': return 'Concluído';
      case 'falhou': return 'Falhou';
      case 'expirado': return 'Expirou sem resposta';
      case 'entregue': return 'Em execução';
      default: return 'Aguardando o agente';
    }
  }

  /** Uma frase só: respondeu, ou sem resposta com o motivo. */
  textoPing(p: PedidoSuporte): string {
    const r = p.resultado;
    if (r?.online) return 'Aparelho respondeu.';
    const motivo = r?.motivo || r?.mensagem;
    return motivo ? `Sem resposta: ${motivo}` : 'Sem resposta.';
  }

  achadosRede(p: PedidoSuporte): any[] {
    return Array.isArray(p.resultado?.achados) ? p.resultado.achados : [];
  }

  avisosRede(p: PedidoSuporte): any[] {
    return Array.isArray(p.resultado?.avisos) ? p.resultado.avisos : [];
  }

  textoAviso(a: any): string {
    const o = a?.tipo === 'porta' ? 'porta' : 'IP';
    return `${a?.nome ?? 'Aparelho'}: ${o} mudou de ${a?.de} para ${a?.para}`;
  }

  /** Hora HH:MM:SS de São Paulo a partir de um ISO; '—' quando ausente ou inválido. */
  private horaSP(iso: unknown): string {
    const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
    if (!Number.isFinite(t)) return '—';
    return new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
  }

  private texto(v: unknown): string {
    return typeof v === 'string' && v.trim() ? v : '—';
  }

  /** Linhas do resultado de `aparelho.info`; campo ausente vira '—'. */
  linhasInfo(p: PedidoSuporte): string[] {
    const r = p.resultado ?? {};
    const d = typeof r.desvio_s === 'number' ? ` (${r.desvio_s > 0 ? '+' : ''}${r.desvio_s} s)` : '';
    return [
      `Modelo: ${this.texto(r.modelo)}`,
      `Firmware: ${this.texto(r.firmware)}`,
      `Nº de série: ${this.texto(r.numero_serie)}`,
      `Hora do aparelho: ${this.horaSP(r.hora_aparelho)}${d}`,
    ];
  }

  textoRelogio(p: PedidoSuporte): string {
    const r = p.resultado ?? {};
    const x = typeof r.desvio_antes_s === 'number' ? ` (estava ${Math.abs(r.desvio_antes_s)} s fora)` : '';
    return `Relógio acertado para ${this.horaSP(r.acertado_para)}${x}`;
  }

  textoReiniciar(p: PedidoSuporte): string {
    return `Reiniciando — o aparelho volta em cerca de 1 minuto${p.resultado?.provavel ? ' (o aparelho derrubou a conexão ao reiniciar)' : ''}`;
  }

  /** `aparelho.diagnostico_listagem`: uma linha legível por forma testada (✓/✗, total, amostra, erro). */
  formasListagem(p: PedidoSuporte): Array<{ nome: string; ok: boolean; texto: string }> {
    const r = p.resultado;
    if (!r || typeof r !== 'object') return [];
    const formas: Array<[string, string]> = [
      ['rpc2_sessao', 'RPC2 com sessão (UserInfo.getMulti)'],
      ['cgi_startfind', 'AccessUser.cgi startFind/doFind'],
      ['recordfinder', 'recordFinder AccessUserInfo'],
    ];
    return formas
      .filter(([k]) => r[k] && typeof r[k] === 'object')
      .map(([k, nome]) => {
        const f = r[k];
        const ok = f.ok === true;
        if (!ok) return { nome, ok, texto: this.texto(f.erro) === '—' ? 'falhou' : String(f.erro) };
        const total = typeof f.total === 'number' ? `${f.total} cadastros` : 'total não informado';
        const amostra = Array.isArray(f.amostra) && f.amostra.length ? ` · amostra: ${f.amostra.map(String).join(', ')}` : '';
        return { nome, ok, texto: `${total}${amostra}` };
      });
  }

  resultadoJson(p: PedidoSuporte): string {
    try {
      return JSON.stringify(p.resultado, null, 2);
    } catch {
      return String(p.resultado);
    }
  }

  /** Conferência: "No aparelho: 58 · esperadas: 60 · faltando: 2 · sobrando: 0". */
  textoConferencia(p: PedidoSuporte): string {
    const r = p.resultado ?? {};
    const n = (v: unknown, lista?: unknown) =>
      typeof v === 'number' ? v : Array.isArray(lista) ? lista.length : 0;
    return `No aparelho: ${n(r.noAparelho)} · esperadas: ${n(r.esperadas)} · faltando: ${n(r.faltandoTotal, r.faltando)} · sobrando: ${n(r.sobrandoTotal, r.sobrando)}`;
  }

  /**
   * Sobras que a correção NÃO removeu porque a pessoa ainda existe no banco (cadastro em andamento) ou o id
   * não diz a tabela: a varredura horária confirma em dois avistamentos.
   */
  aguardandoConfirmacao(p: PedidoSuporte): number {
    const r = p.resultado ?? {};
    if (typeof r.sobrandoAguardandoTotal === 'number') return r.sobrandoAguardandoTotal;
    return Array.isArray(r.sobrandoAguardando) ? r.sobrandoAguardando.length : 0;
  }

  faltandoConferencia(p: PedidoSuporte): Array<{ nome: string; tipo: string }> {
    return Array.isArray(p.resultado?.faltando) ? p.resultado.faltando : [];
  }

  /** Quantos faltantes ficaram fora da lista (o resultado corta em 200). */
  faltandoForaDaLista(p: PedidoSuporte): number {
    const total = p.resultado?.faltandoTotal;
    return typeof total === 'number' ? Math.max(0, total - this.faltandoConferencia(p).length) : 0;
  }

  /** Conferência que falhou no meio mas já tinha contado/corrigido algo: mostra os números junto do erro. */
  conferenciaComDados(p: PedidoSuporte): boolean {
    if (!p.acao.startsWith('conferencia.')) return false;
    const r = p.resultado;
    if (!r || typeof r !== 'object') return false;
    return ['noAparelho', 'esperadas', 'regravadas', 'removidas', 'revogadas'].some((k) => typeof r[k] === 'number' && r[k] > 0);
  }

  /** Falha de abertura sem confirmação: a porta pode ter aberto. */
  aberturaIncerta(p: PedidoSuporte): boolean {
    return p.acao === 'aparelho.abrir_porta_teste' && p.resultado?.incerto === true;
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.paradores.forEach((p) => p());
    this.paradores.clear();
  }
}
