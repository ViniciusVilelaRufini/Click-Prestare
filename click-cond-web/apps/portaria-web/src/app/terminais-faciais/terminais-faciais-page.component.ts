import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, inject, signal, Input } from '@angular/core';
import { rotuloTipoPessoa } from '../shared/rotulos-pessoa.util';
import { horaSaoPaulo, diaSaoPaulo, diaMesSaoPaulo } from '../core/sao-paulo-time';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ServerClockService } from '../core/server-clock.service';
import {
  AgentAtualizacao,
  AgentTelemetria,
  AgentTelemetriaDispositivo,
  AparelhoEncontrado,
  AvisoIpCorrigido,
  CreateTerminalFacial,
  FacialHealth,
  FacialSyncStatus,
  MotivoTesteConexao,
  SyncPessoa,
  TerminaisFaciaisApi,
  TerminalFacial,
  CredencialDoTerminal,
  ModoVerificacao,
} from './terminais-faciais.service';
import { AreaSocial, AreasSociaisApi } from '../areas-sociais/areas-sociais.service';
import { ConfirmService } from '../shared/confirm.service';
import { htmlDaFolha, svgDoQr } from './folha-qr-entregas';
import { GuaritaConfigComponent } from '../guarita/guarita-config.component';
import { UsarComoInterfoneComponent } from './usar-como-interfone.component';
import type { EstadoInterfoneFacial } from '../interfone/interfone.api';
import {
  FABRICANTE_GUARITA,
  PORTA_PADRAO_GUARITA,
  TIPO_DEVICE_GUARITA,
} from '../guarita/guarita.service';

/**
 * Compara versões do agente (`AAAA.MM.DD[.N]`) segmento a segmento,
 * NUMERICAMENTE — mesmo algoritmo de `compararVersoes` no agente
 * (agent/src/core/atualizador.js) e de `compararVersoesAgente` na API.
 * Comparar como string erra ("2026.09.9" > "2026.09.10"). >0 = `a` mais nova.
 */
export function compararVersoesAgente(a: string, b: string): number {
  const segmentos = (v: string) =>
    String(v || '')
      .split('.')
      .map((n) => Number(n) || 0);
  const sa = segmentos(a);
  const sb = segmentos(b);
  const tamanho = Math.max(sa.length, sb.length);
  for (let i = 0; i < tamanho; i++) {
    const diff = (sa[i] || 0) - (sb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** O agente confere se há versão nova ao iniciar e depois a cada 6 horas
 *  contadas da partida (INTERVALO_VERIFICACAO_MS em agent/src/core/atualizador.js). */
const INTERVALO_VERIFICACAO_AGENTE_MS = 6 * 60 * 60 * 1000;

/** Primeira versão do agente que se atualiza sozinha (as anteriores exigem
 *  reinstalar uma vez pelo portal). */
const PRIMEIRA_VERSAO_COM_AUTOATUALIZACAO = '2026.09.24';

/**
 * Quando o agente vai conferir a versão de novo: a partida + o próximo
 * múltiplo de 6 h. `null` se a hora de início não for confiável (ausente,
 * inválida ou no futuro — relógio do PC da portaria adiantado).
 */
export function proximaVerificacaoDoAgente(
  iniciadoEm: string | null | undefined,
  agoraMs: number = Date.now(),
): Date | null {
  const inicio = iniciadoEm ? new Date(iniciadoEm).getTime() : NaN;
  if (!Number.isFinite(inicio) || inicio > agoraMs) return null;
  const ciclos = Math.floor((agoraMs - inicio) / INTERVALO_VERIFICACAO_AGENTE_MS) + 1;
  return new Date(inicio + ciclos * INTERVALO_VERIFICACAO_AGENTE_MS);
}

function horaLocal(d: Date): string {
  const hora = horaSaoPaulo(d);
  return diaSaoPaulo(d) === diaSaoPaulo() ? hora : `${hora} de ${diaMesSaoPaulo(d)}`;
}

/** Primeira versão do agente que atende o "Atualizar agora" e reporta o estado
 *  da atualização na telemetria (as anteriores seguem só no ciclo de 6 h). */
export const VERSAO_AGENTE_COM_ATUALIZAR_AGORA = '2026.11.11.1';

/** `verificando`/`baixando`/`instalando` reportado há mais que isso é agente
 *  que travou ou caiu no meio: o estado deixa de valer em vez de ficar preso na tela. */
export const ESTADO_ATUALIZACAO_VALIDO_MS = 10 * 60 * 1000;

type TelemetriaParaAtualizacao = {
  /** Quando a API recebeu esta telemetria (relógio do servidor, não o do PC da portaria). */
  recebido_em?: string | null;
  versao?: string | null;
  versao_disponivel?: string | null;
  iniciado_em?: string | null;
  atualizacao?: AgentAtualizacao | null;
};

export interface EstadoAtualizacaoNaTela {
  estado: AgentAtualizacao['estado'];
  texto: string;
  /** Pede destaque de alerta (a atualização falhou). */
  alerta: boolean;
  /** O agente está no meio da atualização: a tela reconsulta mais rápido. */
  emAndamento: boolean;
}

/**
 * O que o card diz a partir do estado que o agente reportou. `null` = sem
 * estado a mostrar (agente antigo, `em_dia`/`ocioso`, estado desconhecido ou
 * "em andamento" velho demais) — vale o texto padrão de `textoDaAtualizacaoDoAgente`.
 */
export function estadoDaAtualizacaoDoAgente(
  t: TelemetriaParaAtualizacao | null | undefined,
  agoraMs: number = Date.now(),
): EstadoAtualizacaoNaTela | null {
  const a = t?.atualizacao;
  if (!a) return null;
  const alvo = a.versao_alvo || t?.versao_disponivel;
  const versao = alvo ? `a versão ${alvo}` : 'a versão nova';
  // "falhou: <erro>." sem ponto dobrado nem ": null" quando o agente não diz o motivo.
  const erro = (a.erro ?? '').trim().replace(/[.\s]+$/, '');
  const motivo = erro ? `: ${erro}.` : '.';
  switch (a.estado) {
    case 'verificando':
    case 'baixando':
    case 'instalando': {
      // `em` é do relógio do PC da portaria; `recebido_em` é carimbado pela API.
      // Sem telemetria recente o agente pode estar morto: "baixando" não fica na tela.
      if (!telemetriaChegouHaPouco(t?.recebido_em, agoraMs)) return null;
      // `em` no futuro (relógio do PC adiantado) dá idade negativa e passa: quem
      // garante que o estado é atual é a telemetria recente, conferida acima.
      const idadeMs = agoraMs - new Date(a.em).getTime();
      if (!a.em || !Number.isFinite(idadeMs) || idadeMs > ESTADO_ATUALIZACAO_VALIDO_MS) return null;
      const texto =
        a.estado === 'verificando'
          ? 'Conferindo se há versão nova…'
          : a.estado === 'baixando'
            ? `Baixando ${versao}…`
            : `Instalando ${versao}. O agente reinicia sozinho em instantes.`;
      return { estado: a.estado, texto, alerta: false, emAndamento: true };
    }
    case 'falhou':
      // Só é alerta enquanto a versão que falhou ainda está à frente da instalada:
      // agente que já chegou nela (ou passou), ou que não diz o alvo, não tem o que avisar.
      if (!a.versao_alvo || compararVersoesAgente(a.versao_alvo, t?.versao ?? '') <= 0) return null;
      return {
        estado: a.estado,
        texto: `A atualização para ${versao} falhou${motivo} O agente continua funcionando na versão atual e tenta de novo no próximo ciclo.`,
        alerta: true,
        emAndamento: false,
      };
    case 'indisponivel':
      return {
        estado: a.estado,
        texto: `Este agente não consegue se atualizar sozinho${motivo} Use "Reinstalar ou configurar".`,
        alerta: false,
        emAndamento: false,
      };
    default:
      return null;
  }
}

/** Ritmo da reconsulta da saúde do agente enquanto a atualização anda (o normal é 15 s). */
const RECONSULTA_RAPIDA_MS = 3_000;
/** Depois do clique em "Atualizar agora", fica no ritmo rápido por este tempo. */
const JANELA_APOS_PEDIDO_MS = 2 * 60 * 1000;
/** Quanto tempo a confirmação "Agente atualizado" fica na tela. */
const CONFIRMACAO_ATUALIZADO_MS = 10_000;

/**
 * Texto que acompanha o selo "Atualização disponível": o que vai acontecer,
 * quando, e o que fazer para adiantar. `null` quando não há versão mais nova.
 */
export function textoDaAtualizacaoDoAgente(
  t: TelemetriaParaAtualizacao | null | undefined,
  agoraMs: number = Date.now(),
  formatarHora: (d: Date) => string = horaLocal,
): string | null {
  // O que o agente diz que está fazendo AGORA vale mais que a previsão.
  const estado = estadoDaAtualizacaoDoAgente(t, agoraMs);
  if (estado) return estado.texto;
  if (!t?.versao || !t.versao_disponivel) return null;
  if (compararVersoesAgente(t.versao_disponivel, t.versao) <= 0) return null;
  if (compararVersoesAgente(t.versao, PRIMEIRA_VERSAO_COM_AUTOATUALIZACAO) < 0) {
    return `Versão ${t.versao_disponivel} disponível. Esta versão instalada não se atualiza sozinha: use "Reinstalar ou configurar" uma vez no computador da portaria.`;
  }
  const proxima = proximaVerificacaoDoAgente(t.iniciado_em, agoraMs);
  const quando = proxima
    ? `por volta das ${formatarHora(proxima)}`
    : 'em até 6 horas';
  const adiantar =
    compararVersoesAgente(t.versao, VERSAO_AGENTE_COM_ATUALIZAR_AGORA) >= 0
      ? 'Para adiantar, use "Atualizar agora".'
      : 'Para adiantar, reinicie o computador da portaria.';
  return `Versão ${t.versao_disponivel} disponível. O agente baixa e instala sozinho ${quando} — não é preciso fazer nada. ${adiantar}`;
}

/** Telemetria mais velha que isso (o agente manda a cada 60s) não representa
 *  mais o estado dos aparelhos — os selos por device somem em vez de mentir. */
export const TELEMETRIA_VALIDA_MS = 3 * 60 * 1000;

/** A telemetria chegou à API há no máximo TELEMETRIA_VALIDA_MS. */
function telemetriaChegouHaPouco(recebidoEm: string | null | undefined, agoraMs: number): boolean {
  if (!recebidoEm) return false;
  const idadeMs = agoraMs - new Date(recebidoEm).getTime();
  return Number.isFinite(idadeMs) && idadeMs <= TELEMETRIA_VALIDA_MS;
}

/** Leitores cuja leitura chega por webhook e NÃO traz direção: "Automático"
 *  não tem o que alternar, então o cadastro novo já nasce como entrada. */
const TIPOS_LEITURA_POR_WEBHOOK = ['tag_reader', 'qrcode_reader', 'lpr'];

/** Palavra de autorização do Guarita: 1 a 15 caracteres simples (ASCII 0x20–0x7D), sem acento. */
const PALAVRA_GUARITA_VALIDA = /^[\x20-\x7D]{1,15}$/;

/** Aparelhos que abrem portão e por isso aceitam o QR de entregas (mesma lista da API). */
const TIPOS_QR_ENTREGAS = ['botoeira', 'catraca', 'facial'];

/** Confirmação de trocar ou desligar o QR de entregas. */
export const AVISO_QR_ENTREGAS_TROCA = 'O QR impresso deixa de valer. Continuar?';

@Component({
  selector: 'app-terminais-faciais-page',
  standalone: true,
  imports: [CommonModule, FormsModule, GuaritaConfigComponent, UsarComoInterfoneComponent],
  templateUrl: './terminais-faciais-page.component.html',
})
export class TerminaisFaciaisPageComponent implements OnInit, OnDestroy {
  @Input() embedded = false;
  private api = inject(TerminaisFaciaisApi);
  private areasApi = inject(AreasSociaisApi);
  private confirm = inject(ConfirmService);
  private relogio = inject(ServerClockService);
  /** Hora do servidor, atualizada a cada ciclo de status; os "há N min" leem este signal. */
  readonly agora = signal<Date>(this.relogio.agora());
  private statusInterval?: ReturnType<typeof setInterval>;

  // Áreas de lazer do condomínio, para vincular um terminal a uma área
  // (contador de ocupação). Vazio = nenhuma área cadastrada.
  readonly areasSociais = signal<AreaSocial[]>([]);

  /**
   * QR de entregas: só o síndico gera, troca, desliga e imprime (a API exige
   * typeAccess de síndico). `?.` porque os testes antigos da tela usam um
   * dublê da API sem este método.
   */
  readonly souSindico = this.api.souSindico?.() === true;
  /** Aparelho com a operação do QR de entregas em andamento. */
  readonly qrEntregasEmAndamento = signal<number | null>(null);
  /** URL devolvida pela API ao gerar (a canônica); sem ela, a da origem do console. */
  private readonly urlsEntrega = new Map<number, string>();

  readonly loading = signal(false);
  readonly terminais = signal<TerminalFacial[]>([]);
  /**
   * "Usar como interfone" (síndico): estado de cada facial (interfone, conectado à central, cópia de segurança).
   * Vazio sem o módulo contratado (o cartão não mostra nada).
   */
  /** PIN/QR no facial por terminal (só síndico) e a última leitura do modo de verificação. */
  readonly credencialPorId = signal<Record<number, CredencialDoTerminal>>({});
  readonly modoPorId = signal<Record<number, ModoVerificacao>>({});
  readonly credencialEmAndamento = signal<number | null>(null);
  readonly interfonePorId = signal<Record<number, EstadoInterfoneFacial>>({});
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  readonly testingId = signal<number | null>(null);
  readonly statusMap = signal<Record<number, boolean | null>>({});
  /** Resultado do último "Testar Conexão" de cada dispositivo, mostrado no card dele. */
  readonly diagnosticos = signal<
    Record<number, { ok: boolean; motivo: MotivoTesteConexao | null; mensagem: string; detalhe: string | null }>
  >({});
  /**
   * Resultado do último Remover/Desativar/Reativar de cada dispositivo, no card
   * dele. O aviso do topo fica várias telas acima da lista: a recusa da API
   * (409 — histórico de acessos, agente offline com rostos gravados) passava
   * despercebida e parecia que a ação "rodava em segundo plano".
   */
  readonly resultadoAcao = signal<Record<number, { ok: boolean; mensagem: string }>>({});
  /**
   * Decisão do dono (17/12): desativados ficam fora da lista de gestão por
   * padrão (terminal com histórico não pode ser excluído; desativar é o jeito
   * de "tirar"). Só a lista de cards usa isto — painéis de agente/sincronização
   * seguem com `terminais()`.
   */
  readonly mostrarDesativados = signal(false);
  readonly terminaisDesativados = computed(() => this.terminais().filter((t) => t.ativo === 0));
  readonly terminaisDaLista = computed(() =>
    this.mostrarDesativados() ? this.terminais() : this.terminais().filter((t) => t.ativo !== 0),
  );
  /**
   * Aviso curto acima dos cards quando o card de quem acabou de ser desativado
   * some (desativados escondidos): o resultado no card se perderia com ele.
   */
  readonly avisoLista = signal<string | null>(null);
  /**
   * Cards com Remover/Desativar/Reativar esperando a API (a limpeza dos rostos
   * pode demorar), por id: Remover em A e Desativar em B ficam em voo juntos
   * sem um liberar o botão do outro.
   */
  readonly acaoEmAndamento = signal<Record<number, 'remover' | 'desativar' | 'reativar'>>({});

  // Sincronização em massa de rostos (back-fill)
  readonly syncing = signal(false);
  readonly cleaning = signal(false);
  readonly syncStatus = signal<FacialSyncStatus | null>(null);
  // Filtro de categoria (vazio = todas). Terminais selecionados (vazio = todos).
  readonly categoriasSync = signal<Set<string>>(new Set());
  readonly terminaisSync = signal<Set<number>>(new Set());
  // Lista por pessoa (quem está pendente/erro e por quê) + visibilidade.
  readonly pessoas = signal<SyncPessoa[]>([]);
  readonly mostrarPessoas = signal(false);
  readonly retryingPessoa = signal<string | null>(null);
  /** Pessoa cujo detalhe do envio está aberto na lista. */
  readonly pessoaDetalhada = signal<string | null>(null);

  // Estimativa de tempo restante (ETA)
  private syncStartTime: number | null = null;
  private initialPending: number | null = null;
  readonly etaText = signal<string | null>(null);

  // Ciclo de vida da barra de progresso (independente do flag "running" do
  // backend). Mantém o painel visível do clique até um breve estado de
  // "Concluído" em 100%, evitando que a barra apareça e suma bruscamente.
  readonly progressVisible = signal(false);
  readonly progressDone = signal(false);
  readonly displayPercent = signal(0);
  private sawRunning = false;
  private hideProgressTimer?: ReturnType<typeof setTimeout>;

  // Preview de Câmera em tempo real
  readonly viewingCameraTerminal = signal<TerminalFacial | null>(null);
  readonly cameraLiveUrl = signal<string | null>(null);
  readonly cameraPreviewUrl = signal<string | null>(null);
  readonly cameraLiveFailed = signal(false);
  readonly cameraError = signal<string | null>(null);
  readonly cameraLoading = signal(false);
  private cameraActive = false;

  readonly categoriasDisponiveis = [
    { id: 'morador', label: 'Moradores' },
    { id: 'visitante', label: 'Visitantes' },
    { id: 'prestador', label: 'Prestadores' },
    { id: 'funcionario', label: 'Funcionários' },
  ];

  toggleCategoriaSync(cat: string) {
    const s = new Set(this.categoriasSync());
    s.has(cat) ? s.delete(cat) : s.add(cat);
    this.categoriasSync.set(s);
  }

  toggleTerminalSync(id: number) {
    const s = new Set(this.terminaisSync());
    s.has(id) ? s.delete(id) : s.add(id);
    this.terminaisSync.set(s);
  }

  get syncProgressPercentage(): number {
    const s = this.syncStatus();
    if (!s) return 0;
    const total = s.synced + s.pending + s.error;
    if (total === 0) return 0;
    return Math.round(((total - s.pending) / total) * 100);
  }

  // Agente: chave do condomínio + download do executável/config
  readonly agentToken = signal<string | null>(null);
  readonly agentDownloadUrl = signal<string | null>(null);
  readonly baixando = signal<string | null>(null);

  get isAgentOnline(): boolean {
    return this.agenteConectado();
  }

  // Painel de saúde: terminais offline, status do agente, varredura de rostos órfãos.
  readonly health = signal<FacialHealth | null>(null);

  // Telemetria do agente (tarefa 7): versão, SO, saúde por device, fila offline.
  readonly agentTelemetria = signal<AgentTelemetria | null>(null);

  // Aparelhos achados pela varredura da LAN do agente (etapa 3) + avisos de IP corrigido.
  readonly descobertos = signal<{
    recebido_em: string | null;
    achados: AparelhoEncontrado[];
    avisos: AvisoIpCorrigido[];
  } | null>(null);
  readonly procurando = signal(false);
  /** Momento do clique em "Procurar na rede" — usado para saber se o resultado que chegou é posterior ao pedido. */
  private procuraPedidaEm: number | null = null;
  /** Prazo da procura: sem ele, com o agente offline o botão ficaria em "Procurando…" para sempre. */
  private procuraTimer?: ReturnType<typeof setTimeout>;
  /** Mensagem quando o prazo estoura sem resultado novo. */
  readonly procuraSemResposta = signal<string | null>(null);

  /** Controle de acesso primeiro (é o que o operador veio cadastrar); câmeras e gravadores depois. */
  readonly achadosOrdenados = computed(() => {
    const lista = this.descobertos()?.achados ?? [];
    const peso = (a: AparelhoEncontrado) => {
      const r = this.rotuloClasse(a.classe);
      return r === 'Controle de acesso' ? 0 : r == null ? 1 : 2;
    };
    return [...lista].sort((x, y) => peso(x) - peso(y));
  });

  /** Há uma versão do agente mais nova que a instalada (tarefa 8 preenche `versao_disponivel`). */
  readonly atualizacaoDisponivel = computed(() => {
    const t = this.agentTelemetria();
    return !!(
      t?.versao_disponivel &&
      t.versao &&
      compararVersoesAgente(t.versao_disponivel, t.versao) > 0
    );
  });

  /** Explicação que acompanha o selo "Atualização disponível" (avaliado na hora da chamada). */
  textoAtualizacaoAgente(): string | null {
    return textoDaAtualizacaoDoAgente(this.agentTelemetria());
  }

  /** O texto acima é de uma atualização que falhou: pede destaque de alerta. */
  atualizacaoAgenteEmAlerta(): boolean {
    return estadoDaAtualizacaoDoAgente(this.agentTelemetria())?.alerta === true;
  }

  /** "Atualizar agora" só existe para agente que entende o pedido; os mais antigos seguem no ciclo de 6 h. */
  readonly podeAtualizarAgora = computed(() => {
    const versao = this.agentTelemetria()?.versao;
    return (
      this.atualizacaoDisponivel() &&
      !!versao &&
      compararVersoesAgente(versao, VERSAO_AGENTE_COM_ATUALIZAR_AGORA) >= 0 &&
      // Agente que declarou não conseguir se atualizar sozinho: o botão só
      // criaria expectativa; o texto do card já manda reinstalar.
      this.agentTelemetria()?.atualizacao?.estado !== 'indisponivel'
    );
  });

  /** O agente está no meio da atualização (estado ainda válido): outro pedido agora não ajuda. */
  atualizacaoAgenteEmAndamento(): boolean {
    return estadoDaAtualizacaoDoAgente(this.agentTelemetria())?.emAndamento === true;
  }

  /** A chamada de "Atualizar agora" está no ar. */
  readonly pedindoAtualizacao = signal(false);
  /** Resposta do último "Atualizar agora" (erro = mensagem da API, lida como alerta). */
  readonly pedidoAtualizacaoMsg = signal<{ texto: string; erro: boolean } | null>(null);
  /** Confirmação breve de que o agente trocou de versão. */
  readonly agenteAtualizadoMsg = signal<string | null>(null);
  /** Momento do clique em "Atualizar agora": mantém a reconsulta rápida por JANELA_APOS_PEDIDO_MS. */
  private atualizacaoPedidaEm: number | null = null;
  private saudeRapidaInterval?: ReturnType<typeof setInterval>;
  private agenteAtualizadoTimer?: ReturnType<typeof setTimeout>;
  /** Depois do `ngOnDestroy`: resposta HTTP atrasada não pode agendar mais nada. */
  private destruido = false;

  /** Pede ao agente que confira a versão já; o andamento chega pela telemetria (`loadAgentTelemetria`). */
  atualizarAgenteAgora() {
    if (this.pedindoAtualizacao()) return;
    this.pedindoAtualizacao.set(true);
    this.pedidoAtualizacaoMsg.set(null);
    this.api.atualizarAgenteAgora().subscribe({
      next: (r) => {
        if (this.destruido) return;
        this.pedindoAtualizacao.set(false);
        this.pedidoAtualizacaoMsg.set({
          texto:
            r?.suportado === false
              ? 'Esta versão do agente ainda não aceita o pedido; ela se atualiza sozinha no próximo ciclo.'
              : r?.agente_online === false
                ? 'O agente não está conectado agora; ele atualiza assim que voltar.'
                : 'Pedido enviado. O agente confere em instantes.',
          erro: false,
        });
        this.atualizacaoPedidaEm = Date.now();
        this.ajustarRitmoDaSaude();
      },
      error: (err) => {
        if (this.destruido) return;
        this.pedindoAtualizacao.set(false);
        this.pedidoAtualizacaoMsg.set({
          texto: err?.error?.message ?? 'Não foi possível pedir a atualização. Tente novamente.',
          erro: true,
        });
      },
    });
  }

  /**
   * Liga a reconsulta rápida (3 s) da saúde do agente enquanto a atualização
   * anda ou a janela do clique está aberta, e desliga fora disso — o intervalo
   * de 15 s do `ngOnInit` continua sendo o ritmo normal.
   */
  private ajustarRitmoDaSaude() {
    if (this.destruido) return;
    const agora = Date.now();
    if (this.atualizacaoPedidaEm != null && agora - this.atualizacaoPedidaEm >= JANELA_APOS_PEDIDO_MS) {
      // A janela do clique fechou: o aviso "Pedido enviado" já não diz nada.
      this.atualizacaoPedidaEm = null;
      if (!this.pedidoAtualizacaoMsg()?.erro) this.pedidoAtualizacaoMsg.set(null);
    }
    const rapido =
      this.atualizacaoPedidaEm != null ||
      estadoDaAtualizacaoDoAgente(this.agentTelemetria(), agora)?.emAndamento === true;
    if (rapido && !this.saudeRapidaInterval) {
      this.saudeRapidaInterval = setInterval(() => this.loadAgentTelemetria(), RECONSULTA_RAPIDA_MS);
    } else if (!rapido && this.saudeRapidaInterval) {
      clearInterval(this.saudeRapidaInterval);
      this.saudeRapidaInterval = undefined;
    }
  }

  /** A versão instalada alcançou a que estava disponível: confirma e volta ao ritmo normal. */
  private confirmarSeAtualizou(antes: AgentTelemetria | null, agora: AgentTelemetria | null) {
    const alvo = antes?.versao_disponivel;
    if (!alvo || !antes?.versao || !agora?.versao) return;
    if (compararVersoesAgente(alvo, antes.versao) <= 0) return;
    if (compararVersoesAgente(agora.versao, alvo) < 0) return;
    this.atualizacaoPedidaEm = null;
    this.pedidoAtualizacaoMsg.set(null);
    this.agenteAtualizadoMsg.set(`Agente atualizado para a versão ${agora.versao}.`);
    if (this.agenteAtualizadoTimer) clearTimeout(this.agenteAtualizadoTimer);
    this.agenteAtualizadoTimer = setTimeout(() => {
      this.agenteAtualizadoMsg.set(null);
      this.agenteAtualizadoTimer = undefined;
    }, CONFIRMACAO_ATUALIZADO_MS);
  }

  /** A telemetria chegou há no máximo TELEMETRIA_VALIDA_MS (avaliado na hora da chamada). */
  telemetriaRecente(): boolean {
    const recebidoEm = this.agentTelemetria()?.recebido_em;
    if (!recebidoEm) return false;
    const idadeMs = Date.now() - new Date(recebidoEm).getTime();
    return Number.isFinite(idadeMs) && idadeMs <= TELEMETRIA_VALIDA_MS;
  }

  /** Saúde do device (driver/online/último erro) reportada pelo agente, casando
   *  por id — null quando a telemetria está velha (agente parou de mandar). */
  telemetriaDoDispositivo(deviceId: number): AgentTelemetriaDispositivo | null {
    if (!this.telemetriaRecente()) return null;
    return (
      this.agentTelemetria()?.dispositivos.find((d) => d.id === deviceId) ?? null
    );
  }

  /**
   * Uma fonte só para "agente conectado": a saúde do facial (com último
   * contato); enquanto ela não carrega, o status reportado nos terminais.
   * Antes o cabeçalho e o painel liam fontes diferentes e podiam discordar.
   */
  readonly agenteConectado = computed(
    () => this.health()?.agente.online ?? this.terminais().some((t) => t.agent_online),
  );

  /** Reabre a instalação quando o agente já está conectado ("Reinstalar ou configurar"). */
  readonly mostrarInstalacao = signal(false);
  /** Instalação é contextual: aberta enquanto o agente não conecta. */
  readonly instalacaoAberta = computed(() => !this.agenteConectado() || this.mostrarInstalacao());
  readonly mostrarInstalacaoManual = signal(false);
  readonly mostrarOpcoesSync = signal(false);

  /** Filtro da lista de pessoas, escolhido pelo contador clicado. null = todos. */
  readonly filtroPessoas = signal<SyncPessoa['status'] | null>(null);
  readonly pessoasFiltradas = computed(() => {
    const f = this.filtroPessoas();
    return f ? this.pessoas().filter((p) => p.status === f) : this.pessoas();
  });

  /** Abre a lista de pessoas já filtrada pelo contador clicado. */
  abrirPessoas(status: SyncPessoa['status'] | null) {
    this.filtroPessoas.set(status);
    this.mostrarPessoas.set(true);
    this.loadPessoas();
  }

  /** Abre o primeiro cadastro com falha e mostra o retorno completo do terminal. */
  verMotivoErro() {
    this.filtroPessoas.set('error');
    this.mostrarPessoas.set(true);
    this.api.syncPessoas().subscribe({
      next: (lista) => {
        this.pessoas.set(lista);
        const primeiroErro = lista.find((p) => p.status === 'error');
        this.pessoaDetalhada.set(primeiroErro ? this.chavePessoa(primeiroErro) : null);
      },
      error: () => {
        this.pessoas.set([]);
        this.pessoaDetalhada.set(null);
      },
    });
  }

  chavePessoa(pessoa: SyncPessoa): string {
    return `${pessoa.tipo}_${pessoa.id}`;
  }

  /** Abre/fecha o detalhe do retorno do terminal sem perder o filtro atual. */
  toggleDetalhePessoa(pessoa: SyncPessoa) {
    const chave = this.chavePessoa(pessoa);
    this.pessoaDetalhada.update((atual) => (atual === chave ? null : chave));
  }

  readonly chipAtivo =
    'px-3 py-1.5 rounded-xl text-xs font-semibold border bg-accent/10 border-accent/40 text-accent';
  readonly chipInativo =
    'px-3 py-1.5 rounded-xl text-xs font-medium border bg-white dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/10 transition';

  /** Contadores clicáveis da sincronização, na ordem da tela. */
  contadoresSync(s: FacialSyncStatus): {
    status: SyncPessoa['status'];
    label: string;
    valor: number;
    cor: string;
    alerta: boolean;
  }[] {
    return [
      { status: 'synced', label: 'Enviados', valor: s.synced, cor: 'text-emerald-600 dark:text-emerald-400', alerta: false },
      { status: 'pending', label: 'Pendentes', valor: s.pending, cor: 'text-amber-600 dark:text-amber-400', alerta: false },
      { status: 'aguardando_aceite', label: 'Aguardando aceite', valor: s.aguardando_aceite ?? 0, cor: 'text-sky-600 dark:text-sky-400', alerta: false },
      {
        status: 'error',
        label: 'Erros',
        valor: s.error,
        cor: s.error > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400',
        alerta: s.error > 0,
      },
      { status: 'no_photo', label: 'Sem foto', valor: s.semFoto, cor: 'text-slate-500 dark:text-slate-400', alerta: false },
    ];
  }

  classeContador(status: SyncPessoa['status'], alerta: boolean): string {
    const base = 'text-left rounded-2xl p-3 border transition active:scale-[0.98] ';
    if (this.mostrarPessoas() && this.filtroPessoas() === status) {
      return base + 'border-accent bg-accent/5 ring-2 ring-accent/20';
    }
    if (alerta) return base + 'border-rose-500/30 bg-rose-500/5 hover:border-rose-500/50';
    return base + 'border-slate-200/70 dark:border-white/10 bg-slate-50/60 dark:bg-white/5 hover:border-accent/40';
  }

  tituloListaPessoas(): string {
    return (
      { error: 'Com erro', pending: 'Pendentes', aguardando_aceite: 'Aguardando aceite', synced: 'Enviados', no_photo: 'Sem foto' } as Record<string, string>
    )[this.filtroPessoas() ?? ''] ?? 'Todas as pessoas';
  }

  nomesTerminais(lista: { nome: string }[]): string {
    return lista.map((t) => t.nome).join(', ');
  }

  /** Resumo dos filtros de sincronização ("todos" quando nada marcado). */
  resumoAlvoSync(): string {
    const cats = this.categoriasDisponiveis
      .filter((c) => this.categoriasSync().has(c.id))
      .map((c) => c.label.toLowerCase());
    const terms = this.terminais().filter((t) => this.terminaisSync().has(t.id)).map((t) => t.nome);
    const quem = cats.length ? cats.join(', ') : 'todas as pessoas';
    const onde = terms.length ? terms.join(', ') : 'todos os terminais';
    return `${quem} · ${onde}`;
  }

  loadHealth() {
    this.api.health().subscribe({
      // A API antiga (Elastic Beanstalk) pode responder antes de o novo front
      // (Amplify) ser publicado, ou o inverso: tolera a falta dos campos novos.
      next: (h) =>
        this.health.set({
          ...h,
          fantasmas: {
            ...h.fantasmas,
            terminaisComFalha: h.fantasmas?.terminaisComFalha ?? [],
            terminaisVarridos: h.fantasmas?.terminaisVarridos ?? 0,
          },
        }),
      error: () => {},
    });
  }

  /** Estado do interfone de cada facial (só síndico). `?.`: os testes antigos usam um dublê da API sem o método. */
  loadInterfone() {
    if (!this.souSindico) return;
    this.api.estadoInterfone?.()?.subscribe({
      next: (r) => {
        if (this.destruido) return;
        this.interfonePorId.set(r?.contratado ? Object.fromEntries((r.faciais ?? []).map((f) => [f.id, f])) : {});
      },
      // Sem o módulo ou sem rede: o cartão só não mostra o interfone.
      error: () => undefined,
    });
  }

  /** PIN/QR no facial de cada facial (só síndico). `?.`: dublês de API de specs antigos não têm o método. */
  private loadCredenciais(list: TerminalFacial[]) {
    if (!this.souSindico) return;
    for (const t of list) {
      if (t.tipo !== 'facial') continue;
      this.api.credencialDoTerminal?.(t.id)?.subscribe({
        next: (c) => {
          if (!this.destruido) this.credencialPorId.update((m) => ({ ...m, [t.id]: c }));
        },
        error: () => undefined,
      });
    }
  }

  /** Alterna "lê / não lê" do QR no facial (grava o valor do aparelho). */
  alternarQrNoFacial(t: TerminalFacial) {
    const atual = this.credencialPorId()[t.id];
    if (!atual || this.credencialEmAndamento() !== null) return;
    const novo = atual.qr_no_facial === 'le' ? 'nao_le' : 'le';
    this.credencialEmAndamento.set(t.id);
    this.api.definirQrNoFacial(t.id, novo).subscribe({
      next: () => {
        this.credencialEmAndamento.set(null);
        this.credencialPorId.update((m) => ({ ...m, [t.id]: { ...atual, qr_no_facial: novo, qr_forcado: novo } }));
        this.avisarSucesso(novo === 'le' ? 'O QR do passe vai também para este facial.' : 'Este facial não recebe mais o QR do passe.');
      },
      error: (err) => {
        this.credencialEmAndamento.set(null);
        this.avisarErro(err?.error?.message ?? 'Não foi possível salvar a leitura de QR deste terminal.');
      },
    });
  }

  /** Lê ('ler') ou ajusta ('ajustar') o modo de verificação do aparelho pelo agente local. */
  consultarModo(t: TerminalFacial, acao: 'ler' | 'ajustar') {
    if (this.credencialEmAndamento() !== null) return;
    this.credencialEmAndamento.set(t.id);
    this.api.modoVerificacao(t.id, acao).subscribe({
      next: (r) => {
        this.credencialEmAndamento.set(null);
        this.modoPorId.update((m) => ({ ...m, [t.id]: r }));
        if (!r.ok) this.avisarErro(r.error ?? 'O terminal não respondeu sobre o modo de verificação.');
        else if (acao === 'ajustar') this.avisarSucesso('Modo do terminal ajustado: agora aceita senha e cartão.');
      },
      error: (err) => {
        this.credencialEmAndamento.set(null);
        this.avisarErro(err?.error?.message ?? 'Não foi possível falar com o terminal pelo agente local.');
      },
    });
  }

  /** "sim" / "não" / null (ainda não lido) — por usuário (Hikvision/Control iD) conta como sim. */
  aceitaSenhaCartao(id: number): 'sim' | 'nao' | null {
    const m = this.modoPorId()[id];
    if (!m || !m.ok) return null;
    return m.porUsuario || m.aceitaSenhaCartao ? 'sim' : 'nao';
  }

  atualizarInterfone(e: EstadoInterfoneFacial) {
    this.interfonePorId.update((m) => ({ ...m, [e.id]: e }));
  }

  loadAgentTelemetria() {
    this.api.agentSaude().subscribe({
      next: (t) => {
        if (this.destruido) return;
        this.confirmarSeAtualizou(this.agentTelemetria(), t);
        this.agentTelemetria.set(t);
        this.ajustarRitmoDaSaude();
      },
      // Mesmo sem resposta, a janela do clique precisa poder fechar.
      error: () => this.ajustarRitmoDaSaude(),
    });
  }

  loadDescobertos() {
    this.api.descobertos().subscribe({
      next: (d) => {
        this.descobertos.set(d);
        // O pedido de "Procurar na rede" só termina quando chega um resultado
        // mais novo que o clique — evita marcar "concluído" com um resultado
        // antigo que já estava em cache.
        if (
          this.procuraPedidaEm != null &&
          d.recebido_em &&
          new Date(d.recebido_em).getTime() >= this.procuraPedidaEm
        ) {
          this.encerrarProcura();
        }
      },
      error: () => this.encerrarProcura(),
    });
  }

  /** DeviceClass do DHIP → rótulo curto; null quando o protocolo não informa. */
  rotuloClasse(classe: string | null | undefined): string | null {
    if (!classe) return null;
    const c = classe.toUpperCase();
    return c.startsWith('BSC') || c.startsWith('ASC') ? 'Controle de acesso' : 'Câmera/gravador';
  }

  private encerrarProcura() {
    this.procurando.set(false);
    this.procuraPedidaEm = null;
    if (this.procuraTimer) clearTimeout(this.procuraTimer);
    this.procuraTimer = undefined;
  }

  /** Abre o cadastro já preenchido com o que a varredura achou (sem senha — nunca vem da LAN). */
  abrirCadastroDe(a: AparelhoEncontrado) {
    this.editingId.set(null);
    this.limparEstadoDoModal();
    // Só vira LPR o que se declara câmera/gravador; sem classe (Control iD,
    // Hikvision) pode ser controle de acesso e continua como terminal facial.
    const tipo = this.rotuloClasse(a.classe) === 'Câmera/gravador' ? 'lpr' : 'facial';
    const base = this.emptyForm();
    const octeto = String(a.ip ?? '').split('.').pop();
    const marca = this.rotuloFabricante(a.fabricante);
    this.form = {
      ...base,
      nome: `${a.modelo ? `${marca} ${a.modelo}` : marca} (.${octeto})`,
      tipo,
      sentido: this.sentidoPadrao(tipo),
      fabricante: a.fabricante,
      modelo: a.modelo ?? '',
      ip: a.ip,
      porta: a.porta,
      api_user: base.api_user || 'admin',
      mac: a.mac,
      numero_serie: a.numero_serie,
    };
    this.sentidoPreSelecionado = tipo !== 'facial';
    // Tudo o mais já veio da rede: o operador só digita a senha.
    this.focarSenhaAoAbrir = true;
    this.showModal.set(true);
  }

  /** Rótulo de vitrine da marca ("control_id" → "Control iD"); cai no valor cru se não conhecer. */
  rotuloFabricante(valor: string): string {
    for (const t of this.tiposDispositivo) {
      const f = t.fabricantes.find((x) => x.value === valor);
      if (f) return f.label;
    }
    return valor;
  }

  /** Pede ao agente uma nova varredura da LAN; o resultado chega pelo polling de `loadDescobertos()`. */
  procurarNaRede() {
    this.procurando.set(true);
    this.procuraSemResposta.set(null);
    this.procuraPedidaEm = Date.now();
    if (this.procuraTimer) clearTimeout(this.procuraTimer);
    // O agente pega o pedido no próximo poll (segundos) e a varredura leva
    // ~10–30 s; 60 s sem resultado novo = agente offline ou travado.
    this.procuraTimer = setTimeout(() => {
      this.encerrarProcura();
      this.procuraSemResposta.set('O agente não respondeu. Confira se ele está online.');
    }, 60_000);
    this.api.procurarDescobertos().subscribe({
      error: () => this.encerrarProcura(),
    });
  }

  /** "há 3 min" / "há 2h" — para last-seen do agente e da varredura de fantasmas. */
  tempoRelativo(iso: string | null): string {
    if (!iso) return 'sem registro';
    const diffMs = this.agora().getTime() - new Date(iso).getTime();
    const min = Math.max(0, Math.floor(diffMs / 60_000));
    if (min < 1) return 'agora mesmo';
    if (min < 60) return `há ${min} min`;
    const h = Math.floor(min / 60);
    if (h < 24) return `há ${h}h`;
    return `há ${Math.floor(h / 24)}d`;
  }

  // Modal
  readonly showModal = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly saving = signal(false);
  readonly triggeringId = signal<number | null>(null);
  /** Erro do cadastro, desenhado DENTRO do modal (o aviso do topo fica atrás dele). */
  readonly modalError = signal<string | null>(null);
  /** Passo final do cadastro de leitor por webhook: a URL que o equipamento precisa chamar. */
  readonly webhookCriado = signal<{ nome: string; url: string } | null>(null);
  readonly webhookCriadoCopiado = signal(false);
  /** O sentido "entrada" foi posto pela tela (e não pelo operador) ao escolher um leitor. */
  private sentidoPreSelecionado = false;
  private focarSenhaAoAbrir = false;

  /** O campo de senha só existe com o modal aberto; foca assim que ele é criado. */
  @ViewChild('senhaInput') set senhaInput(el: ElementRef<HTMLInputElement> | undefined) {
    if (el && this.focarSenhaAoAbrir) {
      this.focarSenhaAoAbrir = false;
      el.nativeElement.focus();
    }
  }

  form: CreateTerminalFacial = this.emptyForm();

  // Define quais campos e fabricantes fazem sentido por tipo de dispositivo.
  // Mantém o form coerente: terminal facial precisa de credenciais e fabricantes
  // específicos; botoeira simples geralmente é HTTP plain sem auth.
  readonly tiposDispositivo = [
    {
      value: 'facial',
      label: 'Terminal Facial',
      hint: 'Reconhece pessoas por biometria e dispara o acesso quando identifica um rosto cadastrado.',
      requerAuth: true,
      // Só marcas com cadastro de rosto implementado de ponta a ponta (enroll,
      // remoção e eventos). ZKTeco saiu daqui: fala protocolo binário na porta
      // 4370, não HTTP — o terminal era aceito no cadastro e nunca recebia
      // nenhuma biometria, sem erro visível para o síndico.
      fabricantes: [
        { value: 'intelbras', label: 'Intelbras' },
        { value: 'hikvision', label: 'HikVision' },
        { value: 'control_id', label: 'Control iD' },
        { value: 'dahua', label: 'Dahua' },
      ],
      modeloPlaceholder: 'Ex: iDFace 373',
    },
    {
      value: 'botoeira',
      label: 'Botoeira Relé IP',
      hint: 'Aciona um relé via HTTP para abrir porta ou destravar trinco. Geralmente sem autenticação na LAN.',
      requerAuth: false,
      fabricantes: [
        { value: 'control_id', label: 'Control iD' },
        { value: 'intelbras', label: 'Intelbras' },
        { value: 'hikvision', label: 'HikVision' },
        { value: 'genérico', label: 'Genérico HTTP' },
        { value: 'outro', label: 'Outro' },
      ],
      modeloPlaceholder: 'Ex: ITC-100/IP',
    },
    {
      value: 'catraca',
      label: 'Catraca Eletrônica IP',
      hint: 'Aciona a liberação da catraca. Tipicamente HTTP autenticado no fabricante específico.',
      requerAuth: true,
      fabricantes: [
        { value: 'control_id', label: 'Control iD' },
        { value: 'intelbras', label: 'Intelbras' },
        { value: 'hikvision', label: 'HikVision' },
        { value: 'henry', label: 'Henry' },
        { value: 'topdata', label: 'Topdata' },
        { value: 'outro', label: 'Outro' },
      ],
      modeloPlaceholder: 'Ex: Catraca Henry Pulsar',
    },
    {
      value: 'tag_reader',
      label: 'Leitor de Tags RFID',
      hint: 'Lê a tag (Mifare/EM-Marin) e envia a leitura para a Prestare. Reconhece a tag cadastrada no morador, no visitante ou no veículo.',
      requerAuth: false,
      fabricantes: [
        { value: 'hid', label: 'HID' },
        { value: 'control_id', label: 'Control iD' },
        { value: 'intelbras', label: 'Intelbras' },
        // Leitor Hikvision posta AccessControllerEvent (com cardNo), formato
        // entendido pelo webhook desde a camada de payloads nativos.
        { value: 'hikvision', label: 'HikVision' },
        { value: 'genérico', label: 'Genérico (Wiegand→IP)' },
        { value: 'outro', label: 'Outro' },
      ],
      modeloPlaceholder: 'Ex: HID iCLASS R10',
    },
    {
      value: 'qrcode_reader',
      label: 'Leitor de QR Code',
      hint: 'Lê o QR Code de acesso que o morador mostra no app e envia a leitura para a Prestare, que reconhece de quem é o código.',
      requerAuth: false,
      fabricantes: [
        { value: 'genérico', label: 'Genérico' },
        { value: 'control_id', label: 'Control iD' },
        { value: 'intelbras', label: 'Intelbras' },
        { value: 'outro', label: 'Outro' },
      ],
      modeloPlaceholder: 'Ex: Leitor QR USB→IP',
    },
    {
      value: 'lpr',
      label: 'Câmera LPR (leitor de placa)',
      hint: 'Lê a placa do veículo e identifica pelo cadastro: carro do morador (Veículos) ou liberação temporária (Vagas). Placa não cadastrada fica registrada como negada para a portaria avaliar.',
      // Mostra os campos, mas não cobra: a placa chega por webhook e a API
      // aceita a câmera sem credenciais (ver `credenciaisObrigatorias`).
      requerAuth: true,
      fabricantes: [
        { value: 'intelbras', label: 'Intelbras' },
        { value: 'hikvision', label: 'HikVision' },
        { value: 'dahua', label: 'Dahua' },
        { value: 'genérico', label: 'Genérico (webhook HTTP)' },
        { value: 'outro', label: 'Outro' },
      ],
      modeloPlaceholder: 'Ex: Intelbras VIP 5450 LPR',
    },
    {
      value: TIPO_DEVICE_GUARITA,
      label: 'Módulo Guarita (Nice/Linear)',
      hint: 'Central da garagem (MG3000). O Guarita continua decidindo a abertura; a Prestare importa o cadastro, grava controles e tags, traz o histórico e aciona os relés pelo agente local.',
      // Não usa usuário/senha HTTP: só a palavra de autorização TCP, opcional.
      requerAuth: false,
      fabricantes: [{ value: FABRICANTE_GUARITA, label: 'Nice / Linear-HCS' }],
      modeloPlaceholder: 'Ex: MG3000',
    },
  ] as const;

  /** Cadastro em edição é de um Módulo Guarita. */
  get ehGuarita(): boolean {
    return this.form.tipo === TIPO_DEVICE_GUARITA;
  }

  /** Guaritas ativos da lista: cada um ganha o seu painel abaixo dos cartões. */
  readonly guaritas = computed(() =>
    this.terminais().filter((t) => t.tipo === TIPO_DEVICE_GUARITA && t.ativo !== 0),
  );

  get tipoSelecionado() {
    return (
      this.tiposDispositivo.find((t) => t.value === this.form.tipo) ??
      this.tiposDispositivo[0]
    );
  }

  /**
   * Chamado quando o operador troca o tipo no dropdown. Reajusta o
   * fabricante para o primeiro válido daquele tipo, evitando que sobre uma
   * combinação inconsistente (ex: tipo=botoeira + fabricante=zkteco).
   */
  onTipoChange() {
    const tipoCfg = this.tipoSelecionado;
    const fabricanteAtualValido = tipoCfg.fabricantes.some(
      (f) => f.value === this.form.fabricante,
    );
    if (!fabricanteAtualValido) {
      // Só há uma marca possível (ex.: Guarita): não há o que escolher. Com várias, o operador escolhe.
      this.form.fabricante = tipoCfg.fabricantes.length === 1 ? tipoCfg.fabricantes[0].value : '';
    }
    // Se o tipo novo não precisa de auth, limpa pra não enviar credenciais
    // antigas sem querer.
    if (!tipoCfg.requerAuth) {
      this.form.api_user = '';
      this.form.api_password = '';
    }
    // Porta padrão do Guarita (9000) e de volta à 80 ao sair dele — só quando
    // a porta ainda é a padrão do tipo anterior, para não apagar o que foi digitado.
    if (this.editingId() == null) {
      const porta = Number(this.form.porta);
      if (this.ehGuarita && (porta === 80 || !porta)) this.form.porta = PORTA_PADRAO_GUARITA;
      else if (!this.ehGuarita && porta === PORTA_PADRAO_GUARITA) this.form.porta = 80;
    }
    // Só no cadastro novo: na edição o sentido é escolha de quem cadastrou.
    if (this.editingId() == null) {
      if (this.sentidoPadrao(this.form.tipo) === 'entrada') {
        if (this.form.sentido !== 'entrada') this.sentidoPreSelecionado = true;
        this.form.sentido = 'entrada';
      } else if (this.sentidoPreSelecionado) {
        // A "entrada" tinha sido posta pela tela, não pelo operador: desfaz.
        this.form.sentido = 'auto';
        this.sentidoPreSelecionado = false;
      }
    }
  }

  /** Leitor de tag, de QR ou câmera LPR: a leitura chega por webhook, sem direção. */
  get leituraPorWebhook(): boolean {
    return TIPOS_LEITURA_POR_WEBHOOK.includes(this.form.tipo ?? '');
  }

  private sentidoPadrao(tipo: string | undefined): string {
    return TIPOS_LEITURA_POR_WEBHOOK.includes(tipo ?? '') ? 'entrada' : 'auto';
  }

  /** Usuário e senha são cobrados só de quem a Prestare precisa abrir/comandar
   *  (facial, catraca). A câmera LPR mostra os campos, mas eles são opcionais. */
  get credenciaisObrigatorias(): boolean {
    return this.tipoSelecionado.requerAuth && this.form.tipo !== 'lpr';
  }

  ngOnInit(): void {
    this.agora.set(this.relogio.agora());
    this.load();
    this.loadAreasSociais();
    this.loadSyncStatus();
    this.loadAgentInfo();
    this.loadHealth();
    this.loadAgentTelemetria();
    this.loadDescobertos();
    this.loadInterfone();
    // Atualiza o status online/offline dos aparelhos a cada 15s (silencioso),
    // refletindo o heartbeat do agente sem o operador clicar "Testar Conexão".
    this.statusInterval = setInterval(() => {
      this.agora.set(this.relogio.agora());
      this.load(true);
      this.loadHealth();
      this.loadAgentTelemetria();
      this.loadDescobertos();
      this.loadInterfone();
    }, 15_000);
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.atualizacaoPedidaEm = null;
    if (this.statusInterval) clearInterval(this.statusInterval);
    if (this.hideProgressTimer) clearTimeout(this.hideProgressTimer);
    if (this.procuraTimer) clearTimeout(this.procuraTimer);
    if (this.saudeRapidaInterval) clearInterval(this.saudeRapidaInterval);
    this.saudeRapidaInterval = undefined;
    if (this.agenteAtualizadoTimer) clearTimeout(this.agenteAtualizadoTimer);
  }

  loadSyncStatus() {
    this.api.syncStatus().subscribe({
      next: (s) => this.syncStatus.set(s),
      error: () => this.syncStatus.set(null),
    });
  }

  loadAgentInfo() {
    this.api.agentInfo().subscribe({
      next: (i) => {
        this.agentToken.set(i.agent_token);
        this.agentDownloadUrl.set(i.download_url);
      },
      error: () => {},
    });
  }

  /** Baixa a configuração do agente (.env ou instalar.bat) já personalizada. */
  baixarConfig(format: 'env' | 'bat') {
    this.baixando.set(format);
    this.api.downloadAgentConfig(format).subscribe({
      next: (blob) => {
        this.baixando.set(null);
        const nome = format === 'bat' ? 'instalar-agente.bat' : '.env';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nome;
        a.click();
        URL.revokeObjectURL(url);
      },
      error: () => {
        this.baixando.set(null);
        this.errorMessage.set('Falha ao gerar a configuração do agente.');
        setTimeout(() => this.errorMessage.set(null), 4000);
      },
    });
  }

  copiarChave() {
    const t = this.agentToken();
    if (!t) return;
    navigator.clipboard?.writeText(t);
    this.successMessage.set('Chave do agente copiada.');
    setTimeout(() => this.successMessage.set(null), 3000);
  }

  /**
   * Envia todos os rostos já cadastrados para os terminais faciais (back-fill).
   * Roda em segundo plano no servidor; aqui só dispara e acompanha o status.
   */
  /** Abre o painel de progresso e zera o estado da barra. */
  private startProgress() {
    if (this.hideProgressTimer) clearTimeout(this.hideProgressTimer);
    this.sawRunning = false;
    this.progressDone.set(false);
    this.displayPercent.set(0);
    this.progressVisible.set(true);
  }

  /** Esconde o painel imediatamente (sem estado de conclusão). */
  private hideProgress() {
    if (this.hideProgressTimer) clearTimeout(this.hideProgressTimer);
    this.progressVisible.set(false);
    this.progressDone.set(false);
  }

  syncAllRostos() {
    this.syncing.set(true);
    this.errorMessage.set(null);
    this.startProgress();
    const cats = Array.from(this.categoriasSync());
    const ids = Array.from(this.terminaisSync());
    this.api.syncAll(cats, ids).subscribe({
      next: (r) => {
        this.syncing.set(false);
        if (r.skipped) {
          this.hideProgress();
          this.errorMessage.set(
            r.reason === 'no_facial_devices'
              ? 'Cadastre um terminal facial antes de sincronizar.'
              : 'Sincronização desativada.',
          );
          setTimeout(() => this.errorMessage.set(null), 5000);
          return;
        }
        if (r.alreadyRunning) {
          this.successMessage.set('Sincronização já está em andamento.');
        } else if (!r.total) {
          // Nada a fazer: não há o que acompanhar, fecha o painel.
          this.hideProgress();
          this.successMessage.set(
            'Nenhum rosto pendente — tudo já sincronizado.',
          );
        } else {
          this.successMessage.set(
            `Enviando ${r.total} ${r.total === 1 ? 'rosto' : 'rostos'} para os terminais… acompanhe o progresso abaixo.`,
          );
        }
        setTimeout(() => this.successMessage.set(null), 6000);
        // Acompanha o progresso por alguns ciclos.
        this.pollSyncStatus();
      },
      error: (err) => {
        this.syncing.set(false);
        this.hideProgress();
        this.errorMessage.set(
          err?.error?.message ?? 'Falha ao sincronizar rostos.',
        );
        setTimeout(() => this.errorMessage.set(null), 5000);
      },
    });
  }

  unsyncAllRostos() {
    this.cleaning.set(true);
    this.errorMessage.set(null);
    this.startProgress();
    const cats = Array.from(this.categoriasSync());
    const ids = Array.from(this.terminaisSync());
    this.api.unsyncAll(cats, ids).subscribe({
      next: (r) => {
        this.cleaning.set(false);
        if (r.skipped) {
          this.hideProgress();
          this.errorMessage.set(
            r.reason === 'no_facial_devices'
              ? 'Nenhum terminal facial ativo encontrado.'
              : 'Remoção desativada.',
          );
          setTimeout(() => this.errorMessage.set(null), 5000);
          return;
        }
        if (r.alreadyRunning) {
          this.successMessage.set('Uma operação de sincronização/limpeza já está em andamento.');
        } else if (!r.total) {
          this.hideProgress();
          this.successMessage.set(
            'Nenhum rosto cadastrado no banco para remover.',
          );
        } else {
          this.successMessage.set(
            `Removendo ${r.total} ${r.total === 1 ? 'rosto' : 'rostos'} dos terminais… acompanhe o progresso abaixo.`,
          );
        }
        setTimeout(() => this.successMessage.set(null), 6000);
        this.pollSyncStatus();
      },
      error: (err) => {
        this.cleaning.set(false);
        this.hideProgress();
        this.errorMessage.set(
          err?.error?.message ?? 'Falha ao remover rostos.',
        );
        setTimeout(() => this.errorMessage.set(null), 5000);
      },
    });
  }

  /** Atualiza o status a cada ~1,2s enquanto o back-fill estiver rodando. */
  private pollSyncStatus(restantes = 200) {
    this.api.syncStatus().subscribe({
      next: (s) => {
        this.syncStatus.set(s);
        if (this.mostrarPessoas()) this.loadPessoas();

        if (s.running) {
          this.sawRunning = true;
          this.displayPercent.set(this.syncProgressPercentage);
          // Inicializa variáveis do cálculo de ETA se acabou de iniciar
          if (this.syncStartTime === null) {
            this.syncStartTime = Date.now();
            this.initialPending = s.pending;
            this.etaText.set('Calculando tempo restante...');
          } else {
            // Calcula progresso e taxa de transferência
            const elapsedMs = Date.now() - this.syncStartTime;
            const processed = (this.initialPending ?? 0) - s.pending;

            if (processed > 0 && elapsedMs > 1000) {
              const ratePerMs = processed / elapsedMs;
              const remainingMs = s.pending / ratePerMs;
              const remainingSeconds = Math.ceil(remainingMs / 1000);

              if (remainingSeconds <= 0) {
                this.etaText.set('Concluindo...');
              } else if (remainingSeconds < 60) {
                this.etaText.set(`Tempo restante: ~${remainingSeconds}s`);
              } else {
                const mins = Math.floor(remainingSeconds / 60);
                const secs = remainingSeconds % 60;
                this.etaText.set(`Tempo restante: ~${mins} min ${secs}s`);
              }
            } else {
              this.etaText.set('Calculando tempo restante...');
            }
          }
        } else {
          // Reseta variáveis do cálculo de ETA se terminou
          this.syncStartTime = null;
          this.initialPending = null;
        }

        // Agendamento do próximo ciclo / encerramento do painel.
        if (s.running && restantes > 0) {
          setTimeout(() => this.pollSyncStatus(restantes - 1), 1200);
        } else if (!s.running) {
          if (this.sawRunning) {
            // Terminou de verdade: segura em 100% "Concluído" por um instante.
            this.finishProgress();
          } else if (restantes > 195) {
            // Pode ainda não ter iniciado no backend; espera alguns ciclos.
            setTimeout(() => this.pollSyncStatus(restantes - 1), 1200);
          } else {
            // Não iniciou após várias tentativas: fecha silenciosamente.
            this.hideProgress();
            this.syncing.set(false);
            this.cleaning.set(false);
          }
        }
      },
      error: () => {},
    });
  }

  /** Segura a barra em 100% com selo de "Concluído" e fecha suavemente. */
  private finishProgress() {
    this.displayPercent.set(100);
    this.progressDone.set(true);
    this.etaText.set(null);
    this.syncStartTime = null;
    this.initialPending = null;
    if (this.hideProgressTimer) clearTimeout(this.hideProgressTimer);
    this.hideProgressTimer = setTimeout(() => {
      this.progressVisible.set(false);
      this.progressDone.set(false);
      this.syncing.set(false);
      this.cleaning.set(false);
      // Recarrega os contadores finais (enviados/erros/sem foto).
      this.loadSyncStatus();
    }, 2600);
  }

  /** Mostra/oculta a lista por pessoa e carrega quando abre. */
  togglePessoas() {
    const novo = !this.mostrarPessoas();
    this.mostrarPessoas.set(novo);
    if (novo) {
      this.filtroPessoas.set(null);
      this.loadPessoas();
    }
  }

  loadPessoas() {
    this.api.syncPessoas().subscribe({
      next: (l) => this.pessoas.set(l),
      error: () => this.pessoas.set([]),
    });
  }

  /** Re-tenta o envio de UMA pessoa (ex.: depois de trocar a foto). */
  retryPessoa(p: SyncPessoa) {
    const key = this.chavePessoa(p);
    this.retryingPessoa.set(key);
    this.errorMessage.set(null);
    const obs =
      p.tipo === 'morador'
        ? this.api.syncMorador(p.id)
        : this.api.syncVisitante(p.id);
    obs.subscribe({
      next: () => {
        this.retryingPessoa.set(null);
        this.pessoaDetalhada.set(null);
        this.loadPessoas();
        this.loadSyncStatus();
      },
      error: (err) => {
        this.retryingPessoa.set(null);
        this.loadPessoas();
        this.errorMessage.set(err?.error?.message ?? 'Não foi possível reenviar este rosto.');
        setTimeout(() => this.errorMessage.set(null), 5000);
      },
    });
  }

  /** Label legível da categoria. */
  labelCategoria(cat: string): string {
    return rotuloTipoPessoa(cat) || cat;
  }

  private emptyForm(): CreateTerminalFacial {
    return {
      nome: '',
      tipo: 'facial',
      sentido: 'auto',
      confianca_minima: 0,
      // Sem marca pré-escolhida: o operador escolhe (a marca define o protocolo
      // usado para falar com o aparelho).
      fabricante: '',
      modelo: '',
      ip: '',
      porta: 80,
      api_user: '',
      api_password: '',
      id_area_social: null,
      controle_acesso_facial: false,
      mac: null,
      numero_serie: null,
    };
  }

  loadAreasSociais() {
    this.areasApi.listAreas().subscribe({
      next: (list) => this.areasSociais.set(list ?? []),
      error: () => this.areasSociais.set([]),
    });
  }

  // Botoeira é só acionador (não identifica pessoa), então sentido não se aplica.
  // No Guarita o sentido é de cada portão (painel do Guarita), não do aparelho.
  get mostrarSentido(): boolean {
    return this.form.tipo !== 'botoeira' && !this.ehGuarita;
  }

  // Vincular a uma área de lazer só faz sentido em terminais que identificam
  // pessoas (facial/catraca) — botoeira e Guarita (garagem) não contam ocupação.
  get mostrarArea(): boolean {
    return this.form.tipo !== 'botoeira' && !this.ehGuarita;
  }

  // Confiança mínima só faz sentido em reconhecimento facial.
  get mostrarConfianca(): boolean {
    return this.form.tipo === 'facial';
  }

  load(silent = false) {
    if (!silent) this.loading.set(true);
    this.api.list().subscribe({
      next: (list) => {
        this.terminais.set(list);
        // Status automático do aparelho: vem do heartbeat do agente
        // (device_online). Se ainda é desconhecido (null) mas o operador testou
        // manualmente, preserva o resultado do teste.
        this.statusMap.update((m) => {
          const next = { ...m };
          for (const t of list) {
            if (t.device_online === true || t.device_online === false) {
              next[t.id] = t.device_online;
            } else if (next[t.id] === undefined) {
              next[t.id] = null;
            }
          }
          return next;
        });
        this.loading.set(false);
        this.loadCredenciais(list);
      },
      error: (err) => {
        this.loading.set(false);
        if (!silent) {
          this.errorMessage.set(
            err?.error?.message ?? 'Falha ao carregar terminais.',
          );
        }
      },
    });
  }

  openCreate() {
    this.editingId.set(null);
    this.limparEstadoDoModal();
    this.form = this.emptyForm();
    this.areaOriginal = null;
    this.showModal.set(true);
  }

  /** Espaço a que o terminal em edição estava ligado ao abrir o modal. */
  private areaOriginal: number | null = null;

  openEdit(t: TerminalFacial) {
    this.editingId.set(t.id);
    this.limparEstadoDoModal();
    this.form = {
      nome: t.nome,
      tipo: t.tipo || 'facial',
      sentido: t.sentido || 'auto',
      confianca_minima: t.confianca_minima ?? 0,
      fabricante: t.fabricante,
      modelo: t.modelo ?? '',
      ip: t.ip,
      porta: t.porta,
      api_user: t.api_user ?? '',
      api_password: '',
      id_area_social: t.id_area_social ?? null,
      controle_acesso_facial: t.controle_acesso_facial === 1,
    };
    this.areaOriginal = t.id_area_social ?? null;
    this.temPalavraEmEdicao.set(typeof t.tem_palavra === 'boolean' ? t.tem_palavra : null);
    this.showModal.set(true);
  }

  closeModal() {
    this.showModal.set(false);
    this.editingId.set(null);
    this.limparEstadoDoModal();
    // Segredos digitados não ficam no componente depois de fechar.
    this.form.api_password = '';
  }

  /** Guarita em edição já tem palavra gravada (`tem_palavra` da API); null = API não informa. */
  readonly temPalavraEmEdicao = signal<boolean | null>(null);

  /** Zera o que pertence a UMA abertura do modal (erro, passo do webhook, foco). */
  private limparEstadoDoModal() {
    this.modalError.set(null);
    this.webhookCriado.set(null);
    this.webhookCriadoCopiado.set(false);
    this.sentidoPreSelecionado = false;
    this.focarSenhaAoAbrir = false;
  }

  save() {
    if (!this.form.nome?.trim()) {
      this.modalError.set('Informe o nome do dispositivo.');
      return;
    }
    if (!this.form.ip?.trim()) {
      this.modalError.set('Informe o endereço IP do dispositivo.');
      return;
    }
    if (!this.form.fabricante) {
      this.modalError.set('Escolha o fabricante do dispositivo.');
      return;
    }
    // Facial e catraca precisam de usuário e senha — sem eles o terminal
    // recusa as chamadas (401). Na edição, senha em branco significa "manter a
    // atual", então só cobramos no cadastro.
    if (this.credenciaisObrigatorias) {
      if (!this.form.api_user) {
        this.modalError.set('Informe o usuário da API do dispositivo.');
        return;
      }
      if (this.editingId() == null && !this.form.api_password) {
        this.modalError.set('Informe a senha da API do dispositivo.');
        return;
      }
    }
    // Palavra do Guarita: o que a API aceita (1 a 15 caracteres ASCII 0x20–0x7D).
    if (this.ehGuarita && this.form.api_password && !PALAVRA_GUARITA_VALIDA.test(this.form.api_password)) {
      this.modalError.set('Use até 15 caracteres, sem acentos.');
      return;
    }
    // Tirar o espaço de um terminal que era de área: ele deixa de ser "de
    // reserva" e o próximo sync enrola todos os moradores nele.
    const ficaSemArea = !(this.mostrarArea && this.form.id_area_social);
    if (this.editingId() != null && this.areaOriginal != null && ficaSemArea) {
      this.confirm
        .ask({
          title: 'Remover espaço do terminal',
          message: 'Sem espaço vinculado, este terminal passa a liberar todos os moradores do condomínio.',
          confirmLabel: 'Remover espaço',
          variant: 'danger',
        })
        .then((ok) => {
          if (ok) this.enviarCadastro();
        });
      return;
    }
    this.enviarCadastro();
  }

  /** Grava o cadastro/edição do modal (validações e confirmação já feitas em `save`). */
  private enviarCadastro() {
    this.saving.set(true);
    this.modalError.set(null);
    this.errorMessage.set(null);

    const payload: CreateTerminalFacial = {
      nome: this.form.nome,
      tipo: this.form.tipo || 'facial',
      sentido: this.mostrarSentido ? this.form.sentido || 'auto' : 'auto',
      confianca_minima: this.mostrarConfianca
        ? Number(this.form.confianca_minima) || 0
        : 0,
      fabricante: this.form.fabricante,
      modelo: this.form.modelo || undefined,
      ip: this.form.ip,
      porta: Number(this.form.porta) || (this.ehGuarita ? PORTA_PADRAO_GUARITA : 80),
      // Guarita: sem usuário; a "senha" é a palavra de autorização TCP (em
      // branco na edição = manter a atual, como nas demais senhas).
      api_user: this.ehGuarita ? undefined : this.form.api_user || undefined,
      api_password: this.form.api_password || undefined,
      mac: this.form.mac ?? undefined,
      numero_serie: this.form.numero_serie ?? undefined,
      id_area_social: this.mostrarArea
        ? (this.form.id_area_social ? Number(this.form.id_area_social) : null)
        : null,
      // Só faz sentido com área vinculada; sem área, sempre 0.
      controle_acesso_facial:
        this.mostrarArea && this.form.id_area_social
          ? !!this.form.controle_acesso_facial
          : false,
    };

    const id = this.editingId();
    const obs =
      id != null ? this.api.update(id, payload) : this.api.create(payload);
    obs.subscribe({
      next: (salvo) => {
        this.saving.set(false);
        this.load();
        // Leitor novo só funciona depois de configurado para chamar a nossa
        // URL: em vez de fechar, o modal termina mostrando esse passo.
        if (
          id == null &&
          salvo?.webhook_token &&
          TIPOS_LEITURA_POR_WEBHOOK.includes(payload.tipo ?? '')
        ) {
          this.webhookCriado.set({
            nome: payload.nome,
            url: this.urlWebhook(salvo.webhook_token),
          });
          return;
        }
        this.successMessage.set(
          id != null ? 'Dispositivo atualizado.' : 'Dispositivo cadastrado.',
        );
        setTimeout(() => this.successMessage.set(null), 4000);
        this.closeModal();
        if (id != null) {
          // O que o teste anterior disse pode não valer mais (senha/marca/IP mudaram).
          this.limparDiagnostico(id);
          // Nem a recusa antiga do Remover/Desativar (a edição pode ter resolvido o motivo).
          this.limparResultadoAcao(id);
        } else if (payload.tipo === 'facial' && salvo?.id != null) {
          // Terminal facial novo: testa na hora, para o operador saber se a
          // senha e a marca estão certas. Vem depois de fechar o modal: o
          // teste nunca segura o cadastro.
          this.test(salvo, true);
        }
      },
      error: (err) => {
        this.saving.set(false);
        this.modalError.set(err?.error?.message ?? 'Falha ao salvar.');
      },
    });
  }

  remove(t: TerminalFacial) {
    if (this.acaoEmAndamento()[t.id]) return;
    if (!confirm(`Remover o dispositivo "${t.nome}"?`)) return;
    this.iniciarAcaoNoCard(t.id, 'remover');
    this.api.remove(t.id).subscribe({
      next: () => {
        this.encerrarAcaoNoCard(t.id);
        this.limparResultadoAcao(t.id);
        this.successMessage.set(`Dispositivo "${t.nome}" removido.`);
        setTimeout(() => this.successMessage.set(null), 4000);
        this.load();
      },
      error: (err) => {
        this.encerrarAcaoNoCard(t.id);
        // A API diz o motivo de cada 409 (histórico de acessos, agente offline
        // com rostos gravados, entregas no portão, Guarita com tags): o texto
        // fixo "tem acessos registrados" mentia nos outros casos.
        this.mostrarResultadoAcao(t.id, false, this.mensagemDeErro(err, t));
      },
    });
  }

  /**
   * Terminal com histórico não pode ser excluído (a API devolve 409): desativar
   * tira de operação sem apagar o log — o agente para de falar com ele.
   */
  alternarAtivo(t: TerminalFacial) {
    if (this.acaoEmAndamento()[t.id]) return;
    const desativar = t.ativo !== 0;
    const pergunta = desativar
      ? `Desativar "${t.nome}"? O agente para de usar este terminal; o histórico de acessos é mantido.`
      : `Reativar "${t.nome}"?`;
    if (!confirm(pergunta)) return;
    this.iniciarAcaoNoCard(t.id, desativar ? 'desativar' : 'reativar');
    this.api.update(t.id, { ativo: desativar ? 0 : 1 }).subscribe({
      next: () => {
        this.encerrarAcaoNoCard(t.id);
        if (desativar && !this.mostrarDesativados()) {
          // O card sai da lista no load(): o aviso fica acima dos cards.
          this.mostrarAvisoLista(`${t.nome} desativado. Veja em "Mostrar desativados".`);
        } else {
          this.mostrarResultadoAcao(
            t.id,
            true,
            desativar
              ? 'Dispositivo desativado: saiu de operação e o histórico de acessos foi mantido.'
              : 'Dispositivo reativado.',
          );
        }
        this.load();
      },
      error: (err) => {
        this.encerrarAcaoNoCard(t.id);
        this.mostrarResultadoAcao(
          t.id,
          false,
          err?.error?.message ?? 'Falha ao alterar o status do dispositivo.',
        );
      },
    });
  }

  private mensagemDeErro(err: any, t: TerminalFacial): string {
    const daApi = err?.error?.message;
    if (typeof daApi === 'string' && daApi.trim()) return daApi;
    if (err?.status === 409 && t.tipo !== TIPO_DEVICE_GUARITA) {
      return `"${t.nome}" tem acessos registrados e não pode ser excluído (o histórico precisa ser preservado). Use "Desativar" para tirá-lo de operação.`;
    }
    return 'Falha ao remover.';
  }

  private iniciarAcaoNoCard(id: number, acao: 'remover' | 'desativar' | 'reativar') {
    this.limparResultadoAcao(id);
    this.acaoEmAndamento.update((a) => ({ ...a, [id]: acao }));
  }

  private encerrarAcaoNoCard(id: number) {
    if (!this.acaoEmAndamento()[id]) return;
    this.acaoEmAndamento.update((a) => {
      const next = { ...a };
      delete next[id];
      return next;
    });
  }

  private mostrarResultadoAcao(id: number, ok: boolean, mensagem: string) {
    this.resultadoAcao.update((r) => ({ ...r, [id]: { ok, mensagem } }));
    // Sucesso some sozinho; recusa fica até a próxima ação no card.
    if (ok) {
      setTimeout(() => {
        if (this.resultadoAcao()[id]?.mensagem === mensagem) this.limparResultadoAcao(id);
      }, 6000);
    }
  }

  private mostrarAvisoLista(mensagem: string) {
    this.avisoLista.set(mensagem);
    setTimeout(() => {
      if (this.avisoLista() === mensagem) this.avisoLista.set(null);
    }, 8000);
  }

  alternarMostrarDesativados() {
    this.mostrarDesativados.update((v) => !v);
    this.avisoLista.set(null);
  }

  private limparResultadoAcao(id: number) {
    if (!(id in this.resultadoAcao())) return;
    this.resultadoAcao.update((r) => {
      const next = { ...r };
      delete next[id];
      return next;
    });
  }

  trigger(t: TerminalFacial) {
    this.triggeringId.set(t.id);
    this.errorMessage.set(null);
    this.api.trigger(t.id).subscribe({
      next: () => {
        this.triggeringId.set(null);
        this.successMessage.set(
          `Dispositivo "${t.nome}" acionado com sucesso.`,
        );
        setTimeout(() => this.successMessage.set(null), 4000);
      },
      error: (err) => {
        this.triggeringId.set(null);
        this.errorMessage.set(
          err?.error?.message ?? 'Falha ao acionar dispositivo.',
        );
        setTimeout(() => this.errorMessage.set(null), 4000);
      },
    });
  }

  /**
   * Testa a conexão e guarda o diagnóstico para o card do dispositivo.
   * `automatico` = disparado pelo cadastro (ninguém clicou): se a própria
   * chamada falhar, fica em silêncio em vez de assustar o operador.
   */
  test(t: Pick<TerminalFacial, 'id'>, automatico = false) {
    this.testingId.set(t.id);
    this.api.test(t.id).subscribe({
      next: (r) => {
        if (this.testingId() === t.id) this.testingId.set(null);
        const motivo = r.motivo ?? null;
        // Agente fora ou marca sem HTTP: o aparelho nem foi consultado, então
        // o selo dele não vira "Offline" — fica como estava sem teste.
        const naoConsultado = motivo === 'agente_offline' || motivo === 'marca_sem_http';
        this.statusMap.update((m) => ({ ...m, [t.id]: naoConsultado ? null : r.online }));
        // Aparelho respondeu (o agente fala com ele): a recusa antiga do
        // Remover/Desativar, ex. "agente offline", pode não valer mais.
        if (r.online) this.limparResultadoAcao(t.id);
        this.diagnosticos.update((d) => ({
          ...d,
          [t.id]: {
            ok: r.online,
            motivo,
            // API antiga devolve só { online }.
            mensagem: r.mensagem || (r.online ? 'Dispositivo online.' : 'Dispositivo offline.'),
            detalhe: r.detalhe || null,
          },
        }));
      },
      error: (err) => {
        if (this.testingId() === t.id) this.testingId.set(null);
        // A chamada do teste falhou (rede/servidor): isso não diz nada sobre o
        // aparelho, então o selo dele não muda.
        if (automatico) return;
        this.diagnosticos.update((d) => ({
          ...d,
          [t.id]: {
            ok: false,
            motivo: null,
            mensagem: err?.error?.message ?? 'Não foi possível concluir o teste. Tente novamente.',
            detalhe: null,
          },
        }));
      },
    });
  }

  private limparDiagnostico(id: number) {
    this.diagnosticos.update((d) => {
      const { [id]: _descartado, ...resto } = d;
      return resto;
    });
  }

  /** Ação do diagnóstico "agente offline": abre o passo a passo de instalação do agente. */
  abrirInstalacaoAgente() {
    this.mostrarInstalacao.set(true);
    document.getElementById('agente-local')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  /** URL completa do webhook de um dispositivo. Usa o protocolo atual do
   *  console (https em produção): forçar http:// quebrava o simulador servido
   *  por HTTPS (Mixed Content → "Failed to fetch"). */
  private urlWebhook(token: string): string {
    return `${window.location.origin}/api/facial/webhook/${token}`;
  }

  copyToken(t: TerminalFacial) {
    // Quem não é síndico recebe o terminal sem o token: não há URL para copiar.
    if (!t.webhook_token) return;
    navigator.clipboard?.writeText(this.urlWebhook(t.webhook_token));
    this.successMessage.set('URL do webhook copiada.');
    setTimeout(() => this.successMessage.set(null), 3000);
  }

  /** Copia a URL mostrada no passo final do cadastro de leitor. */
  copiarWebhookCriado() {
    const criado = this.webhookCriado();
    if (!criado) return;
    navigator.clipboard?.writeText(criado.url);
    this.webhookCriadoCopiado.set(true);
  }

  /**
   * Rotação do token do webhook: o token antigo (possivelmente exposto em
   * screenshot/log) para de valer NA HORA. O Agente Local e qualquer push
   * configurado com a URL antiga precisam ser atualizados.
   */
  rotateToken(t: TerminalFacial) {
    const confirmou = window.confirm(
      `Gerar um NOVO token de webhook para "${t.nome}"?\n\n` +
        'O token atual deixa de funcionar imediatamente. Você precisará ' +
        'atualizar a URL no Agente Local (arquivo .env) e em qualquer ' +
        'integração que use a URL antiga.',
    );
    if (!confirmou) return;
    this.api.rotateToken(t.id).subscribe({
      next: (res) => {
        t.webhook_token = res.webhook_token;
        navigator.clipboard?.writeText(this.urlWebhook(res.webhook_token));
        this.successMessage.set(
          'Token rotacionado — a NOVA URL do webhook já está na área de transferência.',
        );
        setTimeout(() => this.successMessage.set(null), 6000);
      },
      error: (err) => {
        this.errorMessage.set(
          err?.error?.message ?? 'Falha ao rotacionar o token do webhook.',
        );
        setTimeout(() => this.errorMessage.set(null), 5000);
      },
    });
  }

  // ===================== QR de entregas =====================

  /** Mostra o bloco do QR de entregas neste aparelho? */
  aceitaQrEntregas(t: TerminalFacial): boolean {
    return this.souSindico && TIPOS_QR_ENTREGAS.includes(t.tipo);
  }

  /** Cria o token (primeira vez) e já abre a folha para imprimir. */
  gerarQrEntregas(t: TerminalFacial) {
    this.pedirTokenEntrega(t);
  }

  /** Troca o token: a folha colada no portão deixa de valer. */
  async gerarNovoQrEntregas(t: TerminalFacial) {
    const ok = await this.confirm.ask({
      title: 'Gerar um novo QR de entregas?',
      message: AVISO_QR_ENTREGAS_TROCA,
      confirmLabel: 'Gerar novo',
      variant: 'danger',
    });
    if (ok) this.pedirTokenEntrega(t);
  }

  async desligarQrEntregas(t: TerminalFacial) {
    const ok = await this.confirm.ask({
      title: 'Desligar o QR de entregas?',
      message: AVISO_QR_ENTREGAS_TROCA,
      confirmLabel: 'Desligar',
      variant: 'danger',
    });
    if (!ok || this.qrEntregasEmAndamento() !== null) return;
    this.qrEntregasEmAndamento.set(t.id);
    this.api.removerTokenEntrega(t.id).subscribe({
      next: () => {
        this.qrEntregasEmAndamento.set(null);
        this.urlsEntrega.delete(t.id);
        this.trocarTokenEntrega(t.id, null);
        this.avisarSucesso('QR de entregas desligado. O QR impresso não abre mais a página.');
      },
      error: (err) => {
        this.qrEntregasEmAndamento.set(null);
        this.avisarErro(err?.error?.message ?? 'Não foi possível desligar o QR de entregas.');
      },
    });
  }

  /** Abre a folha (A5, QR desenhado aqui mesmo) numa janela nova e chama a impressão. */
  imprimirQrEntregas(t: TerminalFacial) {
    const token = t.token_entrega;
    if (!token) return;
    const url = this.urlsEntrega.get(t.id) ?? `${window.location.origin}/?entrega=${token}`;
    const html = htmlDaFolha({ condominio: this.api.nomeCondominio?.() ?? '', portao: t.nome, svgQr: svgDoQr(url) });
    const janela = window.open('', '_blank');
    if (!janela) {
      this.avisarErro('O navegador bloqueou a janela da folha. Permita pop-ups deste site e clique em "Imprimir QR de entregas".');
      return;
    }
    janela.document.write(html);
    janela.document.close();
    janela.focus();
    janela.print();
  }

  private pedirTokenEntrega(t: TerminalFacial) {
    if (this.qrEntregasEmAndamento() !== null) return;
    this.qrEntregasEmAndamento.set(t.id);
    this.api.gerarTokenEntrega(t.id).subscribe({
      next: (r) => {
        this.qrEntregasEmAndamento.set(null);
        this.urlsEntrega.set(t.id, r.url);
        const atualizado = this.trocarTokenEntrega(t.id, r.token) ?? { ...t, token_entrega: r.token };
        this.imprimirQrEntregas(atualizado);
      },
      error: (err) => {
        this.qrEntregasEmAndamento.set(null);
        this.avisarErro(err?.error?.message ?? 'Não foi possível gerar o QR de entregas.');
      },
    });
  }

  /** Troca o token na lista (sinal novo, para a tela redesenhar). */
  private trocarTokenEntrega(id: number, token: string | null): TerminalFacial | null {
    let atualizado: TerminalFacial | null = null;
    this.terminais.update((lista) =>
      lista.map((x) => {
        if (x.id !== id) return x;
        atualizado = { ...x, token_entrega: token };
        return atualizado;
      }),
    );
    return atualizado;
  }

  private avisarSucesso(msg: string) {
    this.successMessage.set(msg);
    setTimeout(() => this.successMessage.set(null), 4000);
  }

  private avisarErro(msg: string) {
    this.errorMessage.set(msg);
    setTimeout(() => this.errorMessage.set(null), 6000);
  }

  openCameraPreview(t: TerminalFacial) {
    this.viewingCameraTerminal.set(t);
    this.cameraLiveUrl.set(null);
    this.cameraPreviewUrl.set(null);
    this.cameraLiveFailed.set(false);
    this.cameraError.set(null);
    this.cameraLoading.set(true);
    this.cameraActive = true;

    // Tenta primeiro o Agent Local (localhost)
    this.cameraLiveUrl.set(`http://localhost:8788/liveview?t=${Date.now()}`);
  }

  closeCameraPreview() {
    this.cameraActive = false;
    this.viewingCameraTerminal.set(null);
    this.cameraLiveUrl.set(null);
    this.cameraPreviewUrl.set(null);
    this.cameraLiveFailed.set(false);
    this.cameraError.set(null);
    this.cameraLoading.set(false);
  }

  onCameraLiveError() {
    if (this.cameraLiveFailed()) return;
    this.cameraLiveFailed.set(true);
    this.cameraLiveUrl.set(null);
    this.tickCameraNuvem();
  }

  private tickCameraNuvem() {
    if (!this.cameraActive) return;
    const t = this.viewingCameraTerminal();
    if (!t) return;

    this.api.snapshot(t.id).subscribe({
      next: (r) => {
        if (!this.cameraActive) return;
        this.cameraLoading.set(false);
        this.cameraPreviewUrl.set(r.foto);
        // Próximo frame em 400ms
        setTimeout(() => this.tickCameraNuvem(), 400);
      },
      error: (e) => {
        if (!this.cameraActive) return;
        this.cameraLoading.set(false);
        this.cameraError.set(
          e?.error?.message ?? 'Falha ao conectar na câmera do terminal.',
        );
      },
    });
  }
}
