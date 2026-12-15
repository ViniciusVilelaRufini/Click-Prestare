import { Injectable, computed, inject, signal } from '@angular/core';
import { ToastService } from '../shared/toast.service';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, TimeoutError, firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { ehLoginDePortaria, ehPorteiro } from '../auth/papel';
import { RealtimeService } from '../shared/realtime.service';
import { ServerClockService } from '../core/server-clock.service';
import {
  ChamadaHoje,
  CorpoCadastro,
  DadosEntrada,
  ESTADOS_ESCUTA,
  EstadoEscuta,
  SugestaoOuvida,
  EventoChamada,
  InterfoneApi,
  RespostaCadastro,
  RespostaFoto,
  TipoChamada,
  temPortao,
} from './interfone.api';
import { CAUSA_MICROFONE, EstadoSessao, FimSessao, SessaoVoz, SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import { dataBrasilia } from './interfone-lista';

/** Chamada no painel do porteiro. `saindo` = foi a portaria que ligou (para a unidade). */
export interface ChamadaConsole extends EventoChamada {
  saindo?: boolean;
}

/**
 * Cadastro do visitante na ligação (chamada de facial atendida por este console). Com algo no formulário (digitado,
 * sugerido pela IA ou foto), continua aberto depois do fim da chamada: "Cadastrar" vale até 5 min depois do fim (aí
 * ele fecha sozinho), "Cadastrar e abrir portão" só em conversa. Intocado, fecha junto com a chamada.
 */
export interface CadastroChamada {
  chamada: ChamadaConsole;
  /** Escuta da IA (null: nenhum evento — escuta desligada ou fora do escopo; o formulário manual funciona igual). */
  escuta: EstadoEscuta | null;
  /** Última sugestão de cada campo ouvida pela IA. */
  sugestao: SugestaoOuvida;
  /** Hora (ms) em que a chamada terminou neste console (null: ainda em andamento). */
  fim: number | null;
  /** Resultado do último "Cadastrar"/"Tirar foto", mostrado dentro do formulário (nunca com o CPF). */
  mensagem: MensagemCadastro | null;
  /** Cadastrou: o formulário só mostra o resultado (com o PIN) e fecha sozinho. */
  concluido: boolean;
}

/** Quem hospeda a ligação ao facial: a gaveta "Liberar visitante" do Dashboard ou o "Entregador chegou" do Delivery. */
export type DonoHospedagem = 'liberar' | 'delivery';

export interface MensagemCadastro {
  tipo: 'ok' | 'erro';
  texto: string;
}

/**
 * Adendo 11/12 ("Ligar para o facial" no painel Liberar): o que o porteiro já digitou na aba Novo visitante. Entra no
 * cadastro da chamada como digitado por ele (a sugestão da IA não sobrescreve). `rotulo_apartamento` é opcional: só
 * evita procurar o rótulo da unidade de novo.
 */
export interface PreCadastroChamada {
  nome: string;
  cpf: string | null;
  id_apartamento: number | null;
  /** O painel Liberar só manda 'visita' | 'servico'; 'entrega' vem do rascunho de um formulário devolvido. */
  tipo: 'visita' | 'servico' | 'entrega';
  rotulo_apartamento?: string | null;
  /** Rascunho devolvido ao painel global (Task 7b): caixa do rosto marcada e foto tirada no formulário anterior. */
  consentimento?: boolean;
  previa?: string | null;
}

/** Eventos do <video> do painel que indicam troca do stream (atribuir `srcObject` reinicia o carregamento). */
const EVENTOS_TROCA_VIDEO = ['loadstart', 'emptied', 'loadedmetadata'] as const;

interface EscutaPendente {
  escuta: EstadoEscuta | null;
  sugestao: SugestaoOuvida;
  t: number;
}

const TIPOS: TipoChamada[] = ['facial_unidade', 'facial_portaria', 'portaria_unidade', 'unidade_portaria', 'portaria_facial'];
/** Ligações que a própria portaria faz (para a unidade ou para o facial): nunca tocam nos consoles. */
const SAINDO_DA_PORTARIA: readonly TipoChamada[] = ['portaria_unidade', 'portaria_facial'];
/** Depois de iniciar, quanto esperar o socket conectar antes de avisar que caiu (evita o aviso piscar ao abrir). */
const CARENCIA_CONEXAO_MS = 5_000;
const AVISO_MS = 10_000; // 01/12: 6 s era pouco para o porteiro notar
/** Módulo desligado: confere de novo de tempos em tempos (o síndico pode ligar com a portaria aberta). */
const RECONFERIR_DESLIGADO_MS = 10 * 60_000;
const NOVA_TENTATIVA_MS = 60_000;
/** Teto local de uma chamada tocando sem `interfone:fim` (o toque na portaria vai até 120 s). */
const TETO_TOQUE_MS = 130_000;
/** Chamada que tocou há menos que isto nunca é derrubada pela lista do dia (a lista pode ser mais velha que o evento). */
const PROTECAO_EVENTO_MS = 5_000;
/** De quanto em quanto tempo confere a virada do dia (meia-noite em Brasília). */
const VIRADA_MS = 60_000;
/** Teto de espera da API no atender, ligar e abrir: sem resposta, o console não fica travado em "Atendendo…". */
const ESPERA_API_MS = 10_000;
/**
 * Chamada na portaria vista só pela lista do dia (página recarregada, socket caído na transferência) toca se começou
 * há menos que isto; mais velha que isso é órfã (a API perdeu o fim).
 */
const JANELA_DA_LISTA_MS = 4 * 60_000;
/** 409 do atender (outro console ou a central reservou por 15 s): fora do toque até a reserva vencer. */
const AFASTAR_MS = 20_000;
const SEM_RESPOSTA = 'A central não respondeu. Tente de novo.';
const VERSAO_NOVA = 'O sistema foi atualizado. Recarregue a página (F5) para atender o interfone.';
/** Causas do JsSIP de falha de rede ou da central (não é "ninguém atendeu" nem "desligou"). */
const CAUSAS_DE_FALHA = new Set([
  'Connection Error', 'Request Timeout', 'RTP Timeout', 'No ACK', 'Dialog Error', 'Internal Error',
  'SIP Failure Code', 'Authentication Error', 'Incompatible SDP', 'Missing SDP', 'Bad Media Description',
]);

/** Mensagens dos 409 com `motivo` (contrato da API). */
const MOTIVOS: Record<string, string> = {
  em_andamento: 'Já existe uma ligação em andamento.',
  indisponivel: 'Interfone indisponível no momento.',
  sem_app: 'Ninguém dessa unidade recebe chamadas pelo app.',
  portaria_indisponivel: 'Portaria indisponível agora.',
  modulo_desligado: 'O interfone não está ligado neste condomínio.',
  // Portaria autônoma: a central e o porteiro do prédio disputam a mesma chamada.
  atendida_por_outro: 'Outra pessoa já atendeu esta chamada.',
  // Ligar para o facial.
  facial_offline: 'O facial não está conectado à central agora.',
  facial_sem_interfone: 'Este facial não está configurado no interfone.',
};

const FALHA_ABRIR = 'Não foi possível abrir o portão.';
/** Grave 14/12: o relé pode ter disparado sem confirmação (a API não manda DTMF): o porteiro confere. */
const ABRIR_NAO_CONFIRMADO = 'A central não confirmou a abertura. Confira o portão.';

/** Janela da API para cadastrar sem abrir depois do fim da chamada. */
const JANELA_CADASTRO_MS = 5 * 60_000;
/** Cadastro + abertura passam pelo agente: espera maior que a do abrir. */
const ESPERA_CADASTRO_MS = 20_000;
/** Depois de cadastrar, o resultado (com o PIN para o porteiro passar ao visitante) fica este tempo no formulário. */
const CONCLUIDO_MS = 15_000;
/** Escuta/sugestão que chega antes de o atender voltar vale este tempo. */
const PENDENTE_MS = 10_000;
const FALHA_CADASTRO = 'Não foi possível cadastrar o visitante. Tente de novo.';

/** Motivos do cadastro (`{ ok: false, motivo }` e erros HTTP com `motivo`) em texto para o porteiro. Nunca com o CPF. */
const MOTIVOS_CADASTRO: Record<string, string> = {
  pessoa_bloqueada: 'Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico.',
  cpf_de_outra_pessoa: 'Este CPF já está no cadastro de outra pessoa. Confira o CPF e o nome.',
  chamada_nao_atendida: 'A chamada não está mais em conversa: use "Cadastrar" (sem abrir o portão).',
  atendida_por_outro: 'Outra pessoa atendeu esta chamada.',
  chamada_expirada: 'O prazo para cadastrar esta chamada terminou (5 min depois do fim).',
  sem_portao: 'Esta chamada não tem portão.',
  unidade_obrigatoria: 'Escolha a unidade do visitante.',
  cadastro_em_andamento: 'O cadastro desta chamada já está em andamento.',
  nome_obrigatorio: 'Informe o nome do visitante.',
  cpf_invalido: 'CPF inválido. Confira os 11 números.',
  tipo_invalido: 'Escolha se é visita, prestador ou entrega.',
  id_apartamento: 'Unidade inválida. Escolha a unidade de novo.',
  chamada_nao_encontrada: 'A chamada não foi encontrada.',
  bloqueio_indisponivel: 'Não foi possível conferir o bloqueio agora. Tente de novo em instantes.',
  cadastro_indisponivel: 'Cadastro indisponível agora. Tente de novo em instantes.',
  modulo_desligado: 'O interfone não está ligado neste condomínio.',
  // Pessoa escolhida na lista de cadastrados (pedido do dono, 02/12).
  id_pessoa: 'Cadastro escolhido inválido. Escolha a pessoa de novo.',
  pessoa_de_outro_condominio: 'O cadastro escolhido não é deste condomínio. Escolha a pessoa de novo.',
  nome_da_pessoa_escolhida: 'O nome não é o do cadastro escolhido. Escolha a pessoa de novo ou limpe a seleção.',
  cpf_da_pessoa_escolhida: 'O CPF não é o do cadastro escolhido. Limpe a seleção para cadastrar outra pessoa.',
};

const FALHA_FOTO = 'Não foi possível tirar a foto. Tente de novo.';
const MOTIVOS_FOTO: Record<string, string> = {
  sem_rosto: 'Nenhum rosto na foto. Peça para o visitante olhar para a câmera.',
  mais_de_um: 'Mais de um rosto na foto. Só o visitante na frente da câmera.',
  rosto_pequeno: 'Rosto muito longe. Peça para o visitante chegar mais perto.',
  fora_do_centro: 'Rosto fora do centro. Peça para o visitante ficar de frente para a câmera.',
  de_lado: 'Rosto de lado. Peça para o visitante olhar de frente.',
  escuro: 'Foto escura demais. Peça para o visitante chegar mais perto da câmera.',
  borrado: 'Foto borrada. Peça para o visitante ficar parado.',
  sem_camera: 'Este facial não tira foto.',
  falhou: FALHA_FOTO,
  indisponivel: 'Foto indisponível agora.',
  chamada_nao_atendida: 'A chamada não está mais em conversa.',
  atendida_por_outro: 'Outra pessoa atendeu esta chamada.',
};

/**
 * Produção 01/12 (chamada 185): o CPF digitado é de outra Pessoa, com outro nome. A dica é o nome do cadastro
 * mascarado pela API (nunca o CPF); o formulário oferece "É a mesma pessoa".
 */
function textoCpfDeOutraPessoa(dica: unknown): string {
  const d = typeof dica === 'string' ? dica.trim() : '';
  return `Este CPF já está no cadastro de outra pessoa${d ? ` (${d})` : ''}. Confira o CPF e o nome. Se for mesmo essa pessoa, confirme abaixo.`;
}

function textoDe(tabela: Record<string, string>, motivo: unknown, padrao: string): string {
  return typeof motivo === 'string' && Object.hasOwn(tabela, motivo) ? tabela[motivo] : padrao;
}

/** Motivos do `{ ok: false, motivo }` do abrir (contrato da API) em texto para o porteiro. */
const MOTIVOS_ABRIR: Record<string, string> = {
  chamada_nao_encontrada: 'A chamada já terminou.',
  chamada_nao_atendida: 'A chamada não está mais em conversa.',
  atendida_por_outro: 'Outra pessoa atendeu esta chamada.',
  sem_portao: 'Esta chamada não tem portão para abrir.',
  indisponivel: 'Abertura do portão indisponível agora.',
  falha_ao_abrir: FALHA_ABRIR,
  abertura_nao_confirmada: ABRIR_NAO_CONFIRMADO,
  chamada_expirada: 'A chamada já terminou.',
  aguarde: 'Aguarde alguns segundos para abrir de novo.',
  modulo_desligado: MOTIVOS['modulo_desligado'],
};

/** Texto da recusa do abrir. Motivo desconhecido nunca aparece cru: vira a mensagem genérica. */
export function mensagemDoAbrir(motivo: unknown): string {
  return typeof motivo === 'string' && Object.hasOwn(MOTIVOS_ABRIR, motivo) ? MOTIVOS_ABRIR[motivo] : FALHA_ABRIR;
}

/**
 * Estado do interfone no console da portaria. Só existe para login de porteiro com o módulo ligado
 * (`GET /interfone/portaria/hoje` 403/404 = desligado).
 *
 * Zoneless: os callbacks do Socket.IO, do JsSIP e dos timers chegam fora de evento do Angular — tudo que a tela
 * mostra é gravado em signal.
 *
 * Fim da chamada: `interfone:fim` só tira a chamada da lista de toque. A conversa em andamento termina pelo SIP (a
 * central desliga o canal) ou pelo ENCERRAR — a API emite `interfone:fim` aos consoles também quando alguém atende,
 * inclusive quando quem atendeu foi este console.
 */
export interface AlertaUrgente {
  id: number;
  descricao: string;
  id_chamada: number | null;
}

@Injectable({ providedIn: 'root' })
export class InterfoneStore {
  private readonly api = inject(InterfoneApi);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly sip = inject(SipVoz);
  private readonly toque = inject(ToqueInterfone);
  private readonly toast = inject(ToastService);
  /** Hora do servidor: o PC da portaria costuma rodar adiantado (131 s no do dono), o que erraria a meia-noite. */
  private readonly relogio = inject(ServerClockService);

  readonly ativo = signal(false);
  readonly tocando = signal<ChamadaConsole[]>([]);
  readonly emChamada = signal<ChamadaConsole | null>(null);
  readonly estado = signal<EstadoSessao | null>(null);
  readonly hoje = signal<ChamadaHoje[]>([]);
  /** Hoje no calendário de Brasília (AAAA-MM-DD); muda sozinho na meia-noite com a tela aberta. */
  readonly diaHoje = signal(dataBrasilia(this.relogio.agora()));
  readonly mudo = signal(false);
  readonly abrindo = signal(false);
  /** id da chamada com o ATENDER em andamento (pedido à API). */
  readonly atendendo = signal<number | null>(null);
  readonly discando = signal(false);
  /** Hora (ms) em que a conversa começou — o contador do painel. */
  readonly inicioConversa = signal<number | null>(null);
  /** Mensagem curta que some sozinha ("Portão aberto.", "Ninguém atendeu."). */
  /** Emergências da IA (`alerta:novo` com urgente/tocar): ficam na tela e tocando até o porteiro fechar. */
  readonly alertasUrgentes = signal<AlertaUrgente[]>([]);
  readonly aviso = signal<string | null>(null);
  readonly erro = signal<string | null>(null);
  readonly microfoneNegado = signal(false);
  /** Cadastro do visitante da chamada de facial atendida aqui (null: nenhum aberto). */
  readonly cadastro = signal<CadastroChamada | null>(null);
  /**
   * Pré-cadastro da ligação pedida pelo painel Liberar (adendo 11/12): ao conectar, o cadastro da chamada abre sozinho
   * e o formulário consome isto. Não conectou ou acabou: some.
   */
  readonly preCadastro = signal<{ idChamada: number; dados: PreCadastroChamada } | null>(null);
  /**
   * Task 7b (dono, 11/12) e spec 15/12: a ligação ao facial pedida pelo painel Liberar ('liberar') ou pelo "Entregador
   * chegou" do Delivery ('delivery') fica DENTRO dele (vídeo e botões; no Liberar também o cadastro). Enquanto há dono,
   * o painel global não mostra a ligação nem o cadastro dela. Sai ao devolver (fechar quem hospeda) ou quando não
   * sobra nada da ligação (sem discagem, sem chamada e sem cadastro aberto).
   */
  readonly donoDaHospedagem = signal<DonoHospedagem | null>(null);
  /** A ligação está hospedada no painel Liberar (o Dashboard entra no modo ligação). */
  readonly chamadaNoPainelLiberar = computed(() => this.donoDaHospedagem() === 'liberar');
  /**
   * Fix wave A1: id da ligação hospedada (null enquanto disca). A hospedagem é DESSA ligação: um cadastro de outra
   * chamada (janela de 5 min) nunca é escondido do painel global nem levado para quem hospeda.
   */
  private readonly idChamadaHospedadaInterno = signal<number | null>(null);
  /** O id da ligação hospedada, se o dono é o painel Liberar. */
  readonly idChamadaNoPainelLiberar = computed(() =>
    this.donoDaHospedagem() === 'liberar' ? this.idChamadaHospedadaInterno() : null,
  );
  /** A chamada em andamento, se for a hospedada (qualquer dono). */
  readonly chamadaHospedada = computed(() => {
    const id = this.idChamadaHospedadaInterno();
    const c = this.emChamada();
    return this.donoDaHospedagem() !== null && id !== null && c?.id === id ? c : null;
  });
  /** O cadastro aberto, se for o da ligação hospedada (qualquer dono; o do Delivery nunca é renderizado). */
  readonly cadastroHospedado = computed(() => {
    const id = this.idChamadaHospedadaInterno();
    const cad = this.cadastro();
    return this.donoDaHospedagem() !== null && id !== null && cad?.chamada.id === id ? cad : null;
  });
  /** Nome que a IA ouviu na ligação hospedada (o Delivery usa na busca do entregador). */
  readonly nomeOuvidoHospedado = computed<string | null>(() => this.cadastroHospedado()?.sugestao.nome ?? null);
  /** Tudo o que a IA ouviu na ligação hospedada (nome, CPF, empresa, unidade); null sem cadastro hospedado. */
  readonly sugestaoHospedada = computed<SugestaoOuvida | null>(() => this.cadastroHospedado()?.sugestao ?? null);
  /** Estado da escuta da IA na ligação hospedada (null: sem evento ou sem cadastro). */
  readonly escutaHospedada = computed<EstadoEscuta | null>(() => this.cadastroHospedado()?.escuta ?? null);
  /**
   * Ligação do Delivery cuja entrega já foi registrada (`concluirHospedagemDelivery`): não vincula de novo nem reabre o
   * cadastro escondido.
   */
  private readonly idDeliveryConcluido = signal<number | null>(null);
  /**
   * Id para o `id_chamada_interfone` do registro no Delivery: a ligação hospedada pelo Delivery, viva ou terminada mas
   * ainda com o cadastro escondido aberto (até 5 min depois do fim). null: nada a vincular.
   */
  readonly idChamadaHospedadaParaVinculo = computed<number | null>(() => {
    const id = this.idChamadaHospedadaInterno();
    if (this.donoDaHospedagem() !== 'delivery' || id === null || id === this.idDeliveryConcluido()) return null;
    return this.emChamada()?.id === id || this.cadastro()?.chamada.id === id ? id : null;
  });
  /** Segundo <video> (painel Liberar) que mostra o mesmo stream do <video> registrado pelo painel global. */
  private espelho: HTMLVideoElement | null = null;
  private readonly sincronizarEspelho = () => {
    const el = this.espelho;
    if (!el) return;
    const src = this.video?.srcObject ?? null;
    if ((el.srcObject ?? null) === src) return;
    el.muted = true; // o som sai pelo <audio> do painel global
    el.srcObject = src;
    if (src) void el.play?.()?.catch(() => undefined);
  };
  /** Chamada com o "Cadastrar" no ar: a resposta atrasada de uma chamada não solta (nem trava) a de outra. */
  private readonly cadastrandoId = signal<number | null>(null);
  private readonly fotografandoId = signal<number | null>(null);
  readonly cadastrando = computed(() => this.emAndamento(this.cadastrandoId()));
  readonly fotografando = computed(() => this.emAndamento(this.fotografandoId()));
  private timerExpira: ReturnType<typeof setTimeout> | null = null;
  private timerConcluido: ReturnType<typeof setTimeout> | null = null;
  /** O porteiro digitou no formulário aberto (nome/CPF) ou tirou a foto: o cadastro não some sozinho com chamada nova. */
  private cadastroMexido = false;
  /** Escuta/sugestão que chegou antes de o cadastro da chamada abrir (id → último estado). */
  private readonly escutaPendente = new Map<number, EscutaPendente>();

  private emAndamento(id: number | null): boolean {
    return id !== null && id === this.cadastro()?.chamada.id;
  }
  private readonly carenciaConexao = signal(true);

  /** O navegador bloqueou o som (autoplay): o painel mostra 'Clique para ativar o som do interfone'. */
  readonly somBloqueado = computed(() => this.toque.bloqueado());

  readonly podeAbrir = computed(() => {
    const c = this.emChamada();
    return !!c && temPortao(c.tipo) && this.estado() === 'em_chamada' && !this.abrindo();
  });

  /**
   * "Iniciar cadastro" (pedido do dono, 01/12): na ligação do console para o facial (portaria_facial), já atendida,
   * o cadastro fica atrás do botão (não abre sozinho como nas chamadas que o facial faz para a portaria).
   */
  readonly podeIniciarCadastro = computed(() => {
    const c = this.emChamada();
    return !!c && c.tipo === 'portaria_facial' && this.estado() === 'em_chamada' && this.cadastro()?.chamada.id !== c.id;
  });

  /** Por que este console não vai tocar agora (null = tudo certo). */
  readonly semChamadas = computed<string | null>(() => {
    if (!this.ativo()) return null;
    if (this.microfoneNegado()) {
      return 'O navegador bloqueou o microfone. Você não vai receber chamadas do interfone até liberar o microfone para este site.';
    }
    if (!this.realtime.conectado() && !this.carenciaConexao()) {
      return 'Sem conexão com a central. Você não vai receber chamadas do interfone.';
    }
    return null;
  });

  private iniciado = false;
  private cancelamentos: (() => void)[] = [];
  private sessao: SessaoVoz | null = null;
  /** Chamadas que já receberam `interfone:fim` (não voltam a tocar se o atender falhar depois). */
  private readonly encerradas = new Set<number>();
  private video: HTMLVideoElement | null = null;
  private audio: HTMLAudioElement | null = null;
  private timerAviso: ReturnType<typeof setTimeout> | null = null;
  private timerCarencia: ReturnType<typeof setTimeout> | null = null;
  private timerReconferir: ReturnType<typeof setTimeout> | null = null;
  private timerVirada: ReturnType<typeof setInterval> | null = null;
  /** Dia (Brasília) da última lista do dia carregada; diferente de hoje = recarregar. */
  private diaDaLista: string | null = null;
  /** Número do último GET do dia e do último aplicado: resposta mais velha que a aplicada é descartada. */
  private pedidoHoje = 0;
  private aplicadoHoje = 0;
  private geracao = 0;
  /** Chamadas que deram 409 no atender (id → até quando não voltam a tocar pela lista). */
  private readonly afastadas = new Map<number, number>();
  private readonly timersSoltos = new Set<ReturnType<typeof setTimeout>>();
  /** Teto local por chamada tocando (id → timer). */
  private readonly tetos = new Map<number, ReturnType<typeof setTimeout>>();
  /** Hora (ms) do último `interfone:chamada` de cada chamada tocando. */
  private readonly ultimoEvento = new Map<number, number>();

  /** É "a portaria" do interfone: login de porteiro (vale o token; o turno é texto livre). */
  private souPortaria(): boolean {
    return ehLoginDePortaria(this.auth.token) || ehPorteiro(this.auth.porteiroInfo());
  }

  iniciar(): void {
    if (this.iniciado || !this.souPortaria()) return;
    this.iniciado = true;
    this.ouvirSaidaDaPagina();
    const dia = dataBrasilia(this.relogio.agora());
    // Geração: parar() e iniciar() de novo com este GET no ar (sair e entrar rápido) não ativa duas vezes.
    const geracao = ++this.geracao;
    this.api.hoje().subscribe({
      next: (lista) => {
        if (!this.iniciado || geracao !== this.geracao) return;
        this.hoje.set(Array.isArray(lista) ? lista : []);
        this.diaDaLista = dia;
        this.diaHoje.set(dia);
        this.ativar();
        this.tocarDaLista();
      },
      error: (e: HttpErrorResponse) => {
        if (!this.iniciado || geracao !== this.geracao) return;
        this.ativo.set(false);
        const desligado = e?.status === 403 || e?.status === 404;
        this.agendarReconferir(desligado ? RECONFERIR_DESLIGADO_MS : NOVA_TENTATIVA_MS);
      },
    });
  }

  /**
   * F5, fechar a aba ou sair do site no meio da ligação (14/12, dono): a página morria sem mandar o BYE e
   * sem avisar a API, e o facial ficava preso na chamada até alguém desligar nele. No `pagehide` a sessão
   * desliga e a API encerra a chamada inteira (o serviço de voz derruba o facial/celular do outro lado).
   * Um ouvinte só, mesmo com o iniciar() de novo do agendarReconferir.
   */
  private aoSairDaPagina: (() => void) | null = null;

  private ouvirSaidaDaPagina(): void {
    if (this.aoSairDaPagina || typeof window === 'undefined') return;
    this.aoSairDaPagina = () => this.encerrarAoSairDaPagina();
    window.addEventListener('pagehide', this.aoSairDaPagina);
  }

  private encerrarAoSairDaPagina(): void {
    const c = this.emChamada();
    if (!c) return;
    const sessao = this.sessao;
    this.sessao = null;
    try { sessao?.encerrar(); } catch { /* a página está indo embora */ }
    this.api.encerrarAoSair(c.id);
  }

  parar(): void {
    if (this.aoSairDaPagina && typeof window !== 'undefined') window.removeEventListener('pagehide', this.aoSairDaPagina);
    this.aoSairDaPagina = null;
    const sessao = this.sessao;
    this.sessao = null;
    sessao?.encerrar();
    this.cancelamentos.forEach((f) => f());
    this.cancelamentos = [];
    for (const t of [this.timerAviso, this.timerCarencia, this.timerReconferir]) if (t) clearTimeout(t);
    this.timerAviso = this.timerCarencia = this.timerReconferir = null;
    if (this.timerVirada) clearInterval(this.timerVirada);
    this.timerVirada = null;
    this.diaDaLista = null;
    this.aplicadoHoje = ++this.pedidoHoje; // respostas no ar de antes do parar não valem mais
    this.geracao++;
    for (const t of this.timersSoltos) clearTimeout(t);
    this.timersSoltos.clear();
    this.afastadas.clear();
    const estavaAtivo = this.iniciado;
    this.iniciado = false;
    this.ativo.set(false);
    this.tocando.set([]);
    this.alertasUrgentes.set([]);
    this.limparChamada();
    this.zerarCadastro();
    this.preCadastro.set(null);
    this.soltarHospedagem();
    this.espelharVideo(null);
    this.escutaPendente.clear();
    this.atendendo.set(null);
    this.discando.set(false);
    this.encerradas.clear();
    for (const t of this.tetos.values()) clearTimeout(t);
    this.tetos.clear();
    this.ultimoEvento.clear();
    this.toque.descartar();
    if (estavaAtivo) this.realtime.disconnect();
  }

  /** O painel entrega os elementos onde o vídeo do facial e o áudio da chamada tocam. */
  registrarMidia(video: HTMLVideoElement | null, audio: HTMLAudioElement | null): void {
    for (const ev of EVENTOS_TROCA_VIDEO) this.video?.removeEventListener(ev, this.sincronizarEspelho);
    this.video = video;
    this.audio = audio;
    for (const ev of EVENTOS_TROCA_VIDEO) video?.addEventListener(ev, this.sincronizarEspelho);
    this.sincronizarEspelho();
  }

  /**
   * Task 7b: mostra o vídeo do facial também em `el` (o painel Liberar). Um MediaStream alimenta vários <video>; o
   * áudio continua só no <audio> do painel global. null solta o espelho anterior.
   */
  espelharVideo(el: HTMLVideoElement | null): void {
    const antigo = this.espelho;
    if (antigo && antigo !== el) antigo.srcObject = null;
    this.espelho = el;
    this.sincronizarEspelho();
  }

  /**
   * Task 7b: o painel Liberar fechou com a ligação dentro dele — a ligação volta ao painel global, sem encerrar. Com o
   * cadastro aberto (e não concluído), o rascunho do formulário de lá vira o pré-cadastro do formulário de cá.
   */
  devolverAoPainelGlobal(rascunho: PreCadastroChamada | null): void {
    const dono = this.donoDaHospedagem();
    const cad = this.cadastroHospedado();
    const viva = !!this.chamadaHospedada();
    if (dono === 'delivery') {
      this.soltarHospedagem();
      if (!cad) return;
      // Spec 15/12: o cadastro escondido do Delivery nunca aparece no painel global. Com a ligação viva, a escuta
      // continua e o que a IA já ouviu fica guardado para o "Iniciar cadastro" de lá.
      if (viva) this.escutaPendente.set(cad.chamada.id, { escuta: cad.escuta, sugestao: { ...cad.sugestao }, t: Date.now() });
      this.zerarCadastro();
      return;
    }
    if (rascunho && cad && !cad.concluido) this.preCadastro.set({ idChamada: cad.chamada.id, dados: { ...rascunho } });
    this.soltarHospedagem();
    // Fix wave A2: o resultado já apareceu no painel Liberar; sem a ligação, não reaparece no painel global.
    if (cad?.concluido && !viva) this.zerarCadastro();
  }

  /**
   * Spec 15/12: o Delivery registrou a entrega. O cadastro escondido da ligação sai (o nome ouvido e o vínculo também),
   * sem encerrar a ligação: viva, ela continua no Delivery até ele devolver.
   */
  concluirHospedagemDelivery(): void {
    const id = this.idChamadaHospedadaInterno();
    if (this.donoDaHospedagem() !== 'delivery' || id === null) return;
    this.idDeliveryConcluido.set(id);
    const cad = this.cadastro();
    if (cad?.chamada.id === id) {
      // Onda final (M10): com a ligação viva, o que a IA já ouviu fica guardado (como no devolver) para o
      // "Iniciar cadastro" do painel global quando o Delivery devolver a ligação.
      if (this.chamadaHospedada()) this.escutaPendente.set(id, { escuta: cad.escuta, sugestao: { ...cad.sugestao }, t: Date.now() });
      this.zerarCadastro();
    } else this.soltarHospedagemSeAcabou();
  }

  private soltarHospedagem(): void {
    this.donoDaHospedagem.set(null);
    this.idChamadaHospedadaInterno.set(null);
    this.idDeliveryConcluido.set(null);
  }

  /**
   * Começa uma hospedagem nova (desde a discagem). O cadastro escondido de uma ligação do Delivery que já terminou sai
   * antes: sem dono ele apareceria no painel global.
   */
  private hospedar(dono: DonoHospedagem): void {
    const escondido = this.donoDaHospedagem() === 'delivery' ? this.cadastroHospedado() : null;
    this.soltarHospedagem();
    if (escondido) this.zerarCadastro();
    this.donoDaHospedagem.set(dono);
  }

  /** Não sobrou nada da ligação hospedada: a marca sai (quem hospedava volta ao formulário dele). */
  private soltarHospedagemSeAcabou(): void {
    if (this.donoDaHospedagem() === null || this.discando()) return;
    const id = this.idChamadaHospedadaInterno();
    if (id !== null && (this.emChamada()?.id === id || this.cadastro()?.chamada.id === id)) return;
    this.soltarHospedagem();
  }

  async atender(id: number): Promise<void> {
    if (this.emChamada() || this.atendendo() !== null || this.discando()) return;
    const chamada = this.tocando().find((c) => c.id === id);
    if (!chamada) return;
    this.atendendo.set(id);
    this.erro.set(null);
    this.aviso.set(null);
    this.atualizarToque();

    let dados: DadosEntrada;
    try {
      dados = await firstValueFrom(this.api.atender(id).pipe(timeout(ESPERA_API_MS)));
    } catch (e) {
      this.atendendo.set(null);
      const err = e as HttpErrorResponse;
      if (e instanceof TimeoutError) {
        this.erro.set(SEM_RESPOSTA);
      } else if (err?.status === 409 || err?.status === 404) {
        this.tirarDoToque(id);
        const motivo = err?.error?.motivo;
        if (err.status === 409 && motivo !== 'encerrada') this.afastar(id);
        this.mostrarAviso(
          (typeof motivo === 'string' && Object.hasOwn(MOTIVOS, motivo) ? MOTIVOS[motivo] : undefined) ??
            (motivo === 'encerrada' || err?.status === 404 ? 'Chamada encerrada.' : 'Chamada já atendida.'),
        );
      } else {
        this.erro.set(mensagemDaApi(err) ?? 'Não foi possível atender. Tente de novo.');
      }
      this.atualizarToque();
      return;
    }

    this.atendendo.set(null);
    if (!this.iniciado) return;
    this.tirarDoToque(id);
    this.emChamada.set(chamada);
    this.estado.set('conectando');
    // Chamada de facial: o formulário de cadastro abre já (a escuta, se houver, chega depois pelo socket).
    if (temPortao(chamada.tipo)) this.abrirCadastro(chamada);
    this.atualizarToque();
    await this.conectar(dados, chamada, () => {
      // Não conectou: a ligação não aconteceu, o cadastro sai junto.
      if (this.cadastro()?.chamada.id === id) this.zerarCadastro();
      // Se a chamada ainda toca, volta para a lista (outro porteiro, ou este de novo).
      if (!this.encerradas.has(id)) this.colocarNoToque(chamada);
    });
  }

  async ligar(idApartamento: number, unidade: string): Promise<void> {
    await this.discar(() => this.api.ligar(idApartamento), 'Não foi possível ligar para a unidade.', (id) => ({
      id,
      tipo: 'portaria_unidade',
      unidade,
      motivo: null,
      morador_nome: null,
      foto_url: null,
      saindo: true,
    }));
  }

  /** Liga do console para o facial do portão: o porteiro fala com quem está lá, vendo o vídeo, e pode abrir o portão. */
  async ligarFacial(idFacial: number, nome: string): Promise<void> {
    await this.ligarParaFacial(idFacial, nome, null, null);
  }

  /**
   * "Ligar para o facial" do painel Liberar (adendo 11/12): a mesma ligação, mas quando conecta o cadastro da chamada
   * abre sozinho (o mesmo do "Iniciar cadastro") com o que o porteiro já digitou no painel.
   */
  async ligarFacialComCadastro(idFacial: number, nome: string, pre: PreCadastroChamada): Promise<void> {
    if (!this.podeDiscar()) return;
    // Task 7b: a ligação fica no painel Liberar desde a discagem.
    this.hospedar('liberar');
    await this.ligarParaFacial(idFacial, nome, pre, 'liberar');
    this.soltarHospedagemSeAcabou(); // recusa da API ou falha antes de existir a chamada
  }

  /**
   * Spec 15/12: "Ligar para o facial" do "Entregador chegou" do Delivery. A ligação fica no Delivery desde a discagem;
   * quando conecta, o cadastro da chamada abre escondido (sem pré-cadastro) só para receber o nome que
   * a IA ouvir (`nomeOuvidoHospedado`). O formulário do Delivery faz o papel do cadastro.
   */
  async ligarFacialNoDelivery(idFacial: number, nome: string): Promise<void> {
    if (!this.podeDiscar()) return;
    this.hospedar('delivery');
    await this.ligarParaFacial(idFacial, nome, null, 'delivery');
    this.soltarHospedagemSeAcabou();
  }

  /** O formulário do cadastro pega o pré-cadastro da chamada `idChamada` (uma vez só). */
  consumirPreCadastro(idChamada: number): PreCadastroChamada | null {
    const p = this.preCadastro();
    if (!p || p.idChamada !== idChamada) return null;
    this.preCadastro.set(null);
    return p.dados;
  }

  private async ligarParaFacial(
    idFacial: number,
    nome: string,
    pre: PreCadastroChamada | null,
    dono: DonoHospedagem | null,
  ): Promise<void> {
    await this.discar(() => this.api.ligarFacial(idFacial), 'Não foi possível ligar para o facial.', (id) => {
      this.preCadastro.set(pre ? { idChamada: id, dados: { ...pre } } : null);
      // Ligação hospedada (ainda: não foi devolvida enquanto discava).
      if (dono && this.donoDaHospedagem() === dono) this.idChamadaHospedadaInterno.set(id);
      return {
        id,
        tipo: 'portaria_facial',
        unidade: nome,
        motivo: null,
        morador_nome: null,
        foto_url: null,
        portao: nome,
        saindo: true,
      };
    });
  }

  /**
   * A ligação pedida pelo painel Liberar (com pré-cadastro) ou pelo Delivery conectou: abre o cadastro dela pelo mesmo
   * caminho do "Iniciar cadastro" (no Delivery, escondido: `cadastroHospedado` com dono 'delivery').
   */
  private abrirCadastroPedido(chamada: ChamadaConsole): void {
    const doDelivery = this.ehLigacaoDoDeliveryAberta(chamada.id);
    if ((!doDelivery && this.preCadastro()?.idChamada !== chamada.id) || this.estado() !== 'em_chamada') return;
    // Fix wave A1: o cadastro de outra chamada com digitação do porteiro não é trocado sozinho — fica no painel global
    // e o "Iniciar cadastro" (clique) abre o desta ligação. No Delivery, o escondido abre quando aquele fechar.
    const outro = this.cadastro();
    if (outro && outro.chamada.id !== chamada.id && !outro.concluido && this.cadastroMexido) return;
    if (!doDelivery) return this.iniciarCadastro();
    if (this.podeIniciarCadastro()) this.abrirCadastro(chamada);
  }

  /** `id` é a ligação hospedada pelo Delivery, ainda sem entrega registrada. */
  private ehLigacaoDoDeliveryAberta(id: number): boolean {
    return this.donoDaHospedagem() === 'delivery' && this.idChamadaHospedadaInterno() === id && this.idDeliveryConcluido() !== id;
  }

  /**
   * O cadastro aberto saiu com a ligação do Delivery em conversa e sem o escondido (ele não abriu porque o porteiro
   * digitava no cadastro de outra chamada): abre agora, com o que a IA ouviu desde o começo da ligação.
   */
  private reabrirCadastroDoDelivery(): void {
    const c = this.emChamada();
    if (this.abrindoCadastro || this.cadastro() || !c || !this.ehLigacaoDoDeliveryAberta(c.id)) return;
    this.abrirCadastroPedido(c);
  }

  private podeDiscar(): boolean {
    return this.ativo() && !this.emChamada() && this.atendendo() === null && !this.discando();
  }

  /** Ligação que sai da portaria (para a unidade ou para o facial): pede a entrada à API e disca. */
  private async discar(
    pedir: () => Observable<DadosEntrada>,
    falha: string,
    montarChamada: (id: number) => ChamadaConsole,
  ): Promise<void> {
    if (!this.podeDiscar()) return;
    this.erro.set(null);
    this.aviso.set(null);
    this.discando.set(true);
    let dados: DadosEntrada;
    try {
      dados = await this.ligarNaApi(pedir);
    } catch (e) {
      this.discando.set(false);
      this.erro.set(e instanceof TimeoutError ? SEM_RESPOSTA : (mensagemDaApi(e as HttpErrorResponse) ?? falha));
      return;
    }
    this.discando.set(false);
    // Saiu do console enquanto a API criava a chamada: do outro lado (celular, facial) já está tocando.
    if (!this.iniciado) return this.encerrarNaApi(dados.id);
    const chamada = montarChamada(dados.id);
    this.emChamada.set(chamada);
    this.estado.set('conectando');
    this.atualizarToque();
    await this.conectar(dados, chamada, () => undefined);
  }

  encerrar(): void {
    const c = this.emChamada();
    if (!c) return;
    // O porteiro desligou: a lista do dia pode ainda trazer 'portaria' até o serviço de voz avisar a API.
    this.encerradas.add(c.id);
    const sessao = this.sessao;
    this.sessao = null;
    this.limparChamada();
    sessao?.encerrar();
    this.api.encerrar(c.id).subscribe({
      next: () => this.recarregarHoje(),
      error: () => this.recarregarHoje(),
    });
    this.atualizarToque();
  }

  abrir(): void {
    const c = this.emChamada();
    if (!c || !this.podeAbrir()) return;
    this.abrindo.set(true);
    this.api.abrir(c.id).pipe(timeout(ESPERA_API_MS)).subscribe({
      next: (r) => {
        this.abrindo.set(false);
        this.mostrarAviso(r?.ok ? 'Portão aberto.' : mensagemDoAbrir(r?.motivo));
      },
      error: (e: HttpErrorResponse) => {
        this.abrindo.set(false);
        this.mostrarAviso(
          e instanceof TimeoutError ? ABRIR_NAO_CONFIRMADO : mensagemDoAbrir(e?.error?.motivo),
        );
      },
    });
  }

  alternarMudo(): void {
    if (!this.sessao) return;
    const novo = !this.mudo();
    this.sessao.mudo(novo);
    this.mudo.set(novo);
  }

  /**
   * "Cadastrar" / "Cadastrar e abrir portão" (só pelo clique do porteiro). ok → aviso e o cadastro fecha (a API já
   * desliga a escuta); recusa ou erro → `erro` em texto e o formulário fica como está. null: não saiu (sem cadastro,
   * já em andamento) ou erro HTTP.
   */
  async cadastrar(corpo: CorpoCadastro): Promise<RespostaCadastro | null> {
    const cad = this.cadastro();
    if (!cad || cad.concluido || this.cadastrando()) return null;
    const id = cad.chamada.id;
    this.cadastrandoId.set(id);
    this.mensagemDoCadastroAberto(id, null);
    const soltar = () => {
      if (this.cadastrandoId() === id) this.cadastrandoId.set(null); // resposta atrasada de A não solta o B
    };
    const falha = (texto: string) => this.mensagemDoCadastroAberto(id, { tipo: 'erro', texto });
    let r: RespostaCadastro;
    try {
      r = await firstValueFrom(this.api.cadastrar(id, corpo).pipe(timeout(ESPERA_CADASTRO_MS)));
    } catch (e) {
      soltar();
      falha(
        e instanceof TimeoutError
          ? 'O cadastro não respondeu a tempo. Confira na lista de visitas antes de tentar de novo.'
          : mensagemDoCadastro(e as HttpErrorResponse),
      );
      return null;
    }
    soltar();
    if (!r || typeof r !== 'object') {
      falha(FALHA_CADASTRO);
      return null;
    }
    if (!r.ok) {
      falha(r.motivo === 'cpf_de_outra_pessoa' ? textoCpfDeOutraPessoa(r.dica_nome) : textoDe(MOTIVOS_CADASTRO, r.motivo, FALHA_CADASTRO));
      return r;
    }
    const entrega = corpo.tipo === 'entrega';
    let texto: string;
    if (r.aberto === true) texto = entrega ? 'Portão aberto para a entrega.' : 'Visitante cadastrado e portão aberto.';
    else if (r.aberto === false && r.motivo_abrir === 'abertura_nao_confirmada') {
      // Pode ter aberto: não dizer "o portão não abriu".
      texto = `${entrega ? '' : 'Visitante cadastrado. '}${ABRIR_NAO_CONFIRMADO}`;
    } else if (r.aberto === false) {
      texto = `${entrega ? 'O portão não abriu' : 'Visitante cadastrado, mas o portão não abriu'}: ${mensagemDoAbrir(r.motivo_abrir)}`;
    } else texto = 'Visitante cadastrado.';
    if (r.pin) texto += ` PIN: ${r.pin}`;
    this.concluirCadastro(id, texto);
    return r;
  }

  /** "Tirar foto": o facial tira a foto do rosto; a resposta traz a foto nova da chamada para a prévia. */
  async tirarFoto(): Promise<RespostaFoto | null> {
    const cad = this.cadastro();
    if (!cad || cad.concluido || this.fotografando()) return null;
    const id = cad.chamada.id;
    this.fotografandoId.set(id);
    this.mensagemDoCadastroAberto(id, null);
    const falha = (texto: string) => this.mensagemDoCadastroAberto(id, { tipo: 'erro', texto });
    try {
      const r = await firstValueFrom(this.api.foto(id).pipe(timeout(ESPERA_CADASTRO_MS)));
      if (!r?.ok) falha(textoDe(MOTIVOS_FOTO, r?.motivo, FALHA_FOTO));
      else if (this.cadastro()?.chamada.id === id) this.cadastroMexido = true;
      return r ?? null;
    } catch (e) {
      falha(
        e instanceof TimeoutError
          ? 'O facial não respondeu. Tente de novo.'
          : textoDe(MOTIVOS_FOTO, (e as HttpErrorResponse)?.error?.motivo, FALHA_FOTO),
      );
      return null;
    } finally {
      if (this.fotografandoId() === id) this.fotografandoId.set(null);
    }
  }

  /**
   * Onda final (I1): "Tirar foto" da ligação hospedada pelo Delivery. Só com o cadastro escondido dela aberto e a
   * ligação em andamento — nunca fotografa a chamada de outro cadastro aberto no painel global. O erro (se houver)
   * fica na `mensagem` do `cadastroHospedado`. null: não saiu.
   */
  async tirarFotoNoDelivery(): Promise<RespostaFoto | null> {
    const cad = this.cadastroHospedado();
    if (this.donoDaHospedagem() !== 'delivery' || !cad || cad.concluido || this.emChamada()?.id !== cad.chamada.id) return null;
    if (this.idDeliveryConcluido() === cad.chamada.id) return null;
    return this.tirarFoto();
  }

  /** O porteiro digitou nome ou CPF no formulário aberto (chamado pelo componente do cadastro). */
  marcarCadastroMexido(): void {
    if (this.cadastro()) this.cadastroMexido = true;
  }

  /** Fecha o formulário. Em conversa (e sem cadastro feito), desliga a escuta da IA; depois do fim ela já parou. */
  fecharCadastro(): void {
    const cad = this.cadastro();
    if (!cad) return;
    if (!cad.concluido && this.emChamada()?.id === cad.chamada.id) {
      this.api.pararEscuta(cad.chamada.id).subscribe({ error: () => undefined });
    }
    this.zerarCadastro();
  }

  /**
   * "Iniciar cadastro" na ligação do console para o facial (01/12): abre o mesmo cadastro das chamadas do facial, com a
   * escuta e o nome/CPF que a IA já ouviu nesta ligação (sem o limite de 10 s: o porteiro pode clicar a qualquer hora).
   */
  iniciarCadastro(): void {
    const c = this.emChamada();
    if (!c || !this.podeIniciarCadastro()) return;
    this.abrirCadastro(c);
  }

  recarregarHoje(): void {
    if (!this.ativo()) return;
    // Foto do momento do disparo: só essas chamadas podem ser reconciliadas com a resposta.
    const disparo = Date.now();
    const dia = dataBrasilia(this.relogio.agora());
    const tocavam = new Set(this.tocando().map((c) => c.id));
    const pedido = ++this.pedidoHoje;
    this.api.hoje().subscribe({
      next: (lista) => {
        // Já foi aplicada uma resposta de pedido mais novo (fim, reconexão, virada): esta é mais velha que ela.
        if (!this.ativo() || pedido <= this.aplicadoHoje) return;
        this.aplicadoHoje = pedido;
        this.hoje.set(Array.isArray(lista) ? lista : []);
        this.diaDaLista = dia;
        this.reconciliarToque(tocavam, disparo);
        this.tocarDaLista();
      },
      error: () => undefined,
    });
  }

  // ===================== internos =====================

  private ativar(): void {
    this.ativo.set(true);
    // Socket que ainda não conectou: o primeiro 'connect' é a conexão inicial, não reconexão — a lista acabou de
    // vir do iniciar(), refazer o GET seria duplicado. Com o socket já conectado, todo 'connect' é reconexão.
    let conexaoInicial = !this.realtime.conectado();
    this.cancelamentos.push(
      this.realtime.on('interfone:chamada', (d) => this.aoChamar(d)),
      this.realtime.on('interfone:fim', (d) => this.aoFim(d)),
      // Escuta da IA: só para este porteiro (sala porteiro:<id>) e só a chamada do cadastro aberto.
      this.realtime.on('interfone:escuta', (d) => this.aoEscuta(d)),
      this.realtime.on('interfone:sugestao', (d) => this.aoSugestao(d)),
      this.realtime.on('alerta:novo', (d) => this.aoAlerta(d)),
      // Reconectou (o socket.io emite 'connect' a cada reconexão): um 'interfone:fim' pode ter se perdido.
      this.realtime.on('connect', () => {
        if (conexaoInicial) { conexaoInicial = false; return; }
        this.recarregarHoje();
      }),
    );
    this.carenciaConexao.set(true);
    this.timerCarencia = setTimeout(() => this.carenciaConexao.set(false), CARENCIA_CONEXAO_MS);
    if (this.timerVirada) clearInterval(this.timerVirada);
    this.timerVirada = setInterval(() => this.conferirVirada(), VIRADA_MS);
    this.verificarMicrofone();
    this.toque.preparar();
    // Baixa o JsSIP já ao abrir: na hora de atender não há espera, e um deploy depois não quebra o import.
    void this.sip.preparar().catch(() => undefined);
  }

  /**
   * Meia-noite em Brasília com a tela aberta: a lista de ontem sai na hora (não passa por "hoje") e a de hoje é
   * pedida de novo a cada minuto até carregar. Intervalo, não um timer até a meia-noite: o navegador atrasa timers
   * de aba em segundo plano e o computador pode dormir.
   */
  private conferirVirada(): void {
    const dia = dataBrasilia(this.relogio.agora());
    if (dia !== this.diaHoje()) {
      this.diaHoje.set(dia);
      this.hoje.set([]);
    }
    if (this.diaDaLista !== dia) this.recarregarHoje();
  }

  private agendarReconferir(ms: number): void {
    if (this.timerReconferir) clearTimeout(this.timerReconferir);
    this.timerReconferir = setTimeout(() => {
      this.timerReconferir = null;
      if (this.ativo()) return;
      this.iniciado = false;
      this.iniciar();
    }, ms);
  }

  private aoChamar(d: unknown): void {
    const ev = d as Partial<EventoChamada> | null;
    const id = Number(ev?.id);
    if (!ev || !Number.isFinite(id) || id <= 0) return;
    // Tipo desconhecido é ignorado: virar 'facial_unidade' mostraria ABRIR PORTÃO.
    if (!TIPOS.includes(ev.tipo as TipoChamada)) return;
    const tipo = ev.tipo as TipoChamada;
    // A ligação que a própria portaria fez (para a unidade ou para o facial) não toca nos consoles.
    if (SAINDO_DA_PORTARIA.includes(tipo)) return;
    if (this.emChamada()?.id === id) return;
    // A API manda o fim só quando a chamada foi atendida ou encerrada (não volta para a portaria): um
    // interfone:chamada atrasado, que chega depois do fim, tocaria uma chamada morta por 130 s.
    if (this.encerradas.has(id)) return;
    this.afastadas.delete(id); // a API reemitiu: a chamada voltou para a portaria
    this.ultimoEvento.set(id, Date.now());
    this.colocarNoToque({
      id,
      tipo,
      unidade: typeof ev.unidade === 'string' ? ev.unidade : '',
      motivo: ev.motivo ?? null,
      morador_nome: ev.morador_nome ?? null,
      foto_url: ev.foto_url ?? null,
      portao: typeof ev.portao === 'string' ? ev.portao : null,
    });
  }

  private aoFim(d: unknown): void {
    const id = Number((d as { id?: unknown } | null)?.id);
    if (!Number.isFinite(id)) return;
    this.encerradas.add(id);
    this.tirarDoToque(id);
    this.atualizarToque();
    if (this.emChamada()?.id !== id) this.recarregarHoje();
  }

  private async conectar(d: DadosEntrada, chamada: ChamadaConsole, aoFalhar: () => void): Promise<void> {
    let sessao: SessaoVoz;
    try {
      // Facial chamado pelo console (Dahua VTO): o vídeo vai como sendrecv — com recvonly o re-INVITE da
      // central ao facial sai recvonly e o VTO responde sem vídeo (bancada 30/11, tela preta).
      sessao = await this.sip.entrar(d, this.video, this.audio, { videoSendrecv: false } /* facial primeiro na ponte (voz): a oferta normal (recvonly) traz o vídeo; sendrecv deixava preto */);
    } catch (e) {
      // Encerrou (ou saiu do console) enquanto conectava: a falha que chega depois não é erro para mostrar.
      const atual = this.emChamada()?.id === chamada.id;
      if (atual) this.limparChamada();
      // Ligação da portaria: a API já tocou os celulares da unidade; sem o SIP, ninguém estaria do outro lado.
      if (chamada.saindo && (atual || !this.iniciado)) this.encerrarNaApi(chamada.id);
      const nome = (e as { name?: string })?.name;
      if (nome === 'NotAllowedError') this.marcarMicrofoneNegado();
      else if (nome === 'VersaoNova') this.erro.set(VERSAO_NOVA);
      else if (atual) this.erro.set('Não foi possível conectar à central de voz.');
      if (atual) aoFalhar();
      this.atualizarToque();
      return;
    }
    // Encerrou (ou saiu do console) enquanto conectava.
    if (this.emChamada()?.id !== chamada.id) {
      sessao.encerrar();
      return;
    }
    this.sessao = sessao;
    this.estado.set(sessao.estado === 'encerrada' ? 'conectando' : sessao.estado);
    if (sessao.estado === 'em_chamada') this.inicioConversa.set(Date.now());
    this.abrirCadastroPedido(chamada);
    sessao.aoEstado((e) => {
      if (this.sessao !== sessao || e === 'encerrada') return;
      this.estado.set(e);
      if (e === 'em_chamada' && this.inicioConversa() === null) this.inicioConversa.set(Date.now());
      if (e === 'em_chamada') this.abrirCadastroPedido(chamada);
      this.sincronizarEspelho(); // reforço dos eventos do <video>: o stream remoto chega até a conversa começar
    });
    sessao.aoEncerrar((fim) => this.aoSessaoEncerrar(sessao, chamada, fim));
  }

  private aoSessaoEncerrar(sessao: SessaoVoz, chamada: ChamadaConsole, fim: FimSessao): void {
    if (this.sessao !== sessao) return;
    this.sessao = null;
    this.limparChamada();
    const falhou = !!fim.causa && CAUSAS_DE_FALHA.has(fim.causa);
    if (fim.causa === CAUSA_MICROFONE) {
      this.marcarMicrofoneNegado();
    } else if (fim.atendida) {
      if (falhou) this.mostrarAviso('A ligação caiu.');
    } else if (falhou) {
      this.mostrarAviso('Falha na central de voz. Tente de novo.');
    } else {
      this.mostrarAviso(chamada.saindo ? 'Ninguém atendeu.' : 'A chamada terminou antes de conectar.');
    }
    this.atualizarToque();
    this.recarregarHoje();
  }

  /** O alerta fixo (`semChamadas`) já explica; gravar `erro` repetiria a mesma frase três vezes na tela. */
  private marcarMicrofoneNegado(): void {
    this.microfoneNegado.set(true);
  }

  /**
   * POST do ligar com teto de 10 s. O teto não cancela o pedido: se a API criar a chamada depois (os celulares da
   * unidade já tocam), ela é encerrada — o porteiro já recebeu "não respondeu" e pode ligar de novo.
   */
  private ligarNaApi(pedir: () => Observable<DadosEntrada>): Promise<DadosEntrada> {
    return new Promise<DadosEntrada>((resolve, reject) => {
      let esgotou = false;
      const t = setTimeout(() => {
        esgotou = true;
        reject(new TimeoutError());
      }, ESPERA_API_MS);
      pedir().subscribe({
        next: (d) => {
          if (!esgotou) {
            clearTimeout(t);
            resolve(d);
          } else if (d?.id) {
            this.encerrarNaApi(d.id);
          }
        },
        error: (e) => {
          if (esgotou) return;
          clearTimeout(t);
          reject(e);
        },
      });
    });
  }

  private encerrarNaApi(id: number): void {
    this.api.encerrar(id).subscribe({ error: () => undefined });
  }

  /** 409 no atender: a reserva de quem levou vale 15 s. Se ela vencer com a chamada ainda na portaria, volta a tocar. */
  private afastar(id: number): void {
    this.afastadas.set(id, Date.now() + AFASTAR_MS);
    const t = setTimeout(() => {
      this.timersSoltos.delete(t);
      this.recarregarHoje();
    }, AFASTAR_MS);
    this.timersSoltos.add(t);
  }

  /**
   * Põe no toque o que a lista do dia mostra na portaria e este console não sabia: a API não reenvia o
   * `interfone:chamada` ao recarregar a página nem ao reconectar o socket.
   */
  private tocarDaLista(): void {
    const agora = Date.now();
    const agoraServidor = this.relogio.agora().getTime(); // o `inicio` é hora do servidor
    for (const h of this.hoje()) {
      if (SAINDO_DA_PORTARIA.includes(h.tipo) || !TIPOS.includes(h.tipo)) continue;
      const naPortaria = h.estado === 'portaria' || (h.tipo === 'unidade_portaria' && h.estado === 'chamando');
      if (!naPortaria) continue;
      const inicio = Date.parse(h.inicio);
      if (!Number.isFinite(inicio) || agoraServidor - inicio > JANELA_DA_LISTA_MS) continue;
      if (this.encerradas.has(h.id) || this.emChamada()?.id === h.id || this.atendendo() === h.id) continue;
      if ((this.afastadas.get(h.id) ?? 0) > agora || this.tocando().some((c) => c.id === h.id)) continue;
      this.afastadas.delete(h.id);
      this.ultimoEvento.set(h.id, agora);
      this.colocarNoToque({
        id: h.id,
        tipo: h.tipo,
        unidade: h.unidade ?? '',
        motivo: null,
        morador_nome: null,
        foto_url: h.foto_url ?? null,
      });
    }
  }

  private verificarMicrofone(): void {
    try {
      const perms = (globalThis.navigator as Navigator | undefined)?.permissions;
      if (!perms?.query) return;
      perms
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          this.microfoneNegado.set(status.state === 'denied');
          status.onchange = () => this.microfoneNegado.set(status.state === 'denied');
        })
        .catch(() => undefined); // navegador sem a consulta de microfone (Firefox): só descobre ao atender
    } catch {
      /* sem API de permissões */
    }
  }

  /** `id` é a ligação do console para o facial em andamento aqui. */
  private ehLigacaoParaFacialAtual(id: number): boolean {
    const c = this.emChamada();
    return !!c && c.id === id && c.tipo === 'portaria_facial';
  }

  /**
   * Abre o cadastro já com a escuta e a sugestão que chegaram antes (evento mais rápido que o atender, até 10 s). Na
   * ligação em andamento deste console (o "Iniciar cadastro"), vale o que chegou desde o começo dela.
   */
  private abrirCadastro(chamada: ChamadaConsole): void {
    this.abrindoCadastro = true;
    try {
      this.zerarCadastro();
    } finally {
      this.abrindoCadastro = false;
    }
    const p = this.escutaPendente.get(chamada.id);
    this.escutaPendente.delete(chamada.id);
    const valida = !!p && (Date.now() - p.t <= PENDENTE_MS || this.ehLigacaoParaFacialAtual(chamada.id));
    this.cadastro.set({
      chamada,
      escuta: valida ? p!.escuta : null,
      sugestao: valida ? { ...p!.sugestao } : {},
      fim: null,
      mensagem: null,
      concluido: false,
    });
  }

  /** O abrirCadastro está trocando o cadastro: o zerar dele não reabre o escondido do Delivery. */
  private abrindoCadastro = false;

  private zerarCadastro(): void {
    for (const t of [this.timerExpira, this.timerConcluido]) if (t) clearTimeout(t);
    this.timerExpira = this.timerConcluido = null;
    this.cadastro.set(null);
    this.cadastroMexido = false;
    this.cadastrandoId.set(null);
    this.fotografandoId.set(null);
    this.soltarHospedagemSeAcabou();
    this.reabrirCadastroDoDelivery();
  }

  /** Mensagem dentro do formulário, só se o cadastro aberto ainda é o da chamada `id`. */
  private mensagemDoCadastroAberto(id: number, mensagem: MensagemCadastro | null): void {
    const cad = this.cadastro();
    if (cad?.chamada.id === id) this.cadastro.set({ ...cad, mensagem });
  }

  /** Cadastrou: o formulário mostra o resultado (com o PIN) e fecha sozinho depois de um tempo. */
  private concluirCadastro(id: number, texto: string): void {
    const cad = this.cadastro();
    if (cad?.chamada.id !== id) return;
    if (this.timerExpira) clearTimeout(this.timerExpira);
    this.timerExpira = null;
    this.cadastro.set({ ...cad, concluido: true, mensagem: { tipo: 'ok', texto } });
    if (this.timerConcluido) clearTimeout(this.timerConcluido);
    this.timerConcluido = setTimeout(() => {
      this.timerConcluido = null;
      const atual = this.cadastro();
      if (atual?.chamada.id === id && atual.concluido) this.zerarCadastro();
    }, CONCLUIDO_MS);
  }

  /**
   * Evento de escuta de uma chamada sem cadastro aberto (o atender ainda não voltou): guarda o último por 10 s. O da
   * ligação para o facial em andamento fica enquanto ela dura (o cadastro abre só no "Iniciar cadastro").
   */
  private guardarPendente(id: number, mudar: (p: EscutaPendente) => void): void {
    if (!Number.isFinite(id) || id <= 0) return;
    const agora = Date.now();
    for (const [k, v] of this.escutaPendente) {
      if (agora - v.t > PENDENTE_MS && !this.ehLigacaoParaFacialAtual(k)) this.escutaPendente.delete(k);
    }
    const p = this.escutaPendente.get(id) ?? { escuta: null, sugestao: {}, t: agora };
    mudar(p);
    p.t = agora;
    this.escutaPendente.set(id, p);
  }

  /**
   * A chamada do cadastro terminou. Formulário intocado (nada digitado, nenhuma sugestão, nenhuma foto) fecha na hora:
   * a coluna não fica aberta à toa. Com algo nele, fica, e "Cadastrar" vale até 5 min depois; passou o prazo, fecha
   * com um aviso curto.
   */
  private marcarFimDoCadastro(id: number): void {
    const cad = this.cadastro();
    if (!cad || cad.chamada.id !== id || cad.fim !== null) return;
    // Spec 15/12: o escondido do Delivery fica mesmo intocado — guarda o vínculo da ligação para o registro.
    const doDelivery = this.cadastroDoDelivery(cad);
    if (!doDelivery && !cad.concluido && !this.cadastroMexido && !cad.sugestao.nome && !cad.sugestao.cpf) {
      this.zerarCadastro();
      return;
    }
    this.cadastro.set({ ...cad, fim: Date.now() });
    if (cad.concluido) return; // o timer do concluído fecha
    if (this.timerExpira) clearTimeout(this.timerExpira);
    this.timerExpira = setTimeout(() => {
      this.timerExpira = null;
      if (this.cadastro()?.chamada.id !== id) return;
      this.zerarCadastro();
      // O escondido do Delivery não é um cadastro de visita: vence calado.
      if (!doDelivery) this.mostrarAviso('O prazo para cadastrar esta visita terminou.');
    }, JANELA_CADASTRO_MS);
  }

  /** `cad` é o cadastro escondido da ligação hospedada pelo Delivery. */
  private cadastroDoDelivery(cad: CadastroChamada | null): boolean {
    return !!cad && this.donoDaHospedagem() === 'delivery' && this.cadastroHospedado() === cad;
  }

  /**
   * Chamada nova tocando com o cadastro de uma que já acabou: sem digitação do porteiro (no máximo a sugestão da IA),
   * ele sai, para o ATENDER não ficar escondido atrás de um formulário velho. Com digitação, fica (abaixo do toque).
   */
  private soltarCadastroVelho(): void {
    const cad = this.cadastro();
    // O escondido do Delivery não aparece no painel global (não cobre o ATENDER): fica com o vínculo.
    if (cad && cad.fim !== null && !cad.concluido && !this.cadastroMexido && !this.cadastroDoDelivery(cad)) this.zerarCadastro();
  }

  private aoEscuta(d: unknown): void {
    const ev = d as { id?: unknown; estado?: unknown } | null;
    const id = Number(ev?.id);
    const estado = ev?.estado as EstadoEscuta;
    if (!ESTADOS_ESCUTA.includes(estado)) return;
    const cad = this.cadastro();
    if (!cad || id !== cad.chamada.id) return this.guardarPendente(id, (p) => (p.escuta = estado));
    if (cad.concluido || cad.escuta === estado) return;
    this.cadastro.set({ ...cad, escuta: estado });
  }

  /** A API reenvia a mesma sugestão a cada janela: igual à que já está, nada muda (nem o objeto). */
  private aoSugestao(d: unknown): void {
    const ev = d as { id?: unknown; nome?: unknown; cpf?: unknown; empresa?: unknown; unidade?: unknown } | null;
    const id = Number(ev?.id);
    const nome = typeof ev?.nome === 'string' && ev.nome.trim() ? ev.nome.trim() : undefined;
    const cpf = typeof ev?.cpf === 'string' && /^\d{11}$/.test(ev.cpf) ? ev.cpf : undefined;
    const empresa = typeof ev?.empresa === 'string' && ev.empresa.trim() ? ev.empresa.trim() : undefined;
    const u = ev?.unidade as { id_apartamento?: unknown; rotulo?: unknown } | null | undefined;
    const idApto = Number(u?.id_apartamento);
    const unidade = u && Number.isInteger(idApto) && idApto > 0
      ? { id_apartamento: idApto, rotulo: typeof u.rotulo === 'string' ? u.rotulo : '' }
      : undefined;
    if (!nome && !cpf && !empresa && !unidade) return;
    const aplicar = (base: SugestaoOuvida): SugestaoOuvida => {
      const r = { ...base };
      if (nome) r.nome = nome;
      if (cpf) r.cpf = cpf;
      if (empresa) r.empresa = empresa;
      if (unidade) r.unidade = unidade;
      return r;
    };
    const cad = this.cadastro();
    if (!cad || id !== cad.chamada.id) {
      return this.guardarPendente(id, (p) => (p.sugestao = aplicar(p.sugestao)));
    }
    if (cad.concluido) return;
    const sugestao = aplicar(cad.sugestao);
    const igual = sugestao.nome === cad.sugestao.nome && sugestao.cpf === cad.sugestao.cpf && sugestao.empresa === cad.sugestao.empresa
      && sugestao.unidade?.id_apartamento === cad.sugestao.unidade?.id_apartamento && sugestao.unidade?.rotulo === cad.sugestao.unidade?.rotulo;
    if (igual) return;
    this.cadastro.set({ ...cad, sugestao });
  }

  private limparChamada(): void {
    const atual = this.emChamada();
    if (atual) this.marcarFimDoCadastro(atual.id);
    // Não conectou (ou acabou antes de o formulário pegar): o pré-cadastro do painel Liberar sai junto.
    if (atual && this.preCadastro()?.idChamada === atual.id) this.preCadastro.set(null);
    this.emChamada.set(null);
    this.soltarHospedagemSeAcabou();
    this.estado.set(null);
    this.mudo.set(false);
    this.abrindo.set(false);
    this.inicioConversa.set(null);
  }

  /**
   * Tira do toque o que a lista do dia já mostra fora da portaria: chamada de facial que não está mais em
   * `portaria`, chamada do morador que não está em `portaria`/`chamando`. Sem item ou sem `estado`, fica (o teto
   * local de 130 s cuida).
   */
  private reconciliarToque(tocavam: Set<number>, disparo: number): void {
    const estados = new Map(this.hoje().map((h) => [h.id, h.estado] as const));
    const agora = Date.now();
    const fora = this.tocando().filter((c) => {
      // A resposta pode ser mais velha que o evento: só mexe no que já tocava quando o GET saiu, cujo último
      // evento é anterior ao disparo e tem pelo menos 5 s.
      if (!tocavam.has(c.id)) return false;
      const ev = this.ultimoEvento.get(c.id) ?? 0;
      if (ev >= disparo || agora - ev < PROTECAO_EVENTO_MS) return false; // mesmo ms do disparo conta como mais novo
      const e = estados.get(c.id);
      if (!e) return false;
      return c.tipo === 'unidade_portaria' ? e !== 'portaria' && e !== 'chamando' : e !== 'portaria';
    });
    if (!fora.length) return;
    for (const c of fora) this.tirarDoToque(c.id);
    this.atualizarToque();
  }

  /** Clique no aviso de som bloqueado (é um gesto do usuário: o navegador deixa tocar). */
  ativarSom(): void {
    this.toque.desbloquear();
  }

  private colocarNoToque(c: ChamadaConsole): void {
    if (!this.tocando().some((x) => x.id === c.id)) this.soltarCadastroVelho();
    this.tocando.update((lista) => {
      const i = lista.findIndex((x) => x.id === c.id);
      if (i < 0) return [...lista, c];
      const nova = [...lista];
      nova[i] = c;
      return nova;
    });
    // Teto local: conta da primeira vez que tocou (evento repetido não estende).
    if (!this.tetos.has(c.id)) {
      this.tetos.set(
        c.id,
        setTimeout(() => {
          this.tetos.delete(c.id);
          this.tirarDoToque(c.id);
          // Ficou parada na portaria (a API perdeu o fim): a lista do dia não a faz tocar de novo.
          this.afastadas.set(c.id, Number.POSITIVE_INFINITY);
          this.atualizarToque();
        }, TETO_TOQUE_MS),
      );
    }
    this.atualizarToque();
  }

  private tirarDoToque(id: number): void {
    const teto = this.tetos.get(id);
    if (teto) clearTimeout(teto);
    this.tetos.delete(id);
    this.ultimoEvento.delete(id);
    this.tocando.update((lista) => lista.filter((c) => c.id !== id));
  }

  /** Toca enquanto houver chamada esperando e o porteiro não estiver em conversa. */
  private atualizarToque(): void {
    const tocar =
      (this.tocando().length > 0 && !this.emChamada() && this.atendendo() === null) ||
      (this.alertasUrgentes().length > 0 && !this.emChamada());
    if (tocar) this.toque.tocar();
    else this.toque.parar();
  }

  /** `alerta:novo` do prédio: urgente toca e fica na tela; o resto vira só um toast. */
  private aoAlerta(d: unknown): void {
    const a = d as { id?: unknown; descricao?: unknown; urgente?: unknown; tocar?: unknown; id_chamada?: unknown } | null;
    const id = Number(a?.id);
    const descricao = typeof a?.descricao === 'string' && a.descricao.trim() ? a.descricao.trim() : 'Alerta no condomínio';
    if (a?.urgente === true || a?.tocar === true) {
      if (Number.isFinite(id) && this.alertasUrgentes().some((x) => x.id === id)) return;
      const idChamada = Number(a?.id_chamada);
      this.alertasUrgentes.update((l) => [...l, { id, descricao, id_chamada: Number.isFinite(idChamada) && idChamada > 0 ? idChamada : null }]);
      this.atualizarToque();
      return;
    }
    this.toast.show(descricao, 'warning', 8000);
  }

  fecharAlertaUrgente(id: number): void {
    this.alertasUrgentes.update((l) => l.filter((x) => x.id !== id));
    this.atualizarToque();
  }

  private mostrarAviso(texto: string): void {
    this.aviso.set(texto);
    if (this.timerAviso) clearTimeout(this.timerAviso);
    this.timerAviso = setTimeout(() => {
      this.timerAviso = null;
      this.aviso.set(null);
    }, AVISO_MS);
  }
}

/** Erro HTTP do cadastro: `motivo` do corpo (400/409) ou o código na `message` (503 do Nest); nunca o texto cru. */
function mensagemDoCadastro(e: HttpErrorResponse | null | undefined): string {
  const corpo = e?.error;
  const motivo = corpo?.motivo ?? (typeof corpo?.message === 'string' ? corpo.message : undefined);
  return textoDe(MOTIVOS_CADASTRO, motivo, FALHA_CADASTRO);
}

function mensagemDaApi(e: HttpErrorResponse | null | undefined): string | null {
  const motivo = e?.error?.motivo;
  if (typeof motivo === 'string' && Object.hasOwn(MOTIVOS, motivo)) return MOTIVOS[motivo];
  const m = e?.error?.message;
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m) && typeof m[0] === 'string') return m[0];
  return null;
}
